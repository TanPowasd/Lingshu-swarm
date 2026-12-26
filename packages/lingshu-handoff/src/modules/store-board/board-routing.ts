/**
 * Board routing helpers, `DshHookGateway`-backed stop-gate, and 2-tier watchdog sweep.
 * Zero direct Cordis listener bindings — routes all DSH hooks through `DshHookGateway`.
 *
 * @module dsh-swarm/modules/store-board/board-routing
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { workerScopeId, type DshHookGateway } from '../../kernel/index.js'
import {
  DISPATCH_MESSAGE_SOURCE_KIND,
  memberMatchesMention,
  pendingTrees,
  type AuthorRole,
  type BoardMessage,
  type BoardTag,
  type DshSwarmConfig,
  type ModelRoute,
  type SwarmStateView,
} from '../../protocol/index.js'
import type { LiveTelemetryHub, WatchdogAlert } from '../../telemetry.js'
import { createSwarmDispatchMessage, type DispatchReason } from './jsonl.js'
import type { SwarmStore } from './store.js'

export interface ParkedWaiter {
  readonly memberName: string
  readonly rootSessionId: SessionId
  readonly since: number
  readonly mentionsOnly: boolean
}

export interface TrackedRoot {
  readonly rootAgent: Agent
  lastActivityAt: number
  stallNudgeCount: number
  lastNudgeAt: number
  budgetExceededTripped: boolean
  readonly silentAlertsByMember: Map<string, { count: number; lastAt: number }>
  readonly hardLimitAlertsByMember: Map<string, number>
}

/** Narrow session port so `store-board` never creates a circular import against `orchestrator`. */
export interface BoardSessionPort {
  registerRoot(rootAgent: Agent): void
  unregisterRoot(rootSessionId: SessionId): void
  dispatchMessage(
    rootAgent: Agent,
    memberName: string,
    text: string,
    reason: DispatchReason,
    meta?: { fromSeq?: number; toSeq?: number },
  ): Promise<'dispatched' | 'queued'>
  steerMember(
    rootAgent: Agent,
    memberName: string,
    text: string,
    reason?: DispatchReason,
  ): Promise<'steered' | 'dispatched' | 'queued'>
  recordFailureAndEscalateIfNeeded(
    rootAgent: Agent,
    memberName: string,
    options?: { taskId?: string; forceBoost?: boolean },
  ): Promise<{ escalated: boolean; attempts: number; model?: ModelRoute; boostEffective?: boolean }>
  resetMemberFailureCount(rootSessionId: SessionId, memberName: string): void
  pauseAllForRoot(rootAgent: Agent): Promise<void>
  getLiveWorker(rootSessionId: SessionId, memberName: string): Agent | undefined
}

export const MAX_WATCHDOG_NUDGES = 3
export const MAX_COORDINATOR_STOP_NUDGES = 3
export const MAX_WORKER_STOP_NUDGES = 1
export const WAKEUP_PREVIEW_LIMIT = 500

export function syncTriageExtras(
  telemetry: LiveTelemetryHub | undefined,
  rootSessionId: SessionId,
  state: SwarmStateView | null,
): void {
  if (telemetry === undefined || state === null) return
  const blockedTasks = state.plan.filter(t => t.status === 'blocked').length
  const unlandedWorkers = pendingTrees(state.members).length
  telemetry.updateTriageExtras(rootSessionId, { blockedTasks, unlandedWorkers })
}

export function mergeAndFilterUnreadPosts(
  diskPosts: readonly BoardMessage[],
  livePosts: readonly BoardMessage[],
  effectiveSince: number,
  lowerName: string,
  mentionsOnly: boolean,
): BoardMessage[] {
  const mergedBySeq = new Map<number, BoardMessage>()
  for (const p of diskPosts) mergedBySeq.set(p.seq, p)
  for (const p of livePosts) mergedBySeq.set(p.seq, p)
  return [...mergedBySeq.values()]
    .sort((a, b) => a.seq - b.seq)
    .filter((p) => {
      if (p.seq <= effectiveSince) return false
      if (p.author.toLowerCase() === lowerName) return false
      if (!mentionsOnly) return true
      return p.mentions.some(m => memberMatchesMention(lowerName, m))
    })
}

