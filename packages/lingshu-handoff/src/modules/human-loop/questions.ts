/**
 * Bidirectional conflict-free Choice Cards bridge (`ask_user_question` / `user-questions/request`).
 *
 * Races main-chat `next()` against Swarm `LiveTelemetryHub` Choice Card replies via
 * `DshHookGateway` (`phase: 'guard'` -> FIFO `{ prepend: true }`), and preserves
 * timed-out `continued` questions in the Triage Inbox without passing aborted `req.signal`.
 *
 * @module dsh-swarm/modules/human-loop/questions
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { AskUserQuestionAnswer } from '@deepseek-ai/dsh-user-questions'
import {
  SwarmActionError,
  type Disposer,
  type DshHookGateway,
  type ScopeId,
} from '../../kernel/index.js'
import type {
  AnswerQuestionReply,
  PendingQuestionOption,
} from '../../protocol/index.js'
import type { LiveTelemetryHub } from '../telemetry-sse/index.js'

interface PendingQuestionMetadata {
  readonly callId?: ToolCallId
  readonly questionIds: string[]
  readonly optionsById: Map<string, string>
}

export function extractQuestionSummary(rawArgs: unknown): string {
  let obj: unknown = rawArgs
  if (typeof rawArgs === 'string') {
    try {
      obj = JSON.parse(rawArgs)
    } catch {
      return '等待您确认需求澄清问题'
    }
  }
  if (typeof obj !== 'object' || obj === null) {
    return '等待您确认需求澄清问题'
  }
  const questions = (obj as { questions?: unknown }).questions
  if (!Array.isArray(questions) || questions.length === 0) {
    return '等待您确认需求澄清问题'
  }
  const first = questions[0]
  if (typeof first !== 'object' || first === null) {
    return '等待您确认需求澄清问题'
  }
  const header = typeof (first as { header?: unknown }).header === 'string'
    ? (first as { header: string }).header.trim()
    : ''
  const question = typeof (first as { question?: unknown }).question === 'string'
    ? (first as { question: string }).question.trim()
    : ''
  if (header && question) return `${header}: ${question}`
  return question || header || '等待您确认需求澄清问题'
}

export function isPendingQuestionResult(result: unknown): boolean {
  if (typeof result !== 'object' || result === null) return false
  const rec = result as { value?: unknown; output?: unknown }
  const payload = rec.value ?? rec.output
  if (typeof payload === 'object' && payload !== null) {
    return (payload as { pending?: unknown }).pending === true
  }
  if (typeof payload === 'string') {
    try {
      const parsed = JSON.parse(payload) as { pending?: unknown }
      return parsed?.pending === true
    } catch {
      return false
    }
  }
  return false
}

export function isTimedOutQuestionError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  return (error as { code?: unknown }).code === 'ASK_TIMED_OUT'
}

/** Coordinates bidirectional `ask_user_question` Choice Cards across chat & Swarm Triage UI. */
export class HumanQuestionBridge {
  private readonly pendingMeta = new Map<SessionId, PendingQuestionMetadata>()

  constructor(private readonly telemetry: LiveTelemetryHub) {}

