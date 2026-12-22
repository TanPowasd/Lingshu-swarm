# Phase C / v0.2 终审签收报告：双平面硬化 `dsh-swarm`（`0.1.0` -> v0.2 架构）

> **双语对照说明：** 英文 1:1 对照版见 [`docs/phase6-v02-signoff.md`](phase6-v02-signoff.md)。
>
> **总门禁结论：** **通过（Windows `33.47s` 与 WSL2 原生 ext4 `7.97s` 双端 `9/9` 测试套件、`118/118` 用例全绿、`0` TypeScript/构建错误、`0` 遗留 P0/P1/安全/UX 缺陷、`18/18` 缺陷闭环 + LLM 工具 Schema 瘦身 + UI 渐进式披露 + 1:1 Google Antigravity 像素蜜蜂 UI 契约锁死、Windows 真机 Edge `6` 张截图及 `menu_probe` 与 WSL2 `dev-web-wsl.sh` SSE 实测通过、`0` 宿主污染、`0` 残留进程）。**

---

## 1. 总门禁结论与构建产物概览

Phase C 大满贯（P0 + P1 + P2）全部升级已在 `19` 个源码文件（`15` 个 `.ts`/`.tsx` + `4` 个 `.css`）与 `9` 大测试套件（`115` 个用例）上完成收敛，并通过 **4N**（`#51` -> `#59`）、**4C**（`#47`/`#49` -> `#58` 与 `#63`）以及 **`@wsl-verifier`** 独立终审：

| 检查项 | 执行命令 / 检查目标 | 实测结果 | 结论 |
|---|---|---|---|
| **TypeScript 严格类型门禁** | `tsc --noEmit`（`15` 个 `.ts`/`.tsx` + `9` 个 `test/` 文件） | `exit=0`，`0` 错误，`src/` 全量 `0` 处实际 `as any` 断言 | 通过 |
| **双端打包与纯净度** | `node scripts/build.mjs` + 导入扫描 | `index.js` `421,436 B`、`protocol.js` `24,684 B`、`client.js` `579,075 B`；`missingDeps: []`、`hasLoader: true`、`hasTextFn: true`、`hasZod: false`、`hasNode: false`、`4` 层 CSS、`sw-bee-svg` 纯 SVG | 通过 |
| **Windows Vitest 全量回归** | `env\win\node\node.exe` 单次 `vitest run` | **`9/9` 文件通过，`118/118` 用例全绿（`33.47s`, `exit=0`）**，含真机 Edge+Playwright（`32.73s`）与 `menu_probe` | 通过 |
| **WSL2 ext4 Vitest 全量回归** | `Ubuntu-24.04` 原生 ext4 单次 `vitest run` | **`9/9` 文件通过，`118/118` 用例全绿（`7.97s`, `exit=0`）** | 通过 |
| **WSL2 `dev-web-wsl.sh` 与 SSE 实测** | 临时隔离 `web` profile HTTP + SSE 探针 | `authStatus: 303`、`GET /` `200`、`client.js` `200`（`579,106 B`）、未鉴权 RPC/附件/SSE `401`、鉴权 SSE `200 text/event-stream; charset=utf-8`（含 `"v":1` 快照） | 通过 |
| **脚本卫生与语法检查** | `scripts/*.ps1`（5 个）+ `scripts/*.sh`（3 个）+ `env/wsl/setup-wsl.sh` | PS 5.1 AST `0` 错误；`bash -n` 退出码 `0`；`dev-web-wsl.sh --dry-run` 退出码 `0` | 通过 |
| **宿主隔离与进程回收** | Windows 与 WSL2 全局目录 + 进程扫描 | Win `.dsh`（`52` 项）与 `.agents`（`2` 项，`15` 个 skill）未变；WSL `~/.dsh` 与 `~/.agents` 为 `ABSENT`；双端 `0` 残留 `dsh`/`node` 进程 | 通过 |

---

## 2. Phase C 大满贯核心升级汇总

