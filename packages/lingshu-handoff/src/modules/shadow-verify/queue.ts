/**
 * Verified Shadow Integration Queue (`shadow-verify`).
 * Zero LLM tokens: maintains one exclusive lightweight shadow Git worktree per repo,
 * runs verification via `modules/proc` dual-engine runtime (without holding `repoLocks`),
 * and commits transactional `landTree` onto `rootCwd` ONLY when exit code is `0`.
 *
 * @module dsh-swarm/modules/shadow-verify/queue
 */

import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { SwarmEventBus } from '../../kernel/index.js'
import type { DefaultAgentEnv, LandResult, RosterMember, ShadowVerifyStatus } from '../../protocol/index.js'
import { execDualEngineCommand, smartPruneCommandOutput, type ShellEngine } from '../proc/index.js'
import {
  copySmallUntrackedFiles,
  ensureGitExclude,
  linkCompatibleNodeModules,
  resolveManagedWorktreeRoots,
  runGit,
  snapshotTrackedWorkingTree,
  unlinkAllWorktreeLinks,
  withRepoLock,
  type SwarmWorktreeManager,
} from '../workspace/index.js'
import { detectShadowVerifyCommand } from './detect.js'

export const INTEGRATION_SUBDIR = 'integration'
export const SWARM_DIR = '.dsh-swarm'
export const LOGS_SUBDIR = 'logs'
export const DEFAULT_VERIFY_TIMEOUT_MS = 120_000
const MAX_TAIL_LINE_CHARS = 240

/** Dedicated per-repo queue serializing shadow integration runs independently of `repoLocks`. */
const shadowLocks = new Map<string, Promise<void>>()

/** Minimal sink interface accepting `LiveTelemetryHub` without coupling modules. */
export interface ShadowTelemetrySink {
  updateShadowVerify(rootSessionId: string, status: ShadowVerifyStatus | null): void
}

export interface VerifyAndLandParams {
  readonly rootCwd: string
  readonly member: Pick<RosterMember, 'name' | 'workspacePath' | 'workspaceMode' | 'baseSha'> & {
    readonly agentEnv?: RosterMember['agentEnv']
  }
  readonly worktrees: SwarmWorktreeManager
  readonly includeFiles?: readonly string[]
  readonly verifyCommand?: string
  readonly skipVerify?: boolean
  readonly verifyTimeoutMs?: number
  readonly telemetry?: ShadowTelemetrySink
  readonly events?: SwarmEventBus
  readonly rootSessionId?: string
  readonly signal?: AbortSignal
  /** Override dual-engine shell selection (`'pwsh7'` | `'wsl-bash'` | `'posix-sh'`). */
  readonly engine?: ShellEngine
  /** WSL2 distro name when `engine === 'wsl-bash'` or `member.agentEnv === 'wsl'`. */
  readonly wslDistro?: string
  /** Optional explicit PowerShell 7 executable path. */
  readonly pwsh7Path?: string
  /** Block legacy PowerShell 5.1 / cmd.exe fallback on Windows (default `true`). */
  readonly requirePwsh7?: boolean
  /** Override raw verification log directory (default `<rootCwd>/.dsh-swarm/logs`). */
  readonly logDir?: string
  /** Whether WSL2 execution backend is enabled in plugin config (default `true`). */
  readonly wslEnabled?: boolean
  /** Default execution environment preference (`'auto' | 'wsl' | 'host'`). */
  readonly defaultAgentEnv?: DefaultAgentEnv
  /** Whether WSL2 runtime is probed ready on this Windows host. */
  readonly wslAvailable?: boolean
}

function cmpPath(p: string): string {
  const s = resolve(p).replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? s.toLowerCase() : s
}

export function isSamePathMaybeWsl(a: string, b: string): boolean {
  if (process.platform === 'win32' && a.startsWith('/')) return false
  return cmpPath(a) === cmpPath(b)
}

function lstatExists(targetPath: string): boolean {
  try {
    lstatSync(targetPath)
    return true
  } catch {
    return false
  }
}

