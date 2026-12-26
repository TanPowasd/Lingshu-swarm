/**
 * Worker lifecycle operations: `spawnWorker`, `recoverFromPersistedState`,
 * `pauseAllForRoot`, `killWorker`, `settleAndDisposeWorker`, `disposeAllForRoot`, and fork seeding.
 *
 * @module dsh-swarm/modules/orchestrator/lifecycle
 */

import { randomUUID } from 'node:crypto'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionLogOffset, type SessionEvent, type SessionId } from '@deepseek-ai/dsh-session'
import { workerScopeId } from '../../kernel/index.js'
import {
  isValidMemberName,
  parseAgentRuntimeSpec,
  type ModelTier,
  type RosterMember,
  type WorkerContextMode,
} from '../../protocol/index.js'
import {
  armIdleEviction,
  clearIdleTimer,
  drainQueue,
  releaseSlot,
  type DispatchCallbacks,
} from './dispatch.js'
import { resolveModelForRoleWithMeta } from './failover.js'
import {
  buildReadOnlyDiffBrief,
  routesEqual,
  toModelSelection,
  trimToBalancedTurnBoundary,
} from './helpers.js'
import { attachKilledTombstoneGuard } from './hooks.js'
import type {
  LiveWorkerEntry,
  OrchestratorContext,
  PersistedWorktreeRef,
  RecoverySummary,
  SpawnWorkerOptions,
} from './types.js'

export interface LifecycleCallbacks extends DispatchCallbacks {
  readonly dispatchMessage: (
    rootAgent: Agent,
    memberName: string,
    text: string,
    reason: import('../store-board/index.js').DispatchReason,
    meta?: { fromSeq?: number; toSeq?: number },
  ) => Promise<'dispatched' | 'queued'>
  readonly registerLiveHandle: (rootAgent: Agent, handoffId: string, member: RosterMember, handle: AgentHandle) => LiveWorkerEntry
}

export async function buildForkSeed(
  oc: OrchestratorContext,
  sourceSessionId: SessionId,
  signal?: AbortSignal,
): Promise<{
  sourceSessionId: SessionId
  seed: readonly SessionEvent[]
  inheritedEventCount: SessionLogOffset
  parentSource: { sessionId: SessionId; endSeq: SessionLogOffset }
} | undefined> {
  const query = oc.ctx.get('sessionQuery')
  if (query === undefined) throw new Error('dsh-swarm: fork requires ctx.sessionQuery; omit fork to spawn a fresh worker')
  const obs = await query.observeSession(sourceSessionId, { projectionMode: 'none', signal })
  try {
    const rawEvents = await obs.data.readEvents()
    const cleanPrefix = trimToBalancedTurnBoundary(rawEvents, obs.persistedEventCount)
    // A tool restriction does not redact inherited messages. Dropping individual
    // events would break session replay and leave later quotations in the seed.
    if (cleanPrefix.some(event => event.type === 'tool/call' && event.data.name === 'notebook_recall')) {
      return undefined
    }
    const endSeq = SessionLogOffset(cleanPrefix.length)
    return {
      sourceSessionId,
      seed: cleanPrefix,
      inheritedEventCount: endSeq,
      parentSource: { sessionId: sourceSessionId, endSeq },
    }
  } finally {
    obs[Symbol.dispose]()
  }
}

