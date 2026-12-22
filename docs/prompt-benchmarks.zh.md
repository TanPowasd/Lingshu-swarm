# 提示词审计与多智能体评测基准报告（`dsh-swarm`）

> **双语对照版本：** 英文 1:1 对照版见 [`docs/prompt-benchmarks.md`](prompt-benchmarks.md)。
>
> **范围：** 对照 Google Antigravity（`native_swarm_coordination` + `<swarm_worker>` + `boost` + `teamwork` + `grill-me`）与 `TanPowasd/LLMnotBook@0.6.0`，对 [`packages/dsh-swarm/src/prompt.ts`](../packages/dsh-swarm/src/prompt.ts) 进行深度提示词工程审计，并汇总 KV 前缀缓存稳定性、Token 预算门禁及 5 大签名工作流多轮 Cordis 实测评测结果（[`packages/dsh-swarm/test/prompt-eval.test.ts`](../packages/dsh-swarm/test/prompt-eval.test.ts)）。

---

## 1. 执行摘要

`dsh-swarm` 将 Google Antigravity 的多智能体协作精髓（`swarm` + `boost` + `teamwork` + 轻量 `grill-me`）与 `LLMnotBook@0.6.0` 根会话项目记忆兼容规则，凝练为 `@deepseek-ai/dsh@0.3.0-rc.4` 上的**双层前缀缓存稳定提示词架构**：

1. **100% 跨轮次恒定的静态前缀（`ctx.systemPrompt.section('dsh-swarm:protocol')`）：** 在 `/handoff` 第 1 轮一次性注入（`interpolate: false`），第 `2..N` 轮产生 **`0` 条 `system/message` 增量写入**（`systemUpdates(false) === []`），100% 命中大模型 KV 前缀缓存。
2. **超紧凑动态尾部快照（`ctx.systemPrompt.context('dsh-swarm:state')`）：** 用户角色 `<dsh_swarm_state>` 快照（`required: true`）实时呈现活跃成员、`[已合入]` 状态、折叠后的 `已终止:N` 计数、`blockedBy` 依赖链与 `[Boost][失败N次]` 计数，即使在 10 成员并发高峰期仍严格控制在 `340` BPE tokens 以内。
3. **相比原始英文 Skill 缩减 >80% 静态提示词开销：** 将 Antigravity `native_swarm_coordination`（`~4,300` tokens）+ `<swarm_worker>`（`~1,900` tokens）的全部关键协作纪律浓缩至**协调者 `~760–860` tokens**、**成员/验证者/质询专家 `~450–540` tokens**，并与 Cordis 运行时硬守卫（`tools.restrict`、`installOwnedPathsGuard`、`installStopGate`、`withRepoLock`）双重闭环。

---

## 2. Antigravity + 四支柱不变量审计矩阵

以下 12 项核心不变量逐条对照 `native_swarm_coordination/SKILL.md`、`native_swarm_sizing/SKILL.md`、`<swarm_worker>` 与 [`docs/four-pillar-advisory.zh.md`](four-pillar-advisory.zh.md) 完成审计、在 `src/prompt.ts`（`#71 -> #86`）精准合入，并由 `test/prompt-eval.test.ts` 自动化断言守护：