  /** Attach all coordinator question hooks onto `rootAgent.ctx` strictly through `DshHookGateway`. */
  attachCoordinatorHooks(
    hooks: DshHookGateway,
    rootAgent: Agent,
    scope: ScopeId,
  ): Disposer {
    const disposers: Disposer[] = []

    disposers.push(hooks.on('tools/execute', async (exec, next) => {
      if (exec.name !== 'ask_user_question') {
        return next()
      }
      if (this.telemetry.getPendingQuestion(rootAgent.id) === null) {
        this.telemetry.setAwaitingQuestion(rootAgent.id, extractQuestionSummary(exec.arguments), String(exec.callId))
      }
      try {
        return await next()
      } catch (err) {
        if (!isTimedOutQuestionError(err) && this.telemetry.getPendingQuestion(rootAgent.id) === null) {
          this.telemetry.setAwaitingQuestion(rootAgent.id, null)
        }
        throw err
      }
    }, {
      phase: 'bridge',
      target: rootAgent.ctx,
      scope,
      label: 'human-loop:question-tool-exec',
    }))

    disposers.push(hooks.on('tools/result', (exec, result) => {
      if (
        exec.name === 'ask_user_question'
        && !isPendingQuestionResult(result)
        && this.telemetry.getPendingQuestion(rootAgent.id) === null
      ) {
        this.telemetry.setAwaitingQuestion(rootAgent.id, null)
      }
    }, {
      phase: 'telemetry',
      target: rootAgent.ctx,
      scope,
      label: 'human-loop:question-tool-result',
    }))

    disposers.push(hooks.on('user-questions/request', async (req, next) => {
      const questions = req.questions ?? []
      const firstQ = questions[0]
      const summary = firstQ
        ? (firstQ.header ? `${firstQ.header}: ${firstQ.question}` : firstQ.question)
        : '等待您确认需求澄清问题'
      const optionsById = new Map<string, string>()
      const options: PendingQuestionOption[] = (firstQ?.options ?? []).map((opt, idx) => {
        const optId = opt.label.trim() || `opt-${idx + 1}`
        optionsById.set(optId, opt.label)
        return {
          id: optId,
          label: opt.label,
          ...(opt.description !== undefined ? { description: opt.description } : {}),
          value: opt.label,
          ...(idx === 0 && /推荐|\(recommended\)/i.test(opt.label) ? { recommended: true } : {}),
        }
      })
      const callId = req.wait?.callId
      const qId = (callId ?? firstQ?.id ?? `q-${randomUUID().slice(0, 8)}`).trim()
      const isApprovalIntent = firstQ?.intent?.kind === 'approval'
      const metaEntry: PendingQuestionMetadata = {
        ...(callId !== undefined ? { callId } : {}),
        questionIds: questions.map(q => q.id),
        optionsById,
      }
      this.pendingMeta.set(rootAgent.id, metaEntry)

      const mountQuestion = (timedOutInChat: boolean) => this.telemetry.setPendingQuestion(rootAgent.id, {
        id: qId,
        ...(callId !== undefined ? { callId: String(callId) } : {}),
        ...(firstQ?.header ? { title: firstQ.header } : {}),
        prompt: firstQ?.question ?? summary,
        options,
        allowFreeText: !isApprovalIntent,
        ...(firstQ?.multiSelect !== undefined ? { multiSelect: firstQ.multiSelect } : {}),
        ...(timedOutInChat ? { timedOutInChat: true } : { signal: req.signal }),
      })

      const handle = mountQuestion(false)
      let keepPending = false
      const nextPromise = next()
      void nextPromise.catch(() => {})

      const cardAnswerPromise = new Promise<{
        kind: 'card'
        ans: NonNullable<Awaited<typeof handle.promise>>
      }>((resolveCard) => {
        void handle.promise.then((ans) => {
          if (ans !== null) resolveCard({ kind: 'card', ans })
        })
      })

      try {
        const winner = await Promise.race([
          nextPromise.then((res) => ({ kind: 'next' as const, res })),
          cardAnswerPromise,
        ])
        if (winner.kind === 'next') {
          handle.clear()
          return winner.res
        }

        const selectedLabels = (winner.ans.selectedOptionIds ?? [])
          .map(id => optionsById.get(id) ?? id)
          .filter(s => s.trim().length > 0)
        const textAns = winner.ans.answer.trim()
        const resolvedSelected = selectedLabels.length > 0
          ? selectedLabels
          : (textAns ? [textAns] : [])
        const isCustom = selectedLabels.length === 0 && textAns.length > 0
        const answerPayload: AskUserQuestionAnswer = {
          answers: (questions.length > 0 ? questions : [{ id: qId }]).map((q, idx) => (
            idx === 0
              ? { id: q.id, selected: resolvedSelected, ...(isCustom ? { custom: textAns } : {}) }
              : { id: q.id, selected: textAns ? [textAns] : [] }
          )),
        }
        return answerPayload
      } catch (err) {
        if (req.wait?.timed === true && isTimedOutQuestionError(err)) {
          keepPending = true
          this.pendingMeta.set(rootAgent.id, metaEntry)
          mountQuestion(true)
        }
        throw err
      } finally {
        if (!keepPending) {
          this.pendingMeta.delete(rootAgent.id)
          handle.clear()
          this.telemetry.setPendingQuestion(rootAgent.id, null)
        }
      }
    }, {
      phase: 'guard',
      target: rootAgent.ctx,
      scope,
      label: 'human-loop:user-questions-bridge',
    }))

    disposers.push(hooks.on('agent/inbox/claimed', ({ agent, message }) => {
      if (agent.id === rootAgent.id && message.source.kind === 'user-question-reply') {
        this.pendingMeta.delete(rootAgent.id)
        this.telemetry.setPendingQuestion(rootAgent.id, null)
      }
    }, {
      phase: 'bridge',
      target: rootAgent.ctx,
      scope,
      label: 'human-loop:question-reply-claimed',
    }))

    return () => {
      let removed = false
      for (const d of disposers) {
        if (d()) removed = true
      }
      return removed
    }
  }

