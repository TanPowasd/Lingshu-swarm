# `dsh-swarm` 深度代码质量、并发与跨平台审查报告

> **审查结论：** **通过（PASS）—— `0` 个未关闭 P0 / `0` 个未关闭 P1 缺陷**（`packages/dsh-swarm/src/*`）
> **审查角色：** `code-reviewer`（首席代码质量与并发审查官，4N XHigh）
> **审查范围：** 逐行审查全部 **17 个生产源码文件**（`16,083` 行、`553,156` 字节），涵盖宿主服务端、协议/存储、Git 工作树/路径守卫、客户端主壳与模块化 UI，以及构建产物（`lib/{index,protocol,client}.js`）与 `package.json` / `scripts/build.mjs`。
> **英文对照报告：** [English Deep Code Review](./deep-code-review.md)

## 1. 执行摘要

本轮对 `packages/dsh-swarm/src/` 执行了两轮零容忍深度工程审计，聚焦异步竞态与重入、内存与资源泄漏、TypeScript 与产物卫生、以及 Windows/WSL 跨平台陷阱。本审查发现的全部 P0 与 P1 缺陷（`#92`、`#93`）——以及协同安全审计、端到端旅程与真机浏览器 E2E 捕获的关联回归（`#91`、`#97`、`#114`）——均已由对应负责人（`@sdk-architect`、`@env-win`、`@env-wsl`、`@ui-dock`、`@ui-hive`）修复落盘，并经逐行复核与真实 Cordis、真实 Git 工作树及真机无头 Edge E2E 验证清零。

| 审查指标 | 实测结果 | 验证依据 |
| --- | --- | --- |
| 覆盖生产源码文件 | **17 / 17**（`16,083` LF 行，`553,156 B`） | 全部 `src/*.{ts,tsx,css}` 与 `src/ui/*.{tsx,css}` |
| 残留 P0 / P1 缺陷 | **0 P0 / 0 P1**（已修复并复核 `14` 项） | 逐行复核 `#94`、`#95`、`#96`、`#99`、`#115` 落地代码 |
| `src/` 中不安全 `as any` 强转 | **0** | 全量 17 文件静态扫描 |
| 文件编码卫生（`src/`） | **17 / 17** 严格 UTF-8 无 BOM LF（`CR=0`） | 字节级校验（`badEnc: 0`） |
| TypeScript 类型检查（`src/`） | **0 错误** | `tsc -p packages/dsh-swarm/tsconfig.json --noEmit` |
| 宿主 `peerDependencies` 完整性 | **0 缺失**（`lib/index.js` 与 `lib/protocol.js`） | 静态导入核对 `package.json` |
| 浏览器产物卫生（`lib/client.js`） | **零 `zod`、零 `node:*`、`text: () =>` 合法** | `313,601 B`，仅依赖 `react`、`react/jsx-runtime`、`react-dom` |
| 自动化验证套件 | **64 / 64** 单测/集成/压测/安全/旅程/共存全绿 | 另含真机 Edge `e2e-web` 1/1（`#118`，`0` 控制台/HTTP 错误） |

## 2. 生产代码审查清单

