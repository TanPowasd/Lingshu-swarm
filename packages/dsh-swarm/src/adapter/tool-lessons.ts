/**
 * Shared roster formatting, `LLMnotBook` architecture-lessons compiler, and transactional
 * land finalization helpers for `dsh-swarm` tools and adapters.
 *
 * @module dsh-swarm/adapter/tool-lessons
 */

import { join } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { ShadowVerifyService } from '../modules/shadow-verify/index.js'
import type { AdvanceDagOnLandResult, SwarmBoardRuntime, SwarmStore } from '../modules/store-board/index.js'
import type { LiveTelemetryHub } from '../modules/telemetry-sse/index.js'
import type { SwarmWorktreeManager } from '../modules/workspace/index.js'
import {
  DEFAULT_SWARM_CONFIG,
  type BoardMessage,
  type DshSwarmConfig,
  type LandResult,
  type MemberRole,
  type PlanTask,
  type RosterMember,
  type SwarmStateView,
} from '../protocol/index.js'
import { isDefaultWslAllowedByHost } from './env-probes.js'

export function formatRosterText(
  members: readonly RosterMember[],
  plan: readonly PlanTask[],
  headSeq: number,
): string {
  const killedCount = members.filter(m => m.state === 'killed').length
  const live = members.filter(m => m.state !== 'killed')
  const memberLines = live.map((m) => {
    const waitInfo = m.state === 'waiting' ? ` waitSince=#${m.waitSince ?? 0}(${m.wakeMode ?? 'mentions'})` : ''
    const modelInfo = m.model ? ` ${m.model.provider}/${m.model.model}${m.model.reasoningEffort ? `(${m.model.reasoningEffort})` : ''}` : ''
    const wtInfo = m.workspaceMode === 'tree' ? ` tree=${m.workspacePath}${m.landed ? '[已合入]' : ''}` : ' inherit'
    return `- @${m.name} [${m.role}/${m.state}/${m.tier}]${modelInfo}${wtInfo}${waitInfo}`
  })
  const planLines = plan.map(
    t => `- [${t.status}] ${t.id}: ${t.title}${t.owner ? ` (@${t.owner})` : ''}${t.attempts > 0 ? ` (失败${t.attempts}次)` : ''}`,
  )
  return [
    `当前活跃成员 ${live.length} 名（已终止 ${killedCount} 名）｜ 消息板 head=#${headSeq}`,
    ...memberLines,
    ...(planLines.length > 0 ? ['', '任务清单：', ...planLines] : []),
  ].join('\n')
}

/**
 * Compile `[decision]`, `[blocked]`, Boost escalation root causes, and rollback/landed deliverables
 * into a concise `## 架构决策与避坑记录` section for root session archiving (`LLMnotBook` flywheel).
 */
export function compileArchitectureLessonsSection(
  state: SwarmStateView,
  boardPosts: readonly BoardMessage[],
): string {
  const decisions = boardPosts.filter(p => p.tag === 'decision')
  const blocked = boardPosts.filter(p => p.tag === 'blocked')
  const boostedTasks = state.plan.filter(t => t.boosted === true || t.attempts > 0)
  const rolledBack = (state.landHistory ?? []).filter(e => e.rolledBack === true)
  const activeLands = (state.landHistory ?? []).filter(e => e.rolledBack !== true)

  const lines: string[] = ['## 架构决策与避坑记录']
  if (decisions.length > 0) {
    for (const d of decisions.slice(-8)) {
      const body = d.text.replace(/^\[decision\]\s*/i, '').replace(/\s+/g, ' ').trim().slice(0, 240)
      lines.push(`- **[决策 #${d.seq} @${d.author}]** ${body}`)
    }
  } else {
    lines.push('- **关键决策：** 本次协作沿用既有架构约束完成，未触发额外架构变更。')
  }

  if (blocked.length > 0 || boostedTasks.length > 0 || rolledBack.length > 0) {
    for (const b of blocked.slice(-6)) {
      const body = b.text.replace(/\s+/g, ' ').trim().slice(0, 240)
      lines.push(`- **[阻塞/驳回根因 #${b.seq} @${b.author}]** ${body}`)
    }
    for (const t of boostedTasks.slice(-6)) {
      lines.push(`- **[Boost 升档任务 ${t.id}]** ${t.title}（失败重试 ${t.attempts} 次${t.boosted ? '，已升档 Boost' : ''}）`)
    }
    for (const rb of rolledBack.slice(-4)) {
      lines.push(`- **[合入回滚 ${rb.landId}]** 成员 @${rb.member} 的合入已撤销（涉及 ${rb.files.length} 个文件）`)
    }
  } else {
    lines.push(`- **避坑/稳定性：** 零阻塞与零回滚（Boost 升档 ${state.metrics.boostEscalations} 次，故障转移 ${state.metrics.failovers} 次）。`)
  }

  if (activeLands.length > 0) {
    const fileSet = new Set<string>()
    for (const entry of activeLands) {
      for (const f of entry.files) fileSet.add(f)
    }
    const preview = [...fileSet].slice(0, 12).join(', ')
    lines.push(`- **已验证落盘文件 (${fileSet.size})：** ${preview}${fileSet.size > 12 ? ' 等' : ''}`)
  }

  return lines.join('\n')
}

