/**
 * Pure synchronous event-sourced delta & full projection fold (`dshSwarm`, `summary: false`, 60 latest posts).
 *
 * @module dsh-swarm/modules/store-board/state-projection
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition, ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { PROJECTION_KEY, swarmStateViewSchema } from '../../protocol/index.js'
import { applySwarmRecord, type SwarmProjectionState } from './ledger.js'

export { applyMemberPatchFields, applyMetricsDelta, markRollbackInEntries, type SwarmProjectionState } from './ledger.js'

const swarmProjectionStateSchema = swarmStateViewSchema.nullable()

export function applySwarmEvent(state: SwarmProjectionState, event: SessionEvent): SwarmProjectionState {
  const record = pluginRecordOf(event)
  return record === undefined ? state : applySwarmRecord(state, record)
}

export const swarmProjectionDefinition = {
  key: PROJECTION_KEY,
  stateVersion: 4,
  stateSchema: swarmProjectionStateSchema,
  init: (): SwarmProjectionState => null,
  apply: applySwarmEvent,
  wire: {
    summary: false,
    viewSchema: swarmProjectionStateSchema,
    view: (state: SwarmProjectionState): SwarmProjectionState => state,
  },
} satisfies ProjectionDefinition<typeof PROJECTION_KEY, SwarmProjectionState>

export type SwarmProjectionHandle = ProjectionHandle<SwarmProjectionState>
