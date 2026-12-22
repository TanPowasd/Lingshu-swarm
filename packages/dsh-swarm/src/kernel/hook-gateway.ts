/**
 * Single DSH Cordis Hook Gateway (`DshHookGateway`).
 *
 * Centralizes all 15 DSH Cordis `ctx.on(...)` subscriptions into one deterministic,
 * phase-ordered, scope-tracked gateway:
 * - `'guard'` phase binds a single `{ prepend: true }` Cordis bridge slot per `(targetCtx, event)`
 *   so safety guards (anti-hijack, 429 failover, approval/question bridges) always preempt host handlers
 *   in deterministic `(priority, seq)` FIFO order instead of Cordis raw LIFO prepend order.
 * - `'policy' -> 'bridge' -> 'telemetry'` phases share a single `{ prepend: false }` Cordis bridge slot
 *   per `(targetCtx, event)` ordered strictly by `(HOOK_PHASE_ORDER[phase], priority, seq)`.
 * - Preserves synchronous waterfall returns (`llm/stream` -> `AsyncIterable<StreamChunk>`),
 *   serial awaited propagation (`agent/created`, `agent/turn-stopping`), and error-isolated emit fan-out.
 * - Auto-unregisters underlying Cordis listeners immediately when a bucket becomes empty or a `ScopeId` is disposed.
 *
 * @module dsh-swarm/kernel/hook-gateway
 */

import type { Context, Events } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-user-questions'
import {
  HOOK_PHASE_ORDER,
  type Disposer,
  type HookPhase,
  type ScopeId,
} from './types.js'

// ---------------------------------------------------------------------------
// Managed DSH Cordis Event Catalog (All 15 Host Events)
// ---------------------------------------------------------------------------

/** All 15 DSH Cordis events managed exclusively through `DshHookGateway`. */
export const DSH_MANAGED_EVENTS = [
  // 6 Waterfall events (last arg is `next`; `llm/stream` is strictly synchronous!)
  'agent/pre-step',
  'agent/request-error',
  'tools/execute',
  'user-questions/request',
  'approval/request',
  'llm/stream',
  // 2 Serial events (awaited sequentially; errors propagate to Cordis)
  'agent/created',
  'agent/turn-stopping',
  // 7 Broadcast / emit events (error-isolated fan-out)
  'agent/disposed',
  'agent/status',
  'agent/error',
  'agent/inbox/claimed',
  'agent/assistant-stream',
  'tools/result',
  'session/event',
] as const

export type DshManagedEvent = (typeof DSH_MANAGED_EVENTS)[number]

type DshWaterfallEvent =
  | 'agent/pre-step'
  | 'agent/request-error'
  | 'tools/execute'
  | 'user-questions/request'
  | 'approval/request'
  | 'llm/stream'

type DshSerialEvent = 'agent/created' | 'agent/turn-stopping'

type SerialListener<F> = F extends (this: infer T, arg: infer A) => unknown
  ? (this: T, arg: A) => void | undefined | Promise<void | undefined>
  : never

type EmitListener<F> = F extends (this: infer T, ...args: infer A) => unknown
  ? (this: T, ...args: A) => void | undefined
  : never

/** Exact strongly-typed listener signature accepted by `DshHookGateway.on(...)`. */
export type DshHookHandler<K extends DshManagedEvent> = K extends DshWaterfallEvent
  ? Events[K]
  : K extends DshSerialEvent
    ? SerialListener<Events[K]>
    : EmitListener<Events[K]>

export interface DshHookRegisterOptions {
  /** Deterministic execution phase (`guard` uses Cordis `{ prepend: true }`; default `'bridge'`). */
  readonly phase?: HookPhase
  /** Sub-ordering within the same phase; lower numbers run first (default `0`, FIFO tie-break). */
  readonly priority?: number
  /** Optional `ScopeId` for bulk teardown via `disposeScope(scope)`. */
  readonly scope?: ScopeId
  /** Target Cordis context (defaults to plugin root `ctx`; pass `agent.ctx` for per-agent hooks). */
  readonly target?: Context
  /** Human-readable diagnostic label (typically module or feature name). */
  readonly label?: string
}

export type HookGatewayErrorHandler = (
  event: DshManagedEvent,
  label: string,
  err: unknown,
) => void

