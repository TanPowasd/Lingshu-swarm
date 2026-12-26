import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { worker } from '../src/windows/worker.js'
import type { Surface } from '../src/types.js'
import { creating, NotSubmitted } from '../src/types.js'
import { localBinding } from '../src/model.js'
import { Workbench } from '../src/workbench.js'

// The test desktop has no system foreground. Its actual foreground is the test UI thread's
// active window. Use it as the guard, preserving every production focus check and write path.
// Never fall back to enumerating windows on the user's input desktop.
function isolatedSource(name: string) {
  if (!/^LingshuProbe-[a-f0-9]{32}$/.test(name)) throw new Error('unrecognized fixture')
  const enter = 'if (!SetThreadDesktop(OpenDesktopW("' + name + '",0,false,0xc7))) return 3;'
  const source = worker.replace('  [MTAThread]', String.raw`
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr OpenDesktopW(string desktop, uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr desktop);
  [MTAThread]`).replace('Console.InputEncoding', enter + '\n    Console.InputEncoding')
    .replaceAll('GetForegroundWindow()', 'EditorOnPrivateDesktop()')
    .replace('[DllImport("user32.dll")] static extern IntPtr EditorOnPrivateDesktop();', String.raw`
  [StructLayout(LayoutKind.Sequential)]
  struct Info { public int size, flags; public IntPtr active, focus, capture, menu, move, caret; public Rect bounds; }
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref Info info);
  static IntPtr EditorOnPrivateDesktop() {
    var info = new Info { size=Marshal.SizeOf(typeof(Info)) };
    int pid;
    Require(GetGUIThreadInfo(GetWindowThreadProcessId(selected.window, out pid), ref info));
    Require(Caption(info.active) == "Synthetic editor" && info.focus != IntPtr.Zero);
    return info.active;
  }`)
  expect(source).toContain(enter)
  expect(source).toContain('Synthetic editor')
  return source
}
const enabled = process.platform === 'win32' && process.env.SKYDIVE_NATIVE_TEST === '1'
it.runIf(enabled)('uses the packaged Windows bridge across processes without interrupting a typing fixture', async () => {
  const binary = resolve(import.meta.dirname, '../../../examples/skydive/background/windows/bin/Release/net10.0-windows/WindowProbe.dll')
  const fixture = spawn('dotnet', [binary, '--fixture'], {
    windowsHide: true, timeout: 55000, env: { ...process.env, SKYDIVE_EXTRA_CONTROLS: '1' },
  })
  const lines = createInterface({ input: fixture.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]()
  async function read() {
    const row = await lines.next()
    if (row.done) throw new Error('Build WindowProbe using examples/skydive/background/windows/run.ps1 first.')
    return JSON.parse(row.value)
  }
  let surface: Surface | undefined
  let clear: (() => void) | undefined
  try {
    const { Workspace } = await read()
    const source = isolatedSource(Workspace)
    vi.doMock('../src/windows/worker.js', () => ({ worker: source }))
    const { WindowPicker } = await import('../src/windows/index.js')
    const picker = new WindowPicker()
    clear = () => picker.clear()
    const owner = {}
    const stop = AbortSignal.timeout(45000)
    const items = await picker.list(owner, ['dotnet'], stop)
    const target = items.find(w => w.label === 'dotnet · Synthetic report')
    expect(target).toBeDefined()
    await expect(picker.select({}, target!.token, stop)).rejects.toThrow()
    surface = await picker.select(owner, target!.token, stop)
    const editorItem = (await picker.list(owner, ['dotnet'], stop)).find(w => w.label === 'dotnet · Synthetic editor')
    expect(editorItem).toBeDefined()
    const editing = await picker.select(owner, editorItem!.token, stop)
    try {
      const state = await editing.observe(stop)
      const active = state.fields.find(f => f.value === 'notes')
      expect(active).toBeDefined()
      await expect(editing.write(state, { id: active!.id, value: 'blocked' }, stop)).rejects.toBeInstanceOf(NotSubmitted)
      fixture.stdin.write('check\n')
      expect(await read()).toEqual({ Intact: true, LostFocus: 0, Activated: 0 })
    } finally { await editing.close() }
    const sample = await surface.observe(stop)
    const field = sample.fields.find(f => f.value === 'Original')
    expect(field?.type).toBe('text')
    const reads: number[] = [], edits: number[] = []
    const n = 40
    for (let i = 0; i < n + 4; i++) {
      const start = performance.now()
      const before = await surface.observe(stop)
      const split = performance.now()
      const value = '本周进度 ' + i
      const result = await surface.write(before, { id: field!.id, value }, stop)
      if (i >= 4) { reads.push(split - start); edits.push(performance.now() - split) }
      expect(result.fields.find(f => f.id === field!.id)?.value).toBe(value)
      fixture.stdin.write('append\n')
      expect(await read()).toEqual({ Intact: true, LostFocus: 0, Activated: 0 })
    }
    function stats(list: number[]) {
      list.sort((a, b) => a - b)
      return { n, p50: list[n / 2 - 1].toFixed(2), p95: list[Math.ceil(n * .95) - 1].toFixed(2) }
    }
    console.log({ fullObservationMs: stats(reads), verifiedEditMs: stats(edits) })
    const clickFrame = await surface.observe(stop)
    const button = clickFrame.fields.find(f => f.name === 'Change chart')
    expect(button?.type).toBe('button')
    const clicked = await surface.write(clickFrame, { id: button!.id, value: '点击' }, stop)
    expect(clicked.effect).toBe('dispatched')
    expect(clicked.fields.some(f => f.type === 'text' && f.name === '1')).toBe(true)
    const list = clicked.fields.find(f => f.type === 'scroll' && f.choices?.includes('向下'))
    expect(list).toBeDefined()
    const moved = await surface.write(clicked, { id: list!.id, value: '向下' }, stop)
    expect(moved.effect).toBe('verified')
    expect(moved.fields.find(f => f.type === 'scroll')?.value).not.toBe(list?.value)
    const back = await surface.write(moved, { id: moved.fields.find(f => f.type === 'scroll')!.id, value: '到顶部' }, stop)
    expect(back.fields.find(f => f.type === 'scroll')?.value).toBe(list?.value)
    const row = back.fields.find(f => f.type === 'choice' && f.name === 'Row 3')
    expect(row).toBeDefined()
    const selected = await surface.write(back, { id: row!.id, value: '选中' }, stop)
    expect(selected.fields.find(f => f.name === 'Row 3' && f.type === 'choice')?.value).toBe('选中')
    const check = selected.fields.find(f => f.name === 'Show labels' && f.type === 'check')
    expect(check).toBeDefined()
    const toggled = await surface.write(selected, { id: check!.id, value: '是' }, stop)
    expect(toggled.fields.find(f => f.name === 'Show labels')?.value).toBe('是')
    const folder = toggled.fields.find(f => f.name === 'Examples' && f.type === 'expand')
    expect(folder).toBeDefined()
    const expanded = await surface.write(toggled, { id: folder!.id, value: '展开' }, stop)
    expect(expanded.fields.some(f => f.name === 'Receipt')).toBe(true)
    const collapsed = await surface.write(expanded, { id: expanded.fields.find(f => f.type === 'expand' && f.name === 'Examples')!.id, value: '折叠' }, stop)
    expect(collapsed.fields.some(f => f.name === 'Receipt')).toBe(false)
    fixture.stdin.write('append\n')
    expect(await read()).toEqual({ Intact: true, LostFocus: 0, Activated: 0 })
    const model = process.env.SKYDIVE_TEST_MODEL
    if (model) {
      const via = process.env.SKYDIVE_TEST_PROVIDER === 'ollama' ? 'ollama' : 'studio'
      const binding = localBinding({ via, model })
      const desk = new Workbench()
      const client = 'windows-verification'
      const finish = async () => {
        while (creating(desk.status(owner, client).phase)) await delay(10, undefined, { signal: stop })
        return desk.status(owner, client)
      }
      try {
        desk.open(owner, () => true, client, 0, { kind: 'window', token: target!.token }, async () => surface!)
        const opened = await finish()
        expect(opened.phase).toBe('ready')
        desk.start(owner, client, desk.revision, {
          task: '将当前值为「本周进度 43」的文本框改成「本周确认稿」，不要修改其他控件。', mode: 'edit', auto: false, pace: 0,
        }, binding)
        const review = await finish()
        expect(review.approval?.items).toEqual([{ name: opened.fields.find(f => f.value === '本周进度 43')!.name, from: '本周进度 43', to: '本周确认稿' }])
        desk.confirm(owner, client, review.revision, review.approval!.token)
        const done = await finish()
        expect(done.phase).toBe('done')
        expect((await surface.observe(stop)).fields.find(f => f.id === field!.id)?.value).toBe('本周确认稿')
        fixture.stdin.write('append\n')
        expect(await read()).toEqual({ Intact: true, LostFocus: 0, Activated: 0 })
        console.log('Skydive Windows confirmed model edit', via, done.time)
        for (const [task, name, to] of [
          ['点击 Change chart 按钮。', 'Change chart', '点击'],
          ['向下滚动 Data 列表。', 'Data · 滚动', '向下'],
          ['取消勾选 Show labels 复选框。', 'Show labels', '否'],
        ]) {
          desk.start(owner, client, desk.revision, { task, mode: 'edit', auto: false, pace: 0 }, binding)
          const suggested = await finish()
          expect(suggested.approval?.items).toMatchObject([{ name, to }])
          desk.confirm(owner, client, suggested.revision, suggested.approval!.token)
          const result = await finish()
          expect(result.phase).toBe('done')
          expect(result.receipts[0].state).toBe(to === '点击' ? 'dispatched' : 'verified')
          console.log('Windows live', to, result.time)
          fixture.stdin.write('append\n')
          expect(await read()).toEqual({ Intact: true, LostFocus: 0, Activated: 0 })
        }
      } finally { await desk.close() }
    }
  } finally {
    await surface?.close()
    clear?.()
    fixture.stdin.end('end\n')
    vi.doUnmock('../src/windows/worker.js')
  }
}, 60000)

it.runIf(enabled)('operates a separate WPF window on a non-input desktop with the same focus guard', async () => {
  const binary = resolve(import.meta.dirname, '../../../examples/skydive/background/windows/bin/Release/net10.0-windows/WindowProbe.dll')
  const fixture = spawn('dotnet', [binary, '--fixture'], {
    windowsHide: true, timeout: 45000, env: { ...process.env, SKYDIVE_WPF_FIXTURE: '1' },
  })
  const lines = createInterface({ input: fixture.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]()
  const read = async () => {
    const row = await lines.next()
    if (row.done) throw new Error('The isolated WPF fixture did not start')
    return JSON.parse(row.value)
  }
  let surface: Surface | undefined
  let cleanup: (() => void) | undefined
  try {
    const { Workspace } = await read()
    const source = isolatedSource(Workspace)
    vi.resetModules()
    vi.doMock('../src/windows/worker.js', () => ({ worker: source }))
    const { WindowPicker } = await import('../src/windows/index.js')
    const picker = new WindowPicker()
    cleanup = () => picker.clear()
    const stop = AbortSignal.timeout(25000)
    const owner = {}
    const items = await picker.list(owner, ['dotnet'], stop)
    const target = items.find(w => w.label === 'dotnet · Synthetic WPF')
    expect(target).toBeDefined()
    surface = await picker.select(owner, target!.token, stop)
    let state = await surface.observe(stop)
    expect(state.fields.some(f => /^(最小化|最大化|Minimize|Maximize)$/.test(f.name))).toBe(false)
    for (const [type, value] of [['text', 'WPF changed'], ['button', '点击'], ['check','是'], ['scroll','向下']]) {
      const field = state.fields.find(f => f.type === type && (type !== 'button' || f.name === 'Update WPF'))
      expect(field, type).toBeDefined()
      const result = await surface.write(state, { id: field!.id, value }, stop)
      expect(result.effect).toBe(type === 'button' ? 'dispatched' : 'verified')
      state = await surface.observe(stop)
      if (type === 'button') expect(state.fields.find(f => f.type === 'text')?.value).toBe('WPF receipt')
      else if (type === 'scroll') expect(state.fields.find(f => f.type === type)?.value).not.toBe(field!.value)
      else expect(state.fields.find(f => f.type === type)?.value).toBe(value)
      fixture.stdin.write('append\n')
      expect(await read()).toEqual({ Intact: true, LostFocus: 0, Activated: 0 })
    }
  } finally {
    await surface?.close()
    cleanup?.()
    fixture.stdin.end('end\n')
    vi.doUnmock('../src/windows/worker.js')
  }
}, 50000)
