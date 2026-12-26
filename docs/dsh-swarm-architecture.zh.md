# `dsh-swarm` 架构规范

> **历史版本说明** 下文保留早期 Handoff 的设计与测试背景。当前插件已将协作与项目记忆拆分。功能配置和开发见[扩展指南](features.zh.md)，LLMnotBook 的直接调用、授权和人工收录流程见[项目记忆](project-memory.zh.md)。

> **文档定位：** `dsh-swarm` 中文架构镜像规范（`docs/dsh-swarm-architecture.zh.md`），与英文权威版 [`docs/dsh-swarm-architecture.md`](dsh-swarm-architecture.md) 保持 1:1 对齐。本文档所定义的所有面向用户的 UI 文案、斜杠命令输出及 CLI 信息均以**简体中文优先**（默认 `zh-CN`，英文 `en-US` 作为回退）。
>
> **目标运行时：** `@deepseek-ai/dsh@0.3.0-rc.4`（`@deepseek-ai/cordis@~4.2.1`，Node.js 按 `dsh/package.json` 要求为 `^24.22.3 || >=26.13.1`，已在 Windows 11 + WSL2 Ubuntu 的 `v24.24.0` 上验证）。
> **设计依据：** 综合已验证的 `dsh@0.3.0-rc.4` 内部机制（[dsh-internals-and-isolation.zh.md](dsh-internals-and-isolation.zh.md)、[dsh-plugin-sdk-guide.zh.md](dsh-plugin-sdk-guide.zh.md)）与 Antigravity `44.9.1` 编排模式（[antigravity-swarm-analysis.zh.md](antigravity-swarm-analysis.zh.md)），并严格遵循已批准的 Phase 3 五项基线架构决策。下文第 1–8 节保留 Phase 3 原始设计基线；**第 0 节**记录已落地的 **Phase E 模块化微内核**生产架构。

---

## 0. 已落地的 Phase E 模块化微内核架构（生产目录布局）

Phase E 将 `packages/dsh-swarm/src/` 从平铺的巨型后端 `.ts` 文件重构为零循环依赖的**模块化微内核**，同时保持全部对外 `/dsh-swarm` RPC（接入 `auto-dispatch` 后为 **`29`** 个）及 LLM 工具 Schema `100%` 向后兼容（**Windows 与 WSL2 ext4 双端 `9/9` 套件、`148/148` 用例全绿**）。

### 0.1 重构前后结构对比

| 维度 | 重构前（平铺根级巨无霸文件） | 重构后（模块化微内核） |
|---|---|---|
| **插件入口（`src/index.ts`）** | `~1,300+` 行混杂配置、RPC、HTTP/SSE、生命周期与工具挂载 | **`129` 行**纯拓扑装配（`SwarmKernel.use(...)` + `boot()` + `dispose()`） |
| **根级后端文件** | `14` 个大型平铺 `.ts`（含 `1,670` 行 `protocol.ts`） | **`14` 个薄兼容门面（`7L–16L`）** + **`115` 个模块化后端 `.ts`**（最大 **`646L`**，`<= 650L`） |
| **DSH Cordis Hook 接入** | 各模块散落直接调用 `ctx.on(...)` / `agent.ctx.on(...)` | **全仓唯一网关 `src/kernel/hook-gateway.ts`（`DshHookGateway`）** 纳管全部 `15` 个 `DSH_MANAGED_EVENTS` |
| **API / 鉴权 / 参数校验** | RPC / 工具 / 命令各自实现鉴权与 Schema 校验 | **统一引擎 `src/kernel/action-registry.ts`（`ActionRegistry`）** 统一承载 **`29`** 个 RPC、工具与命令 |
| **跨模块协作** | 临时 `attach*()` setter 硬耦合 | **`SwarmEventBus`**（`20` 个强类型事件、`4` 个瀑布流）+ **`ServiceToken<T>`** 依赖注入（`provide`/`require`） |
| **OS 子进程原语** | `wsl.exe`、`taskkill`、环境脱敏与发行版正则散落重复 | **全仓唯一出口 `src/modules/proc/*`**（外部零重复定义） |
| **浏览器 UI（`src/client.tsx`、`src/ui/*`、CSS）** | `11` 个 UI 文件（`lib/client.js`） | **`11` 个 UI 文件**（`683,294 B`，`hasZod: false`，`hasNode: false`，含非蜂群 Choice Card 与 `EnvDrawer` 自动调度控件） |

### 0.2 四大微内核核心原语（`src/kernel/`）

| 原语 | 文件 | 核心契约 |
|---|---|---|
| **`SwarmKernel`** | `src/kernel/kernel.ts` | 模块拓扑启动（`SwarmModule`：`id`、`dependsOn?`、`setup(kctx)`、`dispose?()`）、环/缺失依赖检测、启动回滚、强类型 `ServiceToken<T>` DI、作用域清理（`sessionScopeId`/`workerScopeId`）及逆序 `dispose()`。 |
| **`DshHookGateway`** | `src/kernel/hook-gateway.ts` | **全仓唯一 Cordis Hook 网关**，覆盖全部 `15` 个 `DSH_MANAGED_EVENTS`（`6` 个瀑布流含同步 `AsyncIterable` `llm/stream`、`2` 个串行、`7` 个广播）。确定性阶段顺序：**`guard`（`{ prepend: true }` FIFO）→ `policy` → `bridge` → `telemetry`**。`disposeScope(scope)` 自动卸除监听，零泄漏。 |
| **`ActionRegistry`** | `src/kernel/action-registry.ts` | 统一 API 引擎（`define` / `invoke` / `invokeRpc` / `findByRpc` / `findByTool` / `findByCommand`），内置鉴权等级（`public` \| `owner` \| `coordinator` \| `internal`）、Zod `inputSchema` 校验及标准 `SwarmActionError` 错误码（`BAD_REQUEST`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`UNLANDED_CHANGES`、`METHOD_NOT_FOUND`、`INTERNAL`）。 |
| **`SwarmEventBus`** | `src/kernel/event-bus.ts` | 强类型内部领域事件总线（`20` 个 `SwarmEventMap` 事件含 `autoDispatch:evaluated` 与 `autoDispatch:escalation` + `4` 个 `SwarmWaterfallMap` 扩展钩子：`route:select`、`worker:before-spawn`、`land:before-apply`、`prompt:enrich`）。 |

> **Schema 拆分（`src/protocol/*`）：** 原 `1,670` 行 `src/protocol.ts` 已拆为 `10L` 薄门面并按领域分布于 `src/protocol/{index,types,runtime,rpc,tools}.ts`（最大 `532L`），`100%` 保持 `112/112` 原有运行时导出、**`29` 个 `SWARM_RPC_METHODS`**（新增 `evaluateAutoDispatch` 与 `setAutoDispatchMode`）及预算门禁（`swarmToolArgsSchema = 1,899 <= 2,200`，`workerSwarmToolArgsSchema = 1,229 <= 1,400`）。

### 0.3 12 个无环可插拔模块 DAG（`L0`–`L4`）

| 层级 | 模块 ID | `dependsOn` | 提供的 `ServiceToken<T>` | 职责 |
|---|---|---|---|---|
| **L0** | `proc` | `[]` | `swarm.proc.shell`、`swarm.proc.wsl`、`swarm.proc.sysload` | 唯一 OS 原语出口（`pwsh 7`、`wsl.exe`、`taskkill`、`SAFE_WSL_DISTRO_RE`、环境脱敏、输出裁剪、`SystemLoadMonitor`） |
| **L0** | `prompt` | `[]` | `swarm.prompt` | KV 缓存稳定的协调者/worker 提示词构建、`LLMnotBook` 状态投影与一次性静态 `prompt:enrich` 瀑布流 |
| **L0** | `store-board` | `[]` | `swarm.store`、`swarm.board` | 耐久 JSONL 存储、双投影（`dshSwarm` / `dshSwarmSummary`）、公共板运行时、停止门控与两级看门狗 |
| **L0** | `router` | `[]` | `swarm.router` | `SwarmRouter`、三态熔断器、被动 `llm/stream` 探针、路由预设、单价账本与只读 CC Switch SQLite 导入 |
| **L1** | `workspace` | `['proc']` | `swarm.workspace` | Git 工作树生命周期、WSL2 ext4 镜像协议、三路合并、`previewLand`、原子回滚与 `ownedPaths` 写范围守卫 |
| **L1** | `runners` | `['proc']` | `swarm.cliRunner`、`swarm.runnerRegistry` | 面向异构外部 CLI/ACP 执行器（`claude`、`codex`、`wsl:*`）的统一 `WorkerRunner` 注册表及 `wsl:dsh` 零密钥 stdio 回环 `wsl-llm-bridge.ts`（`wsl-llm-wire.ts`） |
| **L1** | `telemetry-sse` | `['proc', 'store-board', 'router']` | `swarm.telemetry` | 内存态 `LiveTelemetryHub`、作用域释放时 `clearSessionGates`、看门狗评估与合并 SSE 推送流 |
| **L2** | `shadow-verify` | `['proc', 'workspace']` | `swarm.shadowVerify` | 经验证的影子集成工作树队列（`pwsh7` / `wsl-bash` / `posix-sh`）及多树联合原子批合入 `verifyAndLandBatch`（`batch.ts`） |
| **L2** | `human-loop` | `['store-board', 'telemetry-sse']` | `swarm.humanLoop` | Worker `approval/request` 倒计时守卫钩子与双向选择卡提问桥接 |
| **L3** | `auto-dispatch` | `['store-board', 'human-loop', 'telemetry-sse']` | `swarm.autoDispatch` | 零 Token 回合前任务评估（`scorer.ts`）、一键 Choice Card 建议（默认 `suggest`）、受控自动拉起（`auto`）、`/swarm auto` 小任务降级与单代理动态升级监测（`escalation.ts`） |
| **L3** | `orchestrator` | `['proc', 'workspace', 'shadow-verify', 'prompt', 'store-board', 'router', 'runners', 'telemetry-sse', 'human-loop']` | `swarm.orchestrator` | Worker 生命周期、独立 `:tombstone` 与工蜂作用域释放、三档路由、故障转移、背压与跨 Agent 接力 |
| **L4** | `api-adapters` | *全部 11 个 L0–L3 模块* | `swarm.apiAdapters.workerHooks` | 统一 **`29`-RPC** `ActionRegistry` 动作、斜杠命令、HTTP/SSE/附件适配器、生命周期钩子与配置读取器 |

*注：`api-adapters` 中保留了显式的 L4 桥接调用 `board.attachTelemetry(telemetry)` 与 `board.bindUnlandedTreeChecker(...)`，从而确保 L0 `store-board` 对 `telemetry-sse` 与 `workspace` 保持零反向依赖。*

### 0.4 四项永久架构门禁（`test/unit.test.ts`）

1. **唯一 Hook 网关、唯一 OS 原语出口与体积红线：** `src/index.ts <= 180L`（实测 `129L`）、全部 `14` 个薄门面 `<= 30L`（`7L–16L`）、全部 `115` 个模块后端 `.ts` `<= 650L`（最大 `646L`），`src/kernel/hook-gateway.ts` 之外零直接 `.on('agent|tools|llm|user-questions|approval|session/...')`，`src/modules/proc/*` 之外零重复 `wsl.exe` / `taskkill` / `SAFE_*DISTRO` / `scrub*Env` 定义。
2. **`SwarmKernel` 拓扑启动与可插拔扩展：** 验证按依赖顺序执行 `setup()`、基于 `createServiceToken` 的自定义模块注册、逆序 `dispose()` 以及对循环依赖的确定性拒绝。
3. **`DshHookGateway` 阶段顺序与作用域清理：** 验证 `guard -> policy -> bridge -> telemetry` 确定性分发顺序及 `disposeScope()` 后监听数归零。
4. **`ActionRegistry` 统一治理：** 验证 `invokeRpc()` 下的所有者鉴权拒绝（`FORBIDDEN`）、Zod 参数校验（`BAD_REQUEST`）、标准错误映射（`CONFLICT`）与强类型成功封装。

### 0.5 Default-WSL2 A1-Plus 增强能力（v5 真机硬化）

`muyusvip / deepseek-v4.1-flash` 真机实测（`v1`–`v5`，详见 [`docs/env-verification-report.zh.md`](env-verification-report.zh.md) §6.5）驱动了四项建立在微内核之上的生产级升级：

- **默认 WSL2 自动路由（`defaultAgentEnv: 'auto'`）：** WSL2 可用时，内置 `dsh` 工蜂自动路由至原生 ext4（`wsl:dsh`）——即使 `externalAgentsEnabled: false` 亦默认放行；不可用时带显式 `fallbackReason` 回退至 Windows 宿主（`pwsh 7.4.22`）；显式传入 `host:dsh` 则强制走宿主机。
- **零密钥 Stdio 隧道回环 `wsl-llm-bridge`（`src/modules/runners/wsl-llm-bridge.ts` + `wsl-llm-wire.ts`）：** 通过多路复用 stdio 回环隧道（单帧上限 `18 MiB`）将 WSL2 `wsl:dsh` 的模型请求反向代理至 Windows 宿主执行。零真实 API Key 进入 WSL2；临时运行文件位于 `$CLEAN_ROOT/runtime/tmp`（`0600`）并在退出时自动清理。
- **联合原子批合入影子验证（`src/modules/shadow-verify/batch.ts` + `swarm({ action: 'land', name: 'all' })`）：** 在同一棵共享影子集成树中合并全部未合入工作树，仅执行一次 `verifyCommand`（任一成员属 WSL2 时选 `wsl-bash`）；冲突或失败时 `rootCwd` 零写入；通过后逐成员落盘并生成独立回滚包（提交异常按逆序 `rollbackLand`），彻底破除跨模块单树验证死锁。
- **独立单飞 `waitForInitialWslProbe`（`src/adapter/env-probes.ts`）：** 将 WSL 探针与慢速 `probeAvailableAgents` / `probePwshEnvironment` 解耦，带 `.finally` 异常自动重试清理（`12,000 ms` 兜底），实机冷启动探针耗时从 `6,423 ms` 降至 **`130 ms`（`49x` 提速）**，消除冷启动误回退竞态。

### 0.6 可插拔 `auto-dispatch` 模块（第 12 个微内核插件）

`src/modules/auto-dispatch/{scorer,escalation,index}.ts` 在零提示词前缀膨胀的前提下提供零 Token 任务分诊与单代理动态升级：

- **本地零 Token 确定性评估器（`scorer.ts`，`< 5ms`，实测 `0.03–0.06ms`）：** 对纯问答与单文件小修硬否决，对多模块并行修改、独立安全/代码审查与架构重构高分触发（`0` 调度 LLM Token）。
- **默认 `autoDispatchMode: 'suggest'`（`'off' | 'suggest' | 'auto'`）：** 普通非蜂群单代理会话（`state === null`）下在输入框上方非阻塞弹出 1-click Choice Card（`autodisp-*`：**`一键启动 Swarm`** / **`继续单代理`** / **`本次会话不再提示`**），零虚假蜂群状态胶囊。可在 **`EnvDrawer` → `执行底座`** 内热切换（`setAutoDispatchMode` RPC）。`/handoff --force` 强制启动 Swarm；`/swarm auto <task>` 显式评估；`'auto'` 模式下 `/handoff <小任务>` 自动降级直走单代理省 Token。
- **默认 `autoEscalationEnabled: true`（`escalation.ts`）：** 监控非蜂群根会话，当上下文达 `>= 60,000` tokens 或同一测试/构建命令连续失败 `>= 2` 次时，弹出带去重与 `15 分钟`冷却的动态升级 Choice Card（`autoesc-*`）。
- **协议与安全：** 新增 `evaluateAutoDispatch` 与 `setAutoDispatchMode`（`SWARM_RPC_METHODS = 29`，`owner` 鉴权、严格参数边界校验与 UNC/NUL `cwd` 拦截），并通过 `SwarmEventBus` 派发 `autoDispatch:evaluated` 与 `autoDispatch:escalation`。

---

## 已锁定的架构决策

| # | 决策领域 | 已批准基线方案 | 核心工程锚点 |
|---|---|---|---|
| **D1** | 多 Agent 编排底座 | **方案 B — 直接基于 `ctx.agents` 构建专用 `SwarmSessionManager`** | `meta: { origin: 'side', parentSession: root.id, cwd }` + 固定 `session/title`（`source: { kind: 'user' }`）+ `cancel({ kind: 'parent' })` 配合 `whenIdle()` 后再执行 `handle.dispose()` |
| **D2** | 模型路由与质量升级 | **方案 A — 自适应 `boost` 角色档位路由器 + 自动升级 + 429 故障转移** | 角色档位（`planner`/`coordinator`/`worker`/`verifier`/`boost`）、`attempts >= 2` 自动触发对抗性质疑-验证、日志纯净的 `agent.model.select()` + 结束回合 + `agent.followup()` 故障转移 |
| **D3** | 并行文件安全与工作区 | **方案 A — 默认 `workspace: "inherit"` + 硬性写范围守卫 + 可选 Git Worktree `share`** | 覆盖 `write`/`edit`/`apply_patch`/`pwsh`/`bash` 的单调 `agent.ctx.tools.guard()`、强只读 verifier `agent.ctx.tools.restrict()`、无副作用 `git worktree add --detach` 及即时回退 `inherit` |
| **D4** | 消息板与持久化 | **方案 A — MVP 单 `main` 频道消息板，预留 V2 多频道 Schema** | 只追加 `PluginRecordMap`（`appendPluginRecord()`，`ignorable: true`），预留 `channel` + `control` 字段以实现 V2 零迁移平滑扩展 |
| **D5** | 用户交互界面 | **方案 A — 原生零轮询 `dsh.client` Web UI（中文优先）+ 简洁 Headless/CLI 体验** | 仅推送的 `useProjection('dshSwarm')` + `dshSwarmSummary` + 基于 `/api` 的 SRC `@Remote()` RPC + 5 个原生 `dsh` UI 集成界面 |

