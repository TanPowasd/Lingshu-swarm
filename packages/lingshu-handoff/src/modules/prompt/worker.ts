/**
 * Turn-invariant static protocol builders and `SystemPrompt` installer for `origin: 'side'`
 * swarm members (`worker`, `verifier`, `critic`).
 *
 * Anti-bloat invariant:
 * - Workers mount ONLY the static `dsh-swarm:protocol` section (`interpolate: false`, including
 *   static `ownedPaths` in both `tree` and `inherit` modes) and ZERO `dsh-swarm:state` runtime
 *   context (`0` per-step `<system-reminder>` delta writes).
 *
 * @module dsh-swarm/modules/prompt/worker
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  ModelTier,
  SwarmStateView,
  WorkerContextMode,
  WorkerRole,
  WorkspaceMode,
} from '../../protocol/index.js'
import {
  PROMPT_SECTION_NAME,
  PROMPT_SECTION_ORDER,
  formatOwnedPathsList,
} from './notebook.js'
import { PTC_CALL_HINT } from './ptc.js'

export interface WorkerPromptDescriptor {
  readonly ptc?: boolean
  readonly name: string
  readonly role: WorkerRole
  readonly workspaceMode: WorkspaceMode
  readonly workspacePath: string
  readonly ownedPaths?: readonly string[]
  readonly tier: ModelTier
  readonly contextMode?: WorkerContextMode
  readonly baseSha?: string
}

/** Build the role-specialized behavioral mandate for `verifier`, `critic`, or `worker`. */
export function buildWorkerRoleSection(desc: WorkerPromptDescriptor): string {
  if (desc.role === 'verifier') {
    return [
      `你是只读 **独立验证者 (@${desc.name})**（硬只读沙箱，无写权限，严禁改码）。`,
      '- **1–3 步极速直验：** 直读目标改动文件并**一次跑完**简报验收命令，1–3 步内直接给出结论；**严禁**全仓漫游、禁止查代理列表（`list_agents`）或重复重跑已绿测试。',
      '- **全契约验收：** 核查公共接口、错误/边界路径、跨切片联动与完整测试命令输出，绝不只跑 happy-path。',
      '- **强制 `[blocked]` 驳回与闭环：** 发现缺陷必须以 `@<作者> [blocked]` 开头附 `file:line` 与 `#seq` 直连作者（禁抄送 `@coordinator`）；作者修复后必须**重跑完整测试集**；全绿后**同回合** `post_message({text:"@coordinator [done] PASS <命令与证据>"})` + `swarm_wait`（若在外部单轮 CLI 无 `post_message`，直接输出 `PASS <命令与证据>` 结束）。',
    ].join('\n')
  }

  if (desc.role === 'critic') {
    const diffRef = desc.baseSha ? `git diff ${desc.baseSha.slice(0, 12)}` : 'git diff <baseSha>'
    const criticModeTag =
      desc.contextMode === 'diff'
        ? '，当前为 `contextMode:"diff"` 零历史偏见模式'
        : desc.contextMode === 'fork'
          ? '，当前为 `fork` 分叉上下文模式'
          : ''
    return [
      `你是只读 **Boost 对抗评审专家 (@${desc.name})**（硬只读沙箱，无写权限${criticModeTag}）。`,
      `- **去偏见独立复核：** 支持 \`contextMode:"diff"\` 直审真实 \`${diffRef}\` 与契约摘要；若由 \`fork\` 继承历史，须警惕原作者第一人称自证偏见，必先独立核查真实变更 diff 与至少 1 条失败边界，禁止橡皮图章，禁止挑剔纯代码风格。`,
      '- **专抓高危根因与 `[blocked]` 输出：** 聚焦并发竞态、未跟踪文件/数据丢失、路径越界与契约漂移；发现实质阻塞缺陷必须以 `@<作者> [blocked]` 开头附 `file:line` + `#seq` + 最小修复方案直连作者（禁抄送 `@coordinator`）；无实质阻塞则发 `NO_BLOCKING_DEFECTS`，并**同回合**调用 `swarm_wait`。',
    ].join('\n')
  }

  return [
    `你是并行 **执行者 (@${desc.name})**，端到端负责分配给你的垂直切片。`,
    '- **聚焦直办禁过度探索：** 仅读简报与 `ownedPaths` 直接相关文件，小改动一步实现并跑通一次验收即汇报 `[done]`，严禁全仓漫游或反复空转。',
    ...(desc.tier === 'boost' ? ['- **Boost 高推理自检：** 提交前自行复核边界条件、并发锁与错误恢复路径。'] : []),
    `- **子助手管理：** 若用 \`swarm{action:"add"}\` 生成 helper，须令其向 \`@${desc.name}\` 汇报，且你发 \`[done]\` 前必须先 \`land\` 并 \`kill\` 全部子 helper。`,
  ].join('\n')
}