  /** Deliver a user reply from Swarm Choice Cards (`answerQuestion` RPC). */
  answerQuestion(params: {
    readonly ctx: Context
    readonly sessionId: string
    readonly liveAgent?: Agent
    readonly questionId: string
    readonly rawAnswer: string
    readonly selectedOptionIds?: readonly string[]
  }): AnswerQuestionReply {
    const { ctx, sessionId, liveAgent, questionId, rawAnswer, selectedOptionIds } = params
    const effectiveAnswer = rawAnswer || (selectedOptionIds?.join(', ') ?? '')
    const sid = brandString<SessionId>(sessionId)
    const pendingBefore = this.telemetry.getPendingQuestion(sessionId)
    const meta = this.pendingMeta.get(sid)
    const callIdStr = pendingBefore?.callId ?? (meta?.callId !== undefined ? String(meta.callId) : undefined)
    const uqSvc = ctx.get('userQuestions')

    if (liveAgent !== undefined && uqSvc !== undefined && callIdStr !== undefined) {
      const resolvedLabels = (selectedOptionIds ?? [])
        .map(id => meta?.optionsById.get(id) ?? id)
        .filter(s => s.trim().length > 0)
      const selected = resolvedLabels.length > 0 ? resolvedLabels : [effectiveAnswer]
      const isCustom = resolvedLabels.length === 0 && rawAnswer.length > 0
      const questionIds = meta?.questionIds && meta.questionIds.length > 0
        ? meta.questionIds
        : [questionId]
      const answerBatch: AskUserQuestionAnswer = {
        answers: questionIds.map((qid, idx) => (
          idx === 0
            ? { id: qid, selected, ...(isCustom ? { custom: rawAnswer } : {}) }
            : { id: qid, selected: [effectiveAnswer] }
        )),
      }
      try {
        const delivered = uqSvc.answer(liveAgent, brandString<ToolCallId>(callIdStr), answerBatch)
        if (delivered) {
          this.telemetry.answerPendingQuestion(sessionId, questionId, effectiveAnswer, selectedOptionIds)
          this.pendingMeta.delete(sid)
          return {
            ok: true,
            questionId,
            resolved: true,
            deliveredVia: 'userQuestions',
          }
        }
      } catch (err) {
        if (pendingBefore?.timedOutInChat === true) {
          throw SwarmActionError.badRequest(err instanceof Error ? err.message : String(err))
        }
      }
    }

    const resolved = this.telemetry.answerPendingQuestion(sessionId, questionId, effectiveAnswer, selectedOptionIds)
    if (resolved) {
      this.pendingMeta.delete(sid)
    }
    const deliveredVia: AnswerQuestionReply['deliveredVia'] = !resolved
      ? 'none'
      : (pendingBefore !== null && !pendingBefore.timedOutInChat && meta !== undefined
          ? 'foreground'
          : 'telemetry')
    return {
      ok: true,
      questionId,
      resolved,
      deliveredVia,
    }
  }

  clearSession(sessionId: string): void {
    const sid = brandString<SessionId>(sessionId)
    this.pendingMeta.delete(sid)
    this.telemetry.setPendingQuestion(sessionId, null)
  }

  disposeAll(): void {
    this.pendingMeta.clear()
  }
}
