/**
 * Single canonical process execution primitives:
 * - Full process-tree kill (`taskkill /T /F` on Windows, `-pgid` `SIGKILL` on POSIX/WSL)
 * - Shell-free Windows `.cmd` shim unwrapping (`resolveWin32Command`)
 * - Bounded streaming line reader (`attachLineReader`)
 * - Dual-engine command runner (`execDualEngineCommand`: `pwsh7` / `wsl-bash` / `posix-sh`)
 *
 * @module dsh-swarm/modules/proc/exec
 */

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DEFAULT_WSL_DISTRO } from '../../protocol/index.js'
import { SAFE_WSL_DISTRO_RE, windowsPathToWslPath } from './distro.js'
import { scrubVerifyEnv } from './env.js'
import { normalizeTerminalLine, smartPruneCommandOutput } from './prune.js'
import {
  buildPwsh7CommandArgs,
  findBundledPwsh7,
  probePwshEnvironment,
  PWSH7_SETUP_HINT_WIN,
} from './pwsh.js'
import { buildWslInvocation, WSL_EXECUTABLE } from './wsl.js'

const DEFAULT_MAX_TAIL_LINES = 30
const DEFAULT_MAX_LINE_CHARS = 240
const DEFAULT_MAX_CAPTURE_BYTES = 2 * 1024 * 1024 // 2 MiB rolling cap
const DEFAULT_TIMEOUT_MS = 120_000
const MAX_PENDING_LINE_CHARS = 64 * 1024 // 64 KiB single-line ceiling

export type ShellEngine = 'pwsh7' | 'wsl-bash' | 'posix-sh'

export interface ResolvedWinCommand {
  readonly executable: string
  readonly args: string[]
}

export interface ExecDualEngineOptions {
  readonly command: string
  readonly cwd: string
  readonly engine?: ShellEngine
  readonly wslDistro?: string
  readonly env?: NodeJS.ProcessEnv
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly onLine?: (line: string, stream: 'stdout' | 'stderr') => void
  readonly pwsh7Path?: string
  readonly requirePwsh7?: boolean
  readonly scrubEnv?: boolean
  readonly logDir?: string
  readonly logLabel?: string
  readonly maxOutputChars?: number
  readonly maxTailLines?: number
}

export interface ExecDualEngineResult {
  readonly code: number
  readonly engine: ShellEngine | 'fallback'
  readonly timedOut: boolean
  readonly aborted: boolean
  readonly stdout: string
  readonly stderr: string
  readonly prunedOutput: string
  readonly tailLines: string[]
  readonly logPath?: string
  readonly durationMs: number
  readonly error?: string
}

/** Single-quote an argument for PowerShell 7. */
export function quotePwshSingle(arg: string): string {
  return `'${arg.replace(/'/g, "''")}'`
}

/** Single-quote an argument for POSIX shells. */
export function shellQuotePosix(arg: string): string {
  return `'${arg.replace(/'/g, "'\\''")}'`
}

/**
 * Kill a spawned command and all of its descendants safely across Windows and POSIX/WSL.
 * On Windows, NEVER call `child.kill()` synchronously before `taskkill /T /F` completes,
 * otherwise parent shells exit first and grandchildren become orphaned pipe holders.
 */
export function killProcessTree(pid: number | undefined, onFallback?: () => void): void {
  if (!pid || !Number.isInteger(pid) || pid <= 0) {
    onFallback?.()
    return
  }
  if (process.platform === 'win32') {
    try {
      execFile('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, timeout: 5_000 }, (err) => {
        if (err) onFallback?.()
      })
    } catch {
      onFallback?.()
    }
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // already exited
    }
  }
}

/** Awaitable wrapper killing a `ChildProcess` tree cleanly across Windows & POSIX/WSL. */
export async function killChildProcessTree(child: ChildProcess): Promise<void> {
  const pid = child.pid
  if (pid === undefined || child.exitCode !== null) return
  if (process.platform === 'win32') {
    await new Promise<void>((resolvePromise) => {
      try {
        const killer = execFile('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, timeout: 5_000 }, () => {
          resolvePromise()
        })
        killer.on('error', () => {
          try { child.kill('SIGKILL') } catch { /* ignore */ }
          resolvePromise()
        })
      } catch {
        try { child.kill('SIGKILL') } catch { /* ignore */ }
        resolvePromise()
      }
    })
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try { child.kill('SIGKILL') } catch { /* ignore */ }
  }
}

