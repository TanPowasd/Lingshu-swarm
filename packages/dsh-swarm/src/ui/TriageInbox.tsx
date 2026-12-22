/**
 * Mira 3-Stage "Needs You" Triage Inbox with 44px thumb-friendly Choice Cards.
 *
 *   - Stage 1 (Urgent): `pendingQuestion` bidirectional Choice Cards + `awaitingHuman` 60s command approval / question jump
 *   - Stage 2 (Intervention): Open circuit breaker alerts (`routeHealth.state === 'open'`) & `blocked` plan tasks
 *   - Stage 3 (Ready to Land): Unlanded `tree` workers ready for `预览并合入`
 *
 * Renders `null` (0 height) whenever all 3 stages are empty so calm runs stay visually spotless.
 * Strictly `import type` from `../protocol.js` (zero `zod`, zero `node:*`, zero `as any`).
 */

import { useState } from 'react'
import type {
  AwaitingHumanState,
  PendingQuestionState,
  PlanTask,
  RosterMember,
  RouteHealthSnapshot,
} from '../protocol.js'
import { formatRuntimeChip } from './HiveDagView.js'

export interface TriageInboxProps {
  readonly pendingQuestion?: PendingQuestionState | null
  readonly awaitingHuman?: AwaitingHumanState | null
  readonly routeHealth?: readonly RouteHealthSnapshot[]
  readonly plan?: readonly PlanTask[]
  readonly members?: readonly RosterMember[]
  readonly nowMs: number
  readonly busy: boolean
  readonly onAnswerQuestion: (questionId: string, answer: string, selectedOptionIds?: readonly string[]) => void
  readonly onResolveApproval: (approvalId: string, decision: 'allow' | 'deny') => void
  readonly onFocusQuestion: () => void
  readonly onOpenEnvDrawer: (tab?: 'routing' | 'agents' | 'runtime') => void
  readonly onBoostMember?: (memberName: string) => void
  readonly onPreviewLand: (member: RosterMember) => void
}

function resolveExpiresAtMs(attention: AwaitingHumanState): number | null {
  if (typeof attention.expiresAtMs === 'number' && Number.isFinite(attention.expiresAtMs) && attention.expiresAtMs > 0) {
    return attention.expiresAtMs
  }
  if (typeof attention.expiresAt === 'string' && attention.expiresAt.length > 0) {
    const parsed = Date.parse(attention.expiresAt)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

function PendingQuestionCard({
  question,
  busy,
  onAnswerQuestion,
}: {
  readonly question: PendingQuestionState
  readonly busy: boolean
  readonly onAnswerQuestion: (questionId: string, answer: string, selectedOptionIds?: readonly string[]) => void
}) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [freeText, setFreeText] = useState<string>('')

  const toggleOption = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleMultiSubmit = () => {
    const chosen = question.options.filter((opt) => selectedIds.has(opt.id))
    const parts = chosen.map((opt) => opt.value ?? opt.label)
    if (freeText.trim()) parts.push(freeText.trim())
    const answer = parts.join(', ').trim()
    if (!answer) return
    onAnswerQuestion(question.id, answer, chosen.map((opt) => opt.id))
  }

  const handleFreeTextSubmit = () => {
    const answer = freeText.trim()
    if (!answer) return
    onAnswerQuestion(question.id, answer)
  }

  return (
    <div className="sw-triage-item sw-triage-stage-1" role="region" aria-label="需要你拍板">
      <div className="sw-triage-head">
        <span className="sw-dot sw-dot-attention" aria-hidden="true" />
        <strong>
          {question.title || '需要你拍板'}
          {question.member ? ` · @${question.member}` : ''}
        </strong>
        <span className="sw-pill sw-pill-warn">待答复</span>
      </div>
      <div className="sw-triage-prompt">{question.prompt}</div>

      {question.options.length > 0 && (
        <div className="sw-choice-list" role={question.multiSelect ? 'group' : undefined} aria-label={question.prompt}>
          {question.options.map((opt) => {
            const isSelected = selectedIds.has(opt.id)
            return (
              <button
                key={opt.id}
                type="button"
                className="sw-choice-card"
                disabled={busy}
                aria-pressed={question.multiSelect ? isSelected : undefined}
                onClick={() => {
                  if (question.multiSelect) {
                    toggleOption(opt.id)
                  } else {
                    onAnswerQuestion(question.id, opt.value ?? opt.label, [opt.id])
                  }
                }}
              >
                <span className="sw-choice-copy">
                  <span className="sw-choice-label">{opt.label}</span>
                  {opt.description && <span className="sw-choice-desc">{opt.description}</span>}
                </span>
                {opt.recommended && <span className="sw-pill sw-pill-ok">推荐</span>}
              </button>
            )
          })}
        </div>
      )}

      {(question.allowFreeText || question.multiSelect || question.options.length === 0) && (
        <div className="sw-triage-free-row">
          {(question.allowFreeText || question.options.length === 0) && (
            <input
              type="text"
              className="sw-inline-input"
              value={freeText}
              aria-label="自由补充回复"
              placeholder="输入补充说明…"
              onChange={(e) => setFreeText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  if (question.multiSelect) handleMultiSubmit()
                  else handleFreeTextSubmit()
                }
              }}
            />
          )}
          <button
            type="button"
            className="sw-btn-primary"
            disabled={busy || (question.multiSelect ? selectedIds.size === 0 && !freeText.trim() : !freeText.trim())}
            onClick={question.multiSelect ? handleMultiSubmit : handleFreeTextSubmit}
          >
            提交回复
          </button>
        </div>
      )}
    </div>
  )
}

