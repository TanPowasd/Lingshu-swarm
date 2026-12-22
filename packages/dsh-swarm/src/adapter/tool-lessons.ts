/**
 * Shared roster formatting, `LLMnotBook` architecture-lessons compiler, and transactional
 * land finalization helpers for `dsh-swarm` tools and adapters.
 *
 * @module dsh-swarm/adapter/tool-lessons
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AdvanceDagOnLandResult, SwarmBoardRuntime, SwarmStore } from '../modules/store-board/index.js'
import type { SwarmWorktreeManager } from '../modules/workspace/index.js'
import type {
  BoardMessage,
  LandResult,
  MemberRole,
  PlanTask,
  RosterMember,
  SwarmStateView,
} from '../protocol/index.js'

export function formatRosterText(
  members: readonly RosterMember[],
  plan: readonly PlanTask[],
  headSeq: number,
): string {
  const killedCount = members.filter(m => m.state === 'killed').length
  const live = members.filter(m => m.state !== 'killed')
  const memberLines = live.map((m) => {
    const waitInfo = m.state === 'waiting' ? ` waitSince=#${m.waitSince ?? 0}(${m.wakeMode ?? 'mentions'})` : ''
    const modelInfo = m.model ? ` ${m.model.provider}/${m.model.model}${m.model.reasoningEffort ? `(${m.model.reasoningEffort})` : ''}` : ''
    const wtInfo = m.workspaceMode === 'tree' ? ` tree=${m.workspacePath}${m.landed ? '[已合入]' : ''}` : ' inherit'
    return `- @${m.name} [${m.role}/${m.state}/${m.tier}]${modelInfo}${wtInfo}${waitInfo}`
  })
  const planLines = plan.map(
    t => `- [${t.status}] ${t.id}: ${t.title}${t.owner ? ` (@${t.owner})` : ''}${t.attempts > 0 ? ` (失败${t.attempts}次)` : ''}`,
  )
  return [
    `当前活跃成员 ${live.length} 名（已终止 ${killedCount} 名）｜ 消息板 head=#${headSeq}`,
    ...memberLines,
    ...(planLines.length > 0 ? ['', '任务清单：', ...planLines] : []),
  ].join('\n')
}

/**
 * Compile `[decision]`, `[blocked]`, Boost escalation root causes, and rollback/landed deliverables
 * into a concise `## 架构决策与避坑记录` section for root session archiving (`LLMnotBook` flywheel).
 */
export function compileArchitectureLessonsSection(
  state: SwarmStateView,
  boardPosts: readonly BoardMessage[],
): string {
  const decisions = boardPosts.filter(p => p.tag === 'decision')
  const blocked = boardPosts.filter(p => p.tag === 'blocked')
  const boostedTasks = state.plan.filter(t => t.boosted === true || t.attempts > 0)
  const rolledBack = (state.landHistory ?? []).filter(e => e.rolledBack === true)
  const activeLands = (state.landHistory ?? []).filter(e => e.rolledBack !== true)

  const lines: string[] = ['## 架构决策与避坑记录']
  if (decisions.length > 0) {
    for (const d of decisions.slice(-8)) {
      const body = d.text.replace(/^\[decision\]\s*/i, '').replace(/\s+/g, ' ').trim().slice(0, 240)
      lines.push(`- **[决策 #${d.seq} @${d.author}]** ${body}`)
    }
  } else {
    lines.push('- **关键决策：** 本次协作沿用既有架构约束完成，未触发额外架构变更。')
  }

  if (blocked.length > 0 || boostedTasks.length > 0 || rolledBack.length > 0) {
    for (const b of blocked.slice(-6)) {
      const body = b.text.replace(/\s+/g, ' ').trim().slice(0, 240)
      lines.push(`- **[阻塞/驳回根因 #${b.seq} @${b.author}]** ${body}`)
    }
    for (const t of boostedTasks.slice(-6)) {
      lines.push(`- **[Boost 升档任务 ${t.id}]** ${t.title}（失败重试 ${t.attempts} 次${t.boosted ? '，已升档 Boost' : ''}）`)
    }
    for (const rb of rolledBack.slice(-4)) {
      lines.push(`- **[合入回滚 ${rb.landId}]** 成员 @${rb.member} 的合入已撤销（涉及 ${rb.files.length} 个文件）`)
    }
  } else {
    lines.push(`- **避坑/稳定性：** 零阻塞与零回滚（Boost 升档 ${state.metrics.boostEscalations} 次，故障转移 ${state.metrics.failovers} 次）。`)
  }

  if (activeLands.length > 0) {
    const fileSet = new Set<string>()
    for (const entry of activeLands) {
      for (const f of entry.files) fileSet.add(f)
    }
    const preview = [...fileSet].slice(0, 12).join(', ')
    lines.push(`- **已验证落盘文件 (${fileSet.size})：** ${preview}${fileSet.size > 12 ? ' 等' : ''}`)
  }

  return lines.join('\n')
}

