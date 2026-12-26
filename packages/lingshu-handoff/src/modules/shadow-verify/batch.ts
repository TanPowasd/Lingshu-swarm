/**
 * Batch atomic shadow integration (`verifyAndLandBatch`).
 * Applies multiple worker worktrees (host and/or WSL2 ext4) into ONE shared shadow
 * integration tree, executes `verifyCommand` once across the combined changes (solving
 * cross-module test deadlocks), and commits each member via transactional `landTree`
 * with reverse-order `rollbackLand` protection on any mid-batch commit error.
 *
 * @module dsh-swarm/modules/shadow-verify/batch
 */

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { SwarmEventBus } from '../../kernel/index.js'
import type { DefaultAgentEnv, LandResult, ShadowVerifyStatus } from '../../protocol/index.js'
import { execDualEngineCommand, type ShellEngine } from '../proc/index.js'
import { withRepoLock, type SwarmWorktreeManager } from '../workspace/index.js'
import { detectShadowVerifyCommand } from './detect.js'
import {
  DEFAULT_VERIFY_TIMEOUT_MS,
  LOGS_SUBDIR,
  SWARM_DIR,
  emitShadowStatus,
  extractTailLines,
  isSamePathMaybeWsl,
  resolveDefaultEngine,
  resolveShadowTreePath,
  syncShadowTreeToRoot,
  truncateLine,
  verifyAndLand,
  withShadowLock,
  type ShadowTelemetrySink,
  type VerifyAndLandParams,
} from './queue.js'

export interface VerifyAndLandBatchParams {
  readonly rootCwd: string
  readonly members: readonly VerifyAndLandParams['member'][]
  readonly worktrees: SwarmWorktreeManager
  readonly includeFilesByMember?: Readonly<Record<string, readonly string[]>>
  readonly verifyCommand?: string
  readonly skipVerify?: boolean
  readonly verifyTimeoutMs?: number
  readonly telemetry?: ShadowTelemetrySink
  readonly events?: SwarmEventBus
  readonly rootSessionId?: string
  readonly signal?: AbortSignal
  readonly engine?: ShellEngine
  readonly wslDistro?: string
  readonly pwsh7Path?: string
  readonly requirePwsh7?: boolean
  readonly logDir?: string
  readonly wslEnabled?: boolean
  readonly defaultAgentEnv?: DefaultAgentEnv
  readonly wslAvailable?: boolean
}

export interface VerifyAndLandBatchResult {
  readonly ok: boolean
  readonly results: LandResult[]
  readonly appliedFiles: string[]
  readonly failedMember?: string
  readonly summary: string
  readonly conflict?: string
  readonly shadowVerify?: ShadowVerifyStatus
}

function isWslMember(rootCwd: string, member: VerifyAndLandParams['member'], worktrees: SwarmWorktreeManager): boolean {
  return process.platform === 'win32'
    && (member.agentEnv === 'wsl' || (member.workspacePath?.startsWith('/') ?? false) || worktrees.isWslWorktree(rootCwd, member.name))
}

function formatBatchLabel(members: readonly VerifyAndLandParams['member'][]): string {
  if (members.length === 1) return members[0].name
  if (members.length === 2) return `${members[0].name},${members[1].name}`
  return `${members[0].name}+${members.length - 1}`
}

async function rollbackLandedInReverse(
  rootCwd: string,
  worktrees: SwarmWorktreeManager,
  landed: readonly LandResult[],
): Promise<string[]> {
  const errors: string[] = []
  for (let i = landed.length - 1; i >= 0; i -= 1) {
    const landId = landed[i].landId
    if (!landId) continue
    const rb = await worktrees.rollbackLand(rootCwd, landId)
    if (!rb.ok) errors.push(`${landed[i].workerName}(${landId}): ${rb.error ?? rb.summary}`)
  }
  return errors
}

