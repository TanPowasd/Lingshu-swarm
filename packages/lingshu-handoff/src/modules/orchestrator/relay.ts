import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import {
  buildHandoffBrief, isValidMemberName, parseAgentRuntimeSpec, renderHandoffBrief, sharesTree,
  type RelayToWorkerReply, type RosterMember,
} from '../../protocol/index.js'
import { switchWorkerModelImpl } from './failover.js'
import { buildDiffBrief, resolveCrossEnvPaths } from './helpers.js'
import { spawnWorkerImpl, type LifecycleCallbacks } from './lifecycle.js'
import type { OrchestratorContext, RelayToWorkerOptions } from './types.js'

/** Leave the source resumable but stop its current writes before taking the diff. */
async function pauseWriter(oc: OrchestratorContext, root: Agent, source: RosterMember, cbs: LifecycleCallbacks) {
  const key = oc.keyOf(root.id, source.name)
  if (oc.externalActiveKeys.has(key)) await oc.getCliRunner()?.cancel(root.id, source.name)
  const ext = source.sessionId && oc.externalResumed.get(source.sessionId as SessionId)
  if (ext && ext.agent.status === 'running') {
    ext.agent.cancel({ kind: 'parent' })
    await ext.agent.whenIdle()
  }
  const live = oc.getLiveWorker(root.id, source.name)
  if (live && (live.status === 'running' || live.inbox.nextTurn.length || live.inbox.nextStep.length)) {
    await cbs.settleAndDisposeWorker(root.id, source.name, 'stopped')
  }
}

