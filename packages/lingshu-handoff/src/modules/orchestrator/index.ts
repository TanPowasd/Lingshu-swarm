/**
 * `orchestrator` microkernel module (`id: 'orchestrator'`).
 * Wires all L0–L2 services cleanly without ad-hoc setter coupling and binds `BOARD_TOKEN` session port.
 *
 * @module dsh-swarm/modules/orchestrator
 */

import { createServiceToken, type SwarmModule } from '../../kernel/index.js'
import { HUMAN_LOOP_TOKEN } from '../human-loop/index.js'
import { PROC_SYSLOAD_TOKEN } from '../proc/index.js'
import { ROUTER_TOKEN } from '../router/index.js'
import { CLI_RUNNER_TOKEN } from '../runners/index.js'
import { BOARD_TOKEN, STORE_TOKEN } from '../store-board/index.js'
import { TELEMETRY_TOKEN } from '../telemetry-sse/index.js'
import { SwarmSessionManager } from './manager.js'
import type { WorkerHooks } from './types.js'

export {
  createSwarmDispatchMessage,
  type DispatchReason,
} from '../store-board/index.js'
export {
  listAvailableModels,
  trimToBalancedTurnBoundary,
} from './helpers.js'
export {
  SwarmSessionManager,
  type SwarmSessionManagerOptions,
} from './manager.js'
export type {
  AvailableModelEntry,
  FailureEscalationResult,
  PersistedWorktreeRef,
  RecoverySummary,
  RelayToWorkerOptions,
  ResolvedModelResult,
  SpawnWorkerOptions,
  WorkerHooks,
  WorkerSetupInfo,
} from './types.js'

export const ORCHESTRATOR_TOKEN = createServiceToken<SwarmSessionManager>('swarm.orchestrator')

export interface OrchestratorModuleOptions {
  readonly hooks?: WorkerHooks
}

export function createOrchestratorModule(options: OrchestratorModuleOptions = {}): SwarmModule {
  let manager: SwarmSessionManager | undefined
  return {
    id: 'orchestrator',
    dependsOn: [
      'proc',
      'workspace',
      'shadow-verify',
      'prompt',
      'store-board',
      'router',
      'runners',
      'telemetry-sse',
      'human-loop',
    ],
    description: 'Worker lifecycle, scope delegation, 3-tier routing, failover, backpressure, and cross-Agent relay orchestrator.',
    setup(kctx) {
      const store = kctx.require(STORE_TOKEN)
      const board = kctx.require(BOARD_TOKEN)
      const router = kctx.require(ROUTER_TOKEN)
      const cliRunner = kctx.require(CLI_RUNNER_TOKEN)
      const loadMonitor = kctx.require(PROC_SYSLOAD_TOKEN)
      const telemetry = kctx.require(TELEMETRY_TOKEN)
      const humanLoop = kctx.get(HUMAN_LOOP_TOKEN)

      manager = new SwarmSessionManager(
        kctx.ctx,
        store,
        () => kctx.getConfig(),
        options.hooks ?? {},
        telemetry,
        {
          gateway: kctx.hooks,
          events: kctx.events,
          humanLoop,
          router,
          cliRunner,
          loadMonitor,
        },
      )
      board.bindSessions(manager)
      kctx.provide(ORCHESTRATOR_TOKEN, manager)
      kctx.onDispose(async () => {
        await manager?.disposeAll()
        manager = undefined
      })
    },
  }
}
