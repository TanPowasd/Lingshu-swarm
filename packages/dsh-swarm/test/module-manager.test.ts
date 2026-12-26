import { Context } from '@deepseek-ai/cordis'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { CommandInvocation } from '@deepseek-ai/dsh-commands'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import type { Directory, ModuleSummary } from '../src/platform/feature.js'
import type { RegisteredFeature } from '../src/platform/host.js'
import { startPlatform } from '../src/platform/host.js'
import { ModuleManager } from '../src/platform/manager.js'
import { ModuleStore } from '../src/platform/module-store.js'
import { FeatureRuntime } from '../src/platform/runtime.js'
import { decodePackage, fingerprint } from '../src/platform/packages.js'
import { ModuleRunner } from '../src/platform/external.js'

const portable = {
  format: 'lingshu-module/v1', kind: 'portable', id: 'word-count', version: '1.0.0', title: '统计', description: '统计输入长度',
  form: { fields: [{ name: 'text', type: 'text', label: '目标', required: true }], action: '统计' },
  program: '({text}) => String([...text].length)',
}
const active = (): RegisteredFeature => ({
  id: 'first', title: '首个功能', description: 'test', setup() {}, defaultEnabled: true,
})

function setup(dir?: string, entries: RegisteredFeature[] = [active()], runner?: ModuleRunner) {
  const host = new Context()
  const runtime = new FeatureRuntime(host, {}, {})
  const store = new ModuleStore(dir, 'fixture')
  const manager = new ModuleManager(runtime, entries, {}, store, runner)
  const call = async <T = Directory>(method: string, input: unknown = {}, signal = new AbortController().signal): Promise<T> =>
    await manager.request(method, input, signal) as T
  const change = (revision: number, input: object) => call('modules/change', { ...input, revision })
  const install = async (revision: number, pkg: object = portable) => {
    const source = { file: JSON.stringify(pkg) }
    const { digest } = await call<ModuleSummary>('modules/preview', source)
    return change(revision, { op: 'install', source, digest })
  }
  const toggle = (revision: number, op: string, id = portable.id, trust?: string) =>
    change(revision, { op, id, ...(trust ? { trust } : {}) })
  const command = (rawInput: string) => runtime.dispatch({ rawInput, signal: new AbortController().signal } as CommandInvocation)
  const close = async () => { await manager.close(); await host.fiber.dispose() }
  return { call, change, install, toggle, command, start: () => manager.start(), close, store, runtime }
}