---

## 1. 总体愿景与核心心智模型

### 1.1 “形为 Swarm，核为 Handoff”

`dsh-swarm` 为 `@deepseek-ai/dsh` 引入了 **`/handoff`**（并提供全功能对等别名 `/swarm`）。用户只需输入一次 `/handoff <objective>`，即可将端到端执行权移交给一个自主、持久化的多 Agent 内核，该内核将四种经实战验证的工作流融为一体：

1. **结构化需求澄清（`grill-me` -> `GRILL` 阶段）：** 在针对模糊需求消耗 token 写代码之前，协调者通过原生 `ctx.userQuestions`（交互式 Web/TUI）或显式记录假设（Headless CLI）进行紧凑、有界的访谈，直到锁定所有高影响决策。
2. **自适应智能与质疑验证（`boost` -> `ModelRouter` + `VERIFY` 升级）：** 常规实现切片运行在快速、高性价比的模型上；架构规划、独立验证以及顽固失败（`attempts >= 2`）会自动升级到更强推理模型或对抗性质疑-验证循环。
3. **契约化并行文件归属（`teamwork` -> 任务 DAG + 硬性写范围守卫）：** 工作被拆解为无环任务 DAG（`handoff_task`），每个切片拥有显式且互不重叠的文件系统路径（`ownedPaths`），并在工具调度层通过 `agent.ctx.tools.guard()` 单调强制校验，无需强制使用 Git worktree 即可消除静默覆盖冲突。
4. **事件驱动的同伴蜂群（`swarm` -> `SwarmSessionManager` + 持久化消息板 + 零成本 `swarm_wait`）：** Worker 作为独立 `dsh` 会话（`origin: 'side'`）运行，通过只追加持久化消息板（`PluginRecordMap`）协同。空闲 worker 通过 `swarm_wait`（`exec.concludeTurn()`）以**零 LLM token 成本**休眠，由 `@name`/`@all` 门铃精确唤醒，支持任意兄弟或协调者 `fork`，并由**零 token 宿主侧 Cordis 看门狗**全程监管。

### 1.2 生命周期状态机

```mermaid
stateDiagram-v2
    [*] --> GRILL: "/handoff <objective> (ambiguous)"
    [*] --> PLAN: "/handoff --fast <objective> or clear spec"
    [*] --> EXECUTE: "Trivial 1-file fast-path"

    GRILL --> PLAN: "Requirements locked (or headless auto-defaults)"
    GRILL --> PAUSED: "User /handoff pause or abort"

    PLAN --> EXECUTE: "Plan approved (plan-review card or auto mode)"
    PLAN --> GRILL: "User requests clarification revision"
    PLAN --> PAUSED: "User /handoff pause"

    EXECUTE --> VERIFY: "All implementation tasks done + checkpoints green"
    EXECUTE --> PAUSED: "Budget cap / user pause"
    EXECUTE --> FAILED: "Unrecoverable blocker / user cancel"

    VERIFY --> EXECUTE: "Verifier rejects slice (attempts < max -> fix; attempts >= 2 -> boost)"
    VERIFY --> SYNTHESIZE: "Independent verifier passes all acceptance criteria"
    VERIFY --> PAUSED: "Budget cap / user pause"

    SYNTHESIZE --> DONE: "Final summary delivered + workers cleanly settled/killed"
    PAUSED --> GRILL: "/handoff resume (from GRILL)"
    PAUSED --> PLAN: "/handoff resume (from PLAN)"
    PAUSED --> EXECUTE: "/handoff resume (from EXECUTE)"
    PAUSED --> VERIFY: "/handoff resume (from VERIFY)"
    DONE --> [*]
    FAILED --> [*]
```

### 1.3 分层系统架构

```text
+------------------------------------------------------------------------------+
|  LAYER 5: UX Surfaces (Chinese-First)                                        |
|  - Native dsh.client Web UI (Right Sidebar Tab, Composer Dock, Activity      |
|    Island, Slash Command Card, Native userQuestions Plan Review)             |
|  - Headless / CLI Formatter (/handoff status|plan|pause|resume|cancel)       |
|  - Push Projections: useProjection('dshSwarm') + dshSwarmSummary             |
|  - Control RPCs: TypertRemoteService SRC @Remote() over /api                 |
+--------------------------------------+---------------------------------------+
                                       | (Zero-polling push / /api RPC)
+--------------------------------------v---------------------------------------+
|  LAYER 4: Dynamic Prompt & Cost-Efficiency Engine                            |
|  - Scoped ctx.systemPrompt.section() (cache-stable rules + compact delta)    |
|  - Sizing law (1 / 2 / 3+), Zero Phase-1 scouts, #seq pointers, [checkpoint] |
|  - Same-turn [done] + swarm_wait, Windows + POSIX Screenshot: evidence       |
+--------------------------------------+---------------------------------------+
                                       |
+--------------------------------------v---------------------------------------+
|  LAYER 3: Handoff Protocol, Tools, Guards, Stop-Gate & Watchdog              |
|  - /handoff & /swarm commands + headless pre-step hook + /goal auto-disarm   |
|  - Tools: swarm, post_message, read_board, swarm_wait, handoff_{plan,task,   |
|    phase} (scoped on handoff agents only, host: 'independent')               |
|  - Hard Write-Scope Guard (write/edit/apply_patch/pwsh/bash) + Read-Only     |
|    Verifier restrict() + Optional non-mutating Git worktree share            |
|  - agent/turn-stopping Stop-Gate (!isParkedOnSwarmWait) + Zero-Token Watchdog|
+--------------------------------------+---------------------------------------+
                                       |
+--------------------------------------v---------------------------------------+
|  LAYER 2: SwarmSessionManager & boost Model Router                           |
|  - Dedicated manager over ctx.agents.create()/resume() (origin: 'side')      |
|  - Pinned user-source session/title, non-'user' dispatch source              |
|  - Clean shutdown: cancel({ kind: 'parent' }) + whenIdle() -> dispose()      |
|  - Arbitrary sibling/coordinator fork via ctx.sessionQuery.observeSession()  |
|  - Bounded concurrency queue + idle eviction + permanent kill tombstones     |
|  - Role-tier router + attempts>=2 boost escalation + 429 end-turn failover   |
+--------------------------------------+---------------------------------------+
                                       |
+--------------------------------------v---------------------------------------+
|  LAYER 1: Durable State & Projections (Root Session Log = Single Source)     |
|  - PluginRecordMap via appendPluginRecord() (ignorable: true) +              |
|    pluginRecordOf() (5 schemas: handoff-state, task-dag, roster, board-post, |
|    plan-view)                                                                |
|  - Pure synchronous Zod SessionProjections: dshSwarmSummary + dshSwarm       |
|    (SessionProjectionSummaryExcluded<SwarmWireView> | null)                  |
+------------------------------------------------------------------------------+
```

### 1.4 不可妥协的系统不变量

1. **零核心修改：** `dsh-swarm` 严格作为外部 Cordis 插件包（`packages/dsh-swarm/`）发布，通过 `dsh plugin --profile <name> add ./packages/dsh-swarm` 安装。绝对不修改 `node_modules/@deepseek-ai/*`。
2. **100% 会话可重建性与前向安全性：** 每条持久化 handoff 记录均通过 `appendPluginRecord()`（自动打标 `ignorable: true`）写入，因此即使禁用或卸载 `dsh-swarm`，也绝不会破坏会话重载（`dsh-session-persistence/src/storage-contract.ts:58-77` 中的 `validateStoredEvents()`）。
3. **零作用域泄漏：** Handoff 工具（`swarm`、`post_message`、`read_board`、`swarm_wait`、`handoff_*`）与系统提示词片段仅注册在参与当前 handoff 的 `agent.ctx` 作用域上 — 绝不全局注册 — 从而确保普通 `dsh` 会话承受零提示词 token 与工具 Schema 开销。
4. **跨平台对称性：** 在 Windows（`pwsh`、盘符路径、CRLF/LF 规范化）与 WSL/Linux（`bash`、POSIX 路径）上保持完全一致的行为。

---

## 2. 包结构与 Cordis 插件组合

### 2.1 目录布局（`packages/dsh-swarm/`）

```text
packages/dsh-swarm/
├── package.json
├── cordis.patch.yml                     # Required dsh.bundle overlay mounting dsh-swarm into profiles
├── tsconfig.json
├── tsdown.config.ts
├── locale/
│   ├── zh.json                          # Simplified Chinese display metadata & UI copy (zh primary)
│   └── en.json                          # Required by dsh-app-boot/src/package-meta.ts:179 for plugin meta
├── src/
│   ├── index.ts                         # Host Cordis plugin entry (Service + Config + apply)
│   ├── types.ts                         # Client-safe shared types & Config interface (zero Node imports)
│   ├── shared/
│   │   ├── constants.ts                 # Record type keys, phase enums, tag/mention/screenshot regexes
│   │   ├── schemas.ts                   # Zod schemas for PluginRecordMap payloads & projection views
│   │   ├── fold.ts                      # Pure synchronous projection reducers (init/apply)
│   │   ├── dag.ts                       # Task DAG cycle check (Kahn), ready-queue & critical path
│   │   ├── mentions.ts                  # @mention, #seq, [done]/[checkpoint], Win+POSIX Screenshot: parser
│   │   └── i18n.ts                      # Shared locale keys & Chinese-first formatting helpers
│   ├── server/
│   │   ├── service.ts                   # DshSwarmService (extends TypertRemoteService, @Remote RPCs)
│   │   ├── persistence.ts               # Typed appendPluginRecord() / pluginRecordOf() helpers
│   │   ├── projections.ts               # dshSwarm & dshSwarmSummary ProjectionDefinitions
│   │   ├── session-manager.ts           # SwarmSessionManager (ctx.agents, origin:'side', fork, settle, queue)
│   │   ├── model-router.ts              # Adaptive boost ModelRouter (role tiers, escalation, 429 failover)
│   │   ├── workspace-manager.ts         # Optional non-mutating Git worktree manager + inherit fallback
│   │   ├── write-scope-guard.ts         # Hard agent.ctx.tools.guard() + verifier restrict() + Win/POSIX paths
│   │   ├── board-runtime.ts             # Live waiter table, wakeup routing, atomic swarm_wait park/wake
│   │   ├── stop-gate.ts                 # agent/turn-stopping verification gate + swarm_wait interlock
│   │   ├── watchdog.ts                  # Zero-token host-side Cordis stall watchdog
│   │   ├── commands.ts                  # /handoff & /swarm command handlers + headless pre-step + /goal disarm
│   │   ├── prompt-engine.ts             # Scoped ctx.systemPrompt.section() builders (phase + role aware)
│   │   ├── artifact-route.ts            # Optional ctx.webServer screenshot serving (workspace-jailed, auth required)
│   │   └── tools/
│   │       ├── index.ts                 # Scoped tool registration matrix per role
│   │       ├── swarm-tool.ts            # `swarm` (status/models/add/model/kill/title)
│   │       ├── board-tools.ts           # `post_message`, `read_board`, `swarm_wait`
│   │       └── handoff-tools.ts         # `handoff_plan`, `handoff_task`, `handoff_phase`
│   └── client/
│       ├── index.ts                     # Browser Cordis entry (`export const inject`, `apply(ctx, config)`)
│       ├── rpc.ts                       # Typed wrapper over ctx.connection.rpc.call('/api', 'dshSwarm/*', { args })
│       ├── locales.ts                   # LocaleNamespaceMap registration (zh-CN default + en-US)
│       ├── components/
│       │   ├── SwarmBoardTab.tsx        # Right-sidebar 4-tab container (总览/消息板/成员/任务依赖图 & 蜂巢)
│       │   ├── OverviewPane.tsx         # Phase stepper, plan card, budget meter, pause/resume/boost controls
│       │   ├── MessageBoardPane.tsx     # #seq feed, @mention pills, human reply composer, Screenshot reel
│       │   ├── RosterPane.tsx           # Member cards, role/tier badges, one-click openSession, kill/model
│       │   ├── DagHivePane.tsx          # Interactive SVG task DAG + live hexagonal Hive pulse view
│       │   ├── HandoffDock.tsx          # Compact conversation.input.dock composer pill
│       │   ├── HandoffCommandRow.tsx    # conversation.chat.commandview inline slash-command card
│       │   └── SwarmActivity.ts         # ctx.sessionPanelActivities adapter (Activity Island)
│       └── styles.css                   # Scoped/namespaced CSS embedded via client bundle meta()
└── test/
    ├── unit/                            # Pure fold, DAG, Write-Scope Win/POSIX, mentions/screenshot tests
    └── integration/                     # In-process Cordis harness with mock LlmAdapter
```

### 2.2 `package.json` 清单、`dsh.bundle` 与 `dsh.client` 声明

已对照 `dsh-package-manifest/src/types.ts:8-100`、`dsh-plugin-manager/src/operations.ts:109-111`、`dsh-client-modules/src/client/manifest.ts:238-258`、`dsh-client-modules/README.md:34,50-68` 与 `dsh-client-ui-agent-team/package.json:1-85` 验证：

```json
{
  "name": "dsh-swarm",
  "version": "0.1.0",
  "description": "Autonomous /handoff multi-agent swarm kernel for DeepSeek Harness (grill-me + boost + teamwork + swarm)",
  "type": "module",
  "main": "./lib/index.js",
  "types": "./lib/types/index.d.ts",
  "engines": {
    "dsh": ">=0.3.0-rc.0 <0.4.0",
    "node": "^24.22.3 || >=26.13.1"
  },
  "exports": {
    ".": {
      "types": "./lib/types/index.d.ts",
      "default": "./lib/index.js"
    },
    "./client": {
      "types": "./lib/types/client/index.d.ts",
      "default": "./lib/client.js"
    },
    "./types": {
      "types": "./lib/types/types.d.ts",
      "default": "./lib/types.js"
    },
    "./locale/*.json": "./locale/*.json",
    "./package.json": "./package.json"
  },
  "dsh": {
    "manifestVersion": 1,
    "bundle": {
      "patch": "./cordis.patch.yml"
    },
    "client": {
      "platform": "web",
      "inject": [
        "@deepseek-ai/dsh-api-session-controller",
        "@deepseek-ai/dsh-client-connection",
        "@deepseek-ai/dsh-client-locale",
        "@deepseek-ai/dsh-client-ui-chat",
        "@deepseek-ai/dsh-client-ui-conversation",
        "@deepseek-ai/dsh-client-ui-primitives",
        "@deepseek-ai/dsh-client-ui-session",
        "@deepseek-ai/dsh-client-ui-session-panel",
        "@deepseek-ai/dsh-client-ui-sidebar-right",
        "@deepseek-ai/dsh-client-ui-workspace"
      ],
      "external": [
        "@deepseek-ai/dsh-client-store"
      ]
    }
  },
  "files": [
    "cordis.patch.yml",
    "lib/",
    "locale/"
  ],
  "scripts": {
    "build": "tsdown",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "~4.2.1",
    "@deepseek-ai/dsh-agent": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-commands": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-llm": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-session": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-session-projection": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-session-query": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-session-store": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-system-prompt": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-tools": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-typert-protocol": ">=0.3.0-rc.0 <0.4.0"
  },
  "dependencies": {
    "@deepseek-ai/schemastery": "~3.20.1",
    "zod": "4.6.6"
  }
}
```

