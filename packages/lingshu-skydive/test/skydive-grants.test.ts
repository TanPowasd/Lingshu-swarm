import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { expect, it } from 'vitest'
import { WindowsAccess } from '../src/windows/access.js'
import { TabPicker } from '../src/browser/paired-tab.js'

it('a host can grant, rotate, revoke and expire names without restarting DSH', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sky-grant-'))
  const dir = join(home, 'profiles', 'web')
  const file = join(dir, 'lingshu', 'skydive-windows.json')
  const access = new WindowsAccess(dir)
  const invoke = (...args: string[]) => execFileSync(process.execPath, [
    resolve(import.meta.dirname, '../scripts/windows-access.mjs'), '--home', home, ...args,
  ], { windowsHide: true, stdio: 'pipe' })
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'package.json'), '{}')
    expect(access.current().apps).toEqual([])
    expect(() => invoke('--allow', '*')).toThrow()
    invoke('--allow', 'notepad.exe,paint', '--minutes', '2')
    const grant = access.current()
    expect(grant.apps).toEqual(['notepad', 'paint'])
    expect(new WindowsAccess(dir, []).current().apps).toEqual([])
    expect(new WindowsAccess(dir, ['fixed']).current().apps).toEqual(['fixed'])
    invoke('--allow', 'paint')
    expect(access.current().stamp).not.toEqual(grant.stamp)
    invoke('--revoke')
    expect(access.current().apps).toEqual([])
    await writeFile(file, JSON.stringify({ ...JSON.parse(grant.stamp), expires: Date.now() - 1 }))
    expect(access.current().apps).toEqual([])
    await writeFile(file, 'malformed')
    expect(access.current().apps).toEqual([])
  } finally { await rm(home, { recursive: true, force: true }) }
})

it('keeps the pairing listener bound to one extension, one owner, and one cancellable claim', async () => {
  const hub = new TabPicker(), owner = {}, signal = AbortSignal.timeout(10000)
  const { code, token } = await hub.pair(owner, 'workspace', signal)
  const [, port, pin] = code.split('.')
  const origin = 'chrome-extension://' + 'a'.repeat(32)
  const call = (path: string, credential: string, body: object, source = origin) =>
    fetch('http://127.0.0.1:' + port + '/skydive/' + path, {
      method: 'POST', signal, redirect: 'error', headers: {
        Origin: source, Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json',
      }, body: JSON.stringify(body),
    })
  const hello = { origin: 'https://example.org', title: 'Test only', version: 1 }
  try {
    expect((await call('link', pin, hello, 'https://example.org')).status).toBe(403)
    expect((await call('link', 'not-a-code', hello)).status).toBe(403)
    expect(() => hub.take({}, 'workspace', token)).toThrow()
    const link = await call('link', pin, hello)
    const { credential } = await link.json()
    expect(credential).toBeTruthy()
    expect((await call('link', pin, hello)).status).toBe(403)
    expect((await call('poll', credential, {}, origin.replace(/a+$/, 'b'.repeat(32)))).status).toBe(403)
    expect(() => hub.take(owner, 'other', token)).toThrow()
    const tab = hub.take(owner, 'workspace', token)
    try {
      expect(() => hub.take(owner, 'workspace', token)).toThrow()
      const controller = new AbortController()
      const result = tab.observe(controller.signal)
      const first = await (await call('poll', credential, {})).json()
      expect(Object.keys(first)).toEqual(['request'])
      controller.abort()
      await expect(result).rejects.toThrow()
      expect((await call('claim', credential, first)).status).toBe(409)
      const next = tab.observe(signal)
      const second = await (await call('poll', credential, {})).json()
      expect(await (await call('claim', credential, second)).json()).toMatchObject({ op: 'read' })
      expect((await call('claim', credential, second)).status).toBe(409)
      const payload = { ...second, result: { key: 'safe-identity', fields: [
        { id: 1, type: 'button', name: 'Next', value: '', choices: ['点击'] },
      ] } }
      expect((await call('reply', credential, payload)).ok).toBe(true)
      expect((await next).fields).toHaveLength(1)
      expect((await call('reply', credential, payload)).status).toBe(409)
    } finally { await tab.close() }
    await expect(call('poll', credential, {})).rejects.toThrow()
  } finally { await hub.clear() }
}, 15000)
