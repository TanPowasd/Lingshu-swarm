import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { Notice, requireThat } from '../types.js'

export function executable(): string | undefined {
  const dirs = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
  const candidates = process.platform === 'win32'
    ? dirs.flatMap(dir => dir ? [join(dir, 'Microsoft/Edge/Application/msedge.exe'), join(dir, 'Google/Chrome/Application/chrome.exe')] : [])
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']
  return candidates.find(file => existsSync(file))
}
interface Packet { id?: number; result?: unknown; error?: unknown }
const disconnected = '隔离浏览器已断开，请关闭并重新打开工作区。'
const timedOut = '隔离浏览器响应超时，请重新打开工作区。'
const maxPacket = 3 * 1024 * 1024

// Each instance owns exactly one disposable process. No network debugger, shared profile or extension.
export async function openPipe(file: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const profile = await mkdtemp(join(tmpdir(), 'lingshu-sky-'))
  const removeProfile = () => rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => {})
  const launch = () => spawn(file, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions',
    '--disable-component-update', '--disable-background-networking', '--disable-default-apps', '--disable-breakpad',
    '--disable-features=Translate,OptimizationHints,MediaRouter,msEdgeFirstRunExperience',
    '--mute-audio', '--disable-notifications', '--disable-session-crashed-bubble',
    '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-gpu', '--remote-debugging-pipe',
    '--user-data-dir=' + profile, 'about:blank',
  ], { cwd: profile, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true })
  let child: ReturnType<typeof launch>
  try { child = launch() } catch (error) { await removeProfile(); throw error }
  const input = child.stdio[3] as Writable
  const output = child.stdio[4] as Readable
  let id = 0
  let buffer = ''
  let closed = false
  let failure = disconnected
  const pending = new Map<number, (packet?: Packet) => void>()
  function close() {
    if (closed) return
    closed = true
    for (const settle of [...pending.values()]) settle()
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      if (!input.destroyed) input.end(JSON.stringify({ id: ++id, method: 'Browser.close' }) + '\0')
      const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill() }, 1300)
      timer.unref()
      child.once('exit', () => clearTimeout(timer))
    }
  }
  child.once('error', close)
  child.stderr?.on('error', close)
  child.stderr?.on('data', (data: Buffer) => {
    if (data.includes('requires a non-default data directory')) {
      failure = '浏览器无法识别独立配置目录，请检查宿主用户目录、AppData 和本机浏览器策略。'
      close()
    }
  })
  const cleaned = new Promise<void>(resolve => {
    child.once('close', () => { close(); void removeProfile().then(resolve) })
  })
  input.on('error', close)
  output.on('error', close)
  output.on('end', close)
  output.setEncoding('utf8')
  output.on('data', (data: string) => {
    if (closed) return
    buffer += data
    if (buffer.length > maxPacket) { close(); return }
    let end: number
    while ((end = buffer.indexOf('\0')) >= 0) {
      const line = buffer.slice(0, end)
      buffer = buffer.slice(end + 1)
      if (!line) continue
      try {
        const packet = JSON.parse(line) as Packet
        if (packet.id) pending.get(packet.id)?.(packet)
      } catch { close(); return }
    }
  })
  async function call<T>(method: string, params: object, signal: AbortSignal, sessionId?: string): Promise<T> {
    signal.throwIfAborted()
    requireThat(!closed && !input.destroyed, disconnected)
    const number = ++id
    const line = JSON.stringify({ id: number, method, params, sessionId }) + '\0'
    return new Promise<T>((resolve, reject) => {
      const cancel = () => finish(signal.reason ?? new Notice(disconnected))
      const timer = setTimeout(() => { finish(new Notice(timedOut)); close() }, 8000)
      function finish(error?: Error, value?: unknown) {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        pending.delete(number)
        if (error) reject(error)
        else resolve(value as T)
      }
      pending.set(number, packet => {
        if (!packet) finish(new Notice(failure + '（' + method + '）'))
        else if (packet.error) finish(new Notice('浏览器不支持本次操作。请检查版本和本机策略。（' + method + '）'))
        else finish(undefined, packet.result)
      })
      signal.addEventListener('abort', cancel, { once: true })
      input.write(line, error => { if (error) close() })
    })
  }
  try {
    const { targetId } = await call<{ targetId: string }>('Target.createTarget', { url: 'about:blank' }, signal)
    const { sessionId } = await call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true }, signal)
    const page = <T>(method: string, params: object, stop: AbortSignal) => call<T>(method, params, stop, sessionId)
    await Promise.all([
      call('Browser.setDownloadBehavior', { behavior: 'deny' }, signal),
      page('Emulation.setDeviceMetricsOverride', { width: 960, height: 684, deviceScaleFactor: 1, mobile: false }, signal),
      page('Network.enable', {}, signal).then(() => page('Network.setBlockedURLs', { urls: ['*'] }, signal)),
    ])
    return { page, close: () => { close(); return cleaned } }
  } catch (error) { close(); await cleaned; throw error }
}
