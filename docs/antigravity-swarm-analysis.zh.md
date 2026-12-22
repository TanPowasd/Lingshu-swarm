# Google Antigravity 原生 Swarm 深度剖析与面向 `@deepseek-ai/dsh@0.3.0-rc.4`（`dsh-swarm`）的 1:1 移植蓝图

> **剖析目标：** Google Antigravity 桌面应用 `44.9.1`（`C:\Users\TanPowasd\AppData\Local\Programs\Antigravity\version`）以及位于 `C:\Users\TanPowasd\.gemini\antigravity\builtin\` 与 `C:\Users\TanPowasd\.gemini\antigravity\lib\node_modules\sidecar_sdk\` 下的本地内置产物。
> **移植目标：** `@deepseek-ai/dsh@0.3.0-rc.4`（`f:\Code\Ai产物\Lingshu-swarm\env\win\node_modules\@deepseek-ai\*`），并与 [dsh-plugin-sdk-guide.zh.md](dsh-plugin-sdk-guide.zh.md) 交叉对照。
> **剖析边界：** 严格对磁盘上明文可读文件以及公开的 `antigravity.google` 功能文档进行只读检查。未对任何已编译二进制文件（`language_server.exe`、`Antigravity.exe`）进行反汇编或探测，未连接任何宿主服务或端口，也未读取任何凭据或用户对话日志。

---

## 1. Antigravity Swarm 与姊妹模式完整清单

### 1.1 可见性边界：磁盘明文可读 vs 编译二进制文件

Antigravity 的原生 Swarm 实现清晰地划分为**三个层次**，各层在磁盘上的可见性各不相同：

| 层级 | 磁盘位置 | 可见性与验证依据 |
|---|---|---|
| **(a) 提示词 / Skill 层** | `C:\Users\TanPowasd\.gemini\antigravity\builtin\skills\`（在 `C:\Users\TanPowasd\.gemini\antigravity-cli\builtin\skills\` 中存在完全一致的镜像；`antigravity-ide\builtin\skills\` 仅附带 3 个文档/认证 skill，不含 swarm） | **100% 明文可读 Markdown**（`builtin\.manifest` 中列出的 `SKILL.md` 文件）。 |
| **(b) 运行时 / 工具 / 看板引擎层** | 已编译 Go 二进制文件 `C:\Users\TanPowasd\AppData\Local\Programs\Antigravity\resources\bin\language_server.exe`（239.3 MB；Electron 前端位于 `Antigravity.exe` 246.7 MB + `resources\app.asar` 7.7 MB；辅助程序 `agy-desktop-helper.exe`、`agy-desktop-rtc.exe`） | **已编译原生二进制（源码不可直接读取）。** 但其精确的工具 Schema、`<swarm_worker>` 系统提示词、磁盘 JSON/JSONL 文件契约、Go 包引用以及提及/频道/可见性算法，均已在运行时工具声明与 `builtin\plugins\swarm\sidecars\swarm_board\{README.md,main.mjs,channels.mjs,board_cache.mjs}` 中**公开记录并镜像实现**。 |
| **(c) Overview / Board UI Sidecar 层** | `C:\Users\TanPowasd\.gemini\antigravity\builtin\plugins\swarm\` + `C:\Users\TanPowasd\.gemini\antigravity\lib\node_modules\sidecar_sdk\` | **100% 明文可读 Node.js ESM + 浏览器 JS/HTML/CSS**（零压缩混淆，保留完整注释及对 Go 源文件的交叉引用）。 |

---

### 1.2 已读取并验证的精确文件清单

#### (a) 提示词 / Skill 层（`C:\Users\TanPowasd\.gemini\antigravity\builtin\skills\`）

1. **`native_swarm/SKILL.md`**（377 行）— 基础 `/swarm` 协调者 skill（`name: swarm`，`disable-model-invocation: true`，仅支持用户显式调用斜杠命令）。强制要求严格遵循 `"Do not do the work"`，每 2–4 个 worker 配置 1 个 verifier，若技能列表中存在 `narrator` 与 `monitor` 则同时添加，并定义了 `Channels`、`Addressing`、`Waiting` 与 `Things that will bite` 避坑规范。
2. **`native_swarm_coordination/SKILL.md`**（388 行）— 面向协调调优的演进版 `/swarm` 变体（`name: swarm`，`disable-model-invocation: true`）。新增特性：
   - `"Objective: finish sooner without losing quality"`（最多做 1–2 次快速只读查询，禁止阻塞性的第一阶段只读 `explorer`/`scout`）。
   - **`[checkpoint]` 可运行入口里程碑**模式（核心/入口负责人优先落地可编译、可运行的最小桩入口，其余切片随后逐步接入）。
   - **自适应规模与验证分级：** `1` 个任务 worker（`workspace:"inherit"`，省略 `monitor` 与独立 `verifier`）、`2` 个任务 worker（不设独立 `verifier`；协调者直接执行一次集成/回归检查）、`3+` 个任务 worker（全契约并行 `verifier`，全面测试每个接口、错误/边界路径及跨切片交互，且每轮修复后重跑全量测试集）。
   - 明确禁止将 `invoke_subagent` / `send_message` / `manage_subagents` 与 swarm 切片混用。
   - 明确 `workspace:"share"` 失败时的回退规则（立即在互不重叠的文件上回退至 `inherit`，不要重试 `share`）。
3. **`native_swarm_sizing/SKILL.md`**（381 行）— 面向规模调优的 `/swarm` 变体（`name: swarm`，`disable-model-invocation: true`）。用 `"Your part"` 取代严格的 `"Do not do the work"`：当小型、串行或紧耦合任务在无人认领文件上由协调者直接处理比冷启动下发给 worker 更快时，允许协调者内联执行；并明确标注了 worker 工具受限策略（该灰度变体中为 `"your tools, minus subagents, direct messaging, plugins and MCP servers"`，而在线上的标准 worker 工具集中 worker *可以* 调用 `swarm` 生成 helper）。
4. **`swarm_pane/SKILL.md`**（52 行，`disable-slash-command: true`）— 取代 LLM narrator 的声明式 Swarm Overview 协议（`"Don't add a narrator; this Overview replaces it"`）。指示协调者维护 `.system_generated/swarm/plan.json`（`goal`、`tasks`、`threads`），并指示面向 UI 的 worker 输出 `Screenshot: <absolute path> | <caption <= 10 words>`。
5. **`swarm_monitor/SKILL.md`**（117 行，`disable-slash-command: true`）— 停滞监控角色 worker 协议：使用 `schedule{CronExpression: "*/3 * * * *", IsDaemon: true}` + `read_board{status: true}` + 5 类停滞诊断 + 退避/休眠/重启恢复规则。
6. **`swarm_narrator/SKILL.md`**（229 行，`disable-slash-command: true`）— 旧版/可选 LLM narrator worker 协议（`swarm_wait{mentions_only: false}`），维护 `view.json`（<= 64 KB）、可选沙盒 `view.html`（<= 48 KB）、`prefs.md` 以及用户级 `<appData>/swarm_narrator/default_prefs.md` / `default_view.html`。
7. **磁盘上已验证的相关编排与运行时 skill：**
   - `run-workflow/SKILL.md`（202 行）— Python 脚本化工作流编排器（`run_workflow` 工具：`agent()`、`parallel()`、`pipeline()`、`phase()`、`log()`、`call_tool()`、`trajectory()`、`workspace: "inherit"|"branch"|"share"`、`model: "inherit"|"flash_lite"|"flash"|"pro"`，以及通过 `finish` 工具强制约束的 JSON `schema`）。
   - `conversations/SKILL.md`（194 行）— 基于 `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN` 的 `ConversationService` Connect HTTP+JSON API。
   - `ui-plugin-navigation/SKILL.md`（85 行）— 用于切换 Aux Pane sidecar 的 `[Label](sidecar://<sidecar-id>/<view-path>)` 聊天胶囊链接协议（解释了 `swarm` 如何返回 `open_board`）。
   - `automation/SKILL.md`（317 行）— 持久化 cron sidecar（`"builtin": "schedule"` + `agentapi new-conversation [--reuse-conversation]`）。
   - `antigravity_guide/SKILL.md` + `references/{app,cli,ide,sdk}.md` — 记录 Antigravity 各终端形态与模型档位，包括 **Orchestrator**（将前沿规划模型 Neon/Carbon 与快速执行模型 Hydrogen 配对）。

*（注：上述三个 `native_swarm*` 目录共享 `name: swarm` 与相同的 `logo.svg` 资源 — 它们代表 `language_server.exe` 在运行时按特性开关/A-B 实验选中的协调者提示词变体。）*

#### (b) 运行时 / 工具 / 看板引擎层（编译于 `language_server.exe`，契约在磁盘可证）

`swarm_board` 源码注释中的直接引用证明该引擎在 `language_server.exe` 内以 Go 实现：
- `channels.mjs:2-6,17,114`：`board/mentions.go`、`board/channel_mentions.go`、`board.ChannelsAt`、`board.Member.Sees`、`board.ApplyControl`、`board.RebuildChannels`，以及跨语言黄金测试表 `board/testdata/sees_cases.json`。
- `main.mjs:1644`：`core/native_swarm/kill_cleanup.go:swarm_screenshot_re`（与 `Screenshot:` 帧提取保持同步校验的正则表达式）。
- `sidecars/swarm_board/README.md:40,108,406-409`：`manage_swarm status`（`board.StateOf`）、`swarm_board_golden_test.go` 与特性开关 `enable-native-swarm`。
- 当前运行时 Schema 与系统指令块：`swarm`、`post_message`、`read_board`、`swarm_wait`，以及注入的 `<swarm_worker>` 运行时提示词规则。

#### (c) Overview / Board UI Sidecar 层

- `C:\Users\TanPowasd\.gemini\antigravity\builtin\plugins\swarm\plugin.json` 与 `README.md`
- `C:\Users\TanPowasd\.gemini\antigravity\builtin\plugins\swarm\sidecars\swarm_board\`：
  - `sidecar.json`（26 行）— Node 入口 `main.mjs`、`restart_policy: "always"`、`has_web_ui: true`、`agent_permissions.allows_user_interactions: false`、`ui_config.views[0].entrypoint: "SIDECAR_UI_ENTRYPOINT_AUX_PANE"`、特性开关 `SWARM_OVERVIEW=${flag:enable-swarm-overview}`、`SWARM_GRAPH_TAB=${flag:enable-swarm-graph-tab}`、`SWARM_RAW_TAB=${flag:enable-swarm-raw-tab}`。
  - `package.json`（6 行）— `"type": "module"`，零外部 npm 依赖（仅导入 Node 内置模块与 `sidecar_sdk`）。
  - `README.md`（412 行）— 完整记录磁盘数据源、远端看板、narrator 安全沙盒、HTTP API、5 个 UI 标签页及 `data-testid`。
  - `main.mjs`（1,781 行）— 只读 HTTP 后端（绑定 `127.0.0.1` 的 `SidecarApp`）、会话到 swarm 的解析（支持扁平 UUID 与 `v1/<realm>/<actor>/<id>` 限定 ID）、对话轨迹活动/空闲/后台命令摘要器、失败/卡死检测器、`plan.json` + `view.json` + `Screenshot:` 加载器、远端 CLI 监听器、ETag/增量/tail API 路由。
  - `board_cache.mjs`（813 行）— 增量 O(delta) 字节偏移文件追踪器（inode + 64 字节头尾锚点）、面向大型对话记录（> 256 KB 最高至 2 MB）的扩展 EOF 尾部读取、派生看板缓存，以及用于 `?tail=N` 响应的 `pinnedMessages` 构建器。
  - `channels.mjs`（240 行）— Go 提及/频道/可见性/未读逻辑的纯函数镜像。
  - `app.js`（3,708 行）— 轮询前端（本地 1.5s / 远端 5s / 空闲 3s / 隐藏 60s）、5 个视图（`Overview`、`Board`、`Members`、`Graph`、`Raw`）、`sanitizeView`、`NarratorFrameHost` 沙盒 iframe 宿主、可点击 `#seq` 引用跳转、历史分页加载器（`/api/swarm/messages`）以及 GIF 导出 UI。
  - `hive.js`（1,469 行）— 确定性 Overview 渲染器（基于 `plan.json` 或 `view.json` 结合实时看板/轨迹状态）、像素蜜蜂精灵、Members 卡片、Progress Reel 对比滑块，以及支持历史回放时间轴的交互式六边形 Honeycomb Hive 蜂巢图。
  - `narrator_bootstrap.js`（197 行）— 注入到自定义 `view.html` `srcdoc` 中的不可信 `window.narrator` 桥接层。
  - `index.html`（242 行）、`styles.css`、`hive.css`、`gif.js`。
- `C:\Users\TanPowasd\.gemini\antigravity\lib\node_modules\sidecar_sdk\`：
  - `index.mjs`（225 行）— `SidecarApp` 本地回环 HTTP 服务器、`X-Sidecar-Token` POST 校验、`agentapi` CLI 封装（`ANTIGRAVITY_AGENTAPI_EXE`）。
  - `preload.js`（939 行）— 宿主 iframe 桥接层（`window.sidecar.ui.toggleConversation`、`toggleAuxPane`、`theme-change` CSS 变量同步、`workspace-change`、快捷键转发）。

#### (d) 姊妹模式（`grill-me`、`boost`、`teamwork`、`/plan`、`/goal`）

- **本地磁盘审计结论：** 对 `builtin\.manifest`、`C:\Users\TanPowasd\.gemini\antigravity\builtin\`、`antigravity-cli\builtin\`、`antigravity-ide\builtin\`、`C:\Users\TanPowasd\.gemini\config\skills\` 与 `C:\Users\TanPowasd\.agents\skills\` 的全面排查确认：**`grill-me`、`boost`、`teamwork`、`plan`、`goal` 均未作为独立可读 Markdown skill 存在于磁盘上。**
- **实际位置：**
  - `/grill-me`、`/plan`、`/goal`、`/compact`、`/schedule` 与 `/learn` 是编译在 `language_server.exe` 内部的内置宿主斜杠命令，并通过运行时 `<slash_commands>` 系统提示块向模型公布（`/grill-me`：*“align on a plan through an interactive interview to resolve design decisions”*；`/plan`：*“careful step-by-step planning before execution”*；`/goal`：*“long-running task (e.g., overnight) ... extra thorough and not stop until the goal is fully achieved”*）。
  - Antigravity 官方公开文档（`antigravity.google`）将 `/grill-me`、`/boost`、`/teamwork` 与 `/swarm` 记录为四种不同的多 Agent / 规划模式（详见 §2.4）。
  - 此外，`builtin\skills\antigravity_guide\SKILL.md:39-40` 记录了 **Orchestrator**，即 Antigravity 的规划者/执行者模型配对模式（前沿规划模型 + 快速执行模型）。

---

## 2. Antigravity Swarm 核心机制深度拆解

### 2.1 工具面与精确参数/语义

Antigravity Swarm 刻意将整个协作协议收敛为**四个工具**（`native_swarm/SKILL.md:21-29` + 实时工具声明）：

#### 1. `swarm`（生命周期、成员花名册、模型与频道控制）

| `action` | 参数 | 精确语义与权限 |
|---|---|---|
| `add` | `name`（必填）、`brief`（必填）、`model?`、`fork?`、`workspace?`、`n?`、`tasks?`、`channels?`* | 在独立对话中生成 worker（当设置 `n > 1` 或 `tasks` 时生成 `<name>-1..k` 编组）。**公开简报（Public brief）：** 以调用者身份向看板（或首个频道）发布 `@<name> <brief>`，并在该 worker 的首条消息中投递，同时将其看板游标置于启动简报*之后*。名称语法：`^[a-z0-9][a-z0-9_-]{0,23}$`（含 `-<k>` 后缀）；`all`、`coordinator`、`coordinator-*` 为保留名。省略 `model` 表示继承调用者模型。`fork: "<member>" \| "coordinator"` 从该成员的对话历史分叉而非冷启动。`workspace`：`inherit`（默认）、`share`（仓库独立工作副本）、`branch`（隔离克隆）。返回 `open_board` 胶囊链接。 |
| `status` | *（无）* | 列出所有成员、模型、状态（`waiting`、`working`、`stopped`、`killed`）、工作区、频道（若启用）及 `open_board` 链接。 |
| `models` | `all?: boolean` | 列出可选模型（`all: true` 显示全量列表，否则仅推荐列表）。包含实时的 `quota_remaining`、`quota_resets` 与 `quota_note`（AI credits）。当模型配额耗尽且无可用 AI credits 时，`add` 与 `model` 会拒绝选用该模型。 |
| `model` | `name?`、`model?` | 对处于 **`waiting`** 状态的 worker（当 `name` 为自身或省略时为自身）热切换至另一模型，**保留其完整对话历史**并通知/恢复未完成工作。协调者可切换自身或任意 worker；worker 仅可切换自身或自己添加的 helper。若目标处于 `working` 则拒绝切换。 |
| `kill` | `name`（必填） | **永久终止。** 不可复活；名称永久保留（`narrator-2`、`monitor-2` 等）；删除其 `share`/`branch` 工作区；**不会**级联杀死该 worker 添加的 helper。`kill{name:"<prefix>"}` 可杀死整个编号组。协调者可杀死任何人；worker 仅可杀死自己添加的 helper。 |
| `title` | `title`（必填） | 设置 UI 显示的 Swarm 标题（`members.json -> title`）。**仅协调者可用。** |
| `channel`* | `op`: `create \| list \| subscribe \| unsubscribe \| archive`、`channel?`、`topic?`、`name?` | *特性开关门控（所有 `native_swarm*` skill 均有提及，且在 `channels.mjs`/`main.mjs` 中完整支持；开关关闭时省略）。* 频道名语法：`^[a-z][a-z0-9-]{0,23}$`；`main`、`all`、`here` 为保留名。向 `board.jsonl` 写入持久化 `control` 条目。`archive` 阻止新消息写入但保留可读历史。 |

#### 2. `post_message`（看板追加 + 门铃分发）
- **参数：** `text`（必填）、`channel?`（默认为成员首个频道或 `main`）。
- **语义：** 向 `board.jsonl` 追加一条不可变 JSON 行 `{ seq, agent, text, time, channel? }`（本地时间 `"YYYY-MM-DD HH:MM:SS"`）。立即计算 `@name`、`@prefix`、`@all`、`@#channel` 与 `mentions_only: false` 订阅关系以唤醒目标成员。

#### 3. `read_board`（基于游标的消息流与诊断）
- **参数：** `since?`（返回 `seq > since` 的最旧消息；省略则返回最近消息）、`limit?`（默认 `20`）、`seqs?: number[]`（忽略 `since`/`limit` 按精确序号提取 — 支持 `#4` 指针解引用而不拖入周围闲聊）、`status?: boolean`（供 `swarm_monitor` 使用：返回含 `state`、`parked on`、`read` 游标、`last post` 的实时成员表，省略已 kill 成员并在表头统计其数量）、`channel?`（`"<name>"` 或 `"*"`；省略则使用调用者的可见视图）。
- **副作用：** 更新 `members.json` 中调用者的 `last_read_seq`。

#### 4. `swarm_wait`（零成本回合挂起）
- **参数：** `since`（必填整数 — 调用者实际已读的最大 seq，**绝非**看板最新 head！）、`mentions_only?`（布尔值，默认 `true`）。
- **语义：**
  - 原子检查是否已有符合唤醒条件且 `seq > since` 的消息到达（`last_park_blocked_seq` 记录因回合中途有新消息到达而被阻止挂起的情况）。
  - 若无符合条件的新消息，则在 `members.json` 中记录 `wake_mode: "mentions" | "anything"` 与 `wait_since: since`，记录 `swarm_wait` 工具结果 `DONE`，并通过 wait-check 钩子**立即结束当前回合**（`main.mjs:652-684`）。处于挂起状态时，该成员消耗**零 token**。
  - 被唤醒时，投递自 `since` 以来所有错过的可见消息。
  - **延迟一回合生效特性（`native_swarm/SKILL.md:333-338`）：** 在协调者的创建回合中，`post_message`、`read_board` 与 `swarm_wait` 直到首次调用 `swarm add` 之后的*下一回合*才会出现在其工具集中。

---

### 2.2 看板存储、游标追踪与唤醒引擎

#### 磁盘存储布局（`sidecars/swarm_board/README.md:19-30`, `main.mjs:212,1008-1019`）

每个本地 Swarm 均位于协调者对话目录之下：
`<appData>/brain/<coordinatorConv>/.system_generated/swarm/`

| 文件 | Schema 与作用 |
|---|---|
| `board.jsonl` | 只追加 NDJSON 消息流：`{"seq": 1, "agent": "coordinator", "text": "...", "time": "2026-12-19 19:05:39", "channel?": "parser", "control?": {"op": "create\|archive\|subscribe\|unsubscribe", "channel": "...", "topic?": "...", "members?": [...], "prev?": {...}, "next?": {...}}}`。 |
| `members.json` | 成员花名册快照：`{"title": "...", "members": { "<name>": { "conversation_id", "model", "role", "wake_mode", "wait_since", "last_read_seq", "last_nudged_seq", "last_park_blocked_seq", "killed", "workspace_mode?", "workspace?", "channels?" } }}`。注意：`members.json` 中的 `channels` 仅为缓存；`board.jsonl` 中的 `control` 事件才是权威来源（`channels.mjs:222-224`）。 |
| `plan.json` | 协调者维护的声明式 Overview 计划（<= 64 KB，`swarm_pane/SKILL.md:22-29`）：`{"goal": {"title", "line"}, "tasks": {"<worker>": "<short task>"}, "threads": [{"id", "title", "goal", "tasks": ["<worker>", ...]}]}`。 |
| `view.json` / `view.html` | 可选 LLM narrator Overview 文件（各 <= 64 KB，回退目录 `<appData>/brain/<narratorConv>/swarm_view/`）。 |
| `swarm.json` | 远端多机看板锚点（`{"backend", "swarm_id", "db"}`），配合 `remote_board.json` + `<cli> swarm --json --watch` 使用。 |

#### 精确提及与频道唤醒规则（`channels.mjs:16-240`）

1. **词边界提及语法（`mentionsOf` / `namedToken`）：**
   - `NAME_RUNE = /[\p{L}\p{Nd}_-]/u`。
   - `@name` 按不区分大小写匹配，且仅当其前为字符串起点或非 `NAME_RUNE` 字符、其后为字符串终点或非 `NAME_RUNE` 字符时才生效（因此邮箱 `foo@bar` 不会误触发）。
   - **编号组前缀匹配（`named`）：** 若成员名为 `<prefix>-<digits>`（正则 `/^(.+)-\d+$/`），则 `@<prefix>` 会唤醒该组中的*所有*成员，而 `@<prefix>-1` 仅定向副本 1。
   - `@all` 唤醒所有频道中的全部存活成员。
2. **频道可见性与 `@#channel` 门铃（`channelsAt`, `activeAt`, `seesIn`, `mentionsIn`）：**
   - 所有人默认隐式位于 `main`。`role ∈ {coordinator, narrator, monitor}`（或匹配 `/^(?:narrator|monitor)(?:-\d+)?$/`）的成员默认为 `["*"]`（全部频道）；普通 worker 默认为 `[]`（仅 `main`），除非主动订阅。
   - **历史保真度：** 每次 `subscribe`/`unsubscribe` 控制事件均记录受影响成员的 `prev` 与 `next` 频道集合，而 `create`/`archive` 用 `seq` 标记频道生命周期。未读计数与 `@#channel` 路由都会精确回放*截至该消息 `seq` 时点*的成员归属关系。
   - **跨频道提及：** 无论消息发在哪个频道，`@name` 与 `@all` 都会唤醒目标。`@#channel` 唤醒所有已订阅 `#channel` 的成员（加上 `["*"]` 角色），前提是该 `seq` 时点 `#channel` 存在且未归档；`@#main` 会被拒绝。
   - 控制消息绝不计入未读数（`countsUnread = !controlOf(msg)`）。
3. **成员生命周期状态（`native_swarm/SKILL.md:140-151`, `main.mjs:652-795`）：**
   - **`working`：** 回合进行中（思考、工具执行、等待 LLM）**或**（在 UI sidecar 判定中）回合已结束但仍有非 daemon 的 `run_command` 后台任务在运行。注意：`wake_mode` 并*不*决定实时状态 — 以 `wake_mode: "mentions"` 挂起的成员若被后台任务唤醒，其状态仍为 `working`，而 `wake_mode` 字段仍保留 `"mentions"`（`main.mjs:782-786`）。
   - **`waiting`：** 回合以纯文本回复结束（无工具调用）或以 `swarm_wait` 返回 `DONE` 的工具批次结束。零 token 消耗；保留热对话状态；可通过 `@name` 再次复用。
   - **`stopped`：** 对话已被卸载（例如服务重启后）。任何 `@name` 消息都会透明地重新激活它。
   - **`killed`：** 永久墓碑；不可复活；名称永久保留；`share`/`branch` 工作区被删除。
4. **结构化消息约定（由 Agent 与 `hive.js` 共同解析）：**
   - `[done]`：worker 完成后置于 `@mention` 之后（`@coordinator [done] <summary>`）；协调者发出**不带 `@`** 的收尾 `[done] <summary>` 会关闭 Overview 中的 Swarm 并让 `swarm_monitor` 休眠（`hive.js:974-975`, `native_swarm_coordination/SKILL.md:243`）。
   - `[checkpoint]`：用于可运行入口或切片接线的增量里程碑播报（`native_swarm_coordination/SKILL.md:46-52,194-199`）。
   - `[stall]`：仅由 `monitor` 发出；在 Overview 中渲染为专门的停滞横幅（`hive.js:420-429,1083-1084`）。
   - `Screenshot: /abs/path.png | <caption>`：由 `SHOT_RE` 提取（`main.mjs:1643`，仅限非协调者 worker，路径校验位于 `<appData>/brain/` 下，最多 24 帧、每帧 <= 8 MB），显示在 Overview Progress Reel 对比滑块中。*（Windows 缺陷：`SHOT_RE` `(\/[^\s`|]+\.(?:png|jpe?g|webp))` 仅匹配 POSIX `/` 开头的路径，会漏掉 `F:\...` 或 `F:/...` 等 Windows 盘符路径；`dsh-swarm` 必须在 Windows 上修复该正则！）*

---

### 2.3 提示词工程与可观测性模式

#### 3 个内置协调者提示词变体的演进对比

| 设计维度 | `native_swarm`（基础版） | `native_swarm_coordination`（V2 协调版） | `native_swarm_sizing`（V2 规模版） |
|---|---|---|---|
| **协调者是否写代码** | 严格 `"Do not do the work"` | 简短探索（1–2 次查询）+ 直接完成小规模集成；技术实现交给 worker | `"Your part"`：在无人认领文件上的小型/串行/紧耦合工作若比冷启动下发更快则直接动手 |
| **Worker 数量规模** | 按独立子任务数 + 每 2–4 个 worker 配 1 个 verifier | 明确区分 `1` 个 worker（`inherit`，省去 monitor 和独立 verifier）vs `2–5` 个垂直切片；存疑时默认用 `1` 个 | 1–2 个 worker 或协调者单干均可；避免无意义的扇出 |
| **第一阶段只读侦察兵** | 允许 | 实现类任务**明确禁止**（每个 worker 从第 1 回合起就拥有完整垂直切片） | 不鼓励（仅在需要决定如何拆分时使用） |
| **增量集成** | 在 `[done]` 时批量集成 | 首个 `[checkpoint]` 即落地**可运行入口构建**，随后增量接入切片，追踪最近已验证状态 | 标准集成 + 最终检查 |
| **Verifier 策略** | 每 2–4 个 worker 配 1 个 verifier | `1` worker = 自验证；`2` workers = 协调者直接集成检查；`3+` workers = 尽早启动全契约并行 verifier，每批修复后重跑全量测试 | 在修改需要第二双眼审校时对作者进行一轮交叉验证；只读或微小改动可跳过 |
| **工作区默认策略** | 并发修改者使用 `share` | 严格互不重叠文件时使用 `inherit`；仅在独占锁构建/VCS 或目录耦合时使用 `share`；若 `share` 失败则**立即回退至 `inherit`** | 并发修改者用 `share`，只读/验证者用 `inherit` |

#### 高杠杆 `<swarm_worker>` 提示词不变量
- **零噪音看板纪律：** 绝不打招呼或确认收到（`"hello"`、`"ready"` 会浪费每个被唤醒 Agent 的上下文）。第一条消息必须是认领、提问或结果。
- **`#seq` 指针引用（零复制粘贴）：** 始终通过 `#seq` 引用先前看板消息（如 `@verifier check #4 and #6`），而非复述或摘抄内容；接收方通过 `read_board{seqs: [4, 6]}` 按需拉取。
- **`@name` 是唤醒门铃，绝不是抄送（CC）：** 每次 `@mention` 都会触发对方一整个 Agent 回合的开销。绝不写 `(cc @coordinator)`。点对点交接（`author <-> verifier`）时**只**标记下一位接棒的同伴；仅在最终 `[done]`、集成 `[checkpoint]` 或遇到阻塞时才标记 `@coordinator`。
- **同回合 `[done]` + `swarm_wait`：** worker 在**同一个工具批次**中同时发送最终 `[done]` 并调用 `swarm_wait{since: LAST}`，直接省掉一整轮 LLM 调用！
- **递归辅助委派：** worker 可调用 `swarm{action:"add"}` 生成并行子切片/helper，负责整合其产出，并在汇报 `[done]` 前必须 `kill` 自己的 helper。

