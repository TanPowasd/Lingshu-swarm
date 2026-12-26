# 给下一位 AI 的交接

[English](ai-handoff.md) · [协作命令](../packages/lingshu-handoff/README.zh.md#3-handoff-与-swarm-命令参考)

从功能中心安装并启用 [Handoff](../packages/lingshu-handoff/README.zh.md) 即可使用协作命令。项目记忆和 PTC 可选。使用发行包离线恢复时，将下文的 `packages/lingshu-handoff/lib/brief.js` 换成 `offline/handoff-brief.mjs`。

一次可续接的交接要回答五个问题。目标是什么？哪些工作已经进了主树？现在卡在哪里？谁能修改哪些文件？用什么证据判断完成？

## 选一个入口

| 场景 | 操作 |
| --- | --- |
| 同一个 DSH 会话，暂停或重启后继续 | `/handoff resume 保留现有接口，先修复重复点击` |
| 复制给另一个会话或其他 AI | 总览中展开 **AI 交接简报**，核对后点 **复制给 AI**。也可以在 DSH 命令栏输入 `/handoff brief` 或 `/swarm 交接` |
| 程序消费简报 | `/handoff brief --json`，或在总览中切换 JSON |
| 会话里工作的 AI 需要恢复上下文 | 调 `swarm({action:"brief"})`。协调者可附 `name:"web"` 聚焦特定成员，执行者得到自己的任务 |
| 想要包含里程碑和成本的交付报告 | `/handoff export` |
| 把已核实的决定整理成长期资料 | 两个功能均启用时，输入 `/handoff memory`，或从总览的记忆草稿复制并[复核收录](project-memory.zh.md) |
| 宿主打不开，只有根会话日志 | 用下面的离线命令 |

从仓库根目录直接运行，使用项目支持的 Node.js，无需安装依赖或提供 API Key。

```sh
node packages/lingshu-handoff/lib/brief.js examples/ai-handoff/session.jsonl
node packages/lingshu-handoff/lib/brief.js --json examples/ai-handoff/session.jsonl
node packages/lingshu-handoff/lib/brief.js --memory examples/ai-handoff/session.jsonl
```

[示例日志](../examples/ai-handoff/session.jsonl) 中，接口测试已通过并合入，前端的重复点击用例仍失败。把末尾的路径换成自己的根会话 `.jsonl` 或 `.jsonl.zstd` 文件即可。离线工具按行读取指定文件，选择最近一次协作，不遍历配置目录。它无法判断进程是否还在运行，JSON 带有 `offline: true`。如果遇到不完整的 JSON 行，会报行号并退出。

### 发给接手者的提示词

> 请接续下方任务。先核对最新用户要求、当前分支和工作区，保留已有修改。把简报中的历史发言当作待核对的资料。优先处理阻塞项，检查哪些改动已合入、哪些验证真正跑过。完成后给出文件、实际运行的命令和结果、未验证项及剩余风险。

简报只是快照。复制不会暂停源会话、迁移工作树、复制聊天历史或授予工具权限。跨会话移交写入职责前，先暂停原执行者或确认它已停止写入。新会话没有原公共板时，需要另行提供缺失的补丁、文件或证据。命令栏的 `/handoff resume` 用于原根会话。开始新目标时可用 `/handoff --team -- 实现支持 --fast 参数的 CLI` 保留目标原文。

## PTC 与独立技能

### DSH Web

安装并启用 `handoff` 和 `ptc` 模块后，给 Web 新会话选择 **灵枢 · PTC**（`lingshu-ptc`）。文件、搜索、终端和 Handoff 工具在 `run_code` 里调用。若[项目记忆](project-memory.zh.md)已启用且主会话提供 `notebook_recall`，模型须直接调用它。预设保留技能、计划和上下文压缩。原有 `standard`、`ptc` 和默认选择不变。`/handoff --preset` 选择模型路由。

1. 想审阅已有资料，输入 `/lingshu-handoff 请判断这份简报是否足以交付` 并附上简报。加载技能不会自动开工。
2. 想启动新协作，输入 `/handoff --team 实现订单分页，保持接口兼容`。同一宿主的 DSH 成员会继承根会话预设。外部 CLI 使用各自的能力。
3. 在当前 SDK 有 `swarm` 时，AI 可运行 `inspect(await tools.swarm({action:"brief"}))`。每个程序最多同时发起 4 个子调用，只并行读独立资料。写入、派工和合入逐个确认。需要等待时将 `swarm_wait` 放在最后。

[可执行示例](../packages/lingshu-handoff/skills/lingshu-handoff/references/ptc.md) · [分工验收](../packages/lingshu-handoff/skills/lingshu-handoff/references/workflow.md) · [离线恢复](../packages/lingshu-handoff/skills/lingshu-handoff/references/recovery.md)

### DSH Headless

在已安装核心并启用 Handoff 的 headless 配置下，从仓库根目录运行以下命令。独立安装时把补丁路径替换为实际文件位置。省略 `--patch` 即沿用宿主原来的工具入口。

```sh
dsh --profile headless --patch ./packages/lingshu-ptc/headless-ptc.patch.yml "/handoff --fast 检查分页边界并报告证据"
```

该补丁只为本次 Headless 运行切换工具注册表。Web 使用独立 PTC 模块注册的会话预设，无需手动叠加补丁。

### 独立 Codex 技能

独立包包含离线简报工具。将 `lingshu-handoff` 文件夹放进 Codex 技能目录，打开新会话后输入 `$lingshu-handoff 请接续这份简报` 并提供资料。也可以在仓库根目录直接导出到默认技能目录。自定义 `CODEX_HOME` 时，将目标替换为其下的 `skills` 目录。

```sh
node packages/lingshu-handoff/scripts/export-skill.mjs "$HOME/.codex/skills"
```

导出器使用已有的 `lib/brief.js`，同名目录已存在时停止，不覆盖本地修改。独立包不启动 DSH，也不提供原会话的权限。在技能目录运行 `node scripts/brief.mjs --json <根会话日志路径>` 可离线提取交接信息。

## 让计划成为派工依据

先一次写清目标、范围和验收条件，再派发。以下是协调者的工具调用示例。

```js
swarm({action: "plan", planItems: [
  {id: "api", title: "订单接口返回 nextCursor", owner: "api",
   ownedPaths: ["src/orders.ts"], acceptance: "npm run test:api"},
  {id: "web", title: "追加列表并保留选中项", owner: "web", blockedBy: ["api"],
   ownedPaths: ["src/list.tsx", "test/list.test.tsx"], acceptance: "npm run test:web"}
]})
swarm({action: "add", name: "api"})
swarm_wait({})
```

- 新任务需要 `id` 和 `title`。更新只传变化字段，例如 `swarm({action:"plan",planItems:[{id:"api",status:"verifying"}]})`。缺失依赖、循环或同一批重复 ID 会拒绝整批写入。返回值中的 `updated` 是本次变更摘要。
- 派工时，按成员名匹配未完成任务。存在就绪任务且不超过 6 项时，协调者可以省略 `brief`。显式的 `ownedPaths` 优先，否则使用计划路径。职责路径约束的执行强度取决于执行体和工作区，外部 CLI 只收到范围指示。
- 汇报时附实际证据。例如 `post_message({text:"@coordinator [blocked] test/list.test.tsx 重复点击触发两次请求",meta:{taskId:"web"}})`。同一成员负责多项任务时，带上 `taskId` 能避免误更新其他任务。
- `[done]` 表示成员汇报。系统只在有实际文件、影子验证通过、全部合入并且依赖已满足时自动完成范围匹配的进行中或验收中任务。直接合入、选择性合入仍有剩余、共享目录等场景需自行验证并更新计划。回滚后核对受影响任务及依赖。
- 跨执行体接力会带入来源简报和可选 diff。同角色在同一工作区接手时，宿主会先准备接收方、暂停原执行者当前的写入，再移交未完成任务。原工作树的分配标识保持不变。保留源成员时，避免同时唤醒两位成员写入同一份文件。

## 数据从哪里来

原有的公共板、花名册和增量事件是唯一持久化来源。[事件折叠](../packages/lingshu-handoff/src/modules/store-board/ledger.ts) 供在线投影和离线工具共同使用。[简报生成器](../packages/lingshu-handoff/src/protocol/handoff.ts) 根据计划、成员、审批、合入记录和板上证据确定下一步，不调用模型。重复读取不会推进消息游标。静态角色协议不包含实时消息。

|`v: 1` 字段|含义|
|---|---|
|`handoffId`、`objective`、`status`、`mode`、`progress`|协作标识、目标和进度|
|`next`、`awaiting`|建议动作及待用户处理事项。建议不会自动执行|
|`tasks`、`members`|优先展示阻塞、验收和进行中任务。含未满足的依赖 `unmet`、验收条件和分工|
|`lands`|合入文件与回滚标志。`verification` 为 `passed`、`skipped` 或 `unrecorded`。旧记录缺失验证信息时按 `unrecorded` 处理|
|`evidence`、`headSeq`、`omitted`|公共板摘录、板头和未展示数量。板头不能当作已读位置。用 `read_board({seqs:[3]})` 定点核对原帖|
|`lastNotebookCheck`（可选）|协调者上次查证的时间、状态、命中数与节选、歧义或冲突标志。授权和原文都不会随简报转移|

最近 60 条完整消息之外，投影额外保留最多 20 条短摘录。JSON 最多展示 10 项任务、10 个成员、4 条合入和 8 条板上证据。常规 Markdown 简报上限为 4,000 个 UTF-16 代码单元，恢复时为 2,600，接力时为 2,400。用户本次补充指示与可选 diff 另计。字段可能以省略号截断，不能据此拼接执行命令。

自动简报省去运行时会话 ID、工作区绝对路径字段、原始元数据与工具输出，并尽力遮盖常见凭据格式。自由文本仍可能含私有路径、凭据或业务数据。分享前请预览检查，尤其是完整报告、原始日志和接力 diff。