1. **双平面内核（`src/protocol.ts`、`src/telemetry.ts`、`src/store.ts`、`src/board.ts`）：** 紧凑 `ignorable: true` 耐久账本（`board`、`roster`、`delta`）配合 ~200B `dshSwarmSummary`（`awaitingHuman`、`tokenTotals`、`budgetPct`）+ 完整 `dshSwarm` 投影，以及纯内存 `LiveTelemetryHub`（`500ms` 合并节流、首帧 `"v":1` 快照、`0` JSONL 写入）。
2. **影子集成树验证队列与事务型 Git 工作树（`src/shadow.ts`、`src/worktree.ts`）：** 在 `.dsh-swarm/integration` 内以脱敏 `scrubVerifyEnv()`（过滤 `KEY|PASSWORD|SECRET|TOKEN` 与 `DSH_*`）预验证后原子落盘；支持 `.dsh-swarm/rollbacks/<landId>/` 单笔回滚、选择性 `includeFiles`、临时 `GIT_INDEX_FILE` 只读 `previewLand`、单文件 `getFileDiff`、`hasUnlandedChanges` 误删守卫，以及中文 `/handoff 合入` 与 `/handoff 撤销合入`。
3. **OS 级硬只读角色与 60s 交互审批横幅（`src/sessions.ts`）：** `verifier`/`critic` 强制 `sandbox/mode: 'read-only'`；Web 端 worker 使用 `approval/policy: 'ask'` 并以 `{ prepend: true }` 桥接 `approval/request` 至 60s 倒计时审批横幅（超时或 Headless 自动 fail-closed `'deny'`）。
4. **Node 24 SSE 遥测与 Token/KV 缓存仪表盘（`src/index.ts`、`src/client.tsx`、`src/ui/Surfaces.tsx`）：** 仅所有者可访 `GET /api/dsh-swarm/events`（`MAX_SSE_CONNECTIONS = 32`、订阅 `peer.signal` 吊销、`onReqClose` 防提前断流）；前端 `EventSource` 严格门控至 `'active' | 'paused'`；补齐 KV 缓存命中率、Boost 占比、预算进度条（`0..1` -> `0%..100%`）、`exportReport` 按钮、选择性 `LandDiffModal` 及窄栏自适应 `HiveDagView`。
5. **真三档模型路由、Schema 精简与 `contextMode: 'diff'`（`src/prompt.ts`、`src/tools.ts`、`src/sessions.ts`）：** `workerModel` / 默认 / `boostModel` + `fallbackChain`（`{ prepend: true }` 429/5xx 容灾，根协调者仅在 `!hasNotebookRecall` 时启用）；Worker 移除动态 `dsh-swarm:state`（`0` `<system-reminder>` 抖动）；`swarm_wait` 将 `since` 钳制至内核游标；`COORDINATOR_ACTIVE_DENY_TOOLS` 补裁 `workflow` + `team_task_*`、worker 补裁 `get_goal`；跨模型 `critic` 支持干净的 `contextMode: 'diff'`。
6. **`LLMnotBook` 双向记忆飞轮与 WSL2 一等公民开发流（`scripts/dev-web-wsl.sh`）：** 收尾 `[done]` 自动汇总 `## 架构决策与避坑记录`；WSL `/mnt/<drive>` 仓库自动切换原生 ext4 `nativeWtRoot` 并强制双托管根 `SEC-4` `realpathSync.native` 牢笼；新增与 `scripts/dev-web-win.ps1` 1:1 对等的 `scripts/dev-web-wsl.sh`。

---

## 3. 双端全量 9 套件 Vitest 回归矩阵（`118/118` 用例）

