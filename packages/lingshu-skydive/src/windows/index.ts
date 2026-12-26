import { spawn, execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import type { Observation, PickerItem, Surface } from '../types.js'
import { Notice, NotSubmitted, requireThat, same } from '../types.js'
import { checkStep } from '../plan.js'
import { checkAction } from '../live.js'
import { worker } from './worker.js'

export function compiler() {
  if (process.platform !== 'win32' || process.arch !== 'x64' || !process.env.SystemRoot) return
  const path = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  return existsSync(path) ? path : undefined
}
const lost = '窗口已变化、位于前台或不支持安全读写。请检查目标并重新选择。'
const timeout = '窗口助手超时或已退出。请重新选择窗口。'

async function launch(signal: AbortSignal) {
  const csc = compiler()
  requireThat(csc, '本机需要 Windows x64 和 .NET Framework 4.8。')
  signal.throwIfAborted()
  const dir = await mkdtemp(join(tmpdir(), 'lingshu-uia-'))
  const cleanup = () => rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }).catch(() => {})
  try {
    await writeFile(join(dir, 'Bridge.cs'), '\ufeff' + worker, { flag: 'wx' })
    await promisify(execFile)(csc, [
      '/nologo', '/platform:x64', '/target:exe', '/out:Bridge.exe', '/reference:System.Web.Extensions.dll', 'Bridge.cs',
    ], { cwd: dir, signal, timeout: 10_000, windowsHide: true })
    signal.throwIfAborted()
    const child = spawn(join(dir, 'Bridge.exe'), [], { cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let ended = false
    let pending: ((line?: string) => void) | undefined
    function close() {
      if (ended) return
      ended = true
      pending?.()
      child.stdin.end()
      if (child.exitCode === null && child.pid) child.kill()
    }
    child.on('error', close)
    child.stdin.on('error', close)
    child.stdout.on('error', close)
    const cleaned = new Promise<void>(resolve => {
      child.once('close', () => { close(); void cleanup().then(resolve) })
    })
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    lines.on('line', line => pending?.(line))
    async function request<T>(body: object, stop: AbortSignal): Promise<T> {
      stop.throwIfAborted()
      requireThat(!ended && !pending, timeout)
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(close, 6500)
        stop.addEventListener('abort', close, { once: true })
        pending = line => {
          pending = undefined
          clearTimeout(timer)
          stop.removeEventListener('abort', close)
          if (!line) { reject(new Notice(timeout)); return }
          try {
            const result = JSON.parse(line) as { result?: T; error?: boolean; submitted?: boolean }
            if (result.error && result.submitted === false) { reject(new NotSubmitted(lost)); return }
            requireThat(result.result != null, lost)
            resolve(result.result)
          } catch { reject(new Notice(lost)) }
        }
        child.stdin.write(JSON.stringify(body) + '\n')
      })
    }
    return { request, close: () => { close(); return cleaned } }
  } catch {
    await cleanup()
    throw new Notice('无法启动本机窗口助手，请核对 .NET Framework 和系统应用策略。')
  }
}

export class WindowPicker {
  private pending?: { owner: object; stamp: string; items: PickerItem[]; worker: Awaited<ReturnType<typeof launch>>; timer: ReturnType<typeof setTimeout> }
  private version = 0
  clear() {
    ++this.version
    if (!this.pending) return
    clearTimeout(this.pending.timer)
    const closing = this.pending.worker.close()
    this.pending = undefined
    return closing
  }
  async list(owner: object, apps: string[], signal: AbortSignal, stamp = '') {
    requireThat(apps.length, '请在宿主设置允许读取的 Windows 应用。')
    this.clear()
    const version = this.version
    const worker = await launch(signal)
    try {
      const items = await worker.request<PickerItem[]>({ op: 'list', apps }, signal)
      requireThat(version === this.version && !signal.aborted, '窗口列表已失效。')
      if (!items.length) { await worker.close(); return [] }
      const timer = setTimeout(() => this.clear(), 45_000)
      timer.unref()
      this.pending = { owner, items, worker, timer, stamp }
      return items
    } catch (error) { await worker.close(); throw error }
  }
  async select(owner: object, token: string, signal: AbortSignal, stamp = ''): Promise<Surface> {
    const row = this.pending
    const item = row?.items.find(candidate => candidate.token === token)
    requireThat(row && row.owner === owner && row.stamp === stamp && item, '窗口列表已过期，请重新选择。')
    this.pending = undefined
    clearTimeout(row.timer)
    const { request, close } = row.worker
    try {
      await request({ op: 'select', token }, signal)
      let latest: Observation | undefined
      return {
        kind: 'window', title: item.label, close,
        async observe(stop) {
          const value = await request<Observation>({ op: 'read' }, stop)
          latest = value
          return value
        },
        async write(before, step, stop) {
          const field = checkStep(before.fields, step, 'edit')
          checkAction(field, step.value)
          requireThat(latest && same(before, latest), lost)
          latest = undefined
          const result = await request<Observation & { effect: 'verified' | 'dispatched' }>(
            { op: 'write', id: step.id, type: field.type, value: step.value, deadline: Date.now() + 2200 }, stop)
          latest = result
          return result
        },
      }
    } catch (error) { await close(); throw error }
  }
}
