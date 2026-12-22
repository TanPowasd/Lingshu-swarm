/**
 * Slash command transport adapter (`/handoff` & `/swarm` alias), Chinese status table,
 * and Markdown export renderer (`LLMnotBook` architecture-lessons archive).
 *
 * @module dsh-swarm/adapter/command-adapter
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SwarmRouter } from '../modules/router/index.js'
import { createSwarmDispatchMessage, type SwarmStore } from '../modules/store-board/index.js'
import {
  extractScreenshots,
  type AutoDispatchDecision,
  type AutoDispatchMode,
  type BoardMessage,
  type HandoffMode,
  type LandResult,
  type MemberRole,
  type RollbackLandResult,
  type RosterMember,
  type SwarmStateView,
} from '../protocol/index.js'
import { compileArchitectureLessonsSection } from './tool-handlers.js'

export interface ParsedHandoffInput {
  readonly subcommand: 'start' | 'auto' | 'status' | 'pause' | 'resume' | 'cancel' | 'land' | 'unland' | 'export'
  readonly mode: HandoffMode
  readonly argument: string
  readonly preset?: string
  readonly agent?: string
  readonly force?: boolean
}

function parseStartFlags(rawText: string): {
  readonly mode: HandoffMode
  readonly objective: string
  readonly preset?: string
  readonly agent?: string
  readonly force: boolean
} {
  let mode: HandoffMode = 'swarm'
  let preset: string | undefined
  let agent: string | undefined
  let force = false
  const tokens = rawText.trim() ? rawText.trim().split(/\s+/) : []
  const rest: string[] = []
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]
    const lower = tok.toLowerCase()
    if (lower === '--fast' || lower === '--mode=fast') mode = 'fast'
    else if (lower === '--boost' || lower === '--mode=boost') mode = 'boost'
    else if (lower === '--team' || lower === '--teamwork' || lower === '--mode=team' || lower === '--mode=teamwork') mode = 'teamwork'
    else if (lower === '--mode=swarm') mode = 'swarm'
    else if (lower === '--force') force = true
    else if (lower === '--preset' && i + 1 < tokens.length) {
      const val = tokens[i + 1].trim()
      if (val) preset = val
      i += 1
    } else if (lower.startsWith('--preset=')) {
      const val = tok.slice('--preset='.length).trim()
      if (val) preset = val
    } else if (lower === '--agent' && i + 1 < tokens.length) {
      const val = tokens[i + 1].trim()
      if (val) agent = val
      i += 1
    } else if (lower.startsWith('--agent=')) {
      const val = tok.slice('--agent='.length).trim()
      if (val) agent = val
    } else {
      rest.push(tok)
    }
  }
  return {
    mode,
    objective: rest.join(' ').trim(),
    ...(preset !== undefined ? { preset } : {}),
    ...(agent !== undefined ? { agent } : {}),
    force,
  }
}

export function parseHandoffInput(raw: string): ParsedHandoffInput {
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed === 'status' || trimmed === '状态') {
    return { subcommand: 'status', mode: 'swarm', argument: '' }
  }
  if (trimmed === 'pause' || trimmed === '暂停') {
    return { subcommand: 'pause', mode: 'swarm', argument: '' }
  }
  if (trimmed === 'cancel' || trimmed === '终止' || trimmed === '取消') {
    return { subcommand: 'cancel', mode: 'swarm', argument: '' }
  }
  if (trimmed === 'export' || trimmed === '导出') {
    return { subcommand: 'export', mode: 'swarm', argument: '' }
  }
  if (/^(?:resume|继续)(?:\s+(.*))?$/is.test(trimmed)) {
    const m = /^(?:resume|继续)(?:\s+(.*))?$/is.exec(trimmed)
    return { subcommand: 'resume', mode: 'swarm', argument: (m?.[1] ?? '').trim() }
  }
  if (/^(?:land|合入)\s+(\S+)$/i.test(trimmed)) {
    const m = /^(?:land|合入)\s+(\S+)$/i.exec(trimmed)
    return { subcommand: 'land', mode: 'swarm', argument: (m?.[1] ?? '').trim() }
  }
  if (/^(?:unland|rollback|撤销合入|回滚合入)\s+(\S+)$/i.test(trimmed)) {
    const m = /^(?:unland|rollback|撤销合入|回滚合入)\s+(\S+)$/i.exec(trimmed)
    return { subcommand: 'unland', mode: 'swarm', argument: (m?.[1] ?? '').trim() }
  }

  const autoMatch = /^auto(?:\s+(.*))?$/is.exec(trimmed)
  if (autoMatch !== null) {
    const parsedFlags = parseStartFlags(autoMatch[1] ?? '')
    return {
      subcommand: 'auto',
      mode: parsedFlags.mode,
      argument: parsedFlags.objective,
      ...(parsedFlags.preset !== undefined ? { preset: parsedFlags.preset } : {}),
      ...(parsedFlags.agent !== undefined ? { agent: parsedFlags.agent } : {}),
      ...(parsedFlags.force ? { force: true } : {}),
    }
  }

  const parsedFlags = parseStartFlags(trimmed)
  if (!parsedFlags.objective) {
    return {
      subcommand: 'status',
      mode: parsedFlags.mode,
      argument: '',
      ...(parsedFlags.preset !== undefined ? { preset: parsedFlags.preset } : {}),
      ...(parsedFlags.agent !== undefined ? { agent: parsedFlags.agent } : {}),
      ...(parsedFlags.force ? { force: true } : {}),
    }
  }
  return {
    subcommand: 'start',
    mode: parsedFlags.mode,
    argument: parsedFlags.objective,
    ...(parsedFlags.preset !== undefined ? { preset: parsedFlags.preset } : {}),
    ...(parsedFlags.agent !== undefined ? { agent: parsedFlags.agent } : {}),
    ...(parsedFlags.force ? { force: true } : {}),
  }
}

export function modeLabelZh(mode: HandoffMode): string {
  switch (mode) {
    case 'boost': return 'Boost 攻坚'
    case 'teamwork': return 'Teamwork 团队规划'
    case 'fast': return '极速模式 (--fast)'
    default: return 'Swarm 协作'
  }
}

export function statusLabelZh(status: SwarmStateView['status']): string {
  switch (status) {
    case 'active': return '执行中'
    case 'paused': return '已暂停'
    case 'done': return '已完成'
    case 'cancelled': return '已终止'
    default: return '空闲'
  }
}

/** Render a concise, human-friendly Simplified Chinese status table for `/handoff status` and headless runs. */
export function renderChineseStatus(state: SwarmStateView | null): string {
  if (state === null) {
    return '当前会话尚未启动 `/handoff` 协作。输入 `/handoff <你的任务目标>` 即可开始（支持 `--fast` / `--boost` / `--team`）。'
  }
  const working = state.members.filter(m => m.state === 'working').length
  const waiting = state.members.filter(m => m.state === 'waiting').length
  const killed = state.members.filter(m => m.state === 'killed').length
  const doneTasks = state.plan.filter(t => t.status === 'done').length

  const lines: string[] = [
    `[Handoff 协作状态] 状态：${statusLabelZh(state.status)} (${state.status}) · 模式：${modeLabelZh(state.mode)}`,
    `目标：${state.objective || state.title}`,
    `进度：任务 ${doneTasks}/${state.plan.length} 已完成 ｜ 成员：${working} 工作中 / ${waiting} 休眠等待 / ${killed} 已终止`,
  ]

  if (state.plan.length > 0) {
    lines.push('', '任务清单：')
    for (const t of state.plan) {
      lines.push(`  [${t.status}] ${t.id}: ${t.title}${t.owner ? ` (@${t.owner})` : ''}${t.boosted ? ' [Boost]' : ''}`)
    }
  }

  const recent = state.board.slice(-5)
  if (recent.length > 0) {
    lines.push('', `最近消息板（#${recent[0].seq}–#${recent[recent.length - 1].seq}）：`)
    for (const p of recent) {
      const preview = p.text.replace(/\s+/g, ' ').slice(0, 140)
      lines.push(`  #${p.seq} @${p.author}${p.tag !== 'note' ? ` [${p.tag}]` : ''}: ${preview}`)
    }
  }

  return lines.join('\n')
}

