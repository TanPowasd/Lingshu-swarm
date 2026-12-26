# 灵枢项目记忆

[English](project-memory.md) · [功能开关](features.zh.md) · [交接简报](ai-handoff.zh.md)

从功能中心单独安装并启用 [项目记忆](../packages/lingshu-memory/README.zh.md)。只有需要编排式工具调用时才额外安装 [PTC](../packages/lingshu-ptc/README.zh.md)。旧版的 `features.memory` 不能自动安装或授权原生模块。

**项目记忆回答「当初为什么这样做」，Handoff 回答「当前做到哪里」。** 当前工作区、用户最新要求和可复现结果决定现在能做什么。两项功能可以独立运行。

| 需要确认 | 应该看哪里 |
| --- | --- |
| 某个接口为什么必须保留旧字段 | 已授权的历史决定、引用附近原文、当时版本和兼容范围 |
| 哪个成员正在改文件，能否接手 | 当前协作的公共板、任务分工与 Git 工作树 |
| 验收有没有通过 | 合入与回滚记录、当前主树实际运行的检查 |
| 哪些结论值得长期保存 | 主会话复核后的记忆草稿，由用户选择收录内容 |

## 只查历史

1. 在 DSH Web 的会话顶部打开「灵枢功能中心 → 项目记忆」，或输入 `/lingshu memory`。刷新状态只检查入口与本次会话的上次结果。没有 Handoff 也能使用。
2. 需要跨会话资料时，将独立的 [LLMnotBook 0.6.0](https://github.com/TanPowasd/LLMnotBook/blob/030a14e9118d9d3171fd12a6ac35ee2a14f012ef/README.md#安装与回退) 安装在同一 Web 配置。在「项目笔记本」中选定来源，核对提供方、模型和快照范围，按需确认只读授权。侧栏问答、主代理读取、后续自动归档分别设置，默认关闭。[上游授权和归档说明](https://github.com/TanPowasd/LLMnotBook/blob/030a14e9118d9d3171fd12a6ac35ee2a14f012ef/README.md#L57-L84)
3. 若已安装 PTC 模块，可选择 **灵枢 · PTC**，在主会话输入 `/lingshu-memory 查一下当时为什么要保留订单 items 字段，附原文，并检查这条约束现在是否还适用`。若当前预设不支持技能，可直接提出同样的要求。只需检查本地代码时无需检索。
4. 核对回答中的完整引用。把引用原样粘回项目笔记本的「检索」可以定位原记录。区分用户决定、助手转述、方案和执行结果。相互矛盾时列出适用环境、生效时间和双方依据，避免单凭消息新旧取舍。

原生 `notebook_recall` 要求本地主会话在模型工具步骤直接调用。嵌套在 `run_code` 中会被上游拒绝。灵枢的 PTC 预设把普通工具留在程序中，必要时将上游工具单独交给主会话。它既不创建授权，也不会把检索结果自动放进 PTC 变量。[实际检查逻辑](https://github.com/TanPowasd/LLMnotBook/blob/030a14e9118d9d3171fd12a6ac35ee2a14f012ef/src/recall.ts#L43-L66) · [灵枢的工具注册表](../packages/lingshu-ptc/src/ptc.ts)

### 给主会话的调用规则

模型只能使用当前直接声明的工具。向 `notebook_recall` 传入一个 `query`。常用参数见下表。

| 目标 | 参数示例 |
| --- | --- |
| 查具体决定 | `{"query":"订单 nextCursor 兼容性"}` |
| 不知道上次任务关键词 | `{"query":"@recent"}`，候选有歧义时先确认，再用 `@recent ` 加该任务的完整引用 |
| 查一处原文或上下文 | 将返回的 `citation` 原样传回，或在完整引用前加 `@around ` |
| 查当天已到期的约定 | `{"query":"@due"}`。约定到期不表示已获得执行授权 |

| 检索结果 | 如何继续 |
| --- | --- |
| `evidence` | 核对角色、时间、原文和范围。有节选、歧义、替代或冲突时继续核对。引用能证明记录存在 |
| `insufficient` | 当前授权快照内未找到足够依据。尝试更具体的项目标识符或从当前文件验证 |
| `unavailable` | 这次无法核实。需要这段历史时检查工作区、主会话、模型与授权快照。切换模型可能导致路由不匹配，不能推断原授权已删除 |
| 其他或解析失败 | 保留未知，不把结果当作证据。没有工具或处于 Headless 时仍可根据已有资料继续 |

## 与 Handoff 配合

- 主会话查证后，只将已核实且允许分享的约束转成任务范围和验收条件。例子是「保持现有 `items` 字段，新增 `nextCursor`，旧客户端测试必须通过」。成员不需要得到笔记本全文。
- 项目记忆在运行中按会话保留最近一次状态。活跃协作会额外记一条 `notebook_check`，仅含查证状态、时间、命中数及节选、歧义、冲突标志。协调者简报的 `lastNotebookCheck` 可跨重启恢复，成员简报不包含这个字段。该记录不能证明现在仍有权限。
- 记录不复制检索词、摘录、路径和来源标识。DSH 自身的历史可能包含原工具结果，用户或协调者写到公共板的内容也可能进入简报。灵枢分叉成员时如果检测到检索调用，会改用独立上下文并返回 `contextNotice`。已有聊天副本无法靠撤销授权收回。
- 笔记本的自动归档可覆盖同一工作区的其他会话与子代理。共享目录时尤其需要核对范围。关闭灵枢的 `memory` 只关闭本插件的集成，外部插件的原生入口、既有资料与设置仍由它管理。

## 从协作中整理长期资料

两个功能都开启时，在命令栏输入 `/handoff memory` 或 `/handoff 记忆`，也可以在协作总览的「AI 交接简报 → 记忆草稿」本地编辑、还原或复制。切换会话或关闭页面前自行保留需要的修改。没有宿主时，从仓库根目录读取指定的根会话文件。

```sh
node packages/lingshu-handoff/lib/brief.js --memory examples/ai-handoff/session.jsonl
```

草稿最多 3,000 个 UTF-16 代码单元，区分协调者或用户明确记录的决定、合入、跳过、回滚和验证者自报。长任务会节选。先核对实际改动、验证命令与未完项，补上原因和失效条件，移除隐私、凭据、临时路径与无关进度。草稿只是文本。

要将核对后的文字作为新资料，可在项目笔记本中点「添加资料」后粘贴。若从笔记本问答中保存笔记，需另行审核和晋升。新资料要供主代理使用，还需确认更新授权范围。[上游资料与笔记流程](https://github.com/TanPowasd/LLMnotBook/blob/030a14e9118d9d3171fd12a6ac35ee2a14f012ef/README.md#L5-L12)

## 开发验证

从 `packages/dsh-swarm` 运行 `npm run test:all`。要连同实际的上游插件验证，在测试进程中将 `DSH_SWARM_TEST_NOTEBOOK` 设为已构建的 LLMnotBook 目录，按需将 `DSH_SWARM_TEST_TGZ` 设为待验收的插件压缩包，再运行 `npm test -- test/e2e-web.test.ts`。测试创建临时配置和合成资料，以模拟模型驱动真实 DSH 工具。不要提供个人配置或授权文件。

[独立技能](../packages/lingshu-memory/skills/lingshu-memory/SKILL.md) · [查证记录](../packages/lingshu-memory/src/notebook.ts) · [草稿生成](../packages/lingshu-handoff/src/protocol/memory.ts) · [共存测试](../integration/test/fixtures/notebook-probe.mjs)
