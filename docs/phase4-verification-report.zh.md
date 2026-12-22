# Phase 4 验证报告：超精简四支柱 `dsh-swarm`（`0.1.0`）

> **双语对照说明：** 本文档为英文原版 [`docs/phase4-verification-report.md`](phase4-verification-report.md) 的 1:1 简体中文对照版。
>
> **最终裁决：** **通过（100% 全绿 — 29/29 Vitest 单元测试与 Cordis 集成测试全通过 + Windows 隔离真机 `dsh` Bundle/Headless/Web 实测通过 + 宿主环境零污染）。**

---

## 1. 执行摘要与包结构概览

`packages/dsh-swarm`（`dsh-swarm@0.1.0`）针对 `@deepseek-ai/dsh@0.3.0-rc.4` 完整实现了经拍板确认的超精简四支柱 `/handoff`（及 `/swarm` 对等别名）多智能体协作内核（`Git Tree` + `唤醒 (Wakeup)` + `公共板 (Public Board)` + `TanPowasd/LLMnotBook@0.6.0` 根会话兼容），有机融合了 Antigravity 的 **`swarm` + `boost` + `teamwork`** 三大协作模式与轻量 `grill-me` 需求澄清门控。

| 层级 | 文件清单 | 核心职责与已验证属性 |
|---|---|---|
| **清单与打包构建** | `package.json`, `cordis.patch.yml`, `scripts/build.mjs`, `locale/{zh,en}.json` | `dsh.manifestVersion: 1`、`dsh.bundle.patch: "./cordis.patch.yml"`（顶层 YAML 数组）、`dsh.client.platform: "web"`，使用隔离 `esbuild` 双端构建脚本产出服务端 ESM（`lib/index.js`, `lib/protocol.js`）与浏览器惰性 CJS（`lib/client.js`，封装 `window.__ModuleLoader__.load` 并内联注入 `dsh-swarm.css`）。 |
| **协议与持久化** | `src/protocol.ts`, `src/store.ts` | 零 Node 依赖的浏览器安全共享契约、Unicode/中日韩 `@mention` 与 `<prefix>-N` 分片组匹配器、Win/POSIX `Screenshot:` 提取器、基于 `appendPluginRecord()`（`ignorable: true` 重载安全）的 `'plugin:dsh-swarm/board'` 与 `'plugin:dsh-swarm/roster'` 持久化，以及无关事件 `Object.is` 引用稳定的 `dshSwarm` `SessionProjection`。 |
| **唤醒与会话调度** | `src/sessions.ts`, `src/board.ts` | 基于 `ctx.agents.create()`/`resume()` 的 Option B `SwarmSessionManager`（`origin: 'side'`、固定用户源 `session/title`、防自动恢复误弹窗的 `cancel({ kind: 'parent' })` + `whenIdle()` -> `dispose()` 优雅销毁、任意同伴/协调者 `fork`、永久 `kill` 墓碑、有界并发队列、两档 `boost` 路由 + 日志纯净的 429 结束回合故障转移、原子 `swarm_wait` + Headless 单次运行协调者回合内挂起、`!isParkedOnSwarmWait` 停止门控互锁、30 行零 Token 停滞看门狗）。 |
| **Git 工作树与写守卫** | `src/worktree.ts` | 零副作用 `git stash create` 已跟踪脏改动快照、未忽略未跟踪小文件复制（`<= 2 MiB`）、Windows `node_modules` NTFS 目录联接（junction）、零丢文件的 `landTree`（`git add -N` + `git diff --binary` + 直接/`--3way` `git apply`）、先解绑联接再删除工作树的 `removeTree`，以及非 Git 目录 `inherit` `ownedPaths` 路径守卫。 |
| **工具、提示词与入口** | `src/tools.ts`, `src/prompt.ts`, `src/index.ts` | 4 个作用域隔离 `host: 'independent'` 工具（`swarm`, `post_message`, `read_board`, `swarm_wait`）、前缀缓存稳定的中文优先提示词（`1 / 2 / 3+` 规模法则、零第一阶段只读侦察兵、`teamwork` 任务清单、`boost` 对抗评审/验证循环、仅限根会话的 `LLMnotBook` 协同）、`/handoff` 与 `/swarm` 命令、`agent/inbox/claimed` + `agent/pre-step` Headless CLI 拦截、`/goal` 自动 `disarm`，以及基于可选 `ctx.inject(['connection', 'webServer'])` 的仅限 `owner` `/dsh-swarm` RPC。 |
| **Web 客户端界面** | `src/client.tsx`, `src/style.css` | 零轮询中文优先右侧栏标签页（`蜂群协作`，基于 `useSyncExternalStore` 订阅 `dshSwarm` 投影，含 Teamwork 任务进度条、成员与工作树操作 `查看会话`/`合入主树`/`升档 Boost`/`终止`，以及支持 `#seq` 跳转引用与 `@mention` 胶囊的实时公共板）。 |