export interface HookGatewayInspection {
  readonly totalHandlers: number
  readonly cordisBindings: number
  readonly perEvent: Readonly<Record<string, number>>
  readonly activeScopes: readonly ScopeId[]
}

// ---------------------------------------------------------------------------
// Typed Per-Event Buckets & Pure Dispatch Helpers (Strictly Typed)
// ---------------------------------------------------------------------------

interface HookEntry<THandler> {
  readonly seq: number
  readonly phase: HookPhase
  readonly priority: number
  readonly label: string
  readonly handler: THandler
  removed: boolean
}

interface HookBucket<THandler> {
  readonly entries: HookEntry<THandler>[]
  disposeCordis: (() => boolean) | null
}

interface DualBucket<K extends DshManagedEvent> {
  readonly guard: HookBucket<DshHookHandler<K>>
  readonly normal: HookBucket<DshHookHandler<K>>
}

type EventStoreMap = {
  readonly [K in DshManagedEvent]: WeakMap<Context, DualBucket<K>>
}

type EventBinderMap = {
  readonly [K in DshManagedEvent]: (
    ctx: Context,
    bucket: HookBucket<DshHookHandler<K>>,
    prepend: boolean,
    onError: HookGatewayErrorHandler,
  ) => () => boolean
}

function compareEntries<H>(a: HookEntry<H>, b: HookEntry<H>): number {
  const phaseDiff = HOOK_PHASE_ORDER[a.phase] - HOOK_PHASE_ORDER[b.phase]
  if (phaseDiff !== 0) return phaseDiff
  const prioDiff = a.priority - b.priority
  if (prioDiff !== 0) return prioDiff
  return a.seq - b.seq
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return typeof value === 'object' && value !== null && 'then' in value && typeof value.then === 'function'
}

/**
 * Synchronous recursive 1-arg waterfall runner.
 * Preserves BOTH synchronous returns (`llm/stream` -> `AsyncIterable<StreamChunk>`)
 * and async Promise returns (`agent/pre-step`, `tools/execute`, `approval/request`, etc.).
 */
function runWaterfall1<TThis, TArg, TResult>(
  bucket: HookBucket<(this: TThis, arg: TArg, next: () => TResult) => TResult>,
  thisArg: TThis,
  arg: TArg,
  outerNext: () => TResult,
): TResult {
  const snapshot = bucket.entries.slice()
  const dispatch = (index: number): TResult => {
    let i = index
    while (i < snapshot.length && snapshot[i].removed) {
      i += 1
    }
    if (i >= snapshot.length) {
      return outerNext()
    }
    const entry = snapshot[i]
    return entry.handler.call(thisArg, arg, () => dispatch(i + 1))
  }
  return dispatch(0)
}

/**
 * Serial 1-arg runner preserving synchronous fast path and sequential Promise awaiting.
 * Errors propagate directly to Cordis as required by `agent/created` & `agent/turn-stopping`.
 */
function runSerial1<TThis, TArg>(
  bucket: HookBucket<(this: TThis, arg: TArg) => void | undefined | Promise<void | undefined>>,
  thisArg: TThis,
  arg: TArg,
): undefined | Promise<undefined> {
  const snapshot = bucket.entries.slice()
  for (let i = 0; i < snapshot.length; i += 1) {
    const entry = snapshot[i]
    if (entry.removed) continue
    const res = entry.handler.call(thisArg, arg)
    if (isPromiseLike(res)) {
      return (async () => {
        await res
        for (let j = i + 1; j < snapshot.length; j += 1) {
          const nextEntry = snapshot[j]
          if (nextEntry.removed) continue
          await nextEntry.handler.call(thisArg, arg)
        }
        return undefined
      })()
    }
  }
  return undefined
}

/** Error-isolated 1-arg emit runner. */
function runEmit1<TThis, TArg>(
  event: DshManagedEvent,
  bucket: HookBucket<(this: TThis, arg: TArg) => void | undefined>,
  thisArg: TThis,
  arg: TArg,
  onError: HookGatewayErrorHandler,
): void {
  const snapshot = bucket.entries.slice()
  for (const entry of snapshot) {
    if (entry.removed) continue
    try {
      entry.handler.call(thisArg, arg)
    } catch (err) {
      onError(event, entry.label, err)
    }
  }
}