export async function relayToWorkerImpl(
  oc: OrchestratorContext,
  rootAgent: Agent,
  options: RelayToWorkerOptions,
  cbs: LifecycleCallbacks,
  killWorker: (rootAgent: Agent, memberName: string, reason?: string) => Promise<RosterMember>,
): Promise<RelayToWorkerReply> {
  const state = oc.store.getState(rootAgent.session)
  if (state === null || state.status !== 'active') {
    return { ok: false, fromWorker: options.fromWorker, toWorker: options.toWorker ?? '', targetAgent: options.targetAgent ?? 'dsh', state, error: '当前会话没有活跃的 /handoff 协作' }
  }
  const fromName = options.fromWorker.trim().toLowerCase()
  const source = state.members.find(m => m.name === fromName)
  if (source === undefined || source.role === 'coordinator' || source.state === 'killed') {
    return { ok: false, fromWorker: fromName, toWorker: options.toWorker ?? '', targetAgent: options.targetAgent ?? 'dsh', state, error: `未找到源成员 "${options.fromWorker}"` }
  }
  let targetName = options.toWorker?.trim().toLowerCase() ?? ''
  const existingTarget = state.members.find(m => m.name === targetName)
  const runtimeSpec = parseAgentRuntimeSpec(options.targetAgent ?? existingTarget?.agentRuntime ?? source.agentRuntime ?? 'dsh')
  if (runtimeSpec === null) {
    return { ok: false, fromWorker: fromName, toWorker: options.toWorker ?? '', targetAgent: options.targetAgent ?? '', state, error: `非法目标执行体 "${options.targetAgent}"` }
  }

  if (!targetName) {
    let candidate = `${fromName.slice(0, 16)}-r`
    let suffix = 2
    while (state.members.some(m => m.name === candidate)) {
      const suf = String(suffix++)
      candidate = `${fromName.slice(0, Math.max(1, 22 - suf.length))}-r${suf}`
    }
    targetName = candidate
  }
  if (!isValidMemberName(targetName)) {
    return { ok: false, fromWorker: fromName, toWorker: targetName, targetAgent: runtimeSpec.id, state, error: `非法目标成员名 "${targetName}"（仅支持小写字母/数字/-/_，最长 24 字符且不得使用保留名）` }
  }

  const fail = (error: string): RelayToWorkerReply => ({
    ok: false, fromWorker: fromName, toWorker: targetName, targetAgent: runtimeSpec.id,
    state: oc.store.getState(rootAgent.session), error,
  })
  if (targetName === fromName || existingTarget?.state === 'killed') return fail('接力目标须为不同且未终止的成员。')
  if (existingTarget && options.targetAgent && existingTarget.agentRuntime !== runtimeSpec.id) {
    return fail('目标成员的执行体与请求不一致，请换用新名称。')
  }
  const sameWorkspace = !existingTarget || sharesTree(source, existingTarget)
    || (source.workspaceMode === 'inherit' && existingTarget.workspaceMode === 'inherit')
  const transfer = sameWorkspace && (!existingTarget || existingTarget.role === source.role)
  if (!transfer && options.keepSource === false) return fail('目标角色或工作树与来源不同，无法安全终止原成员。')
  const cfg = oc.getConfig()
  const targetIsWsl = runtimeSpec.env === 'wsl'
  const { targetHostPath, targetWslPath } = resolveCrossEnvPaths({
    source, targetIsWsl, wslDistro: cfg.wslDistro,
    explicitWorkspacePath: options.workspacePath, explicitWslWorkspacePath: options.wslWorkspacePath,
  })
  const review = (existingTarget?.role ?? source.role) !== 'worker'

  if (runtimeSpec.env === 'wsl' && cfg.wslEnabled === false) return fail('当前配置已禁用 WSL。')
  if (transfer && !review) {
    const sourceKey = oc.keyOf(rootAgent.id, source.name)
    if (oc.pendingSlots.has(sourceKey) || oc.wakeQueue.some(q => q.rootAgent.id === rootAgent.id && q.memberName === fromName)) {
      return fail('源成员仍在排队，待本轮派工送达后再接力。')
    }
    if (state.members.some(m => m.name !== fromName && m.state === 'working' && m.role === 'worker' && sharesTree(source, m))) {
      return fail('同一工作树仍有其他成员正在写入，请从当前执行者发起接力。')
    }
  }

  // Prepare an idle receiver first. A failed runtime/model check leaves the sender untouched.
  let created = false
  try {
    if (!existingTarget) {
      const model = options.targetModel && options.targetProvider
        ? `${options.targetProvider}/${options.targetModel}` : options.targetModel
      await spawnWorkerImpl(oc, {
        rootAgent, handoffId: state.handoffId, name: targetName, role: source.role,
        spawnedBy: 'human', workspaceMode: source.workspaceMode, workspacePath: targetHostPath,
        ...(source.workspaceMode === 'tree' ? { treeOwner: source.treeOwner ?? fromName } : {}),
        wslWorkspacePath: targetWslPath, wslDistro: targetIsWsl ? cfg.wslDistro : undefined,
        baseSha: source.baseSha, ownedPaths: source.ownedPaths, tier: source.tier,
        contextMode: 'diff', model, agent: runtimeSpec.id,
      }, cbs)
      created = true
    } else if (options.targetModel) {
      await switchWorkerModelImpl(oc, rootAgent, targetName, { model: options.targetModel, provider: options.targetProvider })
    }
    if (transfer && !review) await pauseWriter(oc, rootAgent, source, cbs)
    const diff = options.includeDiff === false ? '' : await buildDiffBrief(source, review ? 'review' : 'relay', cfg.wslDistro)
    const latest = oc.store.getState(rootAgent.session)
    const sender = latest?.members.find(m => m.name === fromName)
    const receiver = latest?.members.find(m => m.name === targetName)
    if (latest?.handoffId !== state.handoffId || latest.status !== 'active'
      || !sender || sender.state === 'killed' || !receiver || receiver.state === 'killed') {
      throw new Error('协作或成员状态已变化，未发送接力任务。')
    }
    const brief = buildHandoffBrief(latest, fromName)
    brief.next = {
      action: review ? 'review' : 'continue',
      instruction: review ? '按当前只读角色独立验收，报告缺陷与证据。' : '核对已有成果，在自身授权范围内接续未完成项，汇报验证结果及风险。',
    }
    const note = options.note?.trim()
    const post = oc.store.appendBoardPost(rootAgent.session, {
      handoffId: state.handoffId, author: 'human', authorRole: 'human', tag: 'note',
      text: `@${targetName} [跨 Agent 接力 <- @${fromName} · ${runtimeSpec.id}] ${note || '继续推进该切片任务。'}`,
      // For an existing receiver this is an audit record. Its cursor may have older unread posts.
      recipient: created ? targetName : null,
      meta: { kind: 'relay', fromWorker: fromName, targetAgent: runtimeSpec.id },
    })
    const prompt = [
      `[跨 Agent 接力 #${post.seq}] @${targetName} 承接 @${fromName}。`,
      renderHandoffBrief(brief, 2400), diff, note ? `交接指示：${note}` : '',
    ].filter(Boolean).join('\n\n')
    await cbs.dispatchMessage(rootAgent, targetName, prompt, 'brief',
      created ? { fromSeq: post.seq, toSeq: post.seq } : undefined)
    const current = oc.store.getState(rootAgent.session)
    const member = current?.members.find(m => m.name === targetName)
    if (current?.handoffId !== state.handoffId || current.status !== 'active' || !member || member.state === 'killed') {
      return fail('接力期间协作状态已变化，已保留源成员。')
    }
    if (transfer) {
      const now = Date.now()
      const tasks = current.plan.filter(t => t.owner === fromName && t.status !== 'done')
        .map(t => ({ ...t, owner: targetName, updatedAt: now }))
      if (tasks.length) oc.store.upsertPlan(rootAgent.session, state.handoffId, tasks, false, now)
    }
    if (options.keepSource === false) await killWorker(rootAgent, fromName, `relayed-to-${targetName}`)
    return {
      ok: true, fromWorker: fromName, toWorker: targetName, targetAgent: runtimeSpec.id, seq: post.seq,
      member, state: oc.store.getState(rootAgent.session),
    }
  } catch (err) {
    const current = oc.store.getState(rootAgent.session)
    if (created && current?.handoffId === state.handoffId && current.members.some(m => m.name === fromName && m.state !== 'killed')) {
      await killWorker(rootAgent, targetName, 'relay-failed').catch(() => {})
    }
    return fail(err instanceof Error ? err.message : String(err))
  }
}