/** Persist land/rollback-ledger state after a successful `landTree` / `verifyAndLand`. */
export async function finalizeSuccessfulLand(params: {
  readonly store: SwarmStore
  readonly board: SwarmBoardRuntime
  readonly worktrees: SwarmWorktreeManager
  readonly rootAgent: Agent
  readonly member: RosterMember
  readonly res: LandResult
  readonly includeFiles?: readonly string[]
  readonly author: string
  readonly authorRole: MemberRole | 'human'
}): Promise<{
  readonly fullyLanded: boolean
  readonly remainingFiles: readonly string[]
  readonly dagAdvance: AdvanceDagOnLandResult
}> {
  const { store, board, worktrees, rootAgent, member, res, includeFiles, author, authorRole } = params
  const rootCwd = rootAgent.session.header.cwd ?? process.cwd()
  const isEmptySelective = Array.isArray(includeFiles) && includeFiles.length === 0

  let remainingFiles: readonly string[] = []
  let fullyLanded = !isEmptySelective
  if (member.workspaceMode === 'tree' && !isEmptySelective) {
    const remaining = await worktrees.hasUnlandedChanges(rootCwd, member.name, member.workspacePath, member.baseSha)
    remainingFiles = remaining.files
    fullyLanded = !remaining.hasChanges
  }

  const latest = store.getState(rootAgent.session)
  if (latest !== null) {
    if (res.landId) {
      store.recordLand(rootAgent.session, latest.handoffId, {
        landId: res.landId,
        member: member.name,
        landedAt: Date.now(),
        files: [...res.appliedFiles],
      })
      if (!fullyLanded) {
        store.patchMember(rootAgent.session, latest.handoffId, member.name, { landed: false })
      }
    } else {
      store.patchMember(rootAgent.session, latest.handoffId, member.name, { landed: fullyLanded })
    }

    const dagAdvance = fullyLanded
      ? await board.advanceDagOnLand(rootAgent, member.name, res.skippedVerify !== true)
      : { completedTaskIds: [], wokenTasks: [] }

    if (res.appliedFiles.length > 0) {
      const remNote = !fullyLanded && remainingFiles.length > 0
        ? `（部分合入，仍有未合入文件：${remainingFiles.slice(0, 5).join(', ')}）`
        : ''
      store.appendBoardPost(rootAgent.session, {
        handoffId: latest.handoffId,
        author,
        authorRole,
        text: `[note] ${res.summary}${res.landId ? ` (landId: ${res.landId})` : ''}${remNote}`,
        tag: 'note',
        meta: res.landId ? { landId: res.landId, member: member.name, partialLand: !fullyLanded } : undefined,
      })
    }

    return { fullyLanded, remainingFiles, dagAdvance }
  }

  return {
    fullyLanded,
    remainingFiles,
    dagAdvance: { completedTaskIds: [], wokenTasks: [] },
  }
}

