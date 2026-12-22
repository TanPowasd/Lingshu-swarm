/**
 * Core type contracts for the `dsh-swarm` modular microkernel:
 * - Deterministic hook phase ordering (`guard` -> `policy` -> `bridge` -> `telemetry`)
 * - Scoped resource cleanup identifiers (`ScopeId`, `sessionScopeId`, `workerScopeId`, `moduleScopeId`)
 * - Strongly-typed service registry tokens (`ServiceToken<T>`)
 * - Unified action / authorization / error contracts (`ActionDefinition`, `SwarmActionError`)
 *
 * @module dsh-swarm/kernel/types
 */

import type { ZodType } from 'zod'
import type { SwarmRpcMethod } from '../protocol/index.js'

// ---------------------------------------------------------------------------
// Lifecycle Scopes & Disposers
// ---------------------------------------------------------------------------

/** Opaque identifier grouping hooks, listeners, actions, and cleanups for deterministic teardown. */
export type ScopeId = string

/** Root kernel lifecycle scope (torn down during `SwarmKernel.dispose()`). */
export const KERNEL_SCOPE_ID: ScopeId = 'kernel'

/** Canonical scope id bound to one registered `SwarmModule`. */
export function moduleScopeId(moduleId: string): ScopeId {
  return `module:${moduleId}`
}

/** Canonical scope id bound to one root DSH session / handoff lifecycle. */
export function sessionScopeId(sessionId: string): ScopeId {
  return `session:${sessionId}`
}

/** Canonical scope id bound to one worker lifecycle within a root session. */
export function workerScopeId(sessionId: string, memberName: string): ScopeId {
  return `worker:${sessionId}:${memberName}`
}

/** Idempotent cleanup callback returning `true` if a live registration was removed. */
export type Disposer = () => boolean

/** Async-capable teardown callback registered on a `ScopeId`. */
export type ScopeCleanupFn = () => void | Promise<void>

// ---------------------------------------------------------------------------
// Deterministic Hook Phase Ordering
// ---------------------------------------------------------------------------

/**
 * Execution phase governing deterministic dispatch order across both `DshHookGateway`
 * and `SwarmEventBus`:
 * - `guard`: Highest-priority safety/failover/human-gate interceptors (binds with `{ prepend: true }` on DSH Cordis).
 * - `policy`: Business policy & budget/pause/wait enforcement (runs first in normal slot).
 * - `bridge`: State projection, coordinator prompt/status bridging, and cross-module sync.
 * - `telemetry`: Read-only passive observation, metrics, and SSE emission (runs last).
 */
export type HookPhase = 'guard' | 'policy' | 'bridge' | 'telemetry'

export const HOOK_PHASE_ORDER: Readonly<Record<HookPhase, number>> = Object.freeze({
  guard: 0,
  policy: 10,
  bridge: 20,
  telemetry: 30,
})

// ---------------------------------------------------------------------------
// Typed Service Registry Tokens
// ---------------------------------------------------------------------------

/** Phantom-typed lookup token for `SwarmKernel` dependency injection (`provide` / `get` / `require`). */
export interface ServiceToken<T> {
  readonly id: string
  /** Compile-time phantom witness preserving `T`; always `undefined` at runtime. */
  readonly __typeWitness?: (value: T) => T
}

/** Create a frozen, uniquely named `ServiceToken<T>`. */
export function createServiceToken<T>(id: string): ServiceToken<T> {
  const trimmed = id.trim()
  if (trimmed.length === 0) {
    throw new Error('ServiceToken id must be a non-empty string')
  }
  return Object.freeze({ id: trimmed })
}

// ---------------------------------------------------------------------------
// Unified Action & Error Contracts (RPC / Tool / Slash Command / Internal)
// ---------------------------------------------------------------------------

/** Authorization requirement enforced centrally by `ActionRegistry`. */
export type ActionAuthPolicy = 'public' | 'owner' | 'coordinator' | 'internal'

/** Entry surface through which an action was invoked. */
export type ActionSource = 'rpc' | 'tool' | 'command' | 'http' | 'internal'

/** Canonical wire-safe error codes matching all 27 `/dsh-swarm` RPC contracts. */
export type SwarmActionErrorCode =
  | 'BAD_REQUEST'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'UNLANDED_CHANGES'
  | 'METHOD_NOT_FOUND'
  | 'INTERNAL'