#### 停滞监控（`swarm_monitor`）与 Overview 演进（`swarm_narrator` -> `swarm_pane`）
- **`swarm_monitor`** 用于解决所有 Agent（包括协调者）同时挂起导致的经典多 Agent 死锁。它通过 `schedule{CronExpression: "*/3 * * * *", IsDaemon: true}` 每 3 分钟唤醒一次，调用 `read_board{status: true}`，识别 5 类根因（未处理的结果、协调者带未读消息结束回合、未回复的 `@mention` — 先重新提醒 worker 一次再将疑似配额耗尽上报协调者、循环等待链、空闲协调者），将告警上限设为 3 次并采用 3 个周期（约 10 分钟）退避，在收到 `[done]` 或连续 5 次空闲后进入零成本休眠模式（`manage_task kill` + `swarm_wait{mentions_only: false}`）。**弱点：** 活跃期间每 3 分钟消耗一次 LLM token，且服务重启会杀死定时器，直到有人发 `@monitor resume`。
- **Overview UI 演进（`swarm_narrator` -> `swarm_pane` + `hive.js`）：**
  - Antigravity 最初运行一个常驻 LLM `narrator` worker（`swarm_wait{mentions_only: false}`），负责写入 `view.json` 以及可选的自定义 `view.html`，后者渲染于加固版 `NarratorFrameHost` 沙盒中（`sandbox="allow-scripts"`、`default-src 'none'`、3s `READY`/`RENDERED` 看门狗、`navigator.userActivation` + 100ms 稳定期 + 5.5s 父级输入隔离 + 250ms 防点击劫持门控、严格的 `brain/` 下 `allowedFiles` 与 `urlHosts` 白名单）。
  - Antigravity 更新的 **`swarm_pane`**（`enable-swarm-overview` 开关）明确**废弃了常驻 LLM narrator**（*“Don't add a narrator; this Overview replaces it”*）。取而代之的是，协调者仅维护一个极简静态 `plan.json`（`goal`、`tasks`、`threads`），由 `hive.js` 以**零持续 LLM 成本**确定性地合成完整 Overview（Goal 卡片、带实时对话 `ShimmerText` 的 Running 卡片、进度环与已完成折叠区、带 `Needs you` / `Waiting on @X` / `Stuck` 徽标的 Threads、Progress Reel 对比滑块，以及支持 GIF89a 导出的 Honeycomb Hive 回放图）。

