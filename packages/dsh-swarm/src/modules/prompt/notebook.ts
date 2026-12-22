/**
 * Low-churn `<dsh_swarm_state>` runtime context projection and `LLMnotBook`
 * bidirectional memory helpers for the `dsh-swarm` prompt subsystem.
 *
 * KV-cache anti-inflation rules:
 * - Deliberately omits `board_head_seq` and volatile `working`/`waiting` member transitions
 *   so peer board chatter never triggers per-step `<system-reminder>` delta writes.
 * - Preserves root session `LLMnotBook` authorization by keeping the coordinator on its
 *   host model & main CWD while workers execute inside isolated worktrees.
 *
 * @module dsh-swarm/modules/prompt/notebook
 */

import type {
  PlanTask,
  RosterMember,
  SwarmStateView,
} from '../../protocol/index.js'

/** Canonical `ctx.systemPrompt.section` slot name shared by coordinator and workers. */
export const PROMPT_SECTION_NAME = 'dsh-swarm:protocol'

/** Canonical `ctx.systemPrompt.section` ordering weight. */
export const PROMPT_SECTION_ORDER = 80

/** Canonical `ctx.systemPrompt.context` slot name mounted solely on the root coordinator. */
export const PROMPT_CONTEXT_NAME = 'dsh-swarm:state'

/** Canonical `ctx.systemPrompt.context` ordering weight. */
export const PROMPT_CONTEXT_ORDER = 90

/** Retirement marker emitted when a `/handoff` session concludes and detaches coordinator scope. */
export const COORDINATOR_RETIREMENT_NOTE = '本次 /handoff 协作已结束，dsh-swarm 协调者指令已卸载。'

const NOTEBOOK_CITATION_RE = /\[(?:LLMnotBook|notebook|记忆)(?::([^\]\r\n]{1,120}))?\]/gi

/** Format an optional `ownedPaths` array as backtick-quoted inline code list (`null` when empty). */
export function formatOwnedPathsList(ownedPaths?: readonly string[]): string | null {
  if (!ownedPaths || ownedPaths.length === 0) return null
  return ownedPaths.map(p => `\`${p}\``).join(', ')
}

/**
 * Format one non-killed roster member into a coarse, turn-stable capability descriptor.
 * Strips `working`/`waiting`/`stopped` state transitions so `<dsh_swarm_state>` stays cache-calm.
 */
export function formatMemberStateTag(member: RosterMember): string {
  const runtimeTag = member.agentRuntime && member.agentRuntime !== 'dsh'
    ? `/${member.agentRuntime}`
    : ''
  const treeTag = member.workspaceMode === 'tree' ? '/tree' : ''
  const boostTag = member.tier === 'boost' ? '/boost' : ''
  const landedTag = member.landed ? '/已合入' : ''
  return `${member.name}(${member.role}${runtimeTag}${treeTag}${boostTag}${landedTag})`
}

/** Format up to `maxItems` plan tasks into concise Chinese DAG progress lines. */
export function formatPlanProgressLines(
  plan: readonly PlanTask[],
  maxItems = 12,
): string {
  if (plan.length === 0) {
    return '（尚未录入任务清单）'
  }
  return plan
    .slice(0, Math.max(1, maxItems))
    .map((t) => {
      const deps = t.blockedBy && t.blockedBy.length > 0 ? ` [依赖:${t.blockedBy.join(',')}]` : ''
      const owner = t.owner ? ` (@${t.owner})` : ''
      const boost = t.boosted ? ' [Boost]' : ''
      const fails = t.attempts > 0 ? ` [失败${t.attempts}次]` : ''
      return `- [${t.status}] ${t.id}: ${t.title}${owner}${deps}${boost}${fails}`
    })
    .join('\n')
}

/**
 * Render coarse, low-churn `<dsh_swarm_state>` snapshot for the Root Coordinator.
 * Deliberately omits `board_head_seq` and volatile `working`/`waiting` member states so peer
 * board chatter never triggers per-step `<system-reminder>` inflation or blind cursor copying.
 */
export function formatStateContext(
  state: SwarmStateView | null,
  selfName = 'coordinator',
  extraHints?: string,
): string {
  if (state === null) return ''
  const liveMembers = state.members.filter(m => m.state !== 'killed')
  const killedCount = state.members.length - liveMembers.length
  const memberParts = liveMembers.map(formatMemberStateTag)
  if (killedCount > 0) {
    memberParts.push(`已终止:${killedCount}`)
  }
  const activeMembers = memberParts.join(', ')
  const planLines = formatPlanProgressLines(state.plan, 12)

  return [
    `<dsh_swarm_state self="@${selfName}" handoff="${state.handoffId}" status="${state.status}" mode="${state.mode}">`,
    `目标：${state.objective || state.title}`,
    `成员：${activeMembers || 'coordinator'}`,
    `任务进度：\n${planLines}`,
    extraHints ? `运行提示：${extraHints}` : '',
    `</dsh_swarm_state>`,
  ].filter(Boolean).join('\n')
}

/**
 * Extract deduplicated `[LLMnotBook: <topic>]` / `[记忆: <topic>]` citations from board or brief text.
 */
export function extractNotebookCitations(text: string): readonly string[] {
  if (!text) return []
  const seen = new Set<string>()
  const out: string[] = []
  NOTEBOOK_CITATION_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = NOTEBOOK_CITATION_RE.exec(text)) !== null) {
    const topic = (match[1] ?? 'recent').trim() || 'recent'
    const key = topic.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(topic)
    }
  }
  return out
}

/** Format concise static capability line describing `notebook_recall` availability on the root session. */
export function formatNotebookCapabilityHint(hasNotebookRecall: boolean): string {
  return hasNotebookRecall ? '记忆工具：`notebook_recall` 可用' : '记忆工具：无 `notebook_recall`'
}
