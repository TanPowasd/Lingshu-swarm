/**
 * L0 Microkernel Prompt Module (`id: 'prompt'`, `PROMPT_TOKEN = 'swarm.prompt'`).
 *
 * Bridges the pure KV-cache-stable prompt builders (`coordinator.ts`, `worker.ts`, `notebook.ts`)
 * into `SwarmKernel` with:
 * - One-time static `prompt:enrich` waterfall execution at attach/spawn time (preserving 100%
 *   turn-invariant `dsh-swarm:protocol` prefixes across Turn 1..N).
 * - Automatic `ScopeId` teardown tracking (`sessionScopeId` / `workerScopeId`) so disposing a
 *   session or worker scope deterministically detaches its `SystemPrompt` registrations.
 *
 * @module dsh-swarm/modules/prompt
 */

import type { Context } from '@deepseek-ai/cordis'
import {
  createServiceToken,
  sessionScopeId,
  workerScopeId,
  type Disposer,
  type ScopeCleanupFn,
  type ScopeId,
  type SwarmEventBus,
  type SwarmKernelContext,
  type SwarmModule,
  type SwarmWaterfallMap,
} from '../../kernel/index.js'
import type { SwarmStateView } from '../../protocol/index.js'
import {
  buildCoordinatorProtocol,
  mountCoordinatorPromptText,
  type CoordinatorPromptOptions,
} from './coordinator.js'
import { formatStateContext } from './notebook.js'
import {
  buildWorkerProtocol,
  mountWorkerProtocolText,
  type WorkerPromptDescriptor,
} from './worker.js'

export * from './notebook.js'
export * from './coordinator.js'
export * from './worker.js'

export const PROMPT_MODULE_ID = 'prompt'

export interface ScopedCoordinatorPromptRequest {
  readonly sessionId: string
  readonly rootCtx: Context
  readonly options: CoordinatorPromptOptions
  readonly getState: () => SwarmStateView | null
  readonly scope?: ScopeId
}

export interface ScopedWorkerPromptRequest {
  readonly sessionId: string
  readonly workerCtx: Context
  readonly descriptor: WorkerPromptDescriptor
  readonly scope?: ScopeId
}

export interface PromptService {
  buildCoordinatorProtocol(options: CoordinatorPromptOptions): string
  buildWorkerProtocol(descriptor: WorkerPromptDescriptor): string
  formatStateContext(state: SwarmStateView | null, selfName?: string, extraHints?: string): string
  /** Run the `prompt:enrich` waterfall once to produce a turn-invariant static protocol string. */
  enrichPrompt(input: SwarmWaterfallMap['prompt:enrich']['input']): Promise<string>
  resolveCoordinatorProtocol(sessionId: string, options: CoordinatorPromptOptions): Promise<string>
  resolveWorkerProtocol(sessionId: string, descriptor: WorkerPromptDescriptor): Promise<string>
  /** Synchronous fast-path mount bound to `req.scope ?? sessionScopeId(req.sessionId)`. */
  installCoordinator(req: ScopedCoordinatorPromptRequest): () => void
  /** Async mount resolving `prompt:enrich` waterfall once at handoff attach time. */
  installCoordinatorEnriched(req: ScopedCoordinatorPromptRequest): Promise<() => void>
  /** Synchronous fast-path mount bound to `req.scope ?? workerScopeId(req.sessionId, req.descriptor.name)`. */
  installWorker(req: ScopedWorkerPromptRequest): () => void
  /** Async mount resolving `prompt:enrich` waterfall once at worker spawn time. */
  installWorkerEnriched(req: ScopedWorkerPromptRequest): Promise<() => void>
}

export const PROMPT_TOKEN = createServiceToken<PromptService>('swarm.prompt')

export interface CreatePromptServiceDeps {
  readonly events?: SwarmEventBus
  readonly registerCleanup?: (scope: ScopeId, cleanup: ScopeCleanupFn) => Disposer
}

function bindScopedCleanup(
  rawDispose: () => void,
  scope: ScopeId,
  registerCleanup?: (targetScope: ScopeId, cleanup: ScopeCleanupFn) => Disposer,
): () => void {
  let disposed = false
  let untrack: Disposer | undefined
  const idempotentDispose = (): void => {
    if (disposed) return
    disposed = true
    untrack?.()
    untrack = undefined
    rawDispose()
  }
  if (registerCleanup !== undefined) {
    untrack = registerCleanup(scope, idempotentDispose)
  }
  return idempotentDispose
}