| 测试套件 | 用例数 | WSL2 ext4 耗时 | Phase C 核心覆盖范围 | 结果 |
|---|---:|---:|---|---|
| `test/unit.test.ts` | `31` | `636ms` | `rollbackLand`、选择性 `includeFiles`、只读 `previewLand`、`getFileDiff`、双托管根、`scrubVerifyEnv`、影子验证队列、永久 **LLM Tool Schema 预算门禁** | `31/31` 通过 |
| `test/integration.test.ts` | `12` | `7,128ms` | OS `sandbox/mode: 'read-only'`、`approval/policy: 'ask'` + 60s 桥接、`{ prepend: true }` 429 转移、`killed` 墓碑防劫持 | `12/12` 通过 |
| `test/prompt-eval.test.ts` | `11` | `906ms` | Worker 零 `dsh-swarm:state` 抖动、内核钳制 `swarm_wait`、瘦身提示词正反契约锁（`内核自动注入 diff`、`force:true`）、5 大多轮场景 | `11/11` 通过 |
| `test/stress.test.ts` | `5` | `1,282ms` | `1,000` 事件 `LiveTelemetryHub` 节流合并、精确 Token/缓存计算（`42.86%`）、`0` JSONL 写入、动态 `BOARD_WIRE_LIMIT` | `5/5` 通过 |
| `test/e2e-web.test.ts` | `1` | `1,798ms` | 实时 `dsh web` + SSE `401`/`200 text/event-stream` `"v":1`；Windows 端含真机 Edge+Playwright（`32.73s`、`6` 张 Antigravity 截图与 `menu_probe`） | `1/1` 通过 |
| `test/security-fault.test.ts` | `16` | `1,027ms` | SSE `/api/dsh-swarm/events` `403`/`405`/`400`/`200`、双托管根 `resolveManagedWorktreeRoots`、POSIX 反斜杠穿越拦截 | `16/16` 通过 |
| `test/llmnotbook-compat.test.ts` | `12` | `862ms` | 三档路由省钱验证、`## 架构决策与避坑记录` 飞轮、`!hasNotebookRecall` 协调者故障转移门控（`Compact-3k` 峰值 `-33.8%`，`Std-12k` 峰值 `-60.4%` / 成本 `-90.9%` vs 朴素蜂群） | `12/12` 通过 |
| `test/ui-ux.test.tsx` | `23` | `200ms` | 预算进度条、SSE 门控、渐进式披露、永久 **PixelBee `22×18` 与 Antigravity `swarm_board` 契约 (`5.7`)**、4 层 CSS PostCSS AST | `23/23` 通过 |
| `test/handoff-journeys.test.ts` | `7` | `1,697ms` | Journey 7 影子集成队列红->绿、未合入 `tree` 禁裸 `kill`、中文 `/handoff 撤销合入` 与 `合入` | `7/7` 通过 |
| **合计** | **`118`** | **`7.97s`（Win：`33.47s`）** | **1:1 Antigravity UI 复刻（`#118`）后零失败、零跳过、零挂死** | **`118/118` 通过** |

---

## 4. 红队与终审门禁缺陷清零清单（`18/18` 已闭环，`0` 遗留）

### 4.1 4N 内核与安全红队审计（`#51` -> `#59`：`3` 项 P0 + `7` 项 P1 = `10` 项闭环）