async function landBatchWithoutVerify(
  params: VerifyAndLandBatchParams,
  members: readonly VerifyAndLandParams['member'][],
  skippedVerify: boolean,
): Promise<VerifyAndLandBatchResult> {
  const results: LandResult[] = []
  const applied = new Set<string>()
  for (const m of members) {
    const inc = params.includeFilesByMember?.[m.name]
    const res = await params.worktrees.landTree(params.rootCwd, m.name, m.workspacePath, m.baseSha, {
      includeFiles: inc,
      ...(skippedVerify ? { skippedVerify: true } : {}),
    })
    if (!res.ok) {
      const rbErrors = await rollbackLandedInReverse(params.rootCwd, params.worktrees, results)
      const rbNote = rbErrors.length > 0
        ? `（部分回滚失败：${rbErrors.join('；')}）`
        : `（已自动逆序回滚此前合入的 ${results.length} 个成员，主工作树保持洁净）`
      return {
        ok: false,
        results: [...results, res],
        appliedFiles: [],
        failedMember: m.name,
        summary: `批量合入在 ${m.name} 处失败${rbNote}：${res.summary}`,
        conflict: res.conflict ?? res.summary,
      }
    }
    results.push(res)
    for (const f of res.appliedFiles) applied.add(f)
  }
  const appliedFiles = [...applied]
  return {
    ok: true,
    results,
    appliedFiles,
    summary: `已批量合入 ${members.map(m => m.name).join(', ')} 共 ${appliedFiles.length} 个文件${skippedVerify ? '（跳过影子验证）' : ''}。`,
  }
}

/**
 * Jointly verify and atomically land multiple worker worktrees through a single shared
 * shadow integration tree so cross-module tests pass together before mutating `rootCwd`.
 */