/** Render a concise Simplified Chinese Markdown handover report for `/handoff export` & `exportReport` RPC. */
export function renderMarkdownExport(state: SwarmStateView, boardPosts: readonly BoardMessage[]): string {
  const doneCount = state.plan.filter(t => t.status === 'done').length
  const tokenUsage = state.metrics.tokenUsage
  const tokenLine = tokenUsage !== undefined
    ? `- **Token 与 KV 缓存：** 输入 ${tokenUsage.input} · 缓存命中 ${tokenUsage.cachedInput} (${Math.round((state.metrics.cacheHitRate ?? 0) * 100)}%) · 输出 ${tokenUsage.output} · Boost 占比 ${Math.round((state.metrics.boostShare ?? 0) * 100)}% · 估算费用 $${tokenUsage.estimatedCostUsd.toFixed(4)}`
    : null

  const lines: string[] = [
    `# /handoff 协作交付报告：${state.title || state.objective}`,
    '',
    `- **协作 ID：** \`${state.handoffId}\``,
    `- **状态：** ${statusLabelZh(state.status)} (\`${state.status}\`)`,
    `- **模式：** ${modeLabelZh(state.mode)}`,
    `- **任务目标：** ${state.objective || state.title}`,
    `- **统计：** 完成任务 ${doneCount}/${state.plan.length} · 轮次 ${state.metrics.turnsUsed} · Boost 升档 ${state.metrics.boostEscalations} · 故障转移 ${state.metrics.failovers} · 看门狗唤醒 ${state.metrics.stallNudges}`,
    ...(tokenLine !== null ? [tokenLine] : []),
  ]

  if (state.plan.length > 0) {
    lines.push('', '## 任务清单 (Teamwork Plan)', '')
    lines.push('| ID | 任务 | 状态 | 负责人 | 重试 | 验收标准 |')
    lines.push('| --- | --- | --- | --- | --- | --- |')
    for (const t of state.plan) {
      const owner = t.owner ? `@${t.owner}` : '-'
      const acc = (t.acceptance ?? '-').replace(/\|/g, '\\|').replace(/\s+/g, ' ')
      lines.push(`| ${t.id} | ${t.title.replace(/\|/g, '\\|')} | ${t.status}${t.boosted ? ' (Boost)' : ''} | ${owner} | ${t.attempts} | ${acc} |`)
    }
  }

  lines.push('', '## 成员与工作树落盘情况', '')
  for (const m of state.members) {
    const modelStr = m.model ? `${m.model.provider}/${m.model.model}${m.model.reasoningEffort ? `:${m.model.reasoningEffort}` : ''}` : 'default'
    const landStr = m.role === 'coordinator'
      ? '主会话'
      : m.workspaceMode === 'tree'
        ? (m.landed ? `tree (已合入主树)${m.lastLandId ? ` · \`${m.lastLandId}\`` : ''}` : 'tree (未合入)')
        : 'inherit'
    const boostTag = m.tier === 'boost'
      ? (m.boostEffective === false ? 'boost(回退默认)' : 'boost')
      : m.tier
    lines.push(`- **@${m.name}** (${m.role}) · 状态: \`${m.state}\` · 档位: \`${boostTag}\` (\`${modelStr}\`) · 工作区: ${landStr}`)
  }

  const milestones = boardPosts.filter(
    p => p.tag === 'done' || p.tag === 'checkpoint' || p.tag === 'blocked' || p.tag === 'stall' || p.tag === 'decision' || extractScreenshots(p.text).length > 0,
  )
  if (milestones.length > 0) {
    lines.push('', '## 关键公共板里程碑', '')
    for (const p of milestones.slice(-25)) {
      const body = p.text.replace(/\s+/g, ' ').trim()
      lines.push(`- **#${p.seq}** \`@${p.author}\` [${p.tag}]: ${body}`)
    }
  }

  lines.push('', compileArchitectureLessonsSection(state, boardPosts))
  return lines.join('\n')
}

