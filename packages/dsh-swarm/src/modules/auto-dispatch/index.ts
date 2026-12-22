/**
 * Pluggable `auto-dispatch` microkernel module (`id: 'auto-dispatch'`,
 * `dependsOn: ['store-board', 'human-loop', 'telemetry-sse']`).
 *
 * @module dsh-swarm/modules/auto-dispatch
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { createServiceToken, type SwarmKernelContext, type SwarmModule } from '../../kernel/index.js'
import {
  DEFAULT_AUTO_DISPATCH_THRESHOLD,
  DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS,
  DEFAULT_AUTO_ESCALATION_TEST_FAILURES,
  DEFAULT_SWARM_CONFIG,
  type AutoDispatchConfigSummary,
  type AutoDispatchDecision,
  type AutoDispatchMode,
  type AutoEscalationSignal,
} from '../../protocol/index.js'
import { STORE_TOKEN, type SwarmStore } from '../store-board/index.js'
import { TELEMETRY_TOKEN, type LiveTelemetryHub } from '../telemetry-sse/index.js'
import { AutoEscalationMonitor } from './escalation.js'
import { countRepoFilesCached, evaluateTaskForSwarm, type EvaluateAutoDispatchInput } from './scorer.js'

export { AutoEscalationMonitor, type AutoEscalationMonitorOptions } from './escalation.js'
export { countRepoFilesCached, evaluateTaskForSwarm, type EvaluateAutoDispatchInput } from './scorer.js'

export type AutoDispatchStarter = (rootAgent: Agent, objective: string, decision: AutoDispatchDecision) => Promise<void> | void
export interface AutoDispatchEvaluateRequest extends Omit<EvaluateAutoDispatchInput, 'config'> {
  readonly sessionId?: string
  readonly source?: 'chat' | 'handoff' | 'rpc'
  readonly thresholdOverride?: number
}

function readMessageText(content: readonly { readonly type: string; readonly text?: string }[]): string {
  return content.filter(b => b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('')
}

function isOwnCardId(id: string): boolean {
  return id.startsWith('autodisp-') || id.startsWith('autoesc-')
}

export class AutoDispatchService {
  private readonly lastDecisions = new Map<string, AutoDispatchDecision>()
  private readonly dismissedSessions = new Set<string>()
  private readonly trackedAgents = new Map<string, Agent>()
  private readonly startingSessions = new Set<string>()
  private readonly suppressedNextChat = new Set<string>()
  private runtimeOverrides: Partial<AutoDispatchConfigSummary> = {}
  private starter: AutoDispatchStarter | null = null
  private monitor: AutoEscalationMonitor | null = null
  private readonly disposers: Array<() => void> = []

  constructor(
    private readonly kctx: SwarmKernelContext,
    private readonly store: SwarmStore,
    private readonly telemetry: LiveTelemetryHub,
  ) {
    this.installHooks()
  }

  getEffectiveConfig(): AutoDispatchConfigSummary {
    const cfg = this.kctx.getConfig()
    return {
      mode: this.runtimeOverrides.mode ?? cfg.autoDispatchMode ?? DEFAULT_SWARM_CONFIG.autoDispatchMode,
      threshold: this.runtimeOverrides.threshold ?? cfg.autoDispatchThreshold ?? DEFAULT_AUTO_DISPATCH_THRESHOLD,
      escalationEnabled: this.runtimeOverrides.escalationEnabled ?? cfg.autoEscalationEnabled ?? true,
      escalationContextTokens: this.runtimeOverrides.escalationContextTokens ?? cfg.autoEscalationContextTokens ?? DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS,
      escalationTestFailures: this.runtimeOverrides.escalationTestFailures ?? cfg.autoEscalationTestFailures ?? DEFAULT_AUTO_ESCALATION_TEST_FAILURES,
    }
  }

  updateRuntimeConfig(patch: Partial<AutoDispatchConfigSummary>): AutoDispatchConfigSummary {
    const next: Partial<AutoDispatchConfigSummary> = { ...this.runtimeOverrides }
    if (patch.mode !== undefined) next.mode = patch.mode
    if (patch.threshold !== undefined && Number.isFinite(patch.threshold)) next.threshold = Math.max(0, Math.min(100, Math.round(patch.threshold)))
    if (patch.escalationEnabled !== undefined) next.escalationEnabled = patch.escalationEnabled
    if (patch.escalationContextTokens !== undefined && Number.isFinite(patch.escalationContextTokens)) next.escalationContextTokens = Math.max(0, Math.trunc(patch.escalationContextTokens))
    if (patch.escalationTestFailures !== undefined && Number.isFinite(patch.escalationTestFailures)) next.escalationTestFailures = Math.max(1, Math.trunc(patch.escalationTestFailures))
    this.runtimeOverrides = next
    return this.getEffectiveConfig()
  }

  bindStarter(starter: AutoDispatchStarter | null): void { this.starter = starter }
  dismissSession(sessionId: string): void { this.dismissedSessions.add(sessionId) }
  suppressNextChatCheck(sessionId: string): void { this.suppressedNextChat.add(sessionId) }
  getLastDecision(sessionId: string): AutoDispatchDecision | undefined { return this.lastDecisions.get(sessionId) }

  evaluate(request: AutoDispatchEvaluateRequest): AutoDispatchDecision {
    const eff = this.getEffectiveConfig()
    const effectiveMode: AutoDispatchMode = request.modeOverride ?? eff.mode
    const threshold = request.thresholdOverride !== undefined && Number.isFinite(request.thresholdOverride)
      ? Math.max(0, Math.min(100, Math.round(request.thresholdOverride)))
      : eff.threshold
    const decision = evaluateTaskForSwarm({
      ...request, modeOverride: effectiveMode,
      config: { autoDispatchMode: effectiveMode, autoDispatchThreshold: threshold },
    })
    if (request.sessionId !== undefined) this.lastDecisions.set(request.sessionId, decision)
    this.kctx.events.emit('autoDispatch:evaluated', {
      ...(request.sessionId !== undefined ? { sessionId: request.sessionId } : {}),
      mode: effectiveMode, decision, source: request.source ?? 'rpc', ts: decision.evaluatedAt,
    })
    return decision
  }

  private resolveLiveAgent(sessionId: string): Agent | undefined {
    const tracked = this.trackedAgents.get(sessionId)
    if (tracked !== undefined) return tracked
    try { return this.kctx.ctx.get('agents')?.get(brandString<SessionId>(sessionId)) } catch { return undefined }
  }

  private isSwarmActiveForSession(session: Session): boolean {
    if (!this.store.isReady()) return false
    try {
      const state = this.store.getState(session)
      return state !== null && (state.status === 'active' || state.status === 'paused')
    } catch { return false }
  }

  private isSwarmActiveForSessionId(sessionId: string): boolean {
    if (this.startingSessions.has(sessionId)) return true
    const agent = this.resolveLiveAgent(sessionId)
    if (agent !== undefined) return this.isSwarmActiveForSession(agent.session)
    try {
      const session = this.kctx.ctx.get('sessions')?.get(brandString<SessionId>(sessionId))
      return session !== undefined ? this.isSwarmActiveForSession(session as Session) : false
    } catch { return false }
  }

  private isMockProvider(agent: Agent): boolean {
    const provider = agent.model.current()?.provider.trim().toLowerCase() ?? ''
    return provider === 'mock' || provider === 'test' || provider.startsWith('mock-')
  }

  private clearOwnPendingCard(sessionId: string): void {
    const pending = this.telemetry.getPendingQuestion(sessionId)
    if (pending !== null && isOwnCardId(pending.id)) {
      this.telemetry.setPendingQuestion(sessionId, null)
    }
  }

  private invokeStarter(agent: Agent, prompt: string, decision: AutoDispatchDecision): void {
    if (this.starter === null || this.startingSessions.has(agent.id) || this.isSwarmActiveForSession(agent.session)) return
    this.clearOwnPendingCard(agent.id)
    this.startingSessions.add(agent.id)
    void Promise.resolve(this.starter(agent, prompt, decision))
      .catch(() => {})
      .finally(() => { this.startingSessions.delete(agent.id) })
  }

  private mountSuggestionCard(agent: Agent, prompt: string, decision: AutoDispatchDecision): void {
    if (this.telemetry.getPendingQuestion(agent.id) !== null || this.startingSessions.has(agent.id)) return
    const handle = this.telemetry.setPendingQuestion(agent.id, {
      id: `autodisp-${Date.now()}`,
      title: `检测到适合 Swarm 并行协作的任务（评分 ${decision.score}）`,
      prompt: `${decision.reasons.slice(0, 3).join('；')}\n推荐模式：${decision.recommendedMode}（${decision.recommendedWorkers} 工蜂）。${decision.savingsHint}`,
      options: [
        { id: 'start', label: `一键启动 Swarm（推荐 ${decision.recommendedWorkers} 工蜂）`, recommended: true },
        { id: 'single', label: '继续单代理' },
        { id: 'dismiss', label: '本次会话不再提示' },
      ],
      allowFreeText: false,
    })
    void handle.promise.then((answer) => {
      if (answer === null) return
      const picked = answer.selectedOptionIds?.[0] ?? answer.answer
      if (picked === 'dismiss') this.dismissSession(agent.id)
      else if (picked === 'start') this.invokeStarter(agent, prompt, decision)
    })
  }

  private handleEscalation(signal: AutoEscalationSignal): void {
    this.kctx.events.emit('autoDispatch:escalation', { sessionId: signal.sessionId, signal, ts: signal.triggeredAt })
    const eff = this.getEffectiveConfig()
    if (!eff.escalationEnabled || eff.mode === 'off' || this.dismissedSessions.has(signal.sessionId)) return
    if (this.startingSessions.has(signal.sessionId) || this.isSwarmActiveForSessionId(signal.sessionId)) return
    const agent = this.resolveLiveAgent(signal.sessionId)
    if (agent === undefined || this.telemetry.getPendingQuestion(signal.sessionId) !== null) return
    const handle = this.telemetry.setPendingQuestion(signal.sessionId, {
      id: `autoesc-${signal.trigger}-${signal.triggeredAt}`,
      title: signal.trigger === 'context_bloat' ? '单代理上下文偏高，建议升级 Swarm' : '检测到测试连挂振荡，建议升级 Swarm',
      prompt: `${signal.reason}\n建议命令：\`${signal.suggestedCommand}\``,
      options: [
        { id: 'escalate', label: '升级 Swarm 独立审查/隔离修复', recommended: true },
        { id: 'single', label: '继续单代理' },
        { id: 'dismiss', label: '本次会话不再提示' },
      ],
      allowFreeText: false,
    })
    void handle.promise.then((answer) => {
      if (answer === null) return
      const picked = answer.selectedOptionIds?.[0] ?? answer.answer
      if (picked === 'dismiss') this.dismissSession(signal.sessionId)
      else if (picked === 'escalate') {
        const dec: AutoDispatchDecision = {
          score: 80, threshold: eff.threshold, verdict: 'auto_swarm', shouldUseSwarm: true,
          reasons: [signal.reason], recommendedMode: signal.recommendedMode, recommendedWorkers: signal.recommendedWorkers,
          savingsHint: '动态升级可隔离修复并引入独立只读审查，避免上下文继续膨胀或振荡。',
          evaluatedAt: Date.now(), elapsedMs: 0,
        }
        this.invokeStarter(agent, signal.suggestedCommand, dec)
      }
    })
  }

  private installHooks(): void {
    this.disposers.push(
      this.kctx.events.on('handoff:started', (ev) => {
        this.clearOwnPendingCard(ev.sessionId)
      }, { phase: 'bridge', scope: this.kctx.scope, label: 'auto-dispatch:handoff-clear-card' }),
      this.kctx.hooks.on('agent/inbox/claimed', ({ agent, message }) => {
        const origin = agent.session.header.origin
        if (origin === 'side' || origin === 'subagent') return
        this.trackedAgents.set(agent.id, agent)
        const eff = this.getEffectiveConfig()
        if (eff.mode === 'off' || this.dismissedSessions.has(agent.id) || this.startingSessions.has(agent.id) || this.isSwarmActiveForSession(agent.session)) return
        if (message.source?.kind !== 'user') return
        const text = readMessageText(message.content).trim()
        if (!text || text.startsWith('/')) return
        if (this.suppressedNextChat.delete(agent.id)) return
        const decision = this.evaluate({ prompt: text, cwd: agent.session.header.cwd, sessionId: agent.id, source: 'chat' })
        if (decision.verdict === 'suggest_swarm') this.mountSuggestionCard(agent, text, decision)
        else if (decision.verdict === 'auto_swarm' && !this.isMockProvider(agent)) this.invokeStarter(agent, text, decision)
      }, { phase: 'policy', scope: this.kctx.scope, label: 'auto-dispatch:inbox' }),
      this.kctx.hooks.on('agent/disposed', ({ agent }) => { this.clearSession(agent.id) }, { phase: 'telemetry', scope: this.kctx.scope, label: 'auto-dispatch:agent-disposed' }),
      this.kctx.events.on('scope:disposed', (ev) => {
        if (ev.scope.startsWith('session:')) { const sid = ev.scope.slice('session:'.length); if (sid) this.clearSession(sid) }
      }, { phase: 'bridge', scope: this.kctx.scope, label: 'auto-dispatch:scope-cleanup' }),
    )
    this.monitor = new AutoEscalationMonitor({
      hooks: this.kctx.hooks, scope: this.kctx.scope, getConfig: () => this.getEffectiveConfig(),
      isSwarmActive: sid => this.isSwarmActiveForSessionId(sid), onSignal: signal => this.handleEscalation(signal),
    })
  }

  private clearSession(sessionId: string): void {
    this.trackedAgents.delete(sessionId); this.lastDecisions.delete(sessionId)
    this.dismissedSessions.delete(sessionId); this.startingSessions.delete(sessionId)
    this.suppressedNextChat.delete(sessionId); this.monitor?.clearSession(sessionId)
  }

  dispose(): void {
    this.monitor?.dispose(); this.monitor = null
    for (const d of this.disposers.reverse()) { try { d() } catch { /* ignore */ } }
    this.disposers.length = 0; this.trackedAgents.clear(); this.lastDecisions.clear()
    this.dismissedSessions.clear(); this.startingSessions.clear(); this.suppressedNextChat.clear(); this.starter = null
  }
}

export const AUTO_DISPATCH_TOKEN = createServiceToken<AutoDispatchService>('swarm.autoDispatch')

/** Create the pluggable `auto-dispatch` microkernel module. */
export function createAutoDispatchModule(): SwarmModule {
  let service: AutoDispatchService | null = null
  return {
    id: 'auto-dispatch',
    dependsOn: ['store-board', 'human-loop', 'telemetry-sse'],
    description: 'Zero-token pre-turn task scoring, 1-click Choice Card suggestions, guarded auto-start, and solo-session dynamic escalation.',
    setup(kctx: SwarmKernelContext): void {
      service = new AutoDispatchService(kctx, kctx.require(STORE_TOKEN), kctx.require(TELEMETRY_TOKEN))
      kctx.provide(AUTO_DISPATCH_TOKEN, service)
      kctx.onDispose(() => { service?.dispose(); service = null })
    },
    dispose(): void { service?.dispose(); service = null },
  }
}