function parseCmdShimJsEntry(shimPath: string): string | null {
  try {
    const content = readFileSync(shimPath, 'utf8').slice(0, 16_384)
    const dir = dirname(shimPath)
    const dp0Re = /%(?:~dp0|dp0%)\\([^"'\r\n]+?\.(?:mjs|cjs|js))/gi
    let m: RegExpExecArray | null
    while ((m = dp0Re.exec(content)) !== null) {
      const candidate = resolve(dir, m[1].replace(/\//g, '\\'))
      if (existsSync(candidate)) return candidate
    }
    const baseRe = /\$basedir\/([^"'\r\n]+?\.(?:mjs|cjs|js))/gi
    while ((m = baseRe.exec(content)) !== null) {
      const candidate = resolve(dir, m[1])
      if (existsSync(candidate)) return candidate
    }
  } catch {
    // unreadable shim; fall back below
  }
  return null
}

/**
 * Resolve an executable on Windows without invoking a command shell (CVE-2024-27980 safe).
 * Prefers `.exe`/`.com`, unwraps npm/pnpm `.cmd` shims to `node <entry.js>`, and falls back
 * to portable PowerShell 7 `-EncodedCommand` only for opaque `.cmd`/`.bat` wrappers.
 */
export function resolveWin32Command(
  executable: string,
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
): ResolvedWinCommand {
  if (process.platform !== 'win32' || executable.toLowerCase() === WSL_EXECUTABLE) {
    return { executable, args: [...args] }
  }
  const hasSep = executable.includes('\\') || executable.includes('/')
  const lower = executable.toLowerCase()
  if (hasSep) {
    if (lower.endsWith('.cmd') || lower.endsWith('.bat')) {
      const js = parseCmdShimJsEntry(executable)
      if (js !== null) return { executable: process.execPath, args: [js, ...args] }
      const pwsh = findBundledPwsh7() ?? 'pwsh'
      const cmdStr = `& ${quotePwshSingle(executable)} ${args.map(quotePwshSingle).join(' ')}`
      return { executable: pwsh, args: buildPwsh7CommandArgs(cmdStr) }
    }
    return { executable, args: [...args] }
  }

  const pathEnv = env?.PATH ?? env?.Path ?? process.env.PATH ?? process.env.Path ?? ''
  const dirs = pathEnv.split(';').map(d => d.trim().replace(/^"|"$/g, '')).filter(Boolean)

  for (const dir of dirs) {
    for (const ext of ['.exe', '.com']) {
      const candidate = join(dir, executable.toLowerCase().endsWith(ext) ? executable : `${executable}${ext}`)
      if (existsSync(candidate)) return { executable: candidate, args: [...args] }
    }
  }
  for (const dir of dirs) {
    for (const ext of ['.cmd', '.bat']) {
      const candidate = join(dir, executable.toLowerCase().endsWith(ext) ? executable : `${executable}${ext}`)
      if (existsSync(candidate)) {
        const js = parseCmdShimJsEntry(candidate)
        if (js !== null) return { executable: process.execPath, args: [js, ...args] }
        const pwsh = findBundledPwsh7() ?? 'pwsh'
        const cmdStr = `& ${quotePwshSingle(candidate)} ${args.map(quotePwshSingle).join(' ')}`
        return { executable: pwsh, args: buildPwsh7CommandArgs(cmdStr) }
      }
    }
  }
  return { executable, args: [...args] }
}

/** Attach a bounded line-by-line reader to a child stdout/stderr stream. */
export function attachLineReader(
  stream: NodeJS.ReadableStream | null,
  kind: 'stdout' | 'stderr',
  onChunk: (text: string) => void,
  onLine?: (line: string, kind: 'stdout' | 'stderr') => void,
  maxPendingChars = MAX_PENDING_LINE_CHARS,
): void {
  if (!stream) return
  let pending = ''
  stream.on('data', (chunk: Buffer | string) => {
    const str = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk
    onChunk(str)
    if (!onLine) return
    pending += str
    if (pending.length > maxPendingChars && !pending.includes('\n')) {
      try { onLine(pending.slice(0, maxPendingChars), kind) } catch { /* isolate observer */ }
      pending = pending.slice(maxPendingChars)
    }
    const parts = pending.split(/\r?\n/)
    pending = parts.pop() ?? ''
    for (const line of parts) {
      try { onLine(line, kind) } catch { /* isolate observer */ }
    }
  })
  stream.on('end', () => {
    if (onLine && pending.length > 0) {
      try { onLine(pending, kind) } catch { /* ignore */ }
      pending = ''
    }
  })
}

/**
 * Execute a shell command using the dual-engine runtime (`pwsh7` on Windows,
 * `wsl-bash` inside WSL2, or `posix-sh` on native Linux/macOS) with secret scrubbing,
 * timeout/abort full process-tree cleanup, and AI-friendly output pruning.
 */
export async function execDualEngineCommand(
  options: ExecDualEngineOptions,
): Promise<ExecDualEngineResult> {
  const startedAt = Date.now()
  const isWin = process.platform === 'win32'
  const engine: ShellEngine = options.engine ?? (isWin ? 'pwsh7' : 'posix-sh')
  const timeoutMs = Math.max(1_000, Math.trunc(options.timeoutMs ?? DEFAULT_TIMEOUT_MS))
  const shouldScrub = options.scrubEnv ?? true
  const env = shouldScrub ? scrubVerifyEnv(options.env ?? process.env) : { ...(options.env ?? process.env) }

  if (options.signal?.aborted) {
    return {
      code: 1, engine, timedOut: false, aborted: true, stdout: '', stderr: '',
      prunedOutput: '验证已取消（AbortSignal）', tailLines: ['验证已取消（AbortSignal）'], durationMs: 0,
    }
  }

  let file: string
  let args: string[]
  let spawnCwd: string | undefined = options.cwd
  let detached = false
  let wslStdinScript: string | undefined

  if (engine === 'pwsh7') {
    const requirePwsh7 = options.requirePwsh7 ?? isWin
    const probe = await probePwshEnvironment(options.pwsh7Path, { requirePwsh7 })
    if (!probe.available || !probe.path) {
      const msg = probe.setupHint ?? probe.error ?? PWSH7_SETUP_HINT_WIN
      return {
        code: 1, engine: 'fallback', timedOut: false, aborted: false, stdout: '', stderr: msg,
        prunedOutput: msg, tailLines: [msg], durationMs: Date.now() - startedAt, error: msg,
      }
    }
    file = probe.path
    args = buildPwsh7CommandArgs(options.command, { utf8NoBom: true, removeCurlAlias: true, encoded: true })
  } else if (engine === 'wsl-bash') {
    const distro = options.wslDistro?.trim() || DEFAULT_WSL_DISTRO
    if (!SAFE_WSL_DISTRO_RE.test(distro)) {
      const msg = `非法 WSL 发行版名称 "${distro}"，已拒绝执行`
      return {
        code: 1, engine: 'fallback', timedOut: false, aborted: false, stdout: '', stderr: msg,
        prunedOutput: msg, tailLines: [msg], durationMs: Date.now() - startedAt, error: msg,
      }
    }
    const wslNodePathBootstrap = 'clean="${LINGSHU_WSL_CLEAN_ROOT:-$HOME/.lingshu-swarm-clean}"; [ -d "$clean/node/bin" ] && export PATH="$clean/node/bin:$PATH"'
    if (process.platform === 'linux') {
      file = 'bash'
      args = ['-lc', `${wslNodePathBootstrap}\n${options.command}`]
      detached = true
    } else {
      const inv = buildWslInvocation(distro, ['bash', '-l', '-s'], { cwd: windowsPathToWslPath(options.cwd) })
      file = inv.executable
      args = inv.args
      wslStdinScript = `${wslNodePathBootstrap}\n${options.command}\n`
      spawnCwd = undefined
    }
  } else {
    file = 'bash'
    args = ['-lc', options.command]
    detached = process.platform !== 'win32'
  }

  return new Promise((resolvePromise) => {
    const child = spawn(file, args, {
      ...(spawnCwd ? { cwd: spawnCwd } : {}),
      windowsHide: true,
      detached,
      stdio: [wslStdinScript !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      env,
    })
    if (wslStdinScript !== undefined && child.stdin) {
      child.stdin.end(wslStdinScript, 'utf8')
    }

    let stdoutBuf = ''
    let stderrBuf = ''
    let combinedBuf = ''
    let settled = false
    let timedOut = false
    let aborted = false
    const appendCap = (prev: string, chunk: string): string => {
      const next = prev + chunk
      return next.length > DEFAULT_MAX_CAPTURE_BYTES ? next.slice(next.length - DEFAULT_MAX_CAPTURE_BYTES) : next
    }

    attachLineReader(child.stdout, 'stdout', (c) => { stdoutBuf = appendCap(stdoutBuf, c); combinedBuf = appendCap(combinedBuf, c) }, options.onLine)
    attachLineReader(child.stderr, 'stderr', (c) => { stderrBuf = appendCap(stderrBuf, c); combinedBuf = appendCap(combinedBuf, c) }, options.onLine)

    const killAndSettle = (): void => {
      killProcessTree(child.pid, () => { try { child.kill() } catch { /* ignore */ } })
    }
    const onAbort = (): void => { if (!settled) { aborted = true; killAndSettle() } }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => { if (!settled) { timedOut = true; killAndSettle() } }, timeoutMs)
    timer.unref?.()

    const finish = (code: number, error?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      const pruned = smartPruneCommandOutput(combinedBuf || error || '', {
        maxChars: options.maxOutputChars,
        maxTailLines: options.maxTailLines,
        logDir: options.logDir,
        label: options.logLabel,
      })
      const tailLines = [...pruned.tailLines]
      if (timedOut) tailLines.push(`[timeout] 验证命令超过 ${timeoutMs}ms，已强制终止进程树`)
      else if (aborted) tailLines.push('[aborted] 验证命令已中止并回收进程树')
      else if (error && tailLines.length === 0) tailLines.push(normalizeTerminalLine(error, DEFAULT_MAX_LINE_CHARS))

      resolvePromise({
        code, engine, timedOut, aborted, stdout: stdoutBuf, stderr: stderrBuf,
        prunedOutput: pruned.text,
        tailLines: tailLines.slice(-(options.maxTailLines ?? DEFAULT_MAX_TAIL_LINES)),
        ...(pruned.logPath ? { logPath: pruned.logPath } : {}),
        durationMs: Date.now() - startedAt,
        ...(error ? { error } : {}),
      })
    }

    child.once('error', (err) => finish(1, err.message))
    child.once('close', (code) => finish(typeof code === 'number' ? code : 1))
  })
}
