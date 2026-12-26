// Test-only control channel to a freshly spawned headless browser. Do not connect to a running browser.
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { Readable, Writable } from 'node:stream'
import { executable } from '../src/browser/pipe.js'

export async function edge(directory?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'skydive-tab-test-'))
  const ext = directory ?? resolve(import.meta.dirname, '../browser-extension')
  const child = spawn(executable()!, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-gpu', '--remote-debugging-pipe', '--user-data-dir=' + dir, '--disable-extensions-except=' + ext,
    '--load-extension=' + ext, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], cwd: dir, windowsHide: true })
  const closed = new Promise<void>(ok => child.once('close', () => ok()))
  interface Response { id: number; result: unknown; error?: { message: string } }
  const tasks = new Map<number, (reply: Response) => void>()
  const input = child.stdio[3] as Writable
  const output = child.stdio[4] as Readable
  let id = 0, buf = ''
  output.setEncoding('utf8').on('data', piece => {
    buf += piece
    let at
    while ((at = buf.indexOf('\0')) >= 0) {
      const packet = JSON.parse(buf.slice(0, at)) as Response
      buf = buf.slice(at + 1)
      tasks.get(packet.id)?.(packet)
    }
  })
  function send<T>(method: string, params: object = {}, sessionId?: string) {
    return new Promise<T>((ok, no) => {
      const num = ++id
      const timer = setTimeout(() => no(new Error('timeout ' + method)), 7500)
      tasks.set(num, m => {
        clearTimeout(timer)
        tasks.delete(num)
        if (m.error) no(new Error(m.error.message))
        else ok(m.result as T)
      })
      input.write(JSON.stringify({ id: num, method, params, sessionId }) + '\0')
    })
  }
  const attach = async (targetId: string) =>
    (await send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })).sessionId
  async function page(url: string) {
    const { targetId } = await send<{ targetId: string }>('Target.createTarget', { url })
    const session = await attach(targetId)
    async function evaluate<T>(expression: string) {
      const packet = await send<{ result: { value: T }; exceptionDetails?: { text: string } }>(
        'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, session)
      if (packet.exceptionDetails) throw new Error(packet.exceptionDetails.text)
      return packet.result.value
    }
    for (let i = 0; i < 80; i++) {
      if (await evaluate('location.href !== "about:blank" && document.readyState === "complete"')) {
        return { evaluate, show: () => send('Target.activateTarget', { targetId }) }
      }
      await wait(50)
    }
    throw new Error('Test page did not load')
  }
  async function popup() {
    for (let i = 0; i < 40; i++) {
      const { targetInfos } = await send<{ targetInfos: { url: string }[] }>('Target.getTargets')
      const w = targetInfos.find(t => /^chrome-extension:\/\/[a-p]{32}\/worker\.js$/.test(t.url))
      if (w) return page(w.url.replace(/worker\.js$/, 'popup.html'))
      await wait(100)
    }
    throw new Error('This browser did not load the development extension')
  }
  async function close() {
    try { await send('Browser.close') } catch { child.kill() }
    await closed
    await rm(dir, { force: true, recursive: true, maxRetries: 7, retryDelay: 120 })
  }
  return { popup, page, close }
}
