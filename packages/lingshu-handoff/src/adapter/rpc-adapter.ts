/**
 * Thin `/dsh-swarm` WebSocket RPC transport adapter.
 *
 * Enforces owner-principal gate upfront and delegates all 27 RPC methods uniformly
 * through `ActionRegistry.invokeRpc(...)` (eliminating the monolithic switch block).
 *
 * @module dsh-swarm/adapter/rpc-adapter
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ActionRegistry } from '../kernel/index.js'
import { RPC_CHANNEL, type SwarmRpcMethod } from '../protocol/index.js'

/** Register `/dsh-swarm` RPC channel whenever `connection` & `webServer` services are ready. */
export function registerSwarmRpcTransport(ctx: Context, actions: ActionRegistry): () => void {
  const scope = ctx.inject(['connection', 'webServer'], (connCtx) => {
    connCtx.connection.rpc.handle(RPC_CHANNEL, async (rawEndpoint, payload, signal, peer) => {
      if (peer?.principal?.kind !== 'owner') {
        return {
          ok: false,
          error: {
            code: 'FORBIDDEN',
            message: '仅允许本机所有者调用 /dsh-swarm RPC',
            details: {},
          },
        }
      }

      const method = rawEndpoint.replace(/^\/?(?:dsh-swarm\/)?/, '') as SwarmRpcMethod
      const rawObj = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>
      const sessionId = typeof rawObj.sessionId === 'string' ? rawObj.sessionId.trim() : undefined

      const res = await actions.invokeRpc(method, rawObj, {
        isOwner: true,
        sessionId,
        signal,
      })
      if (res.ok) {
        return res
      }
      return {
        ok: false,
        error: {
          code: res.error.code,
          message: res.error.message,
          details: res.error.details ?? {},
        },
      }
    })
  })

  return () => {
    void scope.dispose()
  }
}