/** Persist land/rollback-ledger state after a successful `landTree` / `verifyAndLand`. */
export async function finalizeSuccessfulLand(params: {
  readonly store: SwarmStore
  readonly board: SwarmBoardRuntime
  readonly worktrees: SwarmWorktreeManager
  readonly rootAgent: Agent
  readonly member: RosterMember
  readonly res: LandResult
  readonly includeFiles?: readonly string[]
  readonly author: string
  readonly authorRole: MemberRole | 'human'
}): Promise<{
  readonly fullyLanded: boolean
  readonly remainingFiles: readonly string[]
  readonly dagAdvance: AdvanceDagOnLandResult
}> {
  const { store, board, worktrees, rootAgent, member, res, includeFiles, author, authorRole } = params
  const rootCwd = rootAgent.session.header.cwd ?? process.cwd()
  const isEmptySelective = Array.isArray(includeFiles) && includeFiles.length === 0

  let remainingFiles: readonly string[] = []
  let fullyLanded = !isEmptySelective
  if (member.workspaceMode === 'tree' && !isEmptySelective) {
    const remaining = await worktrees.hasUnlandedChanges(rootCwd, member.name, member.workspacePath, member.baseSha)
    remainingFiles = remaining.files
    fullyLanded = !remaining.hasChanges
  }

  const latest = store.getState(rootAgent.session)
  if (latest !== null) {
    if (res.landId) {
      store.recordLand(rootAgent.session, latest.handoffId, {
        landId: res.landId,
        member: member.name,
        landedAt: Date.now(),
        files: [...res.appliedFiles],
      })
      if (!fullyLanded) {
        store.patchMember(rootAgent.session, latest.handoffId, member.name, { landed: false })
      }
    } else {
      store.patchMember(rootAgent.session, latest.handoffId, member.name, { landed: fullyLanded })
    }

    const dagAdvance = fullyLanded
      ? await board.advanceDagOnLand(rootAgent, member.name, res.skippedVerify !== true)
      : { completedTaskIds: [], wokenTasks: [] }

    if (res.appliedFiles.length > 0) {
      const remNote = !fullyLanded && remainingFiles.length > 0
        ? `（部分合入，仍有未合入文件：${remainingFiles.slice(0, 5).join(', ')}）`
        : ''
      store.appendBoardPost(rootAgent.session, {
        handoffId: latest.handoffId,
        author,
        authorRole,
        text: `[note] ${res.summary}${res.landId ? ` (landId: ${res.landId})` : ''}${remNote}`,
        tag: 'note',
        meta: res.landId ? { landId: res.landId, member: member.name, partialLand: !fullyLanded } : undefined,
      })
    }

    return { fullyLanded, remainingFiles, dagAdvance }
  }

  return {
    fullyLanded,
    remainingFiles,
    dagAdvance: { completedTaskIds: [], wokenTasks: [] },
  }
}
