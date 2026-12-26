# 架构咨询建议：评估“四大支柱”核心方案（`Git Tree` + `唤醒` + `公共板` + `LLMnotBook`）

> **历史版本说明** 下文保留早期 Handoff 的设计与测试背景。当前插件已将协作与项目记忆拆分。功能配置和开发见[扩展指南](features.zh.md)，LLMnotBook 的直接调用、授权和人工收录流程见[项目记忆](project-memory.zh.md)。

> **文档定位：** 坦诚直率的英文架构咨询建议的 1:1 简体中文镜像（`docs/four-pillar-advisory.zh.md`，精炼紧凑、零废话），对应英文原版 [`docs/four-pillar-advisory.md`](four-pillar-advisory.md)。
>
> **核心结论先行：** **你提出的四大支柱直觉有 80% 是完全正确的。** 我们此前 1,347 行的规范（`docs/dsh-swarm-architecture.zh.md`）在 V1 阶段确实过度设计了（塞入了 7 个工具、5 种记录类型、5 个 UI 界面以及脆弱的 Shell 正则守卫）。将 `dsh-swarm` 聚焦在 **`Git Tree` + `唤醒 (Wakeup)` + `公共板 (Public Board)` + `LLMnotBook`** 上，可以在保留所有真正决定质量的关键杠杆的前提下将 V1 复杂度削减约 70% — **前提是**我们必须工程化绕开 4 个真实存在的运行时陷阱（包括 **`LLMnotBook@0.6.0` 内部的 3 个硬性代码级冲突**），并保留一层约 250 行代码的极小粘合层。

---

## 1. `github.com/TanPowasd/LLMnotBook` 的实盘源码拆解

对 `TanPowasd/LLMnotBook`（`main` 分支，`dsh-llmnotbook@0.6.0`，共 34 个文件，TypeScript）的直接只读检查，同时揭示了一套**经过实战验证的超轻量插件蓝图**以及**三条严格的架构边界**。

### 1.1 `LLMnotBook` 的真实面貌
- **它是一个已在 `dsh@0.3.0-rc.1+` 上真实运行的、零框架膨胀的 `@deepseek-ai/dsh` 插件：**
  - **28 行 `package.json`**（`dsh.bundle.patch: "./cordis.patch.yml"`、`dsh.client.platform: "web"`）、**5 行 `cordis.patch.yml`**（`dataRoot: !!js dshHomePath('llmnotbook')`），以及一个 **11 行的 `esbuild` 打包脚本**（`scripts/build.mjs`）— 零 `tsdown`，零 Typert 代码生成。
  - **基于 `ctx.connection.rpc.handle('/llmnotbook', ...)` 的直接鉴权 RPC 通道**（`LLMnotBook/src/index.ts:49-58`，在 `dsh@0.3.0-rc.4` 的 `dsh-client-connection/src/rpc.ts:183-186` 中依然可用），客户端配合 `ctx.connection.rpc.call('/llmnotbook', ...)` 与 `ctx.sidebarRight.openTabIn(sessionId, kind)`（`LLMnotBook/src/client.tsx:12-13`，已在 `dsh-client-ui-sidebar-right/src/client/service.ts:450` 验证）。*（注意：`LLMnotBook/src/index.ts:27` 将 `connection` 与 `webServer` 放进了顶层 `inject`，导致 `LLMnotBook@0.6.0` 在 `dsh headless` 下会一直处于 `PENDING`/休眠状态 — `dsh-swarm` 必须通过可选的 `ctx.inject(['connection', 'webServer'], ...)` 懒绑定 Web RPC，并参照 `LLMnotBook/src/index.ts:51` 校验 `peer?.principal?.kind === 'owner'`！）*
  - **基于证据的本地项目记忆**，存储在 `$DSH_HOME/llmnotbook/projects/<sha256(normalized_cwd)>/`：只追加 JSONL 证据 + `decision-*.json`（`replaces`/`conflicts`/`supports`）+ `recall-*.json` 授权记录、RRF+MMR 混合检索、任务进度（`@recent`）、到期提醒（`@due`）以及原样引用 `[sourceId#seq · anchorId:Lline]`（`LLMnotBook/src/protocol.ts:4-6`, `LLMnotBook/src/recall.ts:47-66`）。
  - **唯一的只读工具** `notebook_recall(query)`（`host: 'independent'`，固定 Schema，每回合零提示词膨胀）。

