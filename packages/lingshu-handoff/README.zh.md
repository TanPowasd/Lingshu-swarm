# 蜂群协作 · Handoff

[English](README.md) · [功能中心](../dsh-swarm/README.zh.md) · [AI 交接](../../docs/ai-handoff.zh.md)

Handoff 是独立的原生模块。禁用后不再注册协作命令、技能、主会话投影、工具、看板和相关监听器。协作日志沿用原事件格式，暂停后的任务可在重新启用后继续。运行中请先使用 `/handoff pause`，等成员停止后再更新、禁用或卸载。

## 1. 构建与安装

从本目录执行 `npm run build`。`dist/current.txt` 标明本次产出的单个模块文件。复制它到功能中心的本机模块目录，核对来源与指纹，然后安装并启用。也可直接在独立开发包根目录运行 `node scripts/modules.mjs pack <本目录> --stage web`。安装不依赖项目记忆、PTC 或 LLMnotBook。

`npm run build:cli` 生成独立的 `lib/brief.js` 和 `lib/protocol.js`。`npm run export:skill -- <目标父目录>` 导出含离线 CLI 的 Codex 技能，保留已有同名目录。构建 CLI 需要 esbuild 和 zod，可通过 `LINGSHU_BUILD_HOME` 指向依赖所在的目录。

## 2. 从任务到交接

在命令栏输入 `/handoff --team 实现订单分页并覆盖末页测试`。成员在工作树中处理任务，通过公共板报告证据。协调者用 `swarm`、`post_message`、`read_board` 和 `swarm_wait` 管理工作。这些工具只出现在活跃的协作作用域中。结束前检查合入、回滚及验证状态，执行 `/handoff brief` 生成可交付的快照。

## 3. `/handoff` 与 `/swarm` 命令参考

[AI 交接指南](../../docs/ai-handoff.zh.md)介绍了如何向下一位 AI 说明目标、验收证据和阻塞项。Web 总览可预览和复制 Markdown 或 JSON。离线时运行 `node lib/brief.js [--json] <根会话日志>`，支持 `.jsonl` 与 `.jsonl.zstd`。

`/swarm` 是 `/handoff` 的**完全对等别名**，所有参数与子命令完全一致（并支持中文子命令别名）：

| 命令 | 说明 |
|---|---|
| `/handoff <任务目标>` | 启动默认 `swarm` 协作模式，按 `1 / 2 / 3+` 规模法则自适应决定单兵速行或拆分团队 |
| `/handoff --fast <任务目标>` | **极速模式 (`fast`)**：别名 `--mode=fast`；跳过需求澄清（`grill-me`），直接拆解执行并验证 |
| `/handoff --boost <任务目标>` | **Boost 攻坚模式 (`boost`)**：别名 `--mode=boost`；对核心难点与验收环节启用 `tier: "boost"`（`critic` / `verifier` / 失败升档）与严格质疑修复循环 |
| `/handoff --team <任务目标>` | **Teamwork 团队规划模式 (`teamwork`)**：等价别名 `--teamwork` / `--mode=team` / `--mode=teamwork`；先用 `swarm{action:"plan"}` 建立结构化里程碑、依赖与验收标准，再并行推进 |
| `/handoff --force <任务目标>` | 强制启动 Swarm，即使 `autoDispatchMode: 'auto'` 判定该任务为小任务也不降级 |
| `/swarm auto <任务目标>` | 显式调用 `< 5ms` 零 Token `auto-dispatch` 评估器（`'auto'` 模式下小任务直接以单代理干净执行） |
| `/handoff status`（或 `状态` / 留空） | 输出简体中文实时状态表（模式、进度、活跃成员与最近 5 条消息板记录） |
| `/handoff help`（或 `帮助`） | 查看常用命令。用 `--` 分隔包含标志的任务原文 |
| `/handoff brief [--json]`（或 `交接`） | 查看下一步、依赖、验收、合入、回滚和公共板摘录。只读，不推进已读位置 |
| `/handoff memory`（或 `记忆`） | 在项目记忆和协作均启用时，预览可人工复核的记忆草稿 |
| `/handoff pause`（或 `暂停`） | 暂停当前所有协作任务与工作成员 |
| `/handoff resume [补充说明]`（或 `继续 [说明]`） | 续接原有任务和工作树。自动带入简报，将补充指示留在公共板 |
| `/handoff cancel`（或 `终止` / `取消`） | 终止本次协作、销毁所有子会话并清理临时 Git 工作树与影子集成树 |
| `/handoff land <成员>`（或 `合入 <成员>`） | 经影子集成树验证（开启时）后将指定成员的 Git 工作树改动事务型合入主工作树 |
| `/handoff unland <landId>`（或 `rollback` / `撤销合入` / `回滚合入`） | 精确撤销单笔已记录的事务型合入，不误伤其他已合入成员的文件 |
| `/handoff export`（或 `导出`） | 导出包含任务计划、Token/KV 缓存统计、已合入文件与关键公共板里程碑的简体中文 Markdown 交接报告 |

