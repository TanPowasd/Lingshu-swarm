import { clip, excerpt } from './evidence.js'
import type { BoardMessage, RollbackEntry, SwarmStateView } from './types.js'

type Post = Pick<BoardMessage, 'seq' | 'author' | 'authorRole' | 'tag' | 'text'>

function field(value: string, size = 170): string {
  const escaped = excerpt(value, size).replace(/<(?=[a-z/!?])/gi, '&lt;').replace(/\](?=\s*[(\[])/g, '\\]')
    .replace(/`/g, '\\`')
  return clip(escaped, size)
}

function landLine(entry: RollbackEntry): string {
  const files = entry.files.slice(0, 3).map(f => field(f, 68)).join(', ')
  const label = entry.rolledBack ? '已回滚，不能算作当前交付'
    : entry.verification === 'passed' ? '影子验证通过'
    : entry.verification === 'skipped' ? '已跳过影子验证' : '无影子验证记录'
  const command = !entry.rolledBack && entry.verifyCommand ? ' · ' + field(entry.verifyCommand, 100) : ''
  return `- **${label}** · ${field(entry.landId, 70)} · ${files}${entry.files.length > 3 ? ' 等' : ''}${command}`
}

function decisionLines(posts: readonly Post[]): string[] {
  // A worker proposal or a quoted notebook excerpt is not an adopted decision.
  return posts.filter(p => p.tag === 'decision' && (p.authorRole === 'coordinator' || p.authorRole === 'human'))
    .slice(-6).reverse().map(p => {
      const body = field(p.text.replace(/^\[decision\]\s*/i, ''), 240)
      return `- **[决策 #${p.seq} @${field(p.author, 30)}]** ${body}`
    })
}

function tests(state: SwarmStateView, posts: readonly Post[]): string[] {
  const recent = (state.landHistory ?? []).slice(-6).reverse()
  const reviews = posts.filter(p => p.authorRole === 'verifier' && p.tag === 'done').slice(-2).reverse()
  return [
    ...recent.map(landLine),
    ...reviews.map(p => `- 验证者自报 #${p.seq} · ${field(p.text)}`),
    ...(!recent.length && !reviews.length ? ['- 暂无合入或验证者记录，请在主树另行核对。'] : []),
  ]
}

/** Select whole lines so the length cap cannot turn a rollback into a verified land. */
function bounded(lines: readonly string[], limit = 3000): string {
  const notice = '\n\n内容已节选，请回原协作核对完整记录。'
  let text = ''
  for (const line of lines) {
    if (text.length + line.length + 1 > limit - notice.length) return text + notice
    text += (text ? '\n' : '') + line
  }
  return text
}

/** A root-visible recap. Do not infer a cause or a resolution from a failure report. */
export function compileArchitectureLessonsSection(state: SwarmStateView, posts: readonly Post[]): string {
  const decisions = decisionLines(posts)
  const blocked = posts.filter(p => p.tag === 'blocked').slice(-4).reverse()
  const retries = state.plan.filter(t => t.boosted || t.attempts > 0).slice(-4)
  return bounded([
    '## 架构决策与避坑记录',
    ...tests(state, posts),
    ...(decisions.length ? decisions : ['- 未记录明确的协调者或用户决策。']),
    ...blocked.map(p => `- 历史阻塞 #${p.seq} @${field(p.author, 30)} · ${field(p.text)}`),
    ...retries.map(t => `- **[${t.boosted ? 'Boost 升档任务' : '重试任务'} ${field(t.id, 48)}]** ${field(t.title, 96)}（记录失败 ${t.attempts} 次）`),
  ], 2400)
}

/** The same reviewable draft is available in the UI, the slash command and the offline CLI.
 * No notebook access, model call, user authorization, automatic publication or board mutation. */
export function renderNotebookDraft(state: SwarmStateView): string {
  const posts = [...(state.earlierEvidence ?? []), ...state.board]
  const decisions = decisionLines(posts)
  const open = state.plan.filter(t => t.status !== 'done')
  const rollbacks = (state.landHistory ?? []).filter(l => l.rolledBack)
  const unchecked = (state.landHistory ?? []).filter(l => !l.rolledBack && l.verification !== 'passed')
  let omitted = state.truncatedBeforeSeq > 1 || (state.landHistory?.length ?? 0) > 6
    || posts.filter(p => p.tag === 'decision').length > 6 || open.length > 3
    || posts.filter(p => p.tag === 'done' && p.authorRole === 'verifier').length > 2
  const risks = [
    open.length && `${open.length} 项未完成`,
    rollbacks.length && `${rollbacks.length} 次回滚`,
    unchecked.length && `${unchecked.length} 次合入缺少验证通过的记录`,
  ].filter(Boolean)
  const records = tests(state, posts)
  const pending = open.slice(0, 3).map(t => `- 待核对 [${t.status}] ${field(t.id, 44)} · ${field(t.title, 100)}`)
  const lines = () => [
    '# 项目记忆草稿 · ' + field(state.title || state.objective, 90),
    `> ${field(state.handoffId, 72)} · 截至公共板 #${state.boardHeadSeq} · ${state.status}`,
    ...(risks.length ? ['> 待核对 · ' + risks.join(' · ')] : []),
    '',
    '## 已记录的决定',
    ...(decisions.length ? decisions : ['- 尚无明确记录。不从成员建议或执行结果推断决策。']),
    '',
    '## 合入及复核依据',
    ...records,
    '',
    '## 适用范围',
    `- 目标 · ${field(state.objective || state.title, 260)}`,
    ...pending,
    '- 供人工复核。影子验证与成员自报不能替代当前主树验收。',
    ...(omitted ? ['- 已节选。请核对原帖与完整合入历史。'] : []),
  ]
  // Preserve the latest decision, verification record and open task even on crowded boards.
  const sections = [decisions, records, pending]
  const length = (rows: string[]) => rows.join('\n').length
  while (length(lines()) > 3000) {
    const largest = sections.filter(rows => rows.length > 1).sort((a, b) => length(b) - length(a))[0]
    if (!largest) break
    largest.pop()
    omitted = true
  }
  const draft = lines()
  return length(draft) <= 3000 ? draft.join('\n') : bounded(draft)
}
