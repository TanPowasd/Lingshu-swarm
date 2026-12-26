/**
 * `SwarmStore` wrapper owning both registered `SessionProjection` handles
 * (`dshSwarm` + `dshSwarmSummary`), compact delta writes, restart reconciliation,
 * and async historical board pagination.
 *
 * @module dsh-swarm/modules/store-board/store
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { SwarmEventBus } from '../../kernel/index.js'
import {
  BOARD_RECORD_TYPE,
  applyTaskFailureAttempt,
  boardRecordSchema,
  computeSwarmSummaryView,
  type AwaitingHumanState,
  type BoardMessage,
  type HandoffMode,
  type HandoffStatus,
  type PlanTask,
  type RollbackEntry,
  type RosterMember,
  type RosterMemberPatch,
  type RosterSnapshotRecord,
  type SwarmDeltaRecord,
  type SwarmMetricsDelta,
  type SwarmStateView,
  type SwarmSummaryView,
  type TokenTotals,
} from '../../protocol/index.js'
import {
  writeBoardRecord,
  writeDeltaRecord,
  writeRosterSnapshot,
  type AppendBoardInput,
  type AppendRosterInput,
} from './jsonl.js'
import { swarmProjectionDefinition, type SwarmProjectionHandle } from './state-projection.js'
import { swarmSummaryProjectionDefinition, type SwarmSummaryProjectionHandle } from './summary-projection.js'

function normalizeDoubleEscapedNewlines(text: string): string {
  if (!text.includes('\\n') || text.includes('\n')) return text
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text[i] === '`') {
      let tickLen = 1
      while (i + tickLen < text.length && text[i + tickLen] === '`') tickLen += 1
      const fence = '`'.repeat(tickLen)
      let search = i + tickLen
      let close = -1
      while (search < text.length) {
        const hit = text.indexOf(fence, search)
        if (hit === -1) break
        const prevTick = hit > 0 && text[hit - 1] === '`'
        const nextTick = hit + tickLen < text.length && text[hit + tickLen] === '`'
        if (!prevTick && !nextTick) {
          close = hit
          break
        }
        search = hit + 1
      }
      if (close !== -1) {
        out += text.slice(i, close + tickLen)
        i = close + tickLen
      } else {
        out += fence
        i += tickLen
      }
      continue
    }
    if (text[i] === '\\') {
      let bs = 1
      while (i + bs < text.length && text[i + bs] === '\\') bs += 1
      if (bs % 2 === 1 && text[i + bs] === 'n') {
        out += '\\'.repeat(bs - 1) + '\n'
        i += bs + 1
      } else {
        out += '\\'.repeat(bs)
        i += bs
      }
      continue
    }
    out += text[i]
    i += 1
  }
  return out
}

export class SwarmStore {
  private handle: SwarmProjectionHandle | undefined
  private summaryHandle: SwarmSummaryProjectionHandle | undefined

  constructor(
    private readonly ctx: Context,
    private readonly events?: SwarmEventBus,
  ) {}

  async init(): Promise<SwarmProjectionHandle> {
    if (this.handle !== undefined) return this.handle
    this.handle = await this.ctx.sessionProjections.register(swarmProjectionDefinition)
    this.summaryHandle = await this.ctx.sessionProjections.register(swarmSummaryProjectionDefinition)
    return this.handle
  }

  async dispose(): Promise<void> {
    const h = this.handle
    const sh = this.summaryHandle
    this.handle = undefined
    this.summaryHandle = undefined
    if (sh !== undefined) await sh.dispose()
    if (h !== undefined) await h.dispose()
  }

  isReady(): boolean {
    return this.handle !== undefined
  }

  getState(session: Session): SwarmStateView | null {
    if (this.handle === undefined) {
      throw new Error('dsh-swarm: SwarmStore.init() must be called before getState()')
    }
    return this.handle.stateOf(session)
  }

  getSummaryView(
    session: Session,
    overrides?: {
      readonly awaitingHuman?: AwaitingHumanState | null
      readonly tokenTotals?: TokenTotals
      readonly budgetPct?: number
    },
  ): SwarmSummaryView | null {
    if (this.handle === undefined) {
      throw new Error('dsh-swarm: SwarmStore.init() must be called before getSummaryView()')
    }
    const base = this.summaryHandle?.stateOf(session)?.view ?? null
    if (base !== null) {
      if (overrides === undefined) return base
      return {
        ...base,
        awaitingHuman: overrides.awaitingHuman !== undefined ? overrides.awaitingHuman : base.awaitingHuman,
        tokenTotals: overrides.tokenTotals ?? base.tokenTotals,
        budgetPct: overrides.budgetPct ?? base.budgetPct,
      }
    }
    const full = this.handle.stateOf(session)
    return full !== null ? computeSwarmSummaryView(full, overrides) : null
  }

  appendBoardPost(
    session: Session,
    input: Omit<AppendBoardInput, 'seq'> & { seq?: number },
  ): BoardMessage {
    const current = this.getState(session)
    const nextSeq = input.seq ?? ((current?.handoffId === input.handoffId ? current.boardHeadSeq : 0) + 1)
    return writeBoardRecord(session, {
      ...input,
      text: normalizeDoubleEscapedNewlines(input.text),
      seq: nextSeq,
    }).record
  }

  saveRoster(session: Session, input: AppendRosterInput): RosterSnapshotRecord {
    const record = writeRosterSnapshot(session, input).record
    this.events?.emit('handoff:started', {
      sessionId: session.id,
      handoffId: record.handoffId,
      mode: record.mode,
      objective: record.objective,
      ts: record.updatedAt,
    })
    return record
  }

  appendDelta(session: Session, delta: SwarmDeltaRecord): SwarmDeltaRecord {
    return writeDeltaRecord(session, delta).record
  }

  updateStatus(
    session: Session,
    handoffId: string,
    status: HandoffStatus,
    extra?: { readonly mode?: HandoffMode; readonly title?: string; readonly objective?: string },
    ts = Date.now(),
  ): SwarmDeltaRecord {
    const delta = this.appendDelta(session, {
      v: 1,
      handoffId,
      op: 'status',
      status,
      ...(extra?.mode !== undefined ? { mode: extra.mode } : {}),
      ...(extra?.title !== undefined ? { title: extra.title } : {}),
      ...(extra?.objective !== undefined ? { objective: extra.objective } : {}),
      ts,
    })
    this.events?.emit('handoff:status', { sessionId: session.id, handoffId, status, ts })
    return delta
  }

  upsertMember(
    session: Session,
    handoffId: string,
    member: RosterMember,
    metricsDelta?: SwarmMetricsDelta,
    ts = Date.now(),
  ): SwarmDeltaRecord {
    const delta = this.appendDelta(session, {
      v: 1,
      handoffId,
      op: 'member_upsert',
      member,
      ...(metricsDelta !== undefined ? { metricsDelta } : {}),
      ts,
    })
    this.events?.emit('member:added', { sessionId: session.id, handoffId, member, ts })
    return delta
  }

  patchMember(
    session: Session,
    handoffId: string,
    name: string,
    patch: RosterMemberPatch,
    metricsDelta?: SwarmMetricsDelta,
    ts = Date.now(),
  ): SwarmDeltaRecord {
    const lower = name.toLowerCase()
    const delta = this.appendDelta(session, {
      v: 1,
      handoffId,
      op: 'member_patch',
      name: lower,
      patch,
      ...(metricsDelta !== undefined ? { metricsDelta } : {}),
      ts,
    })
    if (patch.state === 'killed') {
      this.events?.emit('member:killed', {
        sessionId: session.id,
        handoffId,
        name: lower,
        reason: patch.killReason,
        ts,
      })
    } else {
      this.events?.emit('member:updated', { sessionId: session.id, handoffId, name: lower, patch, ts })
    }
    return delta
  }

  upsertPlan(
    session: Session,
    handoffId: string,
    items: readonly PlanTask[],
    replaceAll = false,
    ts = Date.now(),
  ): SwarmDeltaRecord {
    const delta = this.appendDelta(session, {
      v: 1,
      handoffId,
      op: 'plan_upsert',
      items: [...items],
      ...(replaceAll ? { replaceAll: true } : {}),
      ts,
    })
    const state = this.getState(session)
    if (state !== null) {
      this.events?.emit('plan:updated', { sessionId: session.id, handoffId, plan: state.plan, ts })
    }
    return delta
  }

  recordLand(
    session: Session,
    handoffId: string,
    entry: RollbackEntry,
    ts = Date.now(),
  ): SwarmDeltaRecord {
    return this.appendDelta(session, { v: 1, handoffId, op: 'land_record', entry, ts })
  }

  recordRollback(
    session: Session,
    handoffId: string,
    landId: string,
    member?: string,
    ts = Date.now(),
  ): SwarmDeltaRecord {
    return this.appendDelta(session, {
      v: 1,
      handoffId,
      op: 'land_rollback',
      landId,
      ...(member !== undefined ? { member: member.toLowerCase() } : {}),
      ts,
    })
  }

  syncMetrics(
    session: Session,
    handoffId: string,
    payload: {
      readonly metricsDelta?: SwarmMetricsDelta
      readonly tokenUsage?: TokenTotals
      readonly cacheHitRate?: number
      readonly boostShare?: number
      readonly budgetPct?: number
    },
    ts = Date.now(),
  ): SwarmDeltaRecord {
    return this.appendDelta(session, {
      v: 1,
      handoffId,
      op: 'metrics_sync',
      ...(payload.metricsDelta !== undefined ? { metricsDelta: payload.metricsDelta } : {}),
      ...(payload.tokenUsage !== undefined ? { tokenUsage: payload.tokenUsage } : {}),
      ...(payload.cacheHitRate !== undefined ? { cacheHitRate: payload.cacheHitRate } : {}),
      ...(payload.boostShare !== undefined ? { boostShare: payload.boostShare } : {}),
      ...(payload.budgetPct !== undefined ? { budgetPct: payload.budgetPct } : {}),
      ts,
    })
  }

  setAwaitingHuman(
    session: Session,
    handoffId: string,
    awaitingHuman: AwaitingHumanState | null,
    ts = Date.now(),
  ): SwarmDeltaRecord {
    const delta = this.appendDelta(session, { v: 1, handoffId, op: 'awaiting_human', awaitingHuman, ts })
    this.events?.emit('human:awaiting', { sessionId: session.id, awaiting: awaitingHuman, ts })
    return delta
  }

  recordTaskFailure(
    session: Session,
    taskId: string,
    now = Date.now(),
  ): { readonly task: PlanTask | undefined; readonly shouldEscalateBoost: boolean } {
    const state = this.getState(session)
    if (state === null) return { task: undefined, shouldEscalateBoost: false }
    const result = applyTaskFailureAttempt(state.plan, taskId, now)
    if (result.task === undefined) return { task: undefined, shouldEscalateBoost: false }
    this.upsertPlan(session, state.handoffId, [result.task], false, now)
    return { task: result.task, shouldEscalateBoost: result.shouldEscalateBoost }
  }

  reconcileAfterRestart(
    session: Session,
    liveMemberNames: ReadonlySet<string> = new Set(),
  ): { readonly recovered: boolean; readonly state: SwarmStateView | null; readonly stoppedMembers: RosterMember[] } {
    const state = this.getState(session)
    if (state === null) {
      return { recovered: false, state: null, stoppedMembers: [] }
    }
    const now = Date.now()
    const stoppedMembers: RosterMember[] = []
    for (const member of state.members) {
      if (member.state === 'killed') continue
      if (member.role === 'coordinator') {
        if (member.state === 'working') {
          this.patchMember(session, state.handoffId, member.name, { state: 'waiting' }, undefined, now)
        }
        continue
      }
      if (liveMemberNames.has(member.name)) continue
      if (member.state === 'working' || member.state === 'waiting') {
        this.patchMember(session, state.handoffId, member.name, { state: 'stopped' }, undefined, now)
        stoppedMembers.push({ ...member, state: 'stopped', updatedAt: now })
      }
    }
    const updatedState = this.getState(session)
    return {
      recovered: updatedState !== null && (updatedState.status === 'active' || updatedState.status === 'paused'),
      state: updatedState,
      stoppedMembers,
    }
  }

  async readAllBoardPosts(session: Session, handoffId?: string): Promise<BoardMessage[]> {
    const state = this.getState(session)
    const targetHandoff = handoffId ?? state?.handoffId
    if (!targetHandoff) return []
    if (state !== null && state.handoffId === targetHandoff && state.truncatedBeforeSeq === 0) {
      return [...state.board]
    }
    const events = await session.readEvents()
    const posts: BoardMessage[] = []
    for (const event of events) {
      const rec = pluginRecordOf(event)
      if (rec?.type !== BOARD_RECORD_TYPE) continue
      const parsed = boardRecordSchema.safeParse(rec.data)
      if (parsed.success && parsed.data.handoffId === targetHandoff) {
        posts.push(parsed.data)
      }
    }
    return posts
  }

  async getBoardPage(
    session: Session,
    beforeSeq?: number,
    limit = 50,
  ): Promise<{ posts: BoardMessage[]; hasMore: boolean }> {
    const safeLimit = typeof limit === 'number' && Number.isFinite(limit) ? Math.trunc(limit) : 50
    const capped = Math.max(1, Math.min(safeLimit, 200))
    const safeBeforeSeq = typeof beforeSeq === 'number' && Number.isFinite(beforeSeq) ? beforeSeq : undefined
    const state = this.getState(session)
    if (state === null) return { posts: [], hasMore: false }
    const window = state.board.filter(p => safeBeforeSeq === undefined || p.seq < safeBeforeSeq)
    if (state.truncatedBeforeSeq === 0 || window.length >= capped) {
      return { posts: window.slice(-capped), hasMore: window.length > capped || state.truncatedBeforeSeq > 0 }
    }
    const all = await this.readAllBoardPosts(session, state.handoffId)
    const filtered = safeBeforeSeq !== undefined ? all.filter(p => p.seq < safeBeforeSeq) : all
    const start = Math.max(0, filtered.length - capped)
    return { posts: filtered.slice(start), hasMore: start > 0 }
  }
}
