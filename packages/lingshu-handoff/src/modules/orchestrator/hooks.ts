/**
 * ALL DSH Cordis hook bindings for `orchestrator`, routed exclusively through `DshHookGateway`
 * with deterministic phases (`guard` -> `policy` -> `bridge` -> `telemetry`) and scoped cleanup.
 *
 * @module dsh-swarm/modules/orchestrator/hooks
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { moduleScopeId, sessionScopeId, workerScopeId } from '../../kernel/index.js'
import {
  COMPETING_WORKER_DENY_TOOLS,
  READONLY_ROLE_DENY_TOOLS,
  type ModelRoute,
  type ModelTier,
  type RosterMember,
  type SwarmStateView,
  type WorkerRole,
} from '../../protocol/index.js'
import { resolveRouteTariff, routeKeyOf } from '../router/index.js'
import { createSwarmDispatchMessage } from '../store-board/index.js'
import { selectFailoverRoute } from './failover.js'
import {
  detectNotebookRecall,
  extractToolTargetSummary,
  fromModelSelection,
  isFailoverEligibleFailure,
  toModelSelection,
} from './helpers.js'
import {
  DEFAULT_COOLDOWN_MS,
  MAX_FAILOVERS_PER_TURN,
  type ExternalResumedEntry,
  type LiveWorkerEntry,
  type OrchestratorContext,
  type TrackedWorkerView,
} from './types.js'

function findSwarmMemberForWorkerSession(
  oc: OrchestratorContext,
  workerSessionId: SessionId,
): { rootAgent: Agent; handoffId: string; member: RosterMember } | undefined {
  if (!oc.store.isReady()) return undefined
  for (const rootAgent of oc.trackedRoots.values()) {
    let state: SwarmStateView | null
    try {
      state = oc.store.getState(rootAgent.session)
    } catch {
      continue
    }
    if (state === null) continue
    const member = state.members.find(m => m.sessionId === workerSessionId)
    if (member !== undefined) return { rootAgent, handoffId: state.handoffId, member }
  }
  return undefined
}

export function attachKilledTombstoneGuard(
  oc: OrchestratorContext,
  agentCtx: Context,
  rootSessionId: SessionId,
  memberName: string,
): void {
  agentCtx.tools.restrict({ deny: [...COMPETING_WORKER_DENY_TOOLS, ...READONLY_ROLE_DENY_TOOLS] })
  agentCtx.tools.guard?.(() => 'dsh-swarm: member was permanently killed and cannot execute tools')
  oc.gateway.on('agent/pre-step', async () => ({ kind: 'reject' }), {
    target: agentCtx,
    phase: 'guard',
    scope: workerScopeId(rootSessionId, `${memberName}:tombstone`),
    label: `orchestrator:killed-tombstone:${memberName}`,
  })
}

export function installExternalResumeGuardImpl(oc: OrchestratorContext): () => void {
  const scope = moduleScopeId('orchestrator')
  const disposeCreated = oc.gateway.on('agent/created', async ({ agent, source }) => {
    if (source !== 'resume') return undefined
    if (agent.session.header.origin !== 'side') return undefined
    if (oc.selfResumingSessionIds.has(agent.id)) return undefined
    if (oc.liveBySessionId.has(agent.id)) return undefined

    const match = findSwarmMemberForWorkerSession(oc, agent.id)
    if (match === undefined) return undefined
    const { rootAgent, handoffId, member } = match
    if (member.state === 'killed') {
      attachKilledTombstoneGuard(oc, agent.ctx, rootAgent.id, member.name)
      oc.externalResumed.set(agent.id, {
        rootSessionId: rootAgent.id, handoffId, memberName: member.name, role: member.role as WorkerRole,
        agent, killed: true, failoverCount: 0, pendingFailoverContinue: null, wasRunning: false,
      })
      return undefined
    }
    oc.externalResumed.set(agent.id, {
      rootSessionId: rootAgent.id, handoffId, memberName: member.name, role: member.role as WorkerRole,
      agent, killed: false, failoverCount: 0, pendingFailoverContinue: null, wasRunning: false,
    })
    await oc.configureWorkerScope(agent.ctx, agent, { rootAgent, handoffId, member, isResume: true })
    return undefined
  }, { phase: 'guard', scope, label: 'orchestrator:external-resume-guard' })

  const disposeDisposed = oc.gateway.on('agent/disposed', ({ agent }) => {
    const ext = oc.externalResumed.get(agent.id)
    oc.externalResumed.delete(agent.id)
    oc.sessionUsageTargets.delete(agent.id)
    if (ext !== undefined) {
      oc.gateway.disposeScope(workerScopeId(ext.rootSessionId, ext.memberName))
      if (ext.killed) {
        oc.gateway.disposeScope(workerScopeId(ext.rootSessionId, `${ext.memberName}:tombstone`))
      }
    }
  }, { phase: 'telemetry', scope, label: 'orchestrator:external-disposed-cleanup' })

  return () => {
    disposeCreated()
    disposeDisposed()
  }
}

export function installSessionUsageListenerImpl(oc: OrchestratorContext): () => void {
  return oc.gateway.on('session/event', (session, event) => {
    const telemetry = oc.getTelemetry()
    if (telemetry === undefined || event.type !== 'assistant/message') return
    const target = oc.sessionUsageTargets.get(session.id)
    if (target === undefined || event.data.usage === undefined) return
    const usage = event.data.usage
    const route = target.getRoute()
    const tariff = route?.provider && route.model
      ? resolveRouteTariff(route.provider, route.model, oc.getConfig().providerPricing)
      : undefined
    const res = telemetry.recordTokenUsage(
      target.rootSessionId, target.memberName, usage, target.getTier(),
      route ? { ...route, ...(tariff !== undefined ? { tariff } : {}) } : undefined,
    )
    if (route?.provider && route.model) {
      const uncachedInput = Math.max(0, Math.trunc((usage.inputTokens ?? 0) + (usage.cacheWriteTokens ?? 0)))
      const cachedInput = Math.max(0, Math.trunc(usage.cacheReadTokens ?? 0))
      const output = Math.max(0, Math.trunc(usage.outputTokens ?? 0))
      const reasoning = Math.max(0, Math.trunc(usage.reasoningTokens ?? 0))
      const costUsd = tariff !== undefined
        ? (
          (uncachedInput * tariff.inputPerMillionUsd)
          + (cachedInput * tariff.cachedInputPerMillionUsd)
          + (output * tariff.outputPerMillionUsd)
          + (reasoning * (tariff.reasoningPerMillionUsd ?? 0))
        ) / 1_000_000
        : 0
      oc.getRouter()?.recordLedgerUsage({
        routeKey: routeKeyOf(route.provider, route.model),
        provider: route.provider, model: route.model, requests: 1,
        inputTokens: uncachedInput, cachedInputTokens: cachedInput, outputTokens: output,
        reasoningTokens: reasoning, estimatedCostUsd: costUsd,
        ...(route.agentRuntime ? { agentRuntime: route.agentRuntime } : {}),
      })
    }
    if (res.budgetWarningDue || res.budgetExceeded) {
      const kind = res.budgetExceeded ? 'exceeded' : 'warn'
      queueMicrotask(() => {
        if (oc.isDisposed()) return
        void oc.hooks.onBudgetAlert?.(target.rootAgent, kind, res.budgetPct)
      })
    }
  }, { phase: 'telemetry', scope: moduleScopeId('orchestrator'), label: 'orchestrator:session-usage' })
}

export function installTelemetryListenersImpl(
  oc: OrchestratorContext,
  agentCtx: Context,
  targetSessionId: SessionId,
  rootSessionId: SessionId,
  memberName: string,
  getTier: () => ModelTier,
  rootAgent: Agent,
  ensureSessionUsage: () => void,
): () => void {
  const telemetry = oc.getTelemetry()
  if (telemetry === undefined) return () => {}
  ensureSessionUsage()
  oc.sessionUsageTargets.set(targetSessionId, {
    rootSessionId, memberName, getTier, rootAgent,
    getRoute: () => {
      const liveAgent = targetSessionId === rootSessionId ? rootAgent : oc.getLiveWorker(rootSessionId, memberName)
      const sel = liveAgent?.model.current()
      return sel !== undefined ? { provider: sel.provider, model: sel.model, agentRuntime: 'dsh' } : undefined
    },
  })

  const scope = targetSessionId === rootSessionId
    ? sessionScopeId(rootSessionId)
    : workerScopeId(rootSessionId, memberName)

  const disposers = [
    oc.gateway.on('agent/pre-step', async ({ agent, step }, next) => {
      const cfg = oc.getConfig()
      const res = telemetry.recordPreStep(rootSessionId, memberName, {
        step, softHeartbeatSteps: cfg.workerSoftHeartbeatSteps, maxWorkerSteps: cfg.maxWorkerSteps,
      })
      if (memberName !== 'coordinator' && res.softHeartbeatDue) {
        try {
          const st = oc.store.isReady() ? oc.store.getState(rootAgent.session) : null
          if (st !== null) {
            agent.inject(createSwarmDispatchMessage({
              handoffId: st.handoffId, reason: 'step-heartbeat',
              text: `[步数心跳提醒] 本轮已执行 ${res.step} 步，请尽快收敛、在公共板汇报进度并调用 swarm_wait。`,
            }))
          }
        } catch {
          // Non-fatal
        }
      }
      return next()
    }, { target: agentCtx, phase: 'telemetry', scope, label: `orchestrator:pre-step:${memberName}` }),

    oc.gateway.on('agent/assistant-stream', ({ frame }) => {
      if (frame.type === 'chunk') {
        telemetry.recordStreamActivity(rootSessionId, memberName, frame.chunk.type === 'reasoning-delta' ? 'thinking' : 'streaming')
      }
    }, { target: agentCtx, phase: 'telemetry', scope, label: `orchestrator:stream:${memberName}` }),

    oc.gateway.on('tools/execute', async (exec, next) => {
      const target = exec.name === 'notebook_recall' ? '' : extractToolTargetSummary(exec.arguments)
      telemetry.recordToolStart(rootSessionId, memberName, exec.name, target)
      return next()
    }, { target: agentCtx, phase: 'telemetry', scope, label: `orchestrator:tool-start:${memberName}` }),

    oc.gateway.on('tools/result', (exec, result) => {
      const target = exec.name === 'notebook_recall' ? '' : extractToolTargetSummary(exec.arguments)
      telemetry.recordToolEnd(rootSessionId, memberName, exec.name, !result.isError, {
        commandSignature: `${exec.name}:${target}`,
      })
    }, { target: agentCtx, phase: 'telemetry', scope, label: `orchestrator:tool-result:${memberName}` }),
  ]

  return () => {
    oc.sessionUsageTargets.delete(targetSessionId)
    for (const d of disposers.reverse()) {
      try { d() } catch { /* ignore */ }
    }
  }
}