---

### 2.4 姊妹模式（`grill-me`、`boost`、`teamwork`）及融合进 `/handoff` 的核心机制

基于 Antigravity 运行时 `<slash_commands>` 块、`antigravity_guide/SKILL.md` 与 `antigravity.google` 公开文档：

| 姊妹模式 | Antigravity 中的核心机制 | 融合进 `dsh-swarm` `/handoff` 的精确机制 |
|---|---|---|
| **`/grill-me`** | 交互式执行前访谈：**一次一问**地提出带 `(Recommended)` 选项的聚焦问题，在编码前暴露隐藏约束与边界情况。 | **Phase 1（`GRILL`）仅限根 Agent 的歧义门控：** 自适应触发 — 若提示词与仓库上下文已清晰则 0 提问；若需求存在高爆炸半径歧义，则通过 `ctx.userQuestions` 进行 1–3 轮简洁多选访谈，产出锁定的 `HandoffSpec`。 |
| **`/boost`** | 面向*高难度*（而不仅是范围广）任务的按需深度推理管线：迭代式“编写 -> 质疑破坏 -> 验证”循环 + Antigravity **Orchestrator** 规划/执行模型配对。 | **自适应难度与模型档位路由：** 将高推理前沿模型路由至 `GRILL`/`PLAN`、强耦合疑难 Bug（通过分叉批判者执行对抗性质疑-验证循环）以及全契约 `VERIFY`；将高性价比快速执行模型路由至边界清晰的实现切片；若某个切片的目标验证连续失败 2 次，自动升级至 `boost` 档位！ |
| **`/teamwork`** | 面向大型仓库的里程碑驱动、结构化长周期 Agent 团队，具备显式角色、阶段、依赖关系与持久化状态。 | **持久化里程碑与任务 DAG 内核：** 结构化 `HandoffPlan` + `ctx.agentTeams` 风格任务图（`blockedBy`、硬性 `writeScopes`、CAS `claim`/`complete`、阶段检查点），在重启与上下文压缩后依然完整保留。 |
| **`/swarm`** | 共享只追加消息板、`#seq` 指针引用、`@name` 唤醒门铃、自适应 `1`/`2`/`3+` 规模、 `[checkpoint]` 可运行入口构建、点对点交接、实时 Overview/Board/Hive UI。 | **执行与协作底座：** 完整保留 Antigravity Swarm 的零拷贝 `#seq` 看板、`@name` 门铃、垂直切片规模策略、`[checkpoint]` 实时构建与 Overview/Board UI — 并由 Handoff 内核全面增强！ |