export async function verifyAndLandBatch(params: VerifyAndLandBatchParams): Promise<VerifyAndLandBatchResult> {
  const {
    rootCwd,
    members,
    worktrees,
    includeFilesByMember,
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

  if (members.length === 0) {
    return { ok: true, results: [], appliedFiles: [], summary: '没有可批量合入的工作树成员。' }
  }

  // Single member: delegate cleanly to existing single-tree path
  if (members.length === 1) {
    const m = members[0]
    const single = await verifyAndLand({
      rootCwd,
      member: m,
      worktrees,
      includeFiles: includeFilesByMember?.[m.name],
      verifyCommand,
      skipVerify,
      verifyTimeoutMs,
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
    })
    return {
      ok: single.ok,
      results: [single],
      appliedFiles: [...single.appliedFiles],
      ...(single.ok ? {} : { failedMember: m.name }),
      summary: single.summary,
      ...(single.conflict !== undefined ? { conflict: single.conflict } : {}),
      ...(single.shadowVerify !== undefined ? { shadowVerify: single.shadowVerify } : {}),
    }
  }

  const eligible = members.filter((m) => {
    const inc = includeFilesByMember?.[m.name]
    if (inc !== undefined && inc.length === 0) return false
    if (m.workspaceMode === 'inherit' || !m.workspacePath) return false
    if (isSamePathMaybeWsl(m.workspacePath, rootCwd)) return false
    if (!isWslMember(rootCwd, m, worktrees) && !existsSync(m.workspacePath)) return false
    return true
  })

  if (eligible.length === 0) {
    return landBatchWithoutVerify(params, members, skipVerify)
  }

  if (skipVerify) {
    return landBatchWithoutVerify(params, eligible, true)
  }

  const trimmedCmd = verifyCommand?.trim() ?? ''
  if (!trimmedCmd || trimmedCmd.toLowerCase() === 'none') {
    return landBatchWithoutVerify(params, eligible, false)
  }

  const repoCheck = await worktrees.isGitRepoReady(rootCwd)
  if (!repoCheck.ready || !repoCheck.headSha) {
    return landBatchWithoutVerify(params, eligible, false)
  }

  const resolvedCommand = trimmedCmd.toLowerCase() === 'auto' ? detectShadowVerifyCommand(rootCwd) : trimmedCmd
  if (!resolvedCommand) {
    return landBatchWithoutVerify(params, eligible, false)
  }

  return withShadowLock(rootCwd, async () => {
    const pendingMembers: VerifyAndLandParams['member'][] = []
    for (const m of eligible) {
      const pending = await worktrees.hasUnlandedChanges(rootCwd, m.name, m.workspacePath, m.baseSha)
      if (pending.error || pending.hasChanges) pendingMembers.push(m)
    }
    if (pendingMembers.length === 0) {
      return { ok: true, results: [], appliedFiles: [], summary: '所选工作树成员均无待合入改动。' }
    }

    const batchLabel = formatBatchLabel(pendingMembers)
    const namesText = pendingMembers.map(m => m.name).join(', ')
    const startedAt = Date.now()
    const shadowPath = resolveShadowTreePath(rootCwd)
    const resolvedLogDir = logDir ?? join(rootCwd, SWARM_DIR, LOGS_SUBDIR)

    emitShadowStatus(telemetry, events, rootSessionId, {
      member: batchLabel,
      phase: 'applying',
      command: resolvedCommand,
      startedAt,
      summary: `正在将 [${namesText}] 的改动联合同步至影子集成树…`,
    })

    const synced = await syncShadowTreeToRoot(rootCwd, shadowPath, repoCheck.headSha!)
    if (!synced.ok) {
      const failedStatus: ShadowVerifyStatus = {
        member: batchLabel, phase: 'failed', command: resolvedCommand, startedAt, finishedAt: Date.now(), summary: synced.error, tailLines: [truncateLine(synced.error)],
      }
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus)
      return {
        ok: false, results: [], appliedFiles: [], summary: `影子集成树准备失败，主工作树未作任何修改：${synced.error}`, conflict: synced.error, shadowVerify: failedStatus,
      }
    }

    // Sequentially merge EVERY candidate worktree into the SAME shared shadow tree
    let totalChanges = 0
    for (const m of pendingMembers) {
      const inc = includeFilesByMember?.[m.name]
      const mergePlan = await withRepoLock(rootCwd, () =>
        worktrees.computeMergePlan(rootCwd, shadowPath, m.name, m.workspacePath, m.baseSha, inc),
      )
      if (!mergePlan.ok) {
        const failedStatus: ShadowVerifyStatus = {
          member: m.name,
          phase: 'failed',
          command: resolvedCommand,
          startedAt,
          finishedAt: Date.now(),
          summary: mergePlan.summary,
          tailLines: extractTailLines(mergePlan.conflict, resolvedLogDir, `shadow-batch-conflict-${m.name}`),
        }
        emitShadowStatus(telemetry, events, rootSessionId, failedStatus)
        return {
          ok: false,
          results: [],
          appliedFiles: [],
          failedMember: m.name,
          summary: `联合影子集成在合并 ${m.name} 时冲突，主工作树未作任何修改：${mergePlan.summary}`,
          conflict: mergePlan.conflict,
          shadowVerify: failedStatus,
        }
      }
      totalChanges += mergePlan.writes.size + mergePlan.deletes.length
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
          member: m.name, phase: 'failed', command: resolvedCommand, startedAt, finishedAt: Date.now(), summary: `联合影子集成树写入异常：${msg}`, tailLines: [truncateLine(msg)],
        }
        emitShadowStatus(telemetry, events, rootSessionId, failedStatus)
        return {
          ok: false,
          results: [],
          appliedFiles: [],
          failedMember: m.name,
          summary: `联合影子集成树写入异常（${m.name}），主工作树未作任何修改：${msg}`,
          conflict: msg,
          shadowVerify: failedStatus,
        }
      }
    }

    if (totalChanges === 0) {
      emitShadowStatus(telemetry, events, rootSessionId, null)
      return { ok: true, results: [], appliedFiles: [], summary: '所选工作树成员均无净变更需要合入。' }
    }

    // Pick engine: if ANY member runs in WSL2, verify via `wsl-bash`; else reuse default rule
    const anyWsl = pendingMembers.some(m => isWslMember(rootCwd, m, worktrees))
    const resolvedEngine = resolveDefaultEngine(
      explicitEngine,
      anyWsl ? { ...pendingMembers[0], agentEnv: 'wsl' } : pendingMembers[0],
      resolvedCommand,
      rootCwd,
      { wslEnabled, defaultAgentEnv, wslAvailable },
    )

    emitShadowStatus(telemetry, events, rootSessionId, {
      member: batchLabel,
      phase: 'verifying',
      command: resolvedCommand,
      startedAt,
      summary: `联合影子验证中 (${resolvedEngine}, [${namesText}])：${resolvedCommand}`,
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
      logLabel: `shadow-batch-${batchLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      maxOutputChars: 4_000,
      maxTailLines: 30,
    })

    const finishedAt = Date.now()
    if (runRes.code !== 0 || runRes.timedOut || runRes.aborted) {
      const reason = runRes.timedOut
        ? `联合影子验证超时（>${verifyTimeoutMs}ms）`
        : runRes.aborted
          ? '联合影子验证已中止'
          : runRes.engine === 'fallback'
            ? (runRes.error ?? '缺少 PowerShell 7.x，已阻断 cmd.exe / 5.1 回退')
            : `联合影子验证未通过（${resolvedEngine}，退出码 ${runRes.code}）`
      const failedStatus: ShadowVerifyStatus = {
        member: batchLabel, phase: 'failed', command: resolvedCommand, startedAt, finishedAt, summary: `${reason}，主工作树保持洁净未修改`, tailLines: runRes.tailLines,
      }
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus)
      return {
        ok: false,
        results: [],
        appliedFiles: [],
        summary: `${reason}，已拦截联合合入 [${namesText}]，主工作树保持洁净。`,
        conflict: runRes.prunedOutput || runRes.tailLines.join('\n') || reason,
        shadowVerify: failedStatus,
      }
    }

    // Verification passed ONCE — commit each member atomically with reverse rollback guard
    const passedPre: ShadowVerifyStatus = {
      member: batchLabel,
      phase: 'passed',
      command: resolvedCommand,
      startedAt,
      finishedAt,
      summary: `联合影子验证通过 (${resolvedEngine}, [${namesText}], ${Math.max(1, Math.round((finishedAt - startedAt) / 1000))}s)`,
      tailLines: runRes.tailLines,
    }
    const landedResults: LandResult[] = []
    const appliedSet = new Set<string>()
    for (const m of pendingMembers) {
      const landRes = await worktrees.landTree(rootCwd, m.name, m.workspacePath, m.baseSha, {
        includeFiles: includeFilesByMember?.[m.name],
        shadowVerify: passedPre,
      })
      if (!landRes.ok) {
        const rbErrors = await rollbackLandedInReverse(rootCwd, worktrees, landedResults)
        const rbNote = rbErrors.length > 0
          ? `（部分回滚失败：${rbErrors.join('；')}）`
          : `（已自动逆序回滚此前合入的 ${landedResults.length} 个成员，主工作树保持洁净）`
        const failedCommit: ShadowVerifyStatus = {
          member: m.name,
          phase: 'failed',
          command: resolvedCommand,
          startedAt,
          finishedAt: Date.now(),
          summary: `${landRes.summary}${rbNote}`,
          tailLines: landRes.conflict ? extractTailLines(landRes.conflict, resolvedLogDir, `shadow-batch-commit-${m.name}`) : [truncateLine(landRes.summary)],
        }
        emitShadowStatus(telemetry, events, rootSessionId, failedCommit)
        return {
          ok: false,
          results: [...landedResults, { ...landRes, shadowVerify: failedCommit }],
          appliedFiles: [],
          failedMember: m.name,
          summary: `联合合入在提交 ${m.name} 时失败${rbNote}：${landRes.summary}`,
          conflict: landRes.conflict ?? landRes.summary,
          shadowVerify: failedCommit,
        }
      }
      landedResults.push(landRes)
      for (const f of landRes.appliedFiles) appliedSet.add(f)
    }

    const appliedFiles = [...appliedSet]
    const lastLandId = landedResults[landedResults.length - 1]?.landId
    const passedFinal: ShadowVerifyStatus = { ...passedPre, ...(lastLandId ? { landId: lastLandId } : {}) }
    emitShadowStatus(telemetry, events, rootSessionId, passedFinal)
    return {
      ok: true,
      results: landedResults.map(r => ({ ...r, shadowVerify: { ...passedPre, ...(r.landId ? { landId: r.landId } : {}) } })),
      appliedFiles,
      summary: `已通过联合影子验证并原子合入 [${namesText}] 共 ${appliedFiles.length} 个文件（${appliedFiles.join(', ')}）。`,
      shadowVerify: passedFinal,
    }
  })
}
