# Phase D 终审签收报告：四大支柱异构蜂群、`SwarmRouter`、CC Switch 只读导入与 `pwsh 7.4.22`

> **双语对照说明：** 英文 1:1 对照版见 [`docs/phase7-mira-ccswitch-signoff.md`](phase7-mira-ccswitch-signoff.md)。
>
> **总门禁结论：** **通过（Windows `41.86s` 与 WSL2 原生 ext4 `9.30s` 双端 `9/9` 测试套件、`129/129` 用例全绿、`0` TypeScript/构建错误、`15/15` 项 4N 红队发现 + `4C` 像素项 + `4` 项 Wave 4 验收修复全部闭环、Windows 便携 `pwsh 7.4.22` + `7` 张 Edge v2 截图 + WSL2 `dev-web-wsl.sh` SSE `stderr=0` 实测通过、`0` 宿主污染、`0` 残留进程）。**

---

## 1. 总门禁结论与构建产物概览

Phase D 为 `dsh-swarm` 落地了四大生产级支柱：**`SwarmRouter`（三态熔断器 + 命名预设 + 粘性故障转移 + CC Switch SQLite 只读导入）**、**异构外部 CLI / ACP 执行器（`claude`、`codex`、`dsh`、`wsl:*`）**、**双端原生执行底座（便携 `pwsh 7.4.22` 沙盒 + WSL2 ext4 桥接）** 与 **渐进式披露 UI v2（`TriageInbox`、`算力与环境` 抽屉、`#channel` 条、Antigravity 像素蜜蜂蜂巢）**：

| 检查项 | 执行命令 / 检查目标 | 实测结果 | 结论 |
|---|---|---|---|
| **TypeScript 严格类型门禁** | `tsc --noEmit` | `WIN_TSC_EXIT=0`，`0` 错误 | 通过 |
| **双端打包与纯净度** | `node scripts/build.mjs` + 导入审计（Win 与 WSL2 ext4） | `client.js` `670,020 B`、`index.js` `655,812 B`、`protocol.js` `37,365 B`（双端字节完全一致）；`missingDeps: []`、`hasLoader: true`、`hasTextFn: true`、`hasZod: false`、`hasNode: false`、`4` 层 CSS | 通过 |
| **Windows `pwsh 7.4.22` 沙盒** | `scripts/setup-pwsh7-win.ps1` + `dsh-win.ps1 --dump-config` | `pwsh.exe` `7.4.22`（exe SHA-256 `f67f4988...7bdabaf`，压缩包 SHA-256 `5f89f518...9bd6359`）；`DUMP_CONFIG_EXIT=0`、`LINES=1437`、`HAS_PWSH_SANDBOX=3`、`HAS_DSH_SWARM=1` | 通过 |
| **PowerShell 脚本 AST** | 全部 `6` 个 `scripts/*.ps1`（PS 5.1 解析器） | `TOTAL_PS_AST_ERRORS=0`（`dev-web-win`、`dsh-win`、`dsh-wsl`、`install-dsh-swarm-win`、`reset-win-env`、`setup-pwsh7-win`） | 通过 |
| **Windows 独占单次回归** | `env\win\node\node.exe` 单次 `vitest run` | **`9/9` 文件通过，`129/129` 用例全绿（`41.86s`, `exit=0`）**，含真机 Edge+Playwright（`30.83s`） | 通过 |
| **WSL2 ext4 回归门禁** | `Ubuntu-24.04` `/home/tanpowasd/.lingshu-swarm-clean/ext4-repo` | **`9/9` 文件通过，`129/129` 用例全绿（`9.30s`, `exit=0`）** | 通过 |
| **WSL2 `dev-web-wsl.sh` SSE 实测** | 隔离 `web` profile HTTP + SSE 探针 | `authStatus: 303`、`getRoot: 200`、`client.js` `200`（`670,051 B`）、未鉴权 RPC/附件/SSE `401`、鉴权 SSE `200 text/event-stream; charset=utf-8`（`"v":1`）、`AFTER_SIGTERM_CODE=000`、`WEB_STDERR_BYTES=0` | 通过 |
| **宿主隔离与进程回收** | Windows 与 WSL2 全局目录 + 进程扫描 | Win `.dsh`（`52` 项）与 `.agents`（`2` 项，`15` 个 skill）未变；WSL `~/.dsh` 与 `~/.agents` 为 `ABSENT`；双端 `0` 残留 `dsh`/`node`/`pwsh` 进程 | 通过 |

---

## 2. Phase D 四大支柱核心架构汇总