export function buildCoordinatorKickoffPrompt(
  objective: string,
  mode: HandoffMode,
  options?: { readonly preset?: string; readonly agent?: string },
): string {
  const modeGuidance =
    mode === 'fast'
      ? '用户指定了 `--fast`：跳过需求澄清，直接拆解或快速执行并验证。'
      : mode === 'boost'
        ? '用户指定了 `--boost`：对核心难点或验收环节启用 `tier: "boost"` 攻坚专家与严格验证循环。'
        : mode === 'teamwork'
          ? '用户指定了 `--team`：先用 `swarm{action:"plan"}` 建立清晰的多人里程碑与验收标准，再并行推进。'
          : '请按 `1 / 2 / 3+` 规模法则评估复杂度：单文件小改动直接快速完成；多切片拆分为并行团队并分配独立只读 `verifier`。'

  const hints: string[] = []
  if (options?.preset) hints.push(`当前已激活路由预设 \`${options.preset}\`。`)
  if (options?.agent) hints.push(`用户指定首选执行体 \`--agent ${options.agent}\`：派发 \`swarm{action:"add"}\` 时请优先绑定 \`agent: "${options.agent}"\`。`)

  return [
    `收到 /handoff 任务目标：${objective}`,
    modeGuidance,
    ...(hints.length > 0 ? [hints.join(' ')] : []),
    '请先快速探查仓库关键入口/配置，再评估上下文（若可用先调用 `notebook_recall` 检索历史决策；若有代码不可查的重大产品/架构歧义且支持交互可使用 `ask_user_question` 最多问 3 个精炼选择题），然后推进执行、合入工作树、完成验证并在公共板收尾 `[done]`。',
  ].join('\n\n')
}