async function temporary(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'lingshu-profile-'))
  try { await run(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

describe('hot module lifecycle', () => {
  it('recovers an older registry with a missing provider without trusting the reinstalled package', () =>
    temporary(async dir => {
      const h = setup(dir, [])
      const child = decodePackage(JSON.stringify({ ...portable, id: 'dependent', requires: [portable.id] }))
      await h.store.save({
        v: 1, revision: 1, preferences: { [portable.id]: 'on', dependent: 'on', former: 'removed' },
        packages: [{ data: child, digest: fingerprint(child) }],
      }, async () => {})
      try {
        await h.start()
        const listing = await h.call('catalog', { management: true })
        expect(listing.warning).toBeUndefined()
        expect(listing.items.map(f => f.status)).toEqual(['blocked'])
        await expect(h.install(1, { ...portable, requires: [child.id] })).rejects.toMatchObject({ code: 'DEPENDENCY' })
        expect((await h.install(1)).items.map(f => f.status)).toEqual(['disabled', 'blocked'])
        expect((await h.toggle(2, 'enable')).items.map(f => f.status)).toEqual(['ready', 'ready'])
        expect((await h.command('dependent abc')).text).toBe('3')
      } finally { await h.close() }
    }))

  it('stages files without running them and limits offline opt-in to named, unchanged modules', () =>
    temporary(async home => {
      const profile = join(home, 'profiles/web')
      const tools = join(home, 'tools')
      const folder = join(tools, 'modules')
      await mkdir(profile, { recursive: true })
      await mkdir(folder, { recursive: true })
      await writeFile(join(profile, 'package.json'), '{}')
      const first = join(folder, 'word-count.lingshu.json')
      await writeFile(first, JSON.stringify(portable))
      await writeFile(join(folder, 'other.lingshu.json'), JSON.stringify({
        format: portable.format, id: 'other', version: '1.0.0', kind: 'native', title: 'other', description: 'test',
        server: 'throw Error("must not run")',
      }))
      const build = spawnSync(process.execPath, [join(import.meta.dirname, '../scripts/build-installer.mjs'), tools],
        { cwd: home, encoding: 'utf8', windowsHide: true })
      expect(build.status, build.stderr).toBe(0)
      const stage = (...args: string[]) => spawnSync(process.execPath, [join(tools, 'stage-modules.mjs'), ...args],
        { cwd: home, env: { ...process.env, DSH_HOME: home }, encoding: 'utf8', windowsHide: true })
      const store = new ModuleStore(join(profile, 'lingshu'), 'web')
      const copied = stage('--profile', 'web')
      expect(copied.status, copied.stderr).toBe(0)
      expect((await store.available()).modules.size).toBe(2)
      expect((await store.load()).packages).toHaveLength(0)
      expect(stage('--profile', '../invalid').status).toBe(1)
      expect(stage('--trust-and-enable').status).toBe(1)
      expect(stage('--trust-and-enable', portable.id).status).toBe(0)
      expect(stage('--trust-and-enable', first).status).toBe(0)
      const before = await store.load()
      expect(before.preferences).toEqual({ 'word-count': 'on' })
      expect(before.revision).toBe(1)
      await writeFile(first, JSON.stringify({ ...portable, version: '2.0.0' }))
      expect(stage('--trust-and-enable', 'other', first).status).toBe(1)
      expect(await store.load()).toEqual(before)
      const list = JSON.parse(stage('--list').stdout)
      const previous = list.modules[0].digest
      expect(previous).toBe(before.packages[0].digest)
      expect(stage('--trust-and-replace', first, '--previous', '0'.repeat(64)).status).toBe(1)
      expect(stage('--disable', 'word-count').status).toBe(0)
      expect(stage('--trust-and-replace', first, '--previous', previous).status).toBe(0)
      expect(JSON.parse(stage('--list').stdout).modules[0]).toMatchObject({ version: '2.0.0', enabled: false })
      expect(stage('--trust-and-replace', first, '--previous', previous).status).toBe(1)
      expect(stage('--trust-and-enable', first).status).toBe(0)
      expect(stage('--uninstall', 'word-count').status).toBe(0)
      expect((await store.load()).packages).toEqual([])
      expect((await store.available()).modules.size).toBe(3)
    }), 15000)

  it('installs without executing, enables an independent command and RPC, survives restart and truly uninstalls', () =>
    temporary(async dir => {
      const a = setup(dir)
      try {
        await a.start()
        expect((await a.install(0)).items.at(-1)?.status).toBe('disabled')
        expect((await a.command('word-count abc')).kind).toBe('error')
        await expect(a.call('word-count/run', { fields: { text: 'abcd' } })).rejects.toMatchObject({ code: 'NOT_FOUND' })
        expect((await a.toggle(1, 'enable')).items.at(-1)?.status).toBe('ready')
        expect(await a.command('word-count 四🌎')).toEqual({ kind: 'success', text: '2' })
        expect(await a.call('word-count/run', { fields: { text: 'abcd' } })).toEqual({ text: '4' })
        await expect(a.call('word-count/run', { fields: { text: 123 } })).rejects.toMatchObject({ code: 'BAD_INPUT' })
      } finally { await a.close() }
      const b = setup(dir)
      try {
        await b.start()
        expect((await b.command('word-count 测试 hot')).kind).toBe('success')
        await b.toggle(2, 'disable')
        expect((await b.command('word-count abc')).kind).toBe('error')
        await b.toggle(3, 'enable')
        expect((await b.toggle(4, 'uninstall')).items.map(f => f.id)).toEqual(['first'])
        expect((await b.command('word-count abc')).kind).toBe('error')
        expect(await readFile(join(dir, 'registry.json'), 'utf8')).not.toContain('word-count')
      } finally { await b.close() }
      const c = setup(dir)
      try {
        await c.start()
        expect(c.runtime.list().map(f => f.id)).toEqual(['first'])
      } finally { await c.close() }
    }))

  it('keeps other scopes alive, blocks busy deactivation, supports reversible builtin removal', async () => {
    const events: string[] = []
    let busy = true
    const h = setup(undefined, [{ ...active(), setup({ beforeDisable, onDispose }) {
      events.push('load')
      beforeDisable(() => busy ? 'busy' : undefined)
      onDispose(() => events.push('unload'))
    } }, { ...active(), id: 'other', setup() { events.push('other') } }])
    try {
      await h.start()
      await expect(h.toggle(0, 'disable', 'first')).rejects.toMatchObject({ code: 'IN_USE' })
      busy = false
      await h.toggle(0, 'disable', 'first')
      await h.toggle(1, 'enable', 'first')
      await h.toggle(2, 'uninstall', 'first')
      const choices = await h.call<{ modules: ModuleSummary[] }>('modules/available')
      expect(choices.modules.map(f => f.id)).toContain('first')
      expect((await h.toggle(3, 'restore', 'first')).items[0].status).toBe('disabled')
      await h.toggle(4, 'enable', 'first')
      expect(events).toEqual(['load', 'other', 'unload', 'load', 'unload', 'load'])
    } finally { await h.close() }
  })

  it('protects dependencies, rejects duplicate, stale or substituted installs and serializes changes', async () => {
    const h = setup()
    try {
      await h.start()
      await expect(h.install(0, { ...portable, requires: ['missing'] })).rejects.toMatchObject({ code: 'DEPENDENCY' })
      await expect(h.change(0, { op: 'install', source: { file: JSON.stringify(portable) }, digest: '1'.repeat(64) }))
        .rejects.toMatchObject({ code: 'CHANGED' })
      const settled = await Promise.allSettled([h.install(0, { ...portable, requires: ['first'] }), h.toggle(0, 'disable', 'first')])
      expect(settled.filter(r => r.status === 'fulfilled')).toHaveLength(1)
      if (!h.runtime.active('first')) {
        await h.toggle(1, 'enable', 'first')
        await h.install(2, { ...portable, requires: ['first'] })
      }
      const { revision } = await h.call('catalog', { management: true })
      await expect(h.install(revision)).rejects.toMatchObject({ code: 'DUPLICATE' })
      await h.toggle(revision, 'enable')
      await expect(h.toggle(revision, 'disable')).rejects.toMatchObject({ code: 'STALE' })
      await expect(h.toggle(revision + 1, 'disable', 'first')).rejects.toMatchObject({ code: 'DEPENDENTS' })
      await h.toggle(revision + 1, 'disable')
      await expect(h.toggle(revision + 2, 'uninstall', 'first')).rejects.toMatchObject({ code: 'DEPENDENTS' })
      await h.toggle(revision + 2, 'disable', 'first')
      await expect(h.toggle(revision + 3, 'enable')).rejects.toMatchObject({ code: 'DEPENDENCY' })
    } finally { await h.close() }
  })

  it('keeps failed activation disabled and preserves malformed registry data', () => temporary(async dir => {
    const h = setup(dir)
    try {
      await h.start()
      await h.install(0, { ...portable, program: 'not valid code!' })
      await expect(h.toggle(1, 'enable')).rejects.toMatchObject({ code: 'START_FAILED' })
      expect(h.runtime.list().at(-1)?.status).toBe('disabled')
      expect(h.runtime.active('first')).toBe(true)
      expect((await h.store.load()).revision).toBe(1)
    } finally { await h.close() }
    const file = join(dir, 'registry.json')
    await writeFile(file, '{corrupt')
    const broken = setup(dir)
    try {
      await broken.start()
      expect((await broken.call('catalog', { management: true })).warning).toBeDefined()
      await expect(broken.toggle(0, 'disable', 'first')).rejects.toMatchObject({ code: 'READ_ONLY' })
      expect(await readFile(file, 'utf8')).toBe('{corrupt')
    } finally { await broken.close() }
  }))

  it('replaces a running package and restores the last working version on activation failure', async () => {
    const h = setup()
    const replace = async (revision: number, program: string, version: string) => {
      const source = { file: JSON.stringify({ ...portable, program, version }) }
      const { digest } = await h.call<ModuleSummary>('modules/preview', source)
      const previous = h.runtime.list().find(f => f.id === portable.id)!.digest
      return h.change(revision, { op: 'replace', id: portable.id, previous, source, digest })
    }
    try {
      await h.start()
      await h.install(0)
      await h.toggle(1, 'enable')
      expect(await h.command('word-count abc')).toMatchObject({ text: '3' })
      await replace(2, '({text}) => text.toUpperCase()', '2.0.0')
      expect(await h.command('word-count abc')).toMatchObject({ text: 'ABC' })
      await expect(replace(3, 'bad program!', '3.0.0')).rejects.toMatchObject({ code: 'START_FAILED' })
      expect(await h.command('word-count abc')).toMatchObject({ text: 'ABC' })
      expect((await h.store.load()).packages[0].data.version).toBe('2.0.0')
    } finally { await h.close() }
  })

  it('rolls back live changes after a failed commit and refuses stale profile writers', () => temporary(async dir => {
    const a = setup(dir)
    const events: string[] = []
    const b = setup(dir, [{ ...active(), setup({ onDispose }) {
      events.push('startup')
      onDispose(() => events.push('cleanup'))
    } }])
    try {
      await a.start()
      await b.start()
      await a.install(0)
      await expect(b.toggle(0, 'disable', 'first')).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(b.runtime.active('first')).toBe(true)
      expect(events).toEqual(['startup'])
      await writeFile(join(dir, 'registry.lock'), 'writer')
      await expect(a.toggle(1, 'enable')).rejects.toMatchObject({ code: 'BUSY' })
      expect(a.runtime.active('word-count')).toBe(false)
    } finally { await a.close(); await b.close() }
  }))

  it('rejects malformed, oversized, reserved and path-like package inputs', async () => {
    for (const id of ['../outside', 'modules', '__proto__', 'constructor', 'Bad', 'a'.repeat(53)]) {
      expect(() => decodePackage(JSON.stringify({ ...portable, id }))).toThrow()
    }
    for (const body of ['not json', JSON.stringify({ ...portable, path: '/outside' }), 'x'.repeat(1048577),
      JSON.stringify({ ...portable, format: 'v2' }), JSON.stringify({ ...portable, requires: [portable.id] })]) {
      expect(() => decodePackage(body)).toThrow()
    }
    expect(fingerprint(decodePackage(JSON.stringify(portable)))).toEqual(fingerprint(decodePackage(JSON.stringify(portable, null, 2))))
  })

  it('recognizes a dead profile writer while protecting live and unrecognized locks', () => temporary(async dir => {
    const h = setup(dir)
    const lock = join(dir, 'registry.lock')
    try {
      await h.start()
      for (const body of ['not managed', 'lingshu-v1 ' + process.pid + ' ' + randomUUID()]) {
        await writeFile(lock, body)
        await expect(h.install(0)).rejects.toMatchObject({ code: 'BUSY' })
        expect(await readFile(lock, 'utf8')).toBe(body)
      }
      const exited = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true })
      expect(exited.status).toBe(0)
      await writeFile(lock, 'lingshu-v1 ' + exited.pid + ' ' + randomUUID())
      expect((await h.install(0)).revision).toBe(1)
      await expect(readFile(lock)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally { await h.close() }
  }))

  it('unblocks the queue and cleans a partially started native module on an async setup timeout', () => temporary(async dir => {
    const h = setup(dir, [active()], new ModuleRunner(200))
    try {
      await h.start()
      await mkdir(join(dir, 'inbox'))
      const pkg = {
        format: portable.format, kind: 'native', id: 'stuck', title: 'test', description: 'test', version: '1.0.0',
        server: 'export default ctx => { ctx.rpc("pending", () => "never exposed"); return new Promise(() => {}) }',
      }
      await writeFile(join(dir, 'inbox/stuck.lingshu.json'), JSON.stringify(pkg))
      await h.install(0, pkg)
      const digest = h.runtime.list().find(f => f.id === 'stuck')!.digest
      await expect(h.toggle(1, 'enable', 'stuck', digest)).rejects.toMatchObject({ code: 'START_FAILED', message: '原生模块启动超时。' })
      await expect(h.call('stuck/pending')).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await h.toggle(1, 'uninstall', 'stuck')).items.map(f => f.id)).toEqual(['first'])
    } finally { await h.close() }
  }))

  it('aborts outstanding RPC work when a feature is disabled', async () => {
    let started!: () => void
    const running = new Promise<void>(resolve => { started = resolve })
    const h = setup(undefined, [{ ...active(), setup({ rpc }) {
      rpc('wait', (_, signal) => new Promise(resolve => {
        signal.addEventListener('abort', () => resolve('cancelled'), { once: true })
        started()
      }))
    } }])
    try {
      await h.start()
      const call = expect(h.call('first/wait')).rejects.toMatchObject({ name: 'AbortError' })
      await running
      await h.toggle(0, 'disable', 'first')
      await call
    } finally { await h.close() }
  })

  it('runs only an explicitly trusted native extension staged in the local inbox, bound to its content', () =>
    temporary(async dir => {
      const h = setup(dir)
      const pkg = {
        kind: 'native', format: portable.format, id: 'local-ext', title: '本地', description: 'test', version: '1.0.0',
        server: 'export default ({command}) => command(() => ({kind:"success",text:"local"}))',
        client: 'export default () => ({default: () => null})',
      }
      const source = { file: JSON.stringify(pkg) }
      try {
        await h.start()
        await expect(h.call('modules/preview', source)).rejects.toMatchObject({ code: 'STAGE_REQUIRED' })
        await mkdir(join(dir, 'inbox'))
        const file = join(dir, 'inbox/local-ext.lingshu.json')
        await writeFile(file, source.file)
        const { digest } = await h.call<ModuleSummary>('modules/preview', source)
        await h.change(0, { op: 'install', source: { local: digest }, digest })
        await writeFile(file, 'changed-source')
        await expect(h.toggle(1, 'enable', pkg.id)).rejects.toMatchObject({ code: 'TRUST_REQUIRED' })
        await expect(h.call('modules/client', { id: pkg.id, digest })).rejects.toMatchObject({ code: 'NOT_FOUND' })
        await h.toggle(1, 'enable', pkg.id, digest)
        expect(await h.command(pkg.id)).toEqual({ kind: 'success', text: 'local' })
        expect(await h.call('modules/client', { id: pkg.id, digest })).toMatchObject({ code: pkg.client })
        await h.toggle(2, 'uninstall', pkg.id)
        expect(await readFile(file, 'utf8')).toBe('changed-source')
      } finally { await h.close() }
    }))

  it('keeps portable programs separate from host APIs and stops expensive or cancelled calls', async () => {
    const runner = new ModuleRunner()
    const controller = new AbortController()
    const run = (source: string) => runner.execute(source, {}, controller.signal)
    expect(await run('() => [typeof process, typeof require, typeof fetch].join(",")')).toEqual('undefined,undefined,undefined')
    await expect(run('() => {while(true){}}')).rejects.toThrow()
    await expect(run('() => "a".repeat(70000)')).rejects.toThrow()
    const pending = run('() => {while(true){}}')
    controller.abort()
    await expect(pending).rejects.toThrow()
    await expect(run('() => "ignored"')).rejects.toThrow()
  })

  it('exposes no management action to guests or model commands', async () => {
    const host = new Context()
    let call!: (endpoint: string, data: unknown, signal: AbortSignal, peer: unknown) => Promise<{ ok: boolean }>
    host.provide('commands', { register() {} } as never)
    host.provide('connection', { rpc: { handle(_channel: string, handler: typeof call) { call = handler } } } as never)
    host.provide('webServer', {} as never)
    try {
      const platform = await startPlatform(host, [active()])
      await expect.poll(() => typeof call).toBe('function')
      for (const method of ['catalog', 'modules/preview', 'modules/available', 'modules/change', 'modules/client']) {
        const result = await call(method, { op: 'disable', id: 'first', revision: 0 }, new AbortController().signal,
          { principal: { kind: 'guest' } })
        expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
      }
      expect(platform.active('first')).toBe(true)
    } finally { await host.fiber.dispose() }
  })
})
