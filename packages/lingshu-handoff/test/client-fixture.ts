import type { ClientHost } from 'dsh-swarm/platform'
import { mountCenter } from '../../dsh-swarm/src/platform/center.js'
import * as panel from '../src/features/handoff/client.js'

export { inject } from '../../dsh-swarm/src/client.js'
export * from '../src/features/handoff/client.js'

export async function apply(ctx: ClientHost) {
  await mountCenter(ctx, { handoff: panel })
}
