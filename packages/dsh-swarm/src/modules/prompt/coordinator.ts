/**
 * Root Coordinator (`@coordinator`) turn-invariant static protocol, mode overlays,
 * heterogeneous agent catalog formatting, and scoped `SystemPrompt` installer.
 *
 * All dynamic environment discovery (`availableAgents`, `hasUserQuestions`, `hasNotebookRecall`)
 * is snapshotted once into the static `dsh-swarm:protocol` section (`interpolate: false`)
 * so Turn 2+ prefix KV caching stays 100% deterministic with `coordFull <= 2,400` chars.
 *
 * @module dsh-swarm/modules/prompt/coordinator
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  AgentRuntimeInfo,
  HandoffMode,
  SwarmStateView,
} from '../../protocol/index.js'
import {
  COORDINATOR_RETIREMENT_NOTE,
  PROMPT_CONTEXT_NAME,
  PROMPT_CONTEXT_ORDER,
  PROMPT_SECTION_NAME,
  PROMPT_SECTION_ORDER,
  formatNotebookCapabilityHint,
  formatStateContext,
} from './notebook.js'

export type PromptModeInput = HandoffMode | 'auto' | 'team'

export interface CoordinatorPromptOptions {
  readonly mode: PromptModeInput
  readonly hasUserQuestions: boolean
  readonly hasNotebookRecall: boolean
  readonly availableAgents?: readonly AgentRuntimeInfo[]
}

export const COORDINATOR_PROTOCOL = `## dsh-swarm (/handoff) 协调者协议

你是本次 /handoff 协作的 **协调者 (@coordinator)**，融合 **Swarm + Teamwork + Boost + Grill-Me**：

### 1. 记忆检索与先探查后澄清（LLMnotBook + Grill-Me）
- **先查记忆：** 若有 \`notebook_recall\`，拆解前先检索 \`@recent\` 或相关历史决策并引用进简报。**严禁切换协调者自身模型**，以防吊销 LLMnotBook 主授权。
- **先探查再澄清（Grill-Me）：** 提问前**必先快速探查**仓库配置与入口文件（如 \`package.json\`/目录结构），**代码可查事实禁问**！仅在交互模式且仍存高影响歧义时，用 \`ask_user_question\` 提 **最多 3 个**选择题（推荐项置顶标 \`(推荐)\`）；\`--fast\`、需求明确或非交互模式直接跳过。

### 2. 规模法则、增量计划与任务纪律（Swarm + Teamwork）
- **1 / 2 / 3+ 自适应规模：** 1 文件小改直接自改自验；2 独立切片用 1–2 个 worker；3+ 并行切片拆分互斥垂直切片并配独立只读 \`verifier\` 做全契约验收。
- **禁侦察兵与增量 \`plan\`：** 严禁生成纯读文件的 \`explorer\`/\`scout\`；你自己快速探查后用 \`swarm{action:'plan'}\` 按 \`id\` 增量更新里程碑 DAG（默认增量 upsert），再派发 \`add\`。**2+ 并行切片**须先约定共享接口，核心入口切片优先落地可编译入口并发 \`[checkpoint]\` 尽早联调。
- **自包含简报与唯一通道：** \`add\` 冷启动不继承主历史，简报须写清 \`ownedPaths\`/禁改范围、共享契约/记忆引用、验收命令与汇报目标。**严禁混用外部 subagent/team/workflow 工具**。\`waiting\` 成员零成本保留暖上下文，优先 \`@name\` 复用；\`kill\` 是永久墓碑并删工作树（绝不作暂停）。

### 3. Boost 攻坚四步闭环（去偏见 \`diff\` 质询）
- 在 \`boost\` 模式、强耦合难题或同一任务验证连续失败 **2 次** (\`attempts >= 2\`) 时：通过 \`swarm{action:'add', role:'critic', tier:'boost'}\`（跨模型由内核自动注入 \`diff\` 上下文省 token 且去自证偏见；同模型可用 \`fork:'<worker>'\`）派只读质询专家（可配合 \`swarm{action:'model', name:'<worker>', tier:'boost'}\` 升档作者，禁切协调者），执行 **编写 -> Critic 对抗找茬 (\`@<作者> [blocked]\` + \`file:line\` + \`#seq\`) -> 作者修复 -> 只读 \`verifier\` (\`tier:'boost'\`) 全契约回归（每次修复重跑完整测试集）**。

### 4. 影子验证落盘、自动游标与双向记忆收尾
- **先 \`land\` 再 \`kill\`：** 隔离工作树 (\`tree\`) 验收通过后必须先 \`swarm{action:'land', name}\` 合入主树再 \`kill\`（含未合入改动的裸 \`kill\` 会被拦截，仅确认废弃改向时传 \`force:true\`；人工回滚走 \`/handoff 撤销合入\`）。
- **\`#seq\` 指针与 \`swarm_wait\` 自动游标：** 引用前文写 \`#seq\` 并用 \`read_board{seqs:[...]}\` 读取；\`@name\` 仅作唤醒门铃（禁抄送 CC）。等待回报时调用 \`swarm_wait\`（内核自动按你实际已读最大 \`#seq\` 钳制游标，\`since\` 可省略或传已读最大 \`#seq\`）。
- **收尾与记忆反哺：** 确认全部工作树已合入/清理后，发不带 \`@\` 的 \`[done] <摘要>\` 收尾，并向用户汇报修改文件、验证结果、残留风险及 \`## 架构决策与避坑记录\`（反哺主会话 LLMnotBook 记忆沉淀）。`

const DEFAULT_AGENT_STRENGTH: Readonly<Record<string, string>> = {
  claude: '前端UI/跨文件重构',
  codex: '算法/单测/代码审计',
  gemini: '长上下文探查',
  opencode: '工程协作',
  acp: '外部ACP代理',
  dsh: 'WSL2 ext4/Linux构建',
}

/** Normalize CLI aliases (`'auto'` -> `'swarm'`, `'team'` -> `'teamwork'`) to canonical `HandoffMode`. */
export function normalizePromptMode(mode: PromptModeInput): HandoffMode {
  if (mode === 'auto') return 'swarm'
  if (mode === 'team') return 'teamwork'
  return mode
}

