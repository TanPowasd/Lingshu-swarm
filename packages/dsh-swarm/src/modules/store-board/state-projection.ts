/**
 * Pure synchronous event-sourced delta & full projection fold (`dshSwarm`, `summary: false`, 60 latest posts).
 *
 * @module dsh-swarm/modules/store-board/state-projection
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition, ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import {
  BOARD_RECORD_TYPE,
  BOARD_WIRE_LIMIT,
  DELTA_RECORD_TYPE,
  PROJECTION_KEY,
  ROSTER_RECORD_TYPE,
  boardRecordSchema,
  mergePlanTasks,
  rosterSnapshotRecordSchema,
  swarmDeltaRecordSchema,
  swarmStateViewSchema,
  type RollbackEntry,
  type RosterMember,
  type RosterMemberPatch,
  type SwarmDeltaRecord,
  type SwarmMetrics,
  type SwarmMetricsDelta,
  type SwarmStateView,
} from '../../protocol/index.js'

export function applyMetricsDelta(metrics: SwarmMetrics, delta?: SwarmMetricsDelta): SwarmMetrics {
  if (delta === undefined) return metrics
  return {
    ...metrics,
    turnsUsed: Math.max(0, metrics.turnsUsed + (delta.turnsUsed ?? 0)),
    boostEscalations: Math.max(0, metrics.boostEscalations + (delta.boostEscalations ?? 0)),
    failovers: Math.max(0, metrics.failovers + (delta.failovers ?? 0)),
    stallNudges: Math.max(0, metrics.stallNudges + (delta.stallNudges ?? 0)),
  }
}

export function applyMemberPatchFields(
  member: RosterMember,
  patch: RosterMemberPatch,
  ts: number,
): RosterMember {
  const next: RosterMember = {
    ...member,
    ...(patch.state !== undefined ? { state: patch.state } : {}),
    ...(patch.tier !== undefined ? { tier: patch.tier } : {}),
    ...(patch.model !== undefined ? { model: patch.model } : {}),
    ...(patch.boostEffective !== undefined ? { boostEffective: patch.boostEffective } : {}),
    ...(patch.agentRuntime !== undefined ? { agentRuntime: patch.agentRuntime } : {}),
    ...(patch.agentEnv !== undefined ? { agentEnv: patch.agentEnv } : {}),
    ...(patch.externalSessionId !== undefined ? { externalSessionId: patch.externalSessionId } : {}),
    ...(patch.routeProvider !== undefined ? { routeProvider: patch.routeProvider } : {}),
    ...(patch.routeModel !== undefined ? { routeModel: patch.routeModel } : {}),
    ...(patch.stickyRouteKey !== undefined && patch.stickyRouteKey !== '' ? { stickyRouteKey: patch.stickyRouteKey } : {}),
    ...(patch.contextMode !== undefined ? { contextMode: patch.contextMode } : {}),
    ...(patch.wakeMode !== undefined ? { wakeMode: patch.wakeMode } : {}),
    ...(patch.waitSince !== undefined ? { waitSince: patch.waitSince } : {}),
    ...(patch.lastPostedSeq !== undefined ? { lastPostedSeq: patch.lastPostedSeq } : {}),
    ...(patch.landed !== undefined ? { landed: patch.landed } : {}),
    ...(patch.lastLandId !== undefined ? { lastLandId: patch.lastLandId } : {}),
    ...(patch.killReason !== undefined ? { killReason: patch.killReason } : {}),
    ...(patch.ownedPaths !== undefined ? { ownedPaths: [...patch.ownedPaths] } : {}),
    ...(patch.workspaceMode !== undefined ? { workspaceMode: patch.workspaceMode } : {}),
    ...(patch.workspacePath !== undefined ? { workspacePath: patch.workspacePath } : {}),
    ...(patch.baseSha !== undefined ? { baseSha: patch.baseSha } : {}),
    updatedAt: ts,
  }
  if (patch.stickyRouteKey === '') {
    const { stickyRouteKey: _cleared, ...withoutSticky } = next
    return withoutSticky
  }
  return next
}

export function markRollbackInEntries(
  entries: readonly RollbackEntry[] | undefined,
  landId: string,
  ts: number,
): { next: RollbackEntry[] | undefined; changed: boolean } {
  if (!entries || entries.length === 0) return { next: entries ? [...entries] : undefined, changed: false }
  let changed = false
  const next = entries.map((e) => {
    if (e.landId !== landId || e.rolledBack === true) return e
    changed = true
    return { ...e, rolledBack: true, rolledBackAt: ts }
  })
  return { next, changed }
}

export type SwarmProjectionState = SwarmStateView | null

const swarmProjectionStateSchema = swarmStateViewSchema.nullable()

function applySwarmDelta(
  state: SwarmProjectionState,
  delta: SwarmDeltaRecord,
): SwarmProjectionState {
  if (state === null || state.handoffId !== delta.handoffId) {
    if (delta.op !== 'status') return state
    return {
      handoffId: delta.handoffId,
      status: delta.status,
      mode: delta.mode ?? 'swarm',
      title: delta.title ?? '',
      objective: delta.objective ?? '',
      members: [],
      plan: [],
      boardHeadSeq: 0,
      truncatedBeforeSeq: 0,
      board: [],
      metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
      updatedAt: delta.ts,
    }
  }

  const nextUpdatedAt = Math.max(state.updatedAt, delta.ts)

  switch (delta.op) {
    case 'status':
      return {
        ...state,
        status: delta.status,
        ...(delta.mode !== undefined ? { mode: delta.mode } : {}),
        ...(delta.title !== undefined ? { title: delta.title } : {}),
        ...(delta.objective !== undefined ? { objective: delta.objective } : {}),
        updatedAt: nextUpdatedAt,
      }

    case 'member_upsert': {
      const targetName = delta.member.name.toLowerCase()
      const idx = state.members.findIndex(m => m.name.toLowerCase() === targetName)
      const nextMembers = idx === -1
        ? [...state.members, delta.member]
        : state.members.map((m, i) => (i === idx ? delta.member : m))
      return {
        ...state,
        members: nextMembers,
        metrics: applyMetricsDelta(state.metrics, delta.metricsDelta),
        updatedAt: nextUpdatedAt,
      }
    }

    case 'member_patch': {
      const targetName = delta.name.toLowerCase()
      const idx = state.members.findIndex(m => m.name.toLowerCase() === targetName)
      if (idx === -1) {
        if (delta.metricsDelta === undefined) return state
        return {
          ...state,
          metrics: applyMetricsDelta(state.metrics, delta.metricsDelta),
          updatedAt: nextUpdatedAt,
        }
      }
      const nextMembers = state.members.map((m, i) =>
        i === idx ? applyMemberPatchFields(m, delta.patch, delta.ts) : m,
      )
      return {
        ...state,
        members: nextMembers,
        metrics: applyMetricsDelta(state.metrics, delta.metricsDelta),
        updatedAt: nextUpdatedAt,
      }
    }

    case 'plan_upsert':
      return {
        ...state,
        plan: mergePlanTasks(state.plan, delta.items, delta.replaceAll === true),
        updatedAt: nextUpdatedAt,
      }

    case 'land_record': {
      const entry = delta.entry
      const targetName = entry.member.toLowerCase()
      const prevHistory = state.landHistory ?? []
      const nextHistory = [...prevHistory, entry]
      const nextMembers = state.members.map((m) => {
        if (m.name.toLowerCase() !== targetName) return m
        return {
          ...m,
          landed: true,
          lastLandId: entry.landId,
          landHistory: [...(m.landHistory ?? []), entry],
          updatedAt: delta.ts,
        }
      })
      return {
        ...state,
        members: nextMembers,
        landHistory: nextHistory,
        updatedAt: nextUpdatedAt,
      }
    }

    case 'land_rollback': {
      const histResult = markRollbackInEntries(state.landHistory, delta.landId, delta.ts)
      const targetName = delta.member?.toLowerCase()
      let anyMemberChanged = false
      const nextMembers = state.members.map((m) => {
        const ownsEntry = (targetName !== undefined && m.name.toLowerCase() === targetName)
          || (m.landHistory?.some(e => e.landId === delta.landId) ?? false)
        if (!ownsEntry) return m
        const memberHist = markRollbackInEntries(m.landHistory, delta.landId, delta.ts)
        const remaining = (memberHist.next ?? []).filter(e => e.rolledBack !== true)
        const nextLanded = remaining.length > 0
        const nextLastLandId = remaining.length > 0 ? remaining[remaining.length - 1].landId : undefined
        const landedChanged = m.landed !== nextLanded || m.lastLandId !== nextLastLandId
        if (!memberHist.changed && !landedChanged) return m
        anyMemberChanged = true
        const updated: RosterMember = {
          ...m,
          landed: nextLanded,
          ...(memberHist.next !== undefined ? { landHistory: memberHist.next } : {}),
          updatedAt: delta.ts,
        }
        if (nextLastLandId !== undefined) updated.lastLandId = nextLastLandId
        else delete updated.lastLandId
        return updated
      })
      if (!histResult.changed && !anyMemberChanged) return state
      return {
        ...state,
        members: nextMembers,
        ...(histResult.next !== undefined ? { landHistory: histResult.next } : {}),
        updatedAt: nextUpdatedAt,
      }
    }

    case 'metrics_sync': {
      const nextMetrics: SwarmMetrics = {
        ...applyMetricsDelta(state.metrics, delta.metricsDelta),
        ...(delta.tokenUsage !== undefined ? { tokenUsage: delta.tokenUsage } : {}),
        ...(delta.cacheHitRate !== undefined ? { cacheHitRate: delta.cacheHitRate } : {}),
        ...(delta.boostShare !== undefined ? { boostShare: delta.boostShare } : {}),
        ...(delta.budgetPct !== undefined ? { budgetPct: delta.budgetPct } : {}),
      }
      return {
        ...state,
        metrics: nextMetrics,
        updatedAt: nextUpdatedAt,
      }
    }

    case 'awaiting_human':
      return {
        ...state,
        awaitingHuman: delta.awaitingHuman,
        updatedAt: nextUpdatedAt,
      }
  }
}

/**
 * Pure synchronous fold over committed session events.
 * Preserves exact `state` reference (`Object.is`) for unrelated or malformed events.
 */