| # | 级别 | 代码位置 | 已修复问题摘要 | 状态 |
|---:|---|---|---|---|
| 1 | P0 | `src/sessions.ts:1615-1631,1834-1855` | `policy: 'never'` 导致 Web 60s `approval/request` 桥接成死代码 -> 非 headless 且开启遥测时置 `'ask'` 并 `{ prepend: true }` 桥接 | 已闭环 |
| 2 | P0 | `src/shadow.ts:124-140,255-268` | 影子验证子进程泄漏未脱敏 `process.env` -> 新增 `scrubVerifyEnv()` 过滤 `KEY/PASSWORD/SECRET/TOKEN` 与 `DSH_*` | 已闭环 |
| 3 | P0 | `src/index.ts:1870-1951` | Node 24 SSE `req.on('close')` 提前断连且缺 `peer.signal` 吊销与连接上限 -> 守卫 `onReqClose`、abort 监听、`MAX_SSE_CONNECTIONS = 32` | 已闭环 |
| 4 | P1 | `src/sessions.ts:553-590,1653-1805` | `externalResumed` 外部恢复 worker 丢失状态/错误/429 转移 + `killed` 墓碑双保险 | 已闭环 |
| 5 | P1 | `src/sessions.ts:1165,1185,2203,2264` | 排队初始 brief 未推进 `lastDeliveredSeqByAgent` 游标 | 已闭环 |
| 6 | P1 | `src/board.ts:808-834` | Headless 协调者 `swarm_wait` 醒来后遗漏 `await readAllBoardPosts` 窗口并发新帖 | 已闭环 |
| 7 | P1 | `src/board.ts:231,290` | `silentAlertsByMember` / `hardLimitAlertsByMember` 恢复后未重置 | 已闭环 |
| 8 | P1 | `src/shadow.ts:549-554` | 空合并计划早退未重置 `shadowVerify` 导致卡死 `'applying'` | 已闭环 |
| 9 | P1 | `src/worktree.ts:1535,1844,2397,2425,2456` | 修改/删除冲突拦截、`rollbackLand` 禁复活已删文件与 `SAFE_BACKUP_FILE_RE` + `try/catch`、`previewLand` 过滤对齐 | 已闭环 |
| 10 | P1 | `src/tools.ts:152-221,606-624`, `src/index.ts:731,872` | 部分/空 `includeFiles` 误置 `landed: true` 并推进 DAG；`ask_user_question` 非超时异常残留 `awaitingHuman` | 已闭环 |

### 4.2 4C UI / UX / Prompt 红队与像素审计（`#47`/`#49` -> `#58`：`6` 项闭环）

| # | 级别 | 代码位置 | 已修复问题摘要 | 状态 |
|---:|---|---|---|---|
| 11 | P0 | `src/client.tsx:447,455,463`, `src/index.ts:258-265`, `src/ui/Surfaces.tsx:442-458` | 启动台 `--mode=...` 参数失配 -> 统一规范短参并双向兼容 `--mode=` | 已闭环 |
| 12 | P0 | `src/client.tsx:1686-1687,1978-2020` | `budgetPct` 比例值（`0..1`）误显示为 `0%–1%` -> 统一乘以 `100` 展示与判色 | 已闭环 |
| 13 | P0 | `src/client.tsx:1664-1684`, `src/ui/Surfaces.tsx:521-553` | 冷 SSE 零首帧（`seq: 0`）覆盖持久化 Token/缓存指标 -> 回退持久化指标 | 已闭环 |
| 14 | P1 | `src/style.css:586-588,706` | `.sw-body` 弹性压缩裁切 `T2` 与 `ScreenshotReel` -> 新增 `:where(.sw-body > *) { flex: none; }` | 已闭环 |
| 15 | P1 | `src/client.tsx:900-915,1062,2772`, `src/ui/Surfaces.tsx:390,417` | 普通/已完结会话开启冗余 SSE -> 严格门控至 `'active' | 'paused'` | 已闭环 |
| 16 | P1 | `src/ui/LandDiffModal.tsx:511-517,1005-1047`, `src/client.tsx:599,889` | 默认「全部文件」漏显截断文件 -> 补齐 `missingDiffMetas` 占位卡；`.sw-scope` 输入框隔离；ISO `expiresAt` 解析 | 已闭环 |

### 4.3 独立终审门禁拦截与异步竞态加固（`#67` -> `#72` / `#75`：`2` 项闭环）

