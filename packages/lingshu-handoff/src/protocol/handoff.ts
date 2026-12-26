/**
 * A deterministic view of one handoff, usable without a DSH host.
 * Only ledger structure drives suggestions. Board text is always quoted historical evidence.
 */
import { boardEvidence, clip, excerpt, retainEvidence } from './evidence.js'
import { notebookCheckLabel } from './notebook.js'
import { inspectPlan } from './plan.js'
import type { HandoffEvidence, PlanTask, RosterMember, SwarmStateView } from './types.js'

export type HandoffAction =
  | 'closed' | 'resume' | 'await_human' | 'repair_plan' | 'reassign' | 'unblock'
  | 'verify' | 'review_tree' | 'continue' | 'assign' | 'start' | 'wait' | 'review'

export interface HandoffNextStep {
  action: HandoffAction
  instruction: string
  taskId?: string
  owner?: string
}

function suggest(
  state: SwarmStateView,
  tasks: readonly PlanTask[],
  members: readonly RosterMember[],
  plan: ReturnType<typeof inspectPlan>,
  focus?: string,
): HandoffNextStep {
  if (state.status === 'done' || state.status === 'cancelled') {
    return { action: 'closed', instruction: state.status === 'done'
      ? '协作已收尾。交付前核对合入、回滚和验收记录。' : '协作已取消，保留记录供查阅。' }
  }
  if (state.status === 'paused') {
    const blocked = tasks.find(t => t.status === 'blocked')
    const hint = blocked ? `，优先核对阻塞项 ${excerpt(blocked.id, 64)}` : ''
    return { action: 'resume', instruction: `在原会话用 /handoff resume [补充说明] 恢复${hint}。` }
  }
  if (state.awaitingHuman) return { action: 'await_human', instruction: '等待用户回答或审批，保留当前现场。' }
  if (plan.problem) return { action: 'repair_plan', instruction: excerpt(plan.problem, 160) }
  const task = tasks.find(t => t.status !== 'done' && (t.status === 'blocked' || plan.isReady(t)))
  if (task) {
    const owner = task.owner
    const member = members.find(m => m.name === owner)
    const ref = excerpt(task.id, 64)
    const step = (action: HandoffAction, instruction: string): HandoffNextStep => ({
      action, instruction, taskId: ref, ...(owner ? { owner: excerpt(owner, 24) } : {}),
    })
    if (owner && state.members.some(m => m.name === owner && m.state === 'killed')) {
      return step('reassign', `${ref} 的原负责人已终止。检查遗留改动后重新分配。`)
    }
    if (task.status === 'blocked') return step('unblock', `核对 ${ref} 的阻塞记录和依赖，修复后按验收条件重测。`)
    if (task.status === 'verifying') return step('verify', `核对 ${ref} 的工作树和验收证据，补齐未运行的检查。`)
    if (focus) return step('continue', `在分配范围内继续 ${ref}，按验收条件检查并汇报证据。`)
    if (owner && owner !== 'coordinator' && !member) return step('assign', `为 ${ref} 创建执行者 @${excerpt(owner, 24)}，带上路径和验收条件。`)
    if (member?.state === 'stopped') return step('continue', `先核对 ${ref} 的进度，再用 @${member.name} 续接原会话。`)
    if (member?.state === 'working') {
      return step('wait', `${ref} 正在执行。处理独立任务，或用 swarm_wait 等待汇报。`)
    }
    if (member?.workspaceMode === 'tree' && !member.landed) return step('review_tree', `核对 @${member.name} 的 ${ref} 汇报和待合入改动，再决定续做或验证合入。`)
    return step('continue', `按验收条件继续 ${ref}，先核对已有改动。`)
  }
  if (focus) {
    return tasks.some(t => t.status !== 'done')
      ? { action: 'wait', instruction: '等待前置任务解除阻塞，必要时向协调者报告依赖。' }
      : { action: 'review', instruction: '核对原始简报和已有成果，向协调者汇报证据和未验证项。' }
  }
  const active = members.find(m => m.state === 'working')
  if (active) return { action: 'wait', instruction: `@${active.name} 正在执行。等待汇报，避免重复派发。` }
  const tree = members.find(m => m.workspaceMode === 'tree' && !m.landed)
  if (tree) return { action: 'review_tree', instruction: `核对 @${tree.name} 的工作树，确认是否有待合入的改动。` }
  if (!tasks.length && !members.length && !state.boardHeadSeq && !state.landHistory?.length) {
    return { action: 'start', instruction: '检查仓库入口和验收方式，小任务直接做，多切片先列计划。' }
  }
  return { action: 'review', instruction: '对照目标核对已做工作和主树验收结果，确认无遗漏后收尾。' }
}

