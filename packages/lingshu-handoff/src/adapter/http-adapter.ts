/**
 * Optional Web HTTP transport adapter:
 * - Delegates `GET /api/dsh-swarm/events` SSE telemetry to `modules/telemetry-sse/sse.ts`.
 * - Serves `GET|HEAD /api/dsh-swarm/artifact` under strict `SEC-4` dual-root managed jail
 *   (`rootCwd` + deterministic `nativeWtRoot`), blocking traversal/UNC/ADS/symlinks/`.git`.
 *
 * @module dsh-swarm/adapter/http-adapter
 */

import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { extname, isAbsolute, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import {
  registerTelemetrySseRoute,
  type LiveTelemetryHub,
  type WebServerRouteRegistrar,
} from '../modules/telemetry-sse/index.js'
import { resolveManagedWorktreeRoots } from '../modules/workspace/index.js'
import { ARTIFACT_ROUTE, type LiveTelemetryFrame } from '../protocol/index.js'

const ARTIFACT_MIME: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

const MAX_ARTIFACT_BYTES = 20 * 1024 * 1024

function sendError(res: ServerResponse, status: number, message: string): void {
  if (res.headersSent) return
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify({ error: message }))
}

function normalizePathCmp(p: string): string {
  let s = p.replace(/^\\\\\?\\/, '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (process.platform === 'linux') {
    s = s.replace(/^\/mnt\/([A-Z])(\/|$)/, (_m, d: string, tail: string) => `/mnt/${d.toLowerCase()}${tail}`)
  }
  return process.platform === 'win32' ? s.toLowerCase() : s
}

function isInsideDir(filePath: string, rootDir: string): boolean {
  const f = normalizePathCmp(filePath)
  const r = normalizePathCmp(rootDir)
  return f === r || f.startsWith(`${r}/`)
}

function isUnsafeRawPath(raw: string): boolean {
  if (raw.includes('\0')) return true
  const stripped = raw.replace(/^(?:\\\\\?\\|\/\/\?\/)(?=[A-Za-z]:[\\/])/, '')
  if (stripped.startsWith('\\\\') || stripped.startsWith('//')) return true
  if (stripped.replace(/\\/g, '/').split('/').includes('..')) return true
  const afterDrive = /^[A-Za-z]:/.test(stripped) ? stripped.slice(2) : stripped
  return afterDrive.includes(':')
}