**关键打包规范（已在 Phase 1 与 Phase 3 验证）：**
- **强制声明 `dsh.bundle`：** 根据 `dsh-plugin-manager/src/operations.ts:109-111`，任何通过 `dsh plugin add` 安装但未声明 `dsh.bundle.patch` 的包都会输出警告 `declares no dsh.bundle — installed as a plain dependency, not a profile layer`，且**绝不会挂载** Host 服务或 `dsh.client`。因此必须同时声明 `dsh.bundle: { patch: "./cordis.patch.yml" }` 并在 `files` 中分发 `cordis.patch.yml`。
- **Locale 元数据约定：** `dsh-app-boot/src/package-meta.ts:179` 严格探测 `${specifier}/locale/en.json` 以发现 `meta.title`/`meta.description` 与同级语言文件（与 `dsh-client-ui-agent-team/locale/{en.json,zh.json}` 一致）。若只提供 `en-US.json`/`zh-CN.json` 而缺少 `en.json`/`zh.json`，将静默丢失插件展示元数据。
- **Peer vs Dev 依赖与 SemVer 范围：** `@deepseek-ai/cordis` 及所有 `@deepseek-ai/dsh-*` 运行时包必须保留在 `peerDependencies` 中并使用 `>=0.3.0-rc.0 <0.4.0`（配合 `engines.dsh: ">=0.3.0-rc.0 <0.4.0"`，避免在 `0.3.0-rc.5+` 上被拒绝，同时在 `devDependencies` 中镜像精确安装版本用于类型检查与测试），以确保 Node ESM 解析到宿主中完全相同的单例类而非重复副本。
- **禁止客户端导出 `Config`：** 由于 Host 插件声明了顶层 `.volatile()` 配置字段，且 `dsh-client-modules/src/config-sync.ts` 会自动将其同步到浏览器（`apply(ctx, config: SyncedConfig<DshSwarmConfig>)`），因此 `./client` 入口**绝不能**导出自己的 `Config` Schema（`dsh-client-modules/README.md:54`：*“A Client face that exports its own `Config` schema keeps ordinary Cordis configuration and fails to activate when its row also carries synced values”*）。
- **预构建客户端产物要求：** `dsh-client-modules/src/index.ts:120-138` 要求 `./lib/client.js` 在 `dsh web` 启动前已存在于磁盘上（否则抛出 `MissingClientBundleError`）。

### 2.3 安装与 `cordis.patch.yml` 组合

使用官方 CLI 安装到任意隔离或生产 profile（已在 [dsh-plugin-sdk-guide.zh.md](dsh-plugin-sdk-guide.zh.md) 与 [env-verification-report.zh.md](env-verification-report.zh.md) 中验证）：

```powershell
# Windows (isolated profile)
dsh plugin --profile lingshu-dev add ./packages/dsh-swarm
```

```bash
# WSL / Linux (isolated profile)
dsh plugin --profile lingshu-dev add ./packages/dsh-swarm
```

**关键 `cordis.patch.yml` Schema 不变量（`dsh-app-boot/src/index.ts:578-608`）：**
`parsePatchList()` 要求每一份 `cordis.patch.yml`（包括包内置 bundle 补丁和 profile 叠加补丁）都必须是**顶层 YAML 数组（`PatchOptions[]`）** — 顶层 YAML 映射会导致 `dsh` 在启动时直接崩溃并报错 `must be a top-level YAML array of loader patch entries`（`dsh-app-boot/src/index.ts:600`）。本地相对路径必须始终使用 **POSIX 正斜杠**（`./packages/dsh-swarm`，绝不能用 `.\packages\dsh-swarm`），以确保 `cordis-plugin-loader` 在 Windows 与 WSL2 上解析完全一致。

**(a) 包内置 Bundle 补丁（`packages/dsh-swarm/cordis.patch.yml`，由 `dsh.bundle.patch` 引用）：**
```yaml
# Mounted automatically when installed via `dsh plugin add ./packages/dsh-swarm`
- insert:
    - id: dsh-swarm
      name: dsh-swarm
```

**(b) 可选用户 Profile 配置覆盖（`<profileDir>/cordis.patch.yml`）：**
```yaml
# Top-level YAML array targeting the mounted `dsh-swarm` entry id
- id: dsh-swarm
  config:
    defaultMode: auto
    maxConcurrentWorkers: 4
    maxTotalWorkers: 8
    idleEvictMs: 300000
    stallCheckIntervalMs: 30000
    stallTimeoutMs: 180000
    workerSilenceTimeoutMs: 240000
    defaultWorkspaceMode: inherit
    autoBoostAfterFailures: 2
    maxSwarmTurns: 80
    maxEstimatedCostUsd: 5.0
    tiers:
      planner: null
      coordinator: null
      worker: null
      verifier: null
      boost: null
```

### 2.4 Cordis 服务 `inject` 依赖图与优雅降级

`DshSwarmService` 将**强依赖（Required）**服务与通过 `ctx.inject([...], scope => ...)` 延迟绑定的**可选（Optional）**服务清晰分离：

| 层级 | Cordis 服务键 | 来源包 | 用途与缺失时的回退策略 |
|---|---|---|---|
| **强依赖** | `agents` | `@deepseek-ai/dsh-agent` | 创建/恢复/获取 worker 会话；监听生命周期事件（`agent/created`、`agent/status`、`agent/turn-stopping`、`agent/request-error`、`agent/pre-step`） |
| **强依赖** | `sessions` | `@deepseek-ai/dsh-session-store` | 查询活跃会话、通过 `appendPluginRecord()` 执行持久化写入 |
| **强依赖** | `sessionProjections` | `@deepseek-ai/dsh-session-projection` | 注册 `dshSwarm` 与 `dshSwarmSummary` 纯函数 projection |
| **强依赖** | `tools` | `@deepseek-ai/dsh-tools` | 作用域化的 `agent.ctx.tools.register()`、`guard()`、`restrict()` |
| **强依赖** | `systemPrompt` | `@deepseek-ai/dsh-system-prompt` | 作用域化的 `agent.ctx.systemPrompt.section()` 动态指令注入 |
| **强依赖** | `commands` | `@deepseek-ai/dsh-commands` | 注册 `/handoff` 与 `/swarm` 斜杠命令 |
| **强依赖** | `llm` | `@deepseek-ai/dsh-llm` | 调用 `listProviders()`、`listModels()`、`resolveModelInfo()` 以完成 `boost` 档位解析 |
| **可选** | `sessionQuery` | `@deepseek-ai/dsh-session-query` | `observeSession()` 用于任意兄弟/协调者 `fork`。*回退：*若缺失，`fork` 给出可操作诊断并引导使用全新简报生成。 |
| **可选** | `sessionTitle` | `@deepseek-ai/dsh-session-title` | `rename()` 用于固定 worker 标题。*回退：*直接调用 `session.append('session/title', { title, messageSeqs: [], source: { kind: 'user' } })`。 |
| **可选** | `userQuestions` | `@deepseek-ai/dsh-user-questions` | 交互式 `GRILL` 问答与 `intent: { kind: 'plan-review' }` 审批卡片。*回退：*进入 headless 自动假设模式（在 Plan 中记录显式假设）。 |
| **可选** | `agentDefaultModel` | `@deepseek-ai/dsh-agent-default-model` | 基线默认 `ModelSelection`（`currentSelection()`）。*回退：*继承根会话 `agent.model.current()`。 |
| **可选** | `goals` | `@deepseek-ai/dsh-goal` | 当 `/handoff` 激活时检测并 `disarm()` 根会话上已武装的 `/goal`（防止 `goal-round-driver` 误唤醒冲突）。*回退：*若未加载 `/goal` 插件则无操作。 |
| **可选** | `typertGateway` | `@deepseek-ai/dsh-api-gateway` | 通过 `hasLiveClient()` 区分 headless 与活跃 Web UI；在 `DshSwarmService` 上自动导出 SRC `@Remote()` 端点。*回退：*headless 模式。 |
| **可选** | `webServer` | `@deepseek-ai/dsh-host-webserver` | 注册带鉴权的截图产物路由 `GET /api/dsh-swarm/artifact`（限定工作区沙盒）。*回退：*截图以可点击路径展示，不提供内联缩略图预览。 |

### 2.5 Host 插件 `Config` Schema（Schemastery）

Host 端 `Config` 使用 `@deepseek-ai/schemastery`（Cordis 插件配置强制要求，而 `SessionProjection` 使用 `zod`）。与 UI 相关的顶层字段均标记 `.volatile()`，从而无需重启插件即可热同步至浏览器（`dsh-client-modules/README.md:52-54`）：

```ts
import z from '@deepseek-ai/schemastery'

export interface ModelTierOverride {
  provider: string
  model: string
  reasoningEffort?: string
}

/** Plain config value shape in `src/types.ts` (consumed by `SyncedConfig<DshSwarmConfig>` on the Client face). */
export interface DshSwarmConfig {
  defaultMode: 'auto' | 'fast' | 'strict'
  maxConcurrentWorkers: number
  maxTotalWorkers: number
  idleEvictMs: number
  stallCheckIntervalMs: number
  stallTimeoutMs: number
  workerSilenceTimeoutMs: number
  defaultWorkspaceMode: 'inherit' | 'share'
  autoBoostAfterFailures: number
  maxSwarmTurns: number
  maxEstimatedCostUsd: number
  tiers: {
    planner?: ModelTierOverride | null
    coordinator?: ModelTierOverride | null
    worker?: ModelTierOverride | null
    verifier?: ModelTierOverride | null
    boost?: ModelTierOverride | null
  }
}

const tierOverrideSchema = z.union([
  z.const(null),
  z.object({
    provider: z.string().required(),
    model: z.string().required(),
    reasoningEffort: z.string(),
  }),
])

/** Host-only Schemastery schema (uses `z.const(null)` and `.step(1)`, NOT Zod `.null()`/`.int()`). */
export const Config = z.object({
  defaultMode: z.union(['auto', 'fast', 'strict']).default('auto').volatile(),
  maxConcurrentWorkers: z.number().step(1).min(1).max(16).default(4).volatile(),
  maxTotalWorkers: z.number().step(1).min(1).max(32).default(8).volatile(),
  idleEvictMs: z.number().step(1).min(10_000).default(300_000),
  stallCheckIntervalMs: z.number().step(1).min(5_000).default(30_000),
  stallTimeoutMs: z.number().step(1).min(30_000).default(180_000),
  workerSilenceTimeoutMs: z.number().step(1).min(30_000).default(240_000),
  defaultWorkspaceMode: z.union(['inherit', 'share']).default('inherit').volatile(),
  autoBoostAfterFailures: z.number().step(1).min(1).max(5).default(2).volatile(),
  maxSwarmTurns: z.number().step(1).min(5).max(500).default(80).volatile(),
  maxEstimatedCostUsd: z.number().min(0.1).max(500).default(5.0).volatile(),
  tiers: z.object({
    planner: tierOverrideSchema.default(null),
    coordinator: tierOverrideSchema.default(null),
    worker: tierOverrideSchema.default(null),
    verifier: tierOverrideSchema.default(null),
    boost: tierOverrideSchema.default(null),
  }).default({}),
})
```
*Host 端运行时通过 `Volatile<T>.get()` 读取顶层 `.volatile()` 字段（`@deepseek-ai/cordis`，与 `dsh-agent-default-model/src/index.ts:25-32,69-73` 一致）；Client 端则通过 `apply(ctx, config: SyncedConfig<DshSwarmConfig>)` 接收已同步的 `SyncedConfigRef` 包装器（`dsh-client-modules/README.md:54`）。*

---

## 3. 内核层 1 — 持久化状态、`PluginRecordMap` Schema 与 `SessionProjection`

### 3.1 经验证的仓库外会话持久化规则

对 `dsh@0.3.0-rc.4` 的直接检查确立了四条**严格、不可违背**的持久化约束：

1. **绝不为自定义事件类型直接调用原始 `session.append()`：** `Session.append()`（`dsh-session-store/src/index.ts:198-203`）从不设置 `ignorable: true`。在会话重载时，`validateStoredEvents()`（`dsh-session-persistence/src/storage-contract.ts:58-77`）会拒绝任何 `type` 不在 `KNOWN_SESSION_EVENT_TYPES`（`dsh-session/src/known-event-types.ts:22-88`）中且 `event.ignorable !== true` 的事件，直接抛出 `SessionFormatUnsupportedError`。
2. **强制使用 `PluginRecordMap` + `appendPluginRecord()` + `pluginRecordOf()`：** 仓库外插件必须通过扩充 `PluginRecordMap`（`@deepseek-ai/dsh-session-store`）声明符合 `PLUGIN_RECORD_TYPE = /^plugin:[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/u`（`dsh-session-store/src/index.ts:101`）的记录键，通过 `appendPluginRecord(session, type, data)`（`dsh-session-store/src/index.ts:156-162,438-455`，自动标记 `ignorable: true`）写入，并通过 `pluginRecordOf(event)`（`dsh-session-store/src/index.ts:143,172-176`）读取。
3. **绝不可在 `session/event` 内同步追加写入：** `dsh-session-store/src/index.ts:458-470` 会在 `session/event` 派发期间发生重入追加时抛出异常。所有响应式后续写入必须异步延后执行（例如微任务队列 / worker 唤醒调度器），或者由工具处理器与 RPC 端点驱动。
4. **始终使用异步 `await session.readEvents()`：** 同步 `session.events` 已被废弃（`dsh-session-query/src/observation.ts:34-38`）。所有派生状态必须来自 `ProjectionHandle.stateOf(session)`（O(1) 同步折叠读取），冷回放或审计时使用 `await session.readEvents()`。

### 3.2 `PluginRecordMap` 声明与完整记录 Schema

所有 handoff 状态均**独家存储在根协调者的会话日志中**，形式为五个规范 `plugin:dsh-swarm/*` 键下的只追加记录。Worker 会话仅保存自身的常规对话回合，绝不重复存储看板或 DAG 状态。

```ts
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ModelSelection } from '@deepseek-ai/dsh-agent/types'

export type HandoffPhase =
  | 'IDLE'
  | 'GRILL'
  | 'PLAN'
  | 'EXECUTE'
  | 'VERIFY'
  | 'SYNTHESIZE'
  | 'PAUSED'
  | 'DONE'
  | 'FAILED'

export type HandoffMode = 'auto' | 'fast' | 'strict'
export type MemberRole = 'coordinator' | 'planner' | 'worker' | 'verifier' | 'boost'
export type MemberState = 'working' | 'waiting' | 'stopped' | 'killed'
export type TaskStatus = 'pending' | 'ready' | 'in_progress' | 'verifying' | 'done' | 'failed' | 'blocked'
export type BoardTag = 'note' | 'claim' | 'checkpoint' | 'done' | 'blocked' | 'decision' | 'alert'

/** 1. Handoff lifecycle & configuration snapshot delta. */
export interface HandoffStateRecord {
  readonly v: 1
  readonly handoffId: string
  readonly op: 'start' | 'phase' | 'pause' | 'resume' | 'title' | 'budget' | 'finish' | 'fail'
  readonly phase: HandoffPhase
  readonly previousPhase?: HandoffPhase
  readonly mode?: HandoffMode
  readonly objective?: string
  readonly title?: string
  readonly reason?: string
  readonly grillDecisions?: readonly { readonly question: string; readonly answer: string }[]
  readonly budget?: {
    readonly maxSwarmTurns: number
    readonly maxEstimatedCostUsd: number
  }
  readonly ts: number
}

/** 2. Task DAG mutations (append-only task creation & state transitions). */
export interface TaskDagRecord {
  readonly v: 1
  readonly handoffId: string
  readonly op: 'create' | 'assign' | 'status' | 'escalate' | 'evidence'
  readonly taskId: string
  readonly title?: string
  readonly description?: string
  readonly dependsOn?: readonly string[]
  readonly ownedPaths?: readonly string[]
  readonly acceptanceCriteria?: readonly string[]
  readonly assignee?: string | null
  readonly status?: TaskStatus
  readonly attempts?: number
  readonly escalatedToBoost?: boolean
  readonly evidence?: string
  readonly failureReason?: string
  readonly ts: number
}

/** 3. Swarm roster mutations & permanent kill tombstones. */
export interface RosterRecord {
  readonly v: 1
  readonly handoffId: string
  readonly op: 'register' | 'state' | 'model' | 'workspace' | 'kill'
  readonly name: string                    // lowercase /^[a-z0-9][a-z0-9_-]{0,23}$/, not all|coordinator|coordinator-*
  readonly role?: MemberRole
  readonly state?: MemberState
  readonly workerSessionId?: SessionId     // omitted for coordinator (uses root session)
  readonly spawnedBy?: string              // 'coordinator' or parent worker name
  readonly forkedFrom?: string             // optional source member name
  readonly taskId?: string
  readonly ownedPaths?: readonly string[]
  readonly workspaceMode?: 'inherit' | 'share'
  readonly workspacePath?: string          // resolved cwd (root cwd for inherit; worktree path for share)
  readonly tier?: MemberRole
  readonly model?: ModelSelection
  readonly parkedSinceSeq?: number         // set when state === 'waiting'
  readonly parkedMentionsOnly?: boolean
  readonly killReason?: string
  readonly ts: number
}

/** 4. Durable message board entry (V2 multi-channel & structured control reserved). */
export interface BoardPostRecord {
  readonly v: 1
  readonly handoffId: string
  readonly seq: number                     // strictly monotonic 1, 2, 3... per handoffId
  readonly author: string                  // 'coordinator' | 'human' | 'watchdog' | worker name
  readonly authorRole: MemberRole | 'human' | 'system'
  readonly text: string
  readonly mentions: readonly string[]     // normalized targets without '@', e.g. ['verifier', 'all']
  readonly tag: BoardTag
  readonly screenshots: readonly string[]  // extracted verified Win/POSIX Screenshot: paths
  /** V2 Reserved (D4 Option A): defaults to 'main' in MVP. */
  readonly channel: string
  /** V2 Reserved (D4 Option A): optional structured control envelope (e.g., verify/verdict). */
  readonly control?: {
    readonly kind: string
    readonly payload: Record<string, unknown>
  }
  readonly ts: number
}

/** 5. Versioned execution plan & approval record. */
export interface PlanViewRecord {
  readonly v: 1
  readonly handoffId: string
  readonly revision: number                // monotonic 1, 2, ...
  readonly markdown: string
  readonly assumptions: readonly string[]
  readonly risks: readonly string[]
  readonly verificationPlan: string
  readonly approval: 'draft' | 'approved' | 'auto-approved' | 'rejected'
  readonly approvedBy?: 'human' | 'auto'
  readonly feedback?: string
  readonly ts: number
}

declare module '@deepseek-ai/dsh-session-store' {
  interface PluginRecordMap {
    'plugin:dsh-swarm/handoff-state': HandoffStateRecord
    'plugin:dsh-swarm/task-dag': TaskDagRecord
    'plugin:dsh-swarm/roster': RosterRecord
    'plugin:dsh-swarm/board-post': BoardPostRecord
    'plugin:dsh-swarm/plan-view': PlanViewRecord
  }
}
```

