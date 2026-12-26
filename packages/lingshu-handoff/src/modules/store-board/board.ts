/**
 * Public Board runtime, kernel auto-cursor `swarm_wait` park/wake,
 * 3-state `steerWorker` / `rejectAndRetryWorker`, and automatic DAG state machine.
 *
 * @module dsh-swarm/modules/store-board/board
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-cmdline'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { DshHookGateway, type SwarmEventBus } from '../../kernel/index.js'
import {
  DEFAULT_CHANNEL,
  parseBoardTag,
  parseMentions,
  shouldWakeMember,
  type AuthorRole,
  type BoardMessage,
  type BoardTag,
  type DshSwarmConfig,
  type RejectAndRetryWorkerReply,
  type SteerWorkerReply,
  type SwarmStateView,
} from '../../protocol/index.js'
import type { LiveTelemetryHub, WatchdogAlert } from '../../telemetry.js'
import {
  WAKEUP_PREVIEW_LIMIT,
  installStopGateViaGateway,
  mergeAndFilterUnreadPosts,
  sweepWatchdogRoots,
  syncTriageExtras,
  type BoardSessionPort,
  type ParkedWaiter,
  type TrackedRoot,
} from './board-routing.js'
import { runRejectAndRetryWorker, runSteerWorker } from './board-controls.js'
import type { SwarmStore } from './store.js'
import { planUpdatesForLand, planUpdatesForReport } from './plan.js'

export interface SwarmBoardOptions {
  readonly telemetry?: LiveTelemetryHub
  readonly hooks?: DshHookGateway
  readonly events?: SwarmEventBus
  /** Returns non-killed `tree` member names that still have unlanded changes. */
  readonly getUnlandedTreeMembers?: (rootAgent: Agent, state: SwarmStateView) => readonly string[] | Promise<readonly string[]>
  /** Optional override invoked when the 100% token/cost budget circuit breaker fires. */
  readonly onBudgetExceeded?: (rootAgent: Agent, alert: WatchdogAlert) => void | Promise<void>
}

export interface PostMessageResult {
  readonly record: BoardMessage
  readonly woke: string[]
  readonly blockedClose?: boolean
  readonly unlandedMembers?: readonly string[]
  readonly warning?: string
}

export interface AdvanceDagOnLandResult {
  readonly completedTaskIds: string[]
  readonly wokenTasks: Array<{ readonly taskId: string; readonly owner: string }>
}

export class SwarmBoardRuntime {
  private readonly parkedWaiters = new Map<SessionId, ParkedWaiter>()
  private readonly postedSinceWake = new Set<SessionId>()
  private readonly stopGateNudges = new Map<SessionId, number>()
  private readonly lastDeliveredSeqByAgent = new Map<SessionId, number>()
  private readonly activeRoots = new Map<SessionId, TrackedRoot>()
  private readonly headlessCoordWaiters = new Map<SessionId, { resolve: () => void; reject: (err: unknown) => void }>()
  private readonly hooks: DshHookGateway
  private readonly ownsHooks: boolean
  private readonly events?: SwarmEventBus
  private telemetry: LiveTelemetryHub | undefined
  private unlandedTreeChecker: SwarmBoardOptions['getUnlandedTreeMembers']
  private watchdogRunning = false

  constructor(
    private readonly ctx: Context,
    private readonly store: SwarmStore,
    private sessions: BoardSessionPort,
    private readonly getConfig: () => DshSwarmConfig,
    private readonly onClosingDone?: (rootAgent: Agent) => void | Promise<void>,
    private readonly options: SwarmBoardOptions = {},
  ) {
    this.telemetry = options.telemetry
    this.unlandedTreeChecker = options.getUnlandedTreeMembers
    this.events = options.events
    this.ownsHooks = options.hooks === undefined
    this.hooks = options.hooks ?? new DshHookGateway(ctx)
  }

  /** Bind live `BoardSessionPort` when microkernel constructs `store-board` before `orchestrator`. */
  bindSessions(sessions: BoardSessionPort): void {
    this.sessions = sessions
  }

