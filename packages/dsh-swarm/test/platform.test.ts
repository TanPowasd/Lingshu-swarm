import { Context } from '@deepseek-ai/cordis'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommandDefinition, CommandInvocation } from '@deepseek-ai/dsh-commands'
import { describe, expect, it } from 'vitest'
import { orderFeatures, startPlatform, type RegisteredFeature } from '../src/platform/host.js'
import { createCatalog } from '../src/platform/catalog.js'
import type { ClientHost } from '../src/platform/client.js'

const feature = (id: string, fields: Partial<RegisteredFeature> = {}): RegisteredFeature => ({
  id, title: id, description: id + ' module', defaultEnabled: true, setup() {}, ...fields,
})

const info = (id: string, requires: string[] = []) => ({
  id, title: id, description: id, status: 'ready', command: '/lingshu ' + id, requires,
})

function harness() {
  const host = new Context()
  let command: CommandDefinition
  host.provide('commands', {
    register(cmd: CommandDefinition) { command = cmd },
  } as never)
  return {
    host,
    run: (input: string) => command.handler({ rawInput: input, signal: new AbortController().signal } as CommandInvocation),
    dispose: () => host.fiber.dispose(),
  }
}

describe('Lingshu feature platform', () => {
  it('recovers a disconnected directory, isolates broken panels and never mounts a disabled or duplicate surface', async () => {
    const lifetime = new AbortController()
    const mounted: string[] = []
    const panel = (id: string) => ({ default: () => null, mount() {
      mounted.push(id)
      if (id === 'broken') throw new Error('fixture failure')
    } })
    let connected = false
    const catalog = createCatalog({} as ClientHost, {
      working: panel('working'), off: panel('off'), broken: panel('broken'), later: panel('later'), tail: panel('tail'),
    }, async () => {
      if (!connected) throw new Error('offline')
      return [
        info('broken'), info('later', ['broken']), info('tail', ['later']),
        info('working'), { ...info('off'), status: 'disabled' },
      ]
    }, lifetime.signal)
    await catalog.refresh()
    expect(catalog.snapshot().error).toBeDefined()
    connected = true
    await catalog.refresh()
    await catalog.refresh()
    expect(catalog.snapshot().error).toBeUndefined()
    expect(mounted).toEqual(['broken', 'working'])
    expect(catalog.snapshot().items.map(item => item.status)).toEqual(['failed', 'blocked', 'blocked', 'ready', 'disabled'])
    const last = catalog.snapshot()
    lifetime.abort()
    await catalog.refresh()
    expect(catalog.snapshot()).toBe(last)
  })

  it('owns browser effects in separate Cordis scopes and removes them when a feature goes offline', async () => {
    const host = new Context()
    const lifetime = new AbortController()
    const events: string[] = []
    let ready = true
    const surface = (id: string) => ({ default: () => null, mount(ctx: ClientHost) {
      ctx.effect(() => {
        events.push('start ' + id)
        return () => { events.push('stop ' + id) }
      }, id)
      if (id === 'broken') throw new Error('mount failed after setup')
    } })
    const catalog = createCatalog(host as unknown as ClientHost, {
      base: surface('base'), panel: surface('panel'), broken: surface('broken'),
    }, async () => [info('broken'), { ...info('base'), status: ready ? 'ready' : 'pending' },
      { ...info('panel', ['base']), status: ready ? 'ready' : 'pending' }], lifetime.signal)
    try {
      await catalog.refresh()
      await catalog.refresh()
      expect(events).toEqual(['start broken', 'stop broken', 'start base', 'start panel'])
      ready = false
      await catalog.refresh()
      expect(events.slice(-2)).toEqual(['stop panel', 'stop base'])
      ready = true
      await catalog.refresh()
      expect(events.slice(-2)).toEqual(['start base', 'start panel'])
      lifetime.abort()
      await expect.poll(() => events.length).toBe(10)
      expect(events.filter(e => e === 'stop base')).toHaveLength(2)
      expect(events.filter(e => e === 'stop panel')).toHaveLength(2)
    } finally { await host.fiber.dispose() }
  })

  it('rejects duplicate, inconsistent or incomplete browser catalogs before mounting anything', async () => {
    let mounted = 0
    for (const row of [info('first'), info('next', ['missing']), { id: 'next' }, { ...info('next'), title: {} }]) {
      const catalog = createCatalog({} as ClientHost, {
        first: { default: () => null, mount: () => { mounted++ } },
      }, async () => [info('first'), row], new AbortController().signal)
      await catalog.refresh()
      expect(catalog.snapshot().error).toBeDefined()
    }
    expect(mounted).toBe(0)
  })

  it('hot-swaps a headless package into a panel, recovers a failed version and disposes the replaced code', async () => {
    const root = new Context()
    const lifetime = new AbortController()
    let version = 'server'
    const events: string[] = []
    const catalog = createCatalog(root as unknown as ClientHost, {}, async () => [{
      ...info('example'), origin: 'native', customPanel: version !== 'server', digest: version,
    }], lifetime.signal, async item => {
      const current = item.digest!
      if (current === 'broken') throw new Error('invalid panel')
      return { default: () => null, mount(scope) {
        scope.effect(() => {
          events.push('mounted ' + current)
          return () => { events.push('removed ' + current) }
        }, 'panel')
      } }
    })
    try {
      await catalog.refresh()
      expect(catalog.panel('example')).toBeUndefined()
      version = 'broken'
      await catalog.refresh()
      expect(catalog.snapshot().items[0].status).toBe('failed')
      version = 'new'
      await catalog.refresh()
      expect(catalog.panel('example')).toBeDefined()
      version = 'replacement'
      await catalog.refresh()
      expect(events).toEqual(['mounted new', 'removed new', 'mounted replacement'])
      version = 'server'
      await catalog.refresh()
      expect(catalog.panel('example')).toBeUndefined()
      expect(events.at(-1)).toEqual('removed replacement')
    } finally { lifetime.abort(); await root.fiber.dispose() }
  })

  it('builds a standalone package without mutating the host, and rejects unsafe ids and duplicates', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lingshu-scaffold-'))
    const script = join(import.meta.dirname, '../scripts/modules.mjs')
    const build = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8', windowsHide: true })
    const core = join(import.meta.dirname, '../lib/index.js')
    const before = readFileSync(core)
    try {
      for (const id of ['../escape', 'list', 'bad/name', '__proto__']) expect(build('new', id, 'test').status).not.toBe(0)
      const result = build('new', 'release-notes', '发布说明', '--native', '--web', '--tool', '--skill')
      expect(result.status, result.stderr).toBe(0)
      const folder = join(dir, 'extensions/release-notes')
      const server = readFileSync(join(folder, 'server.ts'), 'utf8')
      expect(build('new', 'release-notes', '替换').status).not.toBe(0)
      expect(readFileSync(join(folder, 'server.ts'), 'utf8')).toBe(server)
      const packed = build('pack', folder)
      expect(packed.status, packed.stderr).toBe(0)
      const file = readFileSync(join(folder, 'dist/current.txt'), 'utf8').trim()
      const pkg = JSON.parse(readFileSync(join(folder, 'dist', file), 'utf8'))
      expect(pkg.id).toBe('release-notes')
      expect(pkg.server).toContain('lingshu_release_notes')
      expect(pkg.skill.content).toContain('/lingshu release-notes')
      expect(pkg.client).toContain('export default function load')
        const standalone = spawnSync(process.execPath, [join(folder, 'pack.mjs')], {
          cwd: folder, encoding: 'utf8', windowsHide: true,
          env: { ...process.env, LINGSHU_MODULE_KIT: join(import.meta.dirname, '..') },
        })
        expect(standalone.status, standalone.stderr).toBe(0)
        expect(readFileSync(join(folder, 'dist/current.txt'), 'utf8').trim()).toBe(file)
      expect(readFileSync(core).equals(before)).toBe(true)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('rejects graph mistakes and invalid configuration before starting any feature', async () => {
    expect(() => orderFeatures([feature('help')])).toThrow('Invalid')
    expect(() => orderFeatures([feature('alpha', { skill: 'lingshu-other' })])).toThrow('skill name')
    expect(() => orderFeatures([feature('../import')])).toThrow('Invalid')
    expect(() => orderFeatures([feature('alpha'), feature('alpha')])).toThrow('Duplicate')
    expect(() => orderFeatures([feature('alpha', { requires: ['missing'] })])).toThrow('alpha -> missing')
    expect(() => orderFeatures([feature('a', { requires: ['b'] }), feature('b', { after: ['a'] })])).toThrow('a -> b -> a')
    const { host, dispose } = harness()
    let count = 0
    try {
      await expect(startPlatform(host, [feature('alpha', { setup() { count++ } })],
        { features: { typo: false } })).rejects.toThrow('typo')
      expect(count).toBe(0)
    } finally { await dispose() }
  })

  it('routes commands with arguments, honors opt-in and required/optional dependencies, and cleans up', async () => {
    const { host, run, dispose } = harness()
    const events: string[] = []
    const entries = [
      feature('child', { requires: ['base'], setup({ command, settings, onDispose }) {
        events.push('child')
        command(({ rawInput }) => ({ kind: 'success', text: settings.prefix + '-' + rawInput }))
        onDispose(() => events.push('stop-child'))
      } }),
      feature('base', { defaultEnabled: false, setup({ onDispose }) {
        events.push('base')
        onDispose(() => events.push('stop-base'))
      } }),
      { id: 'unused', title: 'unused', description: 'unused', skill: 'lingshu-unused', setup() { throw new Error('should stay disabled') } },
      feature('other', { after: ['unused'], skill: 'lingshu-other', setup() { events.push('other') } }),
      feature('blocked', { requires: ['unused'] }),
    ]
    try {
      const platform = await startPlatform(host, entries, {
        features: { base: true }, featureOptions: { child: { prefix: 'alpha' } },
      })
      expect(events).toEqual(['base', 'child', 'other'])
      expect(await run(' child  两个 参数 ')).toEqual({ kind: 'success', text: 'alpha-两个 参数' })
      expect((await run('blocked')).kind).toBe('error')
      expect((await run('typo')).kind).toBe('error')
      expect(platform.list().map(f => f.status)).toEqual(['ready', 'ready', 'disabled', 'ready', 'blocked'])
      expect(platform.active('blocked')).toBe(false)
      const directory = JSON.stringify(await run(''))
      expect(directory).toContain('/lingshu-other')
      expect(directory).not.toContain('/lingshu-unused')
    } finally { await dispose() }
    expect(events.slice(-2)).toEqual(['stop-child', 'stop-base'])
  })

  it('activates dependents when their host service arrives and withdraws them on removal', async () => {
    const { host, run, dispose } = harness()
    try {
      const platform = await startPlatform(host, [
        feature('needs', { inject: ['testProvider'] }), feature('consumer', { requires: ['needs'] }),
      ])
      expect(platform.active('consumer')).toBe(false)
      const provide = () => host.provide('testProvider', {})
      const remove = provide()
      await expect.poll(() => platform.active('consumer')).toBe(true)
      expect((await run('consumer')).kind).toBe('success')
      await remove()
      await expect.poll(() => platform.active('consumer')).toBe(false)
      provide()
      await expect.poll(() => platform.active('consumer')).toBe(true)
    } finally { await dispose() }
  })

  it('reports a late activation failure and all blocked descendants without exposing private details', async () => {
    const { host, run, dispose } = harness()
    let cleaned = 0
    try {
      const platform = await startPlatform(host, [
        feature('late', { inject: ['lateProvider'], setup({ onDispose }) {
          onDispose(() => cleaned++)
          throw new Error('late private error')
        } }),
        feature('child', { requires: ['late'] }), feature('leaf', { requires: ['child'] }), feature('independent'),
      ])
      expect(platform.list().map(f => f.status)).toEqual(['pending', 'pending', 'pending', 'ready'])
      host.provide('lateProvider', {})
      await expect.poll(() => cleaned).toBe(1)
      expect(platform.list().map(f => f.status)).toEqual(['failed', 'blocked', 'blocked', 'ready'])
      expect((await run('leaf')).kind).toBe('error')
      expect((await run('independent')).kind).toBe('success')
      expect(JSON.stringify(await run('list'))).not.toContain('late private error')
    } finally { await dispose() }
  })

  it('rolls back a failed feature without losing commands from unrelated features', async () => {
    const { host, run, dispose } = harness()
    let cleaned = 0
    try {
      const platform = await startPlatform(host, [
        feature('broken', { setup({ command, onDispose }) {
          onDispose(() => cleaned++)
          command(() => ({ kind: 'success', text: 'not reachable' }))
          throw new Error('private test detail')
        } }),
        feature('dependent', { requires: ['broken'] }),
        feature('healthy'),
      ])
      expect(cleaned).toBe(1)
      expect(platform.list().map(f => f.status)).toEqual(['failed', 'blocked', 'ready'])
      expect(JSON.stringify(await run('list'))).not.toContain('private test detail')
      expect((await run('broken')).kind).toBe('error')
      expect((await run('healthy')).kind).toBe('success')
    } finally { await dispose() }
  })
})