| # | 核心不变量 | 提示词契约（`src/prompt.ts`） | 运行时双重强制机制（`src/*.ts`） | 状态 |
|---|---|---|---|---|
| 1 | **`1 / 2 / 3+` 自适应规模法则** | `1` 文件小改 -> 内联直改自验（`0` worker）；`2` 切片 -> `1–2` worker + 协调者直验；`3+` 切片 -> 互斥垂直切片 + 独立只读 `verifier`。 | `startNewHandoff` 挂载 4 工具，绝不强制空转派发子代理。 | PASS |
| 2 | **严禁第一阶段只读侦察兵** | 明令禁止生成纯读文件的 `explorer`/`scout`；协调者自行快速探查后调 `swarm{action:'plan'}` 建单，再直接派发切片负责人。 | `COORDINATOR_ACTIVE_DENY_TOOLS` 屏蔽外部 `subagent*` 竞争工具。 | PASS |
| 3 | **`[checkpoint]` 可运行入口先行** | `2+` 并行切片先约定共享接口，核心入口负责人率先落地可编译运行入口（未完切片用最小 stub）并发 `[checkpoint]`，增量接线联调。 | `parseBoardTag` 精确识别 `[checkpoint]` 标签并按 `@mention` 唤醒。 | PASS |
| 4 | **自包含公开简报与暖上下文复用** | `add` 冷启动不继承主会话历史（除非 `fork`），简报须含 `ownedPaths`、共享契约/记忆引用、验收命令与汇报目标；`waiting`（`0` token）优先 `@name` 复用。 | `tools.ts` 在 `spawnWorker` 前将 `@<name> <brief>` 持久化写入公共板。 | PASS |
| 5 | **`#seq` 零拷贝指针引用** | 严禁复制粘贴同伴长报告；一律引用 `#seq` 并通过 `read_board{seqs:[...]}` 按需定点拉取。 | `read_board` 支持 `seqs`/`since`/`status`；`board.ts` 对 >500 字唤醒消息自动截断并引导读 `#seq`。 | PASS |
| 6 | **`@name` 唤醒门铃（严禁抄送 CC）** | 同伴点对点交接（作者 `<-> verifier`/`critic`）只 `@` 下一步接棒人；仅最终 `[done]`、`[checkpoint]` 或 `[blocked]` 时 `@coordinator`。 | `shouldWakeMember` 严格按词边界 `@name` / `@组前缀` / `@all` 精准唤醒。 | PASS |
| 7 | **同回合 `[done]` + `swarm_wait(since)` 防漏铁律** | 成员汇报后必须在同一轮连续调用 `post_message` + `swarm_wait(since)`；`since` 必须传实际已读最大 `#seq`（**严禁**盲传 `board_head_seq`）。 | `isConcurrencySafe: false` 保证顺序执行；`swarmWait` 在 `concludeTurn()` 前原子检查 `seq > since` 未读消息。 | PASS |
| 8 | **先 `land` 再永久 `kill`** | 隔离工作树（`tree`）验收通过后必须先 `swarm{action:'land', name}` 合入主树再 `kill`；`kill` 为永久墓碑并删工作树（绝不作暂停）。 | `worktree.ts` 执行 `git add -N` 新文件保护 + 三方合并；`sessions.ts` 拒绝复活已 `killed` 名称。 | PASS |
| 9 | **不带 `@` 的收尾 `[done]`** | 全员合入验收后，协调者先发不带 `@` 的 `[done] <摘要>` 关闭协作，再向用户输出修改文件、验证输出与残留风险。 | `board.ts:194` 检测协调者无 `@` 的 `[done]` 后自动置 `status = 'done'` 并卸载协作作用域。 | PASS |
| 10 | **`Boost` 四步对抗攻坚闭环** | 在 `--boost`、高耦合难点或连续失败 `2` 次（`attempts >= 2`）时：派分叉只读 `critic`（`tier:'boost', fork:'<worker>'`）并升档作者 -> **编写 -> Critic 找茬（`file:line` + `#seq`）-> 修复 -> 只读 `verifier` 全量回归**。 | `sessions.ts` 解析 `boostModel`/高推理强度、支持 `observeSession` 任意同伴 `fork`，并在 `attempts >= 2` 自动升档。 | PASS |
| 11 | **`Teamwork` 结构化里程碑 DAG** | `swarm{action:'plan'}` 录入 `id`/`title`/`owner`/`blockedBy`/`ownedPaths`/`acceptance`/`status`；`teamwork` 模式强制先建完整 DAG 再派发 `add`。 | `tools.ts` 将 `PlanTask[]` 持久化至 `plugin:dsh-swarm/roster`；`<dsh_swarm_state>` 展示 `[依赖:...]`。 | PASS |
| 12 | **`LLMnotBook@0.6.0` 根会话无损兼容** | 协调者拆解前调 `notebook_recall` 检索 `@recent`/历史决策并原文引用入简报，**严禁**切换根协调者模型，最终摘要在主目录 `cwd` 自然归档。 | `tools.ts` 与 `sessions.ts` 硬拦截切换 `coordinator` 模型；`COMPETING_WORKER_DENY_TOOLS` 对 side 成员隐藏 `notebook_recall`。 | PASS |

---

## 3. Token 预算与 KV 缓存效率基准对比

