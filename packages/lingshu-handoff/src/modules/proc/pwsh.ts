/**
 * Built-in portable PowerShell 7.4 LTS resolver, version probe, and UTF-16LE
 * `-EncodedCommand` builder. NEVER reports legacy Windows PowerShell 5.1 as `available: true`.
 *
 * @module dsh-swarm/modules/proc/pwsh
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PwshEnvironmentStatus } from '../../protocol/index.js'
import { isWslPlatform } from './distro.js'

const PWSH_PROBE_TTL_MS = 30_000
const SETUP_HINT_WIN = '未检测到 PowerShell 7.x，已禁用回退至 cmd.exe / PowerShell 5.1。请运行 scripts/setup-pwsh7-win.ps1 安装项目隔离便携版 PowerShell 7.4 LTS。'
const QUOTED_EXE_START_RE = /^(\s*)(["'])([^"']+)\2(\s+)(.*)$/s
const PWSH_BINARY_OP_START_RE = /^(?:&&|\|\||\||;|>>|>|2>&1|\+|-eq\b|-ne\b|-lt\b|-le\b|-gt\b|-ge\b|-like\b|-notlike\b|-match\b|-notmatch\b|-contains\b|-in\b|-replace\b|-split\b|-join\b|-and\b|-or\b|-xor\b|-band\b|-bor\b|-bxor\b|-is\b|-as\b|-f\b)/i
const EXE_PATH_HINT_RE = /(?:[\\/]|(?:\.(?:exe|cmd|bat|ps1|com))$)/i

export const PWSH7_SETUP_HINT_WIN = SETUP_HINT_WIN

export interface ProbePwshOptions {
  readonly requirePwsh7?: boolean
  readonly forceRefresh?: boolean
}

export interface BuildPwsh7ArgsOptions {
  readonly utf8NoBom?: boolean
  readonly removeCurlAlias?: boolean
  readonly encoded?: boolean
}

interface CachedPwshProbe {
  readonly key: string
  readonly status: PwshEnvironmentStatus
  readonly expiresAt: number
}

let cachedPwshProbe: CachedPwshProbe | null = null

/** Walk upward from module dir & `cwd` to locate the project's isolated `env/win/pwsh/pwsh.exe`. */
export function findBundledPwsh7(startDir?: string): string | null {
  const exeName = process.platform === 'win32' ? 'pwsh.exe' : 'pwsh'
  const roots: string[] = []
  if (startDir) roots.push(resolve(startDir))
  try {
    roots.push(dirname(fileURLToPath(import.meta.url)))
  } catch {
    // ignore in bundled non-file contexts
  }
  roots.push(resolve(process.cwd()))

  const seen = new Set<string>()
  for (const start of roots) {
    let cursor = start
    for (let depth = 0; depth < 8; depth += 1) {
      if (seen.has(cursor)) break
      seen.add(cursor)
      const candidate = join(cursor, 'env', 'win', 'pwsh', exeName)
      if (existsSync(candidate)) return candidate
      const parent = dirname(cursor)
      if (parent === cursor) break
      cursor = parent
    }
  }
  return null
}