1. **`SwarmRouter` 与 CC Switch 只读导入（`src/router.ts`、`src/protocol.ts`）：** 三态熔断器支持 `halfOpenProbeStartedAt` 超时自愈与 `finally` 释放；内置 `4` 套路由预设（`balanced`、`heterogeneous`、`failover`、`economy`）及自定义 `routingPresets` / `modelAllowlist`；按线路费率计账（`providerPricing`）；显式授权只读 SQLite 预览/导入（`importCcSwitch` RPC，绝不泄露明文 API Key，拒绝 `\0`/UNC/ADS/`..`/非 DB 后缀/`>64 MiB`）。
2. **异构外部 CLI 与 ACP 执行器（`src/cli-worker.ts`、`src/sessions.ts`）：** 支持 `agent` 参数（`dsh`、`claude`、`codex`、`wsl:dsh`、`wsl:claude`、`wsl:codex`），环境变量脱敏，零 `shell: true` 的 Win32 `.cmd` 垫片解析（`resolveWin32Command`），隔离根 `wsl:dsh` 执行，NDJSON/ACP 流式解析（`2 MiB` 单行上限、`session/load` 续接）、`enforceReadOnlyCleanTree` 与安全的 `relayToWorker` 跨系统接力。
3. **双端原生执行底座（`scripts/setup-pwsh7-win.ps1`、`src/wsl-bridge.ts`）：** 便携式 `env/win/pwsh/pwsh.exe`（`7.4.22`，UTF-8 profile 与 `pwsh-sandbox.patch.yml`）；加固版 WSL2 Git 桥接（`--verbatim-files-from`、`$CLEAN_ROOT/wt/` 双重守卫、严格 `SAFE_WSL_DISTRO_RE`、`/proc/version` 检测、`64 KiB` 行上限、未就绪影子树标 `'fallback'`）。
4. **渐进式披露 UI v2（`src/ui/TriageInbox.tsx`、`src/ui/HiveDagView.tsx`、`src/client.tsx`）：** `TriageInbox` 过滤执行中工蜂与常规 DAG 等待任务，渲染单行紧凑 `.sw-triage-row`（含 `Codex · WSL` / `Claude` 微标）；`算力与环境` 侧滑抽屉（`min(100%, 460px)`）收纳 `模型路由` / `异构 Agent` / `执行底座` 三分区；渐进 `#channel` 频道条在纯 `#main` 会话自动隐藏；`/dsh-swarm` RPC 增至 `27` 个（Phase D 新增 `8` 个）。

---

## 3. 双端全量 9 套件 Vitest 回归矩阵（`129/129` 用例）

| 测试套件 | 用例数 | WSL2 ext4 耗时 | Windows 耗时 | 结果 |
|---|---:|---:|---:|---|
| `test/unit.test.ts` | `37` | `870ms` | `13.45s`（单跑） | `37/37` 通过 |
| `test/integration.test.ts` | `13` | `7,876ms` | `16.81s` | `13/13` 通过 |
| `test/prompt-eval.test.ts` | `12` | `1,369ms` | `18.19s` | `12/12` 通过 |
| `test/security-fault.test.ts` | `17` | `1,500ms` | `19.37s` | `17/17` 通过 |
| `test/stress.test.ts` | `5` | `1,585ms` | `13.51s` | `5/5` 通过 |
| `test/llmnotbook-compat.test.ts` | `12` | `1,291ms` | `14.27s` | `12/12` 通过 |
| `test/handoff-journeys.test.ts` | `8` | `2,836ms` | `40.48s` | `8/8` 通过 |
| `test/ui-ux.test.tsx` | `24` | `321ms` | `247ms` | `24/24` 通过 |
| `test/e2e-web.test.ts` | `1` | `3,933ms` | `30.83s`（Edge） | `1/1` 通过 |
| **合计（单次整跑）** | **`129`** | **`9.30s`** | **`41.86s`** | **`129/129` 通过** |

---

## 4. 红队清零台账（`4N` `#170` + `4C` `#171` + `Wave 4` `#176`–`#178`）

### 4.1 4N 后端与安全红队审计（`#170`：`7` 项 P0 + `7` 项 P1 + `1` 项复审补洞 = `15` 项闭环）

