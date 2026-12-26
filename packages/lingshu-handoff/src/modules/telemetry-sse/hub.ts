/**
 * Pure in-memory `LiveTelemetryHub` for `dsh-swarm` ephemeral activity,
 * token/cost accounting, 500ms coalesced SSE streaming, and human gates.
 *
 * Strictly ZERO JSONL persistence writes (`appendPluginRecord` is NEVER touched here).
 *
 * @module dsh-swarm/modules/telemetry-sse/hub
 */

import {
  DEFAULT_MAX_WORKER_STEPS,
  DEFAULT_SWARM_CONFIG,
  DEFAULT_TELEMETRY_THROTTLE_MS,
  DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS,
  EMPTY_TOKEN_TOTALS,
  type ApprovalDecision,
  type AwaitingHumanState,
  type LiveTelemetryFrame,
  type ModelTier,
  type PendingQuestionState,
  type ProviderLedgerEntry,
  type RouteHealthSnapshot,
  type ShadowVerifyStatus,
  type SystemLoadSnapshot,
  type TokenTotals,
  type WorkerTokenUsage,
} from '../../protocol/index.js'
import {
  mountPendingQuestionInState,
  notifyAwaitingChangeIfNeeded,
  requestApprovalInState,
  settleAllApprovalsInState,
  settlePendingQuestionInState,
  type GateContext,
} from './gates.js'
import {
  applyTokenUsageSample,
  buildLiveTelemetryFrame,
  computeAwaitingHuman,
  computeDerivedMetrics,
  computeTriageCountForState,
  createEmptySessionState,
  createInitialWorkerState,
  recordWorkerToolEnd,
} from './metrics.js'
import {
  MAX_RECENT_ACTIONS,
  MAX_SHADOW_LINE_CHARS,
  MAX_SHADOW_TAIL_LINES,
  MAX_TARGET_SUMMARY_CHARS,
  clonePendingQuestion,
  cloneProviderLedger,
  cloneRouteHealth,
  truncateText,
  type ApprovalRequestHandle,
  type ApprovalRequestInput,
  type BudgetPolicyConfig,
  type InternalSessionState,
  type InternalWorkerState,
  type LiveTelemetryHubOptions,
  type PendingApprovalRecord,
  type PendingQuestionHandle,
  type PendingQuestionInput,
  type PreStepTelemetryResult,
  type TelemetrySubscriber,
  type TokenPricingConfig,
  type TokenRecordResult,
  type TokenUsageRouteInput,
  type ToolEndTelemetryResult,
  type TriageCountExtras,
  type UsageSampleInput,
  type WatchdogAlert,
  type WatchdogInspectOptions,
} from './types.js'
import { evaluateSessionWatchdog } from './watchdog.js'

export class LiveTelemetryHub {
  private readonly sessions = new Map<string, InternalSessionState>()
  private readonly throttleMs: number
  private readonly pricing: TokenPricingConfig
  private readonly now: () => number
  private readonly gateCtx: GateContext
  private globalSystemLoad: SystemLoadSnapshot | null = null
  private globalRouteHealth: RouteHealthSnapshot[] = []

  constructor(options: LiveTelemetryHubOptions = {}) {
    this.throttleMs = Math.max(16, Math.trunc(options.throttleMs ?? DEFAULT_TELEMETRY_THROTTLE_MS))
    this.pricing = {
      inputPerMillionUsd: options.pricing?.inputPerMillionUsd ?? DEFAULT_SWARM_CONFIG.costPerMillionInputUsd,
      cachedInputPerMillionUsd: options.pricing?.cachedInputPerMillionUsd ?? DEFAULT_SWARM_CONFIG.costPerMillionCachedInputUsd,
      outputPerMillionUsd: options.pricing?.outputPerMillionUsd ?? DEFAULT_SWARM_CONFIG.costPerMillionOutputUsd,
      boostMultiplier: options.pricing?.boostMultiplier ?? DEFAULT_SWARM_CONFIG.boostCostMultiplier,
    }
    this.now = options.now ?? (() => Date.now())
    this.gateCtx = {
      now: this.now,
      events: options.events,
      onAwaitingHumanChange: options.onAwaitingHumanChange,
      scheduleEmit: (st, immediate) => { this.scheduleEmit(st, immediate) },
    }
  }