### 3.3 双 `SessionProjection` 架构（Zod Schema + 摘要排除）

已对照 `dsh-session-projection/src/index.ts:3,451` 与 `dsh-session-projection/src/types.ts:28-73` 验证：
- `ProjectionDefinition.stateSchema` 与 `wire.viewSchema` 必须是 **Zod**（`zod`）Schema。
- `apply(state, event)` 必须是**纯函数、同步、不抛异常**，且对无关事件必须返回**完全相同的 `state` 引用（`Object.is`）**，以便 `dsh-session-projection` 跳过冗余的检查点序列化与连线广播。
- 重型状态（完整消息板流、任务 DAG、计划 Markdown）必须通过 `wire: { summary: false }` 配合 `SessionProjectionMap` 中的 `SessionProjectionSummaryExcluded<T>` 从会话列表摘要中排除，且 **`| null` 必须严格放在包装类型外部**（`dsh-session-projection/src/types.ts:28-33`）。

为保持工作区会话列表轻量化，同时为已打开会话提供零轮询即时响应，`dsh-swarm` 注册了**两个**互补的 projection：

```ts
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'

/** Lightweight summary included in sessions.list & Activity Island (summary: true). */
export interface SwarmSummaryWireView {
  readonly handoffId: string
  readonly active: boolean
  readonly phase: HandoffPhase
  readonly mode: HandoffMode
  readonly title: string
  readonly workingCount: number
  readonly waitingCount: number
  readonly totalMembers: number
  readonly doneTasks: number
  readonly totalTasks: number
  readonly failedTasks: number
  readonly boardSeq: number
  readonly updatedAt: number
}

/** Full reactive state pushed only to opened/followed sessions (summary: false). */
export interface SwarmWireView {
  readonly handoffId: string
  readonly active: boolean
  readonly phase: HandoffPhase
  readonly pausedFromPhase: HandoffPhase | null
  readonly mode: HandoffMode
  readonly objective: string
  readonly title: string
  readonly grillDecisions: readonly { readonly question: string; readonly answer: string }[]
  readonly plan: {
    readonly revision: number
    readonly markdown: string
    readonly assumptions: readonly string[]
    readonly risks: readonly string[]
    readonly verificationPlan: string
    readonly approval: 'draft' | 'approved' | 'auto-approved' | 'rejected'
  } | null
  readonly tasks: readonly ProjectedTask[]
  readonly roster: readonly ProjectedMember[]
  readonly board: {
    readonly headSeq: number
    readonly truncatedBeforeSeq: number      // wire caps recent window (e.g. last 200 posts); full history via RPC
    readonly posts: readonly BoardPostRecord[]
  }
  readonly metrics: {
    readonly turnsUsed: number
    readonly maxSwarmTurns: number
    readonly estimatedCostUsd: number
    readonly maxEstimatedCostUsd: number
    readonly boostEscalations: number
    readonly failovers: number
  }
  readonly failureReason: string | null
  readonly updatedAt: number
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    dshSwarmSummary: SwarmSummaryWireView | null
    /** Note: `| null` strictly outside SessionProjectionSummaryExcluded per dsh-session-projection/src/types.ts:28-33 */
    dshSwarm: SessionProjectionSummaryExcluded<SwarmWireView> | null
  }
}
```

**宿主折叠状态 vs 传输视图：**
- `dshSwarm` 内部 `state` 保留完整的折叠任务表、花名册表、看板环形/归档元数据以及一个 `failure: string | null` 毒丸槽位（仿照 `dsh-goal/src/index.ts:86,143-156`），确保畸形记录绝不会使 projection 注册表崩溃。
- `wire.view(state)` 仅截取最近 200 条消息板帖子（`BOARD_WIRE_WINDOW = 200`），使 WebSocket projection 帧体积有界（<64 KiB），即便在跨夜长周期 `/handoff` 运行中也不膨胀；更早的帖子仍持久化在会话日志中，可通过 `read_board{since, limit}` 或 `dshSwarm/getBoardPage` RPC 查询。

### 3.4 进程重启与崩溃恢复

由于每次状态迁移、任务边、花名册指派与消息板帖子均已持久化追加到根会话日志：
1. 当 `dsh` 重启并恢复根会话（`agent/created` 且 `source === 'resume'`）时，`dsh-session-projection` 会在首个回合前同步重放或恢复已检查点化的 `dshSwarm` 状态。
2. `DshSwarmService` 检查 `dshSwarmProjection.stateOf(root.session)`。若 `active === true`：
   - 将协调者的作用域化工具、写范围规则（协调者除非另有配置否则无限制）、停止门控与动态系统提示词片段重新挂载到 `root.ctx`。
   - 协调重建 `roster` 中每个非 `killed` 成员：崩溃前处于 `working` 或 `waiting` 的成员在内存中统一恢复为 **`stopped`**（保留其 `workerSessionId` 与 `parkedSinceSeq`），并在下次被 `@mention` 或用户执行 `/handoff resume` 时通过 `ctx.agents.resume({ resumeSessionId, setup })` 懒唤醒。
   - 若进程死亡时 handoff 正处于执行中途，则持久化迁移至 `PAUSED`（仅在用户显式触发时才自动恢复），避免冷重启在未经用户同意的情况下意外消耗 API token。

---

## 4. 内核层 2 — `SwarmSessionManager` 与 `boost` 模型路由器

### 4.1 `SwarmSessionManager`（决策 1 方案 B — 基于 `ctx.agents` 的专用管理器）

`SwarmSessionManager` 直接基于 `ctx.agents`（`dsh-agent/src/index.ts:67-196`）管理 worker 会话，而非封装 `dsh-subagent`，从而彻底消除子 Agent 深度/嵌套限制、僵化的仅限父级分叉以及硬编码的 `subagent` 目录校验。

#### 4.1.1 经验证的 `origin: 'side'` 创建配方

每个 worker 会话按如下方式创建：

```ts
const workerSessionId = brandString<SessionId>(`swarm-${handoffShortId}-${name}-${randomUUID().slice(0, 8)}`)

const handle = await ctx.agents.create({
  sessionId: workerSessionId,
  meta: {
    origin: 'side',                  // Hidden from Workspace sidebar/search (dsh-api-session-controller/src/list.ts:181-183, dsh-client-ui-workspace/src/client/tree.ts:19,255)
                                     // Yet directly openable via ctx.uiWorkspace.openSession(id) without subagent/catalog-diagnostic error (dsh-api-session-controller/src/history.ts:72-98)
    parentSession: rootAgent.id,
    cwd: resolvedWorkspacePath,
    delegationDepth: (rootAgent.session.header.delegationDepth ?? 0) + 1,
  },
  agentOptions: {
    provider: initialModel.provider,
    model: initialModel.model,
    ...(initialModel.reasoningEffort ? { reasoningEffort: initialModel.reasoningEffort } : {}),
  },
  setup: async (agentCtx, workerAgent) => {
    // 1. Suppress title-LLM calls permanently (dsh-session-title/src/index.ts:565)
    workerAgent.session.append('session/title', {
      title: `@${name} · ${roleLabelZh(role)}`,
      messageSeqs: [],
      source: { kind: 'user' },
    })

    // 2. Install model-switch notice middleware (dsh-agent/src/model-selection.ts:160-180)
    installModelSelection(agentCtx)

    // 3. Install role-scoped tools (post_message, read_board, swarm_wait, optional swarm/handoff_task)
    registerWorkerTools(agentCtx, workerAgent, descriptor)

    // 4. Install Hard Write-Scope Guard + mandatory `origin: 'side'` competing/interactive tool deny-list.
    //    CRITICAL: Because workers use `origin: 'side'` (not `'subagent'`), `dsh-user-questions/src/index.ts:164`
    //    and `dsh-tool-goal/src/authority.ts:66` do NOT automatically block `ask_user_question` or goal tools,
    //    nor are `dsh-base`'s subagent/workflow/team tools hidden! `tools.restrict({ deny })` safely accepts
    //    any name even when absent in minimal profiles (`dsh-tools/src/index.ts:267`).
    installWriteScopeGuard(agentCtx, descriptor)
    agentCtx.tools.restrict({
      deny: [
        'ask_user_question',
        'create_goal',
        'update_goal',
        'subagent',
        'subagent_fork',
        'list_subagent_models',
        'send_message',
        'list_agents',
        'wait_agent',
        'interrupt_agent',
        'workflow',
        'team_task_create',
        'team_task_list',
        'team_task_get',
        'team_task_update',
        ...(role === 'verifier' ? ['write', 'edit', 'apply_patch'] : []),
      ],
    })

    // 5. Install scoped system prompt section + turn-stopping gate + 429 failover listener
    installSwarmPromptSection(agentCtx, rootAgent.id, descriptor)
    installWorkerStopGate(agentCtx, rootAgent.id, name)
    installFailoverListener(agentCtx, rootAgent.id, name)
  },
})
```

#### 4.1.2 标题 LLM 抑制与非 `'user'` 消息来源

根据 `dsh-session-title/src/index.ts:139,500,565`，只要会话已包含 `source.kind === 'user'` 的 `session/title`，或者收到的消息不具备 `source.kind === 'user'`，`dsh-session-title` 就会跳过标题生成。`dsh-swarm` 同时启用**双重防御**：
1. 在 `setup` 中预置 `session/title`（`source: { kind: 'user' }`），创建 worker 时实现零额外 LLM 调用。
2. 为所有协调者简报、看板唤醒与看门狗提醒声明自定义 `MessageSourceMap` 变体 `'dsh-swarm-dispatch'`：

```ts
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'dsh-swarm-dispatch': {
      kind: 'dsh-swarm-dispatch'
      handoffId: string
      reason: 'brief' | 'board-wake' | 'failover-continue' | 'watchdog-nudge' | 'stop-gate'
      fromSeq?: number
      toSeq?: number
    }
  }
}
```

#### 4.1.3 自动恢复陷阱预防（干净关闭结算协议）

**经源码验证的关键边界情况：** `dsh-session-auto-resume/src/index.ts:228` 仅跳过 `origin === 'subagent'` — 它**确实**会监听 `origin === 'side'` 会话！在第 `242` 行：
```ts
if (reason.kind !== 'aborted' || reason.reason.kind !== 'disposed') this.mark(session.id, false)
```
若在 side worker 仍在活跃运行时直接调用 `handle.dispose()`，`dsh-agent-loop` 会记录带有 `aborted/disposed` 的 `turn/end`，导致 `dsh-session-auto-resume` 将该已销毁的 worker 会话标记为需要自动恢复的被中断会话！

**强制 `SwarmSessionManager.settleAndDispose(entry)` 协议：**
```ts
async settleAndDispose(entry: LiveWorkerEntry): Promise<void> {
  // Step 1: If running or holding pending inbox work, cancel with cause { kind: 'parent' }
  //         so turn/end records aborted/parent -> auto-resume line 242 calls mark(id, false)!
  if (entry.handle.agent.status === 'running'
      || entry.handle.agent.inbox.nextTurn.length > 0
      || entry.handle.agent.inbox.nextStep.length > 0) {
    entry.handle.agent.cancel({ kind: 'parent' })
  }
  // Step 2: Await complete driver quiescence BEFORE disposal
  await entry.handle.agent.whenIdle()
  // Step 3: Safe to dispose handle; zero active turn exists so no aborted/disposed event is ever emitted
  await entry.handle.dispose()
}
```
该协议统一用于：worker `kill`、空闲回收、`/handoff cancel`、根会话 `agent/disposed` 以及插件卸载（`ctx.on('dispose')`）。

#### 4.1.4 任意兄弟与协调者 `fork`

与 `dsh-subagent`（仅支持分叉直属父级）不同，`SwarmSessionManager` 通过 `ctx.sessionQuery.observeSession()`（`dsh-session-query/src/observation.ts:17-52,110-172`）读取精确的不可变切面，从而支持 `fork: "<member>" | "coordinator"`：

```ts
async buildForkSeed(sourceSessionId: SessionId, signal?: AbortSignal): Promise<{
  seed: readonly SessionEvent[]
  inheritedEventCount: SessionLogOffset
  parentSource: { sessionId: SessionId; endSeq: SessionLogOffset }
}> {
  const query = this.ctx.get('sessionQuery')
  if (query === undefined) {
    throw new Error('dsh-swarm: fork requires ctx.sessionQuery; omit fork to spawn a fresh worker')
  }
  using obs = await query.observeSession(sourceSessionId, { projectionMode: 'none', signal })
  // Read full contiguous events uniformly from the exact cut (works for both live & prepared via ReadonlySessionData.readEvents, dsh-session-data/src/data.ts:177)
  const rawEvents = await obs.data.readEvents()
  // Strip any in-flight trailing open tool call / unpaired turn if source is currently mid-step:
  // cut cleanly at the last completed turn/end or assistant/message boundary.
  const cleanPrefix = trimToBalancedTurnBoundary(rawEvents, obs.persistedEventCount)
  const endSeq = SessionLogOffset(cleanPrefix.length)
  return {
    seed: cleanPrefix,
    inheritedEventCount: endSeq,
    parentSource: { sessionId: sourceSessionId, endSeq },
  }
}
```
将 `meta: { origin: 'side', parentSession: sourceSessionId, isSeeded: true, cwd }`、`inheritedEventCount`、`seed` 与 `parentSource` 传入 `ctx.agents.create()`（`dsh-agent/src/index.ts:81-108`），即可让分叉出来的 worker 零磁盘冗余地直接继承任意队友或协调者的热推理历史前缀！

#### 4.1.5 零成本 `waiting`、空闲回收、冷 `resume`、永久 `kill` 与并发队列

| Worker 状态 | 内存中驻留？ | Token 成本 | 状态转换规则 |
|---|---|---|---|
| **`working`** | 是（`AgentHandle`） | 活跃 LLM 步骤 | 占用有界并发信号量（`maxConcurrentWorkers`，默认 `4`）中的 1 个槽位。 |
| **`waiting`** | 是（空闲 `AgentHandle`） | **0 token** | 当 worker 调用 `swarm_wait`（`exec.concludeTurn()`）时进入。立即释放并发槽位。当有匹配的看板帖子落地时，在 <1ms 内通过 `agent.followup(deltaMsg)` 唤醒。 |
| **`stopped`** | 否（已回收或重启后） | **0 token, 0 RAM** | 在平静 `waiting` 持续 `idleEvictMs`（默认 `5 min`）后通过干净的 `settleAndDispose()` 进入，或在宿主进程重启后进入。当收到匹配的 `@mention` 或 `@all` 时通过 `ctx.agents.resume({ resumeSessionId, setup })` 自动复活，并接收自 `parkedSinceSeq` 以来的全部未读帖子。 |
| **`killed`** | 否（永久销毁） | **0 token, 0 RAM** | 在 `'plugin:dsh-swarm/roster'` 中写入终态墓碑。校验或合入改动后移除其专属 `share` worktree。任何唤醒、`@mention` 或重复 `add` 已杀死名称的尝试都会显式报错拒绝（`name "<x>" was permanently killed; choose a new name`）。 |

**有界并发队列（`WakeupScheduler`）：**
- 按宿主（或按 handoff）维持 `activeRunningCount <= config.maxConcurrentWorkers`。
- 槽位释放时的唤醒优先级顺序：
  1. `coordinator` 唤醒（绝不被 worker 饿死）
  2. `verifier` / `boost` 唤醒（最快解除完成阻塞）
  3. `worker` 唤醒（FIFO，将多条错过的看板帖子 `#a..#b` 合并为**一条**紧凑唤醒提示！）
- **合并（Coalescing）不变量：** 若某 worker 正在排队（或 `working`）期间有 3 条发给它的看板消息到达（`#12`、`#14`、`#15`），其在唤醒时只会收到**一份**合并后的增量（`#12..#15`），而不是触发 3 次独立 LLM 回合。

---

