# 端到端 `/handoff` 用户旅程与韧性验证报告（`dsh-swarm@0.1.0`）

> **双语对照：** 英文 1:1 对等版本见 [`docs/handoff-journey-report.md`](handoff-journey-report.md)。
>
> **验收结论：** **通过 — 全部 4 大真实硬核旅程 + 2 项硬化子旅程（`6/6` Vitest 端到端用例 `10.64s` 全绿，`0` TypeScript 错误，`4/4` 旅程实测缺陷已闭环修复，`0` 宿主污染）。**

---

## 1. 北极星目标与验证范围

`packages/dsh-swarm` 始终围绕一条核心产品理念构建——**“虽然是 Swarm，实则是 Handoff 模式”**：用户只需输入一个 `/handoff` 指令，AI 协调者即可自主拆解任务、在隔离工作树中调度多成员并行交付、对高难或连续失败切片升档高推理评审、安全无冲突落盘并清理工作树，最终以极高性价比输出精炼的中文交付报告。

为在真实生产级压力下验证这一北极星目标，[`packages/dsh-swarm/test/handoff-journeys.test.ts`](../packages/dsh-swarm/test/handoff-journeys.test.ts) 全程运行在**真实进程内 `@deepseek-ai/*` Cordis 运行时**（`LlmRuntime`、`JsonlSessionPersistencePlugin`、`PersistedSessionDataService`、`SessionStore`、`SessionProjectionRegistry`、`SqliteSessionQueryEngine`、`SystemPrompt`、`ToolsService`、`CommandRuntime`、`AgentRegistry`、`AgentLoop`、`SessionTitleService`、`GoalService`、`UserQuestionService`）、**真实 Windows Git Worktree**、**真实 `/dsh-swarm` Owner RPC 处理器**以及确定性可编程 `LlmAdapter` 之上，统一通过隔离的 `env\win\node\node.exe`（`v24.24.0`）执行。

---

## 2. 旅程实测发现并闭环修复的内核缺陷（`JRN-1` – `JRN-4`）

全链路端到端实测共在 `packages/dsh-swarm/src/` 中捕获 4 项真实用户体验、重启恢复与并发死锁缺陷（均已通过消息板 `#97` 精准定位提交，由 `@sdk-architect` 在 `#99` 与 `@env-win` 在 `#115` 完成修复，并由回归断言永久锁定）：

| 编号 | 严重度 | 涉及模块 | 旅程摩擦点 / 生产级缺陷 | 已验证架构级修复 |
|---|---|---|---|---|
| `JRN-1` | 高 | `src/index.ts`, `src/store.ts` | 当 `dsh` 进程在协调者活跃回合中崩溃（`coordinator.state === 'working'`）并从 JSONL 重载时，`status` 归位为 `'paused'`、worker 归位为 `'stopped'`，但 `coordinator.state` 仍残留 `'working'`（导致 `/handoff status` 与面板矛盾显示 `已暂停 · 1 工作中`）；同时无头模式裸消息 `/handoff resume` 未被 `agent/inbox/claimed` 拦截。 | `SwarmStore.reconcileAfterRestart` 将残留的协调者 `'working'` 同步归位为 `'waiting'`；`resumeHandoff` 改用 `queueMicrotask` 派发 `rootAgent.followup`；`agent/inbox/claimed` 补齐对裸消息 `/handoff resume`（以及暂停态续跑）的拦截重写，无头 CLI 重启即可一键续跑。 |
| `JRN-2` | 中 | `src/index.ts` | 斜杠命令 `/handoff land <成员>` 调用 `worktrees.landTree` 合入成功后未同步写回 `member.landed = true`——与 `swarm{action:'land'}` 工具及 `/dsh-swarm` `landWorker` RPC 行为不一致，导致 `/handoff export` 与 Web UI 误报 `tree (未合入)`。 | 在 `/handoff land <成员>` 成功分支补齐 `store.saveRoster` 写回 `landed: true`，实现斜杠命令、工具与 RPC 三端语义 100% 一致。 |
| `JRN-3` | 严重 | `src/board.ts` | 在无头单次运行模式（有 `appExit` 无 `webServer`）下，`SwarmBoardRuntime.swarmWait` 先 `await readAllBoardPosts(...)` 再注册 `headlessCoordWaiters`。当消息板超过 200 条触发异步磁盘读盘（`truncatedBeforeSeq > 0`）且 worker 在该异步窗口内发布 `@coordinator [done]` 时，`postMessage` 走 `followup` 而非唤醒等待器，触发 **100% 确定性永久死锁**（且可能用过期快照覆盖并发状态）。 | 在 `await readAllBoardPosts(...)` 之后同步重读 `freshState = store.getState(rootAgent.session)`，按 `seq` 合并 `allPosts` 与 `freshState.board`，在零 `await` 间隙内重检未读唤醒消息后再注册 `headlessCoordWaiters`，并基于 `freshState` 持久化花名册。 |
| `JRN-4` | 中 | `src/sessions.ts` | `agent/error` 监听器缺少 `if (liveEntry.disposing !== null) return` 守卫（`agent/status` 已有该守卫）。当人工插话触发 `kill` 终止运行中 worker（`Journey 3`）时，底层取消若触发 `agent/error` 会向公共板误发 `[blocked] @coordinator` 运行错误告警。 | 在 `SwarmSessionManager` 的 `agent/error` 回调补齐 `if (liveEntry.disposing !== null) return`，确保主动 `kill`/`pause`/`dispose` 清理安静纯净、零误报。 |

