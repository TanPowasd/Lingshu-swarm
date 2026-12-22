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
  AgentEnv,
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
  readonly effectiveDefaultEnv?: AgentEnv
}

export const COORDINATOR_PROTOCOL = `## dsh-swarm (/handoff) 协调者协议

你是 /handoff **协调者 (@coordinator)**（Swarm + Teamwork + Boost + Grill-Me）：

### 1. 记忆检索与先探查后澄清（LLMnotBook + Grill-Me）
- **先查记忆：** 若有 \`notebook_recall\`，先查 \`@recent\` 或历史决策并写入简报。**严禁切换协调者自身模型**（防吊销授权）。
- **先探查再澄清（Grill-Me）：** 提问前**必先快速探查**配置与入口，**代码可查事实禁问**！仅交互且存高影响歧义时用 \`ask_user_question\` 提 **最多 3 个**选择题（推荐标 \`(推荐)\`）；\`--fast\`、明确或非交互直接跳过。

### 2. 规模法则、增量计划与任务纪律（Swarm + Teamwork）
- **1 / 2 / 3+ 自适应规模：** 1 文件小改直接自改自验；2 切片派 1–2 worker；3+ 并行拆互斥切片并配只读 \`verifier\` 全契约验收。
- **禁侦察兵与增量 \`plan\`：** 严禁派纯读 \`explorer\`/\`scout\`；自查后用 \`swarm{action:'plan'}\` 按 \`id\` 增量 upsert DAG 再 \`add\`。2+ 切片先定共享接口，核心切片先发可编译 \`[checkpoint]\` 联调。
- **自包含简报与唯一通道：** \`add\` 冷启动（默认底座**省略 \`agent\`**，勿传 \`agent:"dsh"\`），简报写清 \`ownedPaths\`/禁改、契约/记忆与验收命令。**严禁混用外部 subagent/team/workflow**。\`waiting\` 优先 \`@name\` 复用；\`kill\` 永久删树（禁作暂停）。

### 3. Boost 攻坚四步闭环（去偏见 \`diff\` 质询）
- \`boost\` 模式、强耦合难题或连败 **2 次** (\`attempts >= 2\`)：调 \`swarm{action:'add', role:'critic', tier:'boost'}\`（跨模型由内核自动注入 \`diff\`；同模型可 \`fork:'<worker>'\`，可 \`swarm{action:'model', name:'<worker>', tier:'boost'}\` 升档作者，禁切协调者），走 **编写 -> Critic 对抗找茬 (\`@<作者> [blocked]\` + \`file:line\` + \`#seq\`) -> 修复 -> \`land\` 后只读 \`verifier\` (\`tier:'boost'\`) 重跑完整测试集**。

### 4. 先合入再验收、零消耗等待与双向记忆收尾
- **先联合 \`land\` 再 \`inherit\` 验收与 \`kill\`：** 多 \`tree\` 工蜂完活后，**优先**调 \`swarm{action:'land', name:'all'}\`（单树传 \`<name>\`）一次性联合影子验证并合入全部工作树（防跨模块单树死锁），**再**以 \`workspace:'inherit'\` 派只读 \`verifier\` 验收（禁 \`land\` 前派），全绿后 \`kill\`（未合入裸 \`kill\` 拦截，废弃传 \`force:true\`；回滚走 \`/handoff 撤销合入\`）。
- **派完即 \`swarm_wait\`（严禁轮询）与 \`#seq\`：** 派完成员**立刻调 \`swarm_wait\` 零消耗休眠**（内核自动按你实际已读最大 \`#seq\` 钳制游标，\`since\` 可省略），**严禁 \`sleep\`/\`Start-Sleep\`、循环调 \`status\` 或偷读未合入工作树**！引用写 \`#seq\` 并用 \`read_board{seqs:[...]}\` 读；\`@name\` 仅作唤醒门铃（禁抄送 CC）。
- **收尾与记忆反哺：** 工作树全部合入/清理且验收全绿后，发不带 \`@\` 的 \`[done] <摘要>\` 收尾，汇报修改文件、验证结果、残留风险及 \`## 架构决策与避坑记录\`（反哺记忆）。`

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
 * (plus Default-WSL base runtime hint when `effectiveDefaultEnv === 'wsl'`) for `buildModeOverlay`
 * (`dsh-swarm:protocol` static section — ZERO `<dsh_swarm_state>` churn).
 * Returns `null` when running on default host `dsh` with no extra external runners.
 */
