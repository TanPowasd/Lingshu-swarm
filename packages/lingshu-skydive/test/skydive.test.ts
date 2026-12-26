import { setTimeout as wait } from 'node:timers/promises'
import { describe, expect, it, vi } from 'vitest'
import { Workbench } from '../src/workbench.js'
import { checkStep, messages, parsePlan } from '../src/plan.js'
import type { Field, Observation, Step, Surface } from '../src/types.js'
import { NotSubmitted } from '../src/types.js'
import type { Binding } from '../src/model.js'
import { ops, settingsSchema } from '../src/settings.js'

const client = 'skydive-tab-a'
const task = { task: '换成柱状图', mode: 'edit' as const, auto: false, pace: 0 }
const fields: Field[] = [
  { id: 1, name: '类型', value: '折线图', type: 'select', choices: ['折线图', '柱状图'] },
  { id: 2, name: '标题', value: '原稿', type: 'text', limit: 40 },
  { id: 3, name: '保存', value: '', type: 'read' },
]
const edit = { id: 1, value: '柱状图' }
const output = (steps: Step[]) => JSON.stringify({ steps, note: '' })
const route = (steps = [edit]): Binding => ({ name: 'test', valid: () => true, plan: async () => output(steps) })
function deferred<T>() {
  let resolve!: (arg: T) => void
  const promise = new Promise<T>(yes => { resolve = yes })
  return { promise, resolve }
}
async function fixture(kind: 'report' | 'window' | 'tab' = 'report') {
  const owner = {}
  let live = true, time = 10
  const desk = new Workbench(() => time, 100, 50, 500)
  const status = () => desk.status(owner, client)
  let data: Observation = { key: 'a', fields: structuredClone(fields) }
  const write = vi.fn(async (_before: Observation, step: Step, _signal: AbortSignal) => {
    data = { ...data, fields: data.fields.map(f => f.id === step.id ? { ...f, value: step.value } : f) }
    return data
  })
  const close = vi.fn()
  const surface: Surface = {
    kind, title: 'a', observe: async () => structuredClone(data), write, close,
    preview: async ids => 'preview:' + ids.join(','),
  }
  desk.open(owner, () => live, client, 0, kind === 'report' ? { kind } : { kind, token: 'x' }, async () => surface)
  await wait(0)
  expect(status().phase).toBe('ready')
  const start = (binding = route(), options = {}) => desk.start(owner, client, desk.revision, { ...task, ...options }, binding)
  const approve = () => desk.confirm(owner, client, desk.revision, status().approval!.token)
  return {
    owner, desk, status, write, close, start, approve, surface,
    lose: () => { live = false; desk.tick() }, expire: (duration: number) => { time += duration; desk.tick() },
    swap: () => { data.key = 'b' }, read: () => data,
  }
}

describe('Skydive / closed action vocabulary', () => {
  it('rejects unknown fields, tools, arbitrary actions, duplicate, stale, unsupported and truncated output', () => {
    for (const raw of [
      '', '[]', '{"steps":', 'ok ' + output([edit]), output([edit, edit]), output([{ id: 9, value: '' }]),
      output([{ id: 1, value: '第三种' }]), output([{ id: 3, value: '提交' }]),
      output([{ id: 2, value: 'x\nx' }]), output([{ id: 2, value: '\0' }]), output([{ id: 2, value: 'x'.repeat(41) }]),
      JSON.stringify({ steps: [edit], note: '', code: 'arbitrary()' }),
      JSON.stringify({ steps: [{ ...edit, selector: '#send' }], note: '' }),
    ]) expect(() => parsePlan(raw, fields, 'edit'), raw).toThrow()
    expect(() => parsePlan(output([edit]), fields, 'guide')).toThrow()
    expect(checkStep(fields, { id: 3, value: '' }, 'guide').type).toBe('read')
    expect(parsePlan(output([edit]), fields, 'edit').steps).toEqual([edit])
  })
  it('minimizes model input and never grants sites, file paths or commands in a client request', () => {
    const prompt = messages({ task: '切换', mode: 'guide', fields: [{ ...fields[0], rect: [1, 2, 3, 4] }] })
    expect(prompt.user).not.toContain('rect')
    expect(JSON.parse(prompt.user).task).toBe('切换')
    expect(settingsSchema.parse({})).toMatchObject({ windowsApps: [], pages: [] })
    for (const url of ['file:///x', 'http://example.org/', 'https://u:p@example.org/', 'javascript:alert(1)']) {
      expect(settingsSchema.safeParse({ pages: [{ title: 'y', url }] }).success).toBe(false)
    }
    expect(settingsSchema.safeParse({ windowsApps: ['*'] }).success).toBe(false)
    const base = { sessionId: 'x', client, revision: 1 }
    expect(ops.open.safeParse({ ...base, target: { kind: 'page', index: 0, url: 'http://x' } }).success).toBe(false)
    expect(ops.confirm.safeParse({ ...base, token: crypto.randomUUID(), value: 'override' }).success).toBe(false)
  })
})