---

## 2. 自动化测试套件结果（`29/29` 全通过）

全部测试均通过隔离 Windows Node 工具链（`env\win\node\node.exe` `v24.24.0`）执行：
- **TypeScript 严格类型检查（`tsc --noEmit`）：** `exit=0`（覆盖 `src/**/*.ts`、`src/**/*.tsx` 与 `test/**/*.ts`，`0` 错误）。
- **双端打包构建（`node scripts/build.mjs`）：** `exit=0`（`lib/protocol.js`、`lib/index.js`、`lib/client.js` 构建通过；`lib/client.js` 内零 `zod` 运行时膨胀）。
- **Vitest 测试执行（`vitest run`）：** **`2` 个测试文件全通过，共 `29/29` 项用例通过（`exit=0`）**。

### 2.1 单元测试套件（`packages/dsh-swarm/test/unit.test.ts` — `18/18` 通过）
- **`protocol.ts`（`10/10`）：** 成员命名规范与保留字拦截、Unicode/中文紧邻 `@mention` 边界提取（无邮箱/域名误判）、`<prefix>-N` 编号分片组匹配、`shouldWakeMember`（`killed` / 自发消息 / `waitSince` / `wakeMode`）、`parseBoardTag`，以及 Win（`F:\...`, `f:/...`）+ POSIX（`/...`, `./...`）`Screenshot:` 路径提取。
- **`store.ts`（`4/4`）：** 真实 `Session.fromData()` + `appendPluginRecord()`（`ignorable: true`）+ `pluginRecordOf()`、无关/损坏事件 `Object.is` 引用稳定性、`PlanTask` 状态流转与新 `handoffId` 窗口重置，以及 `BOARD_WIRE_LIMIT`（`200`）截断与 `getBoardPage` 历史分页。
- **`worktree.ts`（`4/4`）：** 真实临时 Git 仓库全生命周期实测：证明 `git stash create` 脏跟踪快照不触碰主工作区与 stash 栈、未跟踪文件复制、Windows `node_modules` NTFS 联接、**Worker 新建未跟踪文件与修改已跟踪文件经 `landTree` 后双双完整保留**、`removeTree` 安全清理且主仓库 `node_modules` 100% 完好、`.git/info/exclude` 幂等写入、非 Git 目录 `inherit` 自动降级，以及 `installOwnedPathsGuard` 基于 `ToolExecution { name, arguments }` 拦截越界写入、`..` 目录穿越与越界 `apply_patch`。

### 2.2 真实进程内 Cordis 集成测试套件（`packages/dsh-swarm/test/integration.test.ts` — `11/11` 通过）

