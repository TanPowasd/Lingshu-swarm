/**
 * `SwarmSessionManager` orchestrating native Cordis workers & external CLI/ACP backends.
 * All DSH Cordis hooks flow strictly through `DshHookGateway`.
 *
 * @module dsh-swarm/modules/orchestrator/manager
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { DshHookGateway, type SwarmEventBus } from '../../kernel/index.js'
import {
  parseAgentRuntimeSpec,
  type DshSwarmConfig,
  type ModelRoute,
  type ModelTier,
  type RelayToWorkerReply,
  type RosterMember,
  type SwitchMemberModelReply,
  type WorkerRole,
} from '../../protocol/index.js'
import type { HumanLoopService } from '../human-loop/index.js'
import type { SystemLoadMonitor } from '../proc/index.js'
import type { SwarmRouter } from '../router/index.js'
import type { ExternalCliWorkerRunner } from '../runners/index.js'
import { createSwarmDispatchMessage, type DispatchReason, type SwarmStore } from '../store-board/index.js'
import type { LiveTelemetryHub } from '../telemetry-sse/index.js'
import {
  configureWorkerScopeImpl,
  deliverDispatch,
  deliverNow,
  dispatchExternalWorker,
  enqueueCoalesced,
  type DispatchCallbacks,
} from './dispatch.js'
import {
  recordFailureAndEscalateImpl,
  resolveModelForRoleWithMeta,
  switchMemberModelImpl,
  switchWorkerModelImpl,
} from './failover.js'
import { fromModelSelection, toModelSelection } from './helpers.js'
import {
  installCoordinatorGuardsImpl,
  installExternalResumeGuardImpl,
  installSessionUsageListenerImpl,
} from './hooks.js'
import {
  disposeAllForRootImpl,
  killWorkerImpl,
  pauseAllForRootImpl,
  recoverFromPersistedStateImpl,
  settleAndDisposeWorkerImpl,
  spawnWorkerImpl,
  type LifecycleCallbacks,
} from './lifecycle.js'
import { relayToWorkerImpl } from './relay.js'
import type {
  ExternalResumedEntry,
  FailureEscalationResult,
  LiveWorkerEntry,
  OrchestratorContext,
  QueuedDispatch,
  RecoverySummary,
  RelayToWorkerOptions,
  ResolvedModelResult,
  SessionUsageTarget,
  SpawnWorkerOptions,
  WorkerHooks,
  WorkerSetupInfo,
} from './types.js'

export interface SwarmSessionManagerOptions {
  readonly gateway?: DshHookGateway
  readonly events?: SwarmEventBus
  readonly humanLoop?: HumanLoopService
  readonly router?: SwarmRouter
  readonly cliRunner?: ExternalCliWorkerRunner
  readonly loadMonitor?: SystemLoadMonitor
}

export class SwarmSessionManager {
  private readonly liveByKey = new Map<string, LiveWorkerEntry>()
  private readonly liveBySessionId = new Map<SessionId, LiveWorkerEntry>()
  private readonly trackedRoots = new Map<SessionId, Agent>()
  private readonly selfResumingSessionIds = new Set<SessionId>()
  private readonly externalResumed = new Map<SessionId, ExternalResumedEntry>()
  private readonly sessionUsageTargets = new Map<SessionId, SessionUsageTarget>()
  private readonly externalActiveKeys = new Set<string>()
  private readonly wakeQueue: QueuedDispatch[] = []
  private readonly cooldowns = new Map<string, number>()
  private readonly inFlightResumes = new Map<string, Promise<LiveWorkerEntry>>()
  private readonly spawningKeys = new Set<string>()
  private readonly relayingKeys = new Set<string>()
  private readonly memberFailureCounts = new Map<string, number>()
  private readonly pendingSlots = new Set<string>()
  private readonly gateway: DshHookGateway
  private readonly ownsGateway: boolean
  private readonly events?: SwarmEventBus
  private readonly humanLoop?: HumanLoopService
  private router?: SwarmRouter
  private cliRunner?: ExternalCliWorkerRunner
  private loadMonitor?: SystemLoadMonitor
  private externalGuardDispose: (() => void) | null = null
  private sessionUsageDispose: (() => void) | null = null
  private disposed = false
  private activeRunning = 0
  private readonly oc: OrchestratorContext
  private readonly dispatchCbs: DispatchCallbacks
  private readonly lifecycleCbs: LifecycleCallbacks

  constructor(
    private readonly ctx: Context,
    private readonly store: SwarmStore,
    private readonly getConfig: () => DshSwarmConfig,
    private readonly hooks: WorkerHooks = {},
    private telemetry?: LiveTelemetryHub,
    options: SwarmSessionManagerOptions = {},
  ) {
    this.ownsGateway = options.gateway === undefined
    this.gateway = options.gateway ?? new DshHookGateway(ctx)
    this.events = options.events
    this.humanLoop = options.humanLoop
    this.router = options.router
    this.cliRunner = options.cliRunner
    this.loadMonitor = options.loadMonitor

    this.oc = {
      ctx, store, getConfig, hooks, gateway: this.gateway, events: this.events,
      getTelemetry: () => this.telemetry,
      getHumanLoop: () => this.humanLoop,
      getRouter: () => this.router,
      getCliRunner: () => this.cliRunner,
      getLoadMonitor: () => this.loadMonitor,
      liveByKey: this.liveByKey, liveBySessionId: this.liveBySessionId,
      trackedRoots: this.trackedRoots, selfResumingSessionIds: this.selfResumingSessionIds,
      externalResumed: this.externalResumed, sessionUsageTargets: this.sessionUsageTargets,
      externalActiveKeys: this.externalActiveKeys, wakeQueue: this.wakeQueue,
      cooldowns: this.cooldowns, inFlightResumes: this.inFlightResumes,
      spawningKeys: this.spawningKeys, memberFailureCounts: this.memberFailureCounts,
      pendingSlots: this.pendingSlots,
      isDisposed: () => this.disposed, setDisposed: v => { this.disposed = v },
      getActiveRunning: () => this.activeRunning, setActiveRunning: v => { this.activeRunning = v },
      keyOf: (rootId, name) => this.keyOf(rootId, name),
      currentConcurrency: () => this.currentConcurrency(),
      isExternalSpec: spec => this.isExternalSpec(spec),
      isExternalCliMember: member => this.isExternalCliMember(member),
      getRootBaselineRoute: rootAgent => this.getRootBaselineRoute(rootAgent),
      isProviderRegistered: provider => this.isProviderRegistered(provider),
      getLiveWorker: (rootId, name) => this.getLiveWorker(rootId, name),
      registerRoot: rootAgent => this.registerRoot(rootAgent),
      configureWorkerScope: (agentCtx, workerAgent, info) => this.configureWorkerScope(agentCtx, workerAgent, info),
    }

    this.dispatchCbs = {
      ensureSessionUsage: () => this.ensureSessionUsageListener(),
      ensureLiveWorker: (rootAgent, member, handoffId) => this.ensureLiveWorker(rootAgent, member, handoffId),
      settleAndDisposeWorker: (rootId, name, nextState) => this.settleAndDisposeWorker(rootId, name, nextState),
    }

    this.lifecycleCbs = {
      ...this.dispatchCbs,
      dispatchMessage: (rootAgent, name, text, reason, meta) => this.dispatchMessage(rootAgent, name, text, reason, meta),
      registerLiveHandle: (rootAgent, handoffId, member, handle) => this.registerLiveHandle(rootAgent, handoffId, member, handle),
    }
  }

  /** Legacy standalone setter shims (kernel boot injects all dependencies via constructor options). */
  attachTelemetry(telemetry: LiveTelemetryHub): void { this.telemetry = telemetry }
  attachRouter(router: SwarmRouter): void { this.router = router }
  attachCliRunner(runner: ExternalCliWorkerRunner): void { this.cliRunner = runner }
  attachLoadMonitor(monitor: SystemLoadMonitor): void { this.loadMonitor = monitor }

  getActiveWorkerCount(): number {
    return this.activeRunning + this.externalActiveKeys.size
  }

  registerRoot(rootAgent: Agent): void {
    const isNew = !this.trackedRoots.has(rootAgent.id)
    this.trackedRoots.set(rootAgent.id, rootAgent)
    if (isNew) this.loadMonitor?.acquire()
    this.installExternalResumeGuard()
  }

  unregisterRoot(rootSessionId: SessionId): void {
    if (this.trackedRoots.delete(rootSessionId)) this.loadMonitor?.release()
    for (const [sid, t] of this.sessionUsageTargets.entries()) {
      if (t.rootSessionId === rootSessionId) this.sessionUsageTargets.delete(sid)
    }
    for (const [sid, ext] of this.externalResumed.entries()) {
      if (ext.rootSessionId === rootSessionId) this.externalResumed.delete(sid)
    }
  }

  installExternalResumeGuard(): () => void {
    if (this.externalGuardDispose !== null) return this.externalGuardDispose
    const dispose = installExternalResumeGuardImpl(this.oc)
    this.externalGuardDispose = () => { dispose(); this.externalGuardDispose = null }
    return this.externalGuardDispose
  }

  installCoordinatorGuards(rootAgent: Agent, options?: { readonly hasNotebookRecall?: boolean }): () => void {
    return installCoordinatorGuardsImpl(this.oc, rootAgent, () => this.ensureSessionUsageListener(), options)
  }

  private ensureSessionUsageListener(): void {
    if (this.sessionUsageDispose !== null) return
    const dispose = installSessionUsageListenerImpl(this.oc)
    this.sessionUsageDispose = () => { dispose(); this.sessionUsageDispose = null }
  }

  private keyOf(rootSessionId: SessionId, memberName: string): string {
    return `${rootSessionId}::${memberName.toLowerCase()}`
  }

  private currentConcurrency(): number {
    return this.activeRunning + this.pendingSlots.size + this.externalActiveKeys.size
  }

  private isExternalSpec(spec: { readonly kind: string; readonly env: string }): boolean {
    return spec.kind !== 'dsh' || (spec.env === 'wsl' && process.platform === 'win32')
  }

  private isExternalCliMember(member: Pick<RosterMember, 'agentRuntime' | 'agentEnv'>): boolean {
    const spec = parseAgentRuntimeSpec(member.agentRuntime)
    return spec !== null && this.isExternalSpec(spec)
  }

  private getRootBaselineRoute(rootAgent: Agent): ModelRoute {
    const current = rootAgent.model.current()
    if (current !== undefined) return fromModelSelection(current)
    const fallback = this.ctx.get('agentDefaultModel')?.currentSelection()
    if (fallback !== undefined) return fromModelSelection(fallback)
    throw new Error('dsh-swarm: root session has no configured provider/model')
  }

  private isProviderRegistered(provider: string): boolean {
    try {
      return this.ctx.llm.listProviders().some(p => p.id === provider)
    } catch {
      return false
    }
  }

  resolveModelForRoleWithMeta(rootAgent: Agent, role: WorkerRole, tier: ModelTier, explicitModel?: string): Promise<ResolvedModelResult> {
    return resolveModelForRoleWithMeta(this.oc, rootAgent, role, tier, explicitModel)
  }

  async resolveModelForRole(rootAgent: Agent, role: WorkerRole, tier: ModelTier, explicitModel?: string): Promise<ModelRoute> {
    return (await resolveModelForRoleWithMeta(this.oc, rootAgent, role, tier, explicitModel)).route
  }

  spawnWorker(options: SpawnWorkerOptions & { readonly agent?: undefined | 'dsh' | 'wsl:dsh' }): Promise<{ member: RosterMember; agent: Agent }>
  spawnWorker(options: SpawnWorkerOptions): Promise<{ member: RosterMember; agent?: Agent }>
  spawnWorker(options: SpawnWorkerOptions): Promise<{ member: RosterMember; agent?: Agent }> {
    return spawnWorkerImpl(this.oc, options, this.lifecycleCbs)
  }

  getLiveWorker(rootSessionId: SessionId, name: string): Agent | undefined {
    const lower = name.toLowerCase()
    const managed = this.liveByKey.get(this.keyOf(rootSessionId, lower))
    if (managed !== undefined) return managed.handle.agent
    for (const ext of this.externalResumed.values()) {
      if (ext.rootSessionId === rootSessionId && ext.memberName === lower && !ext.killed) return ext.agent
    }
    return undefined
  }

  getLiveWorkerBySessionId(workerSessionId: SessionId): { readonly rootSessionId: SessionId; readonly memberName: string; readonly agent: Agent } | undefined {
    const entry = this.liveBySessionId.get(workerSessionId)
    if (entry !== undefined) return { rootSessionId: entry.rootSessionId, memberName: entry.name, agent: entry.handle.agent }
    const ext = this.externalResumed.get(workerSessionId)
    if (ext !== undefined && !ext.killed) return { rootSessionId: ext.rootSessionId, memberName: ext.memberName, agent: ext.agent }
    return undefined
  }

  async steerMember(rootAgent: Agent, memberName: string, text: string, reason: DispatchReason = 'steer'): Promise<'steered' | 'dispatched' | 'queued'> {
    const name = memberName.toLowerCase()
    const state = this.store.getState(rootAgent.session)
    if (state === null) throw new Error('dsh-swarm: no active handoff state on root session')
    const member = state.members.find(m => m.name === name)
    if (member === undefined) throw new Error(`dsh-swarm: unknown member "${name}"`)
    if (member.role === 'coordinator') {
      if (rootAgent.status === 'running') {
        rootAgent.steer(createSwarmDispatchMessage({ handoffId: state.handoffId, reason, text }))
        return 'steered'
      }
      rootAgent.followup(createSwarmDispatchMessage({ handoffId: state.handoffId, reason, text }))
      return 'dispatched'
    }
    if (member.state === 'killed') throw new Error(`dsh-swarm: cannot steer permanently killed member "${name}"`)
    const liveAgent = this.getLiveWorker(rootAgent.id, name)
    if (liveAgent !== undefined && liveAgent.status === 'running') {
      liveAgent.steer(createSwarmDispatchMessage({ handoffId: state.handoffId, reason, text }))
      return 'steered'
    }
    if (this.isExternalCliMember(member) && this.externalActiveKeys.has(this.keyOf(rootAgent.id, name))) {
      await this.cliRunner?.cancel(rootAgent.id, name)
    }
    return await this.dispatchMessage(rootAgent, name, text, reason)
  }

  async dispatchMessage(
    rootAgent: Agent,
    memberName: string,
    text: string,
    reason: DispatchReason,
    meta?: { fromSeq?: number; toSeq?: number },
  ): Promise<'dispatched' | 'queued'> {
    const name = memberName.toLowerCase()
    const state = this.store.getState(rootAgent.session)
    if (state === null) throw new Error('dsh-swarm: no active handoff state on root session')
    const member = state.members.find(m => m.name === name)
    if (member === undefined) throw new Error(`dsh-swarm: unknown member "${name}"`)
    if (member.role === 'coordinator') {
      // A root may run more tools between dispatch and its wait. Preserve the wake
      // across that boundary instead of consuming it as steering during setup.
      rootAgent.followup(createSwarmDispatchMessage({ handoffId: state.handoffId, reason, text, ...meta }))
      return 'dispatched'
    }
    if (member.state === 'killed') throw new Error(`dsh-swarm: cannot wake permanently killed member "${name}"`)
    const key = this.keyOf(rootAgent.id, name)
    const live = this.liveByKey.get(key)
    if (live !== undefined && live.holdsSlot && live.handle.agent.status === 'running') {
      deliverDispatch(live.handle.agent, { handoffId: state.handoffId, reason, text, ...meta })
      if (reason === 'brief' && meta?.toSeq !== undefined) this.hooks.onInitialBriefDelivered?.(live.handle.agent.id, meta.toSeq)
      return 'dispatched'
    }
    if (member.sessionId !== undefined) {
      const ext = this.externalResumed.get(brandString<SessionId>(member.sessionId))
      if (ext !== undefined && !ext.killed) {
        if (member.state !== 'working') this.store.patchMember(rootAgent.session, state.handoffId, name, { state: 'working' })
        deliverDispatch(ext.agent, { handoffId: state.handoffId, reason, text, ...meta })
        if (reason === 'brief' && meta?.toSeq !== undefined) this.hooks.onInitialBriefDelivered?.(ext.agent.id, meta.toSeq)
        return 'dispatched'
      }
    }
    const maxActive = Math.max(1, this.getConfig().maxActiveWorkers)
    const backpressured = this.loadMonitor?.shouldBackpressure() === true && this.currentConcurrency() >= 1
    if (this.pendingSlots.has(key) || this.externalActiveKeys.has(key) || this.currentConcurrency() >= maxActive || backpressured) {
      enqueueCoalesced(this.oc, { rootAgent, memberName: name, role: member.role, handoffId: state.handoffId, texts: [text], reason, fromSeq: meta?.fromSeq, toSeq: meta?.toSeq })
      return 'queued'
    }
    if (this.isExternalCliMember(member)) {
      dispatchExternalWorker(this.oc, rootAgent, member, state.handoffId, text, reason, meta, this.dispatchCbs)
      return 'dispatched'
    }
    this.pendingSlots.add(key)
    await deliverNow(this.oc, rootAgent, member, state.handoffId, text, reason, meta, this.dispatchCbs)
    return 'dispatched'
  }

  switchWorkerModel(rootAgent: Agent, memberName: string, target: { tier?: ModelTier; model?: string; provider?: string; reasoningEffort?: string; pinSticky?: boolean }) {
    return switchWorkerModelImpl(this.oc, rootAgent, memberName, target)
  }

  switchMemberModel(rootAgent: Agent, memberName: string, target: { tier?: ModelTier; model?: string; provider?: string; reasoningEffort?: string; pinSticky?: boolean }): Promise<SwitchMemberModelReply> {
    return switchMemberModelImpl(this.oc, rootAgent, memberName, target)
  }

  async relayToWorker(rootAgent: Agent, options: RelayToWorkerOptions): Promise<RelayToWorkerReply> {
    const name = options.fromWorker.trim().toLowerCase()
    const state = this.store.getState(rootAgent.session)
    const key = this.keyOf(rootAgent.id, state?.members.find(m => m.name === name)?.treeOwner ?? name)
    if (this.relayingKeys.has(key)) {
      return { ok: false, fromWorker: name, toWorker: options.toWorker ?? '', targetAgent: options.targetAgent ?? 'dsh',
        state, error: '该成员或工作树正在接力，请等待本次接力完成。' }
    }
    this.relayingKeys.add(key)
    try {
      return await relayToWorkerImpl(this.oc, rootAgent, options, this.lifecycleCbs, (r, m, reason) => this.killWorker(r, m, reason))
    } finally {
      this.relayingKeys.delete(key)
    }
  }

  recoverFromPersistedState(rootAgent: Agent): RecoverySummary {
    return recoverFromPersistedStateImpl(this.oc, rootAgent)
  }

  getMemberFailureCount(rootSessionId: SessionId, memberName: string): number {
    return this.memberFailureCounts.get(this.keyOf(rootSessionId, memberName)) ?? 0
  }

  resetMemberFailureCount(rootSessionId: SessionId, memberName: string): void {
    this.memberFailureCounts.delete(this.keyOf(rootSessionId, memberName))
  }

  recordFailureAndEscalateIfNeeded(rootAgent: Agent, memberName: string, options?: { readonly taskId?: string; readonly forceBoost?: boolean }): Promise<FailureEscalationResult> {
    return recordFailureAndEscalateImpl(this.oc, rootAgent, memberName, options)
  }

  pauseAllForRoot(rootAgent: Agent): Promise<void> {
    return pauseAllForRootImpl(this.oc, rootAgent, this.dispatchCbs)
  }

  killWorker(rootAgent: Agent, memberName: string, reason?: string): Promise<RosterMember> {
    return killWorkerImpl(this.oc, rootAgent, memberName, reason, (r, n, s) => this.settleAndDisposeWorker(r, n, s))
  }

  settleAndDisposeWorker(rootSessionId: SessionId, memberName: string, nextState?: 'stopped' | 'killed'): Promise<void> {
    return settleAndDisposeWorkerImpl(this.oc, rootSessionId, memberName, nextState, this.dispatchCbs)
  }

  disposeAllForRoot(rootSessionId: SessionId): Promise<void> {
    return disposeAllForRootImpl(this.oc, rootSessionId, (r, n, s) => this.settleAndDisposeWorker(r, n, s), id => this.unregisterRoot(id))
  }

  async disposeAll(): Promise<void> {
    this.disposed = true
    this.wakeQueue.length = 0
    this.pendingSlots.clear()
    this.memberFailureCounts.clear()
    this.cooldowns.clear()
    this.externalGuardDispose?.()
    this.sessionUsageDispose?.()
    if (this.ownsGateway) {
      this.gateway.dispose()
      await this.cliRunner?.disposeAll()
      this.router?.dispose()
      this.loadMonitor?.dispose()
    }
    if (this.inFlightResumes.size > 0) await Promise.allSettled([...this.inFlightResumes.values()])
    const entries = [...this.liveByKey.values()]
    await Promise.allSettled(entries.map(e => this.settleAndDisposeWorker(e.rootSessionId, e.name)))
    this.trackedRoots.clear()
    this.externalResumed.clear()
    this.sessionUsageTargets.clear()
    this.selfResumingSessionIds.clear()
  }

  private configureWorkerScope(agentCtx: Context, workerAgent: Agent, info: WorkerSetupInfo): Promise<void> {
    return configureWorkerScopeImpl(this.oc, agentCtx, workerAgent, info, this.dispatchCbs)
  }

  private registerLiveHandle(rootAgent: Agent, handoffId: string, member: RosterMember, handle: AgentHandle): LiveWorkerEntry {
    const entry: LiveWorkerEntry = {
      rootSessionId: rootAgent.id, handoffId, name: member.name, role: member.role as WorkerRole, handle,
      holdsSlot: false, pendingFailoverContinue: null, failoverCount: 0, idleTimer: null, disposing: null, wasRunning: false,
    }
    this.liveByKey.set(this.keyOf(rootAgent.id, member.name), entry)
    this.liveBySessionId.set(handle.agent.id, entry)
    return entry
  }

  private async ensureLiveWorker(rootAgent: Agent, member: RosterMember, handoffId: string): Promise<LiveWorkerEntry> {
    const key = this.keyOf(rootAgent.id, member.name)
    const existing = this.liveByKey.get(key)
    if (existing !== undefined && existing.disposing === null) return existing
    const pendingResume = this.inFlightResumes.get(key)
    if (pendingResume !== undefined) return pendingResume
    if (member.sessionId === undefined) throw new Error(`dsh-swarm: member "${member.name}" has no persisted sessionId to resume`)
    const resumeSessionId = brandString<SessionId>(member.sessionId)
    const resumePromise = (async () => {
      this.selfResumingSessionIds.add(resumeSessionId)
      try {
        const handle = await this.ctx.agents.resume({
          resumeSessionId,
          ...(member.model !== undefined ? { agentOptions: toModelSelection(member.model) } : {}),
          setup: async (agentCtx, workerAgent) => {
            await this.configureWorkerScope(agentCtx, workerAgent, { rootAgent, handoffId, member, isResume: true })
          },
        })
        return this.registerLiveHandle(rootAgent, handoffId, member, handle)
      } finally {
        this.selfResumingSessionIds.delete(resumeSessionId)
      }
    })()
    this.inFlightResumes.set(key, resumePromise)
    try {
      return await resumePromise
    } finally {
      this.inFlightResumes.delete(key)
    }
  }
}