---

## 3. 向 `@deepseek-ai/dsh@0.3.0-rc.4`（`dsh-swarm`）的 1:1 移植蓝图

### 3.1 逐特性 1:1 映射表

下表中的每一项目标原语均已对照 [dsh-plugin-sdk-guide.zh.md](dsh-plugin-sdk-guide.zh.md) 与 `env/win/node_modules/@deepseek-ai/*` 验证：

| Antigravity Swarm 组件 | 已验证的 `dsh@0.3.0-rc.4` Cordis 原语 | 保真度 | 精确源码与注意事项 |
|---|---|---|---|
| `/swarm` 斜杠命令入口 | `ctx.commands.register({ name: 'handoff', input: { hint, attachments: true }, handler })`（可选别名 `/swarm`） | **100% 原生** | `dsh-commands/src/index.ts:32-490`（SDK 指南 §3.2）。在 LLM 前运行；记录 `command/run` + `command/done`。Headless CLI 需通过 `--handoff` 或 `agent/pre-step` 检测触发。 |
| `swarm{action:"add"}`（全新 worker） | `ctx.subagents.startActivation({ provider: 'spawn', parent, prompt, label, name, cwd, agentOptions, agentPreset, outputSchema, maxDepth, delivery: 'caller', signal })` — *或*基于 `ctx.agents.create()` 的自定义池（见 §3.2 #1！） | **90% / 100%*** | `dsh-subagent/src/index.ts:275-299`, `dsh-subagent-spawn-in-process/src/index.ts:34-46`（SDK 指南 §3.8）。*见阻抗失配 #1 与 #5。* |
| `swarm{action:"add", fork:"coordinator" \| "<member>"}` | 父级/协调者分叉使用 `provider: 'fork'`；任意兄弟成员分叉使用 `ctx.sessionQuery.observeSession(targetId)` + `ctx.agents.create({ seed, inheritedEventCount, parentSource })` | **75% 原生 / 100% 自定义** | `dsh-subagent/src/manager.ts:376-378,1013-1063`, `dsh-subagent-fork-in-process/src/index.ts:34-45`。*见阻抗失配 #2。* |
| `swarm{action:"add", n / tasks}`（分片编组） | 在 `swarm` 工具中循环生成 `<name>-1..k`，在持久化花名册记录 `group: <name>`，并在提及解析器中支持组前缀匹配 | **100% 插件层** | 需遵守 `ctx.subagents.capacityOf(root)`（默认 `maxActiveSubagents = 8`，`dsh-subagent/src/index.ts:200`）并配合背压队列。 |
| `swarm{action:"status"}` 与 `title` | 持久化 `PluginRecordMap` 记录（`appendPluginRecord(session, 'plugin:dsh-swarm/swarm-meta' \| 'plugin:dsh-swarm/roster', data)`），在 `ctx.sessionProjections.register({ key: 'dshSwarm', ..., wire })` 中通过 `pluginRecordOf(event)` 折叠 | **100% 原生** | `dsh-session-store/src/index.ts:101,156-176,438-455`, `dsh-session-projection`（SDK 指南 §3.6）。*必须使用 `appendPluginRecord`（`ignorable: true`），绝不可直接用原始 `session.append()` — 见阻抗失配 #9！* |
| `swarm{action:"models"}` 与 `model` 热切换 | `ctx.llm.listProviders()` / `listModels()` / `resolveCallConfig()`；`agent.model.select()`（自身）与 `ctx.subagents.selectModel(childId, selection, authority, signal)`（子 Agent） | **85% 原生** | `dsh-agent/src/model-selection.ts:99-181`, `dsh-subagent/src/manager.ts:668-724`（SDK 指南 §3.7）。*见阻抗失配 #4（无集中配额 API；切换不会自动恢复运行）。* |
| `swarm{action:"kill"}`（永久） | `activation.dispose()` / `ctx.subagents.interrupt()` + 花名册中持久化 `killed: true` 墓碑 + 阻断后续唤醒/消息的守卫 + 工作区清理 | **70% 原生 -> 加墓碑后 100%** | `dsh-subagent/src/manager.ts:215-254`（SDK 指南 §3.8）。*见阻抗失配 #3。* |
| `workspace: inherit \| share \| branch` | 可选 `ctx.worktrees`（`dsh-experimental-worktree`）或专用 `SwarmWorkspaceManager` 将子 `cwd` 传入 `startActivation({ cwd })` + 强约束 `tools/pre-execute` / `ctx.tools.guard()` 写范围锁 | **50% 原生 -> 加管理器后 95%** | `dsh-experimental-worktree/src/index.ts:165-374`（SDK 指南 §3.9）。*见阻抗失配 #6。* |
| `board.jsonl` + `post_message` + `read_board`（`since`, `seqs`, `limit`, `status`, `channel`） | 通过 `appendPluginRecord()` 向根会话写入 `PluginRecordMap` 记录 `'plugin:dsh-swarm/board-post'` + `AgentToolRegistry` 工具（`host: 'independent'`，保持默认 `isConcurrencySafe: false`！）+ `channels.mjs` 提及/频道/可见性规则的纯 TS 移植 | **100% 原生** | `dsh-session-store/src/index.ts:156-176,450`, `dsh-tools/src/agent-tools.ts`（SDK 指南 §3.3, §3.6）。额外红利：**没有延迟一回合工具到达问题**（`AgentToolRegistry.set` 在同一回合的下一步即生效！）。*见失配 #9 与 #10。* |
| `swarm_wait{since, mentions_only}` 零成本挂起 | 在 `swarm_wait.execute()`（保持默认 `isConcurrencySafe: false`）内原子检查未读：若存在匹配的 `seq > since` 则立即返回；否则通过 `appendPluginRecord()` 持久化 `wake_mode` + `wait_since` 并调用 `exec.concludeTurn()` | **90% 原生（需注意陷阱！）** | `dsh-tools/src/contracts.ts:366`, `dsh-agent-loop/src/agent.ts:378-384,579`。*见阻抗失配 #1（`delivery` 重置）与 #10（`agent/turn-stopping` 冲突）！* |
| `@name` / `@all` / `@#channel` 唤醒门铃 | 看板分发器调用 `ctx.subagents.sendMessage(sender, targetId, blocks, { signal })`（或在自定义池中调用 `targetAgent.steer/followup`） | **85% / 100%*** | `dsh-subagent/src/manager.ts:582-598,1370-1404`。可唤醒空闲会话，也可冷恢复已回收会话。*见阻抗失配 #1。* |
| `<swarm_worker>` 与协调者提示词 | `ctx.systemPrompt.section({ name, order, text: (ctx) => ... })` + 针对只读 verifier 使用 `agent.ctx.tools.restrict(...)` | **100% 原生** | `dsh-system-prompt/src/index.ts:65-253`, `dsh-tools/src/index.ts:273-296`（SDK 指南 §3.3, §3.5）。 |
| `swarm_monitor`（停滞检测器） | **宿主侧零 token Cordis 停滞看门狗**（`ctx.effect` 定时器 + `agent/status` + `subagent/end` + `agent/error` + 持久化 projection 游标） | **升级（优于 1:1！）** | 零 LLM token 消耗，瞬时错误/配额检测，重启自动恢复（无需 `@monitor resume`）。 |
| `swarm_pane`（`plan.json`）与 `swarm_board` Aux Pane UI | 原生 `dsh.client` Web UI（`dsh.client: { platform: 'web' }`）：`SessionProjection` `wire` + `ctx.sidebarRightTabs.register({ id, kind: 'swarm-board', ... })` + `ctx.sessionPanelActivities.register` + `conversation.input.dock` + `conversation.chat.commandview` + `ctx.uiWorkspace.openSession(sessionId)` / `subagentchat` | **Web 端升级；TUI 缺口** | `dsh-client-ui-sidebar-right/src/client/tab-registry.ts:94-281`, `dsh-client-ui-subagent/src/client/index.ts:70-126`, `dsh-client-ui-workspace/src/client/index.ts:208-210`（SDK 指南 §3.10）。无需轮询 HTTP sidecar；**`dsh@0.3.0-rc.4` 无 TUI**。 |
| `grill-me` 交互式问答 | `ctx.userQuestions.ask()` / `askTimed()`（仅限根 Agent！） | **根 Web 100%；Headless/Subagent 缺口** | `dsh-user-questions/src/index.ts:164-169`（子 Agent 调用时 `assertLiveRoot()` 抛出 `DELEGATED_CALLER`；headless 抛出 `NO_PROVIDER`）。 |
| `teamwork` 共享任务 DAG 与写范围 | `ctx.agentTeams`（`setEnabled`, `createTask`, `updateTask`, `listTasks`, `blockedBy`, `writeScopes`）+ 强约束 `tools/pre-execute` / `ctx.tools.guard()` | **95% 原生 + 守卫** | `dsh-tool-agent-team/src/index.ts:28-35`（SDK 指南 §3.9）。注意：`dsh` 中 `writeScopes` 仅为建议性质，且任务更新不会自动唤醒负责人；必须由内核调度分发！ |