function normalizeWslDrivePath(raw: string): string {
  if (process.platform !== 'linux') return raw
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(raw)
  if (m === null) return raw
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`
}

function isForbiddenInternalPath(normPath: string): boolean {
  return (
    normPath.includes('/.git/')
    || normPath.endsWith('/.git')
    || normPath.includes('/.dsh-swarm/.wt-untracked-')
    || normPath.includes('/.dsh-swarm/.wt-base-')
    || normPath.includes('/.dsh-swarm/rollbacks/')
  )
}

export interface HttpAdapterDeps {
  readonly telemetry: LiveTelemetryHub
  readonly resolveSession: (sessionId: string) => { readonly session: Session | undefined }
  readonly withPersistedMetricsFallback: (
    frame: LiveTelemetryFrame,
    session: Session | undefined,
  ) => LiveTelemetryFrame
}

/** Register optional SSE & Dual-Root SEC-4 Artifact Web routes whenever `webServer` is present. */
export function registerSwarmHttpRoutes(ctx: Context, deps: HttpAdapterDeps): () => void {
  const scope = ctx.inject(['webServer'], (webCtx) => {
    const webServer = (webCtx as unknown as { webServer?: WebServerRouteRegistrar }).webServer
    if (typeof webServer?.register !== 'function') return

    webCtx.effect(
      () => registerTelemetrySseRoute(webServer, deps),
      'dsh-swarm: /api/dsh-swarm/events SSE route',
    )

    webCtx.effect(() => webServer.register!({
      kind: 'exact',
      path: ARTIFACT_ROUTE,
      auth: 'required',
      async handler(req, res, peer) {
        try {
          if (peer?.principal?.kind !== 'owner') {
            sendError(res, 403, 'FORBIDDEN')
            return
          }
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { allow: 'GET, HEAD', 'x-content-type-options': 'nosniff' })
            res.end()
            return
          }

          const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
          const sessionIdStr = reqUrl.searchParams.get('sessionId') ?? ''
          const rawPath = reqUrl.searchParams.get('path') ?? ''
          if (!sessionIdStr || !rawPath || sessionIdStr.length > 256) {
            sendError(res, 400, 'Missing or invalid sessionId or path')
            return
          }

          const { session } = deps.resolveSession(sessionIdStr)
          const rootCwd = session?.header.cwd
          if (session === undefined || !rootCwd) {
            sendError(res, 404, 'Session or workspace not found')
            return
          }

          const trimmedRaw = rawPath.trim()
          if (!trimmedRaw || isUnsafeRawPath(trimmedRaw)) {
            sendError(res, 403, 'Artifact path escapes session workspace jail')
            return
          }

          if (process.platform !== 'win32' && trimmedRaw.includes('\\') && !/^[A-Za-z]:\\/.test(trimmedRaw)) {
            sendError(res, 403, 'Artifact path contains disallowed backslash characters')
            return
          }

          const cleanRaw = normalizeWslDrivePath(trimmedRaw)
          const rawExt = extname(cleanRaw).toLowerCase()
          if (!Object.hasOwn(ARTIFACT_MIME, rawExt)) {
            sendError(res, 403, 'Artifact extension is not allowed')
            return
          }

          const managedRoots = resolveManagedWorktreeRoots(rootCwd)
          const candidateRoots = [managedRoots.rootCwd]
          if (managedRoots.nativeWtRoot !== null) candidateRoots.push(managedRoots.nativeWtRoot)

          const candidatePath = isAbsolute(cleanRaw)
            ? resolve(cleanRaw)
            : resolve(managedRoots.rootCwd, cleanRaw)
          if (!candidateRoots.some(r => isInsideDir(candidatePath, r))) {
            sendError(res, 403, 'Artifact path escapes session workspace jail')
            return
          }
          if (isForbiddenInternalPath(normalizePathCmp(candidatePath))) {
            sendError(res, 403, 'Access to internal git/manifest files is forbidden')
            return
          }
          if (!existsSync(candidatePath)) {
            sendError(res, 404, 'Artifact not found')
            return
          }

          const canonicalRoots: string[] = []
          for (const root of candidateRoots) {
            try {
              if (existsSync(root)) canonicalRoots.push(realpathSync.native(root))
            } catch {
              // ignore unreadable root
            }
          }

          let realFile: string
          try {
            void lstatSync(candidatePath)
            realFile = realpathSync.native(candidatePath)
            const st = statSync(realFile)
            if (!st.isFile()) {
              sendError(res, 404, 'Artifact is not a regular file')
              return
            }
            if (st.size > MAX_ARTIFACT_BYTES) {
              sendError(res, 413, 'Artifact exceeds 20 MiB limit')
              return
            }
          } catch {
            sendError(res, 404, 'Artifact unreadable')
            return
          }

          const realExt = extname(realFile).toLowerCase()
          if (!Object.hasOwn(ARTIFACT_MIME, realExt)) {
            sendError(res, 403, 'Resolved artifact extension is not allowed')
            return
          }
          const mime = ARTIFACT_MIME[realExt]

          if (isForbiddenInternalPath(normalizePathCmp(realFile))) {
            sendError(res, 403, 'Access to internal git/manifest files is forbidden')
            return
          }
          if (!canonicalRoots.some(r => isInsideDir(realFile, r))) {
            sendError(res, 403, 'Artifact path escapes session workspace jail')
            return
          }

          const buf = await readFile(realFile)
          const headers: Record<string, string> = {
            'content-type': mime,
            'content-length': String(buf.byteLength),
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
          }
          if (realExt === '.svg') {
            headers['content-security-policy'] = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; sandbox"
          }
          res.writeHead(200, headers)
          res.end(req.method === 'HEAD' ? undefined : buf)
        } catch {
          sendError(res, 400, 'Bad artifact request')
        }
      },
    }), 'dsh-swarm: /api/dsh-swarm/artifact route')
  })

  return () => {
    void scope.dispose()
  }
}
