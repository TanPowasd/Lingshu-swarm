/**
 * Single canonical `wsl.exe` invocation wrapper, WSL2 isolated runtime probe, and
 * POSIX clean-root / worktree sandbox shell guards.
 * Never touches user's real WSL `~/.dsh` or `~/.agents`.
 *
 * @module dsh-swarm/modules/proc/wsl
 */

import { execFile, spawn } from 'node:child_process'
import { DEFAULT_WSL_DISTRO, type WslEnvironmentStatus } from '../../protocol/index.js'
import { assertSafeWslDistro, isWslPlatform, safeWslDistro } from './distro.js'

const WSL_PROBE_TTL_MS = 30_000

/** Shared bash guard refusing unsafe `CLEAN_ROOT` values (real `~/.dsh`, `~/.agents`, `/`, `/mnt/*`). */
export const WSL_CLEAN_ROOT_GUARD = [
  'REAL_HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || printf "%s" "${HOME:-}")"',
  'CLEAN_ROOT="${LINGSHU_WSL_CLEAN_ROOT:-$REAL_HOME/.lingshu-swarm-clean}"',
  'case "$CLEAN_ROOT" in',
  '  "$REAL_HOME"|"$REAL_HOME/"|"$REAL_HOME/.dsh"|"$REAL_HOME/.dsh/"*|"$REAL_HOME/.agents"|"$REAL_HOME/.agents/"*|"/")',
  '    printf "ERROR: unsafe CLEAN_ROOT=%s\\n" "$CLEAN_ROOT" >&2; exit 2 ;;',
  '  /mnt/[a-zA-Z]|/mnt/[a-zA-Z]/*)',
  '    printf "ERROR: CLEAN_ROOT must be native ext4, got %s\\n" "$CLEAN_ROOT" >&2; exit 2 ;;',
  'esac',
].join('\n')

/** Shared bash guard ensuring `$WT` resides strictly inside `$CLEAN_ROOT/wt/` without traversal. */
export const WSL_WORKTREE_SCOPE_GUARD = [
  WSL_CLEAN_ROOT_GUARD,
  'case "$WT" in',
  '  "$CLEAN_ROOT/wt/"*) ;;',
  '  *) printf "ERROR: refusing WSL worktree outside %s/wt/: %s\\n" "$CLEAN_ROOT" "$WT" >&2; exit 2 ;;',
  'esac',
  'case "$WT" in',
  '  */../*|*/..|./*) printf "ERROR: refusing traversal path: %s\\n" "$WT" >&2; exit 2 ;;',
  'esac',
].join('\n')

export const WSL_EXECUTABLE = 'wsl.exe'

export interface ProbeWslOptions {
  readonly enabled?: boolean
  readonly forceRefresh?: boolean
}

export interface WslExecResult {
  readonly code: number
  readonly stdout: Buffer
  readonly stderr: string
}

interface CachedWslProbe {
  readonly key: string
  readonly status: WslEnvironmentStatus
  readonly expiresAt: number
}

let cachedWslProbe: CachedWslProbe | null = null

/** Decode UTF-16LE (with optional BOM) or UTF-8 output from `wsl.exe`. */
export function decodeWslConsole(buf: Buffer): string {
  const text = buf.includes(0) ? buf.toString('utf16le') : buf.toString('utf8')
  return text.replace(/^\uFEFF/, '').replace(/\uFEFF/g, '').replace(/\0/g, '')
}

/** Build validated argv for running a command inside WSL2 via `wsl.exe` (or native Linux directly). */
export function buildWslInvocation(
  distro: string,
  args: readonly string[],
  options?: { readonly cwd?: string },
): { readonly executable: string; readonly args: string[] } {
  const safe = assertSafeWslDistro(distro)
  const prefix = ['-d', safe]
  if (options?.cwd) prefix.push('--cd', options.cwd)
  return {
    executable: WSL_EXECUTABLE,
    args: [...prefix, '--exec', ...args],
  }
}

/**
 * Execute a bash script inside WSL2 (or native Linux) safely:
 * - On Windows without binary stdin: pipes script over `bash -s -- ...` (immune to `wsl.exe` quote stripping!).
 * - On Windows WITH binary stdin (e.g. tar stream): loads script via pure-ASCII base64 process substitution.
 */
