/**
 * Modular Microkernel (`SwarmKernel`).
 *
 * Manages module registration, deterministic topological `dependsOn` boot with
 * transactional setup rollback, typed `ServiceToken<T>` dependency injection,
 * unified `ScopeId` cleanup cascading across `events` / `hooks` / `actions` / custom cleanups,
 * and reverse-order graceful disposal.
 *
 * @module dsh-swarm/kernel/kernel
 */

import type { Context } from '@deepseek-ai/cordis'
import type { DshSwarmConfig } from '../protocol/index.js'
import { ActionRegistry } from './action-registry.js'
import { SwarmEventBus, type EventBusInspection } from './event-bus.js'
import { DshHookGateway, type HookGatewayInspection } from './hook-gateway.js'
import {
  moduleScopeId,
  type Disposer,
  type ScopeCleanupFn,
  type ScopeId,
  type ServiceToken,
  type SwarmModuleMetadata,
} from './types.js'

// ---------------------------------------------------------------------------
// Kernel & Module Public Interfaces
// ---------------------------------------------------------------------------

/** Per-module runtime context passed to `SwarmModule.setup(kctx)`. */
export interface SwarmKernelContext {
  /** Underlying DSH Cordis host context. */
  readonly ctx: Context
  /** Identifier of the owning module. */
  readonly moduleId: string
  /** Implicit lifecycle scope bound to this module (`module:<id>`). */
  readonly scope: ScopeId
  /** Strongly-typed internal pub/sub event bus & waterfall hub. */
  readonly events: SwarmEventBus
  /** Single phase-ordered DSH Cordis hook gateway. */
  readonly hooks: DshHookGateway
  /** Unified RPC / Tool / Slash Command / Internal action registry. */
  readonly actions: ActionRegistry
  /** Live volatile plugin configuration snapshot. */
  getConfig(): DshSwarmConfig
  /** Publish a strongly-typed service instance under `token`. */
  provide<T>(token: ServiceToken<T>, instance: T): void
  /** Optional lookup of a registered service. */
  get<T>(token: ServiceToken<T>): T | undefined
  /** Strict lookup of a registered service (throws with token id when absent). */
  require<T>(token: ServiceToken<T>): T
  /** Check whether a service token has been provided. */
  has<T>(token: ServiceToken<T>): boolean
  /** Register an async-capable cleanup callback attached to `scope`. */
  registerCleanup(scope: ScopeId, cleanup: ScopeCleanupFn): Disposer
  /** Shorthand to register a cleanup callback on this module's implicit `scope`. */
  onDispose(cleanup: ScopeCleanupFn): Disposer
  /** Cascade disposal of custom cleanups, actions, hooks, and event listeners for `scope`. */
  disposeScope(scope: ScopeId): Promise<void>
}

/** First-class modular kernel unit loaded in topological `dependsOn` order. */
export interface SwarmModule extends SwarmModuleMetadata {
  setup(kctx: SwarmKernelContext): void | Promise<void>
  dispose?(): void | Promise<void>
}

export interface SwarmKernelOptions {
  readonly ctx: Context
  readonly getConfig: () => DshSwarmConfig
  readonly onError?: (source: string, err: unknown) => void
}

export interface SwarmKernelInspection {
  readonly booted: boolean
  readonly disposed: boolean
  readonly registeredModules: readonly string[]
  readonly bootOrder: readonly string[]
  readonly services: readonly string[]
  readonly activeScopes: readonly ScopeId[]
  readonly actionCount: number
  readonly events: EventBusInspection
  readonly hooks: HookGatewayInspection
}

// ---------------------------------------------------------------------------
// Topological Dependency Resolver (Kahn's Algorithm Preserving Registration Order)
// ---------------------------------------------------------------------------

function resolveModuleBootOrder(modules: readonly SwarmModule[]): SwarmModule[] {
  const byId = new Map<string, SwarmModule>()
  const indexById = new Map<string, number>()
  for (let i = 0; i < modules.length; i += 1) {
    byId.set(modules[i].id, modules[i])
    indexById.set(modules[i].id, i)
  }

  const inDegree = new Map<string, number>()
  const dependents = new Map<string, string[]>()

  for (const mod of modules) {
    const deps = mod.dependsOn ?? []
    const uniqueDeps = new Set<string>()
    for (const depId of deps) {
      if (depId === mod.id) {
        throw new Error(`SwarmModule "${mod.id}" cannot depend on itself`)
      }
      if (!byId.has(depId)) {
        throw new Error(`SwarmModule "${mod.id}" depends on unknown module "${depId}"`)
      }
      uniqueDeps.add(depId)
    }
    inDegree.set(mod.id, uniqueDeps.size)
    for (const depId of uniqueDeps) {
      let list = dependents.get(depId)
      if (list === undefined) {
        list = []
        dependents.set(depId, list)
      }
      list.push(mod.id)
    }
  }

  // Deterministic ready queue ordered by original registration index
  const ready: string[] = []
  for (const mod of modules) {
    if ((inDegree.get(mod.id) ?? 0) === 0) {
      ready.push(mod.id)
    }
  }

  const ordered: SwarmModule[] = []
  while (ready.length > 0) {
    ready.sort((a, b) => (indexById.get(a) ?? 0) - (indexById.get(b) ?? 0))
    const id = ready.shift()!
    ordered.push(byId.get(id)!)
    for (const nextId of dependents.get(id) ?? []) {
      const nextDeg = (inDegree.get(nextId) ?? 1) - 1
      inDegree.set(nextId, nextDeg)
      if (nextDeg === 0) {
        ready.push(nextId)
      }
    }
  }

  if (ordered.length !== modules.length) {
    const cycleMembers = modules
      .filter(m => (inDegree.get(m.id) ?? 0) > 0)
      .map(m => m.id)
    throw new Error(`Circular dependency detected among SwarmModules: ${cycleMembers.join(' -> ')}`)
  }

  return ordered
}