/** Error-isolated 2-arg emit runner (`tools/result`, `session/event`). */
function runEmit2<TThis, TArg1, TArg2>(
  event: DshManagedEvent,
  bucket: HookBucket<(this: TThis, arg1: TArg1, arg2: TArg2) => void | undefined>,
  thisArg: TThis,
  arg1: TArg1,
  arg2: TArg2,
  onError: HookGatewayErrorHandler,
): void {
  const snapshot = bucket.entries.slice()
  for (const entry of snapshot) {
    if (entry.removed) continue
    try {
      entry.handler.call(thisArg, arg1, arg2)
    } catch (err) {
      onError(event, entry.label, err)
    }
  }
}

/** Compile-time verified Cordis binders for all 15 managed DSH events. */
const EVENT_BINDERS: EventBinderMap = {
  'agent/pre-step': (ctx, bucket, prepend) =>
    ctx.on('agent/pre-step', function (payload, next) {
      return runWaterfall1(bucket, this, payload, next)
    }, { prepend }),
  'agent/request-error': (ctx, bucket, prepend) =>
    ctx.on('agent/request-error', function (payload, next) {
      return runWaterfall1(bucket, this, payload, next)
    }, { prepend }),
  'tools/execute': (ctx, bucket, prepend) =>
    ctx.on('tools/execute', function (exec, next) {
      return runWaterfall1(bucket, this, exec, next)
    }, { prepend }),
  'user-questions/request': (ctx, bucket, prepend) =>
    ctx.on('user-questions/request', function (request, next) {
      return runWaterfall1(bucket, this, request, next)
    }, { prepend }),
  'approval/request': (ctx, bucket, prepend) =>
    ctx.on('approval/request', function (req, next) {
      return runWaterfall1(bucket, this, req, next)
    }, { prepend }),
  'llm/stream': (ctx, bucket, prepend) =>
    ctx.on('llm/stream', function (options, next) {
      return runWaterfall1(bucket, this, options, next)
    }, { prepend }),
  'agent/created': (ctx, bucket, prepend) =>
    ctx.on('agent/created', function (payload) {
      return runSerial1(bucket, this, payload)
    }, { prepend }),
  'agent/turn-stopping': (ctx, bucket, prepend) =>
    ctx.on('agent/turn-stopping', function (payload) {
      return runSerial1(bucket, this, payload)
    }, { prepend }),
  'agent/disposed': (ctx, bucket, prepend, onError) =>
    ctx.on('agent/disposed', function (payload) {
      runEmit1('agent/disposed', bucket, this, payload, onError)
    }, { prepend }),
  'agent/status': (ctx, bucket, prepend, onError) =>
    ctx.on('agent/status', function (payload) {
      runEmit1('agent/status', bucket, this, payload, onError)
    }, { prepend }),
  'agent/error': (ctx, bucket, prepend, onError) =>
    ctx.on('agent/error', function (payload) {
      runEmit1('agent/error', bucket, this, payload, onError)
    }, { prepend }),
  'agent/inbox/claimed': (ctx, bucket, prepend, onError) =>
    ctx.on('agent/inbox/claimed', function (payload) {
      runEmit1('agent/inbox/claimed', bucket, this, payload, onError)
    }, { prepend }),
  'agent/assistant-stream': (ctx, bucket, prepend, onError) =>
    ctx.on('agent/assistant-stream', function (payload) {
      runEmit1('agent/assistant-stream', bucket, this, payload, onError)
    }, { prepend }),
  'tools/result': (ctx, bucket, prepend, onError) =>
    ctx.on('tools/result', function (exec, result) {
      runEmit2('tools/result', bucket, this, exec, result, onError)
      return undefined
    }, { prepend }),
  'session/event': (ctx, bucket, prepend, onError) =>
    ctx.on('session/event', function (session, event) {
      runEmit2('session/event', bucket, this, session, event, onError)
    }, { prepend }),
}

function createEventStoreMap(): EventStoreMap {
  return {
    'agent/pre-step': new WeakMap(),
    'agent/request-error': new WeakMap(),
    'tools/execute': new WeakMap(),
    'user-questions/request': new WeakMap(),
    'approval/request': new WeakMap(),
    'llm/stream': new WeakMap(),
    'agent/created': new WeakMap(),
    'agent/turn-stopping': new WeakMap(),
    'agent/disposed': new WeakMap(),
    'agent/status': new WeakMap(),
    'agent/error': new WeakMap(),
    'agent/inbox/claimed': new WeakMap(),
    'agent/assistant-stream': new WeakMap(),
    'tools/result': new WeakMap(),
    'session/event': new WeakMap(),
  }
}