### 1.2 `LLMnotBook@0.6.0` 与 Swarm 朴素混用时的三个硬性代码冲突
1. **`Git Tree` 会把 `LLMnotBook` 的项目哈希劈裂（`LLMnotBook/src/core.ts:39,62-71,86-96`, `LLMnotBook/README.md:111`）：**
   `LLMnotBook` 严格按照规范化 `session.header.cwd` 的 SHA-256 隔离归档（*“按创建时的规范化工作目录隔离，工作树各自独立”*）。在 `<repo>/.dsh-swarm/worktrees/w1` 中启动的 worker 会哈希到一个**完全独立且未配置的空项目** — 它根本读不到主仓库的笔记本。**意料之外的隐藏红利（`LLMnotBook/src/core.ts:86-96`）：** 因为 `observe()` 在 `!await db.configured()`（第 `96` 行）时会立即退出，未配置的 worktree `cwd` 反而充当了一个**零成本自动噪音过滤器** — worktree worker 绝不会争抢 `writer.lock` 或用中间工具碎语污染主笔记本，而根协调者经验证的最终总结则会自然归档到主 `cwd` 下！
2. **Worker 被硬编码禁止调用 `notebook_recall`（`LLMnotBook/src/core.ts:152-154`, `LLMnotBook/src/recall.ts:58`）：**
   `readForAgent()` 强制校验 `!session.header.origin && !session.header.parentSession`（`'仅允许本项目主代理。'`）。任何 `origin: 'side'` 或 `origin: 'subagent'` 的 worker 调用 `notebook_recall` 都会收到 `{ status: 'unavailable' }`。
3. **动态模型切换会吊销召回授权（`LLMnotBook/src/core.ts:159`, `LLMnotBook/README.md:69`）：**
   `authorized()` 会检查 `sameRoute(grant?.route, session.requestHeader()?.config) && sameRoute(grant?.route, this.route(id))`。如果**根协调者**动态切换模型（例如切到 `boost` 或触发 429 故障转移），`LLMnotBook` 会立即吊销 `notebook_recall` 权限（`'未授权。'`），直到人类用户在侧边栏重新授权新模型。

### 1.3 干净的集成裁决（零魔改、零重叠）
**公共板与 `LLMnotBook` 是互补关系，绝非重复：**
- **公共板（Public Board）** = *热态、单次运行内的协同*（“此刻谁负责什么、唤醒 `@verifier`、`#14 [done]`”）。
- **`LLMnotBook`** = *冷态、跨会话的已验证项目记忆*（“上周定下的决策、方案 A 为何失败、`@recent` 进度、人工提升的笔记”）。

**不要**削弱 `LLMnotBook` 的守卫，也**不要**在并行 worker 之间共享它的 `writer.lock`。让 `LLMnotBook` 纯粹作为**根协调者**在 Swarm 启动前后的记忆搭档（在 `dsh web`/`desktop` 中自然激活，在 `dsh headless` 下因 `LLMnotBook/src/index.ts:27` 休眠而干净跳过）：
- 根协调者天然满足 `!origin && !parentSession`，运行在主仓库 `cwd`，且始终固定在用户已授权的默认模型上（仅 worker/verifier 切换到 `boost`！）。
- 在生成 worker 之前，协调者调用 `notebook_recall`（`@recent` / 历史决策），将精确的原样引用直接贴进公共板上的 worker 简报。
- 在合入 worktree 之后，协调者将经验证的最终总结写入根会话 — `LLMnotBook` 会自然地在主工作区 `cwd` 下将其归档。

---

