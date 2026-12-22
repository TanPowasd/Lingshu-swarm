/**
 * 3-state human intervention controls (`steerWorker` and `rejectAndRetryWorker`).
 *
 * @module dsh-swarm/modules/store-board/board-controls
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import {
  DEFAULT_CHANNEL,
  type RejectAndRetryWorkerReply,
  type SteerWorkerReply,
} from '../../protocol/index.js'
import { WAKEUP_PREVIEW_LIMIT, type BoardSessionPort } from './board-routing.js'
import type { SwarmStore } from './store.js'

export interface BoardControlDeps {
  readonly resolveRootAgent: (rootSessionId: SessionId) => Agent | undefined
  readonly store: SwarmStore
  readonly sessions: BoardSessionPort
  readonly touchActivity: (rootSessionId: SessionId) => void
  readonly clearParked: (agentId: SessionId) => void
  readonly clearPostedOnWake: (agentId: SessionId) => void
  readonly recordDeliveredSeq: (agentId: SessionId, seq: number) => void
}

export async function runSteerWorker(
  deps: BoardControlDeps,
  rootSessionId: SessionId,
  memberName: string,
  message: string,
  channel?: string,
): Promise<SteerWorkerReply> {
  const rootAgent = deps.resolveRootAgent(rootSessionId)
  if (rootAgent === undefined) throw new Error('dsh-swarm: root session is not active')
  const state = deps.store.getState(rootAgent.session)
  if (state === null) throw new Error('dsh-swarm: 当前会话没有活跃的 /handoff 协作')
  const lowerName = memberName.toLowerCase()
  const member = state.members.find(m => m.name === lowerName)
  if (member === undefined) throw new Error(`dsh-swarm: unknown member "${memberName}"`)
  if (member.state === 'killed') throw new Error(`dsh-swarm: cannot steer permanently killed member "${lowerName}"`)
  const cleanMessage = message.trim()
  if (!cleanMessage) throw new Error('dsh-swarm: steer message cannot be empty')

  const safeChannel = typeof channel === 'string' && channel.trim().length > 0
    ? channel.trim().slice(0, 64)
    : DEFAULT_CHANNEL
  const boardText = `@${lowerName} ${cleanMessage}`
  const record = deps.store.appendBoardPost(rootAgent.session, {
    handoffId: state.handoffId,
    author: 'human',
    authorRole: 'human',
    text: boardText,
    channel: safeChannel,
    meta: { kind: 'steer' },
  })
  deps.touchActivity(rootAgent.id)
  const targetSid = member.role === 'coordinator'
    ? rootAgent.id
    : (member.sessionId ? brandString<SessionId>(member.sessionId) : undefined)
  if (targetSid !== undefined) {
    deps.clearParked(targetSid)
    deps.clearPostedOnWake(targetSid)
  }
  const delivery = await deps.sessions.steerMember(
    rootAgent,
    lowerName,
    `[人工即时改向 #${record.seq}] ${cleanMessage}`,
    'steer',
  )
  if (delivery !== 'queued' && targetSid !== undefined && boardText.length <= WAKEUP_PREVIEW_LIMIT) {
    deps.recordDeliveredSeq(targetSid, record.seq)
  }
  if (member.state !== 'working') {
    deps.store.patchMember(rootAgent.session, state.handoffId, lowerName, { state: 'working' })
  }
  return {
    ok: true,
    workerName: lowerName,
    delivery,
    seq: record.seq,
    state: deps.store.getState(rootAgent.session),
  }
}

export async function runRejectAndRetryWorker(
  deps: BoardControlDeps,
  rootSessionId: SessionId,
  memberName: string,
  reason: string,
  forceBoostOrOptions?: boolean | { readonly taskId?: string; readonly forceBoost?: boolean },
): Promise<RejectAndRetryWorkerReply> {
  const rootAgent = deps.resolveRootAgent(rootSessionId)
  if (rootAgent === undefined) throw new Error('dsh-swarm: root session is not active')
  const state = deps.store.getState(rootAgent.session)
  if (state === null) throw new Error('dsh-swarm: 当前会话没有活跃的 /handoff 协作')
  const lowerName = memberName.toLowerCase()
  const member = state.members.find(m => m.name === lowerName)
  if (member === undefined || member.role === 'coordinator') {
    throw new Error(`dsh-swarm: unknown worker "${memberName}"`)
  }
  if (member.state === 'killed') {
    throw new Error(`dsh-swarm: cannot reject permanently killed member "${lowerName}"`)
  }

  const forceBoost = typeof forceBoostOrOptions === 'boolean'
    ? forceBoostOrOptions
    : forceBoostOrOptions?.forceBoost === true
  const taskId = typeof forceBoostOrOptions === 'object' && forceBoostOrOptions !== null
    ? forceBoostOrOptions.taskId
    : undefined
  const esc = await deps.sessions.recordFailureAndEscalateIfNeeded(
    rootAgent,
    lowerName,
    { ...(taskId !== undefined ? { taskId } : {}), forceBoost },
  )
  const cleanReason = reason.trim() || '验收未通过，请按反馈修正后重新提交验证。'
  const boostNote = esc.escalated && esc.model
    ? `（已自动升档 Boost: ${esc.model.provider}/${esc.model.model}${esc.model.reasoningEffort ? `:${esc.model.reasoningEffort}` : ''}）`
    : ''
  const boardText = `@${lowerName} [blocked] 驳回重做（第 ${esc.attempts} 次）${boostNote}：${cleanReason}`
  const record = deps.store.appendBoardPost(rootAgent.session, {
    handoffId: state.handoffId,
    author: 'human',
    authorRole: 'human',
    tag: 'blocked',
    text: boardText,
    meta: {
      kind: 'reject-retry',
      attempts: esc.attempts,
      escalated: esc.escalated,
      ...(taskId !== undefined ? { taskId } : {}),
    },
  })
  deps.touchActivity(rootAgent.id)
  const targetSid = member.sessionId ? brandString<SessionId>(member.sessionId) : undefined
  if (targetSid !== undefined) {
    deps.clearParked(targetSid)
    deps.clearPostedOnWake(targetSid)
  }
  const delivery = await deps.sessions.steerMember(
    rootAgent,
    lowerName,
    `[驳回重做 #${record.seq}] 第 ${esc.attempts} 次重试${boostNote}：${cleanReason}`,
    'reject-retry',
  )
  if (delivery !== 'queued' && targetSid !== undefined && boardText.length <= WAKEUP_PREVIEW_LIMIT) {
    deps.recordDeliveredSeq(targetSid, record.seq)
  }
  const latestMember = deps.store.getState(rootAgent.session)?.members.find(m => m.name === lowerName)
  if (latestMember !== undefined && latestMember.state !== 'working') {
    deps.store.patchMember(rootAgent.session, state.handoffId, lowerName, { state: 'working' })
  }
  return {
    ok: true,
    workerName: lowerName,
    attempts: esc.attempts,
    escalated: esc.escalated,
    delivery,
    ...(esc.model !== undefined ? { model: esc.model } : {}),
    seq: record.seq,
    state: deps.store.getState(rootAgent.session),
  }
}
