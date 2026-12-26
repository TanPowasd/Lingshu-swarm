/**
 * Human-in-the-loop worker approval gate (`approval/request` guard hook + RPC bridge).
 *
 * All DSH `approval/request` bindings route strictly through `DshHookGateway` at
 * `phase: 'guard'` (FIFO `{ prepend: true }`), ensuring `origin: 'side'` workers never
 * collide with host global UI handlers and fail closed to `'rejected'` after countdown.
 *
 * @module dsh-swarm/modules/human-loop/approvals
 */

import type { Context } from '@deepseek-ai/cordis'
import type { DshHookGateway, Disposer, ScopeId } from '../../kernel/index.js'
import type {
  ApprovalDecision,
  DshSwarmConfig,
  ResolveApprovalReply,
} from '../../protocol/index.js'
import type {
  LiveTelemetryHub,
  PendingApprovalRecord,
} from '../telemetry-sse/index.js'

export interface WorkerApprovalHookOptions {
  readonly hooks: DshHookGateway
  readonly ctx: Context
  readonly workerCtx: Context
  readonly rootSessionId: string
  readonly memberName: string
  readonly scope: ScopeId
  readonly getConfig: () => DshSwarmConfig
}

/** Bridge interactive approval requests (`resolveApproval` RPC) and `approval/request` guard hooks. */
export class HumanApprovalBridge {
  constructor(private readonly telemetry: LiveTelemetryHub) {}

  /** Bind a scoped `approval/request` guard hook onto a worker's `Context`. */
  attachWorkerApprovalHook(options: WorkerApprovalHookOptions): Disposer {
    return options.hooks.on('approval/request', async (req) => {
      const isHeadless = options.ctx.get('appExit') !== undefined && options.ctx.get('webServer') === undefined
      const cfg = options.getConfig()
      const handle = this.telemetry.requestApproval(options.rootSessionId, {
        member: options.memberName,
        toolName: req.toolName,
        summary: req.reason ?? `@${options.memberName} 请求执行 ${req.toolName}`,
        timeoutMs: cfg.approvalTimeoutMs,
        headless: isHeadless,
        signal: req.signal,
      })
      const decision = await handle.promise
      return decision === 'allow' ? 'allowed-once' : 'rejected'
    }, {
      phase: 'guard',
      target: options.workerCtx,
      scope: options.scope,
      label: `human-loop:approval:${options.memberName}`,
    })
  }

  /** Resolve a pending worker approval from `/dsh-swarm` `resolveApproval` RPC. */
  resolveApproval(sessionId: string, approvalId: string, decision: ApprovalDecision): ResolveApprovalReply {
    const resolved = this.telemetry.resolveApproval(sessionId, approvalId, decision)
    return {
      ok: true,
      approvalId,
      decision,
      resolved,
    }
  }

  /** List currently pending approvals for `sessionId`. */
  listPendingApprovals(sessionId: string): readonly PendingApprovalRecord[] {
    return this.telemetry.getPendingApprovals(sessionId)
  }
}