| 编号 | 归属 / 负责人 | 已闭环缺陷摘要 | 状态 |
|---|---|---|---|
| `P0-W1` | `@kernel-worktree` | `wsl-bridge.ts:1309` 补 `--verbatim-files-from`，封杀 GNU tar `-T` 选项注入 | 已闭环 |
| `P0-W2` | `@kernel-worktree` | `$CLEAN_ROOT/wt/` 双重沙盒守卫 + `assertSafeWslWorktreePath` + 严格 `SAFE_DISTRO_RE` / `SAFE_WSL_DISTRO_RE` | 已闭环 |
| `P1-W3` / `P1-W4` | `@kernel-worktree` | WSL 选择性 `includeFiles` 重命名防越界、`isFile()` 校验、`/proc/version` 检测、`'fallback'` 影子树标识、`64 KiB` 行上限 | 已闭环 |
| `P0-R1` | `@kernel-runtime` | `router.ts` `halfOpenProbeStartedAt` 超时自愈 + `observed()` `finally` 释放；`probeRoutes` 定时器清理；`validateSqliteDbPath`（`\0`/UNC/ADS/`..`/后缀/`<=64 MiB`） | 已闭环 |
| `P0-R2` | `@kernel-runtime` | `cli-worker.ts` WSL2 `snapshotDirtyFiles` 与 `enforceReadOnlyCleanTree`、零壳 `resolveWin32Command`、`settled` 防双结束、`2 MiB` NDJSON/ACP 上限、ACP `session/load` | 已闭环 |
| `P0-R3` | `@kernel-runtime` | 统一 `wsl:dsh` 走 WSL2 隔离根；`relayToWorker` 预检名称、自动避让已 `killed` 成员、成功后记板、分离双 OS 路径 | 已闭环 |
| `P1-R4` | `@kernel-runtime` | 分线路 `resolveRouteTariff` + `router.recordLedgerUsage`、活跃预设 `fallbackChain`、`modelAllowlist` 校验、`pinSticky: false` 清粘性、取消抑制误报 `[blocked]` | 已闭环 |
| `P1-PROTO` | `@arch-optimizer` | 放宽 `rosterMemberPatchSchema.stickyRouteKey`（`protocol.ts:710`）支持 `''` 哨兵清粘性（`rosterMemberSchema` 保持 `.min(1)`） | 已闭环 |
| `P0-A1` | `@kernel-api` | `index.ts:1315` `user-questions/request` 补 `{ prepend: true }`；`ASK_TIMED_OUT` 不再透传已中止 `req.signal` | 已闭环 |
| `P0-A2` | `@kernel-api` | `importCcSwitch`、`applyRoutingPreset`（`routingPresetSchema.safeParse`）与 `switchMemberModel`（同时拒 `coordinator` 与 `sessionId`）纵深校验 | 已闭环 |
| `P1-A3` | `@kernel-api` | `loadMonitor` 租约统一由 `sessions` 归属并于 `agent/disposed` 释放；启动探针完成前不误拒 `wsl:*`；补齐 Schemastery `roleAgents`/`builtin` 与 barrel 导出 | 已闭环 |

### 4.2 4C UI/UX/Prompt 审计（`#171`）与 Wave 4 跨平台门禁修复（`#176`–`#178`）

| 领域 | 负责人 | 修复内容 | 状态 |
|---|---|---|---|
| 蜂巢微标压线 | `@ui-hive`（`#166`） | 将 `.sw-hive-runtime-chip`（`Claude` / `Codex·WSL`）移入各自六边形底平边内侧（`y = radius * 0.866 - 14`） | 已闭环 |
| 分诊与顶栏打磨 | `@ui-shell`（`#167`） | 排除 `working` 工蜂与常规 DAG 等待任务；单行紧凑 `.sw-triage-row`；顶栏 `● 算力与环境` 圆角胶囊按钮 | 已闭环 |
| 抽屉宽度与频道条 | `tokens.css` / `@wsl-builder`（`#169`） | `.sw-drawer` 宽度调为 `min(100%, 460px)`（4 张预设卡严格 3 行对齐）；示例会话补充 `channel: 'ui'` 触发渐进 `#channel` 条 | 已闭环 |
| WSL2 `test/unit.test.ts:1559` | `@qa-tests`（`#178`） | 按平台分支断言 `buildCliCommand('wsl:codex')`（Linux 原生 `executable: 'codex'`，Windows 包裹 `wsl.exe`） | 已闭环 |
| `Scenario 2` 并发容差 | `@qa-tests`（`#178`） | 严格断言公共板零 CC 唤醒不变量，并允许重负载下 `followup` vs `swarm_wait` 产生 `coordStep` `3..4` | 已闭环 |
| Win 9 路并发 Git 超时 | `@wsl-builder`（`#177`） / `@qa-tests`（`#175`） | 放宽真实 Git 测试超时（`unit` `20s`、`prompt-eval` `30s`、`security-fault` `1.4` `20s`、`handoff-journeys` `Journey 1` `25s`/`35s`） | 已闭环 |

---

## 5. LLM 工具 Schema 预算门禁与省 Token 基准（`#170`，`task-440` / `task-445`）

