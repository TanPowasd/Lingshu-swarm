/**
 * Multiplexed HTTP Server-Sent Events (SSE) telemetry route handler (`GET /api/dsh-swarm/events`).
 *
 * Security & lifecycle invariants:
 * - Strict `auth: 'required'` + `peer?.principal?.kind === 'owner'` + non-aborted signal.
 * - Root-session-only check (`session.header.origin !== undefined` returns `403`).
 * - Max 32 concurrent SSE connections (`429` backpressure).
 * - Immediate initial memory snapshot frame + 500ms coalesced frames + 15s keepalive heartbeat.
 * - Node 24 HTTP `onReqClose` check (`!req.complete || req.aborted || req.socket?.destroyed === true`)
 *   so closing `req` stream after GET headers never prematurely tears down live SSE streams.
 *
 * @module dsh-swarm/modules/telemetry-sse/sse
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Session } from '@deepseek-ai/dsh-session'
import { TELEMETRY_SSE_ROUTE, type LiveTelemetryFrame } from '../../protocol/index.js'
import type { LiveTelemetryHub } from './hub.js'

export const MAX_SSE_CONNECTIONS = 32

export interface WebServerPeerLike {
  readonly principal?: { readonly kind?: string }
  readonly signal?: AbortSignal
}

export interface WebServerRouteRegistrar {
  register?: (route: {
    kind: 'exact'
    path: string
    auth?: 'required'
    handler: (
      req: IncomingMessage,
      res: ServerResponse,
      peer?: WebServerPeerLike,
    ) => void | Promise<void>
  }) => () => void
}

export interface TelemetrySseDeps {
  readonly telemetry: LiveTelemetryHub
  readonly resolveSession: (sessionId: string) => { readonly session: Session | undefined }
  readonly withPersistedMetricsFallback?: (
    frame: LiveTelemetryFrame,
    session: Session | undefined,
  ) => LiveTelemetryFrame
}

function sendJsonError(res: ServerResponse, status: number, message: string): void {
  if (res.headersSent) return
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify({ error: message }))
}

/** Register `GET /api/dsh-swarm/events?sessionId=...` with deterministic cleanup on teardown. */
export function registerTelemetrySseRoute(
  webServer: WebServerRouteRegistrar,
  deps: TelemetrySseDeps,
): () => void {
  if (typeof webServer.register !== 'function') {
    return () => {}
  }

  const activeSseCleanups = new Set<() => void>()
  const formatFrame = deps.withPersistedMetricsFallback ?? ((frame: LiveTelemetryFrame) => frame)

  const disposeRoute = webServer.register({
    kind: 'exact',
    path: TELEMETRY_SSE_ROUTE,
    auth: 'required',
    handler(req, res, peer) {
      if (peer?.principal?.kind !== 'owner' || peer?.signal?.aborted) {
        sendJsonError(res, 403, 'FORBIDDEN')
        return
      }
      if (req.method !== 'GET') {
        res.writeHead(405, { allow: 'GET', 'x-content-type-options': 'nosniff' })
        res.end()
        return
      }
      if (activeSseCleanups.size >= MAX_SSE_CONNECTIONS) {
        sendJsonError(res, 429, 'Too many active telemetry SSE streams')
        return
      }

      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
      const sessionIdStr = (reqUrl.searchParams.get('sessionId') ?? '').trim()
      if (!sessionIdStr || sessionIdStr.length > 256) {
        sendJsonError(res, 400, 'Missing or invalid sessionId')
        return
      }

      const { session } = deps.resolveSession(sessionIdStr)
      if (session !== undefined && session.header.origin !== undefined) {
        sendJsonError(res, 403, 'Telemetry stream is restricted to root sessions')
        return
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
        'x-content-type-options': 'nosniff',
      })
      res.flushHeaders?.()
      res.write('retry: 3000\n\n')

      let closed = false
      let unsubscribe: (() => void) | undefined
      let heartbeat: ReturnType<typeof setInterval> | undefined

      const onReqClose = (): void => {
        if (!req.complete || req.aborted || req.socket?.destroyed === true) {
          cleanup()
        }
      }

      const cleanup = (): void => {
        if (closed) return
        closed = true
        activeSseCleanups.delete(cleanup)
        if (heartbeat !== undefined) {
          clearInterval(heartbeat)
          heartbeat = undefined
        }
        unsubscribe?.()
        unsubscribe = undefined
        peer?.signal?.removeEventListener('abort', cleanup)
        req.off('close', onReqClose)
        req.off('aborted', cleanup)
        req.off('error', cleanup)
        res.off('close', cleanup)
        res.off('error', cleanup)
        if (!res.writableEnded && !res.destroyed) {
          try {
            res.end()
          } catch {
            // ignore socket close race
          }
        }
      }

      activeSseCleanups.add(cleanup)
      peer?.signal?.addEventListener('abort', cleanup, { once: true })
      req.on('close', onReqClose)
      req.on('aborted', cleanup)
      req.on('error', cleanup)
      res.on('close', cleanup)
      res.on('error', cleanup)

      unsubscribe = deps.telemetry.subscribe(sessionIdStr, (frame) => {
        if (closed || res.writableEnded || res.destroyed) {
          cleanup()
          return
        }
        try {
          const currentSession = deps.resolveSession(sessionIdStr).session
          const outFrame = formatFrame(frame, currentSession)
          res.write(`id: ${outFrame.seq}\ndata: ${JSON.stringify(outFrame)}\n\n`)
        } catch {
          cleanup()
        }
      })

      heartbeat = setInterval(() => {
        if (closed || res.writableEnded || res.destroyed) {
          cleanup()
          return
        }
        try {
          res.write(': keepalive\n\n')
        } catch {
          cleanup()
        }
      }, 15_000)
      heartbeat.unref?.()
    },
  })

  return () => {
    for (const cleanup of [...activeSseCleanups]) {
      cleanup()
    }
    disposeRoute()
  }
}