> **提示：** 以上全部命令与子命令同样适用于 **`/swarm ...`**（两者共用同一 `commandHandler` 与输入提示）。

---

## 4. `cordis.patch.yml` 配置参考

插件默认 [`cordis.patch.yml`](../dsh-swarm/cordis.patch.yml) 为极简空配置 `config: {}`。你可以在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml`（或全局 `$DSH_HOME/cordis.patch.yml`）中按 `id: dsh-swarm` 覆盖参数。

在同一个 `config` 块中提供已有和新增配置。`featureOptions.handoff` 可提前写入。由功能中心管理启停，参数不会自动安装或授权模块。

```yaml
- id: dsh-swarm
  config:
    featureOptions:
      handoff:
        maxActiveWorkers: 3
```

`featureOptions.handoff` 中的同名参数优先于原有平铺配置。原有协作参数也可继续平铺，如下所示。

```yaml
- id: dsh-swarm
  name: dsh-swarm
  config:
    workerModel: deepseek-chat        # 可选：常规 worker 切片性价比模型（真三档路由）
    workerProvider: deepseek          # 可选：worker 档位提供商
    workerReasoningEffort: low        # 可选：worker 档位推理强度
    boostProvider: deepseek           # 可选：boost 档位模型提供商（省略时沿用根会话提供商）
    boostModel: deepseek-reasoner     # 可选：模型 ID，或直接写 "<provider>/<model>"
    boostReasoningEffort: high        # 可选：boost 档位推理强度（如 "high"）
    fallbackChain:                    # 可选：429/5xx 容灾有序备选模型列表
      - deepseek/deepseek-chat
    maxActiveWorkers: 4               # 同时活跃运行的 worker 回合上限（1–16，默认 4）
    defaultWorkspace: tree            # 默认工作区隔离模式：tree（Git 工作树）| inherit（共享目录 + ownedPaths 守卫）
    watchdogIntervalMs: 30000         # 零 token 宿主看门狗检查周期（毫秒，>=2000，默认 30000）
    idleEvictMs: 300000               # 安静休眠 worker 空闲回收时间（毫秒，>=10000，默认 300000）
    stallTimeoutMs: 120000            # 全员停滞判定阈值，超期提醒协调者（毫秒，>=5000，默认 120000）
    workerSilenceTimeoutMs: 180000    # 静默 working 成员活性超时阈值（毫秒，>=5000，默认 180000）
    workerSoftHeartbeatSteps: 20      # 单次唤醒窗口软心跳步数提示（>=1，默认 20）
    maxWorkerSteps: 25                # 单次唤醒窗口硬步数上限（>=1，默认 25）
    maxSwarmTokens: 0                 # 可选：全蜂群计费 Token 总上限（0 = 不限）
    maxEstimatedCostUsd: 0            # 可选：估算费用美元上限（0 = 不限）
    verifyCommand: auto               # 可选：影子集成验证命令（'auto' 或显式 shell 命令）
    shadowIntegration: true           # 合入主树前先在影子集成树中验证
    autoAdvanceDag: true              # 自动推进 Teamwork 计划 DAG 状态并唤醒下游就绪任务
    approvalTimeoutMs: 60000          # Web 端 60s 审批横幅倒计时，超时自动 deny（>=1000，默认 60000）
    costPerMillionInputUsd: 0.28      # 未命中缓存输入单价（美元 / 1M Token）
    costPerMillionCachedInputUsd: 0.028 # 命中缓存输入单价（美元 / 1M Token）
    costPerMillionOutputUsd: 0.42     # 输出单价（美元 / 1M Token）
    boostCostMultiplier: 3.0          # Boost 档位费用倍率