export function installCoordinatorGuardsImpl(
  oc: OrchestratorContext,
  rootAgent: Agent,
  ensureSessionUsage: () => void,
  options?: { readonly hasNotebookRecall?: boolean },
): () => void {
  const disposers: Array<() => void> = []
  oc.registerRoot(rootAgent)
  disposers.push(installTelemetryListenersImpl(
    oc, rootAgent.ctx, rootAgent.id, rootAgent.id, 'coordinator', () => 'default', rootAgent, ensureSessionUsage,
  ))

  const scope = sessionScopeId(rootAgent.id)
  const hasNotebookRecall = options?.hasNotebookRecall ?? detectNotebookRecall(rootAgent)
  if (!hasNotebookRecall) {
    let coordFailoverCount = 0
    let pendingCoordContinue: string | null = null
    let coordFailoverInFlight = false
    let coordDisposed = false

    const scheduleCoordContinue = (text: string): void => {
      queueMicrotask(() => {
        if (coordDisposed || oc.isDisposed() || !oc.store.isReady()) return
        const latest = oc.store.getState(rootAgent.session)
        if (latest === null || latest.status !== 'active') return
        try {
          rootAgent.followup(createSwarmDispatchMessage({ handoffId: latest.handoffId, reason: 'failover-continue', text }))
        } catch {
          // Ignore cancelled root
        }
      })
    }

    disposers.push(() => {
      coordDisposed = true
      pendingCoordContinue = null
    })

    disposers.push(oc.gateway.on('agent/request-error', async ({ agent, provider, failure }, next) => {
      if (!isFailoverEligibleFailure(failure) || coordFailoverCount >= MAX_FAILOVERS_PER_TURN) return next()
      if (detectNotebookRecall(rootAgent)) return next()
      const currentSel = agent.model.current()
      if (currentSel === undefined) return next()
      const currentRoute = fromModelSelection(currentSel)
      oc.cooldowns.set(routeKeyOf(provider, currentRoute.model), Date.now() + (failure.providerRetryAfterMs ?? DEFAULT_COOLDOWN_MS))

      let fallback: ModelRoute | undefined
      coordFailoverInFlight = true
      try {
        fallback = await selectFailoverRoute(oc, rootAgent, 'worker', currentRoute)
      } finally {
        coordFailoverInFlight = false
      }
      if (coordDisposed || oc.isDisposed() || fallback === undefined || detectNotebookRecall(rootAgent)) return next()

      coordFailoverCount += 1
      agent.model.select(toModelSelection(fallback))
      const continueText = `[系统故障转移] 协调者模型 ${currentRoute.provider}/${currentRoute.model} 触发 ${failure.code}${failure.status ? `(${failure.status})` : ''}，已切换至 ${fallback.provider}/${fallback.model}，请继续推进当前协作。`
      pendingCoordContinue = continueText
      queueMicrotask(() => {
        if (coordDisposed || oc.isDisposed() || !oc.store.isReady()) return
        try {
          const st = oc.store.getState(rootAgent.session)
          if (st !== null) oc.store.syncMetrics(rootAgent.session, st.handoffId, { metricsDelta: { failovers: 1 } })
          oc.hooks.onFailover?.(rootAgent.id, 'coordinator', currentRoute, fallback)
        } catch { /* swallow teardown race */ }
      })
      if (agent.status === 'idle') {
        pendingCoordContinue = null
        scheduleCoordContinue(continueText)
      }
      return undefined
    }, { target: rootAgent.ctx, phase: 'guard', scope, label: 'orchestrator:coord-failover' }))

    disposers.push(oc.gateway.on('agent/status', ({ status }) => {
      if (status !== 'idle') return
      if (pendingCoordContinue !== null) {
        const text = pendingCoordContinue
        pendingCoordContinue = null
        scheduleCoordContinue(text)
        return
      }
      if (!coordFailoverInFlight) coordFailoverCount = 0
    }, { target: rootAgent.ctx, phase: 'bridge', scope, label: 'orchestrator:coord-status' }))
  }

  return () => {
    for (const d of disposers.reverse()) {
      try { d() } catch { /* ignore */ }
    }
  }
}