  private getOrCreate(sessionId: string, handoffId?: string): InternalSessionState {
    let st = this.sessions.get(sessionId)
    if (st === undefined) {
      st = createEmptySessionState(sessionId, handoffId)
      this.sessions.set(sessionId, st)
    } else if (handoffId !== undefined && st.handoffId !== handoffId) {
      st.handoffId = handoffId
    }
    return st
  }

  private getOrCreateWorker(st: InternalSessionState, memberName: string): InternalWorkerState {
    const key = memberName.toLowerCase()
    let w = st.workers.get(key)
    if (w === undefined) {
      w = createInitialWorkerState(key, this.now())
      st.workers.set(key, w)
    }
    return w
  }

  private getEffectiveSystemLoad(st?: InternalSessionState): SystemLoadSnapshot | null {
    const raw = st !== undefined && st.systemLoad !== undefined ? st.systemLoad : this.globalSystemLoad
    return raw ? { ...raw } : null
  }

  private getEffectiveRouteHealth(st?: InternalSessionState): RouteHealthSnapshot[] {
    const raw = st !== undefined && st.routeHealth !== undefined ? st.routeHealth : this.globalRouteHealth
    return cloneRouteHealth(raw)
  }

  private scheduleEmit(st: InternalSessionState, immediate = false): void {
    st.dirty = true
    if (st.subscribers.size === 0) return
    if (immediate) {
      this.flushSessionState(st)
      return
    }
    if (st.flushTimer !== null) return
    st.flushTimer = setTimeout(() => {
      st.flushTimer = null
      if (!st.dirty || st.subscribers.size === 0) return
      this.flushSessionState(st)
    }, this.throttleMs)
    st.flushTimer.unref?.()
  }

  private flushSessionState(st: InternalSessionState): void {
    if (st.flushTimer !== null) {
      clearTimeout(st.flushTimer)
      st.flushTimer = null
    }
    st.dirty = false
    if (st.subscribers.size === 0) return
    const frame = buildLiveTelemetryFrame(st, true, this.now(), this.globalSystemLoad, this.globalRouteHealth)
    for (const listener of [...st.subscribers]) {
      try {
        listener(frame)
      } catch {
        // Never allow one failing subscriber to break others
      }
    }
  }

  // -------------------------------------------------------------------------
  // Session Initialization, Snapshot & Subscription API
  // -------------------------------------------------------------------------

  ensureSession(sessionId: string, handoffId?: string): void {
    const existing = this.sessions.get(sessionId)
    if (existing !== undefined && handoffId !== undefined && existing.handoffId !== undefined && existing.handoffId !== handoffId) {
      const prevSubscribers = existing.subscribers
      const prevTimer = existing.flushTimer
      if (prevTimer !== null) clearTimeout(prevTimer)
      settleAllApprovalsInState(existing, 'deny')
      settlePendingQuestionInState(existing, null)
      this.sessions.delete(sessionId)
      const fresh = this.getOrCreate(sessionId, handoffId)
      for (const s of prevSubscribers) fresh.subscribers.add(s)
      this.scheduleEmit(fresh, true)
      return
    }
    this.getOrCreate(sessionId, handoffId)
  }

  setBudgetPolicy(sessionId: string, policy: BudgetPolicyConfig): void {
    const st = this.getOrCreate(sessionId)
    if (policy.maxSwarmTokens !== undefined) {
      st.budget.maxSwarmTokens = Math.max(0, Math.trunc(policy.maxSwarmTokens))
    }
    if (policy.maxEstimatedCostUsd !== undefined) {
      st.budget.maxEstimatedCostUsd = Math.max(0, policy.maxEstimatedCostUsd)
    }
    if (policy.warnRatio !== undefined && Number.isFinite(policy.warnRatio) && policy.warnRatio > 0 && policy.warnRatio < 1) {
      st.budget.warnRatio = policy.warnRatio
    }
    this.scheduleEmit(st)
  }

