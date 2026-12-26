/**
 * Unified `ActionRegistry` handlers for worktree inspection, selective landing,
 * transactional rollback, boost escalation, member termination, steering & rejection
 * (`previewLand`, `getFileDiff`, `landWorker`/`landMember`, `rollbackLand`, `boostWorker`,
 * `killWorker`/`killMember`, `steerWorker`, `rejectAndRetryWorker`).
 *
 * @module dsh-swarm/adapter/actions-worktree
 */

import { SwarmActionError, type ActionRegistry, type Disposer } from '../kernel/index.js'
import { hasTreePeer, treeAllocation, type LandPreviewResult, type SwarmRpcPayloads } from '../protocol/index.js'
import {
  asPayloadRecord,
  capText,
  parseStringArrayOpt,
  requireLiveRootAgent,
  requireRootSession,
  requireSessionId,
  requireWorkerName,
  type SwarmActionDeps,
} from './actions-session.js'

export function registerWorktreeActions(actions: ActionRegistry, deps: SwarmActionDeps): Disposer[] {
  const disposers: Disposer[] = []
  const regOpts = { scope: deps.scope }

  disposers.push(actions.define({
    name: 'worktree.previewLand',
    auth: 'owner',
    bindings: { rpc: 'previewLand' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const workerName = requireWorkerName(args.workerName)
      const { session } = requireRootSession(deps, sessionId, 'previewLand')
      const st = deps.store.getState(session)
      const member = st?.members.find(m => m.name === workerName)
      if (st === null || member === undefined) {
        throw SwarmActionError.notFound(`未找到成员 ${workerName}`)
      }
      const tree = treeAllocation(member, st.members)
      const preview = await deps.worktrees.previewLand(
        session.header.cwd ?? process.cwd(),
        tree.name,
        tree.workspacePath,
        member.baseSha,
        { ownedPaths: member.ownedPaths },
      )
      const errorText = preview.conflict ?? (preview.ok ? undefined : preview.summary)
      const reply: LandPreviewResult = {
        ok: preview.ok,
        workerName,
        ...(preview.baseSha !== undefined ? { baseSha: preview.baseSha } : {}),
        stat: preview.stat,
        diff: preview.diff,
        files: preview.fileEntries,
        truncated: preview.truncated,
        ...(errorText !== undefined ? { error: errorText } : {}),
      }
      return reply
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'worktree.getFileDiff',
    auth: 'owner',
    bindings: { rpc: 'getFileDiff' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const workerName = requireWorkerName(args.workerName)
      const filePath = capText(args.filePath, 1_024)
      if (filePath === undefined) {
        throw SwarmActionError.badRequest('workerName 与 filePath 均须为非空字符串')
      }
      const { session } = requireRootSession(deps, sessionId, 'getFileDiff')
      const st = deps.store.getState(session)
      const member = st?.members.find(m => m.name === workerName)
      if (st === null || member === undefined) {
        throw SwarmActionError.notFound(`未找到成员 ${workerName}`)
      }
      const tree = treeAllocation(member, st.members)
      const diff = await deps.worktrees.getFileDiff(
        session.header.cwd ?? process.cwd(),
        tree.name,
        tree.workspacePath,
        filePath,
        member.baseSha,
      )
      return { ...diff, workerName }
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'worktree.land',
    auth: 'owner',
    bindings: { rpc: ['landWorker', 'landMember'] },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const workerName = requireWorkerName(args.workerName)
      const includeFiles = parseStringArrayOpt(args.includeFiles, 'includeFiles')
      const skipVerify = args.skipVerify === true
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'landMember')
      const st = deps.store.getState(liveAgent.session)
      const member = st?.members.find(m => m.name === workerName)
      if (st === null || member === undefined) {
        throw SwarmActionError.notFound(`未找到成员 ${workerName}`)
      }
      return await deps.lifecycle.landMemberUnified({
        rootAgent: liveAgent,
        member,
        includeFiles,
        skipVerify,
        author: 'human',
        authorRole: 'human',
      })
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'worktree.rollbackLand',
    auth: 'owner',
    bindings: { rpc: 'rollbackLand' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const landId = capText(args.landId, 64)
      if (landId === undefined || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(landId)) {
        throw SwarmActionError.badRequest('landId 格式非法')
      }
      const { session } = requireRootSession(deps, sessionId, 'rollbackLand')
      return await deps.lifecycle.unlandByIdUnified(session, landId, 'human')
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'member.boost',
    auth: 'owner',
    bindings: { rpc: 'boostWorker' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const workerName = requireWorkerName(args.workerName)
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'boostWorker')
      const p = args as unknown as SwarmRpcPayloads['boostWorker']
      return await deps.sessions.switchWorkerModel(liveAgent, workerName, {
        tier: 'boost',
        model: typeof p.model === 'string' ? p.model : undefined,
        provider: typeof p.provider === 'string' ? p.provider : undefined,
        reasoningEffort: typeof p.reasoningEffort === 'string' ? p.reasoningEffort : undefined,
      })
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'member.kill',
    auth: 'owner',
    bindings: { rpc: ['killWorker', 'killMember'] },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const workerName = requireWorkerName(args.workerName)
      if (workerName === 'coordinator') {
        throw SwarmActionError.badRequest('禁止终止协调者')
      }
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'killMember')
      const st = deps.store.getState(liveAgent.session)
      const member = st?.members.find(m => m.name === workerName)
      if (st === null || member === undefined) {
        throw SwarmActionError.notFound(`未找到成员 ${workerName}`)
      }
      const rootCwd = liveAgent.session.header.cwd ?? process.cwd()
      const discardUnlanded = args.discardUnlanded === true
      const tree = treeAllocation(member, st.members)
      if (member.workspaceMode === 'tree' && member.workspacePath && !discardUnlanded && !hasTreePeer(member, st.members)) {
        const unlanded = await deps.worktrees.hasUnlandedChanges(
          rootCwd,
          tree.name,
          tree.workspacePath,
          member.baseSha,
        )
        if (unlanded.error || unlanded.hasChanges) {
          throw SwarmActionError.unlandedChanges(
            `成员 "${member.name}" 的工作树仍有未合入变更 (${unlanded.files.slice(0, 5).join(', ')})；请先预览合入，或确认放弃后传入 discardUnlanded: true。`,
            { unlandedFiles: unlanded.files },
          )
        }
      }
      const killed = await deps.sessions.killWorker(liveAgent, workerName, capText(args.reason, 4_096))
      const latest = deps.store.getState(liveAgent.session)
      if (member.workspaceMode === 'tree' && tree.workspacePath && latest?.handoffId === st.handoffId && !hasTreePeer(member, latest.members)) {
        await deps.worktrees.removeTree(rootCwd, tree.workspacePath, tree.name)
      }
      deps.telemetry.clearWorkerActivity(liveAgent.id, workerName)
      return { killed: killed.name, state: deps.store.getState(liveAgent.session) }
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'member.steer',
    auth: 'owner',
    bindings: { rpc: 'steerWorker' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const workerName = requireWorkerName(args.workerName)
      const message = capText(args.message, 16_384)
      if (message === undefined) {
        throw SwarmActionError.badRequest('workerName 与 message 均须为非空字符串')
      }
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'steerWorker')
      return await deps.board.steerWorker(liveAgent.id, workerName, message, capText(args.channel, 64))
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'member.rejectAndRetry',
    auth: 'owner',
    bindings: { rpc: 'rejectAndRetryWorker' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const workerName = requireWorkerName(args.workerName)
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'rejectAndRetryWorker')
      const reason = capText(args.reason, 8_192) ?? '验收未通过，请按反馈修正后重新提交验证。'
      return await deps.board.rejectAndRetryWorker(liveAgent.id, workerName, reason, {
        taskId: capText(args.taskId, 64),
        forceBoost: args.forceBoost === true,
      })
    },
  }, regOpts))

  return disposers
}