export function resolveTrackedWorker(
  oc: OrchestratorContext,
  agentId: SessionId,
): TrackedWorkerView | undefined {
  const managed = oc.liveBySessionId.get(agentId)
  if (managed !== undefined && managed.disposing === null) {
    return {
      managed, ext: undefined as ExternalResumedEntry | undefined,
      rootSessionId: managed.rootSessionId, handoffId: managed.handoffId, name: managed.name, role: managed.role,
      getFailoverCount: () => managed.failoverCount, setFailoverCount: v => { managed.failoverCount = v },
      getPendingContinue: () => managed.pendingFailoverContinue, setPendingContinue: v => { managed.pendingFailoverContinue = v },
      getWasRunning: () => managed.wasRunning, setWasRunning: v => { managed.wasRunning = v },
      isClosed: () => managed.disposing !== null,
    }
  }
  const ext = oc.externalResumed.get(agentId)
  if (ext !== undefined && !ext.killed) {
    return {
      managed: undefined as LiveWorkerEntry | undefined, ext,
      rootSessionId: ext.rootSessionId, handoffId: ext.handoffId, name: ext.memberName, role: ext.role,
      getFailoverCount: () => ext.failoverCount, setFailoverCount: v => { ext.failoverCount = v },
      getPendingContinue: () => ext.pendingFailoverContinue, setPendingContinue: v => { ext.pendingFailoverContinue = v },
      getWasRunning: () => ext.wasRunning, setWasRunning: v => { ext.wasRunning = v },
      isClosed: () => ext.killed,
    }
  }
  return undefined
}