---

### 3.2 已在 `@deepseek-ai/dsh@0.3.0-rc.4` 中验证的 12 个关键阻抗失配

直接审查 `dsh@0.3.0-rc.4` 内部实现揭示了 **12 个具体阻抗失配**（11 个 `dsh` 运行时/持久化/UI 失配 + 1 个继承自 Antigravity 的跨平台正则缺陷），若做朴素 1:1 移植必然踩坑：

1. **CRITICAL — `SubagentManager.restoreTarget()` 在冷恢复时将 `delivery` 重置为 `'parent'`（`dsh-subagent/src/manager.ts:1088, 1172-1221, 1323-1345, 1469-1484`）：**
   - 当本地 `ctx.subagents` 子 Agent 在收件箱为空时结束回合（包括 `swarm_wait` 调用 `exec.concludeTurn()`），`watchLocalSettlement` 会立即刷盘其会话、销毁活跃 `Agent` 句柄、释放 `maxActiveSubagents` 槽位并触发 `subagent/end`。
   - 在以 `delivery: 'caller'` 启动的**首次**运行中，`notifySettlement()` 会提前返回（`manager.ts:1324`），因此挂起在 `swarm_wait` 上**不会**唤醒协调者。
   - **隐藏陷阱：** 当后续同伴发布 `@worker` 且我们的看板通过 `ctx.subagents.sendMessage()` 唤醒已回收的 worker 时，`restoreTarget()`（`manager.ts:1469-1484`）调用 `this.materialize(...)` 时**未传递 `delivery`**，于是 `materializeTracked()`（`manager.ts:1088`）回退为 `delivery: inputs.delivery ?? 'parent'`！此后该被恢复的 worker 每次在 `swarm_wait` 挂起时，`notifySettlement()` 都会**无条件向其直接创建者（`parent`）投递一条 `subagent-settled` 用户消息并唤醒协调者**，从而破坏 Antigravity 零协调者开销的点对点交接！
   - *（注：即便在 `manager.ts:593-595` 使用 `omitClosingText`，仍会发送结算通知并唤醒 `parent`，它仅仅省略了结束文本；而在根 Agent 的 `agent/pre-step` 中拒绝 `subagent-settled` 会在根会话记录一次 `'refusal'` 回合结束！）*
   - **架构影响：** 直接决定**设计决策 #1**（§3.4）— 在 `ctx.subagents` 与直接基于 `ctx.agents.create()`/`resume()` 构建的专用 `SwarmAgentManager` 之间做抉择。