// ---------------------------------------------------------------------------
// SwarmKernel Implementation
// ---------------------------------------------------------------------------

export class SwarmKernel {
  readonly ctx: Context
  readonly events: SwarmEventBus
  readonly hooks: DshHookGateway
  readonly actions: ActionRegistry

  private readonly configGetter: () => DshSwarmConfig
  private readonly onError: (source: string, err: unknown) => void
  private readonly modules: SwarmModule[] = []
  private readonly moduleIds = new Set<string>()
  private readonly bootedModules: SwarmModule[] = []
  private readonly services = new Map<string, unknown>()
  private readonly servicesByModule = new Map<string, string[]>()
  private readonly scopeCleanups = new Map<ScopeId, Array<{ readonly fn: ScopeCleanupFn; removed: boolean }>>()
  private isBooted = false
  private isDisposed = false

  constructor(options: SwarmKernelOptions) {
    this.ctx = options.ctx
    this.configGetter = options.getConfig
    this.onError = options.onError ?? (() => {})
    this.events = new SwarmEventBus((eventName, label, err) => {
      this.onError(`event:${eventName}:${label}`, err)
    })
    this.hooks = new DshHookGateway(options.ctx, (event, label, err) => {
      this.onError(`hook:${event}:${label}`, err)
    })
    this.actions = new ActionRegistry()
  }

  get booted(): boolean {
    return this.isBooted
  }

  get disposed(): boolean {
    return this.isDisposed
  }

  getConfig(): DshSwarmConfig {
    return this.configGetter()
  }

  /** Register a `SwarmModule` prior to `boot()`. */
  use(mod: SwarmModule): this {
    if (this.isDisposed) {
      throw new Error(`Cannot register module "${mod.id}" on a disposed SwarmKernel`)
    }
    if (this.isBooted) {
      throw new Error(`Cannot register module "${mod.id}" after SwarmKernel.boot()`)
    }
    const id = mod.id.trim()
    if (id.length === 0) {
      throw new Error('SwarmModule id must be a non-empty string')
    }
    if (this.moduleIds.has(id)) {
      throw new Error(`Duplicate SwarmModule id "${id}"`)
    }
    this.moduleIds.add(id)
    this.modules.push(mod)
    return this
  }

  /** Publish a strongly-typed service instance under `token`. */
  provide<T>(token: ServiceToken<T>, instance: T): this {
    if (this.isDisposed) {
      throw new Error(`Cannot provide service "${token.id}" on a disposed SwarmKernel`)
    }
    if (this.services.has(token.id)) {
      throw new Error(`ServiceToken "${token.id}" is already provided`)
    }
    this.services.set(token.id, instance)
    return this
  }

  get<T>(token: ServiceToken<T>): T | undefined {
    return this.services.get(token.id) as T | undefined
  }

  require<T>(token: ServiceToken<T>): T {
    if (!this.services.has(token.id)) {
      throw new Error(`Required ServiceToken "${token.id}" is not registered in SwarmKernel`)
    }
    return this.services.get(token.id) as T
  }

  has<T>(token: ServiceToken<T>): boolean {
    return this.services.has(token.id)
  }

  /** Register a LIFO cleanup callback attached to `scope`. */
  registerCleanup(scope: ScopeId, cleanup: ScopeCleanupFn): Disposer {
    if (this.isDisposed) return () => false
    let list = this.scopeCleanups.get(scope)
    if (list === undefined) {
      list = []
      this.scopeCleanups.set(scope, list)
    }
    const entry = { fn: cleanup, removed: false }
    list.push(entry)
    return () => {
      if (entry.removed) return false
      entry.removed = true
      const current = this.scopeCleanups.get(scope)
      if (current !== undefined) {
        const idx = current.indexOf(entry)
        if (idx >= 0) current.splice(idx, 1)
        if (current.length === 0) this.scopeCleanups.delete(scope)
      }
      return true
    }
  }