/** Create a standalone or kernel-backed `PromptService` instance. */
export function createPromptService(deps?: CreatePromptServiceDeps): PromptService {
  const events = deps?.events
  const registerCleanup = deps?.registerCleanup

  const enrichPrompt = async (
    input: SwarmWaterfallMap['prompt:enrich']['input'],
  ): Promise<string> => {
    if (events === undefined) {
      return input.basePrompt
    }
    const enriched = await events.waterfall(
      'prompt:enrich',
      input,
      finalInput => finalInput.basePrompt,
    )
    return typeof enriched === 'string' && enriched.trim().length > 0
      ? enriched
      : input.basePrompt
  }

  const resolveCoordinatorProtocol = async (
    sessionId: string,
    options: CoordinatorPromptOptions,
  ): Promise<string> => {
    const basePrompt = buildCoordinatorProtocol(options)
    return await enrichPrompt({
      sessionId,
      role: 'coordinator',
      memberName: 'coordinator',
      basePrompt,
    })
  }

  const resolveWorkerProtocol = async (
    sessionId: string,
    descriptor: WorkerPromptDescriptor,
  ): Promise<string> => {
    const basePrompt = buildWorkerProtocol(descriptor)
    return await enrichPrompt({
      sessionId,
      role: descriptor.role,
      memberName: descriptor.name,
      basePrompt,
    })
  }

  return {
    buildCoordinatorProtocol,
    buildWorkerProtocol,
    formatStateContext,
    enrichPrompt,
    resolveCoordinatorProtocol,
    resolveWorkerProtocol,
    installCoordinator(req: ScopedCoordinatorPromptRequest): () => void {
      const targetScope = req.scope ?? sessionScopeId(req.sessionId)
      const rawDispose = mountCoordinatorPromptText(
        req.rootCtx,
        buildCoordinatorProtocol(req.options),
        req.getState,
      )
      return bindScopedCleanup(rawDispose, targetScope, registerCleanup)
    },
    async installCoordinatorEnriched(req: ScopedCoordinatorPromptRequest): Promise<() => void> {
      const targetScope = req.scope ?? sessionScopeId(req.sessionId)
      const staticProtocol = await resolveCoordinatorProtocol(req.sessionId, req.options)
      const rawDispose = mountCoordinatorPromptText(req.rootCtx, staticProtocol, req.getState)
      return bindScopedCleanup(rawDispose, targetScope, registerCleanup)
    },
    installWorker(req: ScopedWorkerPromptRequest): () => void {
      const targetScope = req.scope ?? workerScopeId(req.sessionId, req.descriptor.name)
      const rawDispose = mountWorkerProtocolText(
        req.workerCtx,
        buildWorkerProtocol(req.descriptor),
      )
      return bindScopedCleanup(rawDispose, targetScope, registerCleanup)
    },
    async installWorkerEnriched(req: ScopedWorkerPromptRequest): Promise<() => void> {
      const targetScope = req.scope ?? workerScopeId(req.sessionId, req.descriptor.name)
      const staticProtocol = await resolveWorkerProtocol(req.sessionId, req.descriptor)
      const rawDispose = mountWorkerProtocolText(req.workerCtx, staticProtocol)
      return bindScopedCleanup(rawDispose, targetScope, registerCleanup)
    },
  }
}

/** Create the L0 `'prompt'` `SwarmModule` providing `PROMPT_TOKEN` (`'swarm.prompt'`). */
export function createPromptModule(): SwarmModule {
  return {
    id: PROMPT_MODULE_ID,
    dependsOn: [],
    description: 'KV-cache-stable coordinator & worker SystemPrompt builders with LLMnotBook state projection',
    setup(kctx: SwarmKernelContext): void {
      const service = createPromptService({
        events: kctx.events,
        registerCleanup: (scope, cleanup) => kctx.registerCleanup(scope, cleanup),
      })
      kctx.provide(PROMPT_TOKEN, service)
    },
  }
}