2. **任意兄弟分叉（`fork: "<member>"`）与预设不兼容（`dsh-subagent/src/manager.ts:376-378, 1013-1063`, `dsh-subagent-fork-in-process/src/index.ts:37`）：**
   - `dsh` 内置的 `'fork'` 提供者严格仅从 `spec.parent.session` 截至其最后一次 `turn/end` 分叉（`forkEvents.findLast(e => e.type === 'turn/end')`），从不支持进行中的回合，也不支持任意兄弟节点分叉（若将兄弟节点作为 `parent` 传入，当该兄弟处于冷态/已回收时会失败，还会把子路径嵌套为 `sibling/<name>` 并增加委派深度）。
   - 此外，`ForkInProcessProvider` 声明了 `capabilities.agentPreset = false`，导致分叉出来的 worker 无法挂载独立预设（例如只读 verifier 预设）。
   - **缓解方案：** `fork: "coordinator"` 可走 `'fork'`（或 `seed`），而任意 `fork: "<member>"` 则通过 `ctx.sessionQuery.observeSession(targetId)` -> `ctx.agents.create({ seed, inheritedEventCount, parentSource })` 清晰实现，并在 `setup()` 期间应用作用域化的 `agent.ctx.tools.restrict(...)`。

3. **`ctx.subagents` 中没有永久 `kill`（`dsh-subagent/src/manager.ts:215-254, 1304`）：**
   - `ctx.subagents.interrupt()` 调用 `agent.cancel({ kind }, { keepInbox: true })` 并让子 Agent 保持存活/可恢复；`activation.dispose()` 虽然卸载它，但 `sendMessage()` 或 Web UI `subagent.prompt` 仍可冷恢复其已持久化的会话！
   - **缓解方案：** 在 Swarm projection 中按成员名与 `SessionId` 持久化 `killed: true` 墓碑，永久保留该名称，拒绝向已 kill 成员发送任何看板唤醒，并通过 `tools/pre-execute` 拦截任何以已 kill `SessionId` 为目标的直接 `send_message`。

4. **热切换 `model` 缺口与缺失的配额遥测（`dsh-subagent/src/manager.ts:668-724, 1453-1459`）：**
   - `ctx.subagents.selectModel()` 对在线*和*冷态子 Agent 均有效（通过维护态恢复，不占用并发槽位），**但：**
     - 拒绝自我切换（`caller.id === childId` 抛出 `UNAUTHORIZED`，第 720 行）-> 自我切换必须直接调用 `agent.model.select()`。
     - 拒绝存在未读收件箱消息的冷态子 Agent（`CONTINUATION_UNAVAILABLE`，第 1455 行）。
     - 仅记录 `model/selection` **而不恢复**处于出错/等待状态的 worker -> 我们的 `swarm{action:"model"}` 工具在恢复失败工作时必须在 `selectModel` 之后追加一次唤醒消息。
     - `ctx.llm` **没有** Antigravity 风格的 `quota_remaining` / `quota_resets` / AI-credits API -> 配额/429 检测必须挂钩 `agent/request-error` 与 `agent/error` 以触发告警或自动模型回退。

5. **名称语法、`maxDepth = 1`、`maxActiveSubagents = 8` 与层级路径（`dsh-subagent/src/names.ts:13-36`, `dsh-subagent/src/index.ts:199-200`）：**
   - `dsh-subagent` 强制 `NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/u`（拒绝下划线 `_` 与数字开头，保留 `lead` 而非 `coordinator`），并将嵌套 helper 格式化为 `parent/helper` 而非扁平 `@helper`。
   - 默认 `maxDepth = 1` 会阻止 worker 生成 helper，除非显式传入 `startActivation({ maxDepth: 2 })`；`maxActiveSubagents = 8` 为整棵树共享（尽管空闲回收会释放槽位）。
   - **缓解方案：** 由 `dsh-swarm` 维护自身的扁平花名册映射（`swarmName -> SessionId`），规范化或强制 `^[a-z][a-z0-9-]{0,23}$`（保留 `all`、`lead`、`coordinator`、`coordinator-*`），显式传递 `maxDepth`，并实现并发感知的分发队列。

6. **`ctx.worktrees`（`dsh-experimental-worktree`）与 Antigravity `share` / `branch` 的失配（`dsh-experimental-worktree/src/index.ts:103,165-180,367`）：**
   - `dsh-experimental-worktree` 是**可选** bundle（不在 `dsh-base` 中）。
   - `ctx.worktrees.create(agent, ...)` 会直接修改**调用者**自身的工作目录（第 367 行 `workingDirectory.set(agent, path)`），仅检出已提交的 `HEAD`（未提交的脏改动留在源工作区），**不暴露公开 `remove()` API**（仅当创建它的 Session 被归档时才回收），不提供完整克隆 `"branch"` 模式，且强依赖 Git。
   - **缓解方案：** 不要由协调者直接调用 `ctx.worktrees.create(coordinator, ...)`；改为构建可选的 `SwarmWorkspaceManager`，在不改变协调者 `cwd` 的前提下分配隔离 worktree/克隆，并在生成 worker 时通过 `cwd` 传入，在 `kill`/收尾时干净清理（先确认改动已合并/提交），且当 Git/worktree 不可用或 Windows 上发生文件锁失败时**立即回退至 `workspace: "inherit"` + 强约束 `tools/pre-execute` 互斥写范围守卫**（与 `native_swarm_coordination/SKILL.md:305-308` 一致！）。

7. **`ctx.userQuestions` 的仅限根 Agent 与 Headless 约束（`dsh-user-questions/src/index.ts:164-169`）：**
   - 若由任何子 Agent（`origin === 'subagent'`）调用，`assertLiveRoot()` 会抛出 `DELEGATED_CALLER`；在 headless CLI 下则抛出 `NO_PROVIDER`。
   - **缓解方案：** 始终在分发任何 worker 之前于**根** Agent 上执行 `/handoff` 的 `GRILL` 阶段，并在 headless/非交互运行时优雅跳过或以显式假设自动裁决。

8. **Web 优先 UI vs 无内置 TUI 与单机边界：**
   - `dsh@0.3.0-rc.4` 提供一等 Web/Electron UI（`dsh.client` + `sidebarRightTabs` + `sessionPanelActivities` + `conversation.input.dock` + `SessionProjection` `wire`），**没有 TUI**，也没有跨机远端看板 CLI（`remote_board.json`）。
   - **缓解方案：** 将富交互的 Overview/Board/Members/Hive 仪表盘作为原生 `dsh.client` Web UI 模块交付（彻底替代 Antigravity 的轮询 Node HTTP sidecar），同时为 headless/CLI/ACP 消费方输出紧凑的结构化会话事件与 `/handoff status` 文本格式化输出。

