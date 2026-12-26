/**
 * Strongly-typed internal pub/sub event bus and phase-ordered waterfall extension hub.
 *
 * Replaces ad-hoc `attachTelemetry` / `attachRouter` / `attachCliRunner` / `attachLoadMonitor`
 * setter wiring with clean, scoped, error-isolated cross-module communication.
 *
 * @module dsh-swarm/kernel/event-bus
 */

import type {
  AutoDispatchDecision,
  AutoDispatchMode,
  AutoEscalationSignal,
  AwaitingHumanState,
  BoardRecord,
  HandoffMode,
  HandoffStatus,
  LandResult,
  LiveWorkerPhase,
  MemberRole,
  ModelRoute,
  ModelTier,
  PendingQuestionState,
  PlanTask,
  RollbackLandResult,
  RosterMember,
  RosterMemberPatch,
  RouteHealthSnapshot,
  RoutingTier,
  ShadowVerifyStatus,
  SystemLoadSnapshot,
  WorkerRole,
  WorkspaceMode,
} from '../protocol/index.js'
import {
  HOOK_PHASE_ORDER,
  type Disposer,
  type HookPhase,
  type ScopeId,
} from './types.js'

// ---------------------------------------------------------------------------
// Typed Event & Waterfall Maps (Extensible via `declare module` Augmentation)
// ---------------------------------------------------------------------------

/** Strongly-typed internal swarm domain events. */
export interface SwarmEventMap {
  'handoff:started': { readonly sessionId: string; readonly handoffId: string; readonly mode: HandoffMode; readonly objective: string; readonly ts: number }
  'handoff:status': { readonly sessionId: string; readonly handoffId: string; readonly status: HandoffStatus; readonly reason?: string; readonly ts: number }
  'board:posted': { readonly sessionId: string; readonly handoffId: string; readonly post: BoardRecord; readonly woke: readonly string[]; readonly ts: number }
  'member:added': { readonly sessionId: string; readonly handoffId: string; readonly member: RosterMember; readonly ts: number }
  'member:updated': { readonly sessionId: string; readonly handoffId: string; readonly name: string; readonly patch: RosterMemberPatch; readonly ts: number }
  'member:killed': { readonly sessionId: string; readonly handoffId: string; readonly name: string; readonly reason?: string; readonly ts: number }
  'plan:updated': { readonly sessionId: string; readonly handoffId: string; readonly plan: readonly PlanTask[]; readonly ts: number }
  'worker:activity': { readonly sessionId: string; readonly member: string; readonly phase: LiveWorkerPhase; readonly currentTool?: string | null; readonly targetSummary?: string | null; readonly step?: number; readonly ts: number }
  'worker:usage': { readonly sessionId: string; readonly member: string; readonly routeKey?: string; readonly provider?: string; readonly model?: string; readonly inputTokens: number; readonly cachedInputTokens: number; readonly outputTokens: number; readonly reasoningTokens: number; readonly tier: ModelTier; readonly agentRuntime?: string; readonly ts: number }
  'shadow:status': { readonly sessionId: string; readonly status: ShadowVerifyStatus | null; readonly ts: number }
  'land:completed': { readonly sessionId: string; readonly handoffId: string; readonly result: LandResult; readonly ts: number }
  'land:rolledback': { readonly sessionId: string; readonly handoffId: string; readonly result: RollbackLandResult; readonly ts: number }
  'human:awaiting': { readonly sessionId: string; readonly awaiting: AwaitingHumanState | null; readonly ts: number }
  'question:updated': { readonly sessionId: string; readonly question: PendingQuestionState | null; readonly ts: number }
  'router:health': { readonly routeKey: string; readonly snapshot: RouteHealthSnapshot; readonly ts: number }
  'router:preset': { readonly presetId: string; readonly sessionId?: string; readonly ts: number }
  'sysload:sampled': { readonly snapshot: SystemLoadSnapshot; readonly ts: number }
  'autoDispatch:evaluated': { readonly sessionId?: string; readonly mode: AutoDispatchMode; readonly decision: AutoDispatchDecision; readonly source: 'chat' | 'handoff' | 'rpc'; readonly ts: number }
  'autoDispatch:escalation': { readonly sessionId: string; readonly signal: AutoEscalationSignal; readonly ts: number }
  'scope:disposed': { readonly scope: ScopeId; readonly ts: number }
}