export async function spawnWorkerImpl(
  oc: OrchestratorContext,
  options: SpawnWorkerOptions,
  cbs: LifecycleCallbacks,
): Promise<{ member: RosterMember; agent?: Agent }> {
  const name = options.name.toLowerCase()
  if (!isValidMemberName(name)) {
    throw new Error(`dsh-swarm: invalid member name "${options.name}" (must match /^[a-z0-9][a-z0-9_-]{0,23}$/, not reserved)`)
  }
  const runtimeSpec = parseAgentRuntimeSpec(options.agent)
  if (runtimeSpec === null) throw new Error(`dsh-swarm: invalid agent runtime "${options.agent}"`)
  const state = oc.store.getState(options.rootAgent.session)
  if (state === null || state.handoffId !== options.handoffId) {
    throw new Error(`dsh-swarm: active handoff "${options.handoffId}" not found on root session`)
  }
  const existing = state.members.find(m => m.name === name)
  if (existing !== undefined) {
    if (existing.state === 'killed') {
      throw new Error(`dsh-swarm: member "${name}" was permanently killed and cannot be revived; choose a new name`)
    }
    throw new Error(`dsh-swarm: member "${name}" already exists in roster`)
  }
  if (oc.isDisposed() || !oc.store.isReady()) throw new Error('dsh-swarm: session manager is disposed')
  const spawnKey = oc.keyOf(options.rootAgent.id, name)
  if (oc.spawningKeys.has(spawnKey)) throw new Error(`dsh-swarm: member "${name}" is already being spawned`)

  oc.spawningKeys.add(spawnKey)
  oc.registerRoot(options.rootAgent)
  try {
    const effectiveTier: ModelTier = options.tier ?? (options.role === 'verifier' || options.role === 'critic' ? 'boost' : 'default')

    if (oc.isExternalSpec(runtimeSpec)) {
      if (oc.getCliRunner() === undefined) {
        throw new Error(`dsh-swarm: external agent "${runtimeSpec.id}" requires ExternalCliWorkerRunner`)
      }
      if (runtimeSpec.kind !== 'dsh' && oc.getConfig().externalAgentsEnabled === false) {
        throw new Error('dsh-swarm: external agents are disabled by configuration (externalAgentsEnabled: false)')
      }
      const extSessionId = brandString<SessionId>(`swarm-ext-${options.handoffId.slice(0, 8)}-${name}-${randomUUID().slice(0, 8)}`)
      const now = Date.now()
      const extMember: RosterMember = {
        name, role: options.role, state: 'waiting', sessionId: extSessionId, spawnedBy: options.spawnedBy,
        ...(options.treeOwner ? { treeOwner: options.treeOwner } : {}),
        workspaceMode: options.workspaceMode, workspacePath: options.wslWorkspacePath ?? options.workspacePath,
        ...(options.baseSha ? { baseSha: options.baseSha } : {}),
        ...(options.ownedPaths ? { ownedPaths: [...options.ownedPaths] } : {}),
        tier: effectiveTier, agentRuntime: runtimeSpec.id, agentEnv: runtimeSpec.env,
        contextMode: options.contextMode ?? 'fresh', wakeMode: 'mentions', waitSince: 0, updatedAt: now,
      }
      oc.store.upsertMember(options.rootAgent.session, options.handoffId, extMember, undefined, now)
      const combinedExtBrief = [options.diffSummary?.trim(), options.initialBrief?.trim()]
        .filter((s): s is string => s !== undefined && s.length > 0).join('\n\n')
      if (combinedExtBrief.length > 0) {
        await cbs.dispatchMessage(options.rootAgent, name, combinedExtBrief, 'brief', {
          fromSeq: options.initialBriefFromSeq, toSeq: options.initialBriefFromSeq,
        })
      }
      return { member: oc.store.getState(options.rootAgent.session)?.members.find(m => m.name === name) ?? extMember }
    }

    const resolvedModel = await resolveModelForRoleWithMeta(oc, options.rootAgent, options.role, effectiveTier, options.model)
    const initialModel = resolvedModel.route
    const boostEffective = effectiveTier === 'boost' ? resolvedModel.boostEffective : false

    let forkMember: RosterMember | undefined
    let forkName: string | undefined
    if (options.fork !== undefined && options.fork.trim().length > 0) {
      forkName = options.fork.trim().toLowerCase()
      forkMember = forkName === 'coordinator'
        ? state.members.find(m => m.role === 'coordinator')
        : state.members.find(m => m.name === forkName)
      if (forkName !== 'coordinator' && forkMember === undefined) {
        throw new Error(`dsh-swarm: fork source "${options.fork}" does not exist or has no session`)
      }
    }
    const sourceRoute = forkName === 'coordinator' ? oc.getRootBaselineRoute(options.rootAgent) : forkMember?.model
    const isCrossModelReview = (options.role === 'critic' || options.role === 'verifier')
      && forkName !== undefined && !routesEqual(initialModel, sourceRoute)
    let effectiveContextMode: WorkerContextMode = options.contextMode
      ?? (forkName === undefined ? 'fresh' : (isCrossModelReview ? 'diff' : 'fork'))

    let forkData: Awaited<ReturnType<typeof buildForkSeed>> | undefined
    let diffPreamble: string | undefined
    if (effectiveContextMode === 'fork' && forkName !== undefined) {
      const sourceSessionId = forkName === 'coordinator' ? options.rootAgent.id : (forkMember?.sessionId as SessionId | undefined)
      if (sourceSessionId === undefined) throw new Error(`dsh-swarm: fork source "${options.fork}" does not exist or has no session`)
      forkData = await buildForkSeed(oc, sourceSessionId, options.signal)
      if (forkData === undefined) effectiveContextMode = 'fresh'
    } else if (effectiveContextMode === 'diff' && forkMember !== undefined) {
      diffPreamble = await buildReadOnlyDiffBrief(forkMember, options.diffSummary, oc.getConfig().wslDistro)
    } else if (effectiveContextMode === 'diff' && options.diffSummary !== undefined) {
      diffPreamble = options.diffSummary.trim()
    }

    const workerSessionId = brandString<SessionId>(`swarm-${options.handoffId.slice(0, 8)}-${name}-${randomUUID().slice(0, 8)}`)
    const now = Date.now()
    const member: RosterMember = {
      name, role: options.role, state: 'waiting', sessionId: workerSessionId, spawnedBy: options.spawnedBy,
      ...(options.treeOwner ? { treeOwner: options.treeOwner } : {}),
      ...(forkName !== undefined && effectiveContextMode !== 'fresh' ? { forkedFrom: forkName } : {}),
      workspaceMode: options.workspaceMode, workspacePath: options.workspacePath,
      ...(options.baseSha ? { baseSha: options.baseSha } : {}),
      ...(options.ownedPaths ? { ownedPaths: [...options.ownedPaths] } : {}),
      tier: effectiveTier, model: initialModel,
      ...(effectiveTier === 'boost' ? { boostEffective } : {}),
      agentRuntime: runtimeSpec.id, agentEnv: runtimeSpec.env,
      routeProvider: initialModel.provider, routeModel: initialModel.model,
      contextMode: effectiveContextMode, wakeMode: 'mentions', waitSince: 0, updatedAt: now,
    }

    const agentPreset = options.rootAgent.ctx.get('agentPresets')?.composedPreset(options.rootAgent.ctx)
    const handle = await oc.ctx.agents.create({
      sessionId: workerSessionId,
      meta: {
        origin: 'side',
        ...(agentPreset !== undefined ? { agentPreset } : {}),
        parentSession: forkData?.sourceSessionId ?? options.rootAgent.id,
        cwd: options.workspacePath,
        delegationDepth: (options.rootAgent.session.header.delegationDepth ?? 0) + 1,
        ...(forkData !== undefined ? { isSeeded: true } : {}),
      },
      ...(forkData !== undefined ? { seed: forkData.seed, inheritedEventCount: forkData.inheritedEventCount, parentSource: forkData.parentSource } : {}),
      agentOptions: toModelSelection(initialModel),
      signal: options.signal,
      setup: async (agentCtx, workerAgent) => {
        await oc.configureWorkerScope(agentCtx, workerAgent, { rootAgent: options.rootAgent, handoffId: options.handoffId, member, isResume: false })
      },
    })

    const postCreateState = oc.store.isReady() ? oc.store.getState(options.rootAgent.session) : null
    if (
      oc.isDisposed() || postCreateState === null || postCreateState.handoffId !== options.handoffId
      || postCreateState.status !== 'active' || postCreateState.members.some(m => m.name === name)
    ) {
      if (handle.agent.status === 'running') handle.agent.cancel({ kind: 'parent' })
      await handle.agent.whenIdle()
      await handle.dispose()
      oc.gateway.disposeScope(workerScopeId(options.rootAgent.id, name))
      throw new Error(`dsh-swarm: spawn of "${name}" aborted because handoff state changed concurrently`)
    }

    const entry = cbs.registerLiveHandle(options.rootAgent, options.handoffId, member, handle)
    oc.store.upsertMember(options.rootAgent.session, options.handoffId, member, undefined, now)

    const combinedBrief = [diffPreamble, options.initialBrief?.trim()]
      .filter((s): s is string => s !== undefined && s.length > 0).join('\n\n')
    if (combinedBrief.length > 0) {
      await cbs.dispatchMessage(options.rootAgent, name, combinedBrief, 'brief', {
        fromSeq: options.initialBriefFromSeq, toSeq: options.initialBriefFromSeq,
      })
    } else {
      armIdleEviction(oc, entry, cbs.settleAndDisposeWorker)
    }

    const latestMember = oc.store.getState(options.rootAgent.session)?.members.find(m => m.name === name) ?? member
    return { member: latestMember, agent: handle.agent }
  } finally {
    oc.spawningKeys.delete(spawnKey)
  }
}