  /** Bind late-wired `getUnlandedTreeMembers` checker (e.g. `worktrees.hasUnlandedChanges` from `adapter`). */
  bindUnlandedTreeChecker(fn: SwarmBoardOptions['getUnlandedTreeMembers']): void {
    this.unlandedTreeChecker = fn
  }

  /** Late-bind `LiveTelemetryHub` for standalone non-kernel wiring. */
  attachTelemetry(telemetry: LiveTelemetryHub): void {
    this.telemetry = telemetry
  }

  trackRoot(rootAgent: Agent): void {
    this.sessions.registerRoot(rootAgent)
    const cfg = this.getConfig()
    this.telemetry?.setBudgetPolicy(rootAgent.id, {
      maxSwarmTokens: cfg.maxSwarmTokens,
      maxEstimatedCostUsd: cfg.maxEstimatedCostUsd,
    })
    if (this.store.isReady()) {
      try {
        syncTriageExtras(this.telemetry, rootAgent.id, this.store.getState(rootAgent.session))
      } catch {
        // Ignore transient store state error
      }
    }
    const existing = this.activeRoots.get(rootAgent.id)
    const now = Date.now()
    if (existing !== undefined) {
      existing.lastActivityAt = now
      existing.stallNudgeCount = 0
      existing.budgetExceededTripped = false
      return
    }
    this.activeRoots.set(rootAgent.id, {
      rootAgent,
      lastActivityAt: now,
      stallNudgeCount: 0,
      lastNudgeAt: 0,
      budgetExceededTripped: false,
      silentAlertsByMember: new Map(),
      hardLimitAlertsByMember: new Map(),
    })
  }

  untrackRoot(rootSessionId: SessionId): void {
    this.sessions.unregisterRoot(rootSessionId)
    const waiter = this.headlessCoordWaiters.get(rootSessionId)
    if (waiter !== undefined) {
      this.headlessCoordWaiters.delete(rootSessionId)
      waiter.reject(new Error('dsh-swarm: /handoff 协作已结束或被终止'))
    }
    const tracked = this.activeRoots.get(rootSessionId)
    if (tracked !== undefined && this.store.isReady()) {
      try {
        const st = this.store.getState(tracked.rootAgent.session)
        if (st !== null) {
          for (const m of st.members) {
            if (m.sessionId) this.cleanupAgent(brandString<SessionId>(m.sessionId))
          }
        }
      } catch {
        // Ignore store read error during teardown
      }
    }
    this.activeRoots.delete(rootSessionId)
    this.cleanupAgent(rootSessionId)
    for (const [sid, w] of this.parkedWaiters.entries()) {
      if (w.rootSessionId === rootSessionId) this.cleanupAgent(sid)
    }
  }

  cleanupAgent(agentId: SessionId): void {
    this.parkedWaiters.delete(agentId)
    this.postedSinceWake.delete(agentId)
    this.stopGateNudges.delete(agentId)
    this.lastDeliveredSeqByAgent.delete(agentId)
  }

  recordDeliveredSeq(agentId: SessionId, seq: number): void {
    if (!Number.isFinite(seq) || seq <= 0) return
    const intSeq = Math.trunc(seq)
    const prev = this.lastDeliveredSeqByAgent.get(agentId) ?? 0
    if (intSeq > prev) this.lastDeliveredSeqByAgent.set(agentId, intSeq)
  }

  getDeliveredCursor(agentId: SessionId): number {
    return this.lastDeliveredSeqByAgent.get(agentId) ?? 0
  }

  touchActivity(rootSessionId: SessionId): void {
    const tracked = this.activeRoots.get(rootSessionId)
    if (tracked !== undefined) {
      tracked.lastActivityAt = Date.now()
      tracked.stallNudgeCount = 0
    }
  }

  isParkedOnSwarmWait(agentId: SessionId): boolean {
    return this.parkedWaiters.has(agentId)
  }

  clearParked(agentId: SessionId): void {
    this.parkedWaiters.delete(agentId)
  }