/** Resolve target member(s) for `land`: single name, comma-separated names, or `'all'` unlanded trees. */
export async function resolveLandTargets(params: {
  readonly rawName: string
  readonly state: SwarmStateView
  readonly rootCwd: string
  readonly isCoordinator: boolean
  readonly lowerCaller: string
  readonly worktrees: SwarmWorktreeManager
}): Promise<RosterMember[]> {
  const { rawName, state, rootCwd, isCoordinator, lowerCaller, worktrees } = params
  const trimmed = rawName.trim()
  if (!trimmed) {
    throw new Error('dsh-swarm: land 需要提供成员 name（或传 "all" / 逗号分隔成员名批量合入）')
  }

  if (trimmed.toLowerCase() === 'all') {
    const candidates: RosterMember[] = []
    for (const m of state.members) {
      if (m.role === 'coordinator' || m.workspaceMode !== 'tree' || m.state === 'killed') continue
      if (!isCoordinator && m.spawnedBy !== lowerCaller) continue
      if (m.landed !== true) {
        candidates.push(m)
        continue
      }
      const unlanded = await worktrees.hasUnlandedChanges(rootCwd, m.name, m.workspacePath, m.baseSha)
      if (unlanded.hasChanges) candidates.push(m)
    }
    return candidates
  }

  const names = trimmed.includes(',')
    ? [...new Set(trimmed.split(',').map(s => s.trim().toLowerCase()).filter(Boolean))]
    : [trimmed.toLowerCase()]
  if (names.length === 0) {
    throw new Error('dsh-swarm: land 需要提供有效的成员 name')
  }

  const resolved: RosterMember[] = []
  for (const name of names) {
    const member = state.members.find(m => m.name === name)
    if (member === undefined) {
      throw new Error(`dsh-swarm: 未找到成员 "${name}"`)
    }
    if (!isCoordinator && member.spawnedBy !== lowerCaller) {
      throw new Error(`dsh-swarm: 无权合入非自己生成的成员 "${name}"`)
    }
    resolved.push(member)
  }
  return resolved
}

/** Find other non-killed `tree` members that currently still hold unlanded changes. */
export async function collectOtherUnlandedTreeMembers(params: {
  readonly state: SwarmStateView
  readonly excludeNames: ReadonlySet<string>
  readonly rootCwd: string
  readonly worktrees: SwarmWorktreeManager
}): Promise<string[]> {
  const others: string[] = []
  for (const m of params.state.members) {
    if (params.excludeNames.has(m.name) || m.role === 'coordinator' || m.workspaceMode !== 'tree' || m.state === 'killed') {
      continue
    }
    const unlanded = await params.worktrees.hasUnlandedChanges(params.rootCwd, m.name, m.workspacePath, m.baseSha)
    if (unlanded.hasChanges) others.push(m.name)
  }
  return others
}

/** Format and post shadow-verify failure diagnostic with optional batch-land hint. */
export async function postShadowFailureDiagnostic(params: {
  readonly board: SwarmBoardRuntime
  readonly rootAgent: Agent
  readonly author: string
  readonly authorRole: MemberRole | 'human'
  readonly targetNames: readonly string[]
  readonly summary: string
  readonly conflict?: string
  readonly tailLines?: readonly string[]
  readonly otherUnlandedMembers?: readonly string[]
}): Promise<string | undefined> {
  const { board, rootAgent, author, authorRole, targetNames, summary, conflict, tailLines, otherUnlandedMembers } = params
  const batchHint = otherUnlandedMembers && otherUnlandedMembers.length > 0
    ? `检测到尚有其他未合入工作树 [${otherUnlandedMembers.join(', ')}]；若测试跨模块依赖，请改调 swarm({ action: "land", name: "all" }) 一次性联合验证并合入全部工作树。`
    : undefined
  const mentions = targetNames.map(n => `@${n}`).join(' ')
  const tail = tailLines?.slice(-10).join('\n') || conflict || summary
  const hintLine = batchHint ? `\n${batchHint}` : ''
  await board.postMessage(rootAgent, {
    author,
    authorRole,
    tag: 'blocked',
    text: `${mentions} [blocked] 影子集成验证未通过（主工作树保持洁净未修改）：${summary}${hintLine}\n${tail}`.slice(0, 2_000),
    meta: {
      kind: 'shadow-verify-failed',
      ...(targetNames.length === 1 ? { member: targetNames[0] } : { members: [...targetNames] }),
    },
  }).catch(() => {})
  return batchHint
}

