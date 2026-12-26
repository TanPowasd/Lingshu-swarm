/**
 * `router` microkernel module (`id: 'router'`, `dependsOn: []`).
 *
 * @module dsh-swarm/modules/router
 */

import {
  createServiceToken,
  type SwarmModule,
} from '../../kernel/index.js'
import { SwarmRouter } from './router.js'

export {
  DEFAULT_MODEL_TARIFFS,
  RouteCircuitBreaker,
  maskApiKey,
  matchesAllowlist,
  parseRouteSpec,
  resolveRouteTariff,
  routeKeyOf,
  type InternalRouteStats,
  type RouteCircuitBreakerOptions,
} from './circuit.js'
export { RoutingPresetManager } from './presets.js'
export { importFromCcSwitchDb, validateSqliteDbPath } from './cc-switch-import.js'
export { attachStreamProbe, runRouteProbes } from './probe.js'
export { ProviderLedgerStore } from './ledger.js'
export { SwarmRouter, type SwarmRouterOptions } from './router.js'

export const ROUTER_TOKEN = createServiceToken<SwarmRouter>('swarm.router')

export interface RouterModuleOptions {
  readonly ledgerPath?: string
  readonly now?: () => number
}

export function createRouterModule(options: RouterModuleOptions = {}): SwarmModule {
  let router: SwarmRouter | undefined
  return {
    id: 'router',
    dependsOn: [],
    description: 'CC Switch multi-model router, 3-state circuit breaker, passive stream probe, presets, ledger, and read-only SQLite importer.',
    setup(kctx) {
      router = new SwarmRouter(kctx.ctx, () => kctx.getConfig(), {
        hooks: kctx.hooks,
        events: kctx.events,
        ledgerPath: options.ledgerPath,
        now: options.now,
      })
      router.installStreamProbe()
      kctx.provide(ROUTER_TOKEN, router)
      kctx.onDispose(() => {
        router?.dispose()
        router = undefined
      })
    },
  }
}