export function runWslBash(
  distro: string,
  script: string,
  args: readonly string[] = [],
  options?: { readonly input?: Buffer; readonly timeoutMs?: number },
): Promise<WslExecResult> {
  const safe = assertSafeWslDistro(distro)
  return new Promise((resolvePromise) => {
    const isLinux = process.platform === 'linux'
    const hasBinaryInput = Boolean(options?.input && options.input.byteLength > 0)
    const file = isLinux ? 'bash' : WSL_EXECUTABLE
    let cmdArgs: string[]
    let stdinPayload: Buffer | undefined
    if (isLinux) {
      cmdArgs = ['-c', script, 'dsh-wsl-bridge', ...args]
      stdinPayload = hasBinaryInput ? options!.input : undefined
    } else if (hasBinaryInput) {
      const b64 = Buffer.from(script, 'utf8').toString('base64')
      cmdArgs = ['-d', safe, '--exec', 'bash', '-c', `source <(printf %s ${b64} | base64 -d)`, 'dsh-wsl-bridge', ...args]
      stdinPayload = options!.input
    } else {
      cmdArgs = ['-d', safe, '--exec', 'bash', '-s', '--', ...args]
      stdinPayload = Buffer.from(script, 'utf8')
    }

    const child = spawn(file, cmdArgs, {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    const outChunks: Buffer[] = []
    const errChunks: Buffer[] = []
    let outLen = 0
    let errLen = 0
    let settled = false

    const timer = options?.timeoutMs
      ? setTimeout(() => {
          if (settled) return
          try { child.kill('SIGKILL') } catch { /* ignore */ }
        }, options.timeoutMs)
      : null
    timer?.unref?.()

    child.stdout?.on('data', (chunk: Buffer) => {
      if (outLen < 64 * 1024 * 1024) {
        outChunks.push(chunk)
        outLen += chunk.byteLength
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (errLen < 2 * 1024 * 1024) {
        errChunks.push(chunk)
        errLen += chunk.byteLength
      }
    })

    const finish = (code: number, errMsg?: string): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolvePromise({
        code,
        stdout: Buffer.concat(outChunks),
        stderr: errMsg ? `${Buffer.concat(errChunks).toString('utf8')}\n${errMsg}`.trim() : Buffer.concat(errChunks).toString('utf8'),
      })
    }

    child.once('error', (err) => finish(1, err.message))
    child.once('close', (code) => finish(typeof code === 'number' ? code : 1))

    if (child.stdin) {
      if (stdinPayload && stdinPayload.byteLength > 0) {
        child.stdin.end(stdinPayload)
      } else {
        child.stdin.end()
      }
    }
  })
}

/**
 * Probe WSL2 distro availability and the project's isolated `$LINGSHU_WSL_CLEAN_ROOT`
 * runtime (Node, Git, `@deepseek-ai/dsh`). Never touches WSL `~/.dsh` or `~/.agents`.
 */
export async function probeWslEnvironment(
  distro: string = DEFAULT_WSL_DISTRO,
  options: ProbeWslOptions = {},
): Promise<WslEnvironmentStatus> {
  const enabled = options.enabled ?? true
  const safeDistro = safeWslDistro(distro)
  const cacheKey = `${process.platform}|${enabled ? '1' : '0'}|${safeDistro}|${process.env.LINGSHU_WSL_CLEAN_ROOT ?? ''}`
  const now = Date.now()
  if (!options.forceRefresh && cachedWslProbe && cachedWslProbe.key === cacheKey && cachedWslProbe.expiresAt > now) {
    return cachedWslProbe.status
  }

  const plat: WslEnvironmentStatus['platform'] =
    process.platform === 'win32' || process.platform === 'linux' || process.platform === 'darwin'
      ? process.platform
      : 'other'

  if (!enabled) {
    const status: WslEnvironmentStatus = {
      platform: plat,
      inWsl: isWslPlatform(),
      enabled: false,
      available: false,
      distro: safeDistro,
      isolatedEnvReady: false,
      checkedAt: now,
    }
    cachedWslProbe = { key: cacheKey, status, expiresAt: now + WSL_PROBE_TTL_MS }
    return status
  }

  if (process.platform !== 'win32' && process.platform !== 'linux') {
    const status: WslEnvironmentStatus = {
      platform: plat,
      inWsl: false,
      enabled: true,
      available: false,
      isolatedEnvReady: false,
      setupHint: '当前系统不支持内置 WSL2 执行底座。',
      checkedAt: now,
    }
    cachedWslProbe = { key: cacheKey, status, expiresAt: now + WSL_PROBE_TTL_MS }
    return status
  }

  if (process.platform === 'win32') {
    const listRes = await new Promise<WslExecResult>((resolvePromise) => {
      execFile(WSL_EXECUTABLE, ['-l', '-q'], { windowsHide: true, timeout: 6_000, encoding: 'buffer' }, (err, stdout, stderr) => {
        const outBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? '')
        const errStr = Buffer.isBuffer(stderr) ? decodeWslConsole(stderr) : String(stderr ?? '')
        resolvePromise({ code: err ? 1 : 0, stdout: outBuf, stderr: err ? (errStr || err.message) : errStr })
      })
    })
    if (listRes.code !== 0) {
      const status: WslEnvironmentStatus = {
        platform: plat,
        inWsl: false,
        enabled: true,
        available: false,
        distro: safeDistro,
        isolatedEnvReady: false,
        setupHint: '未检测到 WSL2，请先运行 `wsl --install -d Ubuntu-24.04`（当前自动使用 Windows 本机工作树）。',
        error: listRes.stderr.trim() || 'wsl.exe 不可用',
        checkedAt: now,
      }
      cachedWslProbe = { key: cacheKey, status, expiresAt: now + WSL_PROBE_TTL_MS }
      return status
    }

    const distros = decodeWslConsole(listRes.stdout).split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    if (!distros.some(d => d.toLowerCase() === safeDistro.toLowerCase())) {
      const status: WslEnvironmentStatus = {
        platform: plat,
        inWsl: false,
        enabled: true,
        available: false,
        distro: safeDistro,
        isolatedEnvReady: false,
        setupHint: `未找到 WSL2 发行版 "${safeDistro}"（已安装：${distros.join(', ') || '无'}）。`,
        checkedAt: now,
      }
      cachedWslProbe = { key: cacheKey, status, expiresAt: now + WSL_PROBE_TTL_MS }
      return status
    }
  }

  const probeScript = [
    'REAL_HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || printf "%s" "${HOME:-}")"',
    'CLEAN_ROOT="${LINGSHU_WSL_CLEAN_ROOT:-$REAL_HOME/.lingshu-swarm-clean}"',
    'GIT_V="$(git --version 2>/dev/null || true)"',
    'NODE_V="$("$CLEAN_ROOT/node/bin/node" --version 2>/dev/null || true)"',
    'DSH_OK=0',
    '[ -f "$CLEAN_ROOT/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js" ] && DSH_OK=1',
    'printf "CLEAN_ROOT=%s\\nGIT=%s\\nNODE=%s\\nDSH=%s\\n" "$CLEAN_ROOT" "$GIT_V" "$NODE_V" "$DSH_OK"',
  ].join('\n')

  const probeRes = await runWslBash(safeDistro, probeScript, [], { timeoutMs: 8_000 })
  if (probeRes.code !== 0) {
    const status: WslEnvironmentStatus = {
      platform: plat,
      inWsl: isWslPlatform(),
      enabled: true,
      available: false,
      distro: safeDistro,
      isolatedEnvReady: false,
      error: probeRes.stderr.trim() || 'WSL2 探针执行失败',
      setupHint: '请确认 WSL2 可正常启动，并运行 `scripts/dsh-wsl.ps1 -Setup` 初始化隔离环境。',
      checkedAt: now,
    }
    cachedWslProbe = { key: cacheKey, status, expiresAt: now + WSL_PROBE_TTL_MS }
    return status
  }

  const kv: Record<string, string> = {}
  for (const line of probeRes.stdout.toString('utf8').split(/\r?\n/)) {
    const eq = line.indexOf('=')
    if (eq > 0) kv[line.slice(0, eq)] = line.slice(eq + 1).trim()
  }
  const cleanRoot = kv.CLEAN_ROOT || undefined
  const gitVersion = kv.GIT || undefined
  const nodeVersion = kv.NODE || undefined
  const isolatedEnvReady = kv.DSH === '1' && Boolean(nodeVersion)

  const status: WslEnvironmentStatus = {
    platform: plat,
    inWsl: isWslPlatform(),
    enabled: true,
    available: true,
    distro: safeDistro,
    ...(cleanRoot ? { cleanRoot } : {}),
    isolatedEnvReady,
    ...(nodeVersion ? { nodeVersion } : {}),
    ...(gitVersion ? { gitVersion } : {}),
    ...(!isolatedEnvReady
      ? { setupHint: 'WSL2 已就绪，但隔离运行时未初始化；运行 `scripts/dsh-wsl.ps1 -Setup` 即可启用 `wsl:dsh`。' }
      : {}),
    checkedAt: now,
  }
  cachedWslProbe = { key: cacheKey, status, expiresAt: now + WSL_PROBE_TTL_MS }
  return status
}