### 4.2 自适应 `boost` 模型路由器（决策 2 方案 A）

#### 4.2.1 角色档位解析与能力发现

`ModelRouter` 为五个语义档位解析具体的 `ModelSelection`（`{ provider, model, reasoningEffort? }`）：

| 档位 | 默认分配策略 | 用途 |
|---|---|---|
| **`coordinator`** | 继承根会话所选模型（或 `config.tiers.coordinator`） | 高层任务拆解、看板综合协调、用户沟通 |
| **`planner`** | 当前可用的最强推理模型（例如 `reasoningEffort: 'high'` 或来自 `ctx.llm.listModels()` 的强推理模型） | `GRILL` 关键决策、架构规划、DAG 归属划分 |
| **`worker`** | 快速、高性价比编码模型（继承根模型或使用标准推理强度的 `config.tiers.worker`） | 并行文件实现、单元测试编写、受限范围修改 |
| **`verifier`** | 独立高精度模型（`config.tiers.verifier` 或 `planner` 级推理强度） | 只读对抗性审计、测试执行、验收标准核查 |
| **`boost`** | 最高能力 / 最高推理档位（`config.tiers.boost`，或 `ctx.llm.resolveModelInfo()` 支持的最高推理强度） | 顽固切片失败（`attempts >= 2`）自动升级，或显式执行 `/handoff boost` |

**零配置开箱即用行为：**
- 若用户未配置任何显式 `config.tiers.*` 覆盖，则 `ModelRouter` 自动探测：
  1. 以 `rootAgent.model.current()` / `ctx.agentDefaultModel?.currentSelection()`（`dsh-agent-default-model/src/index.ts:68`）作为基线路由。
  2. 调用 `ctx.llm.resolveModelInfo(provider, model)`（`dsh-llm/src/index.ts:755-860`）检查支持的 `reasoning.efforts`！当当前 provider/model 支持多级 `reasoningEffort`（例如 `low`/`medium`/`high`，或在 `ctx.llm.listModels(provider)` 中同时提供 `deepseek-reasoner` 与 `deepseek-chat`，见 `dsh-llm/src/index.ts:700`）时，`ModelRouter` 无需任何用户配置即可自动区分 `worker`（标准/快速）与 `planner`/`verifier`/`boost`（最高推理）！
  3. 所有显式 `config.tiers.<role>` 覆盖项均通过 `ctx.llm.listProviders()`（`dsh-llm/src/index.ts:465`）校验；若配置的 provider 当前不可用，则发出警告并优雅回退至根会话模型。

#### 4.2.2 自动 `boost` 升级（质疑-验证循环）

当 `'plugin:dsh-swarm/task-dag'` 中的任务转为 `failed` 或被 `verifier` 退回时：
1. 持久化递增 `attempts`。
2. 当 `attempts >= config.autoBoostAfterFailures`（默认 `2`）时：
   - 在任务记录上标记 `escalatedToBoost: true`。
   - 升级当前负责 worker（通过 `agent.model.select(boostSelection)`）或建议/生成一名专用 `boost` 专家，注入对抗性根因提示词（*“Prior 2 attempts failed with `<evidence>`; assume the previous hypothesis is wrong, reproduce directly, isolate the exact root cause, and submit a minimal verified fix”*）。
   - 将升级后的修复与独立 `verifier` 轮次绑定，验证通过前任务无法进入 `done`。

#### 4.2.3 经源码验证的 429 / 配额故障转移机制

**已验证的关键 `dsh-agent-loop` 行为（`dsh-agent-loop/src/agent.ts:291,431-432,530-545`）：**
- `prepareStep()` 在第 `291` 行**仅捕获一次** `const selection = this.model.current()`。
- 在 `step()` 内部，`while (true)` 重试循环在第 `432` 行调用 `this.prepareRequest(turn, step, decision.selection, signal)` 时使用的是那份**已经固定不变的 `decision.selection`**。
- 此外，`'agent/request'` 已被标记为 `@deprecated` 且禁止修改 `provider`/`model`/`reasoningEffort`（`dsh-agent/src/runtime-types.ts:355-366`），而 `llm/stream` 的循环请求抵达时已处于**深冻结（deep-frozen）**状态（`dsh-llm/src/index.ts:70-74`）。

因此，在 `agent/request-error` 中调用 `agent.model.select(fallback)` 并返回 `{ kind: 'retry' }` **绝对无法切换模型** — 它只会无限重试那个已失败的旧模型！

**正确的日志纯净型故障转移协议：**
```ts
agentCtx.on('agent/request-error', async ({ agent, provider, failure }, next) => {
  const isQuotaOrRateLimit =
    failure.status === 429
    || failure.code === 'RATE_LIMIT'
    || failure.code === 'QUOTA_EXCEEDED'
    || failure.code === 'OVERLOADED'

  if (!isQuotaOrRateLimit) return next()

  // Let built-in transient backoff exhaust first unless it's a hard quota error;
  // once fallback is warranted:
  const current = agent.model.current()
  const fallback = router.selectFailover(role, current, failure.providerRetryAfterMs)
  if (fallback === undefined) return next()

  // 1. Mark failed route cooling down (honoring failure.providerRetryAfterMs or 60s default)
  router.markCoolingDown(provider, current?.model, failure.providerRetryAfterMs ?? 60_000)

  // 2. Durably record the new model selection for the NEXT step (dsh-agent/src/model-selection.ts:113)
  agent.model.select(fallback)
  await recordModelSwitchOnRoster(rootSession, memberName, fallback, `429/quota failover from ${provider}/${current?.model}`)

  // 3. Schedule ONE continuation wake AFTER this failed turn settles cleanly to idle.
  //    Do NOT return { kind: 'retry' } (which would reuse stale decision.selection at agent.ts:432)!
  schedulePostFailureContinuation(agent, {
    from: `${provider}/${current?.model}`,
    to: `${fallback.provider}/${fallback.model}`,
  })

  // Return undefined so the failed attempt closes cleanly, freeing prepareStep() on the next turn
  // to read agent.model.current() -> fallback (and installModelSelection injects the model-change notice).
  return undefined
})
```
每回合故障转移计数器上限（`maxFailoversPerTurn = 2`）可防止当所有配置路由均被限流时发生乒乓死循环；若全部耗尽，worker 会向 `@coordinator` 发布 `[blocked]` 并干净暂停。

#### 4.2.4 预算护栏

根会话以及每个受管 `origin: 'side'` worker 会话上每条携带 `usage` 的 `assistant/message`，都会更新内存中的费用累加器（由 `ctx.llm.resolveModelInfo()` / 内置定价表回退支持）并递增 `turnsUsed`：
- **80% 软告警：** 向消息板追加系统提醒（`[alert] 已使用 80% 轮次/预算，请收口剩余任务并进入验证阶段`）。
- **100% 硬护栏：** 自动将 handoff 迁移至 `PAUSED`（`reason: 'budget_limit_reached'`），干净结算所有活跃 worker，并向用户展示精确用量指标与一键 **“提高预算并继续”** / `/handoff resume --add-turns 40` 操作路径。

---

## 5. 内核层 3 — Handoff 协议、工具契约、写范围守卫、停止门控与看门狗

### 5.1 入口点、`/swarm` 别名、Headless CLI 与 `/goal` 共存

#### 5.1.1 斜杠命令（`/handoff` 与 `/swarm`）

通过 `ctx.commands.register()`（`dsh-commands/src/index.ts:61-78`）全局注册，附带简体中文描述与输入提示：

| 命令 | 语法 | 行为 |
|---|---|---|
| `/handoff <目标>` | 启动新的自主 handoff（模式 = `config.defaultMode`） | 初始化 `'plugin:dsh-swarm/handoff-state'`，挂载协调者作用域化工具与提示词，在 handoff 生命周期内对 `root.ctx` 禁用意图竞争的 `dsh-base` 子 Agent 工具，解除任何活跃 `/goal` 的自动续跑，推送 `dshSwarmSummary`/`dshSwarm` projection（浏览器客户端监听到后自动打开右侧栏标签页），并排队触发初始协调者回合（`GRILL` 或 `PLAN`/`EXECUTE` 快速路径）。 |
| `/handoff --fast <目标>` | 跳过 `GRILL`，直奔 `PLAN` -> `EXECUTE`（计划自动批准） | 适用于需求明确清晰的工程任务。 |
| `/handoff --strict <目标>` | 强制要求人工审批计划 + 强制独立 `verifier` 验证 | 适用于高可靠性生产变更。 |
| `/handoff status` | 打印紧凑中文状态表（阶段、任务、花名册、费用、最近 5 条消息板） | 零 LLM token；返回 `CommandResult { kind: 'success', text }`。 |
| `/handoff plan` | 展示最新计划修订版与验收标准 | 零 LLM token。 |
| `/handoff pause` | 迁移至 `PAUSED`，干净结算所有活跃 worker（`cancel({ kind: 'parent' })` + `whenIdle()`） | 安全即时刹车；完整保留状态与 worker 会话以供后续恢复。 |
| `/handoff resume [说明]` | 从 `PAUSED`（或崩溃恢复后状态）恢复，可选注入人工指导说明 | 重新武装停止门控与看门狗；携带错过的看板增量唤醒协调者。 |
| `/handoff boost [taskId]` | 手动将当前 handoff 或指定任务升级至 `boost` 档位 | 在下一轮将对应 worker/verifier 切换为 `boost` 模型。 |
| `/handoff cancel` | 永久终止当前 handoff，结算并销毁所有 worker，清理 worktree | 将 handoff 标记为 `FAILED`（`reason: 'user_cancelled'`）；释放协调者作用域化工具。 |
| `/swarm ...` | `/handoff ...` 的完全对等别名 | 为习惯 Antigravity `/swarm` 的用户保留肌肉记忆；不与内置 `/team` 冲突。 |

#### 5.1.2 Headless CLI 支持（`dsh headless "/handoff ..."` / 非交互执行）

在 headless 单次 CLI 运行中（`dsh headless "/handoff <目标>"` 或 `dsh --profile <headless-profile> "/handoff <目标>"` — 已对照 `dsh/src/args.ts:162-195` 与 `dsh-headless/src/startup.ts:53-65` 验证，`dsh` 接收位置参数 `[task...]` 且不存在 `-p` 标志）：
1. 轻量级全局 `agent/pre-step` 监听器检查首步传入的 `'user'` 文本；若以 `/handoff ` 或 `/swarm ` 开头且尚未被 `command/run` 处理，则拦截该输入，按与斜杠命令完全一致的流程引导启动 handoff 内核（包括在 handoff 完成/取消前对 `root.ctx` 禁用竞争的 `dsh-base` 子 Agent 工具），并将接纳的消息改写为结构化协调者启动提示词。
2. **非交互 `GRILL` 自动旁路：** 当 `ctx.get('userQuestions') === undefined` 或（在 Web 模式下）`ctx.get('typertGateway')?.hasLiveClient() === false` 且未挂载 TUI 交互回答器时，`handoff_plan` 与 `GRILL` 自动切换为 `auto` 模式：协调者将显式假设写入 `PlanViewRecord.assumptions`，自批准（`approval: 'auto-approved'`），并自主继续推进，绝不会因等待无法回答的提问而卡死！

#### 5.1.3 `/goal` 共存互锁（已验证陷阱修复）

**已验证的交互行为（`dsh-goal-round-driver/src/index.ts:177-180,274-301`）：**
`dsh-goal-round-driver` 并不使用 `agent/turn-stopping`。相反，它监听 `agent/status === 'idle'` 并检查 `await ctx.subagents.waitForTreeWork(agent)`。由于 `dsh-swarm` worker 是由 `SwarmSessionManager` 管理的 `origin: 'side'` 会话（而非 `ctx.subagents`），`waitForTreeWork(rootAgent)` 会返回 `false`！若用户在启动 `/handoff` 时同一会话上正挂载着处于 `armed` 状态的 `/goal`，那么每当协调者通过 `swarm_wait` 休眠时，`goal-round-driver` 都会误触发新一轮目标续跑！

**精确修复：** 在 `/handoff` 激活逻辑内部：
```ts
const goals = ctx.get('goals')
if (goals !== undefined) {
  const activeGoal = goals.get(rootAgent)
  if (activeGoal !== undefined && activeGoal.activation === 'armed') {
    goals.disarm(rootAgent) // dsh-goal/src/index.ts:292 — removes process-local continuation authority without deleting user's goal
    // Emit clear Chinese notice: "检测到当前会话已启用 /goal 自动续跑，已自动解除其自动续跑以免与 /handoff 冲突；完成后可使用 /goal resume 恢复。"
  }
}
```

---

### 5.2 完整 LLM 工具契约

所有 `dsh-swarm` 工具均遵守 `ToolDefinition`（`dsh-tools/src/contracts.ts:57-160`）：
- `host: 'independent'`（无论选择本地还是远端执行宿主，行为完全一致）。
- 严格无损 JSON `output.schema` + 纯函数 `output.render(args, value)` 返回简洁的面向模型文本块。
- 通过 `agent.ctx.tools.register(...)` 进行作用域化注册 — **零全局注册**。

#### 角色工具可见性矩阵

| 工具名 | `coordinator` | `planner` | `worker` | `verifier` | `boost` | `isConcurrencySafe` |
|---|---|---|---|---|---|---|
| `swarm` | 完整（`status`/`models`/`add`/`model`/`kill`/`title`） | `status`/`models` | `status`/`models`/`add`（helper），`model`/`kill`（仅限自己生成的 helper） | `status`/`models` | 与所分配角色相同 | `args.action === 'status' \|\| args.action === 'models'` |
| `post_message` | 是 | 是 | 是 | 是 | 是 | **`false`（关键！）** |
| `read_board` | 是 | 是 | 是 | 是 | 是 | `true` |
| `swarm_wait` | 是 | 是 | 是 | 是 | 是 | **`false`（关键！）** |
| `handoff_plan` | 完整（`propose`/`update`/`approve`/`get`） | `propose`/`update`/`get` | `get` | `get` | `get` | `args.action === 'get'` |
| `handoff_task` | 完整（`create`/`assign`/`update`/`complete`/`fail`/`list`） | `create`/`list` | `claim`/`update`/`complete`/`fail`/`list` | `update`/`complete`/`fail`/`list` | 对所分配任务拥有完整权限 | `args.action === 'list'` |
| `handoff_phase` | 完整（`transition`/`status`） | `status` | `status` | `status` | `status` | `args.action === 'status'` |

#### 详细工具规范

1. **`swarm`** — 管理 Swarm 花名册与 worker 生命周期。
   - **参数：**
     - `action`：`'status' | 'models' | 'add' | 'model' | 'kill' | 'title'`（必填）
     - `name?`：字符串（`/^[a-z0-9][a-z0-9_-]{0,23}$/`，禁用：`all`、`coordinator`、`coordinator-*`、`human`、`watchdog`）
     - `role?`：`'worker' | 'verifier' | 'planner' | 'boost'`（默认 `'worker'`，用于 `add`）
     - `brief?`：字符串（`add` 时必填；以 `@<name> <brief>` 公开推送到消息板）
     - `ownedPaths?`：`string[]`（当 `workspace: 'inherit'` 且 `role: 'worker'` 执行 `add` 时必填；校验不得与活跃 worker 重叠！）
     - `taskId?`：字符串（可选 DAG 任务绑定）
     - `tasks?`：`string[]`（分片扇出 `<name>-1..k`，每片搭配 `brief` 与可选的分片 `ownedPaths`）
     - `n?`：整数 `1..8`（同构副本 `<name>-1..n`）
     - `fork?`：字符串（`'coordinator'` 或已存在成员名）
     - `workspace?`：`'inherit' | 'share'`（默认取配置 `'inherit'`）
     - `tier?`：`'planner' | 'worker' | 'verifier' | 'boost'`（语义档位覆盖）
     - `model?`：字符串（来自 `action: 'models'` 的 `"<provider>/<model>"` 或模型 ID，用于 `add`/`model`）
     - `title?`：字符串（用于 `action: 'title'`，仅限协调者）
     - `all?`：布尔值（用于 `action: 'models'`）
   - **所有权强制：** 若 worker 对非自己生成的成员（`member.spawnedBy !== callerName`）调用 `kill` 或 `model`，将返回明确错误并拒绝。`title` 仅限协调者。
   - **互斥归属校验：** 在 `workspace: 'inherit'` 下执行 `add` 时，若两个活跃（`working`/`waiting`/`stopped`）worker 声明了重叠的 `ownedPaths`（例如 `src/server/` 与 `src/server/router.ts`），`swarm.add` 会在生成前直接显式拒绝，除非改选 `workspace: 'share'` 或先终止/重划先前的 worker。

2. **`post_message`** — 向持久化共享消息板追加消息并唤醒被 `@mention` 的同伴。
   - **参数：** `text: string`（必填，最大 16 KiB）、`tag?: BoardTag`（若省略则根据开头的 `[done]` / `[checkpoint]` / `[blocked]` / `[claim]` 自动推断）、`channel?: string`（默认 `'main'`）。
   - **语义：** `isConcurrencySafe: () => false`（保证与 `swarm_wait` 在同一步骤成对调用时严格按顺序执行！）。原子分配 `nextSeq = headSeq + 1`，解析 `@mentions` 与 `Screenshot: <path>` 引用，追加 `'plugin:dsh-swarm/board-post'`，更新 waiter 表，并向匹配的休眠/停驻同伴派发唤醒。返回 `{ seq, deliveredTo, wakeQueued }`。