  markPosted(agentId: SessionId): void {
    this.postedSinceWake.add(agentId)
    this.stopGateNudges.set(agentId, 0)
  }

  clearPostedOnWake(agentId: SessionId): void {
    this.postedSinceWake.delete(agentId)
    this.stopGateNudges.set(agentId, 0)
  }

  private clearMemberWatchdogAlerts(rootSessionId: SessionId, memberName: string): void {
    const tracked = this.activeRoots.get(rootSessionId)
    if (tracked === undefined) return
    const key = memberName.toLowerCase()
    tracked.silentAlertsByMember.delete(key)
    tracked.hardLimitAlertsByMember.delete(key)
  }

  handleWorkerIdle(rootSessionId: SessionId, memberName: string, agent: Agent): void {
    this.touchActivity(rootSessionId)
    this.clearMemberWatchdogAlerts(rootSessionId, memberName)
    this.telemetry?.recordTurnIdle(rootSessionId, memberName)
    if (this.isParkedOnSwarmWait(agent.id)) return
    const tracked = this.activeRoots.get(rootSessionId)
    if (tracked === undefined) return
    const state = this.store.getState(tracked.rootAgent.session)
    if (state === null) return
    const member = state.members.find(m => m.name === memberName.toLowerCase())
    if (member === undefined || member.state === 'killed' || member.state === 'waiting') return
    this.store.patchMember(tracked.rootAgent.session, state.handoffId, memberName, { state: 'waiting' })
    syncTriageExtras(this.telemetry, rootSessionId, this.store.getState(tracked.rootAgent.session))
  }

  private resolveRootAgent(rootSessionId: SessionId): Agent | undefined {
    return this.activeRoots.get(rootSessionId)?.rootAgent ?? this.ctx.agents.get(rootSessionId)
  }