9. **CRITICAL — 外部自定义会话事件若缺少 `ignorable: true` 会导致会话重载彻底崩溃（`dsh-session/src/known-event-types.ts:9-21`, `dsh-session-persistence/src/storage-contract.ts:75-77`, `dsh-session-store/src/index.ts:101,130-203,438-470`）：**
   - `session.append()`（`createAppendEvent`，`dsh-session-store/src/index.ts:198-203`）**绝不会设置 `ignorable: true`**。在重载或恢复会话时，`validateStoredEvents()`（`dsh-session-persistence/src/storage-contract.ts:75-77`）会检查 `!KNOWN_SESSION_EVENT_TYPES.has(event.type) && event.ignorable !== true` 并**抛出 `SessionFormatUnsupportedError`**，永久拒绝打开任何包含仓库外 `SessionEventMap` 类型的会话！
   - **强制缓解方案：** 严格遵循正则 `/^plugin:[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/u`（`dsh-session-store/src/index.ts:101`，如 `'plugin:dsh-swarm/board-post'`、`'plugin:dsh-swarm/handoff-state'`）扩充 `PluginRecordMap`（`@deepseek-ai/dsh-session-store`），仅通过 `appendPluginRecord(session, type, data)` 写入（第 450 行自动标记 `ignorable: true`），并在 `SessionProjection.apply` 与 `session/event` 中通过 `pluginRecordOf(event)`（第 172-176 行）解码。同时务必遵守两条运行时不变量：(i) **绝不可在 `session/event` 监听器内同步追加写入**（`dsh-session-store/src/index.ts:469-470` 会在重入追加时抛错），以及 (ii) **`session.readEvents()` 是异步的**（返回 `Promise<readonly SessionEvent[]>`）。

10. **HIGH — `swarm_wait`（`exec.concludeTurn()`）与 `agent/turn-stopping` 停止门控的忙等死循环及同回合批次顺序（`dsh-agent-loop/src/agent.ts:378-383,579`）：**
    - `exec.concludeTurn()` 使 `step()` 返回 `turnEnds = { kind: 'completed' }`（`agent.ts:579`），但只要 `this.inbox.nextStep.length === 0`，它**仍会派发 `'agent/turn-stopping'`**（`agent.ts:378-380`）。若任何监听器调用 `agent.steer(...)`，`this.inbox.nextStep.length > 0` 会**取消回合结束**（`agent.ts:382-383`）并立即触发下一轮 LLM step！
    - **缓解方案：**
      - 所有自主续行钩子 — 包括 `/handoff` 的 `agent/turn-stopping` 验证停止门控（§3.3）以及与 `dsh-goal-round-driver`（`/goal`）的任何共存逻辑 — **必须在 `isParkedOnSwarmWait(agent)` 为 true 时直接短路退出**，绝不能让因等待同伴而挂起在 `swarm_wait` 的 Agent 被 steer 进烧钱死循环。
      - `post_message` 与 `swarm_wait` **必须保持 `isConcurrencySafe: false`（默认值）**，从而确保 Antigravity 同回合 `[post_message, swarm_wait]` 批次严格按调用顺序串行执行（先完成发帖与门铃唤醒评估，再由 `swarm_wait` 检查 `since` 并调用 `exec.concludeTurn()`）。

11. **HIGH — 方案 B（基于 `ctx.agents` 的 `SwarmSessionManager`）的 `meta.origin` 可见性、跳转打开、标题 LLM 与自动恢复陷阱（`dsh-api-session-controller/src/list.ts:183`, `dsh-api-session-controller/src/history.ts:72-104`, `dsh-client-ui-workspace/src/client/tree.ts:255`, `dsh-session-title/src/index.ts:557,565,570`, `dsh-session-title/src/types.ts:41-48`, `dsh-session-auto-resume/src/index.ts:228,242`）：**
    - 在决策 1 方案 B（直接通过 `ctx.agents.create()` / `resume()` 而非 `ctx.subagents` 创建 worker）下：
      - 若保留 `meta.origin` 为 `undefined`，每个 worker 都会淹没主 Web UI 工作区侧边栏与会话搜索（`list.ts:183`, `tree.ts:255`），为每个 worker 额外触发一次 LLM 标题生成调用（`dsh-session-title/src/index.ts:570`），并被纳入启动自动恢复队列（`dsh-session-auto-resume/src/index.ts:228`）。
      - 若在缺少 `ctx.subagents` 的 `'subagent/descriptor'` projection 时擅自设置 `meta.origin = 'subagent'`，则会**破坏 `ctx.uiWorkspace.openSession(workerId)`**：对 `{ kind: 'session' }` 地址 `history.ts:72-77` 会抛出 `RemoteError('session/agent-busy')`，而对 `{ kind: 'subagent' }` 地址由于缺少 `projections.values.subagent`，`history.ts:85-98` 会抛出 `RemoteError('subagent/catalog-diagnostic')`！
    - **经源码验证的方案 B 配方：**
      1. 使用 `meta: { origin: 'side', parentSession: root.id, cwd }` 创建 worker — `origin: 'side'` 会将 worker 从主工作区侧边栏与搜索中隐藏（`list.ts:183`, `tree.ts:255`），**同时保持 100% 可通过 `ctx.uiWorkspace.openSession(workerId)` 打开**（`history.ts:72-78`）。
      2. 在创建时通过 `ctx.sessionTitle.rename(session, '@<name>')`（或 `session.append('session/title', { title: '@<name>', messageSeqs: [], source: { kind: 'user' } })`，`dsh-session-title/src/types.ts:41-48`）预置带用户来源的固定标题，并以非 `'user'` 消息来源（如 `'agent-message'`）投递 worker 简报，从而双重抑制自动标题 LLM 调用（`dsh-session-title/src/index.ts:557,565,570`）。
      3. 注意 `dsh-session-auto-resume/src/index.ts:228` *仅*跳过 `origin === 'subagent'`（不跳过 `origin === 'side'`），因此 `SwarmSessionManager` 的销毁钩子必须妥善结算/取消活跃 worker（避免触发第 242 行的 `reason.kind === 'aborted' && reason.reason.kind === 'disposed'`，或清理过期条目），防止已中止的 side-origin worker 在重启时意外弹出自动恢复提示！

12. **MINOR（跨平台 Windows 修复）— Antigravity `Screenshot:` 正则表达式拒绝 Windows 路径（`main.mjs:1643`）：**
    - Antigravity 的 `SHOT_RE`（`(\/[^\s`|]+\.(?:png|jpe?g|webp))`）仅匹配 POSIX `/` 开头的路径，会静默丢弃 Windows 盘符路径（`F:\...` 或 `F:/...`）。`dsh-swarm` 的 `Screenshot:` 解析器必须同时支持 POSIX `/...` 与 Windows `[A-Za-z]:[\\/]...` 路径（并相对于允许的产物/工作区根目录进行规范化校验）。

---

### 3.3 诚实评估：哪些 1:1 原样移植 vs 哪些升级重构

#### 1:1 原样移植（完整保留 Antigravity Swarm 已验证的人机工程学精髓）

1. **零拷贝 `#seq` 指针引用（`read_board{seqs: [...]}`）：** 绝不在提示词间复制粘贴 worker 输出；直接引用 `#4`、`#6`。在多 worker 任务中大幅节省 token。
2. **`@name` 门铃纪律（绝不做 CC）与点对点交接：** `author <-> verifier` 直接往返闭环，中间轮次绝不唤醒协调者；仅在最终 `[done]`、集成 `[checkpoint]` 或遇到阻塞时标记 `@coordinator`。
3. **`native_swarm_coordination` 自适应规模与 `[checkpoint]` 实时构建：**
   - 耦合/小型任务默认仅用 `1` 个 worker（省去独立 verifier 与 monitor 开销）。
   - 真正并行的工作拆分为 `2–5` 个平衡的垂直切片 — **第一阶段零阻塞性只读侦察兵**。
   - 入口负责人在首个 `[checkpoint]` 即落地可编译、可运行的构建，随后增量接入兄弟切片。
   - `2` 个 worker 时由协调者直接集成验证 vs `3+` 个 worker 时尽早启动全契约并行 verifier，且每批修复后重跑全量测试。
4. **公开、自包含的简报与结构化看板词汇：** `[done]`、`[checkpoint]`、`[stall]`，以及面向 UI 任务的 `Screenshot: <abs path> | <caption>`。
5. **精确的 `channels.mjs` 提及与可见性引擎：** Unicode 词边界匹配、`<prefix>-<N>` 编组折叠/唤醒，并为超过 ~8 个 worker 规模预留清晰前向兼容的 `#channel` / `@#channel` 能力。
6. **`swarm_pane` 零 Narrator Overview 体验：** 目标卡片 + 带实时步骤闪烁的运行中卡片 + 进度环 + 按结果/工作流分组的 Threads（绝不按 Agent 分组！）+ 可点击跳转 worker 对话（`openSession` / 右侧栏 `subagentchat`）+ 可选 UI 截图时间轴。

#### 升级与重构（将看板驱动 Swarm 演进为 Handoff 内核 `/handoff`）