export function installStopGateViaGateway(params: {
  readonly hooks: DshHookGateway
  readonly ctx: Context
  readonly agentCtx: Context
  readonly rootAgent: Agent
  readonly memberName: string
  readonly store: SwarmStore
  readonly isParked: (agentId: SessionId) => boolean
  readonly clearParked: (agentId: SessionId) => void
  readonly recordDeliveredSeq?: (agentId: SessionId, seq: number) => void
  readonly postedSinceWake: ReadonlySet<SessionId>
  readonly stopGateNudges: Map<SessionId, number>
  readonly parkedWaiters: ReadonlyMap<SessionId, ParkedWaiter>
  readonly cleanupAgent: (agentId: SessionId) => void
}): () => void {
  const lowerName = params.memberName.toLowerCase()
  const scope = workerScopeId(params.rootAgent.id, lowerName)

  const disposePreStep = params.hooks.on('agent/pre-step', async ({ agent, messages }, next) => {
    params.clearParked(agent.id)
    // Backpressure can defer a wake long after postMessage returned. Acknowledge the
    // actual input batch here, never the board head or a truncated preview.
    for (const { source } of messages ?? []) {
      if (source.kind !== DISPATCH_MESSAGE_SOURCE_KIND || source.toSeq === undefined) continue
      if (params.store.getState(params.rootAgent.session)?.handoffId === source.handoffId) {
        params.recordDeliveredSeq?.(agent.id, source.toSeq)
      }
    }
    return next()
  }, {
    target: params.agentCtx,
    phase: 'policy',
    scope,
    label: `board:stop-gate-clear-parked:${lowerName}`,
  })

  const disposeStopping = params.hooks.on('agent/turn-stopping', ({ agent, signal }) => {
    if (signal.aborted) return
    // INTERLOCK #1: Never steer an agent parked on swarm_wait!
    if (params.isParked(agent.id)) return

    const state = params.store.getState(params.rootAgent.session)
    if (state === null || state.status !== 'active') return

    if (lowerName === 'coordinator') {
      const hasWorkingPeer = state.members.some(m => m.role !== 'coordinator' && m.state === 'working')
      const hasOpenTasks = state.plan.some(t => t.status !== 'done')
      if (!hasWorkingPeer && !hasOpenTasks) return
      const count = (params.stopGateNudges.get(agent.id) ?? 0) + 1
      params.stopGateNudges.set(agent.id, count)
      if (count > MAX_COORDINATOR_STOP_NUDGES) return
      agent.steer(createSwarmDispatchMessage({
        handoffId: state.handoffId,
        reason: 'stop-gate',
        text: '当前仍有工作中的成员或未完成任务。若需等待成员回报，请调用 swarm_wait；若所有验证与合入已完成，请在公共板发布不带 @ 的 `[done] <摘要>` 收尾后再向用户汇报。',
      }))
      return
    }

    const member = state.members.find(m => m.name === lowerName)
    if (member === undefined || member.state === 'killed') return
    if (params.postedSinceWake.has(agent.id)) return

    const count = (params.stopGateNudges.get(agent.id) ?? 0) + 1
    params.stopGateNudges.set(agent.id, count)
    if (count > MAX_WORKER_STOP_NUDGES) return

    agent.steer(createSwarmDispatchMessage({
      handoffId: state.handoffId,
      reason: 'stop-gate',
      text: '你尚未在公共板汇报结果。请在同一轮内调用 post_message（以 `[done]` 或 `[blocked]` 开头并 `@目标成员`）并紧接着调用 swarm_wait 进入零成本等待。',
    }))
  }, {
    target: params.agentCtx,
    phase: 'policy',
    scope,
    label: `board:stop-gate:${lowerName}`,
  })

  return () => {
    disposeStopping()
    disposePreStep()
    for (const sid of params.parkedWaiters.keys()) {
      if (params.ctx.agents.get(sid) === undefined) params.cleanupAgent(sid)
    }
  }
}