export interface CommandAdapterDeps {
  readonly store: SwarmStore
  readonly router: SwarmRouter
  readonly startNewHandoff: (rootAgent: Agent, objective: string, mode: HandoffMode, options?: { readonly preset?: string; readonly agent?: string }) => { handoffId: string; kickoffPrompt: string }
  readonly prepareWslProbe?: (rootAgent: Agent) => Promise<void>
  readonly evaluateAutoDispatch?: (params: {
    readonly prompt: string
    readonly cwd?: string
    readonly modeOverride?: AutoDispatchMode
    readonly force?: boolean
    readonly fromHandoff?: boolean
  }) => { readonly mode: AutoDispatchMode; readonly decision: AutoDispatchDecision }
  readonly suppressNextChatCheck?: (sessionId: string) => void
  readonly pauseHandoff: (rootAgent: Agent, reason?: string) => Promise<SwarmStateView | null>
  readonly resumeHandoff: (rootAgent: Agent, note?: string) => Promise<SwarmStateView | null>
  readonly cancelHandoff: (rootAgent: Agent, reason?: string) => Promise<SwarmStateView | null>
  readonly landMemberUnified: (params: { rootAgent: Agent; member: RosterMember; author: string; authorRole: MemberRole | 'human' }) => Promise<LandResult>
  readonly unlandByIdUnified: (targetSession: Session, landId: string, author?: string) => Promise<RollbackLandResult>
}