| Antigravity Swarm 局限 | `dsh-swarm` `/handoff` 升级方案 | 质量与性价比收益 |
|---|---|---|
| **缺少前置歧义门控** — 协调者面对模糊需求直接下发 worker，导致多 worker 集体返工 | **自适应 `GRILL` 阶段（`grill-me`）：** 生成任何 worker 前由根 Agent 进行 0–3 轮 `ctx.userQuestions` 问答，产出锁定的 `HandoffSpec` | 避免整支并行队伍朝错误方向白跑一轮。 |
| **纯聊天态任务追踪** — UI 状态依赖脆弱正则推断（`hive.js:981` 的 `/\?\|could you\|waiting on/i`） | **持久化 Handoff 内核 + 任务 DAG（`teamwork`）：** 显式 `GRILL -> PLAN -> EXECUTE -> VERIFY -> SYNTHESIZE` 状态机 + `blockedBy` DAG + CAS 认领 | 消除漏任务、竞态与启发式 UI 误判；断线/压缩不丢失状态。 |
| **仅靠提示词约束文件归属**（Antigravity）/ **建议式 `writeScopes`**（`dsh` `agentTeams`） | **强约束 `tools/pre-execute` / `ctx.tools.guard()` 写范围强制执行**（跨平台：覆盖文件写入工具，并对 `pwsh` 与 `bash` 给出告警/守卫） | 即使在 `workspace: "inherit"` 下也能消除静默合并冲突。 |
| **严格同构模型规则**（所有 worker 被迫使用协调者的昂贵模型） | **自适应模型与推理档位路由（`boost` + Orchestrator）：** 边界清晰的常规切片用快速经济执行模型；`GRILL`/`PLAN`、全契约 `VERIFY` 与疑难失败自动升级 `boost`（编写-破坏-验证）+ 429 自动故障转移用前沿高推理模型 | 在常规并行切片上削减 40–70% token 开销，同时*提升*高难子问题的质量。 |
| **LLM `swarm_monitor` 定时 worker**（每 3 分钟烧一次 token；重启即失效） | **零 token 宿主侧 Cordis 停滞看门狗**，直接监听 `agent/status`、`subagent/end`、`agent/error` 与看板游标 | 0 监控 token 消耗，瞬时感知卡死/报错，重启自动恢复。 |
| **LLM `swarm_narrator` + 轮询 HTTP sidecar（`swarm_board`）** | **零 LLM、零轮询原生 `dsh.client` Web UI**，基于响应式 `SessionProjection` `wire` + `sidebarRightTabs` + `conversation.input.dock` | 零 narrator token，WebSocket 即时推送，原生点击打开 worker 面板。 |
| **协调者可能忘记最终验证或漏发 `[done]`** | **`agent/turn-stopping` 验证停止门控**，配合有界轮次/预算熔断器 | 确保在所有 DAG 任务与必需 verifier 检查通过前，`/handoff` 绝不会提前结束。 |

---

### 3.4 具体架构权衡与需与用户对齐的 5 项关键设计决策（编码前确认）

在进入 Phase 3 编写代码前，我们需要与用户就以下 **5 项关键架构决策**对齐：

#### 决策 1（基石级）：Worker 宿主引擎 — `ctx.subagents` vs 基于 `ctx.agents` 的自定义 Swarm 池
- **方案 A — 基于 `ctx.subagents`（`spawn`/`fork`）+ Handoff 内核回合驱动分发：**
  - *优点：* 开箱即用兼容 `dsh` 内置的 `dsh-client-ui-subagent` 目录、右侧栏 `subagentchat` 面板、`SubagentHeaderLineage` 面包屑、`ctx.agentTeams`、`ctx.subagents.selectModel` 与 `drainDescendants`。
  - *缺点：* 会命中已验证的 `dsh-subagent/src/manager.ts:1088,1469-1484` 阻抗失配（`restoreTarget()` 在冷恢复时将 `delivery` 重置为 `'parent'`，导致每次*冷恢复后*的点对点回合只要 worker 未标记 `@coordinator`，就会产生 1 次多余的协调者唤醒）；`fork` 仅支持父级（无法通过 `ctx.subagents` 做任意兄弟分叉）；名称语法禁止 `_` 且嵌套 helper 会被格式化为 `parent/helper`。
- **方案 B — 直接基于 `ctx.agents.create()` / `ctx.agents.resume()` 构建专用 `SwarmSessionManager`：**
  - *优点：* **100% 忠实还原 Antigravity Swarm 运行时语义** — 冷恢复零多余协调者唤醒、通过 `seed` 实现真正的任意兄弟 `fork: "<member>"`、真正的永久 `kill` 强制阻断、扁平 `@name` 命名空间、自定义并发与背压池，并与我们自建的 `sidebarRightTabs` Swarm Board UI 无缝集成（只要 worker 遵循 §3.2 #11 已验证配方：`meta: { origin: 'side', parentSession: root.id, cwd }` + 通过 `ctx.sessionTitle.rename` 固定 `session/title` + 干净关闭结算，即可直接通过 `ctx.uiWorkspace.openSession(sessionId)` 打开任意 worker！）。
  - *缺点：* Worker 由 `dsh-swarm` 而非 `dsh` 内置的 `dsh-client-ui-subagent` 树或 `ctx.agentTeams` 管理（`ctx.subagents.rootOf()` 不会识别它们），因此 `dsh-swarm` 将统一接管 Board UI 与 Task DAG projection（实际上反而更干净统一！）。必须严格遵循 §3.2 #11 的 `origin: 'side'` 配方，使 worker 不污染主侧边栏、跳过标题 LLM 调用、避免 `history.ts` 的 `subagent` 地址报错，并在销毁时妥善结算以免触发 `dsh-session-auto-resume`。
- **推荐：** 若以纯粹的多轮点对点 Antigravity Swarm 体验（零多余协调者唤醒 + 兄弟分叉 + 永久 kill）为第一优先级，推荐**方案 B**；仅当必须出现在 `dsh` 原生 `Subagents` / `Agent Teams` 面板且其优先级高于消除冷恢复父级唤醒（或 Handoff 内核仅分发单回合 `delivery: 'caller'` 而不冷恢复同伴）时，才选**方案 A**。

#### 决策 2：模型路由策略（`boost` 高性价比 vs 严格同构）
- **方案 A（推荐）：** 当仅配置单个模型时默认**继承用户所选模型**；同时提供声明式**角色-档位路由策略**（可在 `ctx.settings` / `/handoff` 参数中配置：`plannerModel`、`workerModel`、`verifierModel`、`boostModel`，并在切片验证连续失败 2 次后自动升级至 `boost` 推理档位/模型 + 429 自动故障转移）。
- **方案 B：** 严格采用 Antigravity 同构策略（除非在单次 `/handoff` 调用中显式指定，否则所有 worker 均使用协调者模型）。

#### 决策 3：工作区隔离默认策略（`inherit` + 硬性守卫 vs Git Worktree `share`）
- **方案 A（推荐）：** 遵循 `native_swarm_coordination` — 对 `1` 个 worker 任务、只读角色、verifier 以及文件划分清晰的任务，默认使用 **`workspace: "inherit"` + 硬性 `tools/pre-execute` 互斥写范围守卫**；仅当 `2+` 名修改者需运行独占锁构建/VCS 或目录高度重叠时，才自动启用 **`workspace: "share"`（通过自定义 `SwarmWorkspaceManager` 创建 Git worktree，绝不修改协调者 `cwd` 并在 `kill` 时清理）**，若遇非 Git 仓库或 Windows 文件锁失败则立即回退至 `inherit`。
- **方案 B：** 为每个修改者一律创建 Git worktree（更高的初始化/合并开销以及 Windows 文件锁摩擦）。

#### 决策 4：看板频道范围（MVP vs V2）
- **方案 A（推荐）：** MVP 阶段交付**单频道（`main`）看板 + 完整 `channels.mjs` 提及/编组前缀语义**（Antigravity 本身也仅在超过 ~8 个 worker 时才建议使用多频道），同时在 `'plugin:dsh-swarm/board-post'` 插件记录中保留 `channel` / `control` Schema 字段，使 V2 无迁移成本无缝解锁多频道（`#area` + `@#channel`）。
- **方案 B：** 在 MVP 中即交付完整多频道（`create`/`subscribe`/`unsubscribe`/`archive`/`@#channel`）。

#### 决策 5：UI 与非 Web 终端策略
- **方案 A（推荐）：** 将实时 **Swarm 仪表盘** 构建为一等 **`dsh.client` Web UI**（`sidebarRightTabs` 完整面板含概览 Overview / 看板 Board / 成员 Members / 依赖图 Graph 标签页 + `conversation.input.dock` 实时状态条 + `/handoff` 富 `commandview`），同时为 `headless` / CLI / ACP 用户输出简洁的结构化文本摘要与 `/handoff status`（因为 `dsh@0.3.0-rc.4` 本身不提供 TUI）。
- **方案 B：** 将 Web UI 推迟到 Phase 4，先构建纯后端/无头内核（MVP 验证更快，但 Phase 4 之前可视化打磨度较低）。

---

*已对照 Antigravity `44.9.1` 本地内置文件与 `@deepseek-ai/dsh@0.3.0-rc.4`（`env/win/node_modules/@deepseek-ai/*`）核验无误。*
