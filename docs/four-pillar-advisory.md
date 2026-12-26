# Architectural Advisory: Evaluating the 4-Pillar Core (`Git Tree` + `Wakeup` + `Public Board` + `LLMnotBook`)

> **Historical baseline** This document covers an earlier Handoff design. Collaboration and project memory now run independently. See the [feature guide](features.md) for current development and configuration, and [project memory](project-memory.md) for direct recall, grants and manual review.

> **Document Role:** Candid English Design Advisory (`docs/four-pillar-advisory.md`, concise, zero bloat).
> Companion 1:1 Simplified Chinese mirror (`docs/four-pillar-advisory.zh.md`) maintained by `@env-win` after verification.
>
> **Bottom Line Up Front:** **Your 4-pillar instinct is 80% right.** Our previous 1,347-line spec (`docs/dsh-swarm-architecture.md`) over-built V1 with 7 tools, 5 record types, 5 UI surfaces, and fragile shell-regex guards. Centering `dsh-swarm` on **`Git Tree` + `Wakeup` + `Public Board` + `LLMnotBook`** cuts V1 complexity by ~70% while keeping every genuine quality lever—**provided** we engineer around 4 real runtime traps (including **3 hard code-level collisions inside `LLMnotBook@0.6.0`**) and keep a tiny ~250-LOC glue layer.

---

## 1. Ground-Truth Dissection of `github.com/TanPowasd/LLMnotBook`

Direct read-only inspection of `TanPowasd/LLMnotBook` (`main`, `dsh-llmnotbook@0.6.0`, 34 files, TypeScript) reveals both a **proven ultra-lean plugin blueprint** and **three strict architectural boundaries**.

### 1.1 What `LLMnotBook` Actually Is
- **A live, battle-tested `@deepseek-ai/dsh` plugin** already running on `dsh@0.3.0-rc.1+` with zero framework bloat:
  - **28-line `package.json`** (`dsh.bundle.patch: "./cordis.patch.yml"`, `dsh.client.platform: "web"`), **5-line `cordis.patch.yml`** (`dataRoot: !!js dshHomePath('llmnotbook')`), and an **11-line `esbuild` bundler** (`scripts/build.mjs`)—zero `tsdown`, zero Typert codegen.
  - **Direct authenticated RPC channel** via `ctx.connection.rpc.handle('/llmnotbook', ...)` (`LLMnotBook/src/index.ts:49-58`, still live in `dsh@0.3.0-rc.4` at `dsh-client-connection/src/rpc.ts:183-186`) paired with `ctx.connection.rpc.call('/llmnotbook', ...)` and `ctx.sidebarRight.openTabIn(sessionId, kind)` (`LLMnotBook/src/client.tsx:12-13`, verified at `dsh-client-ui-sidebar-right/src/client/service.ts:450`). *(Caveat: `LLMnotBook/src/index.ts:27` puts `connection` and `webServer` in top-level `inject`, so `LLMnotBook@0.6.0` stays `PENDING`/dormant in `dsh headless`—`dsh-swarm` must bind Web RPC lazily via optional `ctx.inject(['connection', 'webServer'], ...)` with `peer?.principal?.kind === 'owner'` per `LLMnotBook/src/index.ts:51`!)*
  - **Evidence-grounded local project memory** stored under `$DSH_HOME/llmnotbook/projects/<sha256(normalized_cwd)>/`: append-only JSONL evidence + `decision-*.json` (`replaces`/`conflicts`/`supports`) + `recall-*.json` grants, hybrid RRF+MMR search, task progress (`@recent`), due reminders (`@due`), and verbatim citations `[sourceId#seq · anchorId:Lline]` (`LLMnotBook/src/protocol.ts:4-6`, `LLMnotBook/src/recall.ts:47-66`).
  - **Single read-only tool** `notebook_recall(query)` (`host: 'independent'`, fixed schema, zero per-turn prompt bloat).

### 1.2 Three Hard Code Collisions in `LLMnotBook@0.6.0` (If Mixed Naively With Swarm)
1. **`Git Tree` Splits `LLMnotBook`'s Project Hash (`LLMnotBook/src/core.ts:39,62-71,86-96`, `LLMnotBook/README.md:111`):**
   `LLMnotBook` keys archives strictly by canonical `session.header.cwd` SHA-256 (*"按创建时的规范化工作目录隔离，工作树各自独立"*). A worker spawned in `<repo>/.dsh-swarm/worktrees/w1` hashes to a **separate unconfigured project**—it cannot read the main repo's notebook. **Hidden silver lining (`LLMnotBook/src/core.ts:86-96`):** because `observe()` exits immediately on `!await db.configured()` (line `96`), unconfigured worktree `cwd`s act as an **automatic zero-cost noise filter**—worktree workers never touch `writer.lock` or pollute the main notebook with intermediate tool chatter, while the root coordinator's verified summary archives cleanly under the main `cwd`!