export function TriageInbox({
  pendingQuestion = null,
  awaitingHuman = null,
  routeHealth = [],
  plan = [],
  members = [],
  nowMs,
  busy,
  onAnswerQuestion,
  onResolveApproval,
  onFocusQuestion,
  onOpenEnvDrawer,
  onBoostMember,
  onPreviewLand,
}: TriageInboxProps) {
  const showApproval = Boolean(awaitingHuman && awaitingHuman.kind === 'approval')
  const showQuestionLink = Boolean(awaitingHuman && awaitingHuman.kind === 'question' && !pendingQuestion)
  const openRoutes = routeHealth.filter((r) => r.state === 'open')
  const planById = new Map(plan.map((t) => [t.id, t]))
  const blockedTasks = plan.filter((t) => {
    if (t.status !== 'blocked') return false
    const hasUnfinishedDep = (t.blockedBy ?? []).some((depId) => {
      const dep = planById.get(depId)
      return Boolean(dep && dep.status !== 'done')
    })
    return !hasUnfinishedDep
  })
  const unlandedMembers = members.filter(
    (m) =>
      m.state !== 'killed'
      && m.state !== 'working'
      && m.role !== 'coordinator'
      && m.workspaceMode === 'tree'
      && !m.landed,
  )

  const hasAny =
    Boolean(pendingQuestion)
    || showApproval
    || showQuestionLink
    || openRoutes.length > 0
    || blockedTasks.length > 0
    || unlandedMembers.length > 0

  if (!hasAny) return null

  const approvalExpiresAtMs = showApproval && awaitingHuman ? resolveExpiresAtMs(awaitingHuman) : null
  const remainingSec = approvalExpiresAtMs !== null
    ? Math.max(0, Math.ceil((approvalExpiresAtMs - nowMs) / 1000))
    : null

  return (
    <section className="sw-triage" aria-label="需要你拍板">
      {/* Stage 1: Urgent Human Decisions */}
      {pendingQuestion && (
        <PendingQuestionCard
          question={pendingQuestion}
          busy={busy}
          onAnswerQuestion={onAnswerQuestion}
        />
      )}

      {(showApproval || showQuestionLink) && awaitingHuman && (
        <div className="sw-triage-item sw-triage-stage-1" role="alert">
          <div className="sw-triage-head">
            <span className="sw-dot sw-dot-attention" aria-hidden="true" />
            <strong>
              {showApproval ? '成员请求操作审批' : '需求待确认（主对话）'}
              {awaitingHuman.member ? ` · @${awaitingHuman.member}` : ''}
            </strong>
            {remainingSec !== null && (
              <span className="sw-pill sw-pill-attention">{remainingSec}s 后自动拒绝</span>
            )}
          </div>
          {awaitingHuman.summary && <div className="sw-triage-prompt">{awaitingHuman.summary}</div>}
          <div className="sw-triage-actions">
            {showQuestionLink ? (
              <button type="button" className="sw-btn-outline" onClick={onFocusQuestion}>
                定位到提问
              </button>
            ) : awaitingHuman.id ? (
              <>
                <button
                  type="button"
                  className="sw-btn-primary"
                  disabled={busy}
                  onClick={() => onResolveApproval(awaitingHuman.id!, 'allow')}
                >
                  允许一次
                </button>
                <button
                  type="button"
                  className="sw-btn-danger"
                  disabled={busy}
                  onClick={() => onResolveApproval(awaitingHuman.id!, 'deny')}
                >
                  拒绝
                </button>
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Stage 2: Open Circuit Breakers & Blocked Tasks */}
      {openRoutes.map((route) => (
        <div key={`cb-${route.routeKey}`} className="sw-triage-item sw-triage-stage-2" role="status">
          <div className="sw-triage-head">
            <span className="sw-circuit-dot sw-circuit-dot-open" aria-hidden="true" />
            <strong>线路已熔断 · {route.provider}/{route.model}</strong>
            <span className="sw-pill sw-pill-danger">连续失败 {route.consecutiveFailures}</span>
          </div>
          {route.lastError && <div className="sw-triage-prompt">{route.lastError}</div>}
          <div className="sw-triage-actions">
            <button type="button" className="sw-btn-outline" onClick={() => onOpenEnvDrawer('routing')}>
              打开算力与环境
            </button>
          </div>
        </div>
      ))}

      {blockedTasks.map((task) => (
        <div key={`blk-${task.id}`} className="sw-triage-item sw-triage-stage-2" role="status">
          <div className="sw-triage-head">
            <span className="sw-task-id">{task.id}</span>
            <strong>{task.title}</strong>
            <span className="sw-pill sw-pill-danger">阻塞</span>
          </div>
          {task.acceptance && <div className="sw-triage-prompt">{task.acceptance}</div>}
          {task.owner && onBoostMember && (
            <div className="sw-triage-actions">
              <button type="button" className="sw-btn-outline" disabled={busy} onClick={() => onBoostMember(task.owner!)}>
                升档 @{task.owner}
              </button>
            </div>
          )}
        </div>
      ))}

      {/* Stage 3: Unlanded Worktrees Ready for Review (single-line compact bar) */}
      {unlandedMembers.map((member) => {
        const chip = formatRuntimeChip(member.agentRuntime, member.agentEnv)
        return (
          <div key={`land-${member.name}`} className="sw-triage-item sw-triage-stage-3 sw-triage-row">
            <div className="sw-triage-row-main">
              <strong className="sw-triage-row-title">@{member.name} 工作树待合入</strong>
              {chip && (
                <span className={`sw-runtime-chip${chip.isWsl ? ' sw-runtime-chip-wsl' : ''}`}>
                  {chip.label}
                </span>
              )}
              <span className="sw-pill sw-pill-ok">待验收</span>
            </div>
            <button
              type="button"
              className="sw-btn-primary sw-triage-row-btn"
              disabled={busy}
              onClick={() => onPreviewLand(member)}
            >
              预览并合入
            </button>
          </div>
        )
      })}
    </section>
  )
}