| # | 对照真实 `@deepseek-ai/*` 核心服务验证的关键不变量 | 结果 |
|---|---|---|
| 1 | **卸载与重载安全：** 含 `plugin:dsh-swarm/{roster,board}`（`ignorable: true`）的 Zstd 压缩 `dsh-session-persistence-jsonl` 会话日志，在**未挂载** `dsh-swarm` 的全新 Cordis 宿主中可无错恢复并继续对话（`0` `SessionFormatUnsupportedError`）。 | 通过 |
| 2 | **`origin: 'side'` 生命周期：** 对主侧边栏列表自动隐藏（`dsh-api-session-controller/src/list.ts:183`），可通过 `sessionQuery.observeSession` 直接调阅，**`0` 次标题 LLM 额外调用**，且对流式运行中的 worker 执行 `cancel({ kind: 'parent' })` + `whenIdle()` -> `dispose()` 后重启宿主触发 **`0` 条 `dsh-session-auto-resume` 恢复提示**。 | 通过 |
| 3 | **同回合 `[post_message, swarm_wait]` 与停止门控互锁：** 严格串行执行（`isConcurrencySafe: false`），`exec.concludeTurn()` 仅耗费 `1` 次 LLM 调用即挂起且 **`0` 死循环**；忘记发看板汇报直接结束回合的 worker 会被 `installStopGate` 精准提醒一次。 | 通过 |
| 4 | **防丢唤醒竞态：** 回合中途在 `swarm_wait(since)` 执行前到达的 `@worker` 新消息，会立即返回 `{ wokeImmediately: true, posts }` 而不错误休眠。 | 通过 |
| 5 | **任意同伴会话 `fork`：** 通过 `ctx.sessionQuery.observeSession()` 从在线 `worker-a` 分叉生成的 `worker-b` 完整继承对齐到回合边界的历史上下文（`isSeeded === true`, `inheritedEventCount > 0`）。 | 通过 |
| 6 | **永久 `kill` 墓碑：** 彻底阻断后续一切 `@name` 与 `@all` 唤醒（`woke: []`, `0` 次 LLM 调用），并拒绝以已终止成员名重新 `add` 复活。 | 通过 |
| 7 | **两档 `boost` + 日志纯净 429 容灾 + 根协调者模型锁：** `verifier`/`critic`/升档 `worker` 自动路由至 `boostModel`（`reasoningEffort: 'high'`）；遭遇 HTTP `429`（`RATE_LIMIT`）时自动切换备用模型、干净结束当前失败回合并在空闲后自动续跑 `failover-continue`（`0` `prepareRequest` 模型冲突报错，`failovers === 1`）；尝试切换根协调者模型被严格拒绝以保护 `LLMnotBook` 授权。 | 通过 |
| 8 | **`/goal` 自动解绑与角色 `tools.restrict`：** 启动 `/handoff` 时自动 `disarm` 已挂载的 `/goal`；活跃协调者临时屏蔽竞争性 `subagent*` 工具（并在 `[done]` 后恢复）；所有 worker 屏蔽 15 个竞争/交互工具（`COMPETING_WORKER_DENY_TOOLS`）；`verifier` 与 `critic` 额外硬屏蔽 `write`、`edit`、`apply_patch`（`READONLY_ROLE_DENY_TOOLS`）。 | 通过 |
| 9 | **零 Token 宿主停滞看门狗：** 在全员休眠但仍有未完成任务时以 **`0` 次监控 LLM 调用**自动发布 `[stall] @coordinator` 打破死锁，并在收尾 `[done]` 后自动休眠。 | 通过 |
| 10 | **`/dsh-swarm` Owner 鉴权 RPC 与真实 Git 工作树全链路：** 拒绝非 `owner`/匿名调用（返回 `FORBIDDEN`）；完整跑通真实 Git 工作树 `add` -> worker 新建文件 -> 只读 `verifier` 核验 -> `owner` 调用 RPC `boostWorker` + `landWorker` + `getBoardPage` + `killWorker`。 | 通过 |
| 11 | **Headless 单次运行挂起保护：** 在 `appExit` 且无 `webServer`（即 `dsh headless`）环境下，协调者在 `swarm_wait` 内回合级零消耗挂起，防止 `dsh-headless` `whenIdle()` 在并行 `origin: 'side'` worker 完成前提前退出进程。 | 通过 |

---

## 3. Windows 隔离环境真机验证（`scripts/dsh-win.ps1`）

所有真机测试均严格在 `env/win/sandbox-home` 沙盒内通过隔离 Node `v24.24.0`、`pnpm@11.7.0` 与 `@deepseek-ai/dsh@0.3.0-rc.4` 执行（宿主 WSL2 因虚拟化重启待定按 `#11` 维持 `DEFERRED_PENDING_REBOOT`）：

1. **Bundle Profile 层安装（零普通依赖告警）：**
   - 命令：`.\scripts\dsh-win.ps1 plugin --profile swarm-test add .\packages\dsh-swarm` -> `exit=0`。
   - 生成的 profile `package.json` 准确将 `"dsh-swarm"` 写入 `"dsh.profile.bundles": ["@deepseek-ai/dsh-base", "dsh-swarm"]`，零普通依赖告警。
2. **Profile 配置合并导出：**
   - 命令：`.\scripts\dsh-win.ps1 swarm-test --dump-config` -> `exit=0`，末尾干净挂载 `# == dsh-swarm` / `- id: dsh-swarm` / `name: dsh-swarm` / `config: {}`。
3. **真机 `dsh headless` 多代理端到端闭环证明（`swarm-headless`）：**
   - 执行 `.\scripts\dsh-win.ps1 swarm-headless --patch <live-mock-llm.patch.yml> "/handoff --fast 验证真机 Headless 全链路"` -> **`HEADLESS_LIVE_EXIT=0`**，标准输出：
     `LIVE_HEADLESS_E2E_PASS: 协调者与 worker-live 已完成完整 /handoff 闭环。`
