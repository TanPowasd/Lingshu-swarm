/**
 * `human-loop` SwarmModule barrel (`id: 'human-loop'`, `dependsOn: ['store-board', 'telemetry-sse']`).
 *
 * Unifies worker `approval/request` countdown gates and bidirectional Choice Card
 * question bridging behind `HUMAN_LOOP_TOKEN`.
 *
 * @module dsh-swarm/modules/human-loop
 */

import {
  createServiceToken,
  type SwarmKernelContext,
  type SwarmModule,
} from '../../kernel/index.js'
import { TELEMETRY_TOKEN } from '../telemetry-sse/index.js'
import { HumanApprovalBridge, type WorkerApprovalHookOptions } from './approvals.js'
import {
  HumanQuestionBridge,
  extractQuestionSummary,
  isPendingQuestionResult,
  isTimedOutQuestionError,
} from './questions.js'

export { HumanApprovalBridge, type WorkerApprovalHookOptions }
export {
  HumanQuestionBridge,
  extractQuestionSummary,
  isPendingQuestionResult,
  isTimedOutQuestionError,
}

export interface HumanLoopService {
  readonly approvals: HumanApprovalBridge
  readonly questions: HumanQuestionBridge
}

export const HUMAN_LOOP_TOKEN = createServiceToken<HumanLoopService>('swarm.humanLoop')

/** Create the kernel-managed `human-loop` module. */
export function createHumanLoopModule(): SwarmModule {
  let service: HumanLoopService | null = null

  return {
    id: 'human-loop',
    dependsOn: ['store-board', 'telemetry-sse'],
    description: 'Worker approval guard hooks and bidirectional Choice Cards question bridge',
    setup(kctx: SwarmKernelContext): void {
      const telemetry = kctx.require(TELEMETRY_TOKEN)
      const approvals = new HumanApprovalBridge(telemetry)
      const questions = new HumanQuestionBridge(telemetry)
      service = { approvals, questions }
      kctx.provide(HUMAN_LOOP_TOKEN, service)

      kctx.events.on('scope:disposed', (ev) => {
        if (ev.scope.startsWith('session:')) {
          const sid = ev.scope.slice('session:'.length)
          if (sid) questions.clearSession(sid)
        }
      }, { phase: 'bridge', scope: kctx.scope, label: 'human-loop:scope-cleanup' })

      kctx.onDispose(() => {
        questions.disposeAll()
        service = null
      })
    },
    dispose(): void {
      service?.questions.disposeAll()
      service = null
    },
  }
}