export async function withShadowLock<T>(rootCwd: string, fn: () => Promise<T>): Promise<T> {
  const key = cmpPath(rootCwd)
  const prev = shadowLocks.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((r) => { release = r })
  const chain = prev.then(() => gate, () => gate)
  shadowLocks.set(key, chain)
  await prev
  try {
    return await fn()
  } finally {
    release()
    if (shadowLocks.get(key) === chain) shadowLocks.delete(key)
  }
}

/** Resolve the exclusive shadow integration worktree path (native ext4 on WSL `/mnt/*`). */
export function resolveShadowTreePath(rootCwd: string): string {
  const roots = resolveManagedWorktreeRoots(rootCwd)
  return roots.nativeWtRoot !== null
    ? join(roots.nativeWtRoot, INTEGRATION_SUBDIR)
    : join(roots.rootCwd, SWARM_DIR, INTEGRATION_SUBDIR)
}

export function emitShadowStatus(
  telemetry: ShadowTelemetrySink | undefined,
  events: SwarmEventBus | undefined,
  rootSessionId: string | undefined,
  status: ShadowVerifyStatus | null,
): void {
  if (!rootSessionId) return
  telemetry?.updateShadowVerify(rootSessionId, status)
  events?.emit('shadow:status', { sessionId: rootSessionId, status, ts: Date.now() })
}

export function truncateLine(line: string): string {
  const clean = line.replace(/\r$/, '')
  return clean.length <= MAX_TAIL_LINE_CHARS ? clean : `${clean.slice(0, Math.max(0, MAX_TAIL_LINE_CHARS - 1))}…`
}

export function extractTailLines(combined: string, logDir?: string, label?: string): string[] {
  return smartPruneCommandOutput(combined, {
    maxChars: 4_000,
    maxTailLines: 30,
    maxLineChars: MAX_TAIL_LINE_CHARS,
    logDir,
    label,
  }).tailLines
}

const WIN32_SYNTAX_RE = /(?:^|[\s"'=])[A-Za-z]:\\|\.(?:ps1|cmd|bat|exe)(?=[\s"']|$)|\$env:|(?<!&)&(?!&)\s*["']/i
const USES_NODE_PM_RE = /(?:^|[\s;&|])(?:npm|pnpm|npx|vitest|tsc)(?=[\s;&|]|$)/i
const WIN32_NATIVE_PKG_RE = /(?:^|-)win32-/i

function hasWin32NativeNodeModules(rootCwd: string): boolean {
  const nmDir = join(rootCwd, 'node_modules')
  if (!existsSync(nmDir)) return false
  for (const scope of ['@esbuild', '@swc', '@rollup']) {
    const scopeDir = join(nmDir, scope)
    if (!existsSync(scopeDir)) continue
    try {
      if (readdirSync(scopeDir, { encoding: 'utf8' }).some(entry => WIN32_NATIVE_PKG_RE.test(entry))) {
        return true
      }
    } catch {
      // ignore unreadable scope directory
    }
  }
  const binDir = join(nmDir, '.bin')
  if (existsSync(binDir)) {
    try {
      if (readdirSync(binDir, { encoding: 'utf8' }).some(entry => entry.toLowerCase().endsWith('.cmd'))) {
        return true
      }
    } catch {
      // ignore unreadable .bin directory
    }
  }
  return false
}

/**
 * Check whether a shadow verification command can safely run under `wsl-bash` from Windows
 * without PowerShell/Win32 syntax mismatches or Windows-native `node_modules` ABI crashes.
 */
export function isCommandWslCompatible(command: string, rootCwd: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) return false
  if (WIN32_SYNTAX_RE.test(trimmed)) return false
  if (USES_NODE_PM_RE.test(trimmed) && hasWin32NativeNodeModules(rootCwd)) return false
  return true
}