export function applySwarmEvent(
  state: SwarmProjectionState,
  event: SessionEvent,
): SwarmProjectionState {
  const record = pluginRecordOf(event)
  if (record === undefined) return state

  if (record.type === ROSTER_RECORD_TYPE) {
    const parsed = rosterSnapshotRecordSchema.safeParse(record.data)
    if (!parsed.success) return state
    const snap = parsed.data
    const sameHandoff = state !== null && state.handoffId === snap.handoffId
    const landHistory = snap.landHistory ?? (sameHandoff ? state.landHistory : undefined)
    const awaitingHuman = snap.awaitingHuman !== undefined
      ? snap.awaitingHuman
      : (sameHandoff ? state.awaitingHuman : undefined)
    return {
      handoffId: snap.handoffId,
      status: snap.status,
      mode: snap.mode,
      title: snap.title,
      objective: snap.objective,
      members: snap.members,
      plan: snap.plan,
      boardHeadSeq: sameHandoff ? state.boardHeadSeq : 0,
      truncatedBeforeSeq: sameHandoff ? state.truncatedBeforeSeq : 0,
      board: sameHandoff ? state.board : [],
      metrics: snap.metrics,
      ...(landHistory !== undefined ? { landHistory } : {}),
      ...(awaitingHuman !== undefined ? { awaitingHuman } : {}),
      updatedAt: snap.updatedAt,
    }
  }

  if (record.type === DELTA_RECORD_TYPE) {
    const parsed = swarmDeltaRecordSchema.safeParse(record.data)
    if (!parsed.success) return state
    return applySwarmDelta(state, parsed.data)
  }

  if (record.type === BOARD_RECORD_TYPE) {
    const parsed = boardRecordSchema.safeParse(record.data)
    if (!parsed.success) return state
    const post = parsed.data
    if (state === null || state.handoffId !== post.handoffId) {
      return {
        handoffId: post.handoffId,
        status: 'active',
        mode: 'swarm',
        title: '',
        objective: '',
        members: [],
        plan: [],
        boardHeadSeq: post.seq,
        truncatedBeforeSeq: 0,
        board: [post],
        metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
        updatedAt: post.ts,
      }
    }
    const nextBoard = state.board.length >= BOARD_WIRE_LIMIT
      ? [...state.board.slice(state.board.length - BOARD_WIRE_LIMIT + 1), post]
      : [...state.board, post]
    const truncatedBeforeSeq = nextBoard.length > 0 && nextBoard[0].seq > 1
      ? nextBoard[0].seq
      : state.truncatedBeforeSeq
    return {
      ...state,
      boardHeadSeq: Math.max(state.boardHeadSeq, post.seq),
      truncatedBeforeSeq,
      board: nextBoard,
      updatedAt: Math.max(state.updatedAt, post.ts),
    }
  }

  return state
}

export const swarmProjectionDefinition = {
  key: PROJECTION_KEY,
  stateVersion: 2,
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
