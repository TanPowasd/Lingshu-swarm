/**
 * Human-in-the-loop approval & Choice Card question gate helpers for `LiveTelemetryHub`.
 *
 * Extracted from `hub.ts` to keep every telemetry-sse file <= 550 lines while
 * preserving strict zero-leak timers, AbortSignal cleanup, and fail-closed `'deny'` semantics.
 *
 * @module dsh-swarm/modules/telemetry-sse/gates
 */

import { randomUUID } from 'node:crypto'
import type { SwarmEventBus } from '../../kernel/index.js'
import {
  DEFAULT_APPROVAL_TIMEOUT_MS,
  type ApprovalDecision,
  type AwaitingHumanState,
  type PendingQuestionOption,
  type PendingQuestionState,
} from '../../protocol/index.js'
import { computeAwaitingHuman } from './metrics.js'
import {
  awaitingKey,
  clonePendingQuestion,
  truncateText,
  type ApprovalRequestHandle,
  type ApprovalRequestInput,
  type InternalPendingApproval,
  type InternalPendingQuestion,
  type InternalSessionState,
  type PendingApprovalRecord,
  type PendingQuestionAnswer,
  type PendingQuestionHandle,
  type PendingQuestionInput,
} from './types.js'

export interface GateContext {
  readonly now: () => number
  readonly events?: SwarmEventBus
  readonly onAwaitingHumanChange?: (sessionId: string, awaiting: AwaitingHumanState | null) => void
  readonly scheduleEmit: (st: InternalSessionState, immediate?: boolean) => void
}

export function notifyAwaitingChangeIfNeeded(st: InternalSessionState, gctx: GateContext): void {
  const next = computeAwaitingHuman(st)
  const key = awaitingKey(next)
  if (key === st.lastPublishedAwaitingKey) return
  st.lastPublishedAwaitingKey = key
  gctx.events?.emit('human:awaiting', { sessionId: st.sessionId, awaiting: next, ts: gctx.now() })
  if (gctx.onAwaitingHumanChange !== undefined) {
    try {
      gctx.onAwaitingHumanChange(st.sessionId, next)
    } catch {
      // Isolate observer failure from telemetry hot path
    }
  }
}

export function settleAllApprovalsInState(st: InternalSessionState, decision: ApprovalDecision): void {
  for (const entry of [...st.pendingApprovals]) {
    entry.resolve(decision)
  }
  st.pendingApprovals.length = 0
}

export function settlePendingQuestionInState(
  st: InternalSessionState,
  answer: PendingQuestionAnswer | null,
): void {
  const entry = st.pendingQuestion
  if (entry !== null && !entry.settled) {
    entry.settle(answer)
  }
  st.pendingQuestion = null
}

