/**
 * Unified Action & Authorization Engine (`ActionRegistry`).
 *
 * Single execution pipeline backing all `/dsh-swarm` RPC methods (27), LLM tools,
 * `/handoff` slash commands, and internal kernel callers:
 * - Uniform authorization enforcement (`public` | `owner` | `coordinator` | `internal`)
 * - Zod schema validation producing structured `BAD_REQUEST` envelopes
 * - Wire-safe `SwarmActionError` mapping (zero stack-trace leakage)
 * - Scoped registration & automatic cleanup via `ScopeId`
 *
 * @module dsh-swarm/kernel/action-registry
 */

import type {
  SwarmRpcMethod,
  SwarmRpcPayloads,
  SwarmRpcReplies,
} from '../protocol/index.js'
import {
  SwarmActionError,
  isSwarmActionError,
  type ActionAuthPolicy,
  type ActionBindings,
  type ActionCallerContext,
  type ActionDefinition,
  type ActionDescriptor,
  type ActionInvokeResult,
  type Disposer,
  type NormalizedActionBindings,
  type ScopeId,
} from './types.js'

// ---------------------------------------------------------------------------
// Internal Types & Helpers
// ---------------------------------------------------------------------------

interface RegisteredAction {
  readonly descriptor: ActionDescriptor
  readonly execute: (rawInput: unknown, caller: ActionCallerContext) => Promise<unknown>
  removed: boolean
}

function normalizeBindings(bindings?: ActionBindings): NormalizedActionBindings {
  const rawRpc = bindings?.rpc
  const rpc: SwarmRpcMethod[] = rawRpc === undefined
    ? []
    : Array.isArray(rawRpc)
      ? [...rawRpc]
      : [rawRpc]
  return Object.freeze({
    rpc: Object.freeze(rpc),
    tool: bindings?.tool,
    command: bindings?.command,
  })
}

function isAuthorized(auth: ActionAuthPolicy, caller: ActionCallerContext): boolean {
  switch (auth) {
    case 'public':
      return true
    case 'owner':
      return caller.source === 'internal' || caller.isOwner === true
    case 'coordinator':
      return caller.source === 'internal' || caller.isOwner === true || caller.isCoordinator === true
    case 'internal':
      return caller.source === 'internal'
  }
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message
  }
  return typeof err === 'string' && err.trim().length > 0 ? err : 'Unexpected action error'
}

// ---------------------------------------------------------------------------
// ActionRegistry Implementation
// ---------------------------------------------------------------------------

export interface ActionRegisterOptions {
  readonly scope?: ScopeId
}

export class ActionRegistry {
  private readonly byName = new Map<string, RegisteredAction>()
  private readonly byRpc = new Map<SwarmRpcMethod, RegisteredAction>()
  private readonly byTool = new Map<string, RegisteredAction>()
  private readonly byCommand = new Map<string, RegisteredAction>()
  private readonly scopeDisposers = new Map<ScopeId, Set<Disposer>>()
  private disposed = false

  /**
   * Register one domain action and optionally bind it to RPC method(s), a tool name,
   * and/or a slash command name. Rejects duplicate action names or surface collisions.
   */
  define<TInput = unknown, TOutput = unknown>(
    def: ActionDefinition<TInput, TOutput>,
    opts?: ActionRegisterOptions,
  ): Disposer {
    if (this.disposed) {
      throw new Error(`Cannot define action "${def.name}" on a disposed ActionRegistry`)
    }
    const name = def.name.trim()
    if (name.length === 0) {
      throw new Error('Action name must be a non-empty string')
    }
    if (this.byName.has(name)) {
      throw new Error(`Duplicate action name "${name}"`)
    }

    const bindings = normalizeBindings(def.bindings)
    for (const method of bindings.rpc) {
      if (this.byRpc.has(method)) {
        throw new Error(`Duplicate RPC binding "${method}" for action "${name}"`)
      }
    }
    if (bindings.tool !== undefined && this.byTool.has(bindings.tool)) {
      throw new Error(`Duplicate tool binding "${bindings.tool}" for action "${name}"`)
    }
    if (bindings.command !== undefined && this.byCommand.has(bindings.command)) {
      throw new Error(`Duplicate command binding "${bindings.command}" for action "${name}"`)
    }

    const descriptor: ActionDescriptor = Object.freeze({
      name,
      description: def.description,
      auth: def.auth,
      bindings,
      scope: opts?.scope,
    })

    const execute = async (rawInput: unknown, caller: ActionCallerContext): Promise<unknown> => {
      let parsedInput: TInput
      if (def.inputSchema !== undefined) {
        const parsed = def.inputSchema.safeParse(rawInput)
        if (!parsed.success) {
          const summary = parsed.error.issues
            .map(issue => `${issue.path.join('.') || 'input'}: ${issue.message}`)
            .join('; ')
          throw SwarmActionError.badRequest(`Invalid input for "${name}": ${summary}`, {
            action: name,
            issues: parsed.error.issues,
          })
        }
        parsedInput = parsed.data
      } else {
        parsedInput = rawInput as TInput
      }
      return await def.handler(parsedInput, caller)
    }

    const entry: RegisteredAction = {
      descriptor,
      execute,
      removed: false,
    }

    this.byName.set(name, entry)
    for (const method of bindings.rpc) {
      this.byRpc.set(method, entry)
    }
    if (bindings.tool !== undefined) {
      this.byTool.set(bindings.tool, entry)
    }
    if (bindings.command !== undefined) {
      this.byCommand.set(bindings.command, entry)
    }

    const dispose: Disposer = () => {
      if (entry.removed) return false
      entry.removed = true
      this.byName.delete(name)
      for (const method of bindings.rpc) {
        if (this.byRpc.get(method) === entry) this.byRpc.delete(method)
      }
      if (bindings.tool !== undefined && this.byTool.get(bindings.tool) === entry) {
        this.byTool.delete(bindings.tool)
      }
      if (bindings.command !== undefined && this.byCommand.get(bindings.command) === entry) {
        this.byCommand.delete(bindings.command)
      }
      if (opts?.scope !== undefined) {
        this.untrackScopeDisposer(opts.scope, dispose)
      }
      return true
    }

    if (opts?.scope !== undefined) {
      this.trackScopeDisposer(opts.scope, dispose)
    }
    return dispose
  }