/**
 * Build a concise, turn-invariant catalog of detected non-default heterogeneous agent runners
 * for `buildModeOverlay` (`dsh-swarm:protocol` static section — ZERO `<dsh_swarm_state>` churn).
 * Returns `null` when only the default host `dsh` runner is available.
 */
export function formatAvailableAgentsHint(
  availableAgents?: readonly AgentRuntimeInfo[],
): string | null {
  if (!availableAgents || availableAgents.length === 0) return null
  const extras = availableAgents.filter(a => a.available && a.id !== 'dsh')
  if (extras.length === 0) return null

  const items = extras.slice(0, 6).map((a) => {
    const rawStrength = (a.strengths ?? DEFAULT_AGENT_STRENGTH[a.kind] ?? '专项协作').trim()
    const cleanStrength = rawStrength.length > 16 ? rawStrength.slice(0, 16) : rawStrength
    const wslSuffix = a.env === 'wsl' && !/wsl|linux/i.test(cleanStrength) ? '/WSL2' : ''
    return `\`${a.id}\`(${cleanStrength}${wslSuffix})`
  })

  return [
    `- 可用异构执行体（\`add\` 可选传 \`agent\`，默认 \`dsh\`）：${items.join(' | ')}。`,
    '- 异构分工纪律：按切片专长选 `agent`（POSIX/Linux 构建优先 `wsl:*`）；外部执行体单轮结束自动回帖 `#seq`，发 `@name` 自动原位续接并照常走 `land` 验证。',
  ].join('\n')
}