export function recoverFromPersistedStateImpl(oc: OrchestratorContext, rootAgent: Agent): RecoverySummary {
  oc.registerRoot(rootAgent)
  const liveNames = new Set<string>()
  for (const entry of oc.liveByKey.values()) {
    if (entry.rootSessionId === rootAgent.id && entry.disposing === null) liveNames.add(entry.name)
  }
  const { recovered, state } = oc.store.reconcileAfterRestart(rootAgent.session, liveNames)
  if (state === null) return { recovered: false, state: null, resumableMembers: [], existingWorktrees: [] }
  const resumableMembers = state.members.filter(m => m.role !== 'coordinator' && m.state !== 'killed' && m.sessionId !== undefined)
  const existingWorktrees: PersistedWorktreeRef[] = resumableMembers
    .filter(m => m.workspacePath.length > 0)
    .map(m => ({
      name: m.name, workspaceMode: m.workspaceMode, workspacePath: m.workspacePath,
      ...(m.baseSha !== undefined ? { baseSha: m.baseSha } : {}),
      ...(m.ownedPaths !== undefined ? { ownedPaths: [...m.ownedPaths] } : {}),
    }))
  return { recovered, state, resumableMembers, existingWorktrees }
}

export async function pauseAllForRootImpl(oc: OrchestratorContext, rootAgent: Agent, cbs: DispatchCallbacks): Promise<void> {
  for (let i = oc.wakeQueue.length - 1; i >= 0; i--) {
    if (oc.wakeQueue[i].rootAgent.id === rootAgent.id) oc.wakeQueue.splice(i, 1)
  }
  const entries = [...oc.liveByKey.values()].filter(e => e.rootSessionId === rootAgent.id)
  await Promise.all(entries.map(async (entry) => {
    clearIdleTimer(entry)
    entry.pendingFailoverContinue = null
    const agent = entry.handle.agent
    if (agent.status === 'running' || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0) {
      agent.cancel({ kind: 'parent' })
    }
    await agent.whenIdle()
    releaseSlot(oc, entry)
    oc.getTelemetry()?.recordTurnIdle(rootAgent.id, entry.name)
  }))
  await oc.getCliRunner()?.cancelAllForRoot(rootAgent.id)
  if (!oc.isDisposed() && oc.store.isReady()) {
    const state = oc.store.getState(rootAgent.session)
    if (state !== null && state.status === 'active') {
      const now = Date.now()
      for (const m of state.members) {
        if (m.state === 'working') oc.store.patchMember(rootAgent.session, state.handoffId, m.name, { state: 'waiting' }, undefined, now)
      }
      oc.store.updateStatus(rootAgent.session, state.handoffId, 'paused', undefined, now)
    }
  }
  drainQueue(oc, cbs)
}