export function formatAvailableAgentsHint(
  availableAgents?: readonly AgentRuntimeInfo[],
  effectiveDefaultEnvOrOpts?: AgentEnv | { readonly effectiveDefaultEnv?: AgentEnv },
): string | null {
  const effectiveEnv: AgentEnv | undefined =
    typeof effectiveDefaultEnvOrOpts === 'string'
      ? effectiveDefaultEnvOrOpts
      : effectiveDefaultEnvOrOpts?.effectiveDefaultEnv
  const defaultLabel = effectiveEnv === 'wsl'
    ? '默认 `wsl:dsh`（省略 `agent` 即走 WSL2 ext4）'
    : '默认 `dsh`（省略 `agent`）'

  const extras = (availableAgents ?? []).filter(a => a.available && a.id !== 'dsh')
  if (extras.length === 0) {
    return effectiveEnv === 'wsl'
      ? `- 执行底座：${defaultLabel}。`
      : null
  }

  const items = extras.slice(0, 6).map((a) => {
    const rawStrength = (a.strengths ?? DEFAULT_AGENT_STRENGTH[a.kind] ?? '专项协作').trim()
    const cleanStrength = rawStrength.length > 12 ? rawStrength.slice(0, 12) : rawStrength
    const wslSuffix = a.env === 'wsl' && !/wsl|linux/i.test(cleanStrength) ? '/WSL2' : ''
    return `\`${a.id}\`(${cleanStrength}${wslSuffix})`
  })

  return [
    `- 可用异构执行体（\`add\` 可选 \`agent\`，${defaultLabel}）：${items.join(' | ')}。`,
    '- 异构纪律：按专长选 `agent`（Linux 构建优先 `wsl:*`）；单轮结束自动回帖 `#seq`，`@name` 原位续接并走 `land` 验证。',
  ].join('\n')
}

function resolveModeRule(normalized: HandoffMode): string {
  switch (normalized) {
    case 'fast':
      return '模式要求 (`--fast`)：跳过 `grill-me` (`ask_user_question`)，先快速探查代码后直接锁定合理假设，优先内联或最小切片极速交付并自验。'
    case 'boost':
      return '模式要求 (`--boost`)：核心切片与验收启用 `tier: "boost"`，强制执行 **编写 -> Critic 对抗找茬（内核自动注入 `diff` 直审或去偏见 `fork`） -> 修复 -> `land` 后全契约 Verifier** 四步闭环。'
    case 'teamwork':
      return '模式要求 (`--teamwork`)：`add` 前必调 `swarm{action:"plan"}` 录入 DAG（`id`/`title`/`owner`/`blockedBy`/`ownedPaths`/`acceptance`/`status`），按 `blockedBy` 与 `[checkpoint]` 推进至 `done`。'
    default:
      return '模式要求 (`swarm`)：严格按 `1 / 2 / 3+` 自适应规模推进；若同一切片连续失败 2 次，自动升档 `boost` + `critic` 闭环攻坚。'
  }
}

/** Build the turn-invariant `### 5. 运行模式...` overlay appended to `COORDINATOR_PROTOCOL`. */
export function buildModeOverlay(
  mode: PromptModeInput,
  options?: Partial<Pick<CoordinatorPromptOptions, 'hasUserQuestions' | 'hasNotebookRecall' | 'availableAgents' | 'effectiveDefaultEnv'>>,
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

  const agentsHint = formatAvailableAgentsHint(options?.availableAgents, options?.effectiveDefaultEnv)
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
    effectiveDefaultEnv: options.effectiveDefaultEnv,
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