function findPwshOnPath(): string | null {
  const pathEnv = process.env.PATH ?? process.env.Path ?? ''
  if (!pathEnv) return null
  const sep = process.platform === 'win32' ? ';' : ':'
  const exeNames = process.platform === 'win32' ? ['pwsh.exe', 'pwsh'] : ['pwsh']
  for (const rawDir of pathEnv.split(sep)) {
    const dir = rawDir.trim().replace(/^"|"$/g, '')
    if (!dir) continue
    for (const exe of exeNames) {
      const candidate = join(dir, exe)
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

function probePwshVersion(candidatePath: string): Promise<{ ok: boolean; version?: string; major?: number; error?: string }> {
  return new Promise((resolvePromise) => {
    execFile(
      candidatePath,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'],
      { windowsHide: true, timeout: 4_000, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          resolvePromise({ ok: false, error: (stderr || error.message).trim() })
          return
        }
        const version = (stdout ?? '').trim().split(/\r?\n/)[0]?.trim() ?? ''
        const m = /^(\d+)\.\d+/.exec(version)
        const major = m ? Number(m[1]) : undefined
        if (!version || major === undefined || !Number.isFinite(major)) {
          resolvePromise({ ok: false, error: `无法解析 PowerShell 版本输出: "${version}"` })
          return
        }
        resolvePromise({ ok: true, version, major })
      },
    )
  })
}

/**
 * Probe PowerShell 7 environment with strict priority:
 * `configPwsh7Path` -> `LINGSHU_PWSH7_PATH` -> `DSH_PWSH_PATH` -> bundled `env/win/pwsh/pwsh.exe` -> system `pwsh`.
 */
export async function probePwshEnvironment(
  configPwsh7Path?: string,
  options: ProbePwshOptions = {},
): Promise<PwshEnvironmentStatus> {
  const isWin = process.platform === 'win32'
  const required = options.requirePwsh7 ?? isWin
  const cacheKey = `${process.platform}|${required ? '1' : '0'}|${configPwsh7Path ?? ''}|${process.env.LINGSHU_PWSH7_PATH ?? ''}|${process.env.DSH_PWSH_PATH ?? ''}`
  const now = Date.now()
  if (!options.forceRefresh && cachedPwshProbe && cachedPwshProbe.key === cacheKey && cachedPwshProbe.expiresAt > now) {
    return cachedPwshProbe.status
  }

  const bundledPath = findBundledPwsh7()
  const candidates: Array<{ path: string; bundled: boolean }> = []
  const seen = new Set<string>()
  const pushCandidate = (rawPath: string | undefined | null, bundled: boolean): void => {
    const trimmed = rawPath?.trim()
    if (!trimmed) return
    const key = isWin ? resolve(trimmed).toLowerCase() : resolve(trimmed)
    if (seen.has(key)) return
    seen.add(key)
    if (existsSync(trimmed)) {
      candidates.push({ path: resolve(trimmed), bundled })
    }
  }

  pushCandidate(configPwsh7Path, false)
  pushCandidate(process.env.LINGSHU_PWSH7_PATH, bundledPath !== null && process.env.LINGSHU_PWSH7_PATH !== undefined && resolve(process.env.LINGSHU_PWSH7_PATH).toLowerCase() === bundledPath.toLowerCase())
  pushCandidate(process.env.DSH_PWSH_PATH, bundledPath !== null && process.env.DSH_PWSH_PATH !== undefined && resolve(process.env.DSH_PWSH_PATH).toLowerCase() === bundledPath.toLowerCase())
  pushCandidate(bundledPath, true)
  pushCandidate(findPwshOnPath(), false)

  let lastError: string | undefined
  for (const cand of candidates) {
    const res = await probePwshVersion(cand.path)
    if (!res.ok) {
      lastError = res.error
      continue
    }
    if ((res.major ?? 0) >= 7) {
      const status: PwshEnvironmentStatus = {
        required,
        available: true,
        bundled: cand.bundled,
        path: cand.path,
        version: res.version,
        majorVersion: res.major,
        utf8Locked: true,
        curlAliasRemoved: true,
        fallbackBlocked: required,
        shadowEngine: isWin ? 'pwsh7' : (isWslPlatform() ? 'wsl-bash' : 'posix-sh'),
        checkedAt: now,
      }
      cachedPwshProbe = { key: cacheKey, status, expiresAt: now + PWSH_PROBE_TTL_MS }
      return status
    }
    lastError = `检测到 PowerShell ${res.version ?? 'unknown'}（低于 7.0），已拒绝作为 pwsh7 使用`
  }

  const fallbackEngine: PwshEnvironmentStatus['shadowEngine'] = isWin
    ? 'fallback'
    : (isWslPlatform() ? 'wsl-bash' : 'posix-sh')

  const status: PwshEnvironmentStatus = {
    required,
    available: false,
    bundled: false,
    utf8Locked: !isWin,
    curlAliasRemoved: !isWin,
    fallbackBlocked: required,
    shadowEngine: fallbackEngine,
    ...(isWin ? { setupHint: SETUP_HINT_WIN } : {}),
    ...(lastError ? { error: lastError } : (isWin ? { error: '未找到可用的 PowerShell 7.x 可执行文件' } : {})),
    checkedAt: now,
  }
  cachedPwshProbe = { key: cacheKey, status, expiresAt: now + PWSH_PROBE_TTL_MS }
  return status
}

/**
 * Normalize legacy commands starting with a quoted executable path (`"C:\...\node.exe" -e "..."`)
 * into valid PowerShell 7 call syntax (`& "C:\...\node.exe" -e "..."`), preserving string expressions.
 */
export function normalizePwsh7QuotedCommand(command: string): string {
  const m = QUOTED_EXE_START_RE.exec(command)
  if (!m) return command
  const [, indent, quote, exePath, ws, rest] = m
  if (!EXE_PATH_HINT_RE.test(exePath)) return command
  if (!rest || PWSH_BINARY_OP_START_RE.test(rest.trimStart())) return command
  return `${indent}& ${quote}${exePath}${quote}${ws}${rest}`
}

/**
 * Construct safe non-interactive PowerShell 7 arguments with UTF-8 no-BOM encoding lock
 * and `Alias:curl` removal. Uses UTF-16LE `-EncodedCommand` by default for lossless quoting.
 */
export function buildPwsh7CommandArgs(
  command: string,
  options: BuildPwsh7ArgsOptions = {},
): string[] {
  const utf8NoBom = options.utf8NoBom ?? true
  const removeCurlAlias = options.removeCurlAlias ?? true
  const encoded = options.encoded ?? true
  const normalizedCommand = normalizePwsh7QuotedCommand(command)

  const lines: string[] = []
  if (utf8NoBom) {
    lines.push(
      '[Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      "$PSDefaultParameterValues['*:Encoding'] = 'utf8NoBOM'",
    )
  }
  if (removeCurlAlias) {
    lines.push('Remove-Item Alias:curl -ErrorAction SilentlyContinue')
  }
  lines.push(
    '$global:LASTEXITCODE = 0',
    normalizedCommand,
    '$__dshOk = $?',
    'if ($LASTEXITCODE -is [int] -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
    'if (-not $__dshOk) { exit 1 }',
  )
  const script = lines.join('\n')

  if (encoded) {
    return ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]
  }
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script]
}