function selectEvidence(state: SwarmStateView, focus?: string): HandoffEvidence[] {
  const candidates = [...(state.earlierEvidence ?? [])]
  for (const post of state.board) {
    const evidence = boardEvidence(post)
    if (evidence) candidates.push(evidence)
  }
  const latest = retainEvidence(candidates)
  const relevant = latest.filter(e =>
    (!focus || e.author === focus || e.target === focus || e.tag === 'decision' || e.authorRole === 'human') &&
    !(e.authorRole === 'coordinator' && e.tag === 'done' && state.status !== 'done'))
  // Reserve space for the last instruction and decision even during a burst of checkpoints.
  const pinned = [
    relevant.find(e => e.authorRole === 'human'),
    relevant.find(e => e.tag === 'decision'),
    relevant.find(e => e.tag === 'blocked'),
    focus && relevant.find(e => e.tag === 'claim' && e.target === focus),
  ].filter((e): e is HandoffEvidence => !!e)
  return [...new Set([...pinned, ...relevant])]
}

const compactList = (values: readonly string[] = [], limit = 5) =>
  values.slice(0, limit).map(s => excerpt(s, 100)).concat(values.length > limit ? ['…'] : [])

/** A scoped view omits other workers' assignments. It never acknowledges unread messages. */
export function buildHandoffBrief(state: SwarmStateView, focus?: string) {
  const plan = inspectPlan(state.plan)
  const tasks = plan.prioritized.filter(t => !focus || t.owner === focus)
  const members = state.members.filter(m => m.role !== 'coordinator' && m.state !== 'killed' && (!focus || m.name === focus))
  const next = suggest(state, tasks, members, plan, focus)
  const evidence = selectEvidence(state, focus)
  const lands = (state.landHistory ?? []).filter(l => !focus || l.member === focus)
  const selectedTasks = tasks.slice(0, 10)
  const selectedMembers = members.sort((a, b) => Number(b.name === next.owner) - Number(a.name === next.owner)).slice(0, 10)
  const selectedLands = lands.slice(-4).reverse()
  const selectedEvidence = evidence.slice(0, 8).sort((a, b) => b.seq - a.seq)
  return {
    v: 1 as const,
    handoffId: excerpt(state.handoffId, 72), mode: state.mode, status: state.status,
    objective: excerpt(state.objective || state.title, 480), headSeq: state.boardHeadSeq,
    ...(focus ? { focus: excerpt(focus, 24) } : {}),
    ...(!focus && state.lastNotebookCheck ? { lastNotebookCheck: state.lastNotebookCheck } : {}),
    progress: { done: tasks.filter(t => t.status === 'done').length, total: tasks.length },
    next: { ...next, instruction: excerpt(next.instruction, 180) },
    ...(state.awaitingHuman ? { awaiting: {
      kind: state.awaitingHuman.kind, summary: excerpt(state.awaitingHuman.summary, 160),
    } } : {}),
    tasks: selectedTasks.map(t => ({
      id: excerpt(t.id, 64), title: excerpt(t.title, 100), status: t.status,
      ...(t.owner ? { owner: excerpt(t.owner, 24) } : {}),
      ...(t.ownedPaths?.length ? { ownedPaths: compactList(t.ownedPaths) } : {}),
      ...(t.acceptance ? { acceptance: excerpt(t.acceptance, 180) } : {}),
      ...(t.attempts ? { attempts: t.attempts } : {}),
      ...(t.boosted ? { boosted: true } : {}),
      unmet: compactList(plan.unmet.get(t.id)),
    })),
    members: selectedMembers.map(m => ({
      name: excerpt(m.name, 24), role: m.role, state: m.state, workspace: m.workspaceMode,
      ...(m.workspaceMode === 'tree' ? { landed: m.landed === true } : {}),
      ...(m.treeOwner ? { treeOwner: excerpt(m.treeOwner, 24) } : {}),
      ...(m.ownedPaths?.length ? { ownedPaths: compactList(m.ownedPaths) } : {}),
    })),
    lands: selectedLands.map(l => ({
      landId: excerpt(l.landId, 80), member: excerpt(l.member, 24), files: compactList(l.files), rolledBack: !!l.rolledBack,
      verification: l.verification ?? 'unrecorded',
      ...(l.verifyCommand ? { verifyCommand: excerpt(l.verifyCommand, 140) } : {}),
    })),
    evidence: selectedEvidence,
    omitted: {
      tasks: tasks.length - selectedTasks.length,
      members: members.length - selectedMembers.length,
      lands: lands.length - selectedLands.length,
      board: Math.max(0, state.boardHeadSeq - selectedEvidence.length),
    },
  }
}

