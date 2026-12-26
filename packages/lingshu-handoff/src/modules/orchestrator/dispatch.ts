/**
 * Worker scope hook registration (`approval/request`, failover, status, error),
 * dispatch/queueing/backpressure, external CLI turns, and idle compaction.
 *
 * @module dsh-swarm/modules/orchestrator/dispatch
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { workerScopeId } from '../../kernel/index.js'
import {
  COMPETING_WORKER_DENY_TOOLS,
  READONLY_ROLE_DENY_TOOLS,
  type ModelRoute,
  type ModelTier,
  type RosterMember,
  type WorkerRole,
} from '../../protocol/index.js'

const ROLE_LABEL_ZH: Readonly<Record<WorkerRole, string>> = {
  worker: '执行者',
  verifier: '验证者',
  critic: '评审者',
}
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-compaction'
import type {} from '@deepseek-ai/dsh-session-title'
import type {} from '@deepseek-ai/dsh-user-approval'
import { routeKeyOf } from '../router/index.js'
import { externalTurnPrompt } from '../prompt/assignment.js'
import { externalTurnReport } from '../runners/report.js'
import { createSwarmDispatchMessage, type DispatchReason } from '../store-board/index.js'
import { selectFailoverRoute } from './failover.js'
import { applyDelegatedSandboxAndApproval, fromModelSelection, isFailoverEligibleFailure, toModelSelection } from './helpers.js'
import { installTelemetryListenersImpl, resolveTrackedWorker } from './hooks.js'
import {
  COMPACTION_PRESSURE_TOKENS,
  DEFAULT_COOLDOWN_MS,
  MAX_FAILOVERS_PER_TURN,
  type LiveWorkerEntry,
  type OrchestratorContext,
  type QueuedDispatch,
  type TrackedWorkerView,
  type WorkerSetupInfo,
} from './types.js'

export interface DispatchCallbacks {
  readonly ensureSessionUsage: () => void
  readonly ensureLiveWorker: (rootAgent: Agent, member: RosterMember, handoffId: string) => Promise<LiveWorkerEntry>
  readonly settleAndDisposeWorker: (rootSessionId: SessionId, memberName: string, nextState?: 'stopped' | 'killed') => Promise<void>
}

export function clearIdleTimer(entry: LiveWorkerEntry): void {
  if (entry.idleTimer !== null) {
    clearTimeout(entry.idleTimer)
    entry.idleTimer = null
  }
}

export function claimSlot(oc: OrchestratorContext, entry: LiveWorkerEntry): void {
  if (!entry.holdsSlot) {
    entry.holdsSlot = true
    oc.setActiveRunning(oc.getActiveRunning() + 1)
  }
}

export function releaseSlot(oc: OrchestratorContext, entry: LiveWorkerEntry): void {
  if (entry.holdsSlot) {
    entry.holdsSlot = false
    oc.setActiveRunning(Math.max(0, oc.getActiveRunning() - 1))
  }
}

export function armIdleEviction(
  oc: OrchestratorContext,
  entry: LiveWorkerEntry,
  settle: DispatchCallbacks['settleAndDisposeWorker'],
): void {
  clearIdleTimer(entry)
  const ms = oc.getConfig().idleEvictMs
  if (!Number.isFinite(ms) || ms <= 0) return
  entry.idleTimer = setTimeout(() => {
    entry.idleTimer = null
    if (entry.disposing !== null || entry.handle.agent.status !== 'idle') return
    void settle(entry.rootSessionId, entry.name, 'stopped')
  }, ms)
  entry.idleTimer.unref?.()
}

export function maybeCompactIdleWorker(oc: OrchestratorContext, entry: LiveWorkerEntry): void {
  const compaction = oc.ctx.get('compaction')
  const telemetry = oc.getTelemetry()
  if (compaction === undefined || telemetry === undefined) return
  const usage = telemetry.getWorkerTokens(entry.rootSessionId, entry.name)
  if (usage === undefined || usage.input + usage.cachedInput < COMPACTION_PRESSURE_TOKENS) return
  const agent = entry.handle.agent
  if (agent.status !== 'idle' || entry.disposing !== null || oc.isDisposed()) return
  const sel = agent.model.current()
  void compaction.compactIfNeeded(
    {
      session: agent.session,
      options: {
        ...(sel?.provider !== undefined ? { provider: sel.provider } : {}),
        ...(sel?.model !== undefined ? { model: sel.model } : {}),
      },
    },
    'pressure',
    AbortSignal.timeout(30_000),
  ).catch(() => {})
}

function getCurrentMemberTier(oc: OrchestratorContext, rootAgent: Agent, memberName: string, fallbackTier: ModelTier): ModelTier {
  if (!oc.store.isReady()) return fallbackTier
  try {
    return oc.store.getState(rootAgent.session)?.members.find(m => m.name === memberName.toLowerCase())?.tier ?? fallbackTier
  } catch {
    return fallbackTier
  }
}

export async function configureWorkerScopeImpl(
  oc: OrchestratorContext,
  agentCtx: Context,
  workerAgent: Agent,
  info: WorkerSetupInfo,
  cbs: DispatchCallbacks,
): Promise<void> {
  const { member, isResume } = info
  const scope = workerScopeId(info.rootAgent.id, member.name)

  // Side sessions have a new scope. Join the exact parent revision before
  // restricting tools, including when a stopped member is brought back.
  const presets = agentCtx.get('agentPresets')
  if (presets && presets.composedPreset(agentCtx) === undefined) {
    presets.composeFrom(agentCtx, info.rootAgent.ctx)
  }

  if (!isResume) {
    const label = ROLE_LABEL_ZH[member.role as WorkerRole] ?? member.role
    workerAgent.session.append('session/title', {
      title: `@${member.name} · ${label}`,
      messageSeqs: [],
      source: { kind: 'user' },
    })
    applyDelegatedSandboxAndApproval(oc.ctx, oc.getTelemetry(), info.rootAgent, workerAgent, member)
  }

  const humanLoop = oc.getHumanLoop()
  if (humanLoop !== undefined) {
    humanLoop.approvals.attachWorkerApprovalHook({
      hooks: oc.gateway,
      ctx: oc.ctx,
      workerCtx: agentCtx,
      rootSessionId: info.rootAgent.id,
      memberName: member.name,
      scope,
      getConfig: oc.getConfig,
    })
  } else if (oc.getTelemetry() !== undefined) {
    oc.gateway.on('approval/request', async (req, next) => {
      const telemetry = oc.getTelemetry()
      if (telemetry === undefined) return next()
      const isHeadless = oc.ctx.get('appExit') !== undefined && oc.ctx.get('webServer') === undefined
      const handle = telemetry.requestApproval(info.rootAgent.id, {
        member: member.name,
        toolName: req.toolName,
        summary: req.reason ?? `@${member.name} 请求执行 ${req.toolName}`,
        timeoutMs: oc.getConfig().approvalTimeoutMs,
        headless: isHeadless,
        signal: req.signal,
      })
      return (await handle.promise) === 'allow' ? 'allowed-once' : 'rejected'
    }, { target: agentCtx, phase: 'guard', scope, label: `orchestrator:approval:${member.name}` })
  }

  installModelSelection(agentCtx)

  const denyTools: string[] = [...COMPETING_WORKER_DENY_TOOLS]
  if (member.role === 'verifier' || member.role === 'critic') denyTools.push(...READONLY_ROLE_DENY_TOOLS)
  agentCtx.tools.restrict({ deny: denyTools })

  installTelemetryListenersImpl(
    oc, agentCtx, workerAgent.id, info.rootAgent.id, member.name,
    () => getCurrentMemberTier(oc, info.rootAgent, member.name, member.tier),
    info.rootAgent, cbs.ensureSessionUsage,
  )

  let workerFailoverInFlight = false
  const scheduleContinue = (agent: Agent, tracked: TrackedWorkerView, text: string): void => {
    queueMicrotask(() => {
      if (oc.isDisposed() || !oc.store.isReady() || tracked.isClosed()) {
        if (tracked.managed !== undefined) { releaseSlot(oc, tracked.managed); drainQueue(oc, cbs) }
        return
      }
      const st = oc.store.getState(info.rootAgent.session)
      if (st === null || st.status !== 'active') {
        if (tracked.managed !== undefined) { releaseSlot(oc, tracked.managed); drainQueue(oc, cbs) }
        return
      }
      try {
        agent.followup(createSwarmDispatchMessage({ handoffId: tracked.handoffId, reason: 'failover-continue', text }))
      } catch {
        if (agent.status !== 'running' && tracked.managed !== undefined) {
          releaseSlot(oc, tracked.managed)
          drainQueue(oc, cbs)
        }
      }
    })
  }

  oc.gateway.on('agent/request-error', async ({ agent, provider, failure }, next) => {
    if (!isFailoverEligibleFailure(failure)) return next()
    const tracked = resolveTrackedWorker(oc, agent.id)
    if (tracked === undefined || tracked.getFailoverCount() >= MAX_FAILOVERS_PER_TURN) return next()
    const currentSel = agent.model.current()
    const currentRoute: ModelRoute = currentSel !== undefined
      ? fromModelSelection(currentSel)
      : { provider, model: member.model?.model ?? '' }
    oc.cooldowns.set(routeKeyOf(provider, currentRoute.model), Date.now() + (failure.providerRetryAfterMs ?? DEFAULT_COOLDOWN_MS))

    let fallback: ModelRoute | undefined
    workerFailoverInFlight = true
    try {
      fallback = await selectFailoverRoute(oc, info.rootAgent, tracked.role, currentRoute)
    } finally {
      workerFailoverInFlight = false
    }
    if (oc.isDisposed() || tracked.isClosed() || fallback === undefined) {
      if (fallback === undefined && !oc.isDisposed() && !tracked.isClosed() && agent.status === 'idle') {
        tracked.setFailoverCount(0)
        if (tracked.managed !== undefined) {
          releaseSlot(oc, tracked.managed)
          armIdleEviction(oc, tracked.managed, cbs.settleAndDisposeWorker)
          maybeCompactIdleWorker(oc, tracked.managed)
        }
        oc.hooks.onWorkerIdle?.(tracked.rootSessionId, tracked.name, agent)
        if (tracked.managed !== undefined) drainQueue(oc, cbs)
      }
      return next()
    }

    tracked.setFailoverCount(tracked.getFailoverCount() + 1)
    agent.model.select(toModelSelection(fallback))
    const continueText = `[系统故障转移] 模型 ${currentRoute.provider}/${currentRoute.model} 触发限流/服务故障（${failure.code}${failure.status ? `/${failure.status}` : ''}），已切换至 ${fallback.provider}/${fallback.model}，请继续完成当前工作并在完成后汇报消息板。`
    tracked.setPendingContinue({ text: continueText })
    queueMicrotask(() => {
      if (oc.isDisposed() || !oc.store.isReady() || tracked.isClosed()) return
      try {
        const currentState = oc.store.getState(info.rootAgent.session)
        const existing = currentState?.members.find(m => m.name === tracked.name)
        if (currentState !== null && existing !== undefined && existing.state !== 'killed') {
          oc.store.patchMember(
            info.rootAgent.session, currentState.handoffId, tracked.name,
            { model: fallback, routeProvider: fallback.provider, routeModel: fallback.model, stickyRouteKey: routeKeyOf(fallback.provider, fallback.model) },
            { failovers: 1 },
          )
        }
        oc.hooks.onFailover?.(info.rootAgent.id, tracked.name, currentRoute, fallback)
      } catch { /* swallow teardown race */ }
    })
    if (agent.status === 'idle') {
      tracked.setPendingContinue(null)
      scheduleContinue(agent, tracked, continueText)
    }
    return undefined
  }, { target: agentCtx, phase: 'guard', scope, label: `orchestrator:worker-failover:${member.name}` })

  oc.gateway.on('agent/status', ({ agent, status }) => {
    const tracked = resolveTrackedWorker(oc, agent.id)
    if (tracked === undefined) return
    if (status === 'running') {
      if (tracked.managed !== undefined) {
        clearIdleTimer(tracked.managed)
        claimSlot(oc, tracked.managed)
      }
      if (!tracked.getWasRunning()) {
        tracked.setWasRunning(true)
        oc.getTelemetry()?.recordTurnStart(tracked.rootSessionId, tracked.name)
      }
      return
    }
    tracked.setWasRunning(false)
    const pendingContinue = tracked.getPendingContinue()
    if (pendingContinue !== null) {
      tracked.setPendingContinue(null)
      scheduleContinue(agent, tracked, pendingContinue.text)
      return
    }
    if (workerFailoverInFlight) return
    tracked.setFailoverCount(0)
    if (tracked.managed !== undefined) {
      releaseSlot(oc, tracked.managed)
      armIdleEviction(oc, tracked.managed, cbs.settleAndDisposeWorker)
      maybeCompactIdleWorker(oc, tracked.managed)
    }
    oc.hooks.onWorkerIdle?.(tracked.rootSessionId, tracked.name, agent)
    if (tracked.managed !== undefined) drainQueue(oc, cbs)
  }, { target: agentCtx, phase: 'bridge', scope, label: `orchestrator:worker-status:${member.name}` })

  oc.gateway.on('agent/error', ({ agent, error }) => {
    const tracked = resolveTrackedWorker(oc, agent.id)
    if (tracked === undefined || tracked.getPendingContinue() !== null) return
    oc.hooks.onWorkerError?.(tracked.rootSessionId, tracked.name, error)
  }, { target: agentCtx, phase: 'bridge', scope, label: `orchestrator:worker-error:${member.name}` })

  await oc.hooks.setupWorker?.(agentCtx, workerAgent, info)
}

