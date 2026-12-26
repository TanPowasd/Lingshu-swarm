/**
 * Lightweight summary projection fold (`dshSwarmSummary`, `summary: true`, ~200B).
 * Ignores board chatter (`Object.is` reference-stable) so session lists stay silent.
 *
 * @module dsh-swarm/modules/store-board/summary-projection
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition, ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { z } from 'zod'
import {
  DELTA_RECORD_TYPE,
  EMPTY_TOKEN_TOTALS,
  ROSTER_RECORD_TYPE,
  SUMMARY_PROJECTION_KEY,
  awaitingHumanSchema,
  handoffModeSchema,
  handoffStatusSchema,
  memberRoleSchema,
  memberStateSchema,
  rosterSnapshotRecordSchema,
  swarmDeltaRecordSchema,
  swarmSummaryViewSchema,
  taskStatusSchema,
  tokenTotalsSchema,
  workspaceModeSchema,
  type AwaitingHumanState,
  type HandoffMode,
  type HandoffStatus,
  type SwarmSummaryView,
  type TokenTotals,
} from '../../protocol/index.js'

const summaryMemberMetaSchema = z.object({
  role: memberRoleSchema,
  state: memberStateSchema,
  workspaceMode: workspaceModeSchema,
  treeOwner: z.string().optional(),
  landed: z.boolean(),
  activeLandIds: z.array(z.string()),
})

const swarmSummaryInternalSchema = z.object({
  handoffId: z.string().min(1),
  status: handoffStatusSchema,
  mode: handoffModeSchema,
  title: z.string(),
  members: z.record(z.string(), summaryMemberMetaSchema),
  plan: z.record(z.string(), taskStatusSchema),
  awaitingHuman: awaitingHumanSchema.nullable(),
  tokenTotals: tokenTotalsSchema,
  budgetPct: z.number().nonnegative(),
  updatedAt: z.number(),
  view: swarmSummaryViewSchema,
}).nullable()

export type SwarmSummaryInternalState = z.infer<typeof swarmSummaryInternalSchema>

function buildSummaryViewFromInternal(
  handoffId: string,
  status: HandoffStatus,
  mode: HandoffMode,
  title: string,
  members: Record<string, z.infer<typeof summaryMemberMetaSchema>>,
  plan: Record<string, z.infer<typeof taskStatusSchema>>,
  awaitingHuman: AwaitingHumanState | null,
  tokenTotals: TokenTotals,
  budgetPct: number,
  updatedAt: number,
): SwarmSummaryView {
  let activeCount = 0
  let waitingCount = 0
  const unlanded = new Set<string>()
  for (const [name, m] of Object.entries(members)) {
    if (m.state === 'killed') continue
    if (m.state === 'working') activeCount += 1
    else if (m.state === 'waiting') waitingCount += 1
    if (m.role !== 'coordinator' && m.workspaceMode === 'tree' && !m.landed) {
      unlanded.add(m.treeOwner ?? name)
    }
  }
  let blockedCount = 0
  let doneTasks = 0
  const planValues = Object.values(plan)
  for (const st of planValues) {
    if (st === 'blocked') blockedCount += 1
    if (st === 'done') doneTasks += 1
  }
  return {
    handoffId,
    status,
    mode,
    title,
    activeCount,
    waitingCount,
    blockedCount,
    unlandedCount: unlanded.size,
    doneTasks,
    totalTasks: planValues.length,
    awaitingHuman,
    tokenTotals,
    budgetPct,
    updatedAt,
  }
}

export function applySwarmSummaryEvent(
  state: SwarmSummaryInternalState,
  event: SessionEvent,
): SwarmSummaryInternalState {
  const record = pluginRecordOf(event)
  if (record === undefined) return state

  if (record.type === ROSTER_RECORD_TYPE) {
    const parsed = rosterSnapshotRecordSchema.safeParse(record.data)
    if (!parsed.success) return state
    const snap = parsed.data
    const sameHandoff = state !== null && state.handoffId === snap.handoffId
    const members: Record<string, z.infer<typeof summaryMemberMetaSchema>> = {}
    for (const m of snap.members) {
      members[m.name.toLowerCase()] = {
        role: m.role,
        state: m.state,
        workspaceMode: m.workspaceMode,
        treeOwner: m.treeOwner,
        landed: m.landed === true,
        activeLandIds: (m.landHistory ?? []).filter(e => e.rolledBack !== true).map(e => e.landId),
      }
    }
    const plan: Record<string, z.infer<typeof taskStatusSchema>> = {}
    for (const t of snap.plan) plan[t.id] = t.status
    const awaitingHuman = snap.awaitingHuman !== undefined
      ? snap.awaitingHuman
      : (sameHandoff ? state.awaitingHuman : null)
    const tokenTotals = snap.metrics.tokenUsage ?? (sameHandoff ? state.tokenTotals : { ...EMPTY_TOKEN_TOTALS })
    const budgetPct = snap.metrics.budgetPct ?? (sameHandoff ? state.budgetPct : 0)
    const view = buildSummaryViewFromInternal(
      snap.handoffId, snap.status, snap.mode, snap.title, members, plan, awaitingHuman, tokenTotals, budgetPct, snap.updatedAt,
    )
    return {
      handoffId: snap.handoffId, status: snap.status, mode: snap.mode, title: snap.title,
      members, plan, awaitingHuman, tokenTotals, budgetPct, updatedAt: snap.updatedAt, view,
    }
  }

  if (record.type === DELTA_RECORD_TYPE) {
    const parsed = swarmDeltaRecordSchema.safeParse(record.data)
    if (!parsed.success) return state
    const delta = parsed.data
    if (delta.op === 'notebook_check') return state
    if (state && state.handoffId !== delta.handoffId) return state
    if (state === null) {
      if (delta.op !== 'status') return state
      const mode = delta.mode ?? 'swarm'
      const title = delta.title ?? ''
      const tokenTotals = { ...EMPTY_TOKEN_TOTALS }
      const view = buildSummaryViewFromInternal(
        delta.handoffId, delta.status, mode, title, {}, {}, null, tokenTotals, 0, delta.ts,
      )
      return {
        handoffId: delta.handoffId, status: delta.status, mode, title,
        members: {}, plan: {}, awaitingHuman: null, tokenTotals, budgetPct: 0, updatedAt: delta.ts, view,
      }
    }

    let status = state.status
    let mode = state.mode
    let title = state.title
    let members = state.members
    let plan = state.plan
    let awaitingHuman = state.awaitingHuman
    let tokenTotals = state.tokenTotals
    let budgetPct = state.budgetPct
    const updatedAt = Math.max(state.updatedAt, delta.ts)

    switch (delta.op) {
      case 'status':
        status = delta.status
        if (delta.mode !== undefined) mode = delta.mode
        if (delta.title !== undefined) title = delta.title
        break
      case 'member_upsert': {
        const key = delta.member.name.toLowerCase()
        members = {
          ...members,
          [key]: {
            role: delta.member.role,
            state: delta.member.state,
            workspaceMode: delta.member.workspaceMode,
            treeOwner: delta.member.treeOwner,
            landed: delta.member.landed === true,
            activeLandIds: (delta.member.landHistory ?? []).filter(e => e.rolledBack !== true).map(e => e.landId),
          },
        }
        break
      }
      case 'member_patch': {
        const key = delta.name.toLowerCase()
        const prev = members[key]
        if (prev === undefined) return state
        const nextState = delta.patch.state ?? prev.state
        const nextMode = delta.patch.workspaceMode ?? prev.workspaceMode
        const nextLanded = delta.patch.landed ?? prev.landed
        if (nextState === prev.state && nextMode === prev.workspaceMode && nextLanded === prev.landed) {
          return state
        }
        members = { ...members, [key]: { ...prev, state: nextState, workspaceMode: nextMode, landed: nextLanded } }
        break
      }
      case 'plan_upsert': {
        if (delta.replaceAll === true) {
          const nextPlan: Record<string, z.infer<typeof taskStatusSchema>> = {}
          for (const item of delta.items) nextPlan[item.id] = item.status
          plan = nextPlan
        } else {
          let changed = false
          const nextPlan = { ...plan }
          for (const item of delta.items) {
            if (nextPlan[item.id] !== item.status) {
              nextPlan[item.id] = item.status
              changed = true
            }
          }
          if (!changed) return state
          plan = nextPlan
        }
        break
      }
      case 'land_record': {
        const key = delta.entry.member.toLowerCase()
        const prev = members[key]
        if (prev === undefined) return state
        members = { ...members }
        for (const [name, peer] of Object.entries(members)) {
          if ((peer.treeOwner ?? name) !== (prev.treeOwner ?? key)) continue
          members[name] = { ...peer, landed: true, activeLandIds: [...peer.activeLandIds, delta.entry.landId] }
        }
        break
      }
      case 'land_rollback': {
        const nextMembers = { ...members }
        let changed = false
        for (const [key, prev] of Object.entries(members)) {
          if (!prev.activeLandIds.includes(delta.landId) && key !== delta.member?.toLowerCase()) continue
          const remaining = prev.activeLandIds.filter(id => id !== delta.landId)
          const nextLanded = remaining.length > 0
          if (remaining.length === prev.activeLandIds.length && nextLanded === prev.landed) continue
          nextMembers[key] = { ...prev, landed: nextLanded, activeLandIds: remaining }
          changed = true
        }
        if (!changed) return state
        members = nextMembers
        break
      }
      case 'metrics_sync':
        if (delta.tokenUsage === undefined && delta.budgetPct === undefined) return state
        if (delta.tokenUsage !== undefined) tokenTotals = delta.tokenUsage
        if (delta.budgetPct !== undefined) budgetPct = delta.budgetPct
        break
      case 'awaiting_human':
        awaitingHuman = delta.awaitingHuman
        break
    }

    const view = buildSummaryViewFromInternal(
      state.handoffId, status, mode, title, members, plan, awaitingHuman, tokenTotals, budgetPct, updatedAt,
    )
    return {
      handoffId: state.handoffId, status, mode, title,
      members, plan, awaitingHuman, tokenTotals, budgetPct, updatedAt, view,
    }
  }

  return state
}

export const swarmSummaryProjectionDefinition = {
  key: SUMMARY_PROJECTION_KEY,
  stateVersion: 2,
  stateSchema: swarmSummaryInternalSchema,
  init: (): SwarmSummaryInternalState => null,
  apply: applySwarmSummaryEvent,
  wire: {
    summary: true,
    viewSchema: swarmSummaryViewSchema.nullable(),
    view: (state: SwarmSummaryInternalState): SwarmSummaryView | null => state?.view ?? null,
  },
} satisfies ProjectionDefinition<typeof SUMMARY_PROJECTION_KEY, SwarmSummaryInternalState>

export type SwarmSummaryProjectionHandle = ProjectionHandle<SwarmSummaryInternalState>