2. **Workers Are Hard-Blocked From `notebook_recall` (`LLMnotBook/src/core.ts:152-154`, `LLMnotBook/src/recall.ts:58`):**
   `readForAgent()` enforces `!session.header.origin && !session.header.parentSession` (`'仅允许本项目主代理。'`). Every `origin: 'side'` or `origin: 'subagent'` worker calling `notebook_recall` receives `{ status: 'unavailable' }`.
3. **Dynamic Model Switching Revokes Recall Grants (`LLMnotBook/src/core.ts:159`, `LLMnotBook/README.md:69`):**
   `authorized()` checks `sameRoute(grant?.route, session.requestHeader()?.config) && sameRoute(grant?.route, this.route(id))`. If the **root coordinator** dynamically switches models (e.g., `boost` or 429 failover), `LLMnotBook` immediately revokes `notebook_recall` (`'未授权。'`) until the human re-authorizes the new model in the sidebar.

### 1.3 Clean Integration Verdict (Zero Hacks, Zero Overlap)
**Public Board and `LLMnotBook` are complementary, NOT redundant:**
- **Public Board** = *hot, intra-run coordination* ("who owns what right now, wake `@verifier`, `#14 [done]`").
- **`LLMnotBook`** = *cold, verified cross-session memory* ("what was decided last week, why approach A failed, `@recent` progress, human-promoted notes").

Do **NOT** weaken `LLMnotBook`'s guards or share its `writer.lock` across parallel workers. Keep `LLMnotBook` exclusively as the **Root Coordinator's** pre-swarm & post-swarm memory partner (naturally active in `dsh web`/`desktop`, cleanly skipped in `dsh headless` where `LLMnotBook/src/index.ts:27` is dormant):
- The root coordinator has `!origin && !parentSession`, lives in the main repo `cwd`, and stays pinned to the user's authorized default model (only workers/verifiers switch to `boost`!).
- Before spawning workers, the coordinator calls `notebook_recall` (`@recent` / prior decisions) and pastes exact verbatim citations into worker briefs on the Public Board.
- After landing worktrees, the coordinator writes the final verified summary into the root session—where `LLMnotBook` archives it naturally under the main workspace `cwd`.

---

## 2. Candid Critique of Each Pillar (What's Gold vs. Where It Bites)

### Pillar 1: `Git Tree` (`git worktree`)
- **Why It's Gold:** Real OS-level filesystem and build isolation (`tsc`, `vitest`, `cargo` run concurrently without clobbering) — eliminates 90% of the need for fragile `pwsh`/`bash` regex command-blocking heuristics. *(Note candidly: worktrees isolate concurrent builds/tests, **not** logical edits to the same lines of a shared file—coordinator briefs must still assign disjoint file slices!)*
- **Where It Bites in Practice (4 Real Failure Modes):**
  1. **Non-Git folders & 0-commit repos:** `git worktree add` fails immediately. **Fix:** Auto-detect Git; if unavailable, silently degrade to shared `cwd` (`inherit`) + a tiny ~30-line `write`/`edit`/`apply_patch` `ownedPaths` guard (skip shell-regex parsing in V1).
  2. **Uncommitted dirty & untracked files:** `git worktree add --detach HEAD` omits the user's unsaved/unstaged edits and untracked files—workers see stale code. **Fix:** Snapshot tracked dirty edits via non-mutating `git stash create` (mints a dangling commit SHA *without* touching the working tree or stash stack!) -> `git worktree add --detach <wt> <sha>`, AND copy small non-ignored untracked workspace files (`git ls-files --others --exclude-standard`) into the new worktree.
  3. **Windows `node_modules` & `EBUSY`/`EPERM` locks:** Fresh worktrees lack gitignored `node_modules` (re-running `npm ci` per worker is painfully slow and bloated). **Fix:** Link root `node_modules` into each worktree via NTFS directory junction (`fs.symlinkSync(src, dst, 'junction')` on Windows, `'dir'` symlink on POSIX), forbid workers from running package installs inside linked worktrees, and always `whenIdle()` + dispose workers BEFORE `git worktree remove --force` to avoid Windows handle locks.
  4. **Merge-back / Landing (CRITICAL Untracked-File Data-Loss Trap!):** Plain `git diff <baseSha>` **completely ignores untracked new files**—any brand-new file a worker creates would be silently dropped by `land` and then **permanently deleted** by `kill` (`git worktree remove --force`)! **Fix:** `swarm{action:'land', name}` MUST run **`git add -N -- .`** (intent-to-add on non-ignored untracked files) inside the worktree before **`git diff --binary <baseSha>`**, then apply cleanly to the main tree via **`git apply --3way`** (never force-mutating user branches), while keeping `.dsh-swarm/` inside `.git/info/exclude`.