export async function killWorkerImpl(
  oc: OrchestratorContext,
  rootAgent: Agent,
  memberName: string,
  reason: string | undefined,
  settle: DispatchCallbacks['settleAndDisposeWorker'],
): Promise<RosterMember> {
  const name = memberName.toLowerCase()
  const state = oc.store.getState(rootAgent.session)
  if (state === null) throw new Error('dsh-swarm: no active handoff state')
  const member = state.members.find(m => m.name === name)
  if (member === undefined) throw new Error(`dsh-swarm: unknown member "${memberName}"`)
  if (member.role === 'coordinator') throw new Error('dsh-swarm: cannot kill coordinator')

  const key = oc.keyOf(rootAgent.id, name)
  for (let i = oc.wakeQueue.length - 1; i >= 0; i--) {
    if (oc.wakeQueue[i].rootAgent.id === rootAgent.id && oc.wakeQueue[i].memberName === name) oc.wakeQueue.splice(i, 1)
  }
  oc.pendingSlots.delete(key)

  const now = Date.now()
  const tombstone: RosterMember = { ...member, state: 'killed', ...(reason ? { killReason: reason } : {}), updatedAt: now }
  oc.store.patchMember(rootAgent.session, state.handoffId, name, { state: 'killed', ...(reason ? { killReason: reason } : {}) }, undefined, now)

  if (member.sessionId !== undefined) {
    const ext = oc.externalResumed.get(brandString<SessionId>(member.sessionId))
    if (ext !== undefined) {
      if (ext.agent.status === 'running') ext.agent.cancel({ kind: 'parent' })
      attachKilledTombstoneGuard(oc, ext.agent.ctx, rootAgent.id, name)
      ext.killed = true
    }
  }

  const inflight = oc.inFlightResumes.get(key)
  if (inflight !== undefined) await inflight.catch(() => {})
  await oc.getCliRunner()?.cancel(rootAgent.id, name)
  await settle(rootAgent.id, name, 'killed')
  oc.memberFailureCounts.delete(key)
  oc.getTelemetry()?.clearWorkerActivity(rootAgent.id, name)
  return tombstone
}