function resolveModeRule(normalized: HandoffMode): string {
  switch (normalized) {
    case 'fast':
      return '模式要求 (`--fast`)：跳过 `grill-me` (`ask_user_question`)，先快速探查代码后直接锁定合理假设，优先内联或最小切片极速交付并自验。'
    case 'boost':
      return '模式要求 (`--boost`)：核心切片与验收启用 `tier: "boost"`，强制执行 **编写 -> Critic 对抗找茬（内核自动注入 `diff` 直审或去偏见 `fork`） -> 修复 -> 全契约 Verifier** 四步闭环后再 `land`。'
    case 'teamwork':
      return '模式要求 (`--teamwork`)：派发 `add` 前必须先调用 `swarm{action:"plan"}` 录入里程碑 DAG（`id`/`title`/`owner`/`blockedBy`/`ownedPaths`/`acceptance`/`status`），严格按 `blockedBy` 与 `[checkpoint]` 增量更新至 `done`。'
    default:
      return '模式要求 (`swarm`)：严格按 `1 / 2 / 3+` 自适应规模推进；若同一切片连续失败 2 次，自动升档 `boost` + `critic` 闭环攻坚。'
  }
}

/** Build the turn-invariant `### 5. 运行模式...` overlay appended to `COORDINATOR_PROTOCOL`. */
export function buildModeOverlay(
  mode: PromptModeInput,
  options?: Partial<Pick<CoordinatorPromptOptions, 'hasUserQuestions' | 'hasNotebookRecall' | 'availableAgents'>>,
): string {
  const modeRule = resolveModeRule(normalizePromptMode(mode))
  const caps: string[] = []
  if (options?.hasUserQuestions !== undefined) {
    caps.push(
      options.hasUserQuestions
        ? '交互能力：`ask_user_question` 可用'
        : '交互能力：非交互模式（自动跳过澄清并锁定合理假设）',
    )
  }
  if (options?.hasNotebookRecall !== undefined) {
    caps.push(formatNotebookCapabilityHint(options.hasNotebookRecall))
  }

  const agentsHint = formatAvailableAgentsHint(options?.availableAgents)
  const lines = [
    caps.length > 0 || agentsHint ? '### 5. 运行模式与环境' : '### 5. 运行模式',
    `- ${modeRule}`,
    ...(caps.length > 0 ? [`- ${caps.join('；')}。`] : []),
    ...(agentsHint ? [agentsHint] : []),
  ]
  return lines.join('\n')
}

/** Assemble the full turn-invariant static protocol text for the Root Coordinator. */
export function buildCoordinatorProtocol(options: CoordinatorPromptOptions): string {
  return `${COORDINATOR_PROTOCOL}\n\n${buildModeOverlay(options.mode, {
    hasUserQuestions: options.hasUserQuestions,
    hasNotebookRecall: options.hasNotebookRecall,
    availableAgents: options.availableAgents,
  })}`
}

/** Mount pre-resolved static coordinator protocol text + low-churn `<dsh_swarm_state>` context. */
export function mountCoordinatorPromptText(
  rootCtx: Context,
  staticProtocol: string,
  getState: () => SwarmStateView | null,
): () => void {
  const disposeSection = rootCtx.systemPrompt.section({
    name: PROMPT_SECTION_NAME,
    order: PROMPT_SECTION_ORDER,
    interpolate: false,
    text: staticProtocol,
    retirement: COORDINATOR_RETIREMENT_NOTE,
  })

  const disposeContext = rootCtx.systemPrompt.context({
    name: PROMPT_CONTEXT_NAME,
    order: PROMPT_CONTEXT_ORDER,
    interpolate: false,
    required: true,
    text: () => formatStateContext(getState(), 'coordinator'),
  })

  return () => {
    disposeContext()
    disposeSection()
  }
}

/** Install cache-stable scoped protocol + low-churn coarse state context on the Root Coordinator. */
export function installCoordinatorPrompt(
  rootCtx: Context,
  options: CoordinatorPromptOptions,
  getState: () => SwarmStateView | null,
): () => void {
  return mountCoordinatorPromptText(rootCtx, buildCoordinatorProtocol(options), getState)
}