  async postMessage(
    rootAgent: Agent,
    input: {
      author: string
      authorRole: AuthorRole
      text: string
      tag?: BoardTag
      channel?: string
      meta?: Record<string, unknown>
    },
  ): Promise<PostMessageResult> {
    const state = this.store.getState(rootAgent.session)
    if (state === null) throw new Error('dsh-swarm: 当前会话没有活跃的 /handoff 协作')

    const safeChannel = typeof input.channel === 'string' && input.channel.trim().length > 0
      ? input.channel.trim().slice(0, 64)
      : DEFAULT_CHANNEL
    const authorLower = input.author.toLowerCase()
    const closing = authorLower === 'coordinator' && input.authorRole === 'coordinator'
      && (input.tag ?? parseBoardTag(input.text)) === 'done' && !parseMentions(input.text).length
    // Preflight before recording a terminal milestone. A rejected close is evidence of
    // outstanding work, and free-form post metadata cannot authorize discarding changes.
    if (closing) {
      const unlandedMembers = await this.findUnlandedTreeMembers(rootAgent, state)
      const fresh = this.store.getState(rootAgent.session)
      if (fresh?.handoffId !== state.handoffId || fresh.status !== 'active') {
        throw new Error('dsh-swarm: 协作状态已变化，无法收尾。')
      }
      if (unlandedMembers.length) {
        const warning = `无法收尾：工作树 [${unlandedMembers.join(', ')}] 仍有未合入变更或无法核对。请先检查并合入，再发布 [done]。`
        const record = this.store.appendBoardPost(rootAgent.session, {
          handoffId: state.handoffId, author: 'coordinator', authorRole: 'coordinator', channel: safeChannel,
          tag: 'blocked', text: `[blocked] ${warning}`, meta: { kind: 'close-blocked' },
        })
        this.events?.emit('board:posted', { sessionId: rootAgent.id, handoffId: state.handoffId, post: record, woke: [], ts: record.ts })
        return { record, woke: [], blockedClose: true, unlandedMembers, warning }
      }
    }
    const record = this.store.appendBoardPost(rootAgent.session, {
      handoffId: state.handoffId,
      author: input.author,
      authorRole: input.authorRole,
      text: input.text,
      tag: input.tag,
      channel: safeChannel,
      meta: input.meta,
    })

    if (input.author !== 'watchdog') this.touchActivity(rootAgent.id)

    const authorMember = state.members.find(m => m.name === authorLower)
    if (authorMember !== undefined) {
      this.clearMemberWatchdogAlerts(rootAgent.id, authorMember.name)
      const authorSid = authorMember.role === 'coordinator'
        ? rootAgent.id
        : (authorMember.sessionId ? brandString<SessionId>(authorMember.sessionId) : undefined)
      if (authorSid !== undefined) this.markPosted(authorSid)
      if (authorMember.lastPostedSeq !== record.seq) {
        this.store.patchMember(rootAgent.session, state.handoffId, authorMember.name, { lastPostedSeq: record.seq })
      }
    }

    if (closing) {
      if (this.telemetry !== undefined) {
        const tok = this.telemetry.getTokenSummary(rootAgent.id)
        this.store.syncMetrics(rootAgent.session, state.handoffId, {
          tokenUsage: tok.tokenTotals, cacheHitRate: tok.cacheHitRate, boostShare: tok.boostShare, budgetPct: tok.budgetPct,
        })
      }
      this.store.updateStatus(rootAgent.session, state.handoffId, 'done')
      this.events?.emit('board:posted', { sessionId: rootAgent.id, handoffId: state.handoffId, post: record, woke: [], ts: record.ts })
      await this.onClosingDone?.(rootAgent)
      return { record, woke: [] }
    }

    const latestState = this.store.getState(rootAgent.session) ?? state
    if (latestState.status !== 'active') {
      this.events?.emit('board:posted', { sessionId: rootAgent.id, handoffId: latestState.handoffId, post: record, woke: [], ts: record.ts })
      return { record, woke: [] }
    }

    const wokeNames: string[] = []
    let taggedVerifierOrCritic = false
    const now = Date.now()
    for (const m of latestState.members) {
      if (m.name === authorLower || !shouldWakeMember(m, record)) continue
      if (m.role === 'verifier' || m.role === 'critic') taggedVerifierOrCritic = true
      const targetSid = m.role === 'coordinator'
        ? rootAgent.id
        : (m.sessionId ? brandString<SessionId>(m.sessionId) : undefined)
      if (targetSid !== undefined) {
        this.clearParked(targetSid)
        this.clearPostedOnWake(targetSid)
      }
      if (m.state !== 'working') {
        this.store.patchMember(rootAgent.session, latestState.handoffId, m.name, { state: 'working' }, undefined, now)
      }
      wokeNames.push(m.name)
    }

    if (input.author === 'watchdog') {
      this.store.syncMetrics(rootAgent.session, latestState.handoffId, { metricsDelta: { stallNudges: 1 } }, now)
    }

    if (this.getConfig().autoAdvanceDag !== false) {
      const changes = planUpdatesForReport(latestState.plan, record, taggedVerifierOrCritic, now)
      if (changes.length) this.store.upsertPlan(rootAgent.session, latestState.handoffId, changes, false, now)
    }

    const isTruncated = record.text.length > WAKEUP_PREVIEW_LIMIT
    const previewBody = isTruncated
      ? `${record.text.slice(0, WAKEUP_PREVIEW_LIMIT)}…（全文请调用 read_board{seqs:[${record.seq}]} 读取）`
      : record.text
    const wakeupText = `[公共板新消息 #${record.seq}] @${record.author}${record.tag !== 'note' ? ` [${record.tag}]` : ''}: ${previewBody}`

    for (const targetName of wokeNames) {
      const targetMember = latestState.members.find(m => m.name === targetName)
      const targetSid = targetMember?.role === 'coordinator'
        ? rootAgent.id
        : (targetMember?.sessionId ? brandString<SessionId>(targetMember.sessionId) : undefined)

      if (targetName === 'coordinator') {
        const headlessWaiter = this.headlessCoordWaiters.get(rootAgent.id)
        if (headlessWaiter !== undefined) {
          this.headlessCoordWaiters.delete(rootAgent.id)
          headlessWaiter.resolve()
          continue
        }
      } else if (record.tag === 'blocked' && (input.authorRole === 'verifier' || input.authorRole === 'critic')) {
        let rejectedTaskId: string | undefined
        if (this.getConfig().autoAdvanceDag !== false) {
          const explicitTaskId = typeof input.meta?.taskId === 'string' ? input.meta.taskId : undefined
          const curState = this.store.getState(rootAgent.session) ?? latestState
          const blockedTasks = curState.plan.filter(t => t.owner?.toLowerCase() === targetName
            && (explicitTaskId !== undefined ? t.id === explicitTaskId : t.status === 'verifying' || t.status === 'in_progress'))
          if (blockedTasks.length > 0) {
            rejectedTaskId = blockedTasks[0].id
            this.store.upsertPlan(
              rootAgent.session, latestState.handoffId,
              blockedTasks.map(t => ({ ...t, status: 'blocked' as const, updatedAt: Date.now() })), false,
            )
          }
        }
        try {
          await this.sessions.recordFailureAndEscalateIfNeeded(
            rootAgent, targetName, rejectedTaskId !== undefined ? { taskId: rejectedTaskId } : undefined,
          )
        } catch {
          // Best-effort escalation
        }
      }

      try {
        const delivery = await this.sessions.dispatchMessage(
          rootAgent, targetName, wakeupText,
          input.author === 'watchdog' ? 'watchdog-nudge' : 'board-wake',
          { fromSeq: record.seq, toSeq: isTruncated ? undefined : record.seq },
        )
        if (delivery === 'dispatched' && !isTruncated && targetSid !== undefined) {
          this.recordDeliveredSeq(targetSid, record.seq)
        }
      } catch {
        // Keep dispatching remaining members
      }
    }

    syncTriageExtras(this.telemetry, rootAgent.id, this.store.getState(rootAgent.session))
    this.events?.emit('board:posted', { sessionId: rootAgent.id, handoffId: latestState.handoffId, post: record, woke: wokeNames, ts: record.ts })
    return { record, woke: wokeNames }
  }

