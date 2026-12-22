# 安全红队、Windows 边界与故障注入审计报告（`dsh-swarm@0.1.0`）

> **双语对照版本：** 英文 1:1 对应版本见 [`docs/security-and-reliability-audit.md`](security-and-reliability-audit.md)。
>
> **审计结论：** **通过 — 零遗留安全隐患（`8/8` 项红队发现全部修复闭环，`14/14` 项 Vitest 安全与混沌测试 100% 通过，`0` TypeScript 错误，`0` 宿主环境污染）。**

---

## 1. 审计范围与威胁模型

`packages/dsh-swarm` 运行于拥有本地文件系统与子进程权限的开发宿主（`@deepseek-ai/dsh@0.3.0-rc.4`）中，连接浏览器/RPC 控制面、HTTP 截图产物路由、Git 工作树子进程、写范围路径守卫以及 zstd 压缩的 JSONL 会话持久化日志。本次红队审计在隔离 Windows 环境（`env\win\node\node.exe` `v24.24.0`）下，对五大信任与可靠性边界实施了系统性对抗测试：

1. **HTTP 产物服务边界（`/api/dsh-swarm/artifact`）：** 强制校验本机所有者身份，将文件读取严格囚禁于会话 `cwd` 与合法子工作树内，阻断 Windows UNC/NTFS 数据流/符号链接路径混淆，并对 `.svg` 图像施加主动脚本沙盒隔离。
2. **RPC 控制面（`/dsh-swarm`）：** 在全部 11 个 RPC 方法上强制校验 `peer.principal.kind === 'owner'`，校验非受信入参类型与体积上限，防止消息板投影失步，并严格锁定根协调者模型以保护 `LLMnotBook` 主代理授权。
3. **Git 工作树与子进程边界（`src/worktree.ts`）：** 根除 Shell 字符串拼接，拦截伪装成命令行选项的参数与越界成员名，保证中文/Unicode/空格/二进制文件在 Windows 下字节级无损合入，并确保无论正常还是损坏悬空的 NTFS 目录联接都绝不误删主仓 `node_modules`。
4. **进程内写范围守卫与只读角色封锁（`installOwnedPathsGuard` 与 `tools.restrict`）：** 在 `inherit` 共享目录模式下抵御 Windows 盘符大小写、`\\?\` 扩展路径前缀、悬空符号链接建档逃逸、`apply_patch` 解析器差异绕过以及辅助编辑工具（`str_replace_editor`）越权写入。
5. **混沌故障与崩溃恢复韧性（`src/store.ts`、`src/sessions.ts`、`src/board.ts`、`src/index.ts`）：** 容忍截断或损坏的 JSONL 记录且不破坏响应式投影，支持进程中途崩溃后通过 `/handoff resume` 完整接管残留工作树并落盘，以及串行收敛高并发 `pause` / `resume` / `cancel` 竞态与成员 LLM 异常风暴。

---

## 2. 红队发现与闭环修复清单（`SEC-1` – `SEC-8`）

消息板 `#91` 报告的 8 项安全与可靠性缺陷已在 `packages/dsh-swarm/src/` 中全部修复，并由 [`packages/dsh-swarm/test/security-fault.test.ts`](../packages/dsh-swarm/test/security-fault.test.ts) 完成确定性回归验证。