- **Schema 预算门禁（锁死于 `test/unit.test.ts`）：** `swarmToolArgsSchema = 1,899 chars (<= 2,200)`、`workerSwarmToolArgsSchema = 1,229 chars (<= 1,400)`、`SWARM_RPC_METHODS = 27`。
- **真实 Cordis 请求报文实测（`task-440` Win / `task-445` WSL2）：**
  - 协调者（`[ask_user_question, post_message, read_board, swarm, swarm_wait]`）：提示词 `2,871 chars`（Win）/ `2,674 chars`（WSL2）；`toolsJson` **`4,228 chars (~1,057 tok)`**。
  - Worker（`[post_message, read_board, swarm, swarm_wait]`）：提示词 `1,493 chars`（Win）/ `1,510 chars`（WSL2）；`toolsJson` **`2,201 chars (~551 tok)`**。

| 基准规模 | `peakChars` vs `(A)` | `peakTok` vs `(A)` | `totalInputTok` vs `(B)` | `costUnits` vs `(B)` | `costUnits` vs `(A2-strong)` |
|---|---:|---:|---:|---:|---:|
| **`Compact-3k`（Win）** | `-50.1%` | `-29.8%`（`2,810` vs `4,004`） | `-62.5%` | `-81.0%`（`58.93` vs `310.97`） | `-42.9%` |
| **`Compact-3k`（WSL2）** | `-51.3%` | `-33.2%`（`2,673` vs `4,004`） | `-62.7%` | `-81.1%`（`58.77` vs `310.97`） | `-43.0%` |
| **`Std-12k`（Win）** | `-62.2%` | `-60.2%`（`6,019` vs `15,128`） | `-82.0%` | `-90.8%`（`100.88` vs `1,098.64`） | `-73.5%` |
| **`Std-12k`（WSL2）** | `-62.2%` | `-60.2%`（`6,024` vs `15,128`） | `-82.1%` | `-90.8%`（`100.72` vs `1,098.64`） | `-73.5%` |

---

## 6. 已签收 v2 `1440×900` Edge 实机截图（`#171`，`#173`）

全部 7 张截图位于 `C:\Users\TanPowasd\.gemini\antigravity\brain\b9a64944-613f-41a2-bf82-ef35e550afd8\`（`env_drawer_probe: {closed_before:true, opened:true, tab_count:3, closed_on_esc:true}`、`menu_probe: {opened:true, closed_on_esc:true, visible_menu_items:8}`、`triage_visible:true`、`channels_visible:true`、`0` 控制台/页面/HTTP 错误）：

| 截图文件名 | 字节大小 | 验真画面 |
|---|---:|---|
| `e2e-swarm-dark.png` | `141,269` | 深色总览：`● 算力与环境` 胶囊、紧凑 `TriageInbox`、蜂王目标卡、蜂巢预览、Token 条与 `T1`/`T2` |
| `e2e-swarm-light.png` | `141,213` | 浅色总览：暖白高对比度与零裁切单行 `SwarmDock` |
| `e2e-swarm-env-drawer-dark.png` | `125,342` | `算力与环境` 侧滑抽屉（`模型路由` / `异构 Agent` / `执行底座`、4 张 3 行对称预设卡、CC Switch 导入） |
| `e2e-swarm-hive-dark.png` | `156,635` | 深色六边形蜂巢：`Claude` 与 `Codex·WSL` 微标稳居底平边内侧、`#8 / #8` 回放条 |
| `e2e-swarm-members-dark.png` | `148,723` | 深色成员花名册：`50×44` `2x` 像素蜂头像、来源微标、`<= 2` 个直出主按钮 |
| `e2e-swarm-members-menu-dark.png` | `158,398` | 深色成员 `···` 浮层：8 项零裁切（含 `切换模型/线路` 与 `接力给其他 Agent`） |
| `e2e-swarm-board-light.png` | `160,209` | 浅色消息板：渐进式 `全部频道 / #main / #ui` 条、无边框 `32×28` 像素蜂消息流 |

**已同步对齐的双语文档对：** [`docs/phase7-mira-ccswitch-signoff.md`](phase7-mira-ccswitch-signoff.md) / [`docs/phase7-mira-ccswitch-signoff.zh.md`](phase7-mira-ccswitch-signoff.zh.md)、[`docs/env-verification-report.md`](env-verification-report.md) / [`docs/env-verification-report.zh.md`](env-verification-report.zh.md)、[`README.md`](../README.md) / [`README.zh.md`](../README.zh.md) 以及 [`packages/dsh-swarm/README.md`](../packages/dsh-swarm/README.md) / [`packages/dsh-swarm/README.zh.md`](../packages/dsh-swarm/README.zh.md)。