export async function sweepWatchdogRoots(deps: {
  readonly activeRoots: ReadonlyMap<SessionId, TrackedRoot>
  readonly store: SwarmStore
  readonly sessions: BoardSessionPort
  readonly telemetry?: LiveTelemetryHub
  readonly getConfig: () => DshSwarmConfig
  readonly headlessCoordWaiters: ReadonlyMap<SessionId, unknown>
  readonly onBudgetExceeded?: (rootAgent: Agent, alert: WatchdogAlert) => void | Promise<void>
  readonly postMessage: (
    rootAgent: Agent,
    input: { author: string; authorRole: AuthorRole; text: string; tag?: BoardTag },
  ) => Promise<unknown>
  readonly now: number
}): Promise<void> {
  const cfg = deps.getConfig()
  const stallThreshold = Math.max(5_000, cfg.stallTimeoutMs)

  for (const [rootId, tracked] of deps.activeRoots.entries()) {
    const state = deps.store.getState(tracked.rootAgent.session)
    if (state === null || state.status !== 'active') continue

    const workingMembers = state.members
      .filter(m => m.role !== 'coordinator' && m.state === 'working')
      .map(m => m.name)

    if (deps.telemetry !== undefined) {
      deps.telemetry.setBudgetPolicy(rootId, {
        maxSwarmTokens: cfg.maxSwarmTokens,
        maxEstimatedCostUsd: cfg.maxEstimatedCostUsd,
      })
      const alerts = deps.telemetry.inspectWatchdog(rootId, {
        workingMembers,
        workerSilenceTimeoutMs: cfg.workerSilenceTimeoutMs,
        softHeartbeatSteps: cfg.workerSoftHeartbeatSteps,
        maxWorkerSteps: cfg.maxWorkerSteps,
        now: deps.now,
      })

      let trippedExceeded = false
      for (const alert of alerts) {
        if (alert.kind === 'budget_exceeded') {
          if (tracked.budgetExceededTripped) continue
          tracked.budgetExceededTripped = true
          trippedExceeded = true
          const tok = deps.telemetry.getTokenSummary(rootId)
          deps.store.syncMetrics(tracked.rootAgent.session, state.handoffId, {
            tokenUsage: tok.tokenTotals,
            cacheHitRate: tok.cacheHitRate,
            boostShare: tok.boostShare,
            budgetPct: tok.budgetPct,
          }, deps.now)
          deps.store.appendBoardPost(tracked.rootAgent.session, {
            handoffId: state.handoffId,
            author: 'watchdog',
            authorRole: 'system',
            tag: 'checkpoint',
            text: `[checkpoint] ${alert.detail}`,
          })
          if (deps.onBudgetExceeded !== undefined) await deps.onBudgetExceeded(tracked.rootAgent, alert)
          else await deps.sessions.pauseAllForRoot(tracked.rootAgent)
          break
        }
        if (alert.kind === 'budget_warn') {
          const tok = deps.telemetry.getTokenSummary(rootId)
          deps.store.syncMetrics(tracked.rootAgent.session, state.handoffId, {
            tokenUsage: tok.tokenTotals,
            cacheHitRate: tok.cacheHitRate,
            boostShare: tok.boostShare,
            budgetPct: tok.budgetPct,
          }, deps.now)
          await deps.postMessage(tracked.rootAgent, {
            author: 'watchdog', authorRole: 'system', tag: 'checkpoint',
            text: `[checkpoint] @coordinator ${alert.detail}`,
          })
          continue
        }
        if (alert.kind === 'step_soft_heartbeat' && alert.member !== undefined) {
          const workerAgent = deps.sessions.getLiveWorker(rootId, alert.member)
          if (workerAgent !== undefined && workerAgent.status === 'running') {
            workerAgent.steer(createSwarmDispatchMessage({
              handoffId: state.handoffId, reason: 'step-heartbeat',
              text: `[步数心跳提醒] ${alert.detail}`,
            }))
          }
          continue
        }
        if (alert.kind === 'step_hard_limit' && alert.member !== undefined) {
          const lastAlert = tracked.hardLimitAlertsByMember.get(alert.member) ?? 0
          if (deps.now - lastAlert < stallThreshold) continue
          tracked.hardLimitAlertsByMember.set(alert.member, deps.now)
          const workerAgent = deps.sessions.getLiveWorker(rootId, alert.member)
          if (workerAgent !== undefined && workerAgent.status === 'running') {
            workerAgent.steer(createSwarmDispatchMessage({
              handoffId: state.handoffId, reason: 'step-heartbeat',
              text: `[硬步数上限] ${alert.detail} 请立即停止额外探索，在公共板发布 [checkpoint] 或 [blocked] 并调用 swarm_wait 等待指令。`,
            }))
          }
          await deps.postMessage(tracked.rootAgent, {
            author: 'watchdog', authorRole: 'system', tag: 'stall',
            text: `[stall] @coordinator ${alert.detail}`,
          })
          continue
        }
        if (alert.kind === 'oscillation_loop' && alert.member !== undefined) {
          await deps.postMessage(tracked.rootAgent, {
            author: 'watchdog', authorRole: 'system', tag: 'stall',
            text: `[stall] @coordinator @${alert.member} ${alert.detail} 建议切换 Boost 推理或由协调者介入排查根因。`,
          })
          continue
        }
        if (alert.kind === 'silent_worker' && alert.member !== undefined) {
          const rec = tracked.silentAlertsByMember.get(alert.member) ?? { count: 0, lastAt: 0 }
          if (rec.count >= MAX_WATCHDOG_NUDGES) continue
          const silenceBackoff = Math.max(5_000, cfg.workerSilenceTimeoutMs) * Math.pow(2, rec.count)
          if (rec.lastAt > 0 && deps.now - rec.lastAt < silenceBackoff) continue
          tracked.silentAlertsByMember.set(alert.member, { count: rec.count + 1, lastAt: deps.now })
          await deps.postMessage(tracked.rootAgent, {
            author: 'watchdog', authorRole: 'system', tag: 'stall',
            text: `[stall] @coordinator ${alert.detail}`,
          })
        }
      }
      if (trippedExceeded) continue
    }

    const anyWorkerWorking = workingMembers.length > 0
    const rootRunning = tracked.rootAgent.status === 'running' && !deps.headlessCoordWaiters.has(rootId)
    if (anyWorkerWorking || rootRunning) {
      tracked.lastActivityAt = deps.now
      continue
    }
    const hasUnfinishedPlan = state.plan.some(t => t.status !== 'done')
    const hasWaitingWorkers = state.members.some(m => m.role !== 'coordinator' && m.state === 'waiting')
    if (!hasUnfinishedPlan && !hasWaitingWorkers) continue

    const backoff = stallThreshold * Math.pow(2, tracked.stallNudgeCount)
    const quietSince = Math.max(tracked.lastActivityAt, tracked.lastNudgeAt)
    if (deps.now - quietSince < backoff || tracked.stallNudgeCount >= MAX_WATCHDOG_NUDGES) continue

    tracked.stallNudgeCount += 1
    tracked.lastNudgeAt = deps.now
    const pendingSummary = state.plan
      .filter(t => t.status !== 'done')
      .slice(0, 5)
      .map(t => `${t.id}(${t.status}${t.owner ? `/@${t.owner}` : ''})`)
      .join(', ')

    await deps.postMessage(tracked.rootAgent, {
      author: 'watchdog', authorRole: 'system', tag: 'stall',
      text: `[stall] @coordinator 检测到全员均已停驻/休眠但协作尚未结束${pendingSummary ? `（未完成任务：${pendingSummary}）` : ''}，请检查进度、唤醒受阻成员或收尾发布 [done]。`,
    })
  }
}
