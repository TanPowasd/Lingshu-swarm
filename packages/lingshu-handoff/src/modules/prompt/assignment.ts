import { excerpt } from '../../protocol/evidence.js'
import { inspectPlan } from '../../protocol/plan.js'
import type { PlanTask, RosterMember } from '../../protocol/types.js'

/** Keep the contract out of the static system prompt. Send it once, with the dispatch. */
export function taskContract(tasks: readonly PlanTask[], plan: ReturnType<typeof inspectPlan>): string {
  const rows = tasks.slice(0, 6).map(task => {
    const unmet = plan.unmet.get(task.id)
    return [
      `[${excerpt(task.id, 48)}] ${excerpt(task.title, 120)}`,
      unmet?.length && `等待 ${excerpt(unmet.join(', '), 80)}，暂不执行`,
      task.acceptance && `验收 ${excerpt(task.acceptance, 200)}`,
    ].filter(Boolean).join(' · ')
  })
  if (tasks.length > rows.length) rows.push(`另有 ${tasks.length - rows.length} 项，请先确认范围。`)
  return rows.join('\n')
}

/** CLI runners have no DSH tools or scoped system prompt. Supply the actual guardrails explicitly. */
export function externalTurnPrompt(member: RosterMember, input: string): string {
  const scope = member.ownedPaths?.length ? `只改这些路径：${member.ownedPaths.join(', ')}。` : ''
  const role = member.role === 'worker' ? `执行分配的切片。${scope}` : '只读检查，禁止改动文件。'
  return [
    `你是 @${member.name} (${member.role})。${role}`,
    '本轮由宿主转发回复，无需调用公共板工具。首行用 [done]、[checkpoint] 或 [blocked] 标明结果。给出文件、实跑命令及结果、未验证项和下一步。',
    input,
  ].join('\n\n')
}