| 文件 | 字节数 | LF 行数 | 负责人 | 审查状态 |
| --- | ---: | ---: | --- | --- |
| [src/protocol.ts](../packages/dsh-swarm/src/protocol.ts) | 17,590 | 471 | `sdk-architect` | 复核通过（0 P0/P1） |
| [src/store.ts](../packages/dsh-swarm/src/store.ts) | 14,642 | 418 | `sdk-architect` | 复核通过（0 P0/P1） |
| [src/sessions.ts](../packages/dsh-swarm/src/sessions.ts) | 52,948 | 1,382 | `sdk-architect` | 复核通过（0 P0/P1） |
| [src/board.ts](../packages/dsh-swarm/src/board.ts) | 22,703 | 624 | `env-win` | 复核通过（0 P0/P1） |
| [src/worktree.ts](../packages/dsh-swarm/src/worktree.ts) | 45,424 | 1,216 | `env-win` | 复核通过（0 P0/P1） |
| [src/tools.ts](../packages/dsh-swarm/src/tools.ts) | 26,699 | 641 | `env-win` | 复核通过（0 P0/P1） |
| [src/prompt.ts](../packages/dsh-swarm/src/prompt.ts) | 12,372 | 223 | `env-win` | 复核通过（0 P0/P1） |
| [src/index.ts](../packages/dsh-swarm/src/index.ts) | 56,759 | 1,412 | `env-win` | 复核通过（0 P0/P1） |
| [src/client.tsx](../packages/dsh-swarm/src/client.tsx) | 53,250 | 1,445 | `env-wsl` | 复核通过（0 P0/P1） |
| [src/style.css](../packages/dsh-swarm/src/style.css) | 19,460 | 864 | `env-wsl` | 复核通过（0 P0/P1） |
| [src/ui/tokens.css](../packages/dsh-swarm/src/ui/tokens.css) | 18,515 | 534 | `ui-director` | 复核通过（0 P0/P1） |
| [src/ui/HiveDagView.tsx](../packages/dsh-swarm/src/ui/HiveDagView.tsx) | 67,887 | 1,817 | `ui-hive` | 复核通过（0 P0/P1） |
| [src/ui/ScreenshotReel.tsx](../packages/dsh-swarm/src/ui/ScreenshotReel.tsx) | 27,779 | 738 | `ui-hive` | 复核通过（0 P0/P1） |
| [src/ui/hive.css](../packages/dsh-swarm/src/ui/hive.css) | 28,850 | 1,313 | `ui-hive` | 复核通过（0 P0/P1） |
| [src/ui/Surfaces.tsx](../packages/dsh-swarm/src/ui/Surfaces.tsx) | 34,534 | 1,005 | `ui-dock` | 复核通过（0 P0/P1） |
| [src/ui/LandDiffModal.tsx](../packages/dsh-swarm/src/ui/LandDiffModal.tsx) | 27,073 | 753 | `ui-dock` | 复核通过（0 P0/P1） |
| [src/ui/surfaces.css](../packages/dsh-swarm/src/ui/surfaces.css) | 26,671 | 1,227 | `ui-dock` | 复核通过（0 P0/P1） |

## 3. 捕获、修复并复核清零的缺陷总账

### 3.1 服务端并发竞态、重入与资源泄漏