### Pillar 2: `Wakeup` (唤醒)
- **Why It's Gold:** Zero-token sleeping via `swarm_wait` + targeted `@name` wakeups cuts idle token burn to zero.
- **Where Naive Wakeup Bites in `dsh@0.3.0-rc.4` (~150 LOC of Non-Negotiable Plumbing):**
  1. **`origin: 'side'` on `ctx.agents` + auto-resume trap:** `meta: { origin: 'side', parentSession: root.id, cwd }` keeps workers out of the Workspace sidebar (`dsh-api-session-controller/src/list.ts:181-183`) while staying 1-click inspectable (`dsh-api-session-controller/src/history.ts:72-98`). Because `dsh-session-auto-resume/src/index.ts:228,242` observes `origin: 'side'`, teardown MUST run `agent.cancel({ kind: 'parent' })` + `await agent.whenIdle()` BEFORE `handle.dispose()`, and `setup()` MUST pre-seed a pinned `session/title` (`source: { kind: 'user' }`, `dsh-session-title/src/index.ts:565`) to prevent extra title-LLM calls.
  2. **Sequential tool order & missed-wakeup race:** Keep `isConcurrencySafe: false` on `post_message` and `swarm_wait` so same-turn `[post_message, swarm_wait]` runs sequentially. `swarm_wait(since)` MUST atomically check `seq > since` before calling `exec.concludeTurn()` (`dsh-tools/src/contracts.ts:366`).
  3. **Stop-gate & `/goal` collision:** `exec.concludeTurn()` still emits `agent/turn-stopping` (`dsh-agent-loop/src/agent.ts:378-383`), so the stop-gate MUST short-circuit on `isParkedOnSwarmWait(agent.id)`. Also call `ctx.goals?.disarm(root)` on `/handoff` start (`dsh-goal/src/index.ts:292`) so `dsh-goal-round-driver` doesn't spuriously wake a parked coordinator.
  4. **All-asleep deadlock:** Replace an LLM monitor with a **30-line zero-token `setInterval` watchdog** that wakes `@coordinator` if all members are sleeping while work remains incomplete.
  5. **Competing-tool guard on `origin: 'side'`:** Because `dsh-user-questions/src/index.ts:164` and `dsh-tool-goal/src/authority.ts:66` block only `origin === 'subagent'`, every worker `setup()` MUST call `agentCtx.tools.restrict({ deny: ['ask_user_question', 'create_goal', 'update_goal', 'subagent', 'subagent_fork', 'list_subagent_models', 'send_message', 'list_agents', 'wait_agent', 'interrupt_agent', 'workflow', 'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update'] })`, and `root.ctx` denies competing `subagent*` tools while `/handoff` is active.

### Pillar 3: `Public Board` (公共板)
- **Why It's Gold:** One append-only `#seq` + `@name` + `[done]`/`[checkpoint]`/`[blocked]` feed beats 7 rigid workflow CRUD tools—models follow natural board discipline far more reliably.
- **Where It Bites:**
  1. **Context bloat:** Default `read_board` to `limit = 20` with `since` and targeted `seqs: [12, 15]`; enforce `#seq` references (never re-quote) and `@name` as wakeup doorbell only (never CC).
  2. **Reload-safe persistence:** Persist board + roster entries via `appendPluginRecord()` (`PluginRecordMap`, `ignorable: true`, `dsh-session-store/src/index.ts:156-162`) on the root session so disabling/uninstalling `dsh-swarm` never triggers `SessionFormatUnsupportedError` (`dsh-session-persistence/src/storage-contract.ts:58-77`).

### Pillar 4: `LLMnotBook` (项目记忆)
- **Why It's Gold:** Gives `dsh-swarm` verified cross-session memory, decision-conflict history, and `@recent` continuity for free—with zero coupling required when `LLMnotBook` is absent.
- **Where It Bites:** Only if workers try to call it directly or if the root coordinator mutates its model route (both cleanly avoided by the Root-Only pattern in §1.3).

---

## 3. What to Cut vs. Minimal Non-Negotiable Glue