/** Strongly-typed composable internal waterfall extension points. */
export interface SwarmWaterfallMap {
  'route:select': {
    readonly input: { readonly sessionId: string; readonly member?: string; readonly tier: RoutingTier; readonly requestedModel?: string; readonly requestedProvider?: string }
    readonly output: ModelRoute | undefined
  }
  'worker:before-spawn': {
    readonly input: { readonly sessionId: string; readonly memberName: string; readonly role: WorkerRole; readonly agentRuntime: string; readonly workspaceMode: WorkspaceMode }
    readonly output: { readonly allow: boolean; readonly reason?: string }
  }
  'land:before-apply': {
    readonly input: { readonly sessionId: string; readonly workerName: string; readonly files: readonly string[]; readonly skipVerify: boolean }
    readonly output: { readonly allow: boolean; readonly reason?: string }
  }
  'prompt:enrich': {
    readonly input: { readonly sessionId: string; readonly role: MemberRole; readonly memberName: string; readonly basePrompt: string }
    readonly output: string
  }
}

export type SwarmEventName = keyof SwarmEventMap
export type SwarmWaterfallName = keyof SwarmWaterfallMap

export type SwarmEventListener<K extends SwarmEventName> = (
  payload: SwarmEventMap[K],
) => void | Promise<void>

export type SwarmWaterfallHandler<K extends SwarmWaterfallName> = (
  input: SwarmWaterfallMap[K]['input'],
  next: (overrideInput?: SwarmWaterfallMap[K]['input']) => Promise<SwarmWaterfallMap[K]['output']>,
) => Promise<SwarmWaterfallMap[K]['output']> | SwarmWaterfallMap[K]['output']

export interface EventSubscribeOptions {
  readonly phase?: HookPhase
  readonly priority?: number
  readonly scope?: ScopeId
  readonly label?: string
}

export type EventBusErrorHandler = (eventName: string, label: string, err: unknown) => void

export interface EventBusInspection {
  readonly eventListeners: Readonly<Record<string, number>>
  readonly waterfallHooks: Readonly<Record<string, number>>
  readonly totalListeners: number
  readonly totalWaterfalls: number
  readonly activeScopes: readonly ScopeId[]
}

// ---------------------------------------------------------------------------
// Internal Entry Records
// ---------------------------------------------------------------------------

interface ListenerRecord {
  readonly seq: number
  readonly phase: HookPhase
  readonly priority: number
  readonly scope?: ScopeId
  readonly label: string
  readonly once: boolean
  readonly invoke: (payload: unknown) => void | Promise<void>
  removed: boolean
}

interface WaterfallRecord {
  readonly seq: number
  readonly phase: HookPhase
  readonly priority: number
  readonly scope?: ScopeId
  readonly label: string
  readonly invoke: (
    input: unknown,
    next: (overrideInput?: unknown) => Promise<unknown>,
  ) => Promise<unknown> | unknown
  removed: boolean
}

function compareOrdered(
  a: { readonly phase: HookPhase; readonly priority: number; readonly seq: number },
  b: { readonly phase: HookPhase; readonly priority: number; readonly seq: number },
): number {
  const phaseDiff = HOOK_PHASE_ORDER[a.phase] - HOOK_PHASE_ORDER[b.phase]
  if (phaseDiff !== 0) return phaseDiff
  const prioDiff = a.priority - b.priority
  if (prioDiff !== 0) return prioDiff
  return a.seq - b.seq
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return typeof value === 'object' && value !== null && 'then' in value && typeof value.then === 'function'
}

// ---------------------------------------------------------------------------
// SwarmEventBus Implementation
// ---------------------------------------------------------------------------

export class SwarmEventBus {
  private readonly listeners = new Map<string, ListenerRecord[]>()
  private readonly waterfalls = new Map<string, WaterfallRecord[]>()
  private readonly scopeDisposers = new Map<ScopeId, Set<Disposer>>()
  private readonly onError: EventBusErrorHandler
  private nextSeq = 1
  private disposed = false