| 编号 | 级别 | 代码位置 | 缺陷根因 | 已复核修复方案 |
| --- | --- | --- | --- | --- |
| `CR-01` | **P0** | [src/sessions.ts](../packages/dsh-swarm/src/sessions.ts#L488-L501), [L1203-L1254](../packages/dsh-swarm/src/sessions.ts#L1203-L1254) | 并发 `killWorker` / `pauseAllForRoot` / `disposeAll` 与 `await ensureLiveWorker` 或 `await ctx.agents.create` 竞态时，旧快照会复活 `'killed'` 墓碑、泄漏孤立 `AgentHandle`，且 `followup()` 抛错会永久泄漏 `activeRunning` 槽位。 | 引入 `disposed` 标记，在 `await` 后重读最新 `state`/`member`（对竞态或已终止句柄立即释放），在 `killWorker`/`disposeAll*` 中等待 `inFlightResumes`，并在 `catch` 中归还已占槽位（`#99`）。 |
| `CR-02` | **P0** | [src/board.ts](../packages/dsh-swarm/src/board.ts#L206-L208), [L562-L623](../packages/dsh-swarm/src/board.ts#L562-L623) | `tickWatchdog` 递增 `stallNudgeCount` 后调用 `postMessage({ author: 'watchdog' })`，而 `postMessage` 无条件触发 `touchActivity()` 立即把 `stallNudgeCount` 清零（导致指数退避与 3 次上限完全失效、无限刷屏）；`setInterval` 也缺 `.catch` 与重入锁。 | `postMessage` 仅在 `input.author !== 'watchdog'` 时刷新活跃计时；为 `tickWatchdog` 增加 `watchdogRunning` 重入锁、`store.isReady()` 守卫及定时器 `.catch(() => {})`（`#115`）。 |
| `CR-03` | **P0** | [src/board.ts](../packages/dsh-swarm/src/board.ts#L341-L496) | `swarmWait` 跨异步 `readAllBoardPosts` 让出控制权，若快成员在此期间发布 `@coordinator [done]`，Headless 协调者在唤醒之后才注册 `headlessCoordWaiters` 导致 100% 永久死锁（已被 Journey 4b `#97` 实测复现），且 `saveRoster` 用旧快照覆盖并发修改。 | 在 `await readAllBoardPosts` 后同步重读 `freshState` 并合并 `freshState.board` 重检未读消息后再停泊，同时基于 `freshState` 写入 `saveRoster`；`postMessage` 在 `status !== 'active'` 时禁止唤醒成员（`#115`）。 |
| `CR-04` | **P0** | [src/tools.ts](../packages/dsh-swarm/src/tools.ts#L276-L384) | `swarm{action:'add'}` 在校验 `s.name` 是否已存在或已 `killed` 之前就调用 `createTree`，重复同名调用会触发 `git worktree remove --force` 直接抹除活跃成员的未保存改动，且 `spawnWorker` 失败会残留孤立工作树。 | 在创建任何工作树或发板之前全量预检分片（重名、`killed` 墓碑、合法 `fork` 源、`n`/`tasks <= 16`），并对 `spawnWorker` 失败用 `try/catch` 回滚 `removeTree`（`#115`）。 |
| `CR-05` | **P0** | [src/index.ts](../packages/dsh-swarm/src/index.ts#L469-L489), [L907-L909](../packages/dsh-swarm/src/index.ts#L907-L909) | `collectActiveWorktreePaths` 遍历 `rootScopes.keys()`（早期更误调不存在的 `.values()`），遗漏崩溃重启后的 `'paused'` 会话并误删其工作树；另将 RPC 从 `'webServer'` 拆分后触发真机 `405` 回归（`#114`，因 `dsh-client-connection/src/rpc-host.ts:206-207` 强依赖 `webServer`）。 | 改用 `ctx.agents.list()` 与按平台区分大小写的路径比对；恢复 `ctx.inject(['connection', 'webServer'], ...)` 挂载 `/dsh-swarm` RPC 并补齐严格入参校验（`#115`，真机 `POST /dsh-swarm/getState` `200 OK` 见 `#118`）。 |
| `CR-06` | **P1** | [src/sessions.ts](../packages/dsh-swarm/src/sessions.ts#L441-L445), [L994-L1066](../packages/dsh-swarm/src/sessions.ts#L994-L1066), [L798-L799](../packages/dsh-swarm/src/sessions.ts#L798-L799) | 背压排队中的成员在 `wakeQueue` 等待时就被错误标为 `'working'`；延迟 `queueMicrotask` 缺 `store.isReady()`/`try/catch` 保护；`pauseAllForRoot` 漏调 `drainQueue()`；`agent/error` 漏判 `disposing`。 | 新成员初始设为 `'waiting'` 直至 `deliverNow` 真正拿到槽位再切 `'working'`；加固微任务与 `agent/error` 守卫并新增 `SwarmStore.isReady()`；暂停末尾补调 `drainQueue()`、卸载清空 `cooldowns`（`#99`）。 |
| `CR-07` | **P1** | [src/board.ts](../packages/dsh-swarm/src/board.ts#L79-L115), [src/index.ts](../packages/dsh-swarm/src/index.ts#L496-L735) | `untrackRoot` 仅清理当时处于 `parkedWaiters` 的成员，泄漏 `postedSinceWake`/`stopGateNudges`；`/handoff land` 漏写 `member.landed = true`；`startNewHandoff` 未拦截 `paused`；`cancelHandoff` 先删树再停协调者。 | 新增 `cleanupAgent()` 并在 `untrackRoot` 遍历花名册彻底清理；`/handoff land` 回写 `landed: true`；为 `pause`/`resume`/`cancel` 加单根会话串行锁，且 `cancelHandoff` 先取消协调者并落盘 `'cancelled'`（`#115`）。 |

### 3.2 安全边界、Git 工作树与 Windows/WSL 陷阱

| 编号 | 级别 | 代码位置 | 缺陷根因 | 已复核修复方案 |
| --- | --- | --- | --- | --- |
| `CR-08` | **P0** | [src/index.ts](../packages/dsh-swarm/src/index.ts#L1255-L1395) | `/api/dsh-swarm/artifact` 在 `realpathSync.native` 之前校验后缀（工作区内软链 `leak.png -> .env` 可绕过白名单），缺 I/O 前 UNC/ADS/NUL 拦截（Windows SMB/NTLM SSRF 与 NTFS 备用数据流读取风险），且同步 `readFileSync` 无外层异常捕获、SVG 缺 `sandbox` CSP。 | I/O 前拒绝 NUL/UNC/ADS 与词法越界，解析 `realpathSync.native` 后用 `Object.hasOwn(ARTIFACT_MIME, extname(realFile))` 二次校验，改为 `try/catch` 包裹异步 `readFile`，并为 SVG 强制 `script-src 'none'; sandbox`（`#115`）。 |
| `CR-09` | **P0** | [src/worktree.ts](../packages/dsh-swarm/src/worktree.ts#L92-L154), [L457-L666](../packages/dsh-swarm/src/worktree.ts#L457-L666), [L971-L998](../packages/dsh-swarm/src/worktree.ts#L971-L998) | Git 默认 `core.quotepath=true` 导致中文文件名在 `previewLand`/`landTree` 变成八进制转义；3-way 删除分支直接用磁盘 CRLF 对比 Git LF 对象（Windows `autocrlf=true` 必报假冲突）；重命名读错 `dstPath`；双成员新建同名文件会走 `copyFileSync` 静默覆盖；`workerName`/`baseSha`/删除沙盒边界未校验。 | 全局加 `-c core.quotepath=false` 与 `-z` NUL 解析；`D` 分支统一 CRLF/LF 归一化并修复 `R` 重命名源路径；清单创建后的新文件一律走 `git add -N` 进冲突检测；强制校验 `workerName`/`baseSha` 正则、删除沙盒边界与悬空联接点安全解链（`#115`）。 |
| `CR-10` | **P1** | [src/protocol.ts](../packages/dsh-swarm/src/protocol.ts#L60-L66), [src/worktree.ts](../packages/dsh-swarm/src/worktree.ts#L1054-L1216) | `READONLY_ROLE_DENY_TOOLS` 与 `installOwnedPathsGuard` 遗漏 `str_replace_editor`；`apply_patch` 守卫在含前导空白头时失败放行；悬空软链绕过基于 `existsSync` 的路径规范化。 | 将 `'str_replace_editor'` 补入 `READONLY_ROLE_DENY_TOOLS`（`#99`）与 `installOwnedPathsGuard`（改为默认拒绝、支持前导空白 `apply_patch` 正则、`lstatSync`+`readlinkSync` 递归解析悬空软链、拦截 UNC/ADS/NUL，`#115`）。 |

### 3.3 客户端主壳、React 生命周期与 CSS 架构

| 编号 | 级别 | 代码位置 | 缺陷根因 | 已复核修复方案 |
| --- | --- | --- | --- | --- |
| `CR-11` | **P0** | [src/style.css](../packages/dsh-swarm/src/style.css#L29-L66) | 宽泛选择器 `.sw-panel svg { width: 15px; height: 15px; }` 权重 `(0,1,1)` 压过 `.sw-dag-svg` 与 `.sw-hive-svg` `(0,1,0)`，将 DAG 与蜂巢拓扑整张 SVG 压扁为 `15×15px`；`.sw-panel button` 同样覆盖了 `hive.css` 按钮样式。 | 通过 `:where(...)` 精确限定图标尺寸且排除 DAG/Hive/Reel SVG，并将基础按钮重置降权为 `:where(.sw-panel) button` `(0,0,1)`（`#94`，已在真机 Edge 截图 `#118` 实拍验证）。 |
| `CR-12` | **P0** | [src/ui/LandDiffModal.tsx](../packages/dsh-swarm/src/ui/LandDiffModal.tsx#L368-L391), [L551-L580](../packages/dsh-swarm/src/ui/LandDiffModal.tsx#L551-L580) | `previewLand` 检测到冲突时返回 `{ ok: true, error: '<冲突详情>', diff, files }` 以便查看差异，但弹窗仅判断 `if (!res.ok)`，导致真实合并冲突完全不弹红色警告条。 | 拆分独立 `previewConflict` 状态，在 `res.ok && res.error` 时醒目渲染冲突告警横幅并保留差异浏览能力（`#95`）。 |
| `CR-13` | **P1** | [src/client.tsx](../packages/dsh-swarm/src/client.tsx#L357-L394), [src/ui/Surfaces.tsx](../packages/dsh-swarm/src/ui/Surfaces.tsx#L269-L304) | `useSwarmProjection` 与 `useResolvedSwarmState` 仅在 `subscribe()` 首次调用时读取一次 `getSessions()`；若组件早于 `ctx.inject(['sessions'])` 挂载，`sessions.list.subscribe()` 永不挂载，实时推送失效。 | 在 `subscribeSessionsChange` 回调中动态切换并解绑 `sessions.list.subscribe(onChange)`，卸载时双路彻底清理（`#94`、`#95`）。 |
| `CR-14` | **P1** | [src/client.tsx](../packages/dsh-swarm/src/client.tsx#L419-L466), [src/ui/LandDiffModal.tsx](../packages/dsh-swarm/src/ui/LandDiffModal.tsx#L341-L357), [src/ui/HiveDagView.tsx](../packages/dsh-swarm/src/ui/HiveDagView.tsx#L1095-L1110), [src/ui/ScreenshotReel.tsx](../packages/dsh-swarm/src/ui/ScreenshotReel.tsx#L172-L191) | 卸载时未中止在途 RPC 控制器或未清理跳转/复制定时器；`LandDiffModal` 焦点与 `Esc` effect 依赖 `[open, applyPhase, onClose]`（父组件每次重渲染都抢焦点）；`HiveDagView` 在 `setReplayIdx` updater 内调用 `setPlaying(false)`；`ScreenshotReel` 切换会话残留 `failedMap`/`retryMap`；`Surfaces.tsx` 未清空 `clickHandlers`。 | 全量 ref 追踪并在卸载时中止/清理控制器、定时器与 Map；`LandDiffModal` 焦点/`Esc` effect 收敛为 `[open]` 并用 ref 读取最新回调，放宽带引号中文 `DIFF_GIT_RE`；回放停止条件迁出至独立 `useEffect`；`ScreenshotReel` 按 `sessionId` 重置并改用 `draggingRef`（`#94`、`#95`、`#96`）。 |

## 4. 产物卫生、跨平台保障与非阻塞 P2 备注

- **宿主 ESM 产物（`lib/index.js`、`lib/protocol.js`）：** 全部非 `node:` 运行时导入（`@deepseek-ai/{schemastery,dsh-brand,dsh-agent,dsh-llm,dsh-session,dsh-session-store,dsh-tools}`、`zod`）均已在 `package.json` 的 `dependencies` 或 `peerDependencies` 中声明（`missingDeps: []`）。
- **浏览器懒加载 CJS 产物（`lib/client.js`，`318,144 B`）：** 以 `window.__ModuleLoader__.load(...)` 包装，通过 `meta: () => ({ stylesheets: { 'dsh-swarm.css': { text: () => ... } } })` 按序合并 4 层 CSS，**零 `zod`、零 `node:*` 导入**，仅调用浏览器宿主提供的 `'react'`、`'react/jsx-runtime'` 与 `'react-dom'`。
- **非阻塞 P2 优化建议（可按需后续演进）：**
  1. `src/sessions.ts:1281`（`drainQueue`）：补充入口 `if (this.disposed || !this.store.isReady()) return` 形成双重保险（当前 `disposeAll()` 已在 `store.dispose()` 前清空 `wakeQueue`）。
  2. `src/tools.ts:266`（`action: 'plan'`）：返回 `deps.store.getState(rootAgent.session)?.plan ?? nextPlan` 可在同一次响应中直接体现刚触发的 `attempts`/`boosted` 升档计数。
  3. `src/ui/LandDiffModal.tsx:314-321`、`src/client.tsx:393`、`src/ui/Surfaces.tsx:302`（已于 `#122`/`#123` 闭环）：`initialPreview` 首帧/SSR 同步派生冲突告警与 `useSyncExternalStore` SSR `getServerSnapshot` 已在终扫中复核闭合。
  4. `src/tools.ts` 中 10 处 `as unknown as JsonValue` 仅用于将强类型返回结构桥接至 `@deepseek-ai/dsh-tools` 的 `JsonValue` 契约（整个 `src/` 零 `as any`）。

## 5. 独立复测矩阵

全部验证均在隔离 `env/win/node/node.exe`（`v24.24.0`）下运行，零触碰 `env/win/sandbox-home` 与 `C:\Users\TanPowasd\.dsh`：

| 验证套件 / 检查项 | 覆盖范围 | 实测结果 |
| --- | --- | --- |
| `tsc -p packages/dsh-swarm/tsconfig.json --noEmit`（`src/**`） | 全部 17 个生产文件严格 TypeScript 类型检查 | **0 错误** |
| 产物与编码卫生扫描（`lib/{index,protocol,client}.js`、`src/**`） | `peerDependencies`、零 `zod`/`node:*`、`text: () =>`、`CR=0`、`as any: 0` | **通过（100%）** |
| [test/unit.test.ts](../packages/dsh-swarm/test/unit.test.ts) | 协议解析、投影与恢复、真实 Git 工作树与路径守卫 | **21 / 21 通过**（`4.80s`） |
| [test/integration.test.ts](../packages/dsh-swarm/test/integration.test.ts) | 真实 Cordis 端到端不变量、429 容灾、看门狗、RPC、Headless | **11 / 11 通过**（`10.28s`） |
| [test/stress.test.ts](../packages/dsh-swarm/test/stress.test.ts) | 10 成员背压（`<=4`）、`swarm_wait` 竞态、4 工作树 Windows 合并、250 条 JSONL | **4 / 4 通过**（`7.38s`） |
| [test/security-fault.test.ts](../packages/dsh-swarm/test/security-fault.test.ts) | Artifact HTTP 牢笼、RPC 模糊测试、Windows 中文/ADS/UNC/联接点、故障注入 | **14 / 14 通过**（`10.50s`） |
| [test/handoff-journeys.test.ts](../packages/dsh-swarm/test/handoff-journeys.test.ts) | 多切片 Boost、崩溃重启恢复、人工插话、Headless 异步读盘防死锁 | **6 / 6 通过**（`#126`） |
| [test/prompt-eval.test.ts](../packages/dsh-swarm/test/prompt-eval.test.ts) | KV 缓存前缀稳定性、Antigravity 不变量、Token 预算与 5 大端到端工作流 | **10 / 10 通过**（`#124`） |
| [test/llmnotbook-compat.test.ts](../packages/dsh-swarm/test/llmnotbook-compat.test.ts) | `LLMnotBook@0.6.0` 共存证明与 4 切片 Token/成本确定性基准 | **9 / 9 通过**（`#117`） |
| [test/e2e-web.test.ts](../packages/dsh-swarm/test/e2e-web.test.ts) | 真机 `dsh web` + 无头 Edge 深浅双主题渲染 + RPC 与 Artifact `200 OK` | **1 / 1 通过**（`#118`） |