## 2. 逐项坦诚审视四大支柱（精华所在 vs. 实际踩坑点）

### 支柱 1：`Git Tree`（`git worktree`）
- **为何是精华：** 真正的 OS 级文件系统与构建隔离（`tsc`、`vitest`、`cargo` 并发跑互不踩踏）— 直接省掉 90% 脆弱的 `pwsh`/`bash` 正则命令拦截启发式逻辑。*（坦诚提醒：worktree 隔离的是并发构建与测试，**并不**能解决两个 worker 逻辑修改同一个文件同一几行带来的合并冲突 — 协调者简报仍必须分配互不重叠的文件切片！）*
- **实战中的 4 个踩坑点：**
  1. **非 Git 目录与零提交仓库：** `git worktree add` 会直接失败。**解法：** 自动探测 Git；若不可用，静默降级为共享 `cwd`（`inherit`）+ 一个约 30 行的 `write`/`edit`/`apply_patch` `ownedPaths` 守卫（V1 不写复杂 Shell 正则解析）。
  2. **未提交的脏改动与未跟踪文件：** `git worktree add --detach HEAD` 会丢失用户未保存/未暂存的改动以及新创建的未跟踪文件 — worker 看到的是过时代码。**解法：** 通过无副作用的 `git stash create` 为已跟踪脏改动生成悬空提交 SHA（*完全不碰工作区也不污染 stash 栈*）-> `git worktree add --detach <wt> <sha>`，同时把体量较小的未忽略未跟踪文件（`git ls-files --others --exclude-standard`）复制到新 worktree 中。
  3. **Windows `node_modules` 与 `EBUSY`/`EPERM` 文件锁：** 新 worktree 缺少被 gitignore 的 `node_modules`（每个 worker 重跑一遍 `npm ci` 既慢又占盘）。**解法：** 在 Windows 上用 NTFS 目录联接（`fs.symlinkSync(src, dst, 'junction')`，POSIX 上用 `'dir'` symlink）将根 `node_modules` 链接进每个 worktree，禁止 worker 在链接的 worktree 内执行装包命令，并且在 `git worktree remove --force` 之前务必先 `whenIdle()` 并销毁 worker 以免触发 Windows 句柄锁。
  4. **回合并 / 落盘（CRITICAL 未跟踪文件丢失陷阱！）：** 普通的 `git diff <baseSha>` **会完全忽略未跟踪的新建文件** — worker 在 `.dsh-swarm/worktrees/w-a` 中新建的任何文件都会被 `land` 静默漏掉，随后被 `kill`（`git worktree remove --force`）**永久删除**！**解法：** `swarm{action:'land', name}` 必须在 worktree 内先执行 **`git add -N -- .`**（对未忽略的新文件标记 intent-to-add），再执行 **`git diff --binary <baseSha>`**，然后通过 **`git apply --3way`** 干净合入主工作树（绝不强改用户分支），同时将 `.dsh-swarm/` 写入 `.git/info/exclude`。