  constructor(onError?: EventBusErrorHandler) {
    this.onError = onError ?? (() => {})
  }

  /** Subscribe to a strongly-typed swarm domain event with deterministic phase ordering. */
  on<K extends SwarmEventName>(
    event: K,
    listener: SwarmEventListener<K>,
    opts?: EventSubscribeOptions,
  ): Disposer {
    return this.addListener(event, listener, false, opts)
  }

  /** Subscribe once to a strongly-typed swarm domain event; auto-disposes before invocation. */
  once<K extends SwarmEventName>(
    event: K,
    listener: SwarmEventListener<K>,
    opts?: EventSubscribeOptions,
  ): Disposer {
    return this.addListener(event, listener, true, opts)
  }

  /** Synchronously emit a domain event in deterministic phase order (isolating listener errors). */
  emit<K extends SwarmEventName>(event: K, payload: SwarmEventMap[K]): void {
    const key = String(event)
    const list = this.listeners.get(key)
    if (list === undefined || list.length === 0) return

    const snapshot = list.slice()
    for (const entry of snapshot) {
      if (entry.removed) continue
      if (entry.once) {
        this.removeListener(key, entry)
      }
      try {
        const result = entry.invoke(payload)
        if (isPromiseLike(result)) {
          result.then(undefined, (err: unknown) => {
            this.onError(key, entry.label, err)
          })
        }
      } catch (err) {
        this.onError(key, entry.label, err)
      }
    }
  }

  /** Serially emit and await all listeners in deterministic phase order (isolating listener errors). */
  async emitAsync<K extends SwarmEventName>(event: K, payload: SwarmEventMap[K]): Promise<void> {
    const key = String(event)
    const list = this.listeners.get(key)
    if (list === undefined || list.length === 0) return

    const snapshot = list.slice()
    for (const entry of snapshot) {
      if (entry.removed) continue
      if (entry.once) {
        this.removeListener(key, entry)
      }
      try {
        await entry.invoke(payload)
      } catch (err) {
        this.onError(key, entry.label, err)
      }
    }
  }

  /** Register a phase-ordered middleware handler on an internal swarm waterfall hook. */
  hook<K extends SwarmWaterfallName>(
    name: K,
    handler: SwarmWaterfallHandler<K>,
    opts?: EventSubscribeOptions,
  ): Disposer {
    if (this.disposed) return () => false
    const key = String(name)
    const record: WaterfallRecord = {
      seq: this.nextSeq++,
      phase: opts?.phase ?? 'bridge',
      priority: opts?.priority ?? 0,
      scope: opts?.scope,
      label: opts?.label ?? key,
      invoke: (input, next) =>
        handler(
          input as SwarmWaterfallMap[K]['input'],
          next as (overrideInput?: SwarmWaterfallMap[K]['input']) => Promise<SwarmWaterfallMap[K]['output']>,
        ),
      removed: false,
    }
    let list = this.waterfalls.get(key)
    if (list === undefined) {
      list = []
      this.waterfalls.set(key, list)
    }
    list.push(record)
    list.sort(compareOrdered)

    const dispose: Disposer = () => {
      if (record.removed) return false
      record.removed = true
      const current = this.waterfalls.get(key)
      if (current !== undefined) {
        const idx = current.indexOf(record)
        if (idx >= 0) current.splice(idx, 1)
        if (current.length === 0) this.waterfalls.delete(key)
      }
      if (record.scope !== undefined) {
        this.untrackScopeDisposer(record.scope, dispose)
      }
      return true
    }

    if (record.scope !== undefined) {
      this.trackScopeDisposer(record.scope, dispose)
    }
    return dispose
  }

