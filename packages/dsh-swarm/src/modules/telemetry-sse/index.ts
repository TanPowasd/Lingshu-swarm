/**
 * `telemetry-sse` SwarmModule barrel (`id: 'telemetry-sse'`, `dependsOn: ['proc', 'store-board', 'router']`).
 *
 * Provides `TELEMETRY_TOKEN` (`LiveTelemetryHub`), subscribes to `SwarmEventBus` telemetry
 * domain events (`sysload:sampled`, `router:health`, `shadow:status`, `worker:activity`,
 * `scope:disposed`), and re-exports all telemetry/watchdog/SSE public contracts.
 *
 * @module dsh-swarm/modules/telemetry-sse
 */

import {
  createServiceToken,
  type SwarmKernelContext,
  type SwarmModule,
} from '../../kernel/index.js'
import type { AwaitingHumanState } from '../../protocol/index.js'
import { LiveTelemetryHub } from './hub.js'

export * from './types.js'
export { isLikelyTestToolCall } from './metrics.js'
export { evaluateSessionWatchdog } from './watchdog.js'
export { LiveTelemetryHub } from './hub.js'
export {
  MAX_SSE_CONNECTIONS,
  registerTelemetrySseRoute,
  type TelemetrySseDeps,
  type WebServerPeerLike,
  type WebServerRouteRegistrar,
} from './sse.js'

export const TELEMETRY_TOKEN = createServiceToken<LiveTelemetryHub>('swarm.telemetry')

export interface TelemetrySseModuleOptions {
  readonly onAwaitingHumanChange?: (sessionId: string, awaiting: AwaitingHumanState | null) => void
}

/** Create the kernel-managed `telemetry-sse` module. */
export function createTelemetrySseModule(options: TelemetrySseModuleOptions = {}): SwarmModule {
  let hub: LiveTelemetryHub | null = null

  return {
    id: 'telemetry-sse',
    dependsOn: ['proc', 'store-board', 'router'],
    description: 'Ephemeral in-memory telemetry hub, watchdog evaluator, and coalesced SSE stream',
    setup(kctx: SwarmKernelContext): void {
      const cfg = kctx.getConfig()
      hub = new LiveTelemetryHub({
        events: kctx.events,
        pricing: {
          inputPerMillionUsd: cfg.costPerMillionInputUsd,
          cachedInputPerMillionUsd: cfg.costPerMillionCachedInputUsd,
          outputPerMillionUsd: cfg.costPerMillionOutputUsd,
          boostMultiplier: cfg.boostCostMultiplier,
        },
        onAwaitingHumanChange: options.onAwaitingHumanChange,
      })
      kctx.provide(TELEMETRY_TOKEN, hub)

      kctx.events.on('sysload:sampled', (ev) => {
        hub?.updateSystemLoad(ev.snapshot)
      }, { phase: 'telemetry', scope: kctx.scope, label: 'telemetry-sse:sysload' })

      kctx.events.on('shadow:status', (ev) => {
        hub?.updateShadowVerify(ev.sessionId, ev.status)
      }, { phase: 'telemetry', scope: kctx.scope, label: 'telemetry-sse:shadow' })

      kctx.events.on('router:health', (ev) => {
        if (!hub) return
        const prev = hub.getRouteHealth()
        const idx = prev.findIndex(r => r.routeKey === ev.routeKey)
        const next = idx === -1
          ? [...prev, ev.snapshot]
          : prev.map((r, i) => (i === idx ? ev.snapshot : r))
        hub.updateRouteHealth(next)
      }, { phase: 'telemetry', scope: kctx.scope, label: 'telemetry-sse:router-health' })

      kctx.events.on('scope:disposed', (ev) => {
        if (ev.scope.startsWith('session:')) {
          const sid = ev.scope.slice('session:'.length)
          if (sid) hub?.clearSessionGates(sid)
        }
      }, { phase: 'telemetry', scope: kctx.scope, label: 'telemetry-sse:scope-cleanup' })

      kctx.onDispose(() => {
        hub?.disposeAll()
        hub = null
      })
    },
    dispose(): void {
      hub?.disposeAll()
      hub = null
    },
  }
}