  getSnapshot(sessionId: string): LiveTelemetryFrame {
    const existing = this.sessions.get(sessionId)
    if (existing === undefined) {
      return {
        v: 1,
        sessionId,
        seq: 0,
        ts: this.now(),
        workers: {},
        tokenTotals: { ...EMPTY_TOKEN_TOTALS },
        cacheHitRate: 0,
        boostShare: 0,
        budgetPct: 0,
        shadowVerify: null,
        awaitingHuman: null,
        systemLoad: this.getEffectiveSystemLoad(undefined),
        routeHealth: this.getEffectiveRouteHealth(undefined),
        pendingQuestion: null,
        triageCount: computeTriageCountForState(undefined, this.globalRouteHealth),
      }
    }
    return buildLiveTelemetryFrame(existing, false, this.now(), this.globalSystemLoad, this.globalRouteHealth)
  }

  subscribe(sessionId: string, listener: TelemetrySubscriber): () => void {
    const st = this.getOrCreate(sessionId)
    st.subscribers.add(listener)
    try {
      listener(buildLiveTelemetryFrame(st, false, this.now(), this.globalSystemLoad, this.globalRouteHealth))
    } catch {
      // Ignore subscriber error on initial frame
    }
    let active = true
    return () => {
      if (!active) return
      active = false
      st.subscribers.delete(listener)
      if (st.subscribers.size === 0 && st.flushTimer !== null) {
        clearTimeout(st.flushTimer)
        st.flushTimer = null
      }
    }
  }

  flushNow(sessionId: string): void {
    const st = this.sessions.get(sessionId)
    if (st === undefined) return
    this.flushSessionState(st)
  }

  subscriberCount(sessionId: string): number {
    return this.sessions.get(sessionId)?.subscribers.size ?? 0
  }

  // -------------------------------------------------------------------------
  // Ephemeral Worker Activity & Token Telemetry API
  // -------------------------------------------------------------------------

  recordTurnStart(sessionId: string, memberName: string): void {
    const st = this.getOrCreate(sessionId)
    const w = this.getOrCreateWorker(st, memberName)
    const now = this.now()
    w.phase = 'thinking'
    w.currentTool = null
    w.targetSummary = null
    w.step = 0
    w.turnStartedAt = now
    w.lastActivityAt = now
    w.softHeartbeatFiredTurnAt = null
    w.hardLimitFiredTurnAt = null
    this.scheduleEmit(st)
  }

  recordPreStep(
    sessionId: string,
    memberName: string,
    options?: {
      readonly step?: number
      readonly softHeartbeatSteps?: number
      readonly maxWorkerSteps?: number
    },
  ): PreStepTelemetryResult {
    const st = this.getOrCreate(sessionId)
    const w = this.getOrCreateWorker(st, memberName)
    const now = this.now()
    if (w.turnStartedAt === null) {
      w.turnStartedAt = now
      w.step = 0
      w.softHeartbeatFiredTurnAt = null
      w.hardLimitFiredTurnAt = null
    }
    w.step = options?.step !== undefined && Number.isInteger(options.step) && options.step >= 0
      ? options.step
      : w.step + 1
    w.phase = 'thinking'
    w.lastActivityAt = now

    const softThreshold = Math.max(1, options?.softHeartbeatSteps ?? DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS)
    const hardThreshold = Math.max(softThreshold, options?.maxWorkerSteps ?? DEFAULT_MAX_WORKER_STEPS)

    let softHeartbeatDue = false
    if (w.step >= softThreshold && w.step < hardThreshold && w.softHeartbeatFiredTurnAt !== w.turnStartedAt) {
      w.softHeartbeatFiredTurnAt = w.turnStartedAt
      softHeartbeatDue = true
    }

    const hardLimitReached = w.step >= hardThreshold
    if (hardLimitReached) {
      w.hardLimitFiredTurnAt = w.turnStartedAt
    }

    this.scheduleEmit(st)
    return { step: w.step, softHeartbeatDue, hardLimitReached }
  }