  private async findUnlandedTreeMembers(rootAgent: Agent, state: SwarmStateView): Promise<readonly string[]> {
    if (this.unlandedTreeChecker !== undefined) {
      return await this.unlandedTreeChecker(rootAgent, state)
    }
    return state.members
      .filter(m => m.role !== 'coordinator' && m.workspaceMode === 'tree' && m.landed !== true && m.state !== 'killed')
      .map(m => m.name)
  }

  async advanceDagOnLand(
    rootAgent: Agent,
    memberName: string,
    verified: boolean,
    files?: readonly string[],
  ): Promise<AdvanceDagOnLandResult> {
    if (!verified || this.getConfig().autoAdvanceDag === false) {
      return { completedTaskIds: [], wokenTasks: [] }
    }
    const state = this.store.getState(rootAgent.session)
    if (state === null || state.plan.length === 0) return { completedTaskIds: [], wokenTasks: [] }

    const lowerName = memberName.toLowerCase()
    const now = Date.now()
    const { completed, unlocked } = planUpdatesForLand(state, lowerName, now, files)
    if (!completed.length) return { completedTaskIds: [], wokenTasks: [] }
    this.store.upsertPlan(rootAgent.session, state.handoffId, [...completed, ...unlocked], false, now)
    this.sessions.resetMemberFailureCount(rootAgent.id, lowerName)
    const wokenTasks: AdvanceDagOnLandResult['wokenTasks'] = []
    for (const item of unlocked) {
      const owner = item.owner!.toLowerCase()
      const current = this.store.getState(rootAgent.session)
      if (current?.handoffId !== state.handoffId || current.status !== 'active') break
      await this.postMessage(rootAgent, {
        author: 'watchdog', authorRole: 'system', tag: 'note',
        text: `@${owner} 前置任务已验证合入，请继续 ${item.id}（${item.title}）。${item.acceptance ? `验收条件：${item.acceptance}` : ''}`,
        meta: { taskId: item.id, autoUnlocked: true },
      })
      wokenTasks.push({ taskId: item.id, owner })
    }
    syncTriageExtras(this.telemetry, rootAgent.id, this.store.getState(rootAgent.session))
    return { completedTaskIds: completed.map(t => t.id), wokenTasks }
  }

