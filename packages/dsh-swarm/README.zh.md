# `dsh-swarm` 用户手册（简体中文）

> 面向 `@deepseek-ai/dsh`（`>=0.3.0-rc.0 <0.4.0`，Node `^24.22.3 || >=26.13.1`）的四大支柱自主多智能体协作插件：
> **`Git Tree` + `唤醒 (Wakeup)` + `公共板 (Public Board)` + `LLMnotBook` 根协调者兼容**。

[English Manual](README.md) · [返回仓库首页](../../README.zh.md)

---

## 用 AI 代理安装（Install with an AI Agent）

如果你平时使用 **Claude Code、Cursor、Codex、Antigravity 或 DSH**，直接把下面这句话发给你的 AI 助手即可开装：

> **给用户的一句话复制提示词：**
> “请阅读 `https://github.com/TanPowasd/Lingshu-swarm`（`packages/dsh-swarm/README.zh.md` 的「用 AI 代理安装」），先检查我的系统、Node 与 `dsh` 版本，再询问我是安装到现有 `~/.dsh` 还是隔离沙盒；得到确认后再安装 `dsh-swarm`、跑完自检清单，并确认零残留进程。”

### 给 AI 代理的确定性安装 SOP

1. **环境预检（只读）：** 核对 `engines.node`（`^24.22.3 || >=26.13.1`）、`engines.dsh`（`>=0.3.0-rc.0 <0.4.0`）、`git` 以及 `~/.dsh` 是否存在：
   - Windows（兼容 PowerShell 5.1+ — 使用 `;`，禁用 `&&`）：`node -v; git --version; Get-Command dsh -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source; if (Get-Command dsh -ErrorAction SilentlyContinue) { dsh --version }; Test-Path "$env:USERPROFILE\.dsh"`
   - WSL2 / Linux：`node -v; git --version; command -v dsh && dsh --version || echo "dsh: not found"; test -d "$HOME/.dsh" && echo "~/.dsh: exists" || echo "~/.dsh: absent"`
