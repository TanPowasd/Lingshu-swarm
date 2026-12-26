/**
 * Composed `SwarmRouter` facade coordinating circuit breaker, named presets,
 * passive `DshHookGateway` stream probe, multi-provider ledger, and CC Switch SQLite importer.
 *
 * @module dsh-swarm/modules/router/router
 */

import type { Context } from '@deepseek-ai/cordis'
import { DshHookGateway, type SwarmEventBus } from '../../kernel/index.js'
import type {
  ApplyRoutingPresetReply,
  CcSwitchImportResult,
  CircuitBreakerState,
  DshSwarmConfig,
  ModelRoute,
  ProviderLedgerEntry,
  RouteHealthSnapshot,
  RouteProbeResult,
  RoutingPreset,
} from '../../protocol/index.js'
import type { LiveTelemetryHub } from '../../telemetry.js'
import { importFromCcSwitchDb as runCcSwitchImport } from './cc-switch-import.js'
import { RouteCircuitBreaker } from './circuit.js'
import { ProviderLedgerStore } from './ledger.js'
import { RoutingPresetManager } from './presets.js'
import { attachStreamProbe, runRouteProbes } from './probe.js'

export interface SwarmRouterOptions {
  readonly telemetry?: LiveTelemetryHub
  readonly ledgerPath?: string
  readonly now?: () => number
  readonly hooks?: DshHookGateway
  readonly events?: SwarmEventBus
  readonly onRouteEvent?: (event: { routeKey: string; state: CircuitBreakerState; error?: string }) => void
}

export class SwarmRouter {
  private readonly now: () => number
  private readonly hooks: DshHookGateway
  private readonly ownsHooks: boolean
  private readonly events?: SwarmEventBus
  private readonly circuit: RouteCircuitBreaker
  private readonly presets: RoutingPresetManager
  private readonly ledger: ProviderLedgerStore
  private telemetry?: LiveTelemetryHub
  private streamProbeDispose: (() => void) | null = null

  constructor(
    private readonly ctx: Context,
    private readonly getConfig: () => DshSwarmConfig,
    options: SwarmRouterOptions = {},
  ) {
    this.telemetry = options.telemetry
    this.now = options.now ?? (() => Date.now())
    this.events = options.events
    this.ownsHooks = options.hooks === undefined
    this.hooks = options.hooks ?? new DshHookGateway(ctx)
    this.ledger = new ProviderLedgerStore(options.ledgerPath)

    this.circuit = new RouteCircuitBreaker({
      now: this.now,
      getThreshold: () => this.getConfig().circuitBreakerThreshold,
      getCooldownMs: () => this.getConfig().circuitBreakerCooldownMs,
      getAllowlist: () => this.getConfig().modelAllowlist ?? [],
      onTransition: (snapshot, state, error) => {
        options.onRouteEvent?.({ routeKey: snapshot.routeKey, state, error })
        this.events?.emit('router:health', { routeKey: snapshot.routeKey, snapshot, ts: this.now() })
      },
      onChanged: (snapshots) => {
        this.telemetry?.updateRouteHealth(snapshots)
      },
    })

    this.presets = new RoutingPresetManager(ctx, getConfig, (presetId) => {
      this.events?.emit('router:preset', { presetId, ts: this.now() })
    })
  }

  /** Late-bind `LiveTelemetryHub` for standalone non-kernel tests. */
  attachTelemetry(telemetry: LiveTelemetryHub): void {
    this.telemetry = telemetry
    telemetry.updateRouteHealth(this.getRouteHealth())
  }

  /** Install passive zero-mutation `llm/stream` probe through `DshHookGateway`. */
  installStreamProbe(): () => void {
    if (this.streamProbeDispose !== null) return this.streamProbeDispose
    const dispose = attachStreamProbe(this.hooks, this.circuit, this.now)
    this.streamProbeDispose = () => {
      dispose()
      this.streamProbeDispose = null
    }
    return this.streamProbeDispose
  }

  recordRouteSuccess(
    provider: string,
    model: string,
    metrics?: { readonly ttftMs?: number; readonly tokensPerSec?: number; readonly latencyMs?: number },
  ): RouteHealthSnapshot {
    return this.circuit.recordSuccess(provider, model, metrics)
  }

  recordRouteFailure(
    provider: string,
    model: string,
    errorMessage: string,
    latencyMs?: number,
  ): RouteHealthSnapshot {
    return this.circuit.recordFailure(provider, model, errorMessage, latencyMs)
  }

  isAllowedByAllowlist(provider: string, model: string): boolean {
    return this.circuit.isAllowed(provider, model)
  }

  canAttemptRoute(provider: string, model: string, now = this.now()): boolean {
    return this.circuit.canAttempt(provider, model, now)
  }

  releaseHalfOpenProbe(provider: string, model: string): void {
    this.circuit.releaseHalfOpenProbe(provider, model)
  }

  selectNextHealthyRoute(
    candidates: readonly ModelRoute[],
    options?: { readonly failedKey?: string; readonly stickyKey?: string; readonly now?: number },
  ): ModelRoute | undefined {
    return this.circuit.selectNextHealthy(candidates, options)
  }

  getRouteHealth(): RouteHealthSnapshot[] {
    return this.circuit.getSnapshots()
  }

  getPresets(): RoutingPreset[] {
    return this.presets.getPresets()
  }

  getActivePresetId(): string {
    return this.presets.getActivePresetId()
  }

  getActivePreset(): RoutingPreset {
    return this.presets.getActivePreset()
  }

  getRoutingState(): {
    readonly activePreset: string
    readonly presets: RoutingPreset[]
    readonly routeHealth: RouteHealthSnapshot[]
    readonly modelAllowlist: readonly string[]
  } {
    return {
      activePreset: this.getActivePresetId(),
      presets: this.getPresets(),
      routeHealth: this.getRouteHealth(),
      modelAllowlist: [...(this.getConfig().modelAllowlist ?? [])],
    }
  }

  applyRoutingPreset(
    presetId: string,
    customPreset?: RoutingPreset,
    persist = true,
  ): Promise<ApplyRoutingPresetReply> {
    return this.presets.applyPreset(presetId, customPreset, persist)
  }

  async probeRoutes(options?: {
    readonly routeKeys?: readonly string[]
    readonly timeoutMs?: number
  }): Promise<RouteProbeResult[]> {
    const results = await runRouteProbes(this.ctx, this.getConfig, this.circuit, this.now, options)
    this.telemetry?.updateRouteHealth(this.getRouteHealth())
    return results
  }

  recordLedgerUsage(entry: ProviderLedgerEntry): void {
    this.ledger.record(entry)
  }

  getLedgerSummary(sessionId?: string): ProviderLedgerEntry[] {
    const live = sessionId !== undefined && this.telemetry !== undefined
      ? this.telemetry.getProviderLedger(sessionId)
      : []
    return this.ledger.summarize(live)
  }

  importFromCcSwitchDb(options?: {
    readonly dbPath?: string
    readonly dryRun?: boolean
    readonly selectedIds?: readonly string[]
  }): Promise<CcSwitchImportResult> {
    return runCcSwitchImport(options, {
      threshold: this.circuit.threshold(),
      cooldownMs: this.circuit.cooldownMs(),
      onImportedPreset: (preset) => this.presets.upsertCustomPreset(preset),
    })
  }

  dispose(): void {
    this.streamProbeDispose?.()
    this.streamProbeDispose = null
    if (this.ownsHooks) {
      this.hooks.dispose()
    }
  }
}