3. **`read_board`** — 读取消息板消息流或紧凑花名册快照。
   - **参数：** `since?: number`（返回 `seq > since` 的最旧帖子）、`limit?: number`（默认 `20`，上限 `100`）、`seqs?: number[]`（忽略 `since`/`limit` 精确拉取指定序号）、`channel?: string`（默认 `'main'`）、`status?: boolean`（返回花名册快照而非消息）。
   - **语义：** `isConcurrencySafe: () => true`。直接从 `dshSwarm` projection 进行 O(1) 纯读取（仅当请求的 `since`/`seqs` 早于 projection 的 200 条传输窗口时，才回退到 `await rootSession.readEvents()`）。

4. **`swarm_wait`** — 以零 token 成本挂起等待，直到相关消息板帖子到达。
   - **参数：** `since: number`（必填 — 调用者已读到的最大 `seq`）、`mentions_only?: boolean`（默认 `true`；仅在收到 `@<self>`、`@<group-prefix>` 或 `@all` 时唤醒；`false` 则任何帖子都会唤醒）。
   - **原子无竞态协议（`isConcurrencySafe: () => false`）：**
     1. 同步检查是否存在匹配 `(self, mentions_only)` 且 `seq > since` 的帖子（排除调用者自己发的帖子）。
     2. **立即唤醒分支（防错过唤醒）：** 若调用者工作期间已有 `>= 1` 条匹配帖子落地，则立即返回 `{ wokeImmediately: true, headSeq, posts }`，且**绝不**调用 `exec.concludeTurn()`！
     3. **休眠分支：** 否则记录 `waiters.park(memberName, { since, mentionsOnly })`，追加 `'plugin:dsh-swarm/roster'`（`op: 'state', state: 'waiting', parkedSinceSeq: since, parkedMentionsOnly: mentionsOnly`），释放该 worker 的并发槽位，并调用 **`exec.concludeTurn()`**（`dsh-tools/src/contracts.ts:366`）！当前回合干净结束，零额外 LLM 调用。

5. **`handoff_plan`** — 提交、更新、查看执行计划或发起审批。
   - **参数：** `action: 'propose' | 'update' | 'approve' | 'get'`、`markdown?`、`assumptions?`、`risks?`、`verificationPlan?`。
   - **交互式计划审批集成：** 当处于交互式 `strict` 或 `auto`（非 fast）模式且 `action === 'propose'`，同时 `ctx.userQuestions` 可用且存在活跃客户端时，使用原生 `intent: { kind: 'plan-review', approve: '批准并开始执行', callId: exec.callId }`（`dsh-user-questions/src/types.ts:25-36`）调用 `ctx.userQuestions.ask()`，提供选项 `['批准并开始执行', '需要修改方案']`。在 headless 或 `--fast` 模式下，立即提交 `approval: 'auto-approved'` 并返回 `{ approved: true, mode: 'auto' }`。

6. **`handoff_task`** — 管理结构化任务 DAG。
   - **参数：** `action: 'create' | 'assign' | 'claim' | 'update' | 'complete' | 'fail' | 'list'`、`taskId?`、`title?`、`description?`、`dependsOn?: string[]`、`ownedPaths?: string[]`、`acceptanceCriteria?: string[]`、`assignee?`、`status?`、`evidence?`、`reason?`。
   - **不变量：**
     - `create` 运行 Kahn 拓扑排序（`src/shared/dag.ts`）；同步拒绝环依赖或未知 `dependsOn` ID。
     - 当所有 `dependsOn` 任务均达到 `done` 时，自动将 `pending` 晋升为 `ready`。
     - 来自 `worker` 的 `complete` 会流转为 `verifying`（当验证策略要求独立签收时）或 `done`（极简/fast 模式）；在 `strict`/`auto` 模式下，只有 `verifier` 或 `coordinator`（在核验后）才可将已验证切片标记为 `done`。
     - `fail` 递增 `attempts`；当 `attempts >= config.autoBoostAfterFailures` 时，设置 `escalatedToBoost: true` 并返回 `{ escalateRecommended: true, boostTier }`。

7. **`handoff_phase`** — 受控的阶段状态机迁移。
   - **参数：** `action: 'transition' | 'status'`、`to?: HandoffPhase`、`reason?: string`。
   - **前置条件：**
     - `PLAN -> EXECUTE`：要求计划已获批（`approval === 'approved' | 'auto-approved'`）且存在 `>= 1` 个任务（或显式快速路径标记）。
     - `EXECUTE -> VERIFY`：要求不存在处于 `pending | ready | in_progress` 状态的任务。
     - `VERIFY -> SYNTHESIZE`：要求不存在处于 `verifying | failed | blocked` 状态的任务（或消息板上已记录人类显式豁免）。
     - `SYNTHESIZE -> DONE`：自动干净结算并销毁所有剩余存活的非 killed worker（通过 `settleAndDispose`），并写入最终 handoff 完成记录。

---

### 5.3 硬性写范围守卫与可选 `SwarmWorkspaceManager`（决策 3 方案 A）

#### 5.3.1 单调 `agent.ctx.tools.guard()` 强制执行

通过 `agentCtx.tools.guard(exec => ...)`（`dsh-tools/src/index.ts:583-600`）安装在每个 worker 的 `agent.ctx` 上。由于 Cordis 工具守卫在 `tools/pre-execute` 与审批预设**之后**求值，即便用户启用了 `yolo`/宽松审批预设，也**无法**绕过 `dsh-swarm` 的写范围隔离！

**已覆盖的 `dsh-base` 工具面（源码已验证）：**

| 工具名 | 已验证源码 | 路径提取与守卫逻辑 |
|---|---|---|
| `write` | `dsh-tool-fs/src/write.ts:21,66` | 提取 `args.file_path`；相对于 `workerCwd` 解析；断言规范路径同时位于工作区根目录内且位于 `worker.ownedPaths` 内。 |
| `edit` | `dsh-tool-fs/src/edit.ts:32,79` | 提取 `args.file_path`；执行相同的规范包含检查。 |
| `apply_patch` | `dsh-tool-fs/src/apply-patch.ts:21,34` | 解析 `args.input` 中的每一条 `*** Add File: <p>`、`*** Update File: <p>`、`*** Move to: <p>`、`*** Delete File: <p>` 头部；**全部**目标均须满足规范包含检查。 |
| `bash` | `dsh-tool-bash/src/index.ts:5,320` | 确定性写命令与重定向守卫（见下文）。 |
| `pwsh` | `dsh-tool-pwsh/src/index.ts:64,304` | 确定性 PowerShell 写 cmdlet、重定向与 Git 变更守卫（见下文）。 |
| `read`, `read_image`, `glob`, `grep` | `dsh-tool-fs`, `dsh-tool-fs-search` | 始终放行（跨工作区只读，方便 worker 查看写范围之外的接口与类型定义）。 |

**跨平台规范路径包含算法（`src/server/write-scope-guard.ts`）：**
1. 剥离 Windows 长路径前缀（`\\?\`）并将分隔符统一规范化为 POSIX `/`。
2. 相对于 `workerCwd` 解析相对路径（`path.resolve(workerCwd, rawPath)`）。
3. 向上回溯至最深的已存在祖先目录并调用 `fs.realpathSync.native()`，以彻底封堵符号链接/目录联接逃逸（涵盖 POSIX symlink 与 Windows NTFS junction），再拼回不存在的尾部路径段。
4. 在 `process.platform === 'win32'` 上，盘符与路径前缀按**不区分大小写**比较（`F:/Code/...` === `f:/code/...`）。
5. 要求 `canonicalPath` 位于 `canonicalWorkspaceRoot` 内，且至少匹配一条 `ownedPath`（精确文件匹配、目录前缀 + `/` 或编译后的 glob 匹配器）。

**确定性 `bash` 与 `pwsh` 变更守卫：**
- **对 `inherit` 模式 worker 始终拒绝**（除非命令仅作用于已验证位于 `ownedPaths` 内的路径，或明确允许的临时/构建目录如 `dist/`、`.cache/`）：
  - 破坏性 Git 变更：`git checkout`、`git reset`、`git clean`、`git stash`、`git rebase`、`git merge`、`git commit`、`git push`、`git apply`（仅协调者或 workspace-manager 可执行 git 提交或分支合并！）。
  - 未受限 Shell 文件写入：重定向（`>`、`>>`、`1>`、`2>`、`*>`）、`tee`、`sed -i`、`perl -i`、`python -c ... open(..., 'w')`、`node -e ... writeFile`、`mv`、`cp`、`rm`、`del`、`Remove-Item`、`Set-Content`、`Add-Content`、`Out-File`、`Move-Item`、`Copy-Item`、`New-Item`、`[IO.File]::Write*`。
- **安全放行的 Shell 命令：** 构建/测试/类型检查/静态检查运行器（`npm test`、`pnpm test`、`vitest`、`tsc --noEmit`、`eslint`、`cargo test`、`pytest`、`git status`、`git diff`、`git log`）。
- **可操作的拒绝信息：** 返回 `{ code: 'DSH_SWARM_WRITE_SCOPE_DENIED', reason: '写入路径 "<path>" 超出你的 ownedPaths ([...])。请改用 write/edit/apply_patch 修改你负责的文件，或在消息板 @coordinator 申请扩大写入范围。' }`。

**强制 `origin: 'side'` Worker 与活跃协调者工具限制（`dsh-tools/src/index.ts:267,273-296`）：**
- **所有 `origin: 'side'` Worker：** 由于 `dsh-user-questions/src/index.ts:164` 与 `dsh-tool-goal/src/authority.ts:66` 仅拦截 `origin === 'subagent'`，因此每个 worker 的 `setup()` 必须调用 `agentCtx.tools.restrict({ deny: ['ask_user_question', 'create_goal', 'update_goal', 'subagent', 'subagent_fork', 'list_subagent_models', 'send_message', 'list_agents', 'wait_agent', 'interrupt_agent', 'workflow', 'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update'] })`，防止 worker 意外弹出交互式提问、篡改目标，或通过 `dsh-base` 竞争的 subagent/team 工具绕过 `SwarmSessionManager`。
- **硬只读 Verifier 强制约束：** 每个 `role: 'verifier'` Agent 在该禁用列表上额外追加 `['write', 'edit', 'apply_patch']`（`dsh-tools/src/index.ts:273-296`），直接从 verifier 的 LLM 工具列表中移除所有文件修改工具 Schema，从物理层面杜绝其“顺手修掉 Bug 而不汇报”！
- **活跃协调者（`root.ctx`）作用域守卫：** 当根会话上有活跃 `/handoff` 时，`DshSwarmService` 持有一个可销毁的 `root.ctx.tools.restrict({ deny: ['subagent', 'subagent_fork', 'list_subagent_models', 'send_message', 'list_agents', 'wait_agent', 'interrupt_agent'] })` effect（在 `/handoff` 到达 `DONE`/`FAILED` 或取消时自动销毁），确保协调者始终通过 `dsh-swarm` 的 `swarm` 工具委派任务，不会误生成不受管控的 `dsh-subagent` 子树。

#### 5.3.2 可选无副作用 `SwarmWorkspaceManager`（`workspace: 'share'`）

当任务明确需要隔离的并发构建或重叠文件修改（`swarm{action:'add', workspace:'share'}`）时：
1. **预检：** 确认 `git --version` 成功、`git rev-parse --is-inside-work-tree` 为 `true` 且 `rootCwd` 存在有效 `HEAD`。若任一检查失败（非 git 目录、零提交空仓库或 worktree 创建出错），**立即透明回退至 `workspace: 'inherit'` + 写范围守卫**，并在消息板发布一条解释回退原因的 `[note]`。
2. **无副作用创建：** 执行 `git worktree add --detach "<rootCwd>/.dsh-swarm/worktrees/<name>-<shortId>" HEAD`（同时将 `.dsh-swarm/` 写入 `.git/info/exclude` — 绝不污染 `.gitignore` 或用户的受跟踪工作树！）。与 `dsh-experimental-worktree` 不同，它**绝不**修改用户当前分支或暂存区。
3. **落盘与清理：** 在 `kill` 前，`SwarmWorkspaceManager.exportPatch(worktreePath)` 捕获 `git diff HEAD`（及未跟踪文件），供协调者确定性地审阅/应用改动；在 `kill` 时执行 `git worktree remove --force <worktreePath>` 与 `git worktree prune`。

---

### 5.4 `agent/turn-stopping` 验证停止门控与 `swarm_wait` 互锁

已对照 `dsh-agent/src/runtime-types.ts:402-418` 与 `dsh-agent-loop/src/agent.ts:378-383,579` 验证：
当 `inbox.nextStep.length === 0` 时，`exec.concludeTurn()` 仍会触发 `agent/turn-stopping`。因此，我们的停止门控执行严格的三层短路保护：

```ts
agentCtx.on('agent/turn-stopping', async ({ agent, signal }) => {
  if (signal.aborted) return

  // INTERLOCK #1 (CRITICAL): Never block an agent cleanly parked on swarm_wait!
  if (boardRuntime.isParkedOnSwarmWait(agent.id)) return

  const state = getSwarmState(rootSession)
  if (state === null || !state.active) return
  if (state.phase === 'PAUSED' || state.phase === 'DONE' || state.phase === 'FAILED') return

  if (agent.id === rootSession.id) {
    // Coordinator stop-gate: do not drop out to user mid-execution/verify with unfinished work
    if (state.phase === 'GRILL' || state.phase === 'PLAN') return // waiting on human answer/approval is legal
    const hasOpenWork =
      state.roster.some(m => m.state === 'working')
      || state.tasks.some(t => t.status !== 'done')
    if (!hasOpenWork) return

    // Bounded nudge counter prevents infinite steering loops (max 3 consecutive nudges)
    if (stopGateNudges.increment(agent.id) > 3) return

    agent.steer(createSwarmDispatchMessage({
      reason: 'stop-gate',
      text: buildCoordinatorStopGateNudge(state),
      // e.g.: "当前仍有未完成任务或工作中的成员。若正在等待成员回报，请调用 swarm_wait；若所有任务均已验证通过，请调用 handoff_phase 推进至 SYNTHESIZE/DONE。"
    }))
    return
  }

  // Worker stop-gate: ensure worker posted result & called swarm_wait before going silent
  const member = state.roster.find(m => m.workerSessionId === agent.id)
  if (member === undefined || member.state === 'killed') return
  if (boardRuntime.hasPostedSinceLastWake(agent.id)) return // already posted; allow idle
  if (stopGateNudges.increment(agent.id) > 1) return

  agent.steer(createSwarmDispatchMessage({
    reason: 'stop-gate',
    text: '你尚未在消息板汇报结果。请在同一轮内调用 post_message（以 [done] 或 [blocked] 开头并 @coordinator）并调用 swarm_wait 进入零成本等待。',
  }))
})
```
每当发生合法工具调用（`post_message`、`swarm_wait`、`handoff_phase`）或人类用户输入回合时，单 Agent 的 `stopGateNudges` 计数器即重置为 `0`。

---

### 5.5 零 Token 宿主侧 Cordis 停滞看门狗

用绑定在 Cordis effect 生命周期销毁上的确定性 **0-token** TypeScript 监督器（`ctx.setInterval(tick, config.stallCheckIntervalMs)`）取代 Antigravity 基于 LLM 的 `swarm_monitor` Agent：

| 停滞条件 | 检测谓词 | 确定性宿主动作 |
|---|---|---|
| **1. 全员休眠死锁** | `phase ∈ {EXECUTE, VERIFY}`，`>= 1` 个任务未 `done`，**0** 个成员处于 `working`，**0** 个排队唤醒，静默超过 `stallCheckIntervalMs` | 由 `watchdog` 向 `@coordinator` 发布 `[alert]` 列出卡住的 `ready`/`in_progress` 任务，并立即唤醒协调者。 |
| **2. 孤儿任务** | 任务处于 `in_progress`/`verifying`，但其 `assignee` 已 `killed` 或 `stopped` 超过 `stallTimeoutMs` 且消息板无活动 | 若 `assignee` 已 killed 则将任务重标为 `ready`，或唤醒 `@coordinator` 并附上精确孤儿任务 ID 与最后看板 `#seq`。 |
| **3. 静默卡死 Worker** | 成员 `state === 'working'`，但超过 `workerSilenceTimeoutMs` 期间 **0** 个 `agent/assistant-stream` 分片且 **0** 次工具完成 | 向 `@coordinator` 发布 `[alert]` 点名静默卡死的 worker（绝不未经告警盲目杀死长耗时测试进程；由协调者决定检查、取消或替换）。 |
| **4. 乒乓循环** | 连续 `>= 12` 条消息板帖子未伴随任何 `handoff_task` 或 `handoff_phase` 状态推进 | 向 `@coordinator` 发布 `[alert]` 建议给出明确裁决或触发 `boost` 升级。 |