### 支柱 2：`唤醒`（Wakeup）
- **为何是精华：** 通过 `swarm_wait` 零 token 休眠 + 精准 `@name` 唤醒，将空闲等待开销压至零。
- **`dsh@0.3.0-rc.4` 上踩坑点（约 150 行不可或缺的底层胶水）：**
  1. **`ctx.agents` 上的 `origin: 'side'` 与自动恢复陷阱：** `meta: { origin: 'side', parentSession: root.id, cwd }` 让 worker 对主工作区侧边栏隐藏（`dsh-api-session-controller/src/list.ts:181-183`），同时仍可一键点开查看（`dsh-api-session-controller/src/history.ts:72-98`）。由于 `dsh-session-auto-resume/src/index.ts:228,242` 会监听 `origin: 'side'` 会话，销毁前必须先执行 `agent.cancel({ kind: 'parent' })` + `await agent.whenIdle()` 再调用 `handle.dispose()`，且 `setup()` 必须预置固定的 `session/title`（`source: { kind: 'user' }`，`dsh-session-title/src/index.ts:565`）以抑制多余的标题 LLM 请求。
  2. **工具串行顺序与错过唤醒竞态：** `post_message` 与 `swarm_wait` 保持 `isConcurrencySafe: false`，确保同回合 `[post_message, swarm_wait]` 严格按序执行。`swarm_wait(since)` 在调用 `exec.concludeTurn()`（`dsh-tools/src/contracts.ts:366`）前必须原子检查 `seq > since`。
  3. **停止门控与 `/goal` 冲突：** `exec.concludeTurn()` 仍会触发 `agent/turn-stopping`（`dsh-agent-loop/src/agent.ts:378-383`），因此停止门控必须在 `isParkedOnSwarmWait(agent.id)` 时直接短路退出。同时在 `/handoff` 启动时调用 `ctx.goals?.disarm(root)`（`dsh-goal/src/index.ts:292`），防止 `dsh-goal-round-driver` 在协调者休眠时误唤醒它。
  4. **全员休眠死锁：** 用一个 **30 行零 token 的 `setInterval` 看门狗**取代 LLM 监控员，当全员休眠而任务未完成时唤醒 `@coordinator`。
  5. **`origin: 'side'` 的竞争工具防护：** 因为 `dsh-user-questions/src/index.ts:164` 与 `dsh-tool-goal/src/authority.ts:66` 只拦截 `origin === 'subagent'`，所以每个 worker 的 `setup()` 必须调用 `agentCtx.tools.restrict({ deny: ['ask_user_question', 'create_goal', 'update_goal', 'subagent', 'subagent_fork', 'list_subagent_models', 'send_message', 'list_agents', 'wait_agent', 'interrupt_agent', 'workflow', 'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update'] })`，且 `root.ctx` 在 `/handoff` 活跃期间禁用竞争的 `subagent*` 工具。

### 支柱 3：`公共板`（Public Board）
- **为何是精华：** 一条只追加的 `#seq` + `@name` + `[done]`/`[checkpoint]`/`[blocked]` 消息流胜过 7 个僵硬的工作流 CRUD 工具 — 模型遵循自然看板纪律远比维护复杂状态机可靠。
- **踩坑点：**
  1. **上下文膨胀：** `read_board` 默认 `limit = 20` 配合 `since` 与定点 `seqs: [12, 15]`；强制用 `#seq` 指针引用（绝不复述原文）以及仅将 `@name` 用作唤醒门铃（绝不 CC）。
  2. **重载安全的持久化：** 看板与花名册记录通过 `appendPluginRecord()`（`PluginRecordMap`，`ignorable: true`，`dsh-session-store/src/index.ts:156-162`）写入根会话，确保禁用或卸载 `dsh-swarm` 绝不触发 `SessionFormatUnsupportedError`（`dsh-session-persistence/src/storage-contract.ts:58-77`）。

### 支柱 4：`LLMnotBook`（项目记忆）
- **为何是精华：** 免费为 `dsh-swarm` 提供经过验证的跨会话项目记忆、决策冲突历史与 `@recent` 连续性 — 且在 `LLMnotBook` 未安装时零耦合。
- **踩坑点：** 仅当 worker 试图直接调用它或根协调者切换自身模型路由时才会出问题（这两点通过 §1.3 的“仅限根协调者”模式已彻底规避）。

---

## 3. 做减法：砍掉什么 vs. 保留哪些最小必要粘合层