export interface SharedLandContext {
  readonly rootAgent: Agent
  readonly store: SwarmStore
  readonly board: SwarmBoardRuntime
  readonly worktrees: SwarmWorktreeManager
  readonly cfg: DshSwarmConfig
  readonly telemetry?: LiveTelemetryHub
  readonly wslAvailable: boolean
  readonly author: string
  readonly authorRole: MemberRole | 'human'
  readonly signal?: AbortSignal
  readonly verifyAndLandFn: ShadowVerifyService['verifyAndLand']
}

/** Shared single-member shadow/direct land + finalization + diagnostic helper. */
export async function executeSingleMemberLand(
  ctxParams: SharedLandContext & {
    readonly member: RosterMember
    readonly includeFiles?: readonly string[]
    readonly skipVerify?: boolean
  },
): Promise<LandResult & {
  readonly fullyLanded?: boolean
  readonly remainingUnlandedFiles?: readonly string[]
  readonly dagAdvance?: AdvanceDagOnLandResult
  readonly otherUnlandedMembers?: readonly string[]
  readonly hint?: string
}> {
  const {
    rootAgent, store, board, worktrees, cfg, telemetry, wslAvailable,
    author, authorRole, signal, verifyAndLandFn, member, includeFiles, skipVerify = false,
  } = ctxParams
  const rootCwd = rootAgent.session.header.cwd ?? process.cwd()
  const useShadow = cfg.shadowIntegration !== false && !skipVerify

  const res: LandResult = useShadow
    ? await verifyAndLandFn({
        rootCwd,
        member,
        worktrees,
        includeFiles,
        verifyCommand: cfg.verifyCommand,
        skipVerify,
        telemetry,
        rootSessionId: rootAgent.id,
        signal,
        wslEnabled: cfg.wslEnabled !== false,
        defaultAgentEnv: cfg.defaultAgentEnv ?? DEFAULT_SWARM_CONFIG.defaultAgentEnv,
        wslAvailable,
        wslDistro: cfg.wslDistro,
        ...(cfg.pwsh7Path ? { pwsh7Path: cfg.pwsh7Path } : {}),
        requirePwsh7: cfg.requirePwsh7,
        logDir: join(rootCwd, '.dsh-swarm', 'logs'),
      })
    : await worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, {
        includeFiles,
        ...(skipVerify ? { skippedVerify: true } : {}),
      })

  if (res.ok) {
    const finalized = await finalizeSuccessfulLand({
      store, board, worktrees, rootAgent, member, res, includeFiles, author, authorRole,
    })
    return {
      ...res,
      fullyLanded: finalized.fullyLanded,
      ...(finalized.remainingFiles.length > 0 ? { remainingUnlandedFiles: finalized.remainingFiles } : {}),
      dagAdvance: finalized.dagAdvance,
    }
  }

  if (res.shadowVerify?.phase === 'failed') {
    const latest = store.getState(rootAgent.session)
    const otherUnlanded = latest !== null
      ? await collectOtherUnlandedTreeMembers({
          state: latest,
          excludeNames: new Set([member.name]),
          rootCwd,
          worktrees,
        })
      : []
    const batchHint = await postShadowFailureDiagnostic({
      board,
      rootAgent,
      author,
      authorRole,
      targetNames: [member.name],
      summary: res.shadowVerify.summary ?? res.summary,
      conflict: res.conflict,
      tailLines: res.shadowVerify.tailLines,
      otherUnlandedMembers: otherUnlanded,
    })
    if (batchHint !== undefined) {
      return {
        ...res,
        summary: `${res.summary}\n${batchHint}`,
        otherUnlandedMembers: otherUnlanded,
        hint: batchHint,
      }
    }
  }
  return res
}