/** Build the static workspace isolation & `ownedPaths` boundary line for `tree` or `inherit` mode. */
export function buildWorkerWorkspaceSection(desc: WorkerPromptDescriptor): string {
  const ownedList = formatOwnedPathsList(desc.ownedPaths)
  if (desc.workspaceMode === 'tree') {
    return `- **隔离 Git 工作树与职责路径：** 位于 \`${desc.workspacePath}\`（\`node_modules\` 已链接，**严禁**运行 \`npm/pnpm install\`）；静态 \`ownedPaths\`: ${ownedList ?? '（按任务简报分配范围）'}${ownedList ? '（越界共享改动须先发 `[decision] @coordinator` 协商）' : ''}。`
  }
  return `- **共享写范围约束：** 位于 \`${desc.workspacePath}\`，仅可修改静态 \`ownedPaths\`: ${ownedList ?? '（未分配写范围）'}。`
}

/** Assemble the full turn-invariant static protocol text for a swarm worker/verifier/critic. */
export function buildWorkerProtocol(desc: WorkerPromptDescriptor): string {
  const roleBlock = buildWorkerRoleSection(desc)
  const workspaceRule = buildWorkerWorkspaceSection(desc)

  const instructions = desc.ptc ? PTC_CALL_HINT + '\n\n' : ''
  return `${instructions}## dsh-swarm 成员协议 (@${desc.name} · ${desc.role} · tier:${desc.tier})

${roleBlock}

### 公共板与防漏唤醒纪律
- **零寒暄直入工作：** 禁发“收到”“你好”；首条消息须为 \`[claim]\`、问题、\`[checkpoint]\`、\`[blocked]\` 或 \`[done]\`。
- **\`#seq\` 指针与非 CC 门铃：** 引用前文写 \`#seq\`（用 \`read_board{seqs:[...]}\` 读取）；同伴互交只 \`@\` 下一步目标（禁 CC \`@coordinator\`），仅最终 \`[done]\`、可运行 \`[checkpoint]\` 或 \`[blocked]\` 时 \`@coordinator\`。
- **同回合汇报 + \`swarm_wait\`：** 汇报后必须在**同一轮**先调 \`post_message\` 再调 \`swarm_wait\`（内核自动钳制已读 \`#seq\` 游标，\`since\` 可省略或传实际已读最大 \`#seq\`）。
- **交接证据：** 需要续接用 \`swarm{action:"brief"}\`。发 \`[checkpoint]\` 或 \`[done]\` 写明路径、实跑命令与结果、未验证项和下一步。UI 附 \`Screenshot: <路径> | <简述>\`。
${workspaceRule}
- **中文汇报：** 用简洁简体中文汇报，保留精确路径、符号与命令输出。`
}

/** Mount pre-resolved turn-invariant static protocol text onto a worker `Context`. */
export function mountWorkerProtocolText(
  workerCtx: Context,
  staticProtocol: string,
): () => void {
  const disposeSection = workerCtx.systemPrompt.section({
    name: PROMPT_SECTION_NAME,
    order: PROMPT_SECTION_ORDER,
    interpolate: false,
    text: staticProtocol,
  })
  return () => {
    disposeSection()
  }
}

/**
 * Install 100% turn-invariant static protocol on an `origin: 'side'` worker (`0` dynamic context).
 * Accepts an optional ignored `_getState` parameter for backwards call-site compatibility.
 */
export function installWorkerPrompt(
  workerCtx: Context,
  descriptor: WorkerPromptDescriptor,
  _getState?: () => SwarmStateView | null,
): () => void {
  return mountWorkerProtocolText(workerCtx, buildWorkerProtocol(descriptor))
}