export function dispatchExternalWorker(
  oc: OrchestratorContext,
  rootAgent: Agent,
  member: RosterMember,
  handoffId: string,
  text: string,
  reason: DispatchReason,
  meta: { fromSeq?: number; toSeq?: number } | undefined,
  cbs: DispatchCallbacks,
): void {
  const runner = oc.getCliRunner()
  if (runner === undefined) return
  const key = oc.keyOf(rootAgent.id, member.name)
  oc.externalActiveKeys.add(key)
  if (member.state !== 'working') oc.store.patchMember(rootAgent.session, handoffId, member.name, { state: 'working' })
  const cfg = oc.getConfig()
  const isWsl = member.agentEnv === 'wsl'
  let bridgeRoute: ModelRoute | undefined
  if (member.model !== undefined && oc.isProviderRegistered(member.model.provider)) {
    bridgeRoute = member.model
  } else {
    try { bridgeRoute = oc.getRootBaselineRoute(rootAgent) } catch { bridgeRoute = undefined }
  }
  const hostLlm = oc.ctx.get('llm')
  void runner.runTurn({
    rootSessionId: rootAgent.id, memberName: member.name, role: member.role as WorkerRole,
    runtimeSpec: member.agentRuntime ?? 'claude', workspacePath: member.workspacePath,
    ...(isWsl ? { wslWorkspacePath: member.workspacePath } : {}),
    wslDistro: cfg.wslDistro, prompt: externalTurnPrompt(member, text), resumeId: member.externalSessionId,
    telemetry: oc.getTelemetry(), providerPricing: cfg.providerPricing,
    ...(hostLlm !== undefined && bridgeRoute !== undefined ? { llm: hostLlm, route: bridgeRoute } : {}),
    onUsage: (ev) => {
      oc.getRouter()?.recordLedgerUsage({
        routeKey: routeKeyOf(ev.provider, ev.model), provider: ev.provider, model: ev.model,
        requests: 1, inputTokens: ev.inputTokens, cachedInputTokens: ev.cachedInputTokens,
        outputTokens: ev.outputTokens, reasoningTokens: ev.reasoningTokens,
        estimatedCostUsd: ev.estimatedCostUsd, agentRuntime: ev.agentRuntime,
      })
    },
  }).then(async (result) => {
    if (oc.isDisposed() || !oc.store.isReady()) return
    const freshState = oc.store.getState(rootAgent.session)
    const freshMember = freshState?.members.find(m => m.name === member.name)
    if (freshState?.handoffId !== handoffId || !freshMember || freshMember.state === 'killed' || freshMember.sessionId !== member.sessionId) return
    oc.store.patchMember(rootAgent.session, handoffId, member.name, {
      state: 'waiting', ...(result.externalSessionId ? { externalSessionId: result.externalSessionId } : {}),
    })
    if (result.cancelled || freshState.status !== 'active') return
    if (reason === 'brief' && meta?.toSeq !== undefined && member.sessionId) {
      oc.hooks.onInitialBriefDelivered?.(brandString<SessionId>(member.sessionId), meta.toSeq)
    }
    if (oc.hooks.onExternalTurnComplete !== undefined) {
      await oc.hooks.onExternalTurnComplete(rootAgent, member.name, result)
    } else {
      oc.store.appendBoardPost(rootAgent.session, {
        handoffId, author: member.name, authorRole: member.role as WorkerRole,
        ...externalTurnReport(member.agentRuntime, result),
      })
    }
  }).catch((err: unknown) => {
    oc.hooks.onWorkerError?.(rootAgent.id, member.name, err)
  }).finally(() => {
    oc.externalActiveKeys.delete(key)
    drainQueue(oc, cbs)
  })
}