  /** Invoke a registered action by canonical name and return a structured result envelope. */
  async invoke<TOutput = unknown>(
    name: string,
    rawInput: unknown,
    caller: ActionCallerContext,
  ): Promise<ActionInvokeResult<TOutput>> {
    const entry = this.byName.get(name)
    if (entry === undefined || entry.removed) {
      return {
        ok: false,
        error: {
          code: 'METHOD_NOT_FOUND',
          message: `Unknown action "${name}"`,
        },
      }
    }
    return await this.runEntry<TOutput>(entry, rawInput, caller)
  }

  /** Invoke a registered action by canonical name, throwing `SwarmActionError` on failure. */
  async invokeOrThrow<TOutput = unknown>(
    name: string,
    rawInput: unknown,
    caller: ActionCallerContext,
  ): Promise<TOutput> {
    const result = await this.invoke<TOutput>(name, rawInput, caller)
    if (result.ok) return result.value
    throw new SwarmActionError(result.error.code, result.error.message, result.error.details)
  }

  /** Invoke an action bound to a `/dsh-swarm` RPC method with full typed reply inference. */
  async invokeRpc<M extends SwarmRpcMethod>(
    method: M,
    rawPayload: SwarmRpcPayloads[M] | unknown,
    caller: Omit<ActionCallerContext, 'source'>,
  ): Promise<ActionInvokeResult<SwarmRpcReplies[M]>> {
    const entry = this.byRpc.get(method)
    if (entry === undefined || entry.removed) {
      return {
        ok: false,
        error: {
          code: 'METHOD_NOT_FOUND',
          message: `Unknown RPC method "${method}"`,
        },
      }
    }
    return await this.runEntry<SwarmRpcReplies[M]>(entry, rawPayload, {
      ...caller,
      source: 'rpc',
    })
  }

  findByName(name: string): ActionDescriptor | undefined {
    return this.byName.get(name)?.descriptor
  }

  findByRpc(method: SwarmRpcMethod): ActionDescriptor | undefined {
    return this.byRpc.get(method)?.descriptor
  }

  findByTool(toolName: string): ActionDescriptor | undefined {
    return this.byTool.get(toolName)?.descriptor
  }

  findByCommand(commandName: string): ActionDescriptor | undefined {
    return this.byCommand.get(commandName)?.descriptor
  }

  list(): readonly ActionDescriptor[] {
    return Array.from(this.byName.values(), e => e.descriptor)
  }

  listRpcMethods(): readonly SwarmRpcMethod[] {
    return Array.from(this.byRpc.keys())
  }

  /** Dispose all actions registered under `scope`. */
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

  /** Dispose every action binding. */
  dispose(): void {
    this.disposed = true
    for (const entry of this.byName.values()) {
      entry.removed = true
    }
    this.byName.clear()
    this.byRpc.clear()
    this.byTool.clear()
    this.byCommand.clear()
    this.scopeDisposers.clear()
  }

  private async runEntry<TOutput>(
    entry: RegisteredAction,
    rawInput: unknown,
    caller: ActionCallerContext,
  ): Promise<ActionInvokeResult<TOutput>> {
    if (!isAuthorized(entry.descriptor.auth, caller)) {
      return {
        ok: false,
        error: {
          code: 'FORBIDDEN',
          message: `Action "${entry.descriptor.name}" requires "${entry.descriptor.auth}" authorization`,
        },
      }
    }
    try {
      const value = await entry.execute(rawInput, caller)
      return { ok: true, value: value as TOutput }
    } catch (err) {
      if (isSwarmActionError(err)) {
        return { ok: false, error: err.toJSON() }
      }
      return {
        ok: false,
        error: {
          code: 'INTERNAL',
          message: formatErrorMessage(err),
        },
      }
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
