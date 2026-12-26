/**
 * `shadow-verify` microkernel module — exclusive shadow integration worktree queue
 * backed by `modules/proc` dual-engine shell execution and `modules/workspace` 3-way merge.
 *
 * @module dsh-swarm/modules/shadow-verify
 */

import { createServiceToken, type SwarmModule } from '../../kernel/index.js'
import { scrubVerifyEnv } from '../proc/index.js'
import { verifyAndLandBatch, type VerifyAndLandBatchParams } from './batch.js'
import { detectShadowVerifyCommand } from './detect.js'
import { cleanupShadowTree, resolveShadowTreePath, verifyAndLand, type VerifyAndLandParams } from './queue.js'

export { scrubVerifyEnv }
export { detectShadowVerifyCommand } from './detect.js'
export {
  isCommandWslCompatible,
  resolveShadowTreePath,
  cleanupShadowTree,
  verifyAndLand,
  type ShadowTelemetrySink,
  type VerifyAndLandParams,
} from './queue.js'
export {
  verifyAndLandBatch,
  type VerifyAndLandBatchParams,
  type VerifyAndLandBatchResult,
} from './batch.js'

export interface ShadowVerifyService {
  readonly detectShadowVerifyCommand: typeof detectShadowVerifyCommand
  readonly resolveShadowTreePath: typeof resolveShadowTreePath
  readonly cleanupShadowTree: typeof cleanupShadowTree
  readonly verifyAndLand: typeof verifyAndLand
  readonly verifyAndLandBatch: typeof verifyAndLandBatch
}

export const SHADOW_VERIFY_TOKEN = createServiceToken<ShadowVerifyService>('swarm.shadowVerify')

/** Create the L2 `shadow-verify` microkernel module (`dependsOn: ['proc', 'workspace']`). */
export function createShadowVerifyModule(): SwarmModule {
  return {
    id: 'shadow-verify',
    dependsOn: ['proc', 'workspace'],
    description: 'Verified shadow integration worktree queue (pwsh7 / wsl-bash / posix-sh)',
    setup(kctx) {
      kctx.provide(SHADOW_VERIFY_TOKEN, {
        detectShadowVerifyCommand,
        resolveShadowTreePath,
        cleanupShadowTree,
        verifyAndLand: (params: VerifyAndLandParams) =>
          verifyAndLand({ ...params, events: params.events ?? kctx.events }),
        verifyAndLandBatch: (params: VerifyAndLandBatchParams) =>
          verifyAndLandBatch({ ...params, events: params.events ?? kctx.events }),
      })
    },
  }
}