| 编号 | 严重度 | 涉及模块 | 漏洞机理与 Windows 边界缺陷 | 已验证的防御性修复方案 |
|---|---|---|---|---|
| `SEC-1` | 高危 | `src/protocol.ts` | `READONLY_ROLE_DENY_TOOLS` 原先未包含 `'str_replace_editor'`，若宿主挂载 `@deepseek-ai/dsh-tool-str-replace-editor`，只读 `verifier`/`critic` 可借 `create`/`str_replace`/`insert` 修改文件。 | 将 `'str_replace_editor'` 纳入 `READONLY_ROLE_DENY_TOOLS`（与 `'write'`、`'edit'`、`'apply_patch'` 一并硬禁用）。 |
| `SEC-2` | 中危 | `src/store.ts` | `getBoardPage` 收到 `{ limit: NaN }` 或非有限数值时，`Math.max(1, Math.min(NaN, 200))` 得 `NaN`，导致 `slice(NaN)` 退化为 `slice(0)` 全量无上限返回历史记录。 | 在 `store.ts` 与 `index.ts` 中对 `limit`（默认 `50`，钳制 `[1, 200]`）及 `beforeSeq` 强制执行 `Number.isFinite` 与 `Math.trunc` 校验。 |
| `SEC-3` | 高危 | `src/sessions.ts` | `pauseAllForRoot` 在 `await agent.whenIdle()` 结束后无条件写入 `status: 'paused'`，若期间并发执行了 `cancel`，会将已终止的协作错误复活为僵尸 `'paused'` 状态。 | 在 `whenIdle()` 后重新读取最新状态，仅当 `state.status === 'active'` 时才允许切入 `'paused'`。 |
| `SEC-4` | 严重 | `src/index.ts` | `/api/dsh-swarm/artifact`：(a) Win32 UNC 路径（`\\host\share\...`）在越界校验前先触发 `existsSync()`，引发内核同步 SMB 阻塞/外连探测；(b) NTFS 备用数据流（`secret.env:leak.png`）可绕过 `.png` 后缀检查；(c) 仓内符号链接（`leak.png -> .env`）绕过 `realpathSync` 前的单次后缀检查；(d) 未校验花名册中伪造的 `workspacePath`。 | 在任何磁盘 I/O 前通过 `isUnsafeRawPath` 拦截 `\0`、UNC/设备前缀（`\\`、`//`）及 NTFS ADS 冒号；限制 `m.workspacePath` 必须位于 `rootCwd` 内；在 `existsSync()` 前先做词法牢笼校验；`realpathSync.native()` 后二次核验 `Object.hasOwn(ARTIFACT_MIME, realExt)`；为 SVG CSP 追加 `; sandbox`。 |
| `SEC-5` | 高危 | `src/index.ts`、`src/board.ts` | `/dsh-swarm` RPC：缺失或非字符串 `sessionId`/`workerName` 触发 `TypeError`（`INTERNAL`）；`postHumanMessage` 缺少超大文本上限；`channel: ""` 绕过 `?? DEFAULT_CHANNEL` 后违反 `boardRecordSchema`（`min(1)`），导致事件被投影静默丢弃并引发 `boardHeadSeq` 序号失步。 | 补齐运行时入参校验（`sessionId <= 256`、`workerName <= 64`、`text <= 32768`、`reason/note <= 4096`），拒绝向 `origin !== undefined` 子会话发起根变更，并将空白频道名统一归一化为 `'main'`。 |
| `SEC-6` | 严重 | `src/worktree.ts` | (a) `createTree` 未校验成员名路径合法性，`collectWorktreeChanges` 未校验 `explicitBaseSha` 即传入 `git diff`；(b) Windows Git 默认 `core.quotepath=true` 将中文文件名转义为八进制引号串（`"\344\270..."`）；(c) 损坏/悬空的 Windows NTFS 联接满足 `existsSync() === false` 但 `lstatSync().isSymbolicLink() === true`，导致清理遗漏或潜在穿透风险。 | 强制执行 `assertSafeWorktreeName`、`/^[0-9a-f]{40,64}$/i` 哈希校验及 `removeTree` 沙盒目录边界检查；为 Git 调用注入 `-c core.quotepath=false` 与 `-z` 零字节分隔解析；改用 `lstatExists` 配合 `unlinkSync` + `rmdirSync` 双重解绑，若 `node_modules` 联接仍存在则立即抛错中止删除。 |
| `SEC-7` | 严重 | `src/worktree.ts` | `installOwnedPathsGuard` 存在三处绕过：(a) `@deepseek-ai/dsh-fs-patch` 会 `trim()` 补丁头前导空白（`"   *** Add File: ../escape.ts"`），而 `extractApplyPatchPaths` 仅匹配行首 `^\*\*\*` 且在 `targets.length === 0` 时默认放行（Fail-Open）；(b) `canonicalizeTargetPath` 使用 `existsSync(cursor)` 对悬空符号链接返回 `false`，允许借悬空链接在工作区外创建新文件；(c) 未拦截 `str_replace_editor` 写命令与 NTFS ADS 冒号。 | 更新 `extractApplyPatchPaths` 兼容前导空白，纳入非 `view` 的 `str_replace_editor` 检查，在 `targets.length === 0` 时强制**默认拒绝（Fail-Closed）**，通过 `lstatSync` + `readlinkSync` 递归解析悬空符号链接（上限 `16` 层防环），并拦截 UNC/ADS/NUL 写入目标。 |
| `SEC-8` | 高危 | `src/index.ts`、`src/board.ts`、`src/tools.ts` | 并发 `pause`/`resume`/`cancel` 调用可能交错覆盖状态；非活跃（`paused`/`cancelled`/`done`）协作下的 `board.postMessage` 仍可能唤醒休眠成员；多成员同时遭遇 LLM 异常时可能刷屏 `[blocked]`；`swarm{action:'add', n}` 缺少分片数量上限。 | 按根会话引入 `withLifecycleLock` 串行锁并在 `cancel` 入口先行卸载协调者作用域；仅在 `latestState.status === 'active'` 时派发唤醒；对 `onWorkerError` 实施按成员 `2000 ms` 节流去重；将单次 `add` 分片数严格限制在 `1..16`。 |