  recordStreamActivity(sessionId: string, memberName: string, phase: 'thinking' | 'streaming' = 'streaming'): void {
    const st = this.getOrCreate(sessionId)
    const w = this.getOrCreateWorker(st, memberName)
    w.phase = phase
    w.lastActivityAt = this.now()
    this.scheduleEmit(st)
  }

  recordToolStart(sessionId: string, memberName: string, toolName: string, targetSummary = ''): void {
    const st = this.getOrCreate(sessionId)
    const w = this.getOrCreateWorker(st, memberName)
    const now = this.now()
    const cleanTarget = truncateText(targetSummary, MAX_TARGET_SUMMARY_CHARS)
    if (w.turnStartedAt === null) w.turnStartedAt = now
    w.phase = 'tool'
    w.currentTool = toolName
    w.targetSummary = cleanTarget || null
    w.lastActivityAt = now
    w.recentActions.push({
      tool: toolName,
      targetSummary: cleanTarget,
      startedAt: now,
    })
    if (w.recentActions.length > MAX_RECENT_ACTIONS) {
      w.recentActions.splice(0, w.recentActions.length - MAX_RECENT_ACTIONS)
    }
    this.scheduleEmit(st)
  }

  recordToolEnd(
    sessionId: string,
    memberName: string,
    toolName: string,
    ok: boolean,
    options?: {
      readonly isTestCommand?: boolean
      readonly commandSignature?: string
      readonly oscillationThreshold?: number
    },
  ): ToolEndTelemetryResult {
    const st = this.getOrCreate(sessionId)
    const w = this.getOrCreateWorker(st, memberName)
    const res = recordWorkerToolEnd(w, toolName, ok, this.now(), options)
    this.scheduleEmit(st)
    return res
  }

  recordTurnIdle(sessionId: string, memberName: string): void {
    const st = this.getOrCreate(sessionId)
    const w = this.getOrCreateWorker(st, memberName)
    w.phase = 'idle'
    w.currentTool = null
    w.targetSummary = null
    w.turnStartedAt = null
    w.lastActivityAt = this.now()
    this.scheduleEmit(st)
  }

  clearWorkerActivity(sessionId: string, memberName: string): void {
    const st = this.sessions.get(sessionId)
    if (st === undefined) return
    const w = st.workers.get(memberName.toLowerCase())
    if (w === undefined) return
    w.phase = 'idle'
    w.currentTool = null
    w.targetSummary = null
    w.turnStartedAt = null
    w.oscillationCount = 0
    w.lastFailureSig = null
    this.scheduleEmit(st)
  }

  recordTokenUsage(
    sessionId: string,
    memberName: string,
    usage: UsageSampleInput,
    tier: ModelTier | 'worker' | 'fast' = 'default',
    route?: TokenUsageRouteInput,
  ): TokenRecordResult {
    const st = this.getOrCreate(sessionId)
    const w = this.getOrCreateWorker(st, memberName)
    const result = applyTokenUsageSample(st, w, usage, tier, this.pricing, this.now(), route)
    this.scheduleEmit(st)
    return result
  }

  getTokenSummary(sessionId: string): {
    readonly tokenTotals: TokenTotals
    readonly cacheHitRate: number
    readonly boostShare: number
    readonly budgetPct: number
  } {
    const st = this.sessions.get(sessionId)
    if (st === undefined) {
      return {
        tokenTotals: { ...EMPTY_TOKEN_TOTALS },
        cacheHitRate: 0,
        boostShare: 0,
        budgetPct: 0,
      }
    }
    return computeDerivedMetrics(st)
  }

  getWorkerTokens(sessionId: string, memberName: string): WorkerTokenUsage | undefined {
    const w = this.sessions.get(sessionId)?.workers.get(memberName.toLowerCase())
    if (w === undefined) return undefined
    return { ...w.tokens }
  }

  getProviderLedger(sessionId: string): readonly ProviderLedgerEntry[] {
    const st = this.sessions.get(sessionId)
    if (st === undefined) return []
    return cloneProviderLedger(st.providerLedger)
  }

  // -------------------------------------------------------------------------
  // System Load, Route Health, Triage & Shadow Status
  // -------------------------------------------------------------------------