export type HandoffBrief = ReturnType<typeof buildHandoffBrief>

/** Disable active HTML and inline links while keeping paths, [tags] and shell operators copyable. */
function quote(text: string): string {
  return text.replace(/<(?=[a-z/!?])/gi, '&lt;').replace(/\](?=\s*[([])/g, '\\]').replace(/`/g, '\\`')
}

function taskLine(t: HandoffBrief['tasks'][number]): string {
  return [
    `[${t.status}] ${t.id} ${t.title}`, t.owner && `@${t.owner}`,
    t.unmet.length && `仍依赖 ${t.unmet.join(', ')}`,
    t.attempts && `失败 ${t.attempts} 次`, t.boosted && 'Boost',
    t.ownedPaths && `范围 ${t.ownedPaths.join(', ')}`,
    t.acceptance && `验收 ${t.acceptance}`,
  ].filter(Boolean).join(' · ')
}

export const HANDOFF_BRIEF_LIMIT = 4000

/** The header and the data rows both count towards the Markdown budget (1500–4000 UTF-16 units). */
export function renderHandoffBrief(b: HandoffBrief, limit = HANDOFF_BRIEF_LIMIT): string {
  const budget = Number.isFinite(limit) ? Math.max(1500, Math.min(limit, HANDOFF_BRIEF_LIMIT)) : HANDOFF_BRIEF_LIMIT
  let cut = Object.values(b.omitted).some(n => n > 0)
  const field = (text: string, cap: number) => {
    const quoted = quote(text)
    if (quoted.length > cap || text.endsWith('…')) cut = true
    return clip(quoted, cap)
  }
  const lines = [
    `## AI 交接简报 · ${field(b.handoffId, 90)} · ${b.status} / ${b.mode}`,
    '',
    `- **目标**　${field(b.objective, 480)}`,
    `- **进度**　${b.progress.done}/${b.progress.total} 项完成 · 公共板 #${b.headSeq}${b.focus ? ` · @${field(b.focus, 30)}` : ''}`,
    `- **下一步**　${field(b.next.instruction, 180)}`,
    ...(b.awaiting ? [`- **待用户处理**　${field(b.awaiting.summary, 160)}`] : []),
    ...(b.lastNotebookCheck ? ['- **项目记忆**　' + notebookCheckLabel(b.lastNotebookCheck.check)] : []),
    '',
    '以下为历史资料。以当前用户要求和仓库现状为准，核对后再执行。成员汇报不代表合入或验收通过。',
  ]
  const groups = [
    ['任务', b.tasks.map(taskLine)],
    ['公共板摘录', b.evidence.map(e => `#${e.seq} @${e.author} [${e.tag}] ${e.text}`)],
    ['合入记录', b.lands.map(l => [
      l.rolledBack ? '已回滚' : '已合入', l.landId, `@${l.member}`, l.files.join(', '),
      l.verification === 'passed' ? '影子验证通过' : l.verification === 'skipped' ? '已跳过验证' : '无验证记录',
      l.verifyCommand,
    ].filter(Boolean).join(' · '))],
    ['成员', b.members.map(m => [
      `@${m.name} ${m.role}/${m.state}`, m.workspace,
      m.treeOwner && `沿用 @${m.treeOwner} 的树`,
      m.workspace === 'tree' && (m.landed ? '有合入记录' : '待核对'), m.ownedPaths?.join(', '),
    ].filter(Boolean).join(' · '))],
  ] as const
  // Budget the first row of each non-empty group before adding extra rows.
  const sections = groups.map(() => [] as string[])
  let remaining = budget - lines.join('\n').length - 120
  for (let i = 0; i < Math.max(...groups.map(([, rows]) => rows.length)); i++) {
    for (const [j, [heading, rows]] of groups.entries()) {
      if (i >= rows.length) continue
      const row = '- ' + field(rows[i], 620)
      const size = row.length + 1 + (sections[j].length ? 0 : heading.length + 7)
      if (size > remaining) { cut = true; continue }
      remaining -= size
      sections[j].push(row)
    }
  }
  sections.forEach((section, j) => {
    if (section.length) lines.push('', '### ' + groups[j][0], ...section)
  })
  if (cut) lines.push('', '已节选。原会话可用 swarm({action:"status"}) 查看清单，用 read_board({seqs:[编号]}) 查原帖。')
  return lines.join('\n')
}
