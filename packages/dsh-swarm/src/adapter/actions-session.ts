/**
 * Unified `ActionRegistry` handlers for session lifecycle, telemetry snapshots,
 * board pagination, and report export (`getState`, `getTelemetry`, `pause`, `resume`,
 * `cancel`, `postHumanMessage`, `getBoardPage`, `exportReport`).
 *
 * Also provides shared wire payload sanitization & `ActionDeps` contracts.
 *
 * @module dsh-swarm/adapter/actions-session
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import {
  SwarmActionError,
  type ActionRegistry,
  type Disposer,
  type ScopeId,
} from '../kernel/index.js'
import type { AutoDispatchService } from '../modules/auto-dispatch/index.js'
import type { HumanLoopService } from '../modules/human-loop/index.js'
import type { SwarmSessionManager } from '../modules/orchestrator/index.js'
import type { SystemLoadMonitor } from '../modules/proc/index.js'
import type { SwarmRouter } from '../modules/router/index.js'
import type { SwarmBoardRuntime, SwarmStore } from '../modules/store-board/index.js'
import type { LiveTelemetryHub } from '../modules/telemetry-sse/index.js'
import type { SwarmWorktreeManager } from '../modules/workspace/index.js'
import type {
  DshSwarmConfig,
  LandResult,
  LiveTelemetryFrame,
  MemberRole,
  RollbackLandResult,
  RosterMember,
  SwarmStateView,
} from '../protocol/index.js'
import { renderMarkdownExport } from './command-adapter.js'
import type { EnvironmentProbeCache } from './env-probes.js'

export interface ResolvedSessionRef {
  readonly sid: SessionId
  readonly liveAgent: Agent | undefined
  readonly session: Session | undefined
}

export interface ActionLifecycleController {
  pauseHandoff(rootAgent: Agent, reason?: string): Promise<SwarmStateView | null>
  resumeHandoff(rootAgent: Agent, note?: string): Promise<SwarmStateView | null>
  cancelHandoff(rootAgent: Agent, reason?: string): Promise<SwarmStateView | null>
  landMemberUnified(params: {
    rootAgent: Agent
    member: RosterMember
    includeFiles?: readonly string[]
    skipVerify?: boolean
    author: string
    authorRole: MemberRole | 'human'
  }): Promise<LandResult>
  unlandByIdUnified(targetSession: Session, landId: string, author?: string): Promise<RollbackLandResult>
}

export interface SwarmActionDeps {
  readonly ctx: Context
  readonly scope: ScopeId
  readonly getConfig: () => DshSwarmConfig
  readonly store: SwarmStore
  readonly board: SwarmBoardRuntime
  readonly worktrees: SwarmWorktreeManager
  readonly sessions: SwarmSessionManager
  readonly router: SwarmRouter
  readonly telemetry: LiveTelemetryHub
  readonly loadMonitor: SystemLoadMonitor
  readonly humanLoop: HumanLoopService
  readonly autoDispatch: AutoDispatchService
  readonly envProbes: EnvironmentProbeCache
  readonly lifecycle: ActionLifecycleController
  readonly resolveSession: (sessionId: string) => ResolvedSessionRef
  readonly withPersistedMetricsFallback: (
    frame: LiveTelemetryFrame,
    session: Session | undefined,
  ) => LiveTelemetryFrame
}

// ---------------------------------------------------------------------------
// Shared Payload Parsers & Guards
// ---------------------------------------------------------------------------

export function asPayloadRecord(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
}

export function parseSessionIdOpt(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 256) return null
  return trimmed
}

export function requireSessionId(raw: unknown): string {
  const sid = parseSessionIdOpt(raw)
  if (sid === null) {
    throw SwarmActionError.badRequest('sessionId 必须为非空字符串（<=256 字符）')
  }
  return sid
}

export function requireWorkerName(raw: unknown, field = 'workerName'): string {
  if (typeof raw !== 'string') {
    throw SwarmActionError.badRequest(`${field} 必须为非空字符串`)
  }
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed || trimmed.length > 64) {
    throw SwarmActionError.badRequest(`${field} 必须为非空字符串`)
  }
  return trimmed
}

export function parseOptionalWorkerName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed || trimmed.length > 64) return undefined
  return trimmed
}

export function capText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  return trimmed.slice(0, maxLen)
}

export function parseStringArrayOpt(raw: unknown, field = 'includeFiles'): readonly string[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || raw.length > 500) {
    throw SwarmActionError.badRequest(`${field} 必须为长度 <= 500 的非空字符串数组`)
  }
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw SwarmActionError.badRequest(`${field} 元素必须为字符串`)
    }
    const trimmed = item.trim()
    if (!trimmed || trimmed.length > 1_024) {
      throw SwarmActionError.badRequest(`${field} 元素必须为非空且 <= 1024 字符的字符串`)
    }
    out.push(trimmed)
  }
  return out
}

export function requireLiveRootAgent(deps: SwarmActionDeps, sessionId: string, actionLabel: string): Agent {
  const { liveAgent } = deps.resolveSession(sessionId)
  if (liveAgent === undefined) {
    throw SwarmActionError.notFound('根会话未在线')
  }
  if (liveAgent.session.header.origin !== undefined) {
    throw SwarmActionError.badRequest(`仅允许对根会话调用 ${actionLabel}`)
  }
  return liveAgent
}

export function requireRootSession(deps: SwarmActionDeps, sessionId: string, actionLabel: string): {
  readonly liveAgent: Agent | undefined
  readonly session: Session
} {
  const { liveAgent, session } = deps.resolveSession(sessionId)
  const target = liveAgent?.session ?? session
  if (target === undefined) {
    throw SwarmActionError.notFound('会话未找到')
  }
  if (target.header.origin !== undefined) {
    throw SwarmActionError.badRequest(`仅允许对根会话调用 ${actionLabel}`)
  }
  return { liveAgent, session: target }
}

// ---------------------------------------------------------------------------
// Session & Board Action Registration (8 RPCs)
// ---------------------------------------------------------------------------

export function registerSessionActions(actions: ActionRegistry, deps: SwarmActionDeps): Disposer[] {
  const disposers: Disposer[] = []
  const regOpts = { scope: deps.scope }

  disposers.push(actions.define({
    name: 'session.getState',
    auth: 'owner',
    bindings: { rpc: 'getState' },
    handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const { session } = deps.resolveSession(sessionId)
      return { state: session ? deps.store.getState(session) : null }
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'session.getTelemetry',
    auth: 'owner',
    bindings: { rpc: 'getTelemetry' },
    handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const { session } = deps.resolveSession(sessionId)
      if (session !== undefined && session.header.origin !== undefined) {
        throw SwarmActionError.badRequest('仅允许对根会话调用 getTelemetry')
      }
      return { frame: deps.withPersistedMetricsFallback(deps.telemetry.getSnapshot(sessionId), session) }
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'session.pause',
    auth: 'owner',
    bindings: { rpc: 'pause' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'pause')
      const state = await deps.lifecycle.pauseHandoff(liveAgent, capText(args.reason, 4_096))
      return { state }
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'session.resume',
    auth: 'owner',
    bindings: { rpc: 'resume' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'resume')
      const state = await deps.lifecycle.resumeHandoff(liveAgent, capText(args.note, 4_096))
      return { state }
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'session.cancel',
    auth: 'owner',
    bindings: { rpc: 'cancel' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'cancel')
      const state = await deps.lifecycle.cancelHandoff(liveAgent, capText(args.reason, 4_096))
      return { state }
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'board.postHumanMessage',
    auth: 'owner',
    bindings: { rpc: 'postHumanMessage' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      if (typeof args.text !== 'string' || args.text.trim().length === 0) {
        throw SwarmActionError.badRequest('text 必须为非空字符串')
      }
      if (args.text.length > 32_768) {
        throw SwarmActionError.badRequest('text 长度超出 32768 字符上限')
      }
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'postHumanMessage')
      const channel = capText(args.channel, 64)
      const res = await deps.board.postMessage(liveAgent, {
        author: 'human',
        authorRole: 'human',
        text: args.text,
        ...(channel ? { channel } : {}),
      })
      return {
        seq: res.record.seq,
        woke: res.woke,
        state: deps.store.getState(liveAgent.session),
      }
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'board.getPage',
    auth: 'owner',
    bindings: { rpc: 'getBoardPage' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const { session } = deps.resolveSession(sessionId)
      if (session === undefined) {
        return { posts: [], hasMore: false }
      }
      const safeBefore = typeof args.beforeSeq === 'number' && Number.isFinite(args.beforeSeq)
        ? Math.trunc(args.beforeSeq)
        : undefined
      const safeLimit = typeof args.limit === 'number' && Number.isFinite(args.limit)
        ? Math.trunc(args.limit)
        : undefined
      return await deps.store.getBoardPage(session, safeBefore, safeLimit)
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'session.exportReport',
    auth: 'owner',
    bindings: { rpc: 'exportReport' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const { liveAgent, session } = deps.resolveSession(sessionId)
      const targetSession = liveAgent?.session ?? session
      if (targetSession === undefined) {
        throw SwarmActionError.notFound('会话未找到')
      }
      const st = deps.store.getState(targetSession)
      if (st === null) {
        throw SwarmActionError.notFound('当前会话没有 /handoff 协作记录')
      }
      const posts = await deps.store.readAllBoardPosts(targetSession, st.handoffId)
      return {
        markdown: renderMarkdownExport(st, posts),
        handoffId: st.handoffId,
        title: st.title,
      }
    },
  }, regOpts))

  return disposers
}