  /**
   * Deterministically dispose all resources bound to `scope`:
   * 1. Custom cleanups in LIFO order
   * 2. Scoped actions in `ActionRegistry`
   * 3. Scoped DSH Cordis hooks in `DshHookGateway`
   * 4. Scoped event listeners / waterfalls in `SwarmEventBus`
   * 5. Emit `'scope:disposed'` notification (unless kernel itself is disposed)
   */
  async disposeScope(scope: ScopeId): Promise<void> {
    const cleanups = this.scopeCleanups.get(scope)
    this.scopeCleanups.delete(scope)
    if (cleanups !== undefined) {
      for (let i = cleanups.length - 1; i >= 0; i -= 1) {
        const entry = cleanups[i]
        if (entry.removed) continue
        entry.removed = true
        try {
          await entry.fn()
        } catch (err) {
          this.onError(`scope:cleanup:${scope}`, err)
        }
      }
    }

    this.actions.disposeScope(scope)
    this.hooks.disposeScope(scope)
    this.events.disposeScope(scope)

    if (!this.isDisposed) {
      this.events.emit('scope:disposed', { scope, ts: Date.now() })
    }
  }

  /**
   * Topologically sort and initialize all registered `SwarmModule`s.
   * Rolls back any partially initialized modules, services, and scoped resources if setup throws.
   */
  async boot(): Promise<void> {
    if (this.isDisposed) {
      throw new Error('Cannot boot a disposed SwarmKernel')
    }
    if (this.isBooted) return

    const ordered = resolveModuleBootOrder(this.modules)
    for (const mod of ordered) {
      const kctx = this.createModuleContext(mod.id)
      try {
        await mod.setup(kctx)
        this.bootedModules.push(mod)
      } catch (err) {
        await this.rollbackPartialBoot(mod)
        throw err
      }
    }
    this.isBooted = true
  }

  /** Deterministically tear down modules in reverse boot order plus all scopes and primitives. */
  async dispose(): Promise<void> {
    if (this.isDisposed) return
    this.isDisposed = true

    while (this.bootedModules.length > 0) {
      const mod = this.bootedModules.pop()!
      await this.teardownModule(mod)
    }

    const remainingScopes = Array.from(this.scopeCleanups.keys())
    for (const scope of remainingScopes) {
      await this.disposeScope(scope)
    }

    this.actions.dispose()
    this.hooks.dispose()
    this.events.dispose()
    this.services.clear()
    this.servicesByModule.clear()
    this.isBooted = false
  }

  /** Diagnostic snapshot of kernel state, module order, services, scopes, and primitives. */
  inspect(): SwarmKernelInspection {
    const scopeSet = new Set<ScopeId>(this.scopeCleanups.keys())
    const eventInfo = this.events.inspect()
    const hookInfo = this.hooks.inspect()
    for (const s of eventInfo.activeScopes) scopeSet.add(s)
    for (const s of hookInfo.activeScopes) scopeSet.add(s)
    return {
      booted: this.isBooted,
      disposed: this.isDisposed,
      registeredModules: this.modules.map(m => m.id),
      bootOrder: this.bootedModules.map(m => m.id),
      services: Array.from(this.services.keys()),
      activeScopes: Array.from(scopeSet),
      actionCount: this.actions.list().length,
      events: eventInfo,
      hooks: hookInfo,
    }
  }

  private createModuleContext(moduleId: string): SwarmKernelContext {
    const scope = moduleScopeId(moduleId)
    return {
      ctx: this.ctx,
      moduleId,
      scope,
      events: this.events,
      hooks: this.hooks,
      actions: this.actions,
      getConfig: () => this.getConfig(),
      provide: <T>(token: ServiceToken<T>, instance: T) => {
        this.provide(token, instance)
        let list = this.servicesByModule.get(moduleId)
        if (list === undefined) {
          list = []
          this.servicesByModule.set(moduleId, list)
        }
        list.push(token.id)
      },
      get: <T>(token: ServiceToken<T>) => this.get(token),
      require: <T>(token: ServiceToken<T>) => this.require(token),
      has: <T>(token: ServiceToken<T>) => this.has(token),
      registerCleanup: (targetScope: ScopeId, cleanup: ScopeCleanupFn) =>
        this.registerCleanup(targetScope, cleanup),
      onDispose: (cleanup: ScopeCleanupFn) => this.registerCleanup(scope, cleanup),
      disposeScope: (targetScope: ScopeId) => this.disposeScope(targetScope),
    }
  }

  private async rollbackPartialBoot(failedModule: SwarmModule): Promise<void> {
    await this.teardownModuleScopeAndServices(failedModule.id)
    while (this.bootedModules.length > 0) {
      const mod = this.bootedModules.pop()!
      await this.teardownModule(mod)
    }
  }

  private async teardownModule(mod: SwarmModule): Promise<void> {
    if (mod.dispose !== undefined) {
      try {
        await mod.dispose()
      } catch (err) {
        this.onError(`module:dispose:${mod.id}`, err)
      }
    }
    await this.teardownModuleScopeAndServices(mod.id)
  }

  private async teardownModuleScopeAndServices(moduleId: string): Promise<void> {
    await this.disposeScope(moduleScopeId(moduleId))
    const provided = this.servicesByModule.get(moduleId)
    if (provided !== undefined) {
      for (const tokenId of provided) {
        this.services.delete(tokenId)
      }
      this.servicesByModule.delete(moduleId)
    }
  }
}