---

## 3. 端到端旅程验证矩阵（`6/6` 全部通过）

在隔离 Windows Node（`env\win\node\node.exe` `v24.24.0`）下实测 `vitest run test/handoff-journeys.test.ts --reporter=verbose` -> **`6/6` 通过（耗时 `10.64s`，`exit=0`）**，`tsc --noEmit` -> **`0` 错误**：

| 旅程编号 | 覆盖场景与真实运行时全链路 | 核心已证不变量 | 耗时 | 结果 |
|---|---|---|---|---|
| `Journey 1` | **多切片 Teamwork + Boost 升档闭环 + 冲突安全合入：** `/handoff --team` -> 3 切片 `plan`（`api`、`ui`、`tests` 含 `blockedBy`）-> 2 个隔离 Git 工作树（含根 `node_modules` NTFS 联接）+ 只读 `verifier` -> `verifier` 连续 2 次驳回 `ui` -> `ui` 升档 `tier: 'boost'`（`mock/boost-pro`）并分叉只读 `critic`（`fork: 'ui'`）-> 修复 -> `verifier` PASS -> RPC `previewLand` + `land` `api` -> `ui` 同行冲突（`src/shared.ts`）-> 在保留的工作树中原地解决冲突 -> 二次 `previewLand` + `land` -> `kill` -> 收尾 `[done]` -> `/handoff export` 与 `exportReport` RPC。 | `verifier`/`critic` 零写工具；`critic` 继承 `ui` 完整历史（`forkedFrom: 'ui'`）；`ui` 切换 `boost-pro`（`boostEscalations >= 1`）而根协调者严格锁定 `default-fast`（保护 `LLMnotBook` 授权）；冲突 `land` 保留 `ui` 工作树且主树零 `<<<<<<<` 污染；`git worktree list` 归位为 `1` 且根 `node_modules` 完好；中文 Markdown 导出与 RPC 一致。 | `3984 ms` | PASS |
| `Journey 2` | **中途进程崩溃与重启恢复（`/handoff resume`）：** 活跃 2 切片计划 + 2 个含半成品 WIP 的 Git 工作树 + 公共板 `#1..#5` + 协调者回合进行中（`'working'`）-> `ctx1.fiber.dispose()` 销毁整个 Cordis 上下文模拟崩溃 -> 全新 `ctx2` 重载同一 JSONL 存储 -> `/handoff resume` -> 冷恢复双成员并重连原工作树 -> 分别通过工具与 `/handoff land` 合入 -> `kill` -> `[done]`。 | 重载即时归位 `status: 'paused'`、`coordinator.state: 'waiting'`、worker 为 `'stopped'`，且完整保留 `handoffId`、`plan`、`#1..#5` 与工作树路径；恢复后成员保留崩前上下文与 WIP 文件；公共板 `#seq` 连续单调递增（`1..5 -> 6..`）；工具与 `/handoff land` 均持久化 `landed: true`；全部 4 个 WIP+终稿文件干净落盘。 | `2757 ms` | PASS |
| `Journey 2b` | **无头 CLI 裸消息崩溃恢复（`dsh headless "/handoff resume"`）：** 中途崩溃 -> 启动全新无头 `ctx2`（有 `appExit` 无 `webServer`）-> 发送裸用户消息 `/handoff resume 继续收尾` -> 单次 `await root.whenIdle()`。 | `agent/inbox/claimed` + `agent/pre-step` 自动重挂协调者工具并重写续跑提示；无头回合内 `swarm_wait` 完整等完恢复后的 worker 并在单一连续回合达成 `status: 'done'` 与中文交付总结。 | `127 ms` | PASS |
| `Journey 3` | **协作中途人工插话干预（`/dsh-swarm` `postHumanMessage` RPC）：** `slice-a` 推进且 `slice-b` 处于 LLM 生成中，协调者零消耗停驻于 `swarm_wait` -> Owner RPC 发送 `@coordinator 暂停 slice-b，改用 JWT 方案` -> 协调者立即唤醒，终止旧 `slice-b`，生成新工作树成员 `slice-b-jwt`，双切片合入收尾 `[done]`。 | RPC 立即唤醒 `coordinator`；运行中 `slice-b` 经 `cancel({ kind: 'parent' })` + `whenIdle()` 干净收敛，删除旧工作树并写入含 JWT 原因的永久 `'killed'` 墓碑，公共板 `0` 条误报看门狗 `[blocked]` 消息；`slice-a` 与 `slice-b-jwt` 干净合入 `src/module-a.ts` 与 `src/auth-jwt.ts`。 | `3383 ms` | PASS |
| `Journey 4` | **非 Git 目录 + 无头 CLI 单次执行（`/handoff --fast 修复工具函数`）：** 临时非 Git 目录 + `appExit`（无 `webServer`）+ 配置 `defaultWorkspace: 'tree'` -> 裸用户消息 `/handoff --fast 修复工具函数` -> 单次 `await root.whenIdle()`。 | 自动降级为 `workspaceMode: 'inherit'` 并附中文 `fallbackReason`；`installOwnedPathsGuard` 硬拦截越权 `write('src/secret-config.ts')` 与跨目录 `edit('../outside-escape.ts')`，同时放行 `src/utils.ts` 修复；无头回合内 `swarm_wait` 杜绝提前退出；输出精炼简体中文交付总结。 | `280 ms` | PASS |
| `Journey 4b` | **无头 `swarm_wait` 异步读盘竞态硬化：** 预置 `205` 条消息（`truncatedBeforeSeq > 0`）迫使 `readAllBoardPosts` 走异步磁盘 `session.readEvents()`，并在该窗口内确定性交错注入 worker 的 `@coordinator [done]`。 | 修复前 100% 必现超时死锁（`> 4000 ms`）；`src/board.ts` 合入 `JRN-3` 修复后稳定在 `111 ms` 内唤醒收尾至 `status: 'done'`，零漏唤醒。 | `111 ms` | PASS |