所有看门狗告警均带有分条件指数退避冷却（`1x -> 2x -> 4x`），确保看门狗绝不会刷屏消息板。

---

## 6. 内核层 4 — 动态提示词与成本效率引擎

### 6.1 对提示词缓存友好的双段式 Section 架构

`ctx.systemPrompt.section()`（`dsh-system-prompt/src/index.ts:66-101,190-196`）在每个参与 handoff 的 Agent 的 `agent.ctx` 上以 `interpolate: false` 作用域化注册，并清晰拆分为两段以最大化 LLM KV-cache 命中率：

1. **静态协议段（`name: 'dsh-swarm:protocol'`，按角色固定）：** 在 Agent 进入 handoff 时一次性注册，跨回合永不变化，保持 100% 提示词前缀缓存稳定！
2. **紧凑动态上下文（`ctx.systemPrompt.context({ name: 'dsh-swarm:state', order: 90, text: ... })`，`dsh-system-prompt/src/index.ts:114-125`）：** 仅当阶段、花名册或任务摘要发生变化时物化为紧凑运行时上下文快照（<250 tokens） — 保持系统提示词前缀纹丝不动！

### 6.2 内化的 Antigravity 协调法则（`native_swarm_coordination`）

精炼编码进 `dsh-swarm:protocol`（严格预算：协调者 `<= 650 tokens`，worker `<= 400 tokens`，verifier `<= 350 tokens`）：

| 法则 | 强制规则 | Token / 质量收益 |
|---|---|---|
| **1 / 2 / 3+ 规模法则** | **单任务 / 单文件：** 不要生成 worker；协调者直接执行并自验证（快速路径）。**2 个独立切片：** 生成 1–2 个 worker（或协调者承担 1 个 + 1 个 worker）。**3+ 切片 / 多模块：** 协调者分派互斥并行 worker + 专用只读 `verifier`。 | 在简单任务上消除 100% 蜂群协调开销。 |
| **零第一阶段侦察兵** | 绝不要仅为了在规划前读文件而生成只读“explorer/scout”worker。协调者直接使用 `glob`/`grep`/`read` 探查仓库，仅针对具体实现或验证切片生成 worker。 | 每次运行节省 1–3 个无效 worker 会话（约 30k–80k tokens）。 |
| **互不重叠归属** | 每次生成 `worker` 均声明显式互斥的 `ownedPaths`，由宿主写范围守卫强制执行。 | 零合并冲突，零静默覆盖。 |
| **`#seq` 指针，零复述粘贴** | 引用先前帖子一律写 `#4` 而非粘贴原文。禁止寒暄、禁止“收到”类空话、禁止空洞的“done” — 每条帖子必须附带具体文件路径、执行命令与结果。 | 消息板上下文增长削减约 60%。 |
| **`@name` 门铃（绝不做 CC）** | **只** `@mention` 下一步必须行动的精确同伴。worker->verifier 点对点交接时绝不标记 `@coordinator`；仅在最终 `[done]` 交付、遇阻或无下一同伴时才标记 `@coordinator`。 | 防止级联无效唤醒与回合浪费。 |
| **同回合 `[done]` + `swarm_wait`** | Worker 必须在**同一个助手步骤**中同时发出 `post_message("@<next> [done] ...")` 与 `swarm_wait(since: <last_read_seq>)`（`isConcurrencySafe: false` 保证严格先后顺序）。 | 每次 worker 完成节省 1 整轮 LLM 往返。 |
| **`[checkpoint]` 与 `Screenshot:` 证据** | 长周期或 UI/服务端切片一旦形成可运行入口即发送 `[checkpoint]`，让 `verifier` 提前介入。视觉检查需附带 `Screenshot: <abs-or-workspace-path>`（同时支持 Windows `f:\...` 与 POSIX `/...` 路径）以填充 Web UI 截图卷轴。 | 实现执行与验证流水线重叠及可视化 QA。 |
| **提示词有界 `read_board`** | 默认 `read_board` 最多返回 20 条帖子；定点读取使用 `seqs: [12, 15]`。 | 防止长周期运行中的 O(N²) 上下文膨胀。 |

### 6.3 分阶段提示词引导矩阵

| 阶段 | 协调者当前焦点 |
|---|---|
| **`GRILL`** | 通过 `ask_user_question` 提出最多 3–5 个高杠杆澄清问题（推荐选项置顶并加 `(推荐)` 前缀）；锁定范围、约束与验收标准；迁移至 `PLAN`。 |
| **`PLAN`** | 直接检查代码库（零侦察兵 worker）；拆解为互斥 DAG 任务（`handoff_task{action:'create'}`）；调用 `handoff_plan{action:'propose'}` 提交审批；迁移至 `EXECUTE`。 |
| **`EXECUTE`** | 应用 `1 / 2 / 3+` 规模法则；下发带明确 `ownedPaths` 与“完成定义”的 worker；worker 运行期间调用 `swarm_wait` 挂起；疏通 `[blocked]` 报告；对顽固失败触发升级（`boost`）。 |
| **`VERIFY`** | 生成或唤醒只读 `verifier`（非琐碎改动绝不自验）；验证构建、测试、契约与边界条件；失败直接退回对应作者 worker；全部通过后迁移至 `SYNTHESIZE`。 |
| **`SYNTHESIZE`** | 干净结算并终止所有临时 worker；交付简洁中文总结，列明改动文件、验证命令与结果以及残留风险；迁移至 `DONE`。 |

### 6.4 定量 Token 与成本效率模型

| 任务画像 | 朴素 Subagent 循环（无界轮询 + 统一前沿模型 + 侦察阶段） | `dsh-swarm` Handoff 内核（`1/2/3+` 规模 + 零成本 `swarm_wait` + 分层路由 + 零 token 看门狗） | 预期节省 |
|---|---|---|---|
| **小型（1–2 文件，明确 Bug 修复）** | 1 侦察兵 + 1 worker + 1 监控 + 轮询（约 120k 输入 / 12k 输出 token） | 快速路径单兵直达（0 worker 生成、0 swarm 工具开销，约 28k 输入 / 4k 输出 token） | **约 75% token / 约 80% 费用** |
| **中型（3–6 文件，功能 + 测试）** | 3 个 worker 全用昂贵前沿模型 + LLM 监控 + 重复引用消息板（约 480k 输入 / 45k 输出） | 分层 `worker`（快速）+ `verifier`（高推理）+ `#seq` 指针 + 同回合 `[done]` + `swarm_wait` + 0-token 看门狗（约 210k 输入 / 24k 输出） | **约 55% token / 约 65% 费用** |
| **大型（8+ 文件，全栈 + 视觉 QA）** | 反复覆盖冲突、无效重试、崩溃丢状态（约 1.4M 输入 / 110k 输出） | 互斥 `ownedPaths` 守卫（0 覆盖）、仅在 `attempts>=2` 触发 `boost` 自动升级、可崩溃恢复的 `PluginRecordMap`（约 650k 输入 / 62k 输出） | **约 50% token / 约 60% 费用 + 更高 pass@1** |

---

## 7. 内核层 5 — 原生 `dsh.client` Web UI（中文优先）与 Headless/CLI 体验

### 7.1 零轮询响应式数据面与控制 RPC

1. **宿主 -> 浏览器推送（零轮询）：**
   - 已打开会话的组件读取 `useProjection('dshSwarm')`（`dsh-api-session-controller/src/client/sessions/projection-store.ts:38-45`，通过 `dsh-client-ui-session/src/client/index.ts:154` 的 `SessionStandardProps` 提供）。
   - 会话列表徽标与活动面板读取 `scope.sessions.list.getSnapshot().projectionsBySession[sessionId]?.values.dshSwarmSummary`（已在 `dsh-client-ui-agent-team/src/client/mount.ts:85` 验证的完全一致模式）。
   - 两者均通过现有 Session Controller 控制流接收实时推送帧 — **浏览器端零 `setInterval` 轮询**。

2. **浏览器 -> 宿主变更操作：基于 SRC `@Remote()` RPC（零私有代码生成）：**
   - `DshSwarmService` 继承 `TypertRemoteService`（`super(ctx, 'dshSwarm')`）。
   - `TypertGatewayService.resolveSrcDescriptor()`（`dsh-api-gateway/src/index.ts:868-989`）会自动发现活跃 `TypertRemoteService` 实例上的 `@Remote('<method>')` 方法，无需依赖 `@deepseek-ai/dsh-typert-generator`！
   - **严格的 SRC 方法签名规则（`dsh-api-gateway/src/index.ts:902-915,1563-1605`）：** 每个 `@Remote()` 方法必须使用普通唯一标识符参数（禁止解构、禁止默认值、禁止剩余参数），末尾可带可选 `signal: AbortSignal`。为避免查询提供者歧义，所有方法均接收普通 JSON 字符串 `sessionId: SessionId`，并在内部解析 `this.ctx.agents.get(sessionId)`。
   - **精确浏览器调用方式（`dsh-api-gateway/src/index.ts:1238-1260`, `dsh-client-connection/src/client/index.ts:164`）：**
     ```ts
     export async function callSwarmRpc<T>(
       ctx: ClientContext,
       method: SwarmRpcMethod,
       args: Record<string, unknown>,
       signal?: AbortSignal,
     ): Promise<ConnectionRpcResult<T>> {
       return ctx.connection.rpc.call('/api', `dshSwarm/${method}`, { args }, signal) as Promise<ConnectionRpcResult<T>>
     }
     ```
   - **`DshSwarmService` 导出的 `@Remote()` 端点：**
     - `dshSwarm/pause(sessionId)`
     - `dshSwarm/resume(sessionId, note)`
     - `dshSwarm/cancel(sessionId)`
     - `dshSwarm/postHumanMessage(sessionId, text, channel)`
     - `dshSwarm/killWorker(sessionId, workerName)`
     - `dshSwarm/switchWorkerModel(sessionId, workerName, provider, model, reasoningEffort)`
     - `dshSwarm/boostTask(sessionId, taskId)`
     - `dshSwarm/extendBudget(sessionId, addTurns, addCostUsd)`
     - `dshSwarm/getBoardPage(sessionId, beforeSeq, limit)`（超出 200 条传输窗口的懒加载历史分页）

3. **带鉴权且锁定工作区的截图端点（可选 `ctx.webServer`）：**
   - 通过 `ctx.webServer.register({ kind: 'exact', path: '/api/dsh-swarm/artifact', auth: 'required', handler })` 注册（`dsh-host-webserver/src/index.ts:117-125,520-527`）。
   - 查询参数：`?sessionId=<id>&path=<encodedPath>`。
   - 安全校验：确认 `sessionId` 存在，使用 `realpathSync` 规范化 `path`，强制校验位于该会话 `cwd` 之内（且扩展名白名单为 `.png | .jpg | .jpeg | .webp | .svg`），响应头附带 `X-Content-Type-Options: nosniff`，对 SVG 额外附加 `Content-Security-Policy: script-src 'none'`。绝不提供会话工作区之外的任何文件。

### 7.2 五个原生 Web UI 集成界面（中文优先）

所有文案均从 `locale/zh.json`（简体中文主语言）与 `locale/en.json`（英文回退，同时为 `dsh-app-boot/src/package-meta.ts:179` 强制要求）加载，并通过 `ctx.locale.register('dsh-swarm', { zh, en })` 注册（`dsh-client-ui-agent-team/src/client/mount.ts:35`）：

| # | 原生 `dsh` 界面 | 已验证的精确注册 API | 中文优先交互体验 |
|---|---|---|---|
| **1** | **右侧栏协作面板** | 两阶段注册（`dsh-client-ui-sidebar-right/src/client/{index.ts:186,231,tab-registry.ts:253}`）：`ctx.sidebarRightTabs.register({ id: 'dsh-swarm.board', kind: 'dsh-swarm', keepMounted: true, title: () => t('tabTitle') })` + `ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: 'dsh-swarm.board', locale: 'dsh-swarm' }, SwarmBoardTab))`。**客户端自动打开：** 由于 `/handoff` 运行在 Host 而 `ctx.sidebarRight.openTab('dsh-swarm')` 位于浏览器客户端，客户端插件监听屏幕上当前活跃会话的 `dshSwarmSummary`/`dshSwarm` projection，并在首次观测到新的活跃 `handoffId`（`active: true`）时调用 `ctx.sidebarRight.openTab('dsh-swarm')`。 | **4 个子标签页：**<br>• **总览 (Overview)：** 5 阶段步进条（`需求澄清` -> `方案规划` -> `并行执行` -> `独立验证` -> `汇总交付`）、实时目标与计划 Markdown、预算进度条（`轮次 / 预估费用`）、快捷控制（`暂停` / `继续` / `增强推理 Boost` / `终止`）。<br>• **消息板 (Board)：** 实时 `#seq` 消息流，含 `@mention` 胶囊、状态标签（`[done]` 绿色 / `[checkpoint]` 蓝色 / `[blocked]` 红色 / `[alert]` 琥珀色）、成员筛选器、内联人工回复框（`@coordinator` / `@成员` / `@all`）以及**可视化截图卷轴 (Screenshot Reel)**（同时匹配 POSIX `/...` 与 Windows `[A-Za-z]:\\...` / `[A-Za-z]:/...` 路径）。<br>• **成员 (Roster)：** 实时成员卡片，展示角色（`协调者`/`规划者`/`执行者`/`验证者`/`增强专家`）、状态灯（`工作中`/`休眠等待`/`已停驻`/`已终止`）、当前模型与档位徽标、`ownedPaths` 列表，支持一键 **“查看会话”**（`ctx.uiWorkspace.openSession(workerSessionId)`，`dsh-client-ui-workspace/src/client/index.ts:208`）、**“切换模型”**与**“终止成员”**。<br>• **任务依赖图 & 蜂巢 (DAG & Hive)：** 交互式 SVG 任务依赖图（点击节点高亮负责人与验收标准；失败节点一键 **“升级 Boost”**）+ 沿活跃 `@mention` 边实时脉冲的六边形蜂巢拓扑图。 |
| **2** | **输入框上方 Dock 状态条** | `ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({ name: 'conversation.input.dock', id: 'dsh-swarm', order: 20, locale: 'dsh-swarm', inject: (sessionId) => ... }, HandoffDock))`（`dsh-client-ui-conversation/src/client/apply.ts:355`, `dsh-client-ui-goal/src/client/index.ts:102-154`） | 当存在活跃 handoff 时在聊天输入框上方显示紧凑状态胶囊：`[并行执行] 任务 3/5 · 2 名成员工作中 · 预估 $0.42` + 按钮 **“打开协作面板”** / **“暂停”** / **“继续”**。无活跃 handoff 时返回 `null`。 |
| **3** | **会话活动面板与浮动岛** | `ctx.sessionPanelActivities.register({ id: 'dsh-swarm', order: 240, showOnIsland: true, title: () => t('activityTitle'), observe: (sessionId) => ... })`（`dsh-client-ui-session-panel/src/client/activities.ts:151,173`） | 直接在浮动 Session Activity Island 上呈现活跃 `/handoff` 进度（`order: 240`，恰好位于 subagents `200` 与 shared-tasks `250` 之间）。 |
| **4** | **内联斜杠命令卡片** | `ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({ name: 'conversation.chat.commandview', key: 'handoff', locale: 'dsh-swarm' }, HandoffCommandRow))`（另注册 `key: 'swarm'`；`dsh-client-ui-agent-team/src/client/mount.ts:37-39`） | 在聊天记录中将 `/handoff` 与 `/swarm` 命令调用渲染为结构化中文生命周期卡片，支持点击直接打开协作面板。 |
| **5** | **原生计划审批与澄清卡片** | 零自定义弹窗代码 — 直接由宿主调用 `ctx.userQuestions.ask()`（`intent: { kind: 'plan-review' }` 与结构化 `AskUserQuestionItem[]`，`dsh-user-questions/src/types.ts:25-71`）驱动 | 自动继承 `dsh` 原生 Web UI 与 TUI 的问答/计划审批渲染、键盘快捷键与延迟回复持久化能力。 |

### 7.3 `Screenshot:` 跨平台正则表达式（修复 Antigravity Windows 缺陷）

Antigravity 原版 `SHOT_RE`（`main.mjs:1643`，已在 [antigravity-swarm-analysis.zh.md](antigravity-swarm-analysis.zh.md) §2.3 审计）仅匹配 POSIX `/` 开头路径而漏掉 Windows 盘符路径。`dsh-swarm` 的解析器同时支持两者：

```ts
// Matches: Screenshot: /abs/path.png | Screenshot: F:\dir\shot.png | Screenshot: f:/dir/shot.webp | Screenshot: ./artifacts/ui.png
export const SCREENSHOT_RE =
  /(?:^|\s)Screenshot:\s*((?:[A-Za-z]:[\\/]|\/|\.\.?[\\/])[^\s"'`<>|]+?\.(?:png|jpe?g|webp|svg))(?=$|\s|[,;)])/gim