由 `test/prompt-eval.test.ts`（`A1`、`A4`）基于中英混合 BPE 估算器（中文字符 `0.68` tokens/字 + ASCII `0.28` tokens/字节）与真实 `SystemPrompt.assemble({ session })` 实测得出：

| 提示词组件 / 核心指标 | Antigravity 原始英文基线 | `dsh-swarm`（`src/prompt.ts`） | 节省幅度 / 缓存特性 |
|---|---|---|---|
| **协调者静态协议**（`dsh-swarm:protocol` + 模式叠加） | `~4,300` tokens（`native_swarm_coordination`，388 行） | **`~760–855` tokens**（`1,520–1,720` 字符，硬上限 `<= 1,050` tokens） | **静态系统提示词缩减 ~80%** |
| **执行者 / 验证者 / 质询专家静态协议** | `~1,900` tokens（`<swarm_worker>`，175 行） | **`~460–535` tokens**（`920–1,080` 字符，硬上限 `<= 700` tokens） | **单成员系统提示词缩减 ~72%** |
| **第 `2..N` 轮系统提示词增量（`systemUpdates`）** | `0`（静态技能） | **`0` 条消息 / `0` 字节**（模式指令静态合入固定 section） | **全生命周期 100% KV 前缀缓存命中** |
| **动态 `<dsh_swarm_state>` 尾部快照**（8 任务、4 活跃 + 6 已终止） | 随历史成员线性增长 | **`~245` tokens**（`540` 字符，上限 `<= 340` tokens；折叠 `已终止:6`） | **O(活跃成员) 有界体积，零墓碑膨胀** |
| **同伴交接协调者被唤醒次数**（3 切片 -> Verifier -> PASS） | `0` 次中间唤醒 | **`0` 次中间唤醒**（协调者全程仅 `3` 步） | **彻底消除多切片抄送（CC）轮次放大** |
| **空闲死锁巡检开销** | `swarm_monitor` 每 3 分钟消耗 1 轮 LLM | **`0` LLM tokens**（30 行宿主 `setInterval` Cordis 看门狗） | **巡检 Token 消耗降低 100%** |

---

## 4. 角色契约与运行模式叠加矩阵

| 目标角色 / 模式 | 构建入口 | `A2` 与 `A3` 实测锁定的核心行为特化 |
|---|---|---|
| **`coordinator`（`auto`/`swarm`）** | `buildCoordinatorProtocol({ mode: 'swarm' \| 'auto', ... })` | 严格执行 `1 / 2 / 3+` 自适应规模法则；单切片连续失败 2 次自动升档 `boost` + `critic` 闭环。 |
| **`coordinator`（`fast`）** | `buildCoordinatorProtocol({ mode: 'fast', ... })` | 跳过 `grill-me`（`ask_user_question`），直接锁定合理默认假设，优先内联或最小切片极速交付。 |
| **`coordinator`（`boost`）** | `buildCoordinatorProtocol({ mode: 'boost', ... })` | 核心切片与验收启用 `tier: 'boost'`，强制走完 **编写 -> Forked `critic` 对抗找茬 -> 修复 -> 全契约 `verifier`** 四步闭环后再 `land`。 |
| **`coordinator`（`team`/`teamwork`）** | `buildCoordinatorProtocol({ mode: 'teamwork' \| 'team', ... })` | 派发 `add` 前强制调用 `swarm{action:'plan'}` 建立完整里程碑 DAG（`blockedBy`、`ownedPaths`、`acceptance`），严格推进状态至 `done`。 |
| **`worker`（`tree` / `inherit`）** | `buildWorkerProtocol({ role: 'worker', ... })` | 垂直切片端到端闭环；`tree` 模式严禁在链接 `node_modules` 下执行 `npm/pnpm install`；`inherit` 模式明示 `ownedPaths`；子 helper 必须先 `land` + `kill`；`tier === 'boost'` 附高推理自检提示。 |
| **`verifier`（独立只读验证者）** | `buildWorkerProtocol({ role: 'verifier', ... })` | 硬只读（禁用 `write`/`edit`/`apply_patch`）；全契约广度验收；缺陷附 `file:line` + `#seq` 直发 `@<作者>`（禁 CC `@coordinator`）；每次修复后重跑完整测试集。 |
| **`critic`（分叉 Boost 质询专家）** | `buildWorkerProtocol({ role: 'critic', ... })` | 硬只读对抗评审（`tier: 'boost'`，支持 `fork` 继承上下文）；专抓并发竞态、未跟踪文件丢失、路径越界与契约漂移；输出最小修复方案或 `NO_BLOCKING_DEFECTS`（禁挑纯代码风格）并同回合 `swarm_wait`。 |