export async function settleAndDisposeWorkerImpl(
  oc: OrchestratorContext,
  rootSessionId: SessionId,
  memberName: string,
  nextState: 'stopped' | 'killed' | undefined,
  cbs: DispatchCallbacks,
): Promise<void> {
  const key = oc.keyOf(rootSessionId, memberName)
  const entry = oc.liveByKey.get(key)
  if (entry === undefined) return
  if (entry.disposing !== null) {
    await entry.disposing
    return
  }
  entry.disposing = (async () => {
    clearIdleTimer(entry)
    entry.pendingFailoverContinue = null
    const agent = entry.handle.agent
    if (agent.status === 'running' || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0) {
      agent.cancel({ kind: 'parent' })
    }
    await agent.whenIdle()
    oc.liveByKey.delete(key)
    oc.liveBySessionId.delete(agent.id)
    oc.sessionUsageTargets.delete(agent.id)
    releaseSlot(oc, entry)
    oc.getTelemetry()?.clearWorkerActivity(rootSessionId, entry.name)
    await entry.handle.dispose()
    oc.gateway.disposeScope(workerScopeId(rootSessionId, entry.name))
    if (nextState === 'stopped' && !oc.isDisposed() && oc.store.isReady()) {
      const rootAgent = oc.ctx.agents.get(rootSessionId)
      if (rootAgent !== undefined) {
        const st = oc.store.getState(rootAgent.session)
        const existing = st?.members.find(m => m.name === entry.name)
        if (st !== null && existing !== undefined && existing.state !== 'killed') {
          oc.store.patchMember(rootAgent.session, st.handoffId, entry.name, { state: 'stopped' })
        }
      }
    }
  })()
  try {
    await entry.disposing
  } finally {
    drainQueue(oc, cbs)
  }
}

export async function disposeAllForRootImpl(
  oc: OrchestratorContext,
  rootSessionId: SessionId,
  settle: DispatchCallbacks['settleAndDisposeWorker'],
  unregisterRoot: (id: SessionId) => void,
): Promise<void> {
  for (let i = oc.wakeQueue.length - 1; i >= 0; i--) {
    if (oc.wakeQueue[i].rootAgent.id === rootSessionId) oc.wakeQueue.splice(i, 1)
  }
  const prefix = `${rootSessionId}::`
  for (const k of [...oc.pendingSlots]) if (k.startsWith(prefix)) oc.pendingSlots.delete(k)
  const inflight = [...oc.inFlightResumes.entries()].filter(([k]) => k.startsWith(prefix)).map(([, p]) => p)
  if (inflight.length > 0) await Promise.allSettled(inflight)
  await oc.getCliRunner()?.cancelAllForRoot(rootSessionId)
  const entries = [...oc.liveByKey.values()].filter(e => e.rootSessionId === rootSessionId)
  await Promise.allSettled(entries.map(e => settle(rootSessionId, e.name)))
  for (const k of [...oc.memberFailureCounts.keys()]) if (k.startsWith(prefix)) oc.memberFailureCounts.delete(k)
  unregisterRoot(rootSessionId)
}