```

### 字段明细

| 配置键 | 类型 / 范围 | 默认值 | 说明 |
|---|---|---|---|
| `workerModel` | `string`（可选） | *未设置* | 常规 `worker` 切片性价比模型（真三档路由） |
| `workerProvider` | `string`（可选） | *根会话提供商* | `workerModel` 省略 `<provider>/` 前缀时的提供商 ID |
| `workerReasoningEffort` | `string`（可选） | *未设置* | `worker` 档位推理强度 |
| `boostModel` | `string`（可选） | *未设置* | `tier: 'boost'` 档位模型（支持 `"<provider>/<model>"` 或裸模型 ID），用于 `verifier`、`critic` 及升档重试的 worker |
| `boostProvider` | `string`（可选） | *根会话提供商* | 当 `boostModel` 未带 `<provider>/` 前缀时使用的提供商 ID |
| `boostReasoningEffort` | `string`（可选） | *未设置* | `boost` 档位传给模型路由器的推理强度标识（如 `"high"`） |
| `fallbackChain` | `string[]`（可选） | *未设置* | 429/5xx `{ prepend: true }` 故障转移有序备选模型列表 |
| `maxActiveWorkers` | `integer` (`1..16`) | `4` | 最大并发执行回合数；超出部分自动进入 FIFO 队列排队 |
| `defaultWorkspace` | `'tree' \| 'inherit'` | `'tree'` | 新建 worker 的默认隔离模式；非 Git 目录或无 `HEAD` 时会自动降级为 `'inherit'` |
| `watchdogIntervalMs` | `integer` (`>= 2000`) | `30000` | 宿主侧零 token 停滞看门狗扫描间隔（毫秒） |
| `idleEvictMs` | `integer` (`>= 10000`) | `300000` | 处于安静等待状态的 worker 空闲驱逐阈值（毫秒） |
| `stallTimeoutMs` | `integer` (`>= 5000`) | `120000` | 无活动停滞告警阈值（毫秒），触发看门狗提醒协调者 |
| `workerSilenceTimeoutMs` | `integer` (`>= 5000`) | `180000` | 静默 `working` 成员活性超时阈值（毫秒） |
| `workerSoftHeartbeatSteps` | `integer` (`>= 1`) | `20` | 单次唤醒窗口内的软心跳步数提示 |
| `maxWorkerSteps` | `integer` (`>= 1`) | `25` | 单次唤醒窗口内的硬步数上限 |
| `maxSwarmTokens` | `integer` (`>= 0`) | `0` | 全蜂群计费 Token 上限（`0` = 不限；80% 预警、100% 熔断暂停） |
| `maxEstimatedCostUsd` | `number` (`>= 0`) | `0` | 全蜂群估算美元成本上限（`0` = 不限） |
| `verifyCommand` | `string`（可选） | *未设置* | 影子集成树验证命令（`'auto'` 或显式命令） |
| `shadowIntegration` | `boolean` | `true` | 合入 `rootCwd` 前是否启用影子集成树验证队列 |
| `autoAdvanceDag` | `boolean` | `true` | 是否自动推进 Teamwork DAG 任务状态并唤醒下游就绪任务 |
| `approvalTimeoutMs` | `integer` (`>= 1000`) | `60000` | Web 交互审批倒计时，超时自动 fail-closed `'deny'`（毫秒） |
| `costPerMillionInputUsd` | `number` (`>= 0`) | `0.28` | 未命中缓存输入估算单价（美元 / 1M Token） |
| `costPerMillionCachedInputUsd` | `number` (`>= 0`) | `0.028` | 命中缓存输入估算单价（美元 / 1M Token） |
| `costPerMillionOutputUsd` | `number` (`>= 0`) | `0.42` | 输出估算单价（美元 / 1M Token） |
| `boostCostMultiplier` | `number` (`>= 0`) | `3.0` | `boost` 档位估算费用倍率 |
| `activePreset` | `string`（可选） | *未设置* | 当前激活的路由预设 ID（`balanced`、`heterogeneous`、`failover`、`economy` 或自定义） |
| `routingPresets` | `RoutingPreset[]`（可选） | *未设置* | 与 `BUILTIN_ROUTING_PRESETS` 合并的自定义路由预设（支持 `roleAgents`） |
| `modelAllowlist` | `string[]`（可选） | *未设置* | 限制自动路由与故障转移目标模型的白名单 |
| `circuitBreakerThreshold` | `integer` (`>= 1`) | `2` | 触发路由熔断器断开前的连续失败次数 |
| `circuitBreakerCooldownMs` | `integer` (`>= 5000`) | `60000` | 熔断后进入 `half_open` 单探针恢复前的冷却时间（毫秒） |
| `providerPricing` | `Record<string, ProviderTariff>`（可选） | *未设置* | 实时 Token 与账本核算使用的分提供商 / 分模型单价覆盖 |
| `externalAgentsEnabled` | `boolean` | `true` | 是否启用外部 CLI/ACP 执行器派发（`claude`、`codex`、`wsl:claude`、`wsl:codex`；内置 `wsl:dsh` 始终放行） |
| `wslEnabled` | `boolean` | `true` | 是否启用 `wsl:*` 代理及 `/mnt/<drive>` 工作树的 WSL2 桥接执行 |
| `defaultAgentEnv` | `'auto' \| 'wsl' \| 'host'` | `'auto'` | 内置 `dsh` 工蜂默认执行环境（`'auto'` 优先经零密钥 `wsl-llm-bridge` 走 WSL2 ext4，不可用时回退宿主；`'host'` / 显式 `host:dsh` 强制 Windows 宿主） |
| `wslDistro` | `string` | `'Ubuntu-24.04'` | 默认 WSL2 发行版名称（经 `SAFE_WSL_DISTRO_RE` 严格校验） |
| `pwsh7Path` | `string`（可选） | *未设置* | 便携版 `pwsh.exe` 显式路径覆盖（如 `env/win/pwsh/pwsh.exe`） |
| `requirePwsh7` | `boolean` | `false` | Windows 沙盒命令缺少 PowerShell 7.4+ 时是否快速失败 |
| `minFreeMemMb` | `integer` (`>= 128`) | `512` | `SystemLoadMonitor` 执行的最小可用系统内存阈值（MB） |
| `autoDispatchMode` | `'off' \| 'suggest' \| 'auto'` | `'suggest'` | 零 Token 回合前自动分诊模式（`'suggest'` 弹一键 Choice Card；`'auto'` 自动启蜂群 / 小任务降级单代理） |
| `autoDispatchThreshold` | `integer` (`0..100`) | `60` | 触发 Swarm 建议或自动启动的确定性评分阈值 |
| `autoEscalationEnabled` | `boolean` | `true` | 是否在非蜂群根会话开启去重动态升级 Choice Card（`autoesc-*`，15 分钟冷却） |
| `autoEscalationContextTokens` | `integer` (`>= 0`) | `60000` | 触发动态升级建议的单代理上下文 Token 阈值 |
| `autoEscalationTestFailures` | `integer` (`>= 1`) | `2` | 同一测试/构建命令连续失败触发升级建议的次数阈值 |

---

## 5. 项目记忆和 LLMnotBook

[项目记忆模块](../lingshu-memory/README.zh.md)独立运行。用 `/lingshu memory` 检查主会话能否直接查看历史。Web 中安装可选的 LLMnotBook 0.6.0 后，在「项目笔记本」核对当前项目、提供方、模型和来源，按需授予只读访问。工具可见和授权有效是两件事。

- 在 **灵枢 · PTC** 中，普通 SDK 调用放在 `run_code` 内。主会话单独直接调用 `notebook_recall`。嵌套程序和成员会话无法检索。无入口时使用当前项目、用户要求和已核实的公共板记录。
- 返回摘录时核对原文、冲突与适用条件。协作记录只追加一次查证的状态、数量、标志和时间。DSH 聊天历史本身可能保留工具原文。
- 在 Handoff 中使用 `/handoff memory` 或打开「AI 交接简报 → 记忆草稿」。核对主树、回滚和未完成任务后，再手动把选定资料交给笔记本。灵枢不会自动写入或修改授权。上游的自动归档默认关闭。

[查证、收录与隐私说明](../../docs/project-memory.zh.md) · [技能中的处理规则](skills/lingshu-handoff/references/memory.md)

---

## 6. 作用域 4 工具契约（LLM 极简工具面 vs 人类专属逃生阀）

为最大限度压缩固定上下文开销（`Compact-3k` 峰值 Token 较单代理 `-33.8%`，`Std-12k` 达 `-60.4%`），LLM 可见工具面进行了极致瘦身，同时 **100% 保留全部 29 个 Web UI RPC 与 `/handoff` 斜杠命令**（由 `test/unit.test.ts` 中的 Schema 预算门禁永久锁死）：

- **协调者 `swarm`（JSON Schema `<= 2,200 chars`）：** 9 个 action（`brief | title | plan | add | land | model | kill | status | models`）、15 个参数（`force?: boolean` 用于强制终止含未合入改动的成员）。激活期间自动禁配已解除武装的 `create_goal`/`update_goal`/`get_goal`，保留 `ask_user_question` 与仅限根协调者的 `notebook_recall`。
- **Worker / Verifier / Critic `swarm`（JSON Schema `<= 1,400 chars`）：** 7 个 action（进一步移出 `title`/`plan`）、13 个参数（进一步省略 `title`/`planItems`）。
- **已移至人类专属 RPC / 斜杠命令的能力：** `unland` / `landId`（`/handoff 撤销合入 <landId>` + `rollbackLand` RPC）、`includeFiles` / `skipVerify`（`LandDiffModal` + `landWorker` RPC）、`replaceAll`（LLM `plan` 固定按 `id` 增量 upsert）、`contextMode`（跨模型 `verifier`/`critic` 由内核自动注入 `'diff'`）、`discardUnlanded`（收口为 `force?: boolean`）及 `post_message.channel`（LLM 固定发至 `main`，RPC 保留 `channel`）。

| 工具 | 核心 LLM 参数 | 说明 |
|---|---|---|
| `swarm` | `action`（协调者 `9` 项 / worker `7` 项）、`name`、`role`、`brief`、`workspace`、`ownedPaths`、`fork`、`agent?`、`tier`、`model`、`n`、`tasks`、`reason`、`force?`、`title?`（协调者）、`planItems?`（协调者） | 管理花名册（含 `dsh`/`host:dsh`/`wsl:dsh`/`claude`/`codex`/`wsl:*`）、增量 `plan` upsert、原子影子验证合入 `land`（多树批合入用 `name: "all"` 或 `"w1,w2"`）、热切模型或未合入保护 `kill`（`force: true` 放弃未合入改动） |
| `post_message` | `text`, `tag?`, `meta?` | 向 `main` 公共板追加 `#seq` 消息，自动解析 `@mentions`、leading 标签及 `Screenshot:` 路径并唤醒目标同伴（`isConcurrencySafe: false`） |
| `read_board` | `since?`, `limit?=20`, `seqs?`, `status?` | 增量拉取（`since`）、定点提取（`seqs`）或查看花名册与任务摘要（`status: true`）（`isConcurrencySafe: true`） |
| `swarm_wait` | `since?`, `mentions_only?=true` | 原子检查是否有 `seq > effectiveSince` 的未读消息（`since` 可选且由内核强制钳制为 `<= deliveredCursor`）；若无则零 token 休眠 |