  private controlDeps() {
    return {
      resolveRootAgent: (id: SessionId) => this.resolveRootAgent(id),
      store: this.store,
      sessions: this.sessions,
      touchActivity: (id: SessionId) => this.touchActivity(id),
      clearParked: (id: SessionId) => this.clearParked(id),
      clearPostedOnWake: (id: SessionId) => this.clearPostedOnWake(id),
      recordDeliveredSeq: (id: SessionId, seq: number) => this.recordDeliveredSeq(id, seq),
    }
  }

  steerWorker(
    rootSessionId: SessionId,
    memberName: string,
    message: string,
    channel?: string,
  ): Promise<SteerWorkerReply> {
    return runSteerWorker(this.controlDeps(), rootSessionId, memberName, message, channel)
  }

  rejectAndRetryWorker(
    rootSessionId: SessionId,
    memberName: string,
    reason: string,
    forceBoostOrOptions?: boolean | { readonly taskId?: string; readonly forceBoost?: boolean },
  ): Promise<RejectAndRetryWorkerReply> {
    return runRejectAndRetryWorker(this.controlDeps(), rootSessionId, memberName, reason, forceBoostOrOptions)
  }

  async swarmWait(
    rootAgent: Agent,
    callerAgent: Agent,
    memberName: string,
    since: number | undefined,
    mentionsOnly: boolean,
    exec: ToolRunContext,
  ): Promise<{ wokeImmediately: boolean; headSeq: number; posts: BoardMessage[] }> {
    const state = this.store.getState(rootAgent.session)
    if (state === null) throw new Error('dsh-swarm: 当前会话没有活跃的 /handoff 协作')

    const cursor = this.getDeliveredCursor(callerAgent.id)
    const effectiveSince = since === undefined || !Number.isFinite(since)
      ? cursor
      : Math.min(Math.max(0, Math.trunc(since)), cursor)
    // The common wait touches only the live projection. No disk I/O and no await
    // between checking unread posts and parking when the cursor is inside the window.
    const allPosts = effectiveSince < state.truncatedBeforeSeq - 1
      ? await this.store.readAllBoardPosts(rootAgent.session, state.handoffId)
      : []
    const freshState = this.store.getState(rootAgent.session)
    if (freshState === null || freshState.handoffId !== state.handoffId || freshState.status !== 'active') {
      this.clearParked(callerAgent.id)
      return { wokeImmediately: false, headSeq: freshState?.boardHeadSeq ?? state.boardHeadSeq, posts: [] }
    }

    const lowerName = memberName.toLowerCase()
    const unread = mergeAndFilterUnreadPosts(allPosts, freshState.board, effectiveSince, lowerName, mentionsOnly)
    if (unread.length > 0) {
      this.clearParked(callerAgent.id)
      this.recordDeliveredSeq(callerAgent.id, unread[unread.length - 1].seq)
      return { wokeImmediately: true, headSeq: freshState.boardHeadSeq, posts: unread }
    }

    const isHeadlessOneShot = this.ctx.get('appExit') !== undefined && this.ctx.get('webServer') === undefined
    if (lowerName === 'coordinator' && isHeadlessOneShot) {
      this.telemetry?.recordTurnIdle(rootAgent.id, lowerName)
      this.store.patchMember(rootAgent.session, freshState.handoffId, lowerName, {
        state: 'waiting', wakeMode: mentionsOnly ? 'mentions' : 'all', waitSince: effectiveSince,
      })
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          this.headlessCoordWaiters.delete(rootAgent.id)
          reject(exec.signal.reason ?? new Error('dsh-swarm: headless coordinator swarm_wait aborted'))
        }
        if (exec.signal.aborted) {
          onAbort()
          return
        }
        exec.signal.addEventListener('abort', onAbort, { once: true })
        this.headlessCoordWaiters.set(rootAgent.id, {
          resolve: () => {
            exec.signal.removeEventListener('abort', onAbort)
            this.headlessCoordWaiters.delete(rootAgent.id)
            resolve()
          },
          reject: (err: unknown) => {
            exec.signal.removeEventListener('abort', onAbort)
            this.headlessCoordWaiters.delete(rootAgent.id)
            reject(err)
          },
        })
      })

      const beforeReadState = this.store.getState(rootAgent.session) ?? state
      const latestPosts = effectiveSince < beforeReadState.truncatedBeforeSeq - 1
        ? await this.store.readAllBoardPosts(rootAgent.session, beforeReadState.handoffId)
        : []
      const freshAfterWake = this.store.getState(rootAgent.session) ?? beforeReadState
      if (freshAfterWake.handoffId !== state.handoffId || freshAfterWake.status !== 'active') {
        return { wokeImmediately: false, headSeq: freshAfterWake.boardHeadSeq, posts: [] }
      }
      const freshUnread = mergeAndFilterUnreadPosts(latestPosts, freshAfterWake.board, effectiveSince, lowerName, mentionsOnly)
      if (freshUnread.length > 0) this.recordDeliveredSeq(callerAgent.id, freshUnread[freshUnread.length - 1].seq)
      this.telemetry?.recordTurnStart(rootAgent.id, lowerName)
      this.store.patchMember(rootAgent.session, freshAfterWake.handoffId, lowerName, { state: 'working' })
      return { wokeImmediately: true, headSeq: freshAfterWake.boardHeadSeq, posts: freshUnread }
    }

    this.parkedWaiters.set(callerAgent.id, { memberName: lowerName, rootSessionId: rootAgent.id, since: effectiveSince, mentionsOnly })
    this.stopGateNudges.set(callerAgent.id, 0)
    this.telemetry?.recordTurnIdle(rootAgent.id, lowerName)
    this.store.patchMember(rootAgent.session, freshState.handoffId, lowerName, {
      state: 'waiting', wakeMode: mentionsOnly ? 'mentions' : 'all', waitSince: effectiveSince,
    })
    exec.concludeTurn()
    return { wokeImmediately: false, headSeq: freshState.boardHeadSeq, posts: [] }
  }

  installStopGate(agentCtx: Context, rootAgent: Agent, memberName: string): () => void {
    return installStopGateViaGateway({
      hooks: this.hooks, ctx: this.ctx, agentCtx, rootAgent, memberName, store: this.store,
      isParked: id => this.isParkedOnSwarmWait(id), clearParked: id => this.clearParked(id),
      recordDeliveredSeq: (id, seq) => this.recordDeliveredSeq(id, seq),
      postedSinceWake: this.postedSinceWake, stopGateNudges: this.stopGateNudges,
      parkedWaiters: this.parkedWaiters, cleanupAgent: id => this.cleanupAgent(id),
    })
  }

  startWatchdog(): () => void {
    return this.ctx.effect(() => {
      const intervalMs = Math.max(2_000, this.getConfig().watchdogIntervalMs)
      const timer = setInterval(() => {
        if (!this.watchdogRunning) void this.tickWatchdog().catch(() => {})
      }, intervalMs)
      timer.unref?.()
      return () => {
        clearInterval(timer)
      }
    })
  }

  async tickWatchdog(now = Date.now()): Promise<void> {
    if (this.watchdogRunning || !this.store.isReady()) return
    this.watchdogRunning = true
    try {
      await sweepWatchdogRoots({
        activeRoots: this.activeRoots, store: this.store, sessions: this.sessions,
        telemetry: this.telemetry, getConfig: this.getConfig,
        headlessCoordWaiters: this.headlessCoordWaiters,
        onBudgetExceeded: this.options.onBudgetExceeded,
        postMessage: (rootAgent, input) => this.postMessage(rootAgent, input),
        now,
      })
    } finally {
      this.watchdogRunning = false
    }
  }

  dispose(): void {
    if (this.ownsHooks) this.hooks.dispose()
  }
}