  /** Execute a phase-ordered internal waterfall chain ending at `fallback`. */
  async waterfall<K extends SwarmWaterfallName>(
    name: K,
    input: SwarmWaterfallMap[K]['input'],
    fallback: (
      finalInput: SwarmWaterfallMap[K]['input'],
    ) => Promise<SwarmWaterfallMap[K]['output']> | SwarmWaterfallMap[K]['output'],
  ): Promise<SwarmWaterfallMap[K]['output']> {
    const key = String(name)
    const list = this.waterfalls.get(key)
    if (list === undefined || list.length === 0) {
      return await fallback(input)
    }

    const snapshot = list.slice()
    const runAt = async (index: number, currentInput: unknown): Promise<unknown> => {
      let i = index
      while (i < snapshot.length && snapshot[i].removed) {
        i += 1
      }
      if (i >= snapshot.length) {
        return await fallback(currentInput as SwarmWaterfallMap[K]['input'])
      }
      const entry = snapshot[i]
      return await entry.invoke(currentInput, (overrideInput?: unknown) =>
        runAt(i + 1, overrideInput !== undefined ? overrideInput : currentInput),
      )
    }

    return (await runAt(0, input)) as SwarmWaterfallMap[K]['output']
  }

  /** Dispose every event listener and waterfall hook associated with `scope`. */
  disposeScope(scope: ScopeId): number {
    const set = this.scopeDisposers.get(scope)
    if (set === undefined) return 0
    const disposers = Array.from(set)
    this.scopeDisposers.delete(scope)
    let removed = 0
    for (const dispose of disposers) {
      if (dispose()) removed += 1
    }
    return removed
  }

  /** Dispose all listeners, waterfall hooks, and scope bindings. */
  dispose(): void {
    this.disposed = true
    for (const list of this.listeners.values()) {
      for (const entry of list) entry.removed = true
    }
    for (const list of this.waterfalls.values()) {
      for (const entry of list) entry.removed = true
    }
    this.listeners.clear()
    this.waterfalls.clear()
    this.scopeDisposers.clear()
  }

  /** Diagnostic snapshot of active listeners, waterfall hooks, and scopes. */
  inspect(): EventBusInspection {
    const eventListeners: Record<string, number> = {}
    let totalListeners = 0
    for (const [k, list] of this.listeners.entries()) {
      eventListeners[k] = list.length
      totalListeners += list.length
    }
    const waterfallHooks: Record<string, number> = {}
    let totalWaterfalls = 0
    for (const [k, list] of this.waterfalls.entries()) {
      waterfallHooks[k] = list.length
      totalWaterfalls += list.length
    }
    return {
      eventListeners,
      waterfallHooks,
      totalListeners,
      totalWaterfalls,
      activeScopes: Array.from(this.scopeDisposers.keys()),
    }
  }

  private addListener<K extends SwarmEventName>(
    event: K,
    listener: SwarmEventListener<K>,
    once: boolean,
    opts?: EventSubscribeOptions,
  ): Disposer {
    if (this.disposed) return () => false
    const key = String(event)
    const record: ListenerRecord = {
      seq: this.nextSeq++,
      phase: opts?.phase ?? 'bridge',
      priority: opts?.priority ?? 0,
      scope: opts?.scope,
      label: opts?.label ?? key,
      once,
      invoke: (payload: unknown) => listener(payload as SwarmEventMap[K]),
      removed: false,
    }
    let list = this.listeners.get(key)
    if (list === undefined) {
      list = []
      this.listeners.set(key, list)
    }
    list.push(record)
    list.sort(compareOrdered)

    const dispose: Disposer = () => {
      if (record.removed) return false
      this.removeListener(key, record)
      if (record.scope !== undefined) {
        this.untrackScopeDisposer(record.scope, dispose)
      }
      return true
    }

    if (record.scope !== undefined) {
      this.trackScopeDisposer(record.scope, dispose)
    }
    return dispose
  }

  private removeListener(key: string, record: ListenerRecord): void {
    record.removed = true
    const list = this.listeners.get(key)
    if (list === undefined) return
    const idx = list.indexOf(record)
    if (idx >= 0) list.splice(idx, 1)
    if (list.length === 0) this.listeners.delete(key)
  }

  private trackScopeDisposer(scope: ScopeId, dispose: Disposer): void {
    let set = this.scopeDisposers.get(scope)
    if (set === undefined) {
      set = new Set()
      this.scopeDisposers.set(scope, set)
    }
    set.add(dispose)
  }

  private untrackScopeDisposer(scope: ScopeId, dispose: Disposer): void {
    const set = this.scopeDisposers.get(scope)
    if (set === undefined) return
    set.delete(dispose)
    if (set.size === 0) this.scopeDisposers.delete(scope)
  }
}