---

## 7. Web 面板

在「灵枢 → 蜂群协作」中打开协作面板。总览显示任务、待确认问题、最近证据和简报。成员页可核对执行环境、工作树和待合入内容。公共板保留消息序号，便于回查原文。预览与复制不会改变任务状态。若启用了项目记忆，总览还可预览记忆草稿。

## 8. Headless

从解压后的发行包目录运行。首次启用前确认来源并停止使用该配置的进程。

```sh
dsh plugin --profile headless add ./dsh-swarm-0.3.0.tgz
node stage-modules.mjs --profile headless --trust-and-enable handoff
dsh --profile headless --patch ./headless-ptc.patch.yml "/handoff --fast Check the pagination boundary"
```

## 9. 常见问题与排障

| 现象 | 原因与解决办法 |
|---|---|
| `dsh: skipping profile bundle "dsh-swarm"` 或版本不兼容 | 检查 `dsh --version` 是否满足 `engines.dsh`（`>=0.3.0-rc.0 <0.4.0`），并确认已先执行 `npm run build` 生成 `lib/`。 |
| 报错 `禁止切换根协调者模型` | 设计保护行为：根协调者必须保持默认模型以保住 `LLMnotBook` 授权。请对 worker/verifier/critic 调用 `swarm{action:"model", name:"<worker>", tier:"boost"}`。 |
| Worker 没有走 Git 工作树，而是显示「共享工作区」 | 当前目录不是 Git 仓库、尚无提交（`HEAD`），或 `git worktree add` 失败。`dsh-swarm` 已自动降级到 `inherit` + `ownedPaths` 写范围守卫；提交一次初始 commit 后新建任务即可启用 `tree`。 |
| 合入主树提示冲突（`合入冲突`） | 工作树不会被删除，改动仍安全保留在 `.dsh-swarm/worktrees/<name>` 中。可先对比或解决主工作树上的重叠修改，再重新执行 `/handoff land <name>` 或点击面板 **预览并合入**。 |
| Windows 报 `EBUSY` / `EPERM` 无法清理工作树 | 通常是子进程仍持有文件句柄。确保先通过 `/handoff cancel` 或面板 **终止** 让 `whenIdle()` 结算并销毁会话（插件会先卸载 `node_modules` Junction 再删除目录）。 |
| 崩盘重启后协作变成「已暂停」 | 预期安全行为：`agent/created (source === 'resume')` 会将重启前处于 `working`/`waiting` 的成员安全归位为 `stopped` 并置为 `paused`。执行 `/handoff resume` 或点击 **继续** 即可恢复。 |
| 在 WSL 下 `dsh-wsl.ps1` 报 `HCS_E_SERVICE_NOT_AVAILABLE` | 全新 Windows 宿主机尚未重启启用 WSL2 虚拟化特性。参见 [`env/wsl/README.zh.md`](../../env/wsl/README.zh.md) 启用并重启后再运行 `.\scripts\dsh-wsl.ps1 -CheckOnly` 和 `-Setup`。 |
| `install-dsh-swarm-wsl.sh` 在 `/mnt/<drive>` 提示 `win32-x64` `esbuild` | 请复用 Windows 构建的 `lib/` 并传入 `--skip-build`，或将仓库克隆至 WSL 原生 ext4 后执行 `npm install --no-package-lock --legacy-peer-deps` 再原生构建。 |
| `dev-web-win.ps1` 找不到 `esbuild` | 在 `packages/dsh-swarm` 内安装开发依赖后重试（使用隔离 Node/npm，或在已配置环境下执行 `npm install`），然后重跑 `.\scripts\dev-web-win.ps1`。 |