---

## 4. 全旅程验证的核心架构亮点

1. **零 Token 休眠与无头单回合连续性：** 交互/Web 协调者及全部工作成员通过 `exec.concludeTurn()` 与 `!isParkedOnSwarmWait` 门控互锁实现零 Token 休眠；无头单次协调者则通过 `headlessCoordWaiters` 在回合内挂起并叠加读盘后同步重检，彻底避免 `dsh headless` 提前退出或超长看板死锁。
2. **无索引副作用的冲突安全 Git Worktree 合入：** 并行切片在独立游离 Git 工作树中开发并经 Windows NTFS 联接复用根 `node_modules`。`previewLand` 与 `landTree` 在脏工作区或多工作树合入同一文件时采用内存态 `git merge-file -p` 三方合并：遇到同行真实冲突时返回清晰中文提示，同时保证**主树零污染**且**100% 保留冲突工作树**，成员原地对齐即可二次合入。
3. **无状态崩溃重启恢复闭环：** 花名册快照、Teamwork 任务清单、公共板 `#seq` 日志与工作树未跟踪清单均持久化落盘在 zstd 压缩 JSONL（`ignorable: true`）与 `.dsh-swarm/` 目录中，即便宿主进程在回合中途彻底崩溃，也能通过 `/handoff resume` 无损续跑并合入所有崩前进度。
4. **高质量与高性价比兼得的二档 Boost 及 `LLMnotBook` 共存：** 常规切片使用默认高性价比模型，只读 `verifier`/`critic` 与连续 2 次失败切片升档 `tier: 'boost'` 并通过 `fork` 继承排障现场；全程锁定根协调者模型与主仓库 `cwd`，确保 `LLMnotBook` 记忆授权 100% 稳固。

---

## 5. 隔离纪律与文件卫生证明

- **临时目录沙盒隔离：** [`packages/dsh-swarm/test/handoff-journeys.test.ts`](../packages/dsh-swarm/test/handoff-journeys.test.ts) 中全部测试用例均严格运行在 `os.tmpdir()`（`dsh-journey-*`）内，并在 `finally` 中优先解链所有 NTFS `node_modules` 联接后再递归清理。
- **宿主与共享沙盒零触碰：** 全程 `C:\Users\TanPowasd\.dsh`、`C:\Users\TanPowasd\.agents` 与 `env\win\sandbox-home` 均保持 100% 零修改。
- **编码与所有权纪律：** 严格恪守文件所有权（零改动 `src/*`、`env/*` 或其他测试文件）；`test/handoff-journeys.test.ts`、`docs/handoff-journey-report.md` 与 `docs/handoff-journey-report.zh.md` 均已核验为无 BOM UTF-8 且严格 Unix LF 换行（`CR=0, BOM=False, endsLF=True`）。
