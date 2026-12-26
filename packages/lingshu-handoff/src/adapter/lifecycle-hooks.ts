/**
 * Coordinator lifecycle controller, root/worker scope management, and ALL root-level DSH
 * Cordis hook bindings routed exclusively through `DshHookGateway` (`kctx.hooks.on`).
 *
 * @module dsh-swarm/adapter/lifecycle-hooks
 */

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { coordinatorTools } from './tool-surface.js'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { sessionScopeId, type SwarmKernelContext } from '../kernel/index.js'
import type { HumanLoopService } from '../modules/human-loop/index.js'
import type { SwarmSessionManager, WorkerHooks } from '../modules/orchestrator/index.js'
import type { PromptService } from '../modules/prompt/index.js'
import type { SwarmRouter } from '../modules/router/index.js'
import type { ShadowVerifyService } from '../modules/shadow-verify/index.js'
import { createSwarmDispatchMessage, type SwarmBoardRuntime, type SwarmStore } from '../modules/store-board/index.js'
import type { LiveTelemetryHub } from '../modules/telemetry-sse/index.js'
import type { SwarmWorktreeManager } from '../modules/workspace/index.js'
import {
  COORDINATOR_ACTIVE_DENY_TOOLS,
  buildHandoffBrief,
  renderHandoffBrief,
  treeAllocation,
  uniqueTrees,
  type AwaitingHumanState,
  type DshSwarmConfig,
  type HandoffMode,
  type LandResult,
  type MemberRole,
  type RollbackLandResult,
  type RosterMember,
  type SwarmStateView,
} from '../protocol/index.js'
import type { ActionLifecycleController } from './actions-session.js'
import { buildCoordinatorKickoffPrompt, parseHandoffInput } from './command-adapter.js'
import { isDefaultWslAllowedByHost, type EnvironmentProbeCache } from './env-probes.js'
import { registerSwarmTools } from './tool-adapter.js'
import { executeSingleMemberLand } from './tool-lessons.js'
import { createWorkerHooksBridge } from './worker-hooks.js'

export interface LifecycleDeps {
  readonly kctx: SwarmKernelContext
  readonly ctx: Context
  readonly getConfig: () => DshSwarmConfig
  readonly store: SwarmStore
  readonly board: SwarmBoardRuntime
  readonly worktrees: SwarmWorktreeManager
  readonly shadowVerify: ShadowVerifyService
  readonly promptSvc: PromptService
  readonly router: SwarmRouter
  readonly telemetry: LiveTelemetryHub
  readonly humanLoop: HumanLoopService
  readonly sessions: SwarmSessionManager
  readonly envProbes: EnvironmentProbeCache
}

export interface LifecycleRuntime extends ActionLifecycleController {
  readonly workerHooks: WorkerHooks
  startNewHandoff(
    rootAgent: Agent,
    objective: string,
    mode: HandoffMode,
    options?: { readonly preset?: string; readonly agent?: string },
  ): { handoffId: string; kickoffPrompt: string }
  prepareResumeState(rootAgent: Agent, note?: string): { state: SwarmStateView; resumeMsg: string }
  prepareWslProbe(rootAgent: Agent): Promise<void>
  disposeAll(): Promise<void>
}