| Dimension | Cut from Old 1,347-Line Spec (Reserve for V2) | Keep as Ultra-Lean V1 Glue (~250 LOC) |
|---|---|---|
| **LLM Tools** | `handoff_plan`, `handoff_task`, `handoff_phase` (3 rigid state-machine tools) | **4 tools only:** `swarm`, `post_message`, `read_board`, `swarm_wait` (plan & checklist live concisely on Board `#1`) |
| **Clarification (`grill-me`)** | Separate `GRILL` phase engine & `PlanViewRecord` schema | **Prompt gate:** On ambiguous `/handoff`, coordinator checks `notebook_recall` first, asks <=3 crisp choices via native `ask_user_question` (auto-skipped in headless/`--fast`) |
| **Quality (`boost` + `teamwork`)** | 5-tier model matrix, USD pricing engine, complex DAG cycle UI | **2 sharp levers:** (1) `role: 'verifier'` hard read-only `restrict({ deny: ['write','edit','apply_patch'] })`; (2) **2-tier `boost`**: single optional `config.boostModel` for `verifier` and 2x-failed worker retries (using log-pure `agent.model.select()` + end-turn `followup()` on 429 per `dsh-agent-loop/src/agent.ts:291,432`; coordinator stays on default model to preserve `LLMnotBook` grant!) |
| **File Isolation** | Complex `pwsh`/`bash` shell-regex command parser | **`Git Tree` (`worktree` + `stash create` + `node_modules` junction + `land`)** default; 30-line `write`/`edit`/`apply_patch` `ownedPaths` guard for non-Git fallback |
| **Web UI & RPC** | Composer Dock, Activity Island, CommandView card, SVG DAG, Hive animation, SRC `@Remote()` + dual projections | **1 clean Chinese-first Right-Sidebar Tab** (消息板 + 成员/工作树 + 一键查看会话与合入) over `ctx.connection.rpc.handle('/dsh-swarm', ...)` + **11-line `esbuild` script** |

---

## 4. Proposed Ultra-Lean "4-Pillar + Minimal Glue" V1 Blueprint

### 4.1 End-to-End Runtime Flow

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

### 4.2 Lean Package Structure (~10 Files, ~1,200–1,800 LOC)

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

### 4.3 Minimal 4-Tool Contract (`host: 'independent'`, Scoped to Handoff Agents Only)

| Tool | Key Parameters | Core Behavior |
|---|---|---|
| **`swarm`** | `action: 'add'\|'land'\|'model'\|'kill'\|'status'\|'models'`, `name?`, `role?: 'worker'\|'verifier'`, `brief?`, `workspace?: 'tree'\|'inherit'`, `ownedPaths?`, `fork?`, `tier?: 'default'\|'boost'`, `model?` | Spawns `origin: 'side'` worker in isolated Git worktree (`'tree'` default when Git present, snapshotting dirty + untracked files, else `'inherit'` + 30-line fs path guard); lands verified worktree changes (`git add -N -- .` -> `git diff --binary` -> `git apply --3way`) onto main tree (`land`); switches worker model (`model`); or settles, kills & prunes worktree (`kill`). |
| **`post_message`** | `text` (`isConcurrencySafe: false`) | Appends `#seq` to `'plugin:dsh-swarm/board'`, parses `@mentions` / `[done]` / `[checkpoint]` / `Screenshot:`, wakes matching peers. |
| **`read_board`** | `since?`, `limit?=20`, `seqs?`, `status?` (`isConcurrencySafe: true`) | Returns bounded board delta, targeted `#seq` posts, or compact roster/worktree status. |
| **`swarm_wait`** | `since`, `mentions_only?=true` (`isConcurrencySafe: false`) | Atomic missed-message check -> if quiet, parks at 0 tokens via `exec.concludeTurn()`. |

### 4.4 Clear Recommendation

**Adopt this 4-Pillar + Minimal Glue blueprint as the Phase 4 V1 baseline**, keeping `docs/dsh-swarm-architecture.md` as our **V2 reference reserve** (for SVG DAG, Hive view, multi-channel boards, or 5-surface UI *only* when real usage asks for them):
1. **~3–4x faster to build and harden:** ~10 focused files reusing `LLMnotBook`'s proven `esbuild` + `rpc.handle` mechanics instead of ~35 files of ceremony.
2. **Higher Day-1 reliability:** Real `git worktree` beats brittle shell-regex guards; 4 natural board tools beat 7 rigid CRUD tools; keeping `LLMnotBook` untouched on the root coordinator preserves 100% of its grounding & security guarantees with zero lock or model-grant conflicts.
3. **Zero dead ends:** Because `PluginRecordMap` records reserve extensible `channel`/`meta` fields and `SwarmSessionManager` runs on verified `origin: 'side'` `ctx.agents`, every V2 capability can layer on cleanly without a rewrite.
