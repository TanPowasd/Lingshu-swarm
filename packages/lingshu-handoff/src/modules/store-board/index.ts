/**
 * `store-board` microkernel module (`id: 'store-board'`, `dependsOn: []`).
 *
 * @module dsh-swarm/modules/store-board
 */

import { createServiceToken, type SwarmModule } from '../../kernel/index.js'
import { SwarmBoardRuntime } from './board.js'
import type { BoardSessionPort } from './board-routing.js'
import { SwarmStore } from './store.js'

export {
  createSwarmDispatchMessage,
  writeBoardRecord,
  writeDeltaRecord,
  writeRosterSnapshot,
  type AppendBoardInput,
  type AppendRosterInput,
  type DispatchReason,
} from './jsonl.js'
export {
  applyMemberPatchFields,
  applyMetricsDelta,
  applySwarmEvent,
  markRollbackInEntries,
  swarmProjectionDefinition,
  type SwarmProjectionHandle,
  type SwarmProjectionState,
} from './state-projection.js'
export {
  applySwarmSummaryEvent,
  swarmSummaryProjectionDefinition,
  type SwarmSummaryInternalState,
  type SwarmSummaryProjectionHandle,
} from './summary-projection.js'
export { SwarmStore } from './store.js'
export { preparePlanUpdate } from './plan.js'
export {
  MAX_COORDINATOR_STOP_NUDGES,
  MAX_WATCHDOG_NUDGES,
  MAX_WORKER_STOP_NUDGES,
  WAKEUP_PREVIEW_LIMIT,
  installStopGateViaGateway,
  mergeAndFilterUnreadPosts,
  sweepWatchdogRoots,
  syncTriageExtras,
  type BoardSessionPort,
  type ParkedWaiter,
  type TrackedRoot,
} from './board-routing.js'
export {
  SwarmBoardRuntime,
  type AdvanceDagOnLandResult,
  type PostMessageResult,
  type SwarmBoardOptions,
} from './board.js'

export const STORE_TOKEN = createServiceToken<SwarmStore>('swarm.store')
export const BOARD_TOKEN = createServiceToken<SwarmBoardRuntime>('swarm.board')

const UNBOUND_SESSION_PORT: BoardSessionPort = {
  registerRoot: () => {},
  unregisterRoot: () => {},
  dispatchMessage: async () => 'queued',
  steerMember: async () => 'queued',
  recordFailureAndEscalateIfNeeded: async () => ({ escalated: false, attempts: 0 }),
  resetMemberFailureCount: () => {},
  pauseAllForRoot: async () => {},
  getLiveWorker: () => undefined,
}

export function createStoreBoardModule(): SwarmModule {
  let store: SwarmStore | undefined
  let board: SwarmBoardRuntime | undefined
  return {
    id: 'store-board',
    dependsOn: [],
    description: 'Durable JSONL store, dual projections (dshSwarm + dshSwarmSummary), public board runtime, stop-gate, and 2-tier watchdog.',
    async setup(kctx) {
      store = new SwarmStore(kctx.ctx, kctx.events)
      await store.init()
      board = new SwarmBoardRuntime(
        kctx.ctx,
        store,
        UNBOUND_SESSION_PORT,
        () => kctx.getConfig(),
        undefined,
        { hooks: kctx.hooks, events: kctx.events },
      )
      kctx.provide(STORE_TOKEN, store)
      kctx.provide(BOARD_TOKEN, board)
      kctx.onDispose(async () => {
        board?.dispose()
        board = undefined
        if (store !== undefined) {
          await store.dispose()
          store = undefined
        }
      })
    },
  }
}