| 维度 | 从原 1,347 行规范中砍掉（留给 V2） | 作为超精简 V1 粘合层保留（约 250 行） |
|---|---|---|
| **LLM 工具** | `handoff_plan`、`handoff_task`、`handoff_phase`（3 个僵硬状态机工具） | **仅保留 4 个工具：** `swarm`、`post_message`、`read_board`、`swarm_wait`（计划与清单精炼发布在看板 `#1` 上） |
| **需求澄清（`grill-me`）** | 独立的 `GRILL` 阶段引擎与 `PlanViewRecord` Schema | **提示词门控：** 遇到模糊 `/handoff` 时，协调者先查 `notebook_recall`，再通过原生 `ask_user_question` 提 <=3 个精炼选择题（headless/`--fast` 自动跳过） |
| **质量（`boost` + `teamwork`）** | 5 档模型矩阵、美元计费引擎、复杂 DAG 环路 UI | **2 个锋利杠杆：** (1) `role: 'verifier'` 硬只读 `restrict({ deny: ['write','edit','apply_patch'] })`；(2) **两档 `boost`**：仅对 `verifier` 与连续失败 2 次的 worker 重试使用单个可选 `config.boostModel`（按照 `dsh-agent-loop/src/agent.ts:291,432` 在 429 时采用日志纯净的 `agent.model.select()` + 结束回合 `followup()`；协调者保持默认模型以保住 `LLMnotBook` 授权！） |
| **文件隔离** | 复杂的 `pwsh`/`bash` Shell 正则命令解析器 | **默认 `Git Tree`（`worktree` + `stash create` + `node_modules` junction + `land`）**；非 Git 回退时用 30 行 `write`/`edit`/`apply_patch` `ownedPaths` 守卫 |
| **Web UI 与 RPC** | Composer Dock、Activity Island、CommandView 卡片、SVG DAG、蜂巢动画、SRC `@Remote()` + 双 projection | **1 个简洁中文优先右侧栏标签页**（消息板 + 成员/工作树 + 一键查看会话与合入），走 `ctx.connection.rpc.handle('/dsh-swarm', ...)` + **11 行 `esbuild` 构建脚本** |

---

## 4. 建议的超精简“四大支柱 + 极小粘合层”V1 蓝图

### 4.1 端到端运行时流程

```text
User: /handoff <目标>  (or `dsh headless "/handoff <目标>"`)
  │
  ▼
[Root Coordinator — Main Repo CWD, User's Default Model]
  ├── 1. Recall (optional): calls `LLMnotBook` `notebook_recall` (@recent / decisions)
  ├── 2. Grill (if ambiguous & interactive): <=3 choices via native `ask_user_question`
  ├── 3. Sizing Law (1 / 2 / 3+): 1-file task -> solo fast-path; 2+ slices -> post Plan on Board #1
  │
  ▼
[Public Board (`plugin:dsh-swarm/board`)  <──>  Wakeup Scheduler + 30-Line Zero-Token Watchdog]
  ├── Worker A (`origin: 'side'`, Git Tree `.dsh-swarm/worktrees/w-a`, default model)
  │     └── edits -> tests -> same-turn `post_message("@verifier [done] ...")` + `swarm_wait` (0 tokens)
  ├── Worker B (`origin: 'side'`, Git Tree `.dsh-swarm/worktrees/w-b`, default model)
  │     └── if 2x failed -> `swarm{action:'model', tier:'boost'}` escalates to `config.boostModel`
  └── Verifier (`origin: 'side'`, read-only `restrict`, `config.boostModel`)
        └── audits worktrees -> posts `@coordinator [done] PASS` + `swarm_wait`
  │
  ▼
[Coordinator Lands & Closes]
  └── `swarm{action:'land'}` applies verified patches -> `kill` prunes worktrees ->
      delivers final Chinese summary in Root Session -> `LLMnotBook` archives naturally!
```

### 4.2 精简包结构（约 10 个文件，约 1,200–1,800 行代码）