| # | 级别 | 代码位置 | 已修复问题摘要 | 状态 |
|---:|---|---|---|---|
| 17 | P1 (OOM) | `test/llmnotbook-compat.test.ts:1802-1896` | Case B 模拟响应器未设 `!sawBackup` / `idx` 上限，重复返回 `post_message('[done]')` 引发 `4,089 MB` V8 堆 OOM 死循环导致 WSL2 突破 Vitest `20s` 超时 -> 补守卫、断言与 `finally` 清理（`@qa-tests` 双端 `20/20`、`@kernel-runtime` `20/20` + `10/10` 压测全过） | 已闭环 |
| 18 | P2 (加固) | `src/sessions.ts`（`#75`） | 异步故障转移竞态加固：`coordDisposed`/`coordFailoverInFlight`/`workerFailoverInFlight`、await 后 `agent.status === 'idle'` 立即续跑、`state.status === 'active'` 守卫，以及 `fallback === undefined` 时干净释放槽位 | 已闭环 |

---

## 5. Phase C 后「给大模型做减法」工具面极致瘦身（`#78` -> `#87`）

全部人类专属逃生阀（19 个 Web UI RPC 与 `/handoff 撤销合入 <landId>` 等斜杠命令）`100%` 保留不变；LLM 可见工具 Schema 大幅瘦身并由 `test/unit.test.ts` 预算门禁永久锁死：

| 指标 | 瘦身前（Phase C） | 瘦身后（`#87`） | 降幅 / 变化 |
|---|---:|---:|---:|
| 协调者 `toolsJson`（含 `ask_user_question`） | `7,413 chars (~2,501 tok)` | `4,138 chars (~1,035 tok)` | **字符 `-44.2%` / Token `-58.6%`** |
| Worker `toolsJson`（`4` 工具） | `4,259 chars (~1,712 tok)` | `2,111 chars (~528 tok)` | **字符 `-50.4%` / Token `-69.2%`** |
| `Compact-3k` `peakTok` vs. `(A)` 串行 | `4,126` vs `4,004`（`+3.0%`） | `2,650` vs `4,004`（`-33.8%`） | **逆转 `-36.8 pp`** |
| `Std-12k` `peakTok` vs. `(A)` 串行 | `7,181` vs `15,128`（`-52.5%`） | `5,997` vs `15,128`（`-60.4%`） | **再降 `-7.9 pp`** |
| `Std-12k` `costUnits` vs. 朴素蜂群 `(B)` | `134.87` vs `1,098.64`（`-87.7%`） | `99.95` vs `1,098.64`（`-90.9%`） | **再省 `-3.2 pp`**（较 `A1-1x` `-21.1%`） |

---

## 6. UI 渐进式披露瘦身与 4C 像素终签（`#91` -> `#104`）

全部高阶操作 `100%` 保留并收拢于渐进式披露层级中，在零功能损失前提下显著降低首屏视觉噪音：

- **吸顶 Header 与 `总览` 遥测去重默认折叠：** 顶栏收敛为 `1` 个主 CTA（`继续`/`暂停`）+ `···` 溢出菜单与单一 `缓存 76% · $0.02` 胶囊；`总览` 中的 `Token · KV 缓存` 默认折叠为单行摘要条（预算 `>= 80%` 时自动展开），释放约 `95px` 纵向空间使 **`T1–T5` 首屏完整可见**。
- **单行 `34px` `SwarmDock` 胶囊：** 新增 `@container (max-width: 580px)` 规则，在约 `445px` 窄聊天区内单行完整呈现 `Teamwork · 已暂停 · [缓存 76%] · 2/5 · 1阻塞` + `[插话] · [▶] · [打开面板]`，零截断、零换行。
- **成员卡减负（`<= 2` 主按钮）与 WAI-ARIA `···` 浮层菜单：** 未合入工作树突出 `预览并合入` + `实时动态`；其余低频/危险操作（`撤销此次合入`、`插话改向`、`驳回重做`、`升档 Boost`、`查看会话 (只读)`、红色 `终止`）收入支持键盘与 `Esc` 关闭的 `···` 菜单（真机 `menu_probe: {"opened":true,"closed_on_esc":true,"visible_menu_items":6}`）。
- **6 张真机 Edge Playwright 截图 4C 终签（`@ux-prompt-optimizer` `#104`）：** 首轮渐进式披露 6 张深/浅色截图全部零裁切、零对比度瑕疵、零控制台/页面/HTTP 错误。