```

### 7.4 `dsh.client` 构建与 Lazy-CJS 打包契约

已对照 `dsh-client-modules/README.md:34,63,83` 与 `dsh-client-ui-goal/lib/client.js` 验证：
- `tsdown.config.ts` 编译两个目标：
  1. **Host 与共享 ESM：** `src/index.ts` -> `lib/index.js`，`src/types.ts` -> `lib/types.js`，以及位于 `lib/types/` 下的 `.d.ts` 声明文件。
  2. **浏览器 Lazy-CJS 产物（`lib/client.js`）：** 将 `src/client/index.ts` 打包为 CJS，并通过一个极简 Rollup/Rolldown banner+footer 插件包裹为精确的 `window.__ModuleLoader__.load` 契约：
     ```js
     window.__ModuleLoader__.load({
       id: 'dsh-swarm',
       factory: (require) => {
         const exports = {};
         const module = { exports };
         // ... compiled CJS bundle calling require('react'), require('react/jsx-runtime'),
         //     require('@deepseek-ai/cordis'), require('@deepseek-ai/dsh-client-store'), etc.
         return module.exports;
       },
       meta: () => ({
         stylesheets: {
           'dsh-swarm.css': { text: /* inlined namespaced CSS string */ },
         },
       }),
     });
     ```
- **外部依赖（Externals）：**
  - 由 `dsh` Web 壳层默认提供的基础模块（`dsh-client-modules/README.md:63`）：`react`、`react-dom`、`react/jsx-runtime`、`@deepseek-ai/cordis`、`@deepseek-ai/dsh-client-ui-slots/client`、`@deepseek-ai/dsh-client-ui-primitives/client`、`@deepseek-ai/dsh-client-ui-dockkit/client`。
  - 需在 `package.json -> dsh.client.external` 中显式列出的非基础运行时导入：`@deepseek-ai/dsh-client-store`。
  - 其余所有 `@deepseek-ai/dsh-*` 客户端类型（如 `dsh-api-session-controller/client`、`dsh-client-ui-sidebar-right/client` 等）均使用 `import type` 导入并在编译期擦除。

### 7.5 Headless 与 CLI 输出格式（中文优先）

当运行 `/handoff status` 或完成一次 headless 执行（`dsh headless "/handoff <目标>"` 或 `dsh --profile <headless-profile> "/handoff <目标>"`）时，`src/shared/i18n.ts` 会渲染确定性、清晰的中文 Markdown：

```text
[Handoff 协作状态] 阶段：并行执行 (EXECUTE) · 模式：auto
目标：为项目新增用户导出接口与单元测试
进度：任务 3/5 已完成（1 进行中，1 待验证）｜ 成员：2 工作中 / 1 休眠等待 / 0 已终止
预算：已用 14/80 轮 ｜ 预估费用 $0.38 / $5.00

任务列表：
  [已完成] T1 定义导出 Schema 与类型 (@backend-1)
  [已完成] T2 实现 CSV/JSON 流式导出 (@backend-1)
  [待验证] T3 添加权限校验中间件 (@backend-2)
  [进行中] T4 编写集成测试与边界用例 (@tester-1)
  [等待中] T5 全量回归与文档更新 (依赖: T3, T4)

最近消息板（#14–#16）：
  #14 @backend-1 [done]: T2 已完成，新增 src/export/stream.ts，单测 12/12 通过
  #15 @backend-2 [checkpoint]: T3 中间件已挂载，请 @verifier 先行审查鉴权边界
  #16 @verifier: 收到 #15，正在验证未授权/跨租户边界用例
```

---

## 8. 分阶段垂直切片实施路线图与验证计划

### 8.1 里程碑拆解（M1–M5）与互斥文件归属

专为 Phase 4 多 Agent 并行开发而设计，每位作者拥有严格互不重叠的文件：

| 里程碑 | 垂直切片目标 | 归属文件 | 验收门禁 |
|---|---|---|---|
| **M1: 持久化内核与状态机** | 包骨架（含 `dsh.bundle` 的 `package.json` + `cordis.patch.yml`）、Schemastery `Config`、`PluginRecordMap` 持久化辅助、Zod `dshSwarm` & `dshSwarmSummary` projections、纯函数 DAG 与提及/截图解析器 | `packages/dsh-swarm/{package.json,cordis.patch.yml,tsconfig.json,tsdown.config.ts}`、`locale/{zh.json,en.json}`、`src/{types.ts,index.ts}`、`src/shared/*`、`src/server/{persistence.ts,projections.ts}` | 单元测试证明：无关事件下纯函数 `apply()` 满足 `Object.is` 引用稳定性、环检测拒绝、Win+POSIX `Screenshot:` 解析、合法的顶层数组 `cordis.patch.yml`，以及卸载插件后 JSONL 会话重载存活（`ignorable: true`）。 |
| **M2: `SwarmSessionManager` 与 `boost` 模型路由器** | 方案 B `origin: 'side'` 生命周期、固定 `session/title`、干净 `cancel('parent')`+`whenIdle()` 结算、兄弟/协调者 `fork`、有界并发队列、空闲回收、分层 `ModelRouter` + 429 故障转移 | `src/server/{session-manager.ts,model-router.ts,workspace-manager.ts}` | 基于 mock `LlmAdapter` 的集成测试证明：对主会话列表隐藏、可通过 history API 打开、销毁时 `dsh-session-auto-resume` 标记数为 0、兄弟 `fork` 前缀完整保真、429 结束回合故障转移在下一步切换 `decision.selection`、worktree 优雅回退至 `inherit`。 |
| **M3: 协议、工具、守卫、停止门控与看门狗** | `/handoff` & `/swarm` 命令、headless pre-step、`/goal` 自动解除武装、7 个作用域化 LLM 工具、硬性写范围守卫（`write`/`edit`/`apply_patch`/`pwsh`/`bash`）、只读 verifier `restrict()`、`agent/turn-stopping` 互锁、零 token 看门狗、作用域化提示词引擎 | `src/server/{service.ts,board-runtime.ts,write-scope-guard.ts,stop-gate.ts,watchdog.ts,commands.ts,prompt-engine.ts,artifact-route.ts}`、`src/server/tools/*` | 集成测试证明：同回合 `post_message` + `swarm_wait` 干净挂起且不受停止门控误触发、写范围守卫在 Win 与 POSIX 上均拒绝越界编辑与 Shell 重定向、verifier 无法调用 `write`/`edit`/`apply_patch`、看门狗以 0 LLM token 打破模拟全员休眠死锁、`/goal` 自动解除武装。 |
| **M4: 原生中文优先 Web UI 与 SRC RPC** | Lazy-CJS `lib/client.js` 构建管线、中文优先语言包、SRC `@Remote()` 客户端封装、右侧栏 4 标签面板（总览/消息板+截图卷轴/成员+openSession/DAG+蜂巢）、Composer Dock、Activity Island、斜杠命令卡片 | `src/client/*` | `dsh web` 干净启动且零 `client-modules` 组合报错；Playwright 冒烟测试验证 4 个中文标签页零轮询响应式渲染、人工回复唤醒协调者、“查看会话”干净打开 side worker 会话、截图卷轴加载工作区隔离 PNG。 |
| **M5: 端到端跨平台验证与打磨** | 在隔离 Windows（`env/win`）与 WSL（`env/wsl`）profile 上运行完整实时 `/handoff` 端到端测试、Headless + Web 对等性、崩溃重启恢复测试、token 效率基准报告 | `test/integration/*`、`docs/` 验证报告 | 单元测试 + 集成测试 + Win/WSL 实时冒烟套件 100% 全绿；对宿主 `%USERPROFILE%\.dsh` 与 WSL `~/.dsh` 零写入泄漏；形成经实测的成本/延迟对比指标文档。 |

### 8.2 Phase 4 并行执行拓扑

在 Phase 4 实现阶段，里程碑按专家分工拆解且文件零冲突：
- **`kernel-core`（M1 + M2）：** 负责 `packages/dsh-swarm/{package.json,cordis.patch.yml}`、`src/shared/*`、`src/server/{persistence,projections,session-manager,model-router,workspace-manager}.ts`。
- **`protocol-engine`（M3）：** 负责 `src/server/{service,board-runtime,write-scope-guard,stop-gate,watchdog,commands,prompt-engine,artifact-route}.ts` 与 `src/server/tools/*`（一旦 M1 在 `src/types.ts` 与 `src/shared/*` 中的类型作为 `[checkpoint]` 落地即可立即并行启动）。
- **`web-ui`（M4）：** 负责 `src/client/*` 与 `locale/*`（针对冻结的 `SwarmWireView` 与 `src/types.ts` 中的 SRC `@Remote()` 契约，与 M2/M3 完全并行开发！）。
- **`verifier`（贯穿 M1–M5）：** 只读审计员，负责运行单元测试、Cordis 进程内集成测试、`dsh plugin add` + Win/WSL 实时冒烟测试以及 Playwright UI 验证。

### 8.3 三层验证矩阵

| 层级 | 测试框架 | 强制测试用例 |
|---|---|---|
| **第一层：单元测试** | `vitest`（Node `v24.24.0`，零网络） | 1. 全部 5 个 `PluginRecordMap` Zod Schema 及无关事件下纯函数 `apply()` 的引用稳定性（`Object.is`）。<br>2. DAG 环检测、拓扑就绪解锁、失败计数与 `boost` 升级标志。<br>3. 写范围守卫路径规范化：Windows 盘符大小写（`F:\` vs `f:/`）、`\\?\` 前缀、`..` 路径穿越、symlink/junction 逃逸、`apply_patch` 多文件头解析、`pwsh`/`bash` 重定向与 git 变更拦截。<br>4. `@mention`、`#seq`、`[done]`/`[checkpoint]` 与 Windows + POSIX `Screenshot:` 正则提取。 |
| **第二层：进程内 Cordis 集成测试** | 真实 `Cordis Context` + `dsh-agent-loop` + `dsh-session-persistence-jsonl` + `dsh-session-auto-resume` + `dsh-goal` + mock `LlmAdapter` | 1. **卸载/重载安全性：** 持久化写入全部 5 类 `plugin:dsh-swarm/*` 记录 -> 销毁 `dsh-swarm` -> 通过 `dsh-session-persistence-jsonl` 重载会话 -> 零 `SessionFormatUnsupportedError`。<br>2. **方案 B 干净销毁：** 生成 `origin: 'side'` worker -> 中止/结算 -> 销毁 -> 断言 `dsh-session-auto-resume` 记录 **0** 个被中断会话且 `dsh-session-title` 触发 **0** 次标题 LLM 请求。<br>3. **`swarm_wait` + 停止门控互锁：** Worker 在同一步输出 `[post_message, swarm_wait]` -> 严格顺序执行 -> `concludeTurn()` 干净结束回合 -> 停止门控不再重新 steer。<br>4. **错过唤醒竞态测试：** 在 `worker-1` 执行步骤中途向其发帖 `@worker-1` -> `worker-1` 调用 `swarm_wait(oldSince)` -> 不休眠立即携新消息返回。<br>5. **429 故障转移测试：** Mock adapter 返回 `LlmError('RATE_LIMIT', { status: 429 })` -> 验证路由器记录 `model/selection` 回退、干净结束回合（无旧模型重试）、下一回合以新 `decision.selection` 唤醒。<br>6. **任意兄弟 `fork`：** 生成 `worker-a` -> 运行 1 回合 -> 以 `fork: 'worker-a'` 生成 `worker-b` -> 验证 `worker-b` 看见 `worker-a` 的历史前缀。<br>7. **`/goal` 解除武装：** 在根会话武装目标 -> 运行 `/handoff` -> 断言 `ctx.goals.get(root).activation === 'disarmed'`。<br>8. **零 Token 看门狗：** 所有成员休眠且存在 1 个未完成任务 -> 推进假定时器 -> 验证 `watchdog` 以 0 LLM 调用唤醒 `@coordinator`。 |
| **第三层：跨平台实时冒烟（Win + WSL）** | 隔离的 `env/win` 与 `env/wsl` profile（`dsh-win.ps1`、`dsh-wsl.sh`） | 1. 在 Windows 与 WSL 上执行 `dsh plugin --profile <smoke> add ./packages/dsh-swarm` 均作为 `dsh.bundle` profile 层成功安装（无 plain-dependency 警告）。<br>2. Headless `dsh headless "/handoff <目标>"`（或 `dsh --profile <smoke-headless> "/handoff <目标>"`）完整跑通 `PLAN -> EXECUTE -> VERIFY -> DONE` 并输出中文总结。<br>3. `dsh web` 正常提供 `lib/client.js` 且零控制台/启动报错；Playwright 确认客户端在出现活跃 `handoffId` 时自动打开右侧栏标签页、4 个中文标签页正常、Composer Dock 与 Activity Island 正常、`openSession()` 可打开 `origin: 'side'` worker、工作区隔离的 `Screenshot:` 缩略图正常渲染。<br>4. 对宿主 `%USERPROFILE%\.dsh` 与 WSL `~/.dsh` 零文件写入。 |

---

## 附录 A：已验证的 `@deepseek-ai/dsh@0.3.0-rc.4` 源码引用索引

本规范中的每项运行时机制均已直接对照 `env/win/node_modules/@deepseek-ai/*` 验证：

- **会话持久化与 `PluginRecordMap`：** `dsh-session-store/src/index.ts:101,143,156-176,198-203,438-470`; `dsh-session-persistence/src/storage-contract.ts:58-77`; `dsh-session/src/known-event-types.ts:22-88`.
- **Session Projections 与摘要排除：** `dsh-session-projection/src/index.ts:3,451`; `dsh-session-projection/src/types.ts:28-73`; `dsh-api-session-controller/src/client/sessions/projection-store.ts:38-45`.
- **Agent 生命周期、模型选择与重试循环：** `dsh-agent/src/index.ts:67-196`; `dsh-agent/src/runtime-types.ts:191-272,291-431`; `dsh-agent/src/model-selection.ts:99-181`; `dsh-agent-loop/src/agent.ts:291,378-383,423-565`.
- **会话查询（`observeSession`）、标题与自动恢复：** `dsh-session-query/src/index.ts:159-164`; `dsh-session-query/src/observation.ts:17-52,110-172`; `dsh-session-title/src/index.ts:139,500,565`; `dsh-session-auto-resume/src/index.ts:228,242`.
- **Side 会话可见性与打开：** `dsh-api-session-controller/src/list.ts:181-183`; `dsh-api-session-controller/src/history.ts:72-98`; `dsh-client-ui-workspace/src/client/index.ts:208`; `dsh-client-ui-workspace/src/client/tree.ts:19,255`.
- **LLM 目录与默认模型：** `dsh-llm/src/index.ts:70-78,465,700,755-860`; `dsh-agent-default-model/src/index.ts:68`.
- **工具、守卫、禁用列表与 `concludeTurn`：** `dsh-tools/src/index.ts:168-198,273-296,583-600`; `dsh-tools/src/contracts.ts:57-160,360-366,455`; `dsh-tool-fs/src/{write.ts:21,66, edit.ts:32,79, apply-patch.ts:21,34}`; `dsh-tool-bash/src/index.ts:5,320`; `dsh-tool-pwsh/src/index.ts:64,304`.
- **包清单、Bundle 安装、CLI 参数与 Locale 元数据：** `dsh/package.json`; `dsh/src/args.ts:162-195`; `dsh-headless/src/startup.ts:53-65`; `dsh-package-manifest/src/types.ts:8-100`; `dsh-plugin-manager/src/operations.ts:109-111`; `dsh-app-boot/src/index.ts:578-608`; `dsh-app-boot/src/package-meta.ts:179`.
- **系统提示词、斜杠命令、用户提问与 `/goal`：** `dsh-system-prompt/src/index.ts:66-125`; `dsh-commands/src/index.ts:61-78`; `dsh-user-questions/src/index.ts:164`; `dsh-user-questions/src/types.ts:25-71`; `dsh-goal/src/index.ts:292,355`; `dsh-tool-goal/src/authority.ts:66`; `dsh-goal-round-driver/src/index.ts:177-180,274-301`.
- **Typert SRC `@Remote()` 网关、连接 RPC 与 WebServer：** `dsh-api-gateway/src/index.ts:255-261,357-364,855-989,1238-1260,1563-1632`; `dsh-client-connection/src/client/index.ts:164`; `dsh-host-webserver/src/index.ts:117-125,520-527`.
- **客户端模块与原生 Web UI 插槽：** `dsh-client-modules/README.md:34,50-68,83`; `dsh-client-modules/src/index.ts:120-138`; `dsh-client-modules/src/client/manifest.ts:238-258`; `dsh-client-ui-sidebar-right/src/client/{index.ts:186,231, tab-registry.ts:253}`; `dsh-client-ui-conversation/src/client/apply.ts:355`; `dsh-client-ui-goal/src/client/index.ts:102-154`; `dsh-client-ui-session-panel/src/client/activities.ts:151,173`; `dsh-client-ui-agent-team/src/client/mount.ts:35-39,72-109`; `dsh-client-ui-session/src/client/index.ts:148-157`.