4. **真机 `dsh web` 服务端与浏览器客户端 Bundle 加载证明（`swarm-web`）：**
   - 启动 `.\scripts\dsh-win.ps1 swarm-web --host 127.0.0.1 --port 0 --no-open` -> **`WEB_STDERR=""`**（`0` 激活告警、`0` 模块缺失错误）。
   - 携带鉴权访问首页 `GET /` -> HTTP `200`，`HAS_DSH_BOOT=true`，`HAS_DSH_SWARM_ENTRY=true`。
   - 拉取实时合并客户端脚本 `/plugins/??...,dsh-swarm/client.js,...` -> HTTP `200`（`4,048,006 B`），`HAS_LOADER=true`（`window.__ModuleLoader__.load({ id: "dsh-swarm" ... })`）、`HAS_TAB_TITLE=true`（`蜂群协作`）、`HAS_CSS=true`（`dsh-swarm.css`），验证后通过 `taskkill /T /F` 完整清理进程树。

---

## 4. Phase 4 红队审计捕获并清零的真实缺陷

| 看板 `#seq` | 代码位置 | 捕获的真实缺陷 | 已验证修复方案 |
|---|---|---|---|
| `#54`, `#55` -> `#56` | `src/worktree.ts:427,559` | (1) `installOwnedPathsGuard` 误读 `exec.toolName`/`exec.args`，而 `ToolExecution` 实为 `{ name, arguments }`（`dsh-tools/src/contracts.ts:256,260`）；(2) 主工作区存在未暂存脏改动时 `git apply --3way` 因 Git index 不匹配而报错退出。 | 守卫改为读取 `exec.name` 与 `exec.arguments`；`landTree` 优先直接向工作树应用补丁（`git apply --check -` + `git apply -`），仅在冲突时回退 `git apply --3way -`。 |
| `#58` -> `#59` | `package.json:56` | 真机 `dsh-win.ps1 swarm-web` 导入 `lib/index.js` 报 `ERR_MODULE_NOT_FOUND: @deepseek-ai/dsh-brand`（`dsh-app-boot` 严格按插件声明的 `dependencies`/`peerDependencies` 隔离模块解析）。 | 在 `peerDependencies` 中补齐 `"@deepseek-ai/dsh-brand": ">=0.3.0-rc.0 <0.4.0"`，核验 `lib/index.js` 全部 8 项运行时导入并实测 `WEB_STDERR=""`。 |
| `#58` -> `#60` | `src/index.ts:593`, `src/board.ts:321` | (A) `agent/pre-step` 位于 `ToolStep.capture()` 之后（`dsh-agent-loop/src/agent.ts:290-298`），导致 `dsh headless "/handoff ..."` 首步缺失 4 个蜂群工具；(B) 根协调者调用 `exec.concludeTurn()` 会使 `dsh-headless`（`dsh-headless/src/index.ts:410-416`）在 `origin: 'side'` worker 运行中途提前退出进程。 | (A) 将 Headless `/handoff` 作用域挂载前移至 `agent/inbox/claimed`（`:290`，早于 `ToolStep.capture()`）；(B) 在单次 Headless 模式（`appExit && !webServer`）下为根协调者引入回合内零消耗 `headlessCoordWaiters` 挂起及 `tickWatchdog` 互锁。 |

---

## 5. 宿主环境隔离与文件编码卫生审计

- **宿主零污染（Zero Host Leakage）：**
  - `C:\Users\TanPowasd\.dsh` 的 `LastWriteTimeUtc` 在全量测试前后恒为 **`2026-12-18T12:54:30.0659232Z`**（`ZERO_LEAK_DSH=True`）。
  - `C:\Users\TanPowasd\.agents` 的 `LastWriteTimeUtc` 在全量测试前后恒为 **`2026-12-13T06:13:45.5401746Z`**（`ZERO_LEAK_AGENTS=True`）。
  - 沙盒目录 `env\win\sandbox-home` 已通过 `scripts\reset-win-env.ps1` 重置回干净基线。
- **文件编码与换行符卫生：** `packages/dsh-swarm/` 下全部源码、清单、多语言、构建脚本与测试文件均已核验为无 BOM UTF-8 与 Unix LF 换行（`CR=0, BOM=False, endsLF=True`）。