---

## 7. 1:1 复刻 Google Antigravity 原生 Swarm UI（`PixelBee` + 温暖六边形蜂巢，`#109` -> `#117`）

在渐进式披露骨架之上零 Canvas、零外链资源完成原生复刻，并由永久契约单测 `5.7`（`test/ui-ux.test.tsx` `23/23 PASS`）锁死：

- **纯 SVG `22×18` `PixelBee` 像素蜜蜂引擎与蜂王暗纹瓷砖：** SSR 安全 SVG 像素蜜蜂（`sw-bee-svg`、`sw-bee-wing-f0`/`f1`、`sw-bee-working`）搭配确定性成员色相（`getBeeAccentColor`）与 `#1C1B22` 六角暗纹蜂王瓷砖（`--sw-queen-tile` / `--sw-queen-pattern`），贯穿 `总览`、`消息板`、`成员与树`、`蜂巢图`、`SwarmDock`、`SwarmCommandCard` 与 `LandDiffModal`。
- **Story-First `总览`（`Overview`）：** 移除旧版 2×2 灰方块 KPI 栅格，替换为 **Goal Hero** 目标卡、多段式 SVG 进度圆环（`2 / 5 项任务已完成`）、嵌入式实时 `previewOnly` 六边形蜂巢（`查看完整蜂巢 →`）、默认折叠的单行 `Token · KV 缓存` 摘要条及 Threads 风格任务行（带 `1x` 像素蜜蜂负责人胶囊）。
- **温暖平顶六边形 `蜂巢图` 与 `3px` 细轨回放器：** 中心金色蜂王格（`协调者 2/5`）环绕色相柔染工蜂六边形格（含绿色周长进度环、Boost 徽标与消息飞弧），底部配备 `⏮ / ◀ / ▶` 与 `3px` 细轨消息回放器（`#7 / #7`）。
- **无边框聊天流 `消息板` 与 `50×44` `2x` `成员与树` 花名册：** 扁平悬停消息行配 `32×28` 像素蜜蜂头像与 `→ @收件人`；`2x` 高清（`44×36` 于 `50×44` 瓷砖）成员花名册默认以 `hidden` 折叠已终止分组，每卡 `<= 2` 个主按钮并收拢 6 项键盘/`Esc` 可闭的 WAI-ARIA `···` 溢出菜单（`menu_probe: {"opened":true,"closed_on_esc":true,"visible_menu_items":6}`）。
- **6 张真机 Edge Playwright 截图 4C 像素终签（`@ux-prompt-optimizer` `#117`）：** 全部 `1440×900` 深/浅色定妆图（`e2e-swarm-dark.png`、`e2e-swarm-light.png`、`e2e-swarm-hive-dark.png`、`e2e-swarm-members-dark.png`、`e2e-swarm-members-menu-dark.png`、`e2e-swarm-board-light.png`）`0` 控制台/页面/HTTP 错误。
- **已更新并对齐的双语文档对：** [`docs/phase6-v02-signoff.md`](phase6-v02-signoff.md) / [`docs/phase6-v02-signoff.zh.md`](phase6-v02-signoff.zh.md)、[`docs/benchmark-and-llmnotbook-compat.md`](benchmark-and-llmnotbook-compat.md) / [`docs/benchmark-and-llmnotbook-compat.zh.md`](benchmark-and-llmnotbook-compat.zh.md)、[`README.md`](../README.md) / [`README.zh.md`](../README.zh.md)、[`packages/dsh-swarm/README.md`](../packages/dsh-swarm/README.md) / [`packages/dsh-swarm/README.zh.md`](../packages/dsh-swarm/README.zh.md) —— 严格 1:1 结构对齐、UTF-8 无 BOM、Unix LF（`CR=0`）、`0` 失效相对链接。