export function resolveDefaultEngine(
  explicitEngine: ShellEngine | undefined,
  member: VerifyAndLandParams['member'],
  resolvedCommand: string,
  rootCwd: string,
  opts: { readonly wslEnabled?: boolean; readonly defaultAgentEnv?: DefaultAgentEnv; readonly wslAvailable?: boolean },
): ShellEngine {
  if (explicitEngine) return explicitEngine
  if (process.platform !== 'win32') return 'posix-sh'
  if (member.agentEnv === 'wsl' || (member.workspacePath?.startsWith('/') ?? false)) return 'wsl-bash'
  const wslEnabled = opts.wslEnabled ?? true
  if (wslEnabled && opts.defaultAgentEnv !== 'host' && opts.wslAvailable === true && isCommandWslCompatible(resolvedCommand, rootCwd)) {
    return 'wsl-bash'
  }
  return 'pwsh7'
}

async function removeShadowWorktreeDir(rootCwd: string, shadowPath: string): Promise<void> {
  if (!lstatExists(shadowPath)) return
  if (lstatSync(shadowPath).isSymbolicLink()) {
    unlinkSync(shadowPath)
    return
  }
  unlinkAllWorktreeLinks(shadowPath)
  const rmRes = await runGit(rootCwd, ['worktree', 'remove', '--force', shadowPath])
  if (rmRes.code !== 0 && lstatExists(shadowPath)) {
    unlinkAllWorktreeLinks(shadowPath)
    rmSync(shadowPath, { recursive: true, force: true })
  }
  await runGit(rootCwd, ['worktree', 'prune'])
}

export async function syncShadowTreeToRoot(
  rootCwd: string,
  shadowPath: string,
  headSha: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return withRepoLock(rootCwd, async () => {
    await ensureGitExclude(rootCwd)
    const snap = await snapshotTrackedWorkingTree(rootCwd, headSha)
    if (!snap.ok) return { ok: false, error: snap.reason }
    mkdirSync(dirname(shadowPath), { recursive: true })

    if (lstatExists(shadowPath) && existsSync(join(shadowPath, '.git'))) {
      unlinkAllWorktreeLinks(shadowPath)
      const resetRes = await runGit(shadowPath, ['checkout', '--detach', '--force', snap.baseSha])
      if (resetRes.code !== 0) await removeShadowWorktreeDir(rootCwd, shadowPath)
      else {
        const cleanRes = await runGit(shadowPath, ['clean', '-fd'])
        if (cleanRes.code !== 0) await removeShadowWorktreeDir(rootCwd, shadowPath)
      }
    }

    if (!lstatExists(shadowPath)) {
      await runGit(rootCwd, ['worktree', 'prune'])
      const addRes = await runGit(rootCwd, ['worktree', 'add', '--detach', shadowPath, snap.baseSha])
      if (addRes.code !== 0) return { ok: false, error: `创建影子验证工作树失败：${addRes.stderr.trim()}` }
    }

    await copySmallUntrackedFiles(rootCwd, shadowPath)
    linkCompatibleNodeModules(rootCwd, shadowPath)
    return { ok: true }
  })
}

/** Remove the exclusive shadow integration worktree cleanly (unlinking junctions/symlinks first). */
export async function cleanupShadowTree(rootCwd: string): Promise<void> {
  return withShadowLock(rootCwd, async () => {
    const roots = resolveManagedWorktreeRoots(rootCwd)
    const candidates = [resolve(roots.rootCwd, SWARM_DIR, INTEGRATION_SUBDIR)]
    if (roots.nativeWtRoot !== null) candidates.push(resolve(roots.nativeWtRoot, INTEGRATION_SUBDIR))
    await withRepoLock(rootCwd, async () => {
      for (const shadowPath of candidates) {
        if (lstatExists(shadowPath)) await removeShadowWorktreeDir(rootCwd, shadowPath)
      }
    })
  })
}

/**
 * Verify a candidate worker tree inside the exclusive shadow integration tree BEFORE
 * committing changes to `rootCwd`.
 */