/** A running member can see a wake via swarm_wait on the same step.
 * Steer at the step boundary to avoid a second standalone turn for the same post. */
export function deliverDispatch(agent: Agent, input: Parameters<typeof createSwarmDispatchMessage>[0]): void {
  const message = createSwarmDispatchMessage(input)
  if (input.reason === 'board-wake' && agent.status === 'running') agent.steer(message)
  else agent.followup(message)
}

export async function deliverNow(
  oc: OrchestratorContext,
  rootAgent: Agent,
  member: RosterMember,
  handoffId: string,
  text: string,
  reason: DispatchReason,
  meta: { fromSeq?: number; toSeq?: number } | undefined,
  cbs: DispatchCallbacks,
): Promise<void> {
  const key = oc.keyOf(rootAgent.id, member.name)
  let claimedEntry: LiveWorkerEntry | undefined
  try {
    const entry = await cbs.ensureLiveWorker(rootAgent, member, handoffId)
    const freshState = !oc.isDisposed() && oc.store.isReady() ? oc.store.getState(rootAgent.session) : null
    const freshMember = freshState?.members.find(m => m.name === member.name)
    if (
      oc.isDisposed() || freshState === null || freshState.handoffId !== handoffId
      || freshState.status !== 'active' || freshMember === undefined
      || freshMember.state === 'killed' || entry.disposing !== null
    ) {
      oc.pendingSlots.delete(key)
      if (oc.isDisposed() || freshMember?.state === 'killed') await cbs.settleAndDisposeWorker(rootAgent.id, member.name, 'killed')
      else drainQueue(oc, cbs)
      return
    }
    clearIdleTimer(entry)
    claimSlot(oc, entry)
    claimedEntry = entry
    oc.pendingSlots.delete(key)
    if (freshMember.state !== 'working') oc.store.patchMember(rootAgent.session, handoffId, member.name, { state: 'working' })
    deliverDispatch(entry.handle.agent, {
      handoffId, reason, text, fromSeq: meta?.fromSeq, toSeq: meta?.toSeq,
    })
    if (reason === 'brief' && meta?.toSeq !== undefined) {
      oc.hooks.onInitialBriefDelivered?.(entry.handle.agent.id, meta.toSeq)
    }
  } catch (err) {
    oc.pendingSlots.delete(key)
    if (claimedEntry !== undefined && claimedEntry.handle.agent.status !== 'running') releaseSlot(oc, claimedEntry)
    drainQueue(oc, cbs)
    throw err
  }
}