---

## 3. 纵深防御架构摘要

### 3.1 HTTP 产物沙盒牢笼与内容安全加固（`GET /api/dsh-swarm/artifact`）
- **双重身份门禁：** 路由注册声明 `auth: 'required'`，且处理器内部二次强制校验 `peer?.principal?.kind === 'owner'`（`guest`、`anonymous` 或无身份请求一律返回 `403 FORBIDDEN`；非 `GET`/`HEAD` 方法返回 `405`）。
- **零磁盘 I/O 前置 Windows 语法净化：** 在触碰文件系统前直接拒绝 NUL 字节、UNC/设备根路径（`\\`、`//`、`\\?\UNC\`、`\\.\`）及 NTFS 备用数据流冒号，将 Windows 非法 UNC 请求的拒绝耗时从 `> 70,000 ms`（内核 SMB 超时）降至 `< 1 ms`。
- **词法 + 真实路径双层限域：** 候选根目录严格限定于 `resolve(rootCwd)` 及其内部合法子工作树，先完成词法包含校验再调用 `existsSync`，随后通过 `fs.realpathSync.native()` 解析真实路径，封禁 `/.git/` 与 `/.dsh-swarm/.wt-untracked-*` 清单，并对解析后的真实文件后缀再次校验 `Object.hasOwn(ARTIFACT_MIME, realExt)`。
- **主动内容失效保护：** 全量响应附带 `X-Content-Type-Options: nosniff` 与 `Cache-Control: no-store`；`.svg` 响应额外强制下发 `Content-Security-Policy: default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; sandbox`。

### 3.2 Git 子进程边界、Windows 中文编码与 NTFS 联接安全（`src/worktree.ts`）
- **零 Shell 解释器调用：** 对 `src/**` 全部生产源码的静态扫描确认零 `child_process.exec`、`execSync`、`shell: true`、`eval` 或 `new Function`；所有 Git 调用均通过 `execFile('git', ['-c', 'core.quotepath=false', ...])`（`windowsHide: true`）传参并在路径参数前使用 `--` 选项终结符。
- **仓库级互斥锁与零副作用脏快照：** `withRepoLock(rootCwd)` 在进程内串行化同一仓库的 `createTree`、`previewLand`、`landTree`、`removeTree` 与 `pruneOrphanedTrees`；未提交跟踪修改通过 `git stash create`（含 `index.lock` 退避重试）生成快照，失败时显式降级为 `inherit` 而绝不静默丢弃用户代码。
- **先解绑联接再删树铁律：** `unlinkNodeModulesLink` 使用 `lstatSync` 识别正常或悬空的 Windows 目录联接，依次通过 `unlinkSync` / `rmdirSync` 原子移除重解析点并复核；一旦解绑未成功立即抛错中止，从根本上杜绝 `git worktree remove --force` 或 `rmSync(..., { recursive: true })` 穿透误删主仓 `node_modules`。

---

## 4. 红队与故障注入自动化验证矩阵（`14/14` 全通过）

通过隔离 Windows Node 工具链执行（`env\win\node\node.exe` `v24.24.0`，`vitest run test/security-fault.test.ts` -> **`14/14` 用例全通过，耗时 `11.33s`，`exit=0`**）：

| 用例编号 | 覆盖审计面与对抗 / 故障注入向量 | 结果 |
|---|---|---|
| `1.1` | `/api/dsh-swarm/artifact`：`auth: 'required'`、非 `owner` 拒绝（`403`）、`POST`/`PUT`/`DELETE` 拒绝（`405`）、`GET` 与零响应体 `HEAD`（`nosniff`、`no-store`）。 | PASS |
| `1.2` | `/api/dsh-swarm/artifact`：`../` 与 `..\` 穿越、原生 `%2e%2e`/`%5c`/`%00` 编码、Win32 UNC（`\\localhost\c$`、`\\127.0.0.1\share`、`\\?\UNC\...`）及真实 NTFS ADS（`shot.png:evil`、`secret.env:leak.png`）。 | PASS |
| `1.3` | `/api/dsh-swarm/artifact`：指向仓外的目录联接逃逸、仓内符号链接后缀绕过（`leak-env.png -> .env`）、花名册伪造 `workspacePath` 以及 `.git/` 目录隔离。 | PASS |
| `1.4` | `/api/dsh-swarm/artifact`：`.env`/`.json`/`.ts`/内部清单拒绝（`403`）、活跃成员工作树内截图正常读取（`200`）以及 SVG `script-src 'none'` CSP + `nosniff` 响应头。 | PASS |
| `2.1` | `/dsh-swarm` RPC：对全部 11 个方法（`getState`、`pause`、`resume`、`cancel`、`postHumanMessage`、`previewLand`、`exportReport`、`landWorker`、`boostWorker`、`killWorker`、`getBoardPage`）校验非 `owner` 一律返回 `FORBIDDEN`。 | PASS |
| `2.2` | `/dsh-swarm` RPC 模糊测试：空值/原始类型/缺字段、`> 32 KiB` 超大消息防刷、空白消息、`channel: ""` 投影同步、`NaN` 分页上限（`<= 200`）、原型链污染键（`__proto__`、`constructor`）、子会话越权拦截及协调者模型锁。 | PASS |
| `3.1` | `src/**` 静态源码扫描（`0` `shell: true`/`exec`/`eval`）、恶意工作树名称拒绝（`../pwn`、`--delete`、`bad;name`）、`--output=...` `baseSha` 参数注入拦截及 `removeTree` 沙盒外拒删。 | PASS |
| `3.2` | 真实 Windows Git 工作树全生命周期：中文/Unicode 文件名、含空格路径、多层未跟踪子目录及含 NUL/高字节二进制 PNG 的 `previewLand` -> `landTree` -> `removeTree`（SHA-256 逐字节一致、零八进制转义）。 | PASS |
| `3.3` | 主仓 `node_modules` 哨兵文件安全证明：覆盖正常 NTFS 联接、工作树内目标已删除的损坏悬空联接，以及 `.dsh-swarm/worktrees/` 下孤立悬空联接的 `pruneOrphanedTrees` 清理。 | PASS |
| `4.1` | `installOwnedPathsGuard`：Windows 盘符大小写（`F:\` vs `f:/`）、`\\?\` 与 `//?/` 前缀、`..` 穿越、UNC、NTFS ADS、NUL 字节、目录联接逃逸以及**悬空符号链接跨界新建文件逃逸**拦截。 | PASS |
| `4.2` | `installOwnedPathsGuard` 与只读角色封锁：带前导空白的 `apply_patch` 补丁头（`"   *** Add File: ../escape.ts"`）、`Move to` 移出范围、多块夹带、无头补丁默认拒绝（Fail-Closed）及 `str_replace_editor` 写操作拦截。 | PASS |
| `5.1` | 损坏、截断、错误版本号、负数 `seq` 及含 `__proto__` 的 JSONL 插件记录折叠：严格保持 `Object.is` 引用不变性，并在 `215` 条历史消息中准确跳过损坏项。 | PASS |
| `5.2` | 模拟协作中途进程崩溃（工作树含未合入代码时直接销毁 `ctx.fiber.dispose()`）-> 全新 Cordis 实例重载 -> 自动归位 `paused`/`stopped` -> `/handoff resume` 冷唤醒成员续写并合入全部改动至 `done`。 | PASS |
| `5.3` | 成员长请求持锁期间并发触发 `pause` + `resume` + `pause` + `cancel` 竞态（确定性收敛至 `'cancelled'` 且终止后零误唤醒）、3 成员并发 HTTP `502` LLM 异常风暴节流及 `n: 20 > 16` 分片上限拦截。 | PASS |

---

## 5. 环境隔离与文件卫生证明

- **临时沙盒铁律：** [`packages/dsh-swarm/test/security-fault.test.ts`](../packages/dsh-swarm/test/security-fault.test.ts) 的全部用例均严格运行于 `os.tmpdir()`（`dsh-sec-*`）临时目录内，并在 `finally` 中先解除全部 NTFS 重解析点再递归清理。
- **宿主与共享沙盒零触碰：** 审计与测试全程零读写 `C:\Users\TanPowasd\.dsh`、`C:\Users\TanPowasd\.agents` 及 `env\win\sandbox-home`。
- **严格 UTF-8 无 BOM LF 编码：** `packages/dsh-swarm/test/security-fault.test.ts` 与中英双语审计报告均已校验为无 BOM 的 UTF-8 Unix LF 格式（`CR=0, BOM=False, endsLF=True`）。