/** Create lifecycle controller & install all root DSH hooks via `DshHookGateway`. */
export function installLifecycleHooks(deps: LifecycleDeps): LifecycleRuntime {
  const {
    kctx, ctx, getConfig, store, board, worktrees, shadowVerify,
    promptSvc, router, telemetry, humanLoop, sessions, envProbes,
  } = deps

  const rootScopes = new Map<SessionId, () => void>()
  const coordPromptRefreshers = new Map<SessionId, (force?: boolean) => void>()
  const lifecycleLocks = new Map<SessionId, Promise<void>>()
  const workerErrorThrottle = new Map<string, number>()
  const pendingHeadlessKickoffs = new Map<SessionId, Map<string, string>>()
  const bgRepoOps = new Set<Promise<unknown>>()
  const trackBgOp = <T>(p: Promise<T>): Promise<T> => {
    const wrapped = p.finally(() => { bgRepoOps.delete(wrapped) })
    bgRepoOps.add(wrapped)
    return wrapped
  }

  const withLifecycleLock = async <T>(rootSessionId: SessionId, fn: () => Promise<T>): Promise<T> => {
    const prev = lifecycleLocks.get(rootSessionId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const chain = prev.then(() => gate, () => gate)
    lifecycleLocks.set(rootSessionId, chain)
    await prev
    try {
      return await fn()
    } finally {
      release()
      if (lifecycleLocks.get(rootSessionId) === chain) {
        lifecycleLocks.delete(rootSessionId)
      }
    }
  }

  const collectActiveWorktreePaths = (rootCwd: string): Set<string> => {
    const active = new Set<string>()
    const cmp = (p: string): string => {
      const r = resolve(p)
      return process.platform === 'win32' ? r.toLowerCase() : r
    }
    const normRoot = cmp(rootCwd)
    for (const agent of ctx.agents.list()) {
      if (agent.session.header.origin !== undefined) continue
      const aCwd = agent.session.header.cwd
      if (!aCwd || cmp(aCwd) !== normRoot) continue
      const st = store.getState(agent.session)
      if (st === null || (st.status !== 'active' && st.status !== 'paused')) continue
      for (const m of st.members) {
        if (m.role !== 'coordinator' && m.workspaceMode === 'tree' && m.state !== 'killed' && m.workspacePath) {
          active.add(treeAllocation(m, st.members).workspacePath)
        }
      }
    }
    return active
  }

  const prepareWslProbe = async (rootAgent: Agent): Promise<void> => {
    if (isDefaultWslAllowedByHost(getConfig(), {
      model: rootAgent.model,
      ctx: rootAgent.ctx as { get(name: string): unknown },
    })) {
      await envProbes.waitForInitialWslProbe()
    }
  }

  const detachCoordinatorScope = (rootSessionId: SessionId): void => {
    humanLoop.questions.clearSession(rootSessionId)
    coordPromptRefreshers.delete(rootSessionId)
    const dispose = rootScopes.get(rootSessionId)
    if (dispose !== undefined) {
      rootScopes.delete(rootSessionId)
      dispose()
    }
    board.untrackRoot(rootSessionId)
    void kctx.disposeScope(sessionScopeId(rootSessionId)).catch(() => {})
  }

  const attachCoordinatorScope = (rootAgent: Agent, mode: HandoffMode): void => {
    if (rootScopes.has(rootAgent.id)) return
    const scope = sessionScopeId(rootAgent.id)

    const goals = ctx.get('goals')
    const activeGoal = goals?.get(rootAgent)
    if (activeGoal !== undefined && activeGoal.activation === 'armed') {
      goals?.disarm(rootAgent)
    }

    const hasUserQuestions = ctx.get('userQuestions') !== undefined
    let { ptc, hasNotebookRecall } = coordinatorTools(rootAgent)

    const disposeRestrict = rootAgent.ctx.tools.restrict({ deny: [...COORDINATOR_ACTIVE_DENY_TOOLS] })
    const disposeTools = registerSwarmTools(
      rootAgent.ctx,
      rootAgent,
      'coordinator',
      'coordinator',
      {
        store,
        sessions,
        worktrees,
        board,
        getConfig,
        telemetry,
        getAvailableAgents: () => envProbes.getCachedAgents(),
        ensureWslStatus: () => envProbes.waitForInitialWslProbe(),
      },
    )
    const mountCoordPrompt = () => promptSvc.installCoordinator({
      sessionId: rootAgent.id,
      rootCtx: rootAgent.ctx,
      scope,
      options: {
        mode,
        ptc,
        hasUserQuestions,
        hasNotebookRecall,
        availableAgents: envProbes.getCachedAgents(),
        effectiveDefaultEnv: envProbes.getEffectiveDefaultEnv(),
      },
      getState: () => store.getState(rootAgent.session),
    })
    let disposePrompt = mountCoordPrompt()
    coordPromptRefreshers.set(rootAgent.id, (force = false) => {
      const current = coordinatorTools(rootAgent)
      if (!force && current.ptc === ptc && current.hasNotebookRecall === hasNotebookRecall) return
      ptc = current.ptc
      hasNotebookRecall = current.hasNotebookRecall
      disposePrompt()
      disposePrompt = mountCoordPrompt()
    })
    const disposeStopGate = board.installStopGate(rootAgent.ctx, rootAgent, 'coordinator')
    const disposeCoordGuards = sessions.installCoordinatorGuards(rootAgent, { hasNotebookRecall })
    const disposeQuestionHooks = humanLoop.questions.attachCoordinatorHooks(kctx.hooks, rootAgent, scope)

    const disposeStatus = kctx.hooks.on('agent/status', ({ agent, status }) => {
      if (agent.id !== rootAgent.id) return
      const state = store.getState(rootAgent.session)
      if (state === null || state.status !== 'active') return

      if (status === 'running') {
        board.clearParked(rootAgent.id)
        board.touchActivity(rootAgent.id)
        telemetry.recordTurnStart(rootAgent.id, 'coordinator')
      } else {
        telemetry.recordTurnIdle(rootAgent.id, 'coordinator')
      }
      const nextCoordState = status === 'running' ? ('working' as const) : ('waiting' as const)
      store.patchMember(
        rootAgent.session,
        state.handoffId,
        'coordinator',
        { state: nextCoordState },
        status === 'idle' ? { turnsUsed: 1 } : undefined,
        Date.now(),
      )
    }, { phase: 'telemetry', target: rootAgent.ctx, scope, label: 'adapter:coord-status' })

    board.trackRoot(rootAgent)

    rootScopes.set(rootAgent.id, () => {
      disposeStatus()
      disposeQuestionHooks()
      disposeCoordGuards()
      disposeStopGate()
      disposePrompt()
      disposeTools()
      disposeRestrict()
    })
  }

  const landMemberUnified = async (params: {
    rootAgent: Agent
    member: RosterMember
    includeFiles?: readonly string[]
    skipVerify?: boolean
    author: string
    authorRole: MemberRole | 'human'
  }): Promise<LandResult> => {
    const { rootAgent, member, includeFiles, skipVerify = false, author, authorRole } = params
    const cfg = getConfig()
    const useShadow = cfg.shadowIntegration !== false && !skipVerify
    const allowWslVerify = useShadow && isDefaultWslAllowedByHost(cfg, {
      model: rootAgent.model,
      ctx: rootAgent.ctx as { get(name: string): unknown },
    })
    const wslVerifyStatus = allowWslVerify ? await envProbes.waitForInitialWslProbe() : undefined
    const wslAvailable = wslVerifyStatus?.available === true && wslVerifyStatus?.isolatedEnvReady === true

    return await executeSingleMemberLand({
      rootAgent,
      store,
      board,
      worktrees,
      cfg,
      telemetry,
      wslAvailable,
      author,
      authorRole,
      verifyAndLandFn: shadowVerify.verifyAndLand,
      member,
      includeFiles,
      skipVerify,
    })
  }

  const unlandByIdUnified = async (
    targetSession: Session,
    landId: string,
    author = 'human',
  ): Promise<RollbackLandResult> => {
    const rootCwd = targetSession.header.cwd ?? process.cwd()
    const res = await worktrees.rollbackLand(rootCwd, landId)
    if (res.ok) {
      const st = store.getState(targetSession)
      if (st !== null) {
        store.recordRollback(targetSession, st.handoffId, res.landId, res.workerName)
        store.appendBoardPost(targetSession, {
          handoffId: st.handoffId,
          author,
          authorRole: author === 'human' ? 'human' : 'coordinator',
          tag: 'note',
          text: `[note] 已回滚合入 ${res.landId}${res.workerName ? ` (@${res.workerName})` : ''}：${res.summary}`,
          meta: { kind: 'unland', landId: res.landId, ...(res.workerName ? { member: res.workerName } : {}) },
        })
      }
    }
    return res
  }

  const startNewHandoff = (
    rootAgent: Agent,
    objective: string,
    mode: HandoffMode,
    options?: { readonly preset?: string; readonly agent?: string },
  ): { handoffId: string; kickoffPrompt: string } => {
    const existing = store.getState(rootAgent.session)
    if (existing !== null && (existing.status === 'active' || existing.status === 'paused')) {
      throw new Error('当前会话已有活跃或暂停中的 /handoff 协作，请先使用 `/handoff status` 查看、`/handoff resume` 恢复或 `/handoff cancel` 终止。')
    }

    const handoffId = `handoff-${randomUUID().slice(0, 8)}`
    const now = Date.now()
    const cfg = getConfig()
    const rootCwd = rootAgent.session.header.cwd ?? process.cwd()
    const rootModel = rootAgent.model.current()

    telemetry.ensureSession(rootAgent.id, handoffId)
    telemetry.setBudgetPolicy(rootAgent.id, {
      maxSwarmTokens: cfg.maxSwarmTokens,
      maxEstimatedCostUsd: cfg.maxEstimatedCostUsd,
    })

    const coordinatorMember: RosterMember = {
      name: 'coordinator',
      role: 'coordinator',
      state: 'working',
      sessionId: rootAgent.id,
      spawnedBy: 'human',
      workspaceMode: 'inherit',
      workspacePath: rootCwd,
      tier: 'default',
      ...(rootModel !== undefined
        ? { model: { provider: rootModel.provider, model: rootModel.model, ...(rootModel.reasoningEffort ? { reasoningEffort: String(rootModel.reasoningEffort) } : {}) } }
        : {}),
      wakeMode: 'mentions',
      waitSince: 0,
      updatedAt: now,
    }

    store.saveRoster(rootAgent.session, {
      handoffId,
      status: 'active',
      mode,
      title: objective.slice(0, 60),
      objective,
      members: [coordinatorMember],
      plan: [],
      metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
      updatedAt: now,
    })

    sessions.registerRoot(rootAgent)
    attachCoordinatorScope(rootAgent, mode)
    if (existsSync(join(rootCwd, '.git')) || existsSync(join(rootCwd, '.dsh-swarm'))) {
      queueMicrotask(() => {
        void trackBgOp(worktrees.pruneOrphanedTrees(rootCwd, collectActiveWorktreePaths(rootCwd)).catch(() => {}))
      })
    }
    return {
      handoffId,
      kickoffPrompt: buildCoordinatorKickoffPrompt(objective, mode, { ...options, ...coordinatorTools(rootAgent) }),
    }
  }

  const prepareResumeState = (rootAgent: Agent, note?: string): { state: SwarmStateView; resumeMsg: string } => {
    const state = store.getState(rootAgent.session)
    if (state === null) throw new Error('当前会话没有可恢复的 /handoff 协作记录。')
    if (state.status === 'done' || state.status === 'cancelled') {
      throw new Error(`当前协作已处于终态 (${state.status})，请发起新的 /handoff。`)
    }
    const recovery = sessions.recoverFromPersistedState(rootAgent)
    const recoveredState = recovery.state ?? state
    const now = Date.now()
    telemetry.ensureSession(rootAgent.id, recoveredState.handoffId)
    store.updateStatus(rootAgent.session, recoveredState.handoffId, 'active', undefined, now)
    store.patchMember(rootAgent.session, recoveredState.handoffId, 'coordinator', { state: 'working' }, undefined, now)
    attachCoordinatorScope(rootAgent, recoveredState.mode)
    const snapshot = buildHandoffBrief(store.getState(rootAgent.session) ?? recoveredState)
    const instruction = note?.trim()
    if (instruction) {
      store.appendBoardPost(rootAgent.session, {
        handoffId: recoveredState.handoffId, author: 'human', authorRole: 'human',
        tag: 'note', text: instruction, meta: { kind: 'resume' },
      })
    }
    const resumeMsg = [
      '[恢复协作] 先核对交接现场，按需用 read_board 查原帖。@成员名 可续接已停止的持久化会话，避免重复派工。',
      renderHandoffBrief(snapshot, 2600),
      instruction ? `用户本次补充指示：\n${instruction}` : '',
    ].filter(Boolean).join('\n\n')
    return { state: store.getState(rootAgent.session) ?? recoveredState, resumeMsg }
  }

  const pauseHandoff = async (rootAgent: Agent, reason?: string): Promise<SwarmStateView | null> =>
    withLifecycleLock(rootAgent.id, async () => {
      const state = store.getState(rootAgent.session)
      if (state === null) return null
      await sessions.pauseAllForRoot(rootAgent)
      const latest = store.getState(rootAgent.session)
      if (reason && latest !== null && latest.status === 'paused') {
        store.appendBoardPost(rootAgent.session, {
          handoffId: latest.handoffId,
          author: 'human',
          authorRole: 'human',
          tag: 'note',
          text: `[note] 协作已暂停：${reason}`,
          meta: { kind: 'pause' },
        })
      }
      return store.getState(rootAgent.session)
    })

  const resumeHandoff = async (rootAgent: Agent, note?: string): Promise<SwarmStateView | null> =>
    withLifecycleLock(rootAgent.id, async () => {
      const state = store.getState(rootAgent.session)
      if (state === null) return null
      await prepareWslProbe(rootAgent)
      const { state: activeState, resumeMsg } = prepareResumeState(rootAgent, note)
      queueMicrotask(() => {
        if (!store.isReady()) return
        const latest = store.getState(rootAgent.session)
        if (latest === null || latest.status !== 'active' || latest.handoffId !== activeState.handoffId) return
        rootAgent.followup(createSwarmDispatchMessage({
          handoffId: activeState.handoffId,
          reason: 'board-wake',
          text: resumeMsg,
        }))
      })
      return activeState
    })

  const cancelHandoff = async (rootAgent: Agent, reason = '用户已取消'): Promise<SwarmStateView | null> =>
    withLifecycleLock(rootAgent.id, async () => {
      const state = store.getState(rootAgent.session)
      if (state === null) return null
      if (state.status === 'cancelled' || state.status === 'done') return state

      if (rootAgent.status === 'running') rootAgent.cancel({ kind: 'parent' })
      detachCoordinatorScope(rootAgent.id)
      telemetry.updateShadowVerify(rootAgent.id, null)

      const now = Date.now()
      store.updateStatus(rootAgent.session, state.handoffId, 'cancelled', undefined, now)
      for (const m of state.members) {
        if (m.role === 'coordinator') {
          store.patchMember(rootAgent.session, state.handoffId, m.name, { state: 'waiting' }, undefined, now)
        } else if (m.state !== 'killed') {
          store.patchMember(rootAgent.session, state.handoffId, m.name, { state: 'stopped' }, undefined, now)
          telemetry.clearWorkerActivity(rootAgent.id, m.name)
        }
      }

      await sessions.disposeAllForRoot(rootAgent.id)
      const rootCwd = rootAgent.session.header.cwd ?? process.cwd()
      for (const m of uniqueTrees(state.members)) {
        if (m.role !== 'coordinator' && m.workspaceMode === 'tree' && m.workspacePath) {
          const tree = treeAllocation(m, state.members)
          await worktrees.removeTree(rootCwd, tree.workspacePath, tree.name)
        }
      }
      await worktrees.pruneOrphanedTrees(rootCwd, collectActiveWorktreePaths(rootCwd))
      await shadowVerify.cleanupShadowTree(rootCwd).catch(() => {})

      store.appendBoardPost(rootAgent.session, {
        handoffId: state.handoffId,
        author: 'human',
        authorRole: 'human',
        tag: 'note',
        text: `[note] 协作已终止：${reason}`,
      })
      return store.getState(rootAgent.session)
    })

  // Root-level DSH Cordis hooks via DshHookGateway (ZERO raw ctx.on!)
  kctx.hooks.on('agent/inbox/claimed', ({ agent, message }) => {
    if (agent.session.header.origin !== undefined || message.source.kind !== 'user') return
    const text = message.content
      .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
      .map(b => b.text)
      .join('')
      .trim()
    const match = /^\/(?:handoff|swarm)(?:\s+(.*))?$/is.exec(text)
    if (match === null) return

    const parsed = parseHandoffInput(match[1] ?? '')
    const existing = store.getState(agent.session)
    const stashKickoff = (promptText: string): void => {
      let byMsg = pendingHeadlessKickoffs.get(agent.id)
      if (byMsg === undefined) {
        byMsg = new Map<string, string>()
        pendingHeadlessKickoffs.set(agent.id, byMsg)
      }
      byMsg.set(String(message.id), promptText)
    }

    if (parsed.subcommand === 'resume') {
      if (existing !== null && (existing.status === 'active' || existing.status === 'paused')) {
        const { resumeMsg } = prepareResumeState(agent, parsed.argument)
        stashKickoff(resumeMsg)
      }
      return
    }
    if (parsed.subcommand !== 'start') return

    if (existing !== null && existing.status === 'active') {
      attachCoordinatorScope(agent, existing.mode)
      return
    }
    if (existing !== null && existing.status === 'paused') {
      const { resumeMsg } = prepareResumeState(agent, `${parsed.argument}\n请检查历史进度后继续推进或重新规划。`)
      stashKickoff(resumeMsg)
      return
    }

    if (parsed.preset) {
      void router.applyRoutingPreset(parsed.preset, undefined, false).catch(() => {})
    }
    const { kickoffPrompt } = startNewHandoff(agent, parsed.argument, parsed.mode, {
      preset: parsed.preset,
      agent: parsed.agent,
    })
    stashKickoff(kickoffPrompt)
  }, { phase: 'bridge', scope: kctx.scope, label: 'adapter:headless-claimed' })

  kctx.hooks.on('agent/pre-step', async ({ agent, messages }, next) => {
    if (agent.session.header.origin !== undefined || messages.length === 0) return next()
    // Optional providers can be added or removed while the coordinator is already running.
    coordPromptRefreshers.get(agent.id)?.()
    const first = messages[0]
    const byMsg = pendingHeadlessKickoffs.get(agent.id)
    const stashed = byMsg?.get(String(first.id))
    if (stashed === undefined) return next()
    byMsg!.delete(String(first.id))
    if (byMsg!.size === 0) pendingHeadlessKickoffs.delete(agent.id)

    if (envProbes.getCachedWslStatus() === undefined) {
      await prepareWslProbe(agent)
      if (envProbes.getEffectiveDefaultEnv() === 'wsl') {
        coordPromptRefreshers.get(agent.id)?.(true)
      }
    }

    const rewritten: UserMessage = { ...first, content: [{ type: 'text', text: stashed }] }
    return { kind: 'enter', messages: [rewritten, ...messages.slice(1)] }
  }, { phase: 'guard', scope: kctx.scope, label: 'adapter:headless-pre-step' })

  kctx.hooks.on('agent/created', ({ agent, source }) => {
    if (agent.session.header.origin !== undefined || source !== 'resume') return undefined
    const state = store.getState(agent.session)
    if (state === null || (state.status !== 'active' && state.status !== 'paused')) return undefined

    const recovery = sessions.recoverFromPersistedState(agent)
    const reconciled = recovery.state ?? state
    const now = Date.now()
    store.updateStatus(agent.session, reconciled.handoffId, 'paused', undefined, now)
    store.patchMember(agent.session, reconciled.handoffId, 'coordinator', { state: 'waiting' }, undefined, now)
    return undefined
  }, { phase: 'guard', scope: kctx.scope, label: 'adapter:crash-reconcile' })

  kctx.hooks.on('agent/disposed', ({ agent }) => {
    pendingHeadlessKickoffs.delete(agent.id)
    humanLoop.questions.clearSession(agent.id)
    telemetry.disposeSession(agent.id)
    if (rootScopes.has(agent.id)) {
      detachCoordinatorScope(agent.id)
      void sessions.disposeAllForRoot(agent.id)
    } else {
      sessions.unregisterRoot(agent.id)
    }
  }, { phase: 'telemetry', scope: kctx.scope, label: 'adapter:agent-disposed' })

  kctx.events.on('handoff:status', async (ev) => {
    if (ev.status !== 'done') return
    const rootAgent = ctx.agents.get(brandString<SessionId>(ev.sessionId))
    if (rootAgent === undefined) return
    detachCoordinatorScope(rootAgent.id)
    const rootCwd = rootAgent.session.header.cwd ?? process.cwd()
    await trackBgOp((async () => {
      await sessions.disposeAllForRoot(rootAgent.id)
      await shadowVerify.cleanupShadowTree(rootCwd).catch(() => {})
    })())
  }, { phase: 'bridge', scope: kctx.scope, label: 'adapter:handoff-done-cleanup' })

  const syncingAwaiting = new Set<string>()
  const sameAwaiting = (a: AwaitingHumanState | null | undefined, b: AwaitingHumanState | null | undefined): boolean => {
    if ((a ?? null) === null && (b ?? null) === null) return true
    if (a == null || b == null) return false
    return a.kind === b.kind && a.id === b.id && a.member === b.member && a.summary === b.summary
  }

  kctx.events.on('human:awaiting', (ev) => {
    if (syncingAwaiting.has(ev.sessionId)) return
    const sid = brandString<SessionId>(ev.sessionId)
    const session = ctx.agents.get(sid)?.session ?? ctx.sessions.get(sid)
    if (session === undefined || !store.isReady()) return
    queueMicrotask(() => {
      if (!store.isReady()) return
      const latest = store.getState(session)
      if (latest === null || (latest.status !== 'active' && latest.status !== 'paused')) return
      if (sameAwaiting(latest.awaitingHuman, ev.awaiting)) return
      syncingAwaiting.add(ev.sessionId)
      try {
        store.setAwaitingHuman(session, latest.handoffId, ev.awaiting)
      } finally {
        syncingAwaiting.delete(ev.sessionId)
      }
    })
  }, { phase: 'bridge', scope: kctx.scope, label: 'adapter:sync-awaiting-human' })

  const workerHooks = createWorkerHooksBridge({
    ctx, getConfig, store, board, worktrees, promptSvc,
    telemetry, sessions, envProbes, workerErrorThrottle,
  })

  return {
    workerHooks,
    startNewHandoff,
    prepareResumeState,
    prepareWslProbe,
    pauseHandoff,
    resumeHandoff,
    cancelHandoff,
    landMemberUnified,
    unlandByIdUnified,
    async disposeAll(): Promise<void> {
      pendingHeadlessKickoffs.clear()
      workerErrorThrottle.clear()
      for (const rootId of [...rootScopes.keys()]) {
        detachCoordinatorScope(rootId)
      }
      if (bgRepoOps.size > 0) {
        await Promise.allSettled([...bgRepoOps])
      }
    },
  }
}