export function enqueueCoalesced(oc: OrchestratorContext, item: QueuedDispatch): void {
  const existing = oc.wakeQueue.find(q => q.rootAgent.id === item.rootAgent.id && q.handoffId === item.handoffId && q.memberName === item.memberName)
  if (existing !== undefined) {
    existing.texts.push(...item.texts)
    const hasPreview = (existing.fromSeq !== undefined && existing.toSeq === undefined)
      || (item.fromSeq !== undefined && item.toSeq === undefined)
    if (hasPreview) existing.toSeq = undefined
    else if (item.toSeq !== undefined) existing.toSeq = Math.max(existing.toSeq ?? 0, item.toSeq)
    if (item.fromSeq !== undefined && existing.fromSeq === undefined) existing.fromSeq = item.fromSeq
    return
  }
  if (item.role === 'verifier' || item.role === 'critic') {
    const idx = oc.wakeQueue.findIndex(q => q.role === 'worker')
    if (idx === -1) oc.wakeQueue.push(item)
    else oc.wakeQueue.splice(idx, 0, item)
  } else {
    oc.wakeQueue.push(item)
  }
}

export function drainQueue(oc: OrchestratorContext, cbs: DispatchCallbacks): void {
  const maxActive = Math.max(1, oc.getConfig().maxActiveWorkers)
  const deferred: QueuedDispatch[] = []
  while (oc.currentConcurrency() < maxActive && oc.wakeQueue.length > 0) {
    if (oc.getLoadMonitor()?.shouldBackpressure() === true && oc.currentConcurrency() >= 1) break
    const next = oc.wakeQueue.shift()!
    const state = oc.store.getState(next.rootAgent.session)
    const member = state?.members.find(m => m.name === next.memberName)
    if (state?.handoffId !== next.handoffId || member === undefined || member.state === 'killed' || state.status !== 'active') continue
    const key = oc.keyOf(next.rootAgent.id, next.memberName)
    if (oc.isExternalCliMember(member)) {
      if (oc.externalActiveKeys.has(key)) { deferred.push(next); continue }
      dispatchExternalWorker(oc, next.rootAgent, member, next.handoffId, next.texts.join('\n\n'), next.reason, { fromSeq: next.fromSeq, toSeq: next.toSeq }, cbs)
      continue
    }
    const live = oc.liveByKey.get(key)
    if (oc.pendingSlots.has(key)) { deferred.push(next); continue }
    if (live !== undefined && live.holdsSlot && live.handle.agent.status === 'running') {
      deliverDispatch(live.handle.agent, {
        handoffId: next.handoffId, reason: next.reason, text: next.texts.join('\n\n'), fromSeq: next.fromSeq, toSeq: next.toSeq,
      })
      if (next.reason === 'brief' && next.toSeq !== undefined) oc.hooks.onInitialBriefDelivered?.(live.handle.agent.id, next.toSeq)
      continue
    }
    oc.pendingSlots.add(key)
    void deliverNow(oc, next.rootAgent, member, next.handoffId, next.texts.join('\n\n'), next.reason, { fromSeq: next.fromSeq, toSeq: next.toSeq }, cbs)
      .catch((err: unknown) => { oc.hooks.onWorkerError?.(next.rootAgent.id, next.memberName, err) })
  }
  if (deferred.length > 0) oc.wakeQueue.unshift(...deferred)
}