describe('Skydive / ownership, interruption and effect checks', () => {
  it.each(['tab','window'] as const)('binds manual inputs to the current panel and revokes suspended actions on %s', async kind => {
    const f = await fixture(kind)
    try {
      const before = f.desk.revision
      expect(() => f.desk.direct(f.owner, 'different', before, 2, '客', true)).toThrow()
      expect(() => f.desk.direct(f.owner, client, before, 3, '点击', false)).toThrow()
      expect(() => f.start(route(), { auto: true })).toThrow()
      const review = f.desk.direct(f.owner, client, before, 2, '追加', true)
      expect(review.approval?.items[0]).toMatchObject({ from: '原稿', to: '原稿追加' })
      expect(f.write).not.toHaveBeenCalled()
      f.approve()
      await wait(0)
      expect(f.read().fields[1].value).toBe('原稿追加')
      expect(f.status().canUndo).toBe(false)
      f.desk.direct(f.owner, client, f.desk.revision, 2, '不能执行', false)
      f.surface.connected = () => false
      f.desk.tick()
      expect(f.status().phase).toBe('idle')
      expect(f.write).toHaveBeenCalledOnce()
    } finally { await f.desk.close() }
  })
  it('waits for a partially opened browser and closes the late instance once on a hot unload', async () => {
    const owner = {}
    const desk = new Workbench()
    const launching = deferred<Surface>()
    const close = vi.fn()
    desk.open(owner, () => true, client, 0, { kind: 'report' }, () => launching.promise)
    const disposed = desk.close()
    launching.resolve({ kind: 'report', title: 'test', close, observe: vi.fn(), write: vi.fn() })
    await disposed
    expect(close).toHaveBeenCalledOnce()
    expect(desk.status(owner).phase).toBe('idle')
  })
  it('wakes the waiting display on a transition and cancels the next wait on disconnect', async () => {
    const f = await fixture()
    try {
      const slow = deferred<string>()
      f.start({ ...route(), plan: () => slow.promise })
      const current = f.status().seq
      const signal = new AbortController()
      const change = f.desk.watch(f.owner, client, current, signal.signal)
      slow.resolve(output([edit]))
      expect((await change).seq).toBeGreaterThan(current)
      await wait(0)
      const next = f.desk.watch(f.owner, client, f.status().seq, signal.signal)
      signal.abort()
      await expect(next).rejects.toThrow()
      f.expire(510)
      expect(f.close).toHaveBeenCalledOnce()
      expect(f.status().fields).toEqual([])
    } finally { await f.desk.close() }
  })
  it('distinguishes a refusal before dispatch from a missing effect receipt', async () => {
    const f = await fixture('window')
    try {
      f.write.mockRejectedValueOnce(new NotSubmitted('前台窗口已变化'))
      f.start()
      await wait(0)
      f.approve()
      await wait(0)
      expect(f.status()).toMatchObject({ phase: 'error', message: '前台窗口已变化', receipts: [] })
    } finally { await f.desk.close() }
  })
  it('keeps guide read-only and does not expose the window to another owner', async () => {
    const f = await fixture()
    try {
      f.start(route([{ id: 3, value: '' }]), { mode: 'guide' })
      await wait(0)
      expect(f.status()).toMatchObject({ phase: 'done', selected: [3] })
      expect(f.desk.status({})).toMatchObject({ busyElsewhere: true, fields: [] })
      expect(() => f.desk.image({}, f.status().imageVersion)).toThrow()
      expect(() => f.desk.stop({}, false)).toThrow()
      expect(() => f.desk.open({}, () => true, client, f.desk.revision, { kind: 'report' }, async () => f.surface)).toThrow()
      expect(f.write).not.toHaveBeenCalled()
    } finally { f.desk.close() }
  })
  it('waiting for a user consumes a one-shot, session- and tab-bound proposal and can undo a verified group', async () => {
    const f = await fixture()
    try {
      f.start(route([edit, { id: 2, value: '周报' }]))
      await wait(0)
      const before = f.status()
      expect(before.phase).toBe('review')
      expect(f.write).not.toHaveBeenCalled()
      expect(() => f.desk.confirm(f.owner, client + 'b', before.revision, before.approval!.token)).toThrow()
      expect(() => f.desk.confirm(f.owner, client, before.revision, 'fake')).toThrow()
      f.approve()
      expect(() => f.desk.confirm(f.owner, client, before.revision, before.approval!.token)).toThrow()
      await wait(0)
      expect(f.status()).toMatchObject({ phase: 'done', canUndo: true, receipts: [{ state: 'verified' }, { state: 'verified' }] })
      expect(f.read().fields[1].value).toBe('周报')
      f.desk.revert(f.owner, client, f.desk.revision)
      await wait(0)
      expect(f.read().fields).toEqual(fields)
      expect(f.status().canUndo).toBe(false)
    } finally { f.desk.close() }
  })
  it.each(['stop', 'pause', 'close', 'timeout', 'lost', 'switched'] as const)('late model results after %s cannot write', async reason => {
    const f = await fixture()
    const late = deferred<string>()
    const binding = { ...route(), plan: () => late.promise }
    try {
      f.start(binding, { auto: true })
      await wait(0)
      if (reason === 'close') f.desk.close()
      else if (reason === 'lost') f.lose()
      else if (reason === 'timeout') f.expire(120)
      else if (reason === 'switched') binding.valid = () => false
      else f.desk.stop(f.owner, reason === 'pause')
      late.resolve(output([edit]))
      await wait(0)
      expect(f.write).not.toHaveBeenCalled()
      expect(f.status().approval).toBeUndefined()
      if (reason === 'lost' || reason === 'close') expect(f.close).toHaveBeenCalledOnce()
      if (reason === 'pause') {
        f.start(route([{ id: 2, value: '新稿' }]), { auto: true })
        await wait(0)
        expect(f.read().fields.map(v => v.value)).toEqual(['折线图', '新稿', ''])
      }
    } finally { f.desk.close() }
  })
  it('stops a pending write without claiming cancellation of the effect or dispatching the next step', async () => {
    const f = await fixture()
    const receipt = deferred<Observation>()
    f.write.mockImplementationOnce(() => receipt.promise)
    try {
      f.start(route([edit, { id: 2, value: '另一项' }]), { auto: true })
      await wait(0)
      expect(f.write).toHaveBeenCalledOnce()
      f.desk.stop(f.owner, false)
      receipt.resolve(f.read())
      await wait(0)
      expect(f.status()).toMatchObject({ phase: 'stopped', receipts: [{ state: 'unknown' }] })
      expect(f.write).toHaveBeenCalledOnce()
    } finally { f.desk.close() }
  })
  it('invalidates expired, stopped and replaced targets', async () => {
    for (const reason of ['expired', 'replaced', 'stop']) {
      const f = await fixture()
      try {
        f.start()
        await wait(0)
        const view = f.status()
        if (reason === 'replaced') { f.swap(); f.approve(); await wait(0); expect(f.status().phase).toBe('error') }
        else {
          if (reason === 'stop') f.desk.stop(f.owner, false)
          else f.expire(60)
          expect(() => f.desk.confirm(f.owner, client, view.revision, view.approval!.token)).toThrow()
        }
        expect(f.write).not.toHaveBeenCalled()
      } finally { f.desk.close() }
    }
  })
  it('never retries on failed effect verification', async () => {
    const f = await fixture()
    try {
      f.write.mockResolvedValueOnce(f.read())
      f.start(route(), { auto: true })
      await wait(0)
      expect(f.status()).toMatchObject({ phase: 'error', receipts: [{ state: 'unknown' }], canUndo: false })
      expect(f.write).toHaveBeenCalledOnce()
    } finally { f.desk.close() }
  })
  it('requires manual confirmation of exactly one change on a real surface', async () => {
    const f = await fixture('window')
    try {
      expect(() => f.start(route(), { auto: true })).toThrow()
      f.start(route([edit, { id: 2, value: '不应执行' }]))
      await wait(0)
      expect(f.status().phase).toBe('error')
      expect(f.write).not.toHaveBeenCalled()
      f.start()
      await wait(0)
      f.approve()
      await wait(0)
      expect(f.status()).toMatchObject({ phase: 'done', canUndo: false })
    } finally { f.desk.close() }
  })
})