  updateSystemLoad(snapshot: SystemLoadSnapshot | null): void
  updateSystemLoad(sessionId: string, snapshot: SystemLoadSnapshot | null): void
  updateSystemLoad(
    sessionIdOrSnapshot: string | SystemLoadSnapshot | null,
    maybeSnapshot?: SystemLoadSnapshot | null,
  ): void {
    if (typeof sessionIdOrSnapshot === 'string') {
      const st = this.getOrCreate(sessionIdOrSnapshot)
      const snap = maybeSnapshot ?? null
      st.systemLoad = snap ? { ...snap } : null
      this.scheduleEmit(st)
      return
    }
    this.globalSystemLoad = sessionIdOrSnapshot ? { ...sessionIdOrSnapshot } : null
    for (const st of this.sessions.values()) {
      if (st.systemLoad === undefined) {
        this.scheduleEmit(st)
      }
    }
  }

  getSystemLoad(sessionId?: string): SystemLoadSnapshot | null {
    const st = sessionId !== undefined ? this.sessions.get(sessionId) : undefined
    return this.getEffectiveSystemLoad(st)
  }

  updateRouteHealth(routes: readonly RouteHealthSnapshot[]): void
  updateRouteHealth(sessionId: string, routes: readonly RouteHealthSnapshot[]): void
  updateRouteHealth(
    sessionIdOrRoutes: string | readonly RouteHealthSnapshot[],
    maybeRoutes?: readonly RouteHealthSnapshot[],
  ): void {
    if (typeof sessionIdOrRoutes === 'string') {
      const st = this.getOrCreate(sessionIdOrRoutes)
      st.routeHealth = cloneRouteHealth(maybeRoutes ?? [])
      this.scheduleEmit(st)
      return
    }
    this.globalRouteHealth = cloneRouteHealth(sessionIdOrRoutes)
    for (const st of this.sessions.values()) {
      if (st.routeHealth === undefined) {
        this.scheduleEmit(st)
      }
    }
  }

  getRouteHealth(sessionId?: string): readonly RouteHealthSnapshot[] {
    const st = sessionId !== undefined ? this.sessions.get(sessionId) : undefined
    return this.getEffectiveRouteHealth(st)
  }

  updateTriageExtras(sessionId: string, extras: TriageCountExtras): void {
    const st = this.getOrCreate(sessionId)
    if (extras.blockedTasks !== undefined) {
      st.triageExtras.blockedTasks = Math.max(0, Math.trunc(extras.blockedTasks))
    }
    if (extras.unlandedWorkers !== undefined) {
      st.triageExtras.unlandedWorkers = Math.max(0, Math.trunc(extras.unlandedWorkers))
    }
    this.scheduleEmit(st)
  }

  computeTriageCount(sessionId: string, extras?: TriageCountExtras): number {
    return computeTriageCountForState(this.sessions.get(sessionId), this.globalRouteHealth, extras)
  }

  updateShadowVerify(sessionId: string, status: ShadowVerifyStatus | null): void {
    const st = this.getOrCreate(sessionId)
    if (status === null) {
      st.shadowVerify = null
      this.scheduleEmit(st, true)
      return
    }
    const boundedTail = status.tailLines
      ? status.tailLines.slice(-MAX_SHADOW_TAIL_LINES).map(l => truncateText(l, MAX_SHADOW_LINE_CHARS))
      : undefined
    st.shadowVerify = {
      ...status,
      ...(boundedTail !== undefined ? { tailLines: boundedTail } : {}),
    }
    const immediate = status.phase === 'passed' || status.phase === 'failed' || status.phase === 'idle'
    this.scheduleEmit(st, immediate)
  }

  // -------------------------------------------------------------------------
  // Human Attention Gates & Watchdog Evaluation
  // -------------------------------------------------------------------------