---

## 5. 端到端多轮评测套件结果（`10/10` 全绿通过）

全部确定性契约测试（`A1–A5`）与多轮脚本化 Cordis + 真实 Git 工作树 + Mock-LLM 场景评测（`Scenarios 1–5`）均位于 [`packages/dsh-swarm/test/prompt-eval.test.ts`](../packages/dsh-swarm/test/prompt-eval.test.ts)，通过隔离 `env\win\node\node.exe` 执行：

| 用例编号 | 被测工作流 / 提示词契约 | 关键实测断言 | 结果 |
|---|---|---|---|
| **`A1`** | 跨轮次 KV 前缀缓存稳定性 | 连续 4 轮动态演进计划/成员/Boost/终止状态 -> 第 1 轮写入 `1` 条 `system/message`，第 `2..4` 轮 `0` 增量更新，卸载时精准输出退休通知。 | PASS |
| **`A2`** | 四角色契约完整性（`coordinator`/`worker`/`verifier`/`critic`） | 12 项 Antigravity + 四支柱关键指令在全部 4 类角色及 `tree`/`inherit`/`boost` 组合下 100% 齐备。 | PASS |
| **`A3`** | 四模式叠加（`auto`/`fast`/`boost`/`team`）与非交互降级 | 4 类模式生成互不冲突的专属指令；`hasUserQuestions === false` 时自动注入非交互跳过 `grill-me` 提示。 | PASS |
| **`A4`** | Token 预算硬上限与 LF 换行卫生 | 协调者 `<= 1,050` tokens、成员/验证/质询 `<= 700` tokens、高负载状态快照 `<= 340` tokens、全文本 `CR = 0`。 | PASS |
| **`A5`** | 子作用域挂载隔离与干净卸载 | Worker 提示词在子作用域独立组装，调用 disposer 后完全移除且零上下文残留。 | PASS |
| **`Scenario 1`** | 单文件极简快速路径（Fast-Path） | `/handoff` 在 `2` 步协调者回合内内联修改 `src/version.ts` 并收尾，**`0` 个子代理生成**（`members.length === 1`）。 | PASS |
| **`Scenario 2`** | 3 切片 `teamwork` + `[checkpoint]` + `verifier` + `land` + `kill` | 先建 3 任务 `blockedBy` DAG，3 个真实 Git 工作树并行（1 修改 + 2 新建未跟踪文件），`[checkpoint]` 入口先行，只读 `verifier` 定点查 `#seq`，**`0` 次中间 CC 唤醒协调者**，先 `land` 后 `kill` 零丢文件。 | PASS |
| **`Scenario 3`** | `boost` 攻坚闭环（连续 2 次失败 -> 分叉 `critic` -> 修复 -> PASS） | `w-bucket` 在 `default-fast` 连续 2 次未过 `verifier` -> 自动升档 `mock/boost-pro` 并分叉生成只读 `critic-bucket`（`isSeeded === true`）-> 定位 `NaN/Infinity` 根因修复 -> `verifier` 全量回归 PASS -> 合入主树。 | PASS |
| **`Scenario 4`** | 歧义需求 `grill-me` 澄清门禁（交互模式 vs `--fast`/Headless） | 交互根会话通过 `ask_user_question` 提出 `2 <= 3` 个带 `(推荐)` 置顶项的选择题（side 成员工具列表已屏蔽该工具）；Headless `/handoff --fast` `0` 次提问直达交付。 | PASS |
| **`Scenario 5`** | `LLMnotBook@0.6.0` 共存契约 | 根协调者在派发前与合入后两次调用 `notebook_recall` 均获授权通过（引用 `[prev-sess#12 · docs/arch.md:L18]`），尝试切根协调者模型被硬拦截；side 成员不可见 `notebook_recall` 且在独立工作树（不同 `cwd` SHA-256）以 `boost-pro` 运行零锁冲突。 | PASS |