/** Wire-safe serialized action error envelope (never carries raw stack traces). */
export interface SwarmActionErrorShape {
  readonly code: SwarmActionErrorCode
  readonly message: string
  readonly details?: Readonly<Record<string, unknown>>
}

/** Structured domain error mapped verbatim by `ActionRegistry` into wire envelopes. */
export class SwarmActionError extends Error {
  readonly code: SwarmActionErrorCode
  readonly details?: Readonly<Record<string, unknown>>

  constructor(
    code: SwarmActionErrorCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message)
    this.name = 'SwarmActionError'
    this.code = code
    this.details = details
  }

  toJSON(): SwarmActionErrorShape {
    return this.details !== undefined
      ? { code: this.code, message: this.message, details: this.details }
      : { code: this.code, message: this.message }
  }

  static badRequest(message: string, details?: Readonly<Record<string, unknown>>): SwarmActionError {
    return new SwarmActionError('BAD_REQUEST', message, details)
  }

  static forbidden(message: string, details?: Readonly<Record<string, unknown>>): SwarmActionError {
    return new SwarmActionError('FORBIDDEN', message, details)
  }

  static notFound(message: string, details?: Readonly<Record<string, unknown>>): SwarmActionError {
    return new SwarmActionError('NOT_FOUND', message, details)
  }

  static conflict(message: string, details?: Readonly<Record<string, unknown>>): SwarmActionError {
    return new SwarmActionError('CONFLICT', message, details)
  }

  static unlandedChanges(message: string, details?: Readonly<Record<string, unknown>>): SwarmActionError {
    return new SwarmActionError('UNLANDED_CHANGES', message, details)
  }

  static methodNotFound(message: string, details?: Readonly<Record<string, unknown>>): SwarmActionError {
    return new SwarmActionError('METHOD_NOT_FOUND', message, details)
  }

  static internal(message: string, details?: Readonly<Record<string, unknown>>): SwarmActionError {
    return new SwarmActionError('INTERNAL', message, details)
  }
}

export function isSwarmActionError(err: unknown): err is SwarmActionError {
  return err instanceof SwarmActionError
}

/** Caller provenance passed into `ActionRegistry.invoke*` for uniform auth & cancellation. */
export interface ActionCallerContext {
  readonly source: ActionSource
  readonly sessionId?: string
  readonly actor?: string
  readonly isOwner?: boolean
  readonly isCoordinator?: boolean
  readonly signal?: AbortSignal
}

/** Surface bindings mapping one domain action onto RPC methods, LLM tools, and/or slash commands. */
export interface ActionBindings {
  readonly rpc?: SwarmRpcMethod | readonly SwarmRpcMethod[]
  readonly tool?: string
  readonly command?: string
}

/** Normalized immutable surface bindings stored inside `ActionDescriptor`. */
export interface NormalizedActionBindings {
  readonly rpc: readonly SwarmRpcMethod[]
  readonly tool?: string
  readonly command?: string
}

/** Complete registration contract for one unified domain action. */
export interface ActionDefinition<TInput = unknown, TOutput = unknown> {
  readonly name: string
  readonly description?: string
  readonly auth: ActionAuthPolicy
  readonly bindings?: ActionBindings
  readonly inputSchema?: ZodType<TInput>
  readonly handler: (input: TInput, caller: ActionCallerContext) => Promise<TOutput> | TOutput
}

/** Discriminated result envelope returned by `ActionRegistry.invoke` and `invokeRpc`. */
export type ActionInvokeResult<TOutput = unknown> =
  | { readonly ok: true; readonly value: TOutput }
  | { readonly ok: false; readonly error: SwarmActionErrorShape }

/** Public read-only metadata describing a registered action. */
export interface ActionDescriptor {
  readonly name: string
  readonly description?: string
  readonly auth: ActionAuthPolicy
  readonly bindings: NormalizedActionBindings
  readonly scope?: ScopeId
}

/** Declarative metadata shared by all `SwarmModule` implementations. */
export interface SwarmModuleMetadata {
  readonly id: string
  readonly dependsOn?: readonly string[]
  readonly description?: string
}