  setAwaitingQuestion(sessionId: string, summary: string | null, id?: string): void {
    const st = this.getOrCreate(sessionId)
    if (summary === null || summary.trim().length === 0) {
      settlePendingQuestionInState(st, null)
      st.questionAwaiting = null
    } else {
      st.questionAwaiting = {
        kind: 'question',
        ...(id ? { id } : {}),
        summary: truncateText(summary, 240),
      }
    }
    notifyAwaitingChangeIfNeeded(st, this.gateCtx)
    this.scheduleEmit(st, true)
  }

  setPendingQuestion(sessionId: string, input: null): null
  setPendingQuestion(sessionId: string, input: PendingQuestionInput): PendingQuestionHandle
  setPendingQuestion(
    sessionId: string,
    input: PendingQuestionInput | null,
  ): PendingQuestionHandle | null {
    return mountPendingQuestionInState(this.getOrCreate(sessionId), input, this.gateCtx)
  }

  answerPendingQuestion(
    sessionId: string,
    questionId: string,
    answer: string,
    selectedOptionIds?: readonly string[],
  ): boolean {
    const st = this.sessions.get(sessionId)
    const entry = st?.pendingQuestion
    if (st === undefined || entry === null || entry === undefined || entry.settled) {
      return false
    }
    if (entry.state.id !== questionId && entry.state.callId !== questionId) {
      return false
    }
    entry.settle({
      questionId: entry.state.id,
      answer,
      ...(selectedOptionIds && selectedOptionIds.length > 0
        ? { selectedOptionIds: [...selectedOptionIds] }
        : {}),
      answeredAt: this.now(),
    })
    return true
  }

  getPendingQuestion(sessionId: string): PendingQuestionState | null {
    const entry = this.sessions.get(sessionId)?.pendingQuestion
    if (entry === null || entry === undefined || entry.settled) return null
    return clonePendingQuestion(entry.state)
  }

  requestApproval(sessionId: string, input: ApprovalRequestInput): ApprovalRequestHandle {
    return requestApprovalInState(this.getOrCreate(sessionId), input, this.gateCtx)
  }

  resolveApproval(sessionId: string, approvalId: string, decision: ApprovalDecision): boolean {
    const st = this.sessions.get(sessionId)
    if (st === undefined) return false
    const entry = st.pendingApprovals.find(a => a.record.id === approvalId && !a.settled)
    if (entry === undefined) return false
    entry.resolve(decision)
    return true
  }

  getPendingApprovals(sessionId: string): readonly PendingApprovalRecord[] {
    const st = this.sessions.get(sessionId)
    if (st === undefined) return []
    return st.pendingApprovals.filter(a => !a.settled).map(a => a.record)
  }

  getAwaitingHuman(sessionId: string): AwaitingHumanState | null {
    const st = this.sessions.get(sessionId)
    if (st === undefined) return null
    return computeAwaitingHuman(st)
  }

  inspectWatchdog(sessionId: string, options: WatchdogInspectOptions): WatchdogAlert[] {
    const st = this.sessions.get(sessionId)
    if (st === undefined) return []
    return evaluateSessionWatchdog(st, options, options.now ?? this.now())
  }

  clearSessionGates(sessionId: string): void {
    const st = this.sessions.get(sessionId)
    if (st === undefined) return
    settleAllApprovalsInState(st, 'deny')
    settlePendingQuestionInState(st, null)
    st.questionAwaiting = null
    notifyAwaitingChangeIfNeeded(st, this.gateCtx)
    this.scheduleEmit(st, true)
  }

  disposeSession(sessionId: string): void {
    const st = this.sessions.get(sessionId)
    if (st === undefined) return
    if (st.flushTimer !== null) {
      clearTimeout(st.flushTimer)
      st.flushTimer = null
    }
    settleAllApprovalsInState(st, 'deny')
    settlePendingQuestionInState(st, null)
    st.questionAwaiting = null
    notifyAwaitingChangeIfNeeded(st, this.gateCtx)
    st.subscribers.clear()
    st.workers.clear()
    st.providerLedger.clear()
    this.sessions.delete(sessionId)
  }

  disposeAll(): void {
    for (const sessionId of [...this.sessions.keys()]) {
      this.disposeSession(sessionId)
    }
    this.globalSystemLoad = null
    this.globalRouteHealth = []
  }
}