// ---------------------------------------------------------------------------
// DshHookGateway Implementation
// ---------------------------------------------------------------------------

export class DshHookGateway {
  private readonly rootCtx: Context
  private readonly onError: HookGatewayErrorHandler
  private readonly stores: EventStoreMap = createEventStoreMap()
  private readonly allDisposers = new Set<Disposer>()
  private readonly scopeDisposers = new Map<ScopeId, Set<Disposer>>()
  private readonly perEventCounts = new Map<DshManagedEvent, number>()
  private cordisBindingCount = 0
  private nextSeq = 1
  private disposed = false

  constructor(rootCtx: Context, onError?: HookGatewayErrorHandler) {
    this.rootCtx = rootCtx
    this.onError = onError ?? (() => {})
  }

  /**
   * Register a phase-ordered DSH Cordis listener through the single gateway.
   * All modules MUST use this instead of raw `ctx.on(...)` / `agent.ctx.on(...)`.
   */
  on<K extends DshManagedEvent>(
    event: K,
    handler: DshHookHandler<K>,
    opts?: DshHookRegisterOptions,
  ): Disposer {
    if (this.disposed) return () => false

    const targetCtx = opts?.target ?? this.rootCtx
    const phase: HookPhase = opts?.phase ?? 'bridge'
    const priority = opts?.priority ?? 0
    const scope = opts?.scope
    const label = opts?.label ?? `${phase}:${event}`
    const isGuard = phase === 'guard'

    const store = this.stores[event]
    let pair = store.get(targetCtx)
    if (pair === undefined) {
      pair = {
        guard: { entries: [], disposeCordis: null },
        normal: { entries: [], disposeCordis: null },
      }
      store.set(targetCtx, pair)
    }

    const bucket = isGuard ? pair.guard : pair.normal
    const entry: HookEntry<DshHookHandler<K>> = {
      seq: this.nextSeq++,
      phase,
      priority,
      label,
      handler,
      removed: false,
    }
    bucket.entries.push(entry)
    bucket.entries.sort(compareEntries)

    if (bucket.disposeCordis === null) {
      bucket.disposeCordis = EVENT_BINDERS[event](targetCtx, bucket, isGuard, this.onError)
      this.cordisBindingCount += 1
    }

    this.perEventCounts.set(event, (this.perEventCounts.get(event) ?? 0) + 1)

    const dispose: Disposer = () => {
      if (entry.removed) return false
      entry.removed = true

      const idx = bucket.entries.indexOf(entry)
      if (idx >= 0) bucket.entries.splice(idx, 1)

      const prevCount = this.perEventCounts.get(event) ?? 0
      if (prevCount <= 1) this.perEventCounts.delete(event)
      else this.perEventCounts.set(event, prevCount - 1)

      if (bucket.entries.length === 0 && bucket.disposeCordis !== null) {
        const cordisOff = bucket.disposeCordis
        bucket.disposeCordis = null
        this.cordisBindingCount = Math.max(0, this.cordisBindingCount - 1)
        cordisOff()
      }

      this.allDisposers.delete(dispose)
      if (scope !== undefined) {
        this.untrackScopeDisposer(scope, dispose)
      }
      return true
    }

    this.allDisposers.add(dispose)
    if (scope !== undefined) {
      this.trackScopeDisposer(scope, dispose)
    }
    return dispose
  }

  /** Dispose every Cordis hook bound to `scope` and tear down emptied Cordis bridges immediately. */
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

  /** Tear down every active hook and Cordis bridge across root and scoped agent contexts. */
  dispose(): void {
    this.disposed = true
    const disposers = Array.from(this.allDisposers)
    this.allDisposers.clear()
    this.scopeDisposers.clear()
    for (const dispose of disposers) {
      dispose()
    }
  }

  /** Diagnostic snapshot of active gateway handlers, Cordis bindings, and tracked scopes. */
  inspect(): HookGatewayInspection {
    const perEvent: Record<string, number> = {}
    let totalHandlers = 0
    for (const [event, count] of this.perEventCounts.entries()) {
      perEvent[event] = count
      totalHandlers += count
    }
    return {
      totalHandlers,
      cordisBindings: this.cordisBindingCount,
      perEvent,
      activeScopes: Array.from(this.scopeDisposers.keys()),
    }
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