/** Execute single or batch (`name: "all"` / comma list) shadow-verified land from `swarm` tool. */
export async function executeSwarmLandAction(params: {
  readonly rawName: string
  readonly state: SwarmStateView
  readonly rootAgent: Agent
  readonly isCoordinator: boolean
  readonly lowerCaller: string
  readonly callerRole: MemberRole
  readonly store: SwarmStore
  readonly board: SwarmBoardRuntime
  readonly worktrees: SwarmWorktreeManager
  readonly cfg: DshSwarmConfig
  readonly telemetry?: LiveTelemetryHub
  readonly ensureWslStatus?: () => Promise<{ available: boolean; isolatedEnvReady: boolean }>
  readonly signal?: AbortSignal
  readonly verifyAndLandFn: ShadowVerifyService['verifyAndLand']
  readonly verifyAndLandBatchFn: ShadowVerifyService['verifyAndLandBatch']
}): Promise<JsonValue> {
  const {
    rawName, state, rootAgent, isCoordinator, lowerCaller, callerRole,
    store, board, worktrees, cfg, telemetry, ensureWslStatus, signal,
    verifyAndLandFn, verifyAndLandBatchFn,
  } = params
  const rootCwd = rootAgent.session.header.cwd ?? process.cwd()
  const targets = await resolveLandTargets({
    rawName, state, rootCwd, isCoordinator, lowerCaller, worktrees,
  })
  if (targets.length === 0) {
    return {
      ok: true,
      batch: true,
      members: [],
      appliedFiles: [],
      summary: '当前没有需要合入的未合入 tree 工作树。',
    } as unknown as JsonValue
  }

  const useShadow = cfg.shadowIntegration !== false
  const allowWslVerify = useShadow && isDefaultWslAllowedByHost(cfg, {
    model: rootAgent.model,
    ctx: rootAgent.ctx as { get(name: string): unknown },
  })
  const wslVerifyStatus = allowWslVerify ? await ensureWslStatus?.() : undefined
  const wslAvailable = wslVerifyStatus?.available === true && wslVerifyStatus?.isolatedEnvReady === true

  if (targets.length === 1) {
    return await executeSingleMemberLand({
      rootAgent,
      store,
      board,
      worktrees,
      cfg,
      telemetry,
      wslAvailable,
      author: lowerCaller,
      authorRole: callerRole,
      signal,
      verifyAndLandFn,
      member: targets[0],
    }) as unknown as JsonValue
  }

  const batchRes = await verifyAndLandBatchFn({
    rootCwd,
    members: targets,
    worktrees,
    verifyCommand: cfg.verifyCommand,
    skipVerify: !useShadow,
    telemetry,
    rootSessionId: rootAgent.id,
    signal,
    wslEnabled: cfg.wslEnabled !== false,
    defaultAgentEnv: cfg.defaultAgentEnv ?? DEFAULT_SWARM_CONFIG.defaultAgentEnv,
    wslAvailable,
    wslDistro: cfg.wslDistro,
    ...(cfg.pwsh7Path ? { pwsh7Path: cfg.pwsh7Path } : {}),
    requirePwsh7: cfg.requirePwsh7,
    logDir: join(rootCwd, '.dsh-swarm', 'logs'),
  })

  if (batchRes.ok) {
    const resultByWorker = new Map<string, LandResult>()
    for (const r of batchRes.results) {
      resultByWorker.set(r.workerName.toLowerCase(), r)
    }
    const memberResults: Array<Record<string, unknown>> = []
    for (const m of targets) {
      const itemRes: LandResult = resultByWorker.get(m.name.toLowerCase()) ?? {
        ok: true,
        workerName: m.name,
        appliedFiles: [],
        summary: '成员工作树无净变更需要合入。',
      }
      const finalized = await finalizeSuccessfulLand({
        store, board, worktrees, rootAgent, member: m, res: itemRes,
        author: lowerCaller, authorRole: callerRole,
      })
      memberResults.push({
        ...itemRes,
        fullyLanded: finalized.fullyLanded,
        ...(finalized.remainingFiles.length > 0 ? { remainingUnlandedFiles: finalized.remainingFiles } : {}),
        dagAdvance: finalized.dagAdvance,
      })
    }
    return {
      ...batchRes,
      batch: true,
      members: targets.map(t => t.name),
      results: memberResults,
    } as unknown as JsonValue
  }

  if (batchRes.shadowVerify?.phase === 'failed') {
    await postShadowFailureDiagnostic({
      board,
      rootAgent,
      author: lowerCaller,
      authorRole: callerRole,
      targetNames: targets.map(t => t.name),
      summary: batchRes.shadowVerify.summary ?? batchRes.summary,
      conflict: batchRes.conflict,
      tailLines: batchRes.shadowVerify.tailLines,
    })
  }
  return batchRes as unknown as JsonValue
}