/** Register `/handoff` and `/swarm` commands cleanly on `ctx.commands`. */
export function registerSwarmCommands(ctx: Context, deps: CommandAdapterDeps): () => void {
  const commandHandler = async ({ agent, rawInput }: { agent: Agent; rawInput: string }): Promise<CommandResult> => {
    try {
      const parsed = parseHandoffInput(rawInput)
      const current = deps.store.getState(agent.session)

      switch (parsed.subcommand) {
        case 'status':
          return { kind: 'success', text: renderChineseStatus(current) }

        case 'pause': {
          if (current === null || current.status !== 'active') {
            return { kind: 'error', text: '当前会话没有运行中的 /handoff 协作。' }
          }
          await deps.pauseHandoff(agent, '命令 /handoff pause')
          return { kind: 'success', text: '已暂停所有协作任务与工作成员，可使用 `/handoff resume` 随时恢复。' }
        }

        case 'resume': {
          if (current === null) {
            return { kind: 'error', text: '当前会话没有可恢复的 /handoff 协作记录。' }
          }
          await deps.resumeHandoff(agent, parsed.argument)
          return { kind: 'success', text: '已恢复 /handoff 协作，协调者正在继续推进。' }
        }

        case 'cancel': {
          if (current === null || current.status === 'done' || current.status === 'cancelled') {
            return { kind: 'error', text: '当前会话没有可终止的活跃协作。' }
          }
          await deps.cancelHandoff(agent, '命令 /handoff cancel')
          return { kind: 'success', text: '已终止本次 /handoff 协作并清理所有临时工作树与成员会话。' }
        }

        case 'land': {
          if (current === null) return { kind: 'error', text: '当前会话没有活跃的 /handoff 协作。' }
          const member = current.members.find(m => m.name === parsed.argument.toLowerCase())
          if (member === undefined) return { kind: 'error', text: `未找到成员 "${parsed.argument}"。` }
          const res = await deps.landMemberUnified({
            rootAgent: agent,
            member,
            author: 'human',
            authorRole: 'human',
          })
          return res.ok
            ? { kind: 'success', text: `${res.summary}${res.landId ? ` (landId: ${res.landId})` : ''}` }
            : { kind: 'error', text: `${res.summary}${res.conflict ? `\n${res.conflict}` : ''}` }
        }

        case 'unland': {
          if (current === null) return { kind: 'error', text: '当前会话没有活跃的 /handoff 协作。' }
          const res = await deps.unlandByIdUnified(agent.session, parsed.argument, 'human')
          return res.ok
            ? { kind: 'success', text: res.summary }
            : { kind: 'error', text: res.error ?? res.summary }
        }

        case 'export': {
          if (current === null) return { kind: 'error', text: '当前会话没有可导出的 /handoff 协作记录。' }
          const posts = await deps.store.readAllBoardPosts(agent.session, current.handoffId)
          return { kind: 'success', text: renderMarkdownExport(current, posts) }
        }

        case 'auto':
        case 'start': {
          if (parsed.subcommand === 'auto' && !parsed.argument) {
            return { kind: 'error', text: '用法：`/swarm auto <任务目标>`（零 Token 启发式评估：复杂任务开蜂群，简单任务直走单代理）。' }
          }
          const isExplicitAuto = parsed.subcommand === 'auto'
          const shouldEval = deps.evaluateAutoDispatch !== undefined && (
            isExplicitAuto
            || (parsed.force !== true && parsed.mode !== 'boost' && parsed.mode !== 'teamwork')
          )
          if (shouldEval && deps.evaluateAutoDispatch !== undefined) {
            const evalRes = deps.evaluateAutoDispatch({
              prompt: parsed.argument,
              cwd: agent.session.header.cwd ?? process.cwd(),
              ...(isExplicitAuto ? { modeOverride: 'auto' as const } : {}),
              force: parsed.force === true,
              fromHandoff: !isExplicitAuto,
            })
            const shouldDowngrade = isExplicitAuto
              ? !evalRes.decision.shouldUseSwarm
              : (evalRes.mode === 'auto' && evalRes.decision.downgradedFromHandoff === true && !evalRes.decision.shouldUseSwarm)
            if (shouldDowngrade) {
              deps.suppressNextChatCheck?.(agent.id)
              queueMicrotask(() => {
                agent.followup(createUserMessage({
                  content: [{ type: 'text', text: parsed.argument }],
                  source: { kind: 'user' },
                }))
              })
              return {
                kind: 'success',
                text: `自动调度识别为轻量任务（评分 ${evalRes.decision.score}/100 · ${evalRes.decision.savingsHint}），直走单代理以省钱提速（加 \`--force\` 可强制启动蜂群）。`,
              }
            }
          }
          if (parsed.preset) {
            await deps.router.applyRoutingPreset(parsed.preset, undefined, false)
          }
          await deps.prepareWslProbe?.(agent)
          const { handoffId, kickoffPrompt } = deps.startNewHandoff(agent, parsed.argument, parsed.mode, {
            preset: parsed.preset,
            agent: parsed.agent,
          })
          queueMicrotask(() => {
            agent.followup(createSwarmDispatchMessage({
              handoffId,
              reason: 'brief',
              text: kickoffPrompt,
            }))
          })
          const extras = [
            parsed.preset ? `预设：${parsed.preset}` : '',
            parsed.agent ? `首选执行体：${parsed.agent}` : '',
          ].filter(Boolean).join('，')
          return {
            kind: 'success',
            text: `已启动 /handoff 协作（模式：${modeLabelZh(parsed.mode)}${extras ? `，${extras}` : ''}），目标：${parsed.argument}。右侧栏“蜂群协作”面板将同步展示进度。`,
          }
        }
      }
    } catch (error) {
      return {
        kind: 'error',
        text: error instanceof Error ? error.message : String(error),
      }
    }
  }

  const hint = '<任务目标> | auto <任务> | status | pause | resume [说明] | cancel | land/合入 <成员> | unland/撤销合入 <landId> | export'
  const disposeHandoff = ctx.commands.register({
    name: 'handoff',
    description: '启动自主多智能体协作（Git 工作树 + 唤醒 + 公共板 + LLMnotBook 兼容）',
    input: { hint, attachments: true },
    handler: commandHandler,
  })
  const disposeSwarm = ctx.commands.register({
    name: 'swarm',
    description: '/handoff 的完全对等别名（多智能体蜂群协作）',
    input: { hint, attachments: true },
    handler: commandHandler,
  })

  return () => {
    disposeSwarm()
    disposeHandoff()
  }
}