2. **先询问再改动 `~/.dsh`：** 让用户选择 **路径 A**（安装到现有宿主 `~/.dsh/profiles/<profile>`；若为 `desktop` 需先完全退出客户端）或 **路径 B**（零污染隔离沙盒：`env/win/` 或 `~/.lingshu-swarm-clean/`）。
3. **执行已验证路径（全真实参数）：**
   - **路径 A1 — GitHub Release `.tgz`（免克隆）：** 从 [GitHub Releases（`latest`）](https://github.com/TanPowasd/Lingshu-swarm/releases/latest) 下载 `.tgz`，用 `sha256sum` / `Get-FileHash` 与 `gh release view "$TAG" --repo TanPowasd/Lingshu-swarm --json assets` 返回的 `.digest` 实时比对（勿把包自身哈希硬编码进包内文档），一致后执行 `dsh plugin --profile web add <tgz路径>`。
   - **路径 A2 — 克隆仓库（`lib/` 已预构建）：** 在仓库根目录优先先跑 `-DryRun` / `--dry-run`，配合 `-SkipBuild` / `--skip-build` 秒装。Windows：`.\scripts\install-dsh-swarm-win.ps1 -Target global -Profile web -SkipBuild`（仅在用户明确批准后加 `-Yes`）。WSL2/Linux（必须克隆至原生 ext4，严禁 `/mnt/c` 或 `/mnt/f`）：`bash scripts/install-dsh-swarm-wsl.sh --target global --profile web --skip-build`（非交互仅在用户批准后加 `--yes`）。也可直接执行 `dsh plugin --profile web add ./packages/dsh-swarm`（自动通过 `cordis.patch.yml` 挂载 `id: dsh-swarm`）。
   - **路径 B — 隔离沙盒：** Windows（全新克隆需先在 `env\win\` 就位 `node.exe` `v24.24.0` 与 `npm ci`）：`.\scripts\setup-pwsh7-win.ps1 -SkipIfPresent` -> `.\scripts\install-dsh-swarm-win.ps1 -Target sandbox -Profile web -SkipBuild -RequirePwsh7` -> `.\scripts\dev-web-win.ps1 -SkipBuild -RequirePwsh7 -NoOpen`。WSL2 原生 ext4（`~/Lingshu-swarm`）：`bash env/wsl/setup-wsl.sh`（或 `.\scripts\dsh-wsl.ps1 -Setup`）-> `bash scripts/install-dsh-swarm-wsl.sh --target sandbox --profile web --skip-build` -> `bash scripts/dev-web-wsl.sh --skip-build --no-open`。
4. **安装后强制自检：** 验证 `--dump-config` 包含 `id: dsh-swarm`（启用 `-RequirePwsh7` 时含 `pwsh-sandbox`）；从源码安装时确认 `lib/{index.js,protocol.js,client.js}` 存在；*（可选，在原生盘执行 `npm install --legacy-peer-deps` 后）* 运行 `npx vitest run test/unit.test.ts`（`52/52` 通过）；确认无残留后台 `dsh`/`node`/`pwsh` 进程。
5. **AI 避坑铁律：** 未经许可绝不碰 `~/.dsh`/`.agents`；Windows 避开 `&&`/`||` 与 PS 5.1 编码/引号陷阱；WSL2 严禁在 `/mnt/c` 或 `/mnt/f` 安装 Linux `node_modules` 或跑 worktree；严禁混用 Windows 与 Linux `node_modules`。完整可复制脚本片段见 [`README.zh.md`](../../README.zh.md)。

---

## 1. 核心特性一览

- **极简 4 工具作用域挂载：** `swarm`、`post_message`、`read_board`、`swarm_wait`（均为 `host: 'independent'`），**仅在活跃 `/handoff` 的协调者与 worker 作用域内注册**，普通会话承受零提示词与工具 Schema 开销。
- **双平面内核与零轮询实时 Web UI：** 紧凑耐久账本（`plugin:dsh-swarm/board`、`roster`、`delta`，全部 `ignorable: true`）配合双投影（面向活动岛的 ~200B `dshSwarmSummary` 与完整 `dshSwarm`）及纯内存 `LiveTelemetryHub`，经鉴权 SSE（`GET /api/dsh-swarm/events`）实时推送，零 JSONL 膨胀。
- **事务型 Git Tree 与影子集成树验证队列：** 使用 `git stash create` 无副作用快照脏改动，强制双托管根 `SEC-4` 牢笼（WSL `/mnt/*` 自动切原生 ext4 `nativeWtRoot`，Windows 复用固定槽位池），链接子包 `node_modules`（深度 `<= 2`）前校验平台兼容性，通过临时 `GIT_INDEX_FILE` 实现只读 `previewLand`，在 `.dsh-swarm/integration` 中以脱敏环境执行 `shadowIntegration` 验证全绿后原子落盘 `rootCwd`，并支持单笔 `rollbackLand`（`.dsh-swarm/rollbacks/<landId>/`）。
- **OS 级硬只读角色与 60s 交互审批：** `verifier`/`critic` 写入 `sandbox/mode: 'read-only'`；Web 端 worker 将 `approval/request`（`{ prepend: true }`）桥接至顶部 60s 倒计时审批横幅（超时或 Headless 自动 fail-closed `'deny'`）。
- **零 token 休眠、内核游标钳制与真三档路由：** `swarm_wait` 将 `since` 钳制至内核已投递游标（消除漏唤醒），移除 Worker 动态 `dsh-swarm:state`（运行期 `<system-reminder>` 归 0），补裁 `get_goal`/`workflow`/`team_task_*`，支持 `workerModel` / 默认 / `boostModel` + `fallbackChain`（`{ prepend: true }` 429/5xx 容灾），并内置 20 步软心跳、25 步硬上限、3 次振荡检测及 Token/USD 预算熔断器。

### 模块化微内核架构（Phase E）

`packages/dsh-swarm/src/` 基于零循环依赖微内核构建（`src/index.ts` `129L`、`14` 个向后兼容薄根门面 `7L–16L`、`115` 个后端 `.ts` 文件 `<= 646L`、`11` 个 UI 文件；完整 DAG 见 [`docs/dsh-swarm-architecture.zh.md`](../../docs/dsh-swarm-architecture.zh.md) §0）：

- **`src/kernel/`：** `SwarmKernel`（拓扑启动、`ServiceToken<T>` 依赖注入、逆序 `dispose()`）、`DshHookGateway`（纳管全部 `15` 个 `DSH_MANAGED_EVENTS` 的唯一 Cordis Hook 网关，按 `guard -> policy -> bridge -> telemetry` 排布并支持 `disposeScope()`）、`ActionRegistry`（统一鉴权 + Zod 校验 + `SwarmActionError`，支撑全部 **`29`** 个 RPC/工具/命令）以及 `SwarmEventBus`（`20` 个强类型事件 + `4` 个瀑布流）。
- **`src/protocol/*` 与 `src/modules/*`（`L0`–`L4` 共 `12` 个 DAG 模块）：** `proc`（唯一 OS 原语出口：`pwsh 7`、`wsl.exe`、`taskkill`、环境脱敏）、`prompt`、`store-board`、`router`、`workspace`、`runners`（含零密钥 stdio 隧道回环 `wsl-llm-bridge.ts`）、`telemetry-sse`、`shadow-verify`（含 `batch.ts` 多树联合原子 `verifyAndLandBatch`）、`human-loop`、**`auto-dispatch`**（`scorer.ts`、`escalation.ts`、`index.ts` — `< 5ms` 零 Token 评分、默认 `suggest` Choice Card、`auto` 小任务降级与单代理动态升级）、`orchestrator` 以及 `src/adapter/`（`api-adapters`，含解耦单飞 `waitForInitialWslProbe`）。
- **扩展方式：** 编写实现 `{ id, dependsOn, setup(kctx) }` 的 `SwarmModule` 注册到 `SwarmKernel`，通过 `createServiceToken<T>(...)` 暴露服务，经 `kctx.hooks.on(..., { phase, scope })` 订阅生命周期，经 `kctx.actions.define(...)` 注册统一动作。全部 `4` 项架构红线已固化于 `test/unit.test.ts`（**双端 `9/9` 套件、`148/148` 用例**，Windows `147.39s`、WSL2 ext4 `29.58s`）。`muyusvip / deepseek-v4.1-flash` 真机 A/B 与 `auto-dispatch` 实测见 [`docs/env-verification-report.zh.md`](../../docs/env-verification-report.zh.md) §6.5–§6.6。

---

## 2. 安装与构建

### 构建插件产物

```bash
cd packages/dsh-swarm
npm run build   # esbuild 生成 lib/protocol.js、lib/index.js、lib/client.js
npm run check   # TypeScript 类型检查 (tsc --noEmit)
npm test        # Vitest 单元测试
```

### 安装到隔离沙盒（推荐默认）

```powershell
# Windows（写入 env\win\sandbox-home\.dsh\profiles\web，不碰真实 ~/.dsh）
.\scripts\install-dsh-swarm-win.ps1

# 或一键构建 + 安装 + 启动浏览器 Web UI
.\scripts\dev-web-win.ps1
```

```bash
# WSL / Linux（写入 ~/.lingshu-swarm-clean/sandbox-home/.dsh/profiles/web）
bash scripts/install-dsh-swarm-wsl.sh --skip-build   # /mnt/<drive> 目录复用预构建 lib/

# 或一键构建 + 安装 + 启动隔离 WSL2 Web UI
bash scripts/dev-web-wsl.sh --skip-build
```

### 安装到真实全局 profile（显式 opt-in）

```powershell
# Windows
.\scripts\install-dsh-swarm-win.ps1 -Target global -Profile web
# 卸载：dsh plugin --profile web remove dsh-swarm
```

```bash
# WSL / Linux
bash scripts/install-dsh-swarm-wsl.sh --target global --profile web
# 卸载：dsh plugin --profile web remove dsh-swarm
```

---

## 3. `/handoff` 与 `/swarm` 命令参考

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
| `/handoff pause`（或 `暂停`） | 暂停当前所有协作任务与工作成员 |
| `/handoff resume [补充说明]`（或 `继续 [说明]`） | 恢复已暂停的协作，并可附带新的用户指令唤醒协调者 |
| `/handoff cancel`（或 `终止` / `取消`） | 终止本次协作、销毁所有子会话并清理临时 Git 工作树与影子集成树 |
| `/handoff land <成员>`（或 `合入 <成员>`） | 经影子集成树验证（开启时）后将指定成员的 Git 工作树改动事务型合入主工作树 |
| `/handoff unland <landId>`（或 `rollback` / `撤销合入` / `回滚合入`） | 精确撤销单笔已记录的事务型合入，不误伤其他已合入成员的文件 |
| `/handoff export`（或 `导出`） | 导出包含任务计划、Token/KV 缓存统计、已合入文件与关键公共板里程碑的简体中文 Markdown 交接报告 |

> **提示：** 以上全部命令与子命令同样适用于 **`/swarm ...`**（两者共用同一 `commandHandler` 与输入提示）。

---

## 4. `cordis.patch.yml` 配置参考

插件默认 [`cordis.patch.yml`](cordis.patch.yml) 为极简空配置 `config: {}`。你可以在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml`（或全局 `$DSH_HOME/cordis.patch.yml`）中按 `id: dsh-swarm` 覆盖参数。

> **注意：** Cordis 补丁对同 `id` 行的 `config` 是**整体替换**而非深合并，覆盖时请把需要自定义的所有字段写在同一份 `config` 对象内。

所有字段在宿主端均通过 Schemastery `.volatile()` 声明，支持热更新配置：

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

## 5. 与 `LLMnotBook` 协同部署最佳实践

`dsh-swarm` 原生兼容 [`TanPowasd/LLMnotBook@0.6.0`](https://github.com/TanPowasd/LLMnotBook) —— 两者职责完全互补，**无需魔改任何一方**：

- **公共板（Public Board）** = 热态、单次运行内的协同流（谁负责什么、唤醒 `@verifier`、`#14 [done]`）。
- **`LLMnotBook`** = 冷态、跨会话的长期已验证记忆（历史决策、`replaces`/`conflicts`、`@recent` 进度、精确引用）。

### 为什么根协调者必须固定在默认模型，而 `boost` 只给 Worker / Verifier？

`LLMnotBook@0.6.0` 有三条源码级约束（详见 [`docs/four-pillar-advisory.zh.md`](../../docs/four-pillar-advisory.zh.md)）：
1. **按 `cwd` SHA-256 隔离项目：** 在 `.dsh-swarm/worktrees/<name>` 启动的 worker 会落到未配置的空哈希目录 —— 它既读不到主仓库笔记本，也不会写入噪音或争抢 `writer.lock`。
2. **禁止子会话调用 `notebook_recall`：** 任何 `origin: 'side'` 或带 `parentSession` 的 worker 调用都会返回 `unavailable`。
3. **动态换模型会吊销召回授权：** 根协调者若切换模型（例如切到 `boost` 或触发 429 转移），`LLMnotBook` 会立即吊销 `notebook_recall` 权限，直到用户在侧边栏重新授权。

因此 **`dsh-swarm` 硬性禁止对 `coordinator` 调用 `swarm{action:"model"}`**，并采用以下标准工作流：
1. 在同一个 `dsh` profile（如 `web`）同时安装 `dsh-swarm` 与 `LLMnotBook`。
2. **根协调者**运行在主仓库 `cwd` 并固定在你已授权的默认模型上。启动 `/handoff` 时，协调者先调用 `notebook_recall` 检索 `@recent` 与历史决策，将精确引用贴进公共板简报。
3. **Worker / Verifier / Critic** 按需切换到 `config.boostModel`（`tier: "boost"`），在隔离 worktree 中完成实现与对抗验收。
4. 验收并 `land` 合入主工作树后，协调者在根会话输出最终中文总结 —— `LLMnotBook` 会在主 `cwd` 下自然归档，形成闭环。

> **注意：** 在 `dsh headless` 下，`LLMnotBook@0.6.0` 因顶层强依赖 `connection`/`webServer` 会处于休眠状态；`dsh-swarm` 会自动检测 `notebook_recall` 是否存在并干净跳过。

---

## 6. 作用域 4 工具契约（LLM 极简工具面 vs 人类专属逃生阀）

为最大限度压缩固定上下文开销（`Compact-3k` 峰值 Token 较单代理 `-33.8%`，`Std-12k` 达 `-60.4%`），LLM 可见工具面进行了极致瘦身，同时 **100% 保留全部 29 个 Web UI RPC 与 `/handoff` 斜杠命令**（由 `test/unit.test.ts` 中的 Schema 预算门禁永久锁死）：

- **协调者 `swarm`（JSON Schema `<= 2,200 chars`）：** 8 个 action（`title | plan | add | land | model | kill | status | models`）、15 个参数（`force?: boolean` 用于强制终止含未合入改动的成员）。激活期间自动禁配已解除武装的 `create_goal`/`update_goal`/`get_goal`，保留 `ask_user_question` 与仅限根协调者的 `notebook_recall`。
- **Worker / Verifier / Critic `swarm`（JSON Schema `<= 1,400 chars`）：** 6 个 action（进一步移出 `title`/`plan`）、13 个参数（进一步省略 `title`/`planItems`）。
- **已移至人类专属 RPC / 斜杠命令的能力：** `unland` / `landId`（`/handoff 撤销合入 <landId>` + `rollbackLand` RPC）、`includeFiles` / `skipVerify`（`LandDiffModal` + `landWorker` RPC）、`replaceAll`（LLM `plan` 固定按 `id` 增量 upsert）、`contextMode`（跨模型 `verifier`/`critic` 由内核自动注入 `'diff'`）、`discardUnlanded`（收口为 `force?: boolean`）及 `post_message.channel`（LLM 固定发至 `main`，RPC 保留 `channel`）。

| 工具 | 核心 LLM 参数 | 说明 |
|---|---|---|
| `swarm` | `action`（协调者 `8` 项 / worker `6` 项）、`name`、`role`、`brief`、`workspace`、`ownedPaths`、`fork`、`agent?`、`tier`、`model`、`n`、`tasks`、`reason`、`force?`、`title?`（协调者）、`planItems?`（协调者） | 管理花名册（含 `dsh`/`host:dsh`/`wsl:dsh`/`claude`/`codex`/`wsl:*`）、增量 `plan` upsert、原子影子验证合入 `land`（多树批合入用 `name: "all"` 或 `"w1,w2"`）、热切模型或未合入保护 `kill`（`force: true` 放弃未合入改动） |
| `post_message` | `text`, `tag?`, `meta?` | 向 `main` 公共板追加 `#seq` 消息，自动解析 `@mentions`、leading 标签及 `Screenshot:` 路径并唤醒目标同伴（`isConcurrencySafe: false`） |
| `read_board` | `since?`, `limit?=20`, `seqs?`, `status?` | 增量拉取（`since`）、定点提取（`seqs`）或查看花名册与任务摘要（`status: true`）（`isConcurrencySafe: true`） |
| `swarm_wait` | `since?`, `mentions_only?=true` | 原子检查是否有 `seq > effectiveSince` 的未读消息（`since` 可选且由内核强制钳制为 `<= deliveredCursor`）；若无则零 token 休眠 |

---

## 7. Web UI 使用指南（1:1 Google Antigravity 原生风格）

安装到 `web` profile 后（可通过 `.\scripts\dev-web-win.ps1` 或 `bash scripts/dev-web-wsl.sh` 一键打开），插件提供 1:1 复刻 **Google Antigravity 原生 `swarm_board`** 的深/浅双色中文界面，内置纯 SVG **`22×18` `PixelBee`** 像素蜜蜂引擎（`sw-bee-svg`、确定性专属色相、`#1C1B22` 六角暗纹蜂王瓷砖，零 Canvas / 零外链资源；设计令牌见 [`docs/ui-design-system.zh.md`](../../docs/ui-design-system.zh.md)）：

1. **入口与原生集成面（极简低铬 + 渐进式披露）：**
   - 会话顶部操作栏点击六边形蜂群图标 **「蜂群协作」** 或执行 `/handoff <目标>` 即可打开右侧栏工作台（吸顶顶行仅保留状态呼吸点、`1` 个主 CTA + `···` 溢出菜单、底部 `2px` 进度发丝线与纯文本下划线 Tab）；
   - **单行 `34px` Composer Dock**（`conversation.input.dock`，`order: 20`）：自适应 `@container (max-width: 580px)` 胶囊并附像素蜜蜂标识，仅在当前会话有活跃协作时显示（`模式 · 状态 · 缓存% · 进度 · 阻塞` + `插话 / ▶ / 打开面板`），空闲对话零干扰；
   - **对话内联命令卡片**（`conversation.chat.commandview`，蜂王暗纹瓷砖）与浮动 **Activity Island**（`ctx.sessionPanelActivities`，`order: 240`）同步展示任务动态。
2. **右侧栏 4 标签页：**
   - **总览（Overview）：** 紧凑单行 **`TriageInbox`**（排除 `working` 成员与常规 DAG 等待；展示 `Codex · WSL` / `Claude` 待合入项）、Story-First **Goal Hero** 目标卡与皇冠蜂王瓷砖、多段式 SVG 进度圆环（`2 / 5`）、嵌入式实时 `previewOnly` 六边形蜂巢（`查看完整蜂巢 →`）、默认折叠的单行 **`Token · KV 缓存`** 摘要条（预算 `>= 80%` 自动展开）、带 `1x` 像素蜜蜂负责人胶囊的 Threads 风格任务清单与 **`ScreenshotReel`**；
   - **消息板（Board）：** 渐进式 **`#channel` 频道条**（`全部频道 / #main / #ui`，仅 `#main` 时隐藏）、无边框扁平悬停消息行搭配 `32×28` 像素蜜蜂头像、`author → @收件人`、搜索框 + 折叠筛选药丸、**「加载更早消息」**分页、可点击 `#seq` 跳转与底部 **`Ctrl+Enter`**（macOS `Cmd+Enter`）插话栏；
   - **成员与工作树（Members）：** 支持搜索的花名册、左侧 `50×44` `2x` 高清像素蜜蜂瓷砖、运行时徽标（`Claude` / `Codex · WSL`）、默认 `hidden` 折叠已终止分组、每卡 `<= 2` 个高频主动作（**预览并合入** + **实时动态**），以及 8 项支持键盘与 `Esc` 关闭的 WAI-ARIA **`···` 溢出菜单**（**撤销此次合入**、**插话改向**、**驳回重做**、**升档 Boost**、**切换模型/路由**、**转交至 Agent**、**查看会话（只读）**、红色 **终止**）；
   - **依赖图与蜂巢（Hive & DAG）：** 内置 `HiveDagView`，呈现温暖平顶六边形蜂巢、金色中心蜂王、绿色周长完成进度环、六角内底边运行时徽标（`Claude` / `Codex·WSL`）、消息飞弧与 `⏮ / ◀ / ▶` + **`3px` 细轨回放器**，并支持 **依赖图 DAG** 与 **双视图** 切换。
   - **算力与环境侧滑抽屉（`● 算力与环境`）：** `min(100%, 460px)` 滑出抽屉，含 `3` 个标签页（**`模型路由`**、**`异构 Agent`**、**`执行底座`**）、`4` 张路由预设卡、实时探针与可选只读 **CC Switch SQLite 导入**。
3. **安全截图路由：** `/api/dsh-swarm/artifact?sessionId=<id>&path=<path>` 仅允许本机所有者（`auth: 'required'`）访问双托管根（`resolvedRootCwd | nativeWtRoot`）内的 `.png/.jpg/.jpeg/.webp/.svg` 图片（上限 `20 MiB`），强制 `realpathSync.native` 越狱拦截、`X-Content-Type-Options: nosniff` 与 SVG 严格 `CSP` 沙盒。
4. **实时遥测 SSE 路由与 29 个 `/dsh-swarm` RPC 端点：**
   - **SSE 实时流：** `GET /api/dsh-swarm/events?sessionId=<id>`（`auth: 'required'`、仅限所有者、`MAX_SSE_CONNECTIONS = 32`、订阅 `peer.signal` 吊销断流，建连即推 `"v":1` 快照并 500ms 节流合并，0 JSONL 写入；前端经共享遥测 store 在 `status` 为 `'active'`/`'paused'` 或存在非蜂群 `pendingQuestion` Choice Card 时建立连接）。
   - **直连 RPC（`POST /dsh-swarm/<method>`）：** `getState`、`getTelemetry`、`pause`、`resume`、`cancel`、`postHumanMessage`、`landWorker`、`landMember`、`previewLand`、`getFileDiff`、`rollbackLand`、`boostWorker`、`killWorker`、`killMember`、`steerWorker`、`rejectAndRetryWorker`、`resolveApproval`、`getBoardPage`、`exportReport`、`getEnvironment`、`applyRoutingPreset`、`probeRoutes`、`switchMemberModel`、`importCcSwitch`、`relayToWorker`、`answerQuestion`、`probeAgents`、`evaluateAutoDispatch`、`setAutoDispatchMode`。

---

## 8. Headless CLI 使用指南

`dsh-swarm` 将 `/dsh-swarm` RPC 放在可选的 `ctx.inject(['connection', 'webServer'], ...)` 中，因此在无浏览器的 `headless` profile 下同样完整可用。插件会通过 `agent/inbox/claimed` + `agent/pre-step` 拦截原始 `/handoff ...` 或 `/swarm ...` 消息并自动启动协调者。

```powershell
# Windows 隔离沙盒示例（需传入 API Key 时设置 LINGSHU_PASS_DEEPSEEK_ENV=1）
.\scripts\dsh-win.ps1 plugin --profile headless add .\packages\dsh-swarm

$env:LINGSHU_PASS_DEEPSEEK_ENV = '1'
.\scripts\dsh-win.ps1 headless "/handoff --fast 为 utils.ts 补充边界测试并跑通 vitest"
```

```bash
# WSL 隔离沙盒示例
bash scripts/dsh-wsl.sh plugin --profile headless add ./packages/dsh-swarm
LINGSHU_PASS_DEEPSEEK_ENV=1 bash scripts/dsh-wsl.sh headless "/handoff --team 拆分前后端契约并由 verifier 验收"
```

查看运行配置合成树时（零网络、无需 API Key）：

```powershell
.\scripts\dsh-win.ps1 web --dump-config
```

---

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