```text
packages/dsh-swarm/
├── package.json              # dsh.bundle + dsh.client + engines (28-line LLMnotBook style)
├── cordis.patch.yml          # 5-line top-level YAML array mounting dsh-swarm
├── scripts/build.mjs         # 11-line esbuild dual Host ESM + Browser lazy-CJS bundler
├── locale/{zh.json,en.json}  # Display metadata (en.json probed by dsh-app-boot/src/package-meta.ts:179)
└── src/
    ├── index.ts              # Cordis entry, /handoff & /swarm, optional ctx.inject(['connection','webServer']) /dsh-swarm owner RPC, /goal disarm
    ├── protocol.ts           # Client-safe types, Board/Roster records, Win+POSIX Screenshot: regex
    ├── store.ts              # 2 PluginRecordMap records (board, roster) + 1 compact Zod SessionProjection
    ├── worktree.ts           # Git Tree manager (stash-create, worktree add/land/remove, junction, non-Git fallback)
    ├── sessions.ts           # Wakeup & SwarmSessionManager (origin:'side', fork, settleAndDispose, 2-tier boost + 429)
    ├── board.ts              # Atomic swarm_wait, @mention wake scheduler, stop-gate interlock, 30-line watchdog
    ├── tools.ts              # 4 scoped tools: swarm, post_message, read_board, swarm_wait
    ├── prompt.ts             # Compact scoped prompt (1/2/3+ sizing, zero scouts, grill-me, #seq, LLMnotBook hint)
    ├── client.tsx            # 1 Chinese-first Right-Sidebar Tab (消息板 / 成员与工作树 / 查看会话与合入)
    └── style.css             # Minimal inlined stylesheet
```

### 4.3 极简 4 工具契约（`host: 'independent'`，仅对 Handoff Agent 挂载）

| 工具 | 核心参数 | 核心行为 |
|---|---|---|
| **`swarm`** | `action: 'add'\|'land'\|'model'\|'kill'\|'status'\|'models'`, `name?`, `role?: 'worker'\|'verifier'`, `brief?`, `workspace?: 'tree'\|'inherit'`, `ownedPaths?`, `fork?`, `tier?: 'default'\|'boost'`, `model?` | 在隔离 Git worktree 中生成 `origin: 'side'` worker（Git 可用时默认 `'tree'`，快照明细脏改动与未跟踪文件；否则降级为 `'inherit'` + 30 行文件系统路径守卫）；将已验证的 worktree 改动（`git add -N -- .` -> `git diff --binary` -> `git apply --3way`）合入主工作树（`land`）；切换 worker 模型（`model`）；或干净结算、终止并清理 worktree（`kill`）。 |
| **`post_message`** | `text`（`isConcurrencySafe: false`） | 向 `'plugin:dsh-swarm/board'` 追加 `#seq`，解析 `@mentions` / `[done]` / `[checkpoint]` / `Screenshot:`，并唤醒匹配的同伴。 |
| **`read_board`** | `since?`, `limit?=20`, `seqs?`, `status?`（`isConcurrencySafe: true`） | 返回有界看板增量、定点 `#seq` 帖子，或紧凑的花名册/工作树状态。 |
| **`swarm_wait`** | `since`, `mentions_only?=true`（`isConcurrencySafe: false`） | 原子检查错过消息 -> 若无新消息，通过 `exec.concludeTurn()` 以 0 token 成本挂起。 |

### 4.4 明确建议

**采纳这套“四大支柱 + 极小粘合层”蓝图作为 Phase 4 V1 实施基线**，将 `docs/dsh-swarm-architecture.zh.md` 保留为 **V2 演进参考储备**（仅当真实使用出现需求时再按需引入 SVG DAG、蜂巢视图、多频道或 5 界面联动）：
1. **研发与硬化速度提升约 3–4 倍：** 复用 `LLMnotBook` 已验证的 `esbuild` + `rpc.handle` 机制，约 10 个聚焦文件即可上线，远胜 35 个文件的仪式感工程。
2. **第一天起更高的可靠性：** 真正的 `git worktree` 胜过脆弱的 Shell 正则守卫；4 个自然看板工具胜过 7 个死板的 CRUD 工具；让 `LLMnotBook` 原封不动地留在根协调者上，以零锁争抢和零模型授权冲突 100% 保留其证据溯源与安全保障。
3. **零死胡同：** 由于 `PluginRecordMap` 记录预留了可扩展的 `channel`/`meta` 字段，且 `SwarmSessionManager` 基于已验证的 `origin: 'side'` `ctx.agents` 运行，V2 的所有能力后续均可平滑叠加，无需推倒重写。