export function mountPendingQuestionInState(
  st: InternalSessionState,
  input: PendingQuestionInput | null,
  gctx: GateContext,
): PendingQuestionHandle | null {
  if (input === null) {
    settlePendingQuestionInState(st, null)
    st.questionAwaiting = null
    notifyAwaitingChangeIfNeeded(st, gctx)
    gctx.scheduleEmit(st, true)
    gctx.events?.emit('question:updated', { sessionId: st.sessionId, question: null, ts: gctx.now() })
    return null
  }

  settlePendingQuestionInState(st, null)

  const id = (input.id ?? input.callId ?? `q-${randomUUID().slice(0, 8)}`).trim() || `q-${randomUUID().slice(0, 8)}`
  const createdAt = gctx.now()
  const options: PendingQuestionOption[] = (input.options ?? []).map((opt, idx) => ({
    id: opt.id.trim() || `opt-${idx + 1}`,
    label: truncateText(opt.label, 120),
    ...(opt.description !== undefined ? { description: truncateText(opt.description, 240) } : {}),
    ...(opt.value !== undefined ? { value: opt.value } : {}),
    ...(opt.recommended === true ? { recommended: true } : {}),
  }))
  const state: PendingQuestionState = {
    id,
    ...(input.callId ? { callId: input.callId } : {}),
    sessionId: st.sessionId,
    ...(input.member ? { member: input.member.toLowerCase() } : {}),
    ...(input.title ? { title: truncateText(input.title, 120) } : {}),
    prompt: truncateText(input.prompt, 1_000),
    options,
    ...(input.allowFreeText !== undefined ? { allowFreeText: input.allowFreeText } : {}),
    ...(input.multiSelect !== undefined ? { multiSelect: input.multiSelect } : {}),
    createdAt,
    ...(input.timedOutInChat !== undefined ? { timedOutInChat: input.timedOutInChat } : {}),
  }

  if (input.signal?.aborted === true) {
    return {
      id,
      state: clonePendingQuestion(state),
      promise: Promise.resolve(null),
      clear: () => {},
    }
  }

  let resolveAnswer!: (answer: PendingQuestionAnswer | null) => void
  const promise = new Promise<PendingQuestionAnswer | null>((resolve) => {
    resolveAnswer = resolve
  })

  let entry!: InternalPendingQuestion
  const settle = (answer: PendingQuestionAnswer | null): void => {
    if (entry.settled) return
    entry.settled = true
    entry.cleanupAbort?.()
    if (st.pendingQuestion === entry) {
      st.pendingQuestion = null
      st.questionAwaiting = null
    }
    notifyAwaitingChangeIfNeeded(st, gctx)
    gctx.scheduleEmit(st, true)
    gctx.events?.emit('question:updated', { sessionId: st.sessionId, question: null, ts: gctx.now() })
    resolveAnswer(answer)
  }

  let cleanupAbort: (() => void) | null = null
  if (input.signal !== undefined) {
    const onAbort = () => { settle(null) }
    input.signal.addEventListener('abort', onAbort, { once: true })
    cleanupAbort = () => {
      input.signal?.removeEventListener('abort', onAbort)
    }
  }

  entry = { state, settle, cleanupAbort, settled: false }
  st.pendingQuestion = entry
  st.questionAwaiting = {
    kind: 'question',
    id: state.id,
    ...(state.member ? { member: state.member } : {}),
    summary: truncateText(state.title ?? state.prompt, 240),
  }
  notifyAwaitingChangeIfNeeded(st, gctx)
  gctx.scheduleEmit(st, true)
  gctx.events?.emit('question:updated', { sessionId: st.sessionId, question: clonePendingQuestion(state), ts: gctx.now() })

  return {
    id: state.id,
    state: clonePendingQuestion(state),
    promise,
    clear: () => {
      settle(null)
    },
  }
}

export function requestApprovalInState(
  st: InternalSessionState,
  input: ApprovalRequestInput,
  gctx: GateContext,
): ApprovalRequestHandle {
  const id = `appr-${randomUUID().slice(0, 8)}`
  const createdAt = gctx.now()
  const timeoutMs = Math.max(0, Math.trunc(input.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS))
  const expiresAt = createdAt + timeoutMs
  const record: PendingApprovalRecord = {
    id,
    sessionId: st.sessionId,
    member: input.member.toLowerCase(),
    toolName: input.toolName,
    summary: truncateText(input.summary, 240),
    createdAt,
    expiresAt,
    expiresAtIso: new Date(expiresAt).toISOString(),
  }

  if (input.headless === true || timeoutMs === 0 || input.signal?.aborted === true) {
    return { id, record, promise: Promise.resolve('deny') }
  }

  let resolveDecision!: (decision: ApprovalDecision) => void
  const promise = new Promise<ApprovalDecision>((resolve) => {
    resolveDecision = resolve
  })

  let entry!: InternalPendingApproval
  const finish = (decision: ApprovalDecision): void => {
    if (entry.settled) return
    entry.settled = true
    if (entry.timer !== null) clearTimeout(entry.timer)
    entry.cleanupAbort?.()
    const idx = st.pendingApprovals.indexOf(entry)
    if (idx !== -1) st.pendingApprovals.splice(idx, 1)
    notifyAwaitingChangeIfNeeded(st, gctx)
    gctx.scheduleEmit(st, true)
    resolveDecision(decision)
  }

  const timer = setTimeout(() => { finish('deny') }, timeoutMs)
  timer.unref?.()

  let cleanupAbort: (() => void) | null = null
  if (input.signal !== undefined) {
    const onAbort = () => { finish('deny') }
    input.signal.addEventListener('abort', onAbort, { once: true })
    cleanupAbort = () => {
      input.signal?.removeEventListener('abort', onAbort)
    }
  }

  entry = { record, resolve: finish, timer, cleanupAbort, settled: false }
  st.pendingApprovals.push(entry)
  notifyAwaitingChangeIfNeeded(st, gctx)
  gctx.scheduleEmit(st, true)

  return { id, record, promise }
}