export async function verifyAndLand(params: VerifyAndLandParams): Promise<LandResult> {
  const {
    rootCwd,
    member,
    worktrees,
    includeFiles,
    verifyCommand,
    skipVerify = false,
    verifyTimeoutMs = DEFAULT_VERIFY_TIMEOUT_MS,
    telemetry,
    events,
    rootSessionId,
    signal,
    engine: explicitEngine,
    wslDistro,
    pwsh7Path,
    requirePwsh7,
    logDir,
    wslEnabled,
    defaultAgentEnv,
    wslAvailable,
  } = params

  const isWslRemote = process.platform === 'win32'
    && (member.agentEnv === 'wsl' || (member.workspacePath?.startsWith('/') ?? false) || worktrees.isWslWorktree(rootCwd, member.name))

  if (
    member.workspaceMode === 'inherit'
    || !member.workspacePath
    || isSamePathMaybeWsl(member.workspacePath, rootCwd)
    || (!isWslRemote && !existsSync(member.workspacePath))
    || (includeFiles !== undefined && includeFiles.length === 0)
  ) {
    return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, {
      includeFiles,
      ...(skipVerify ? { skippedVerify: true } : {}),
    })
  }

  if (skipVerify) {
    return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles, skippedVerify: true })
  }

  const trimmedCmd = verifyCommand?.trim() ?? ''
  if (!trimmedCmd || trimmedCmd.toLowerCase() === 'none') {
    return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles })
  }

  const repoCheck = await worktrees.isGitRepoReady(rootCwd)
  if (!repoCheck.ready || !repoCheck.headSha) {
    return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles })
  }

  const resolvedCommand = trimmedCmd.toLowerCase() === 'auto' ? detectShadowVerifyCommand(rootCwd) : trimmedCmd
  if (!resolvedCommand) {
    return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles })
  }

  const resolvedEngine = resolveDefaultEngine(explicitEngine, member, resolvedCommand, rootCwd, {
    wslEnabled,
    defaultAgentEnv,
    wslAvailable,
  })
  const resolvedLogDir = logDir ?? join(rootCwd, SWARM_DIR, LOGS_SUBDIR)

  return withShadowLock(rootCwd, async () => {
    const pending = await worktrees.hasUnlandedChanges(rootCwd, member.name, member.workspacePath, member.baseSha)
    if (!pending.error && !pending.hasChanges) {
      return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles })
    }

    const startedAt = Date.now()
    const shadowPath = resolveShadowTreePath(rootCwd)
    emitShadowStatus(telemetry, events, rootSessionId, {
      member: member.name,
      phase: 'applying',
      command: resolvedCommand,
      startedAt,
      summary: `正在将 ${member.name} 的改动同步至影子集成树…`,
    })

    const synced = await syncShadowTreeToRoot(rootCwd, shadowPath, repoCheck.headSha!)
    if (!synced.ok) {
      const failedStatus: ShadowVerifyStatus = {
        member: member.name, phase: 'failed', command: resolvedCommand, startedAt, finishedAt: Date.now(), summary: synced.error, tailLines: [truncateLine(synced.error)],
      }
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus)
      return { ok: false, workerName: member.name, appliedFiles: [], summary: `影子集成树准备失败，主工作树未作任何修改：${synced.error}`, conflict: synced.error, shadowVerify: failedStatus }
    }

    const mergePlan = await withRepoLock(rootCwd, () =>
      worktrees.computeMergePlan(rootCwd, shadowPath, member.name, member.workspacePath, member.baseSha, includeFiles),
    )
    if (!mergePlan.ok) {
      const failedStatus: ShadowVerifyStatus = {
        member: member.name,
        phase: 'failed',
        command: resolvedCommand,
        startedAt,
        finishedAt: Date.now(),
        summary: mergePlan.summary,
        tailLines: extractTailLines(mergePlan.conflict, resolvedLogDir, `shadow-conflict-${member.name}`),
      }
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus)
      return { ok: false, workerName: member.name, appliedFiles: [], summary: `影子集成应用冲突，主工作树未作任何修改：${mergePlan.summary}`, conflict: mergePlan.conflict, shadowVerify: failedStatus }
    }

    if (mergePlan.writes.size === 0 && mergePlan.deletes.length === 0) {
      emitShadowStatus(telemetry, events, rootSessionId, null)
      return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles })
    }

    try {
      for (const [relPosix, write] of mergePlan.writes.entries()) {
        const dst = join(shadowPath, relPosix)
        mkdirSync(dirname(dst), { recursive: true })
        writeFileSync(dst, write.buf)
      }
      for (const relPosix of mergePlan.deletes) {
        if (mergePlan.writes.has(relPosix)) continue
        const dst = join(shadowPath, relPosix)
        if (existsSync(dst)) rmSync(dst, { force: true })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const failedStatus: ShadowVerifyStatus = {
        member: member.name, phase: 'failed', command: resolvedCommand, startedAt, finishedAt: Date.now(), summary: `影子集成树写入异常：${msg}`, tailLines: [truncateLine(msg)],
      }
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus)
      return { ok: false, workerName: member.name, appliedFiles: [], summary: `影子集成树写入异常，主工作树未作任何修改：${msg}`, conflict: msg, shadowVerify: failedStatus }
    }

    emitShadowStatus(telemetry, events, rootSessionId, {
      member: member.name,
      phase: 'verifying',
      command: resolvedCommand,
      startedAt,
      summary: `影子集成验证中 (${resolvedEngine})：${resolvedCommand}`,
    })

    const runRes = await execDualEngineCommand({
      command: resolvedCommand,
      cwd: shadowPath,
      engine: resolvedEngine,
      wslDistro,
      pwsh7Path,
      requirePwsh7,
      timeoutMs: verifyTimeoutMs,
      signal,
      scrubEnv: true,
      logDir: resolvedLogDir,
      logLabel: `shadow-${member.name}`,
      maxOutputChars: 4_000,
      maxTailLines: 30,
    })

    const finishedAt = Date.now()
    if (runRes.code !== 0 || runRes.timedOut || runRes.aborted) {
      const reason = runRes.timedOut
        ? `影子验证超时（>${verifyTimeoutMs}ms）`
        : runRes.aborted
          ? '影子验证已中止'
          : runRes.engine === 'fallback'
            ? (runRes.error ?? '缺少 PowerShell 7.x，已阻断 cmd.exe / 5.1 回退')
            : `影子验证未通过（${resolvedEngine}，退出码 ${runRes.code}）`
      const failedStatus: ShadowVerifyStatus = {
        member: member.name, phase: 'failed', command: resolvedCommand, startedAt, finishedAt, summary: `${reason}，主工作树保持洁净未修改`, tailLines: runRes.tailLines,
      }
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus)
      return {
        ok: false,
        workerName: member.name,
        appliedFiles: [],
        summary: `${reason}，已拦截合入 ${member.name}，主工作树保持洁净。`,
        conflict: runRes.prunedOutput || runRes.tailLines.join('\n') || reason,
        shadowVerify: failedStatus,
      }
    }

    const passedPre: ShadowVerifyStatus = {
      member: member.name,
      phase: 'passed',
      command: resolvedCommand,
      startedAt,
      finishedAt,
      summary: `影子验证通过 (${resolvedEngine}, ${Math.max(1, Math.round((finishedAt - startedAt) / 1000))}s)`,
      tailLines: runRes.tailLines,
    }
    const landRes = await worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, {
      includeFiles,
      shadowVerify: passedPre,
    })
    if (!landRes.ok) {
      const failedCommit: ShadowVerifyStatus = {
        member: member.name,
        phase: 'failed',
        command: resolvedCommand,
        startedAt,
        finishedAt: Date.now(),
        summary: landRes.summary,
        tailLines: landRes.conflict ? extractTailLines(landRes.conflict, resolvedLogDir, `shadow-commit-${member.name}`) : [truncateLine(landRes.summary)],
      }
      emitShadowStatus(telemetry, events, rootSessionId, failedCommit)
      return { ...landRes, shadowVerify: failedCommit }
    }

    const passedFinal: ShadowVerifyStatus = { ...passedPre, ...(landRes.landId ? { landId: landRes.landId } : {}) }
    emitShadowStatus(telemetry, events, rootSessionId, passedFinal)
    return { ...landRes, shadowVerify: passedFinal }
  })
}
