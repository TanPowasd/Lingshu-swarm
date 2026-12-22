# Prompt Audit & Multi-Agent Evaluation Benchmarks (`dsh-swarm`)

> **Bilingual Counterpart:** Simplified Chinese 1:1 edition at [`docs/prompt-benchmarks.zh.md`](prompt-benchmarks.zh.md).
>
> **Scope:** Deep prompt engineering audit of [`packages/dsh-swarm/src/prompt.ts`](../packages/dsh-swarm/src/prompt.ts) against Google Antigravity (`native_swarm_coordination` + `<swarm_worker>` + `boost` + `teamwork` + `grill-me`) and `TanPowasd/LLMnotBook@0.6.0`, paired with deterministic KV-cache, token-budget, and 5-workflow multi-turn Cordis evaluation results ([`packages/dsh-swarm/test/prompt-eval.test.ts`](../packages/dsh-swarm/test/prompt-eval.test.ts)).

---

## 1. Executive Summary

`dsh-swarm` distills Google Antigravity's multi-agent coordination discipline (`swarm` + `boost` + `teamwork` + lightweight `grill-me`) and `LLMnotBook@0.6.0` root-only project memory harmony into a **two-tier cache-stable prompt architecture** on `@deepseek-ai/dsh@0.3.0-rc.4`:

1. **100% Turn-Invariant Static Prefix (`ctx.systemPrompt.section('dsh-swarm:protocol')`):** Admitted once at `/handoff` turn 1 (`interpolate: false`), producing **`0` `system/message` delta writes across turns `2..N`** (`systemUpdates(false) === []`) and preserving 100% LLM KV-cache hit rates.
2. **Compact Dynamic Tail Snapshot (`ctx.systemPrompt.context('dsh-swarm:state')`):** User-role `<dsh_swarm_state>` snapshot (`required: true`) surfacing live active members, `[已合入]` landing status, collapsed `已终止:N` tombstones, `blockedBy` dependencies, and `[Boost][失败N次]` task telemetry in under `340` BPE tokens even on crowded 10-member swarms.
3. **>80% Prompt Token Reduction vs. Raw English Skill Prose:** Captures every load-bearing operational rule of Antigravity `native_swarm_coordination` (`~4,300` tokens) + `<swarm_worker>` (`~1,900` tokens) in **`~760–860` static coordinator tokens** and **`~450–540` static worker/verifier/critic tokens**, enforced back-to-back by hard Cordis runtime guards (`tools.restrict`, `installOwnedPathsGuard`, `installStopGate`, `withRepoLock`).

---

## 2. Antigravity + 4-Pillar Invariant Audit Matrix

Every invariant below was audited against `native_swarm_coordination/SKILL.md`, `native_swarm_sizing/SKILL.md`, `<swarm_worker>`, and [`docs/four-pillar-advisory.md`](four-pillar-advisory.md), upgraded in `src/prompt.ts` (`#71 -> #86`), and asserted in `test/prompt-eval.test.ts`:

| # | Invariant | Prompt Specification (`src/prompt.ts`) | Runtime Co-Enforcement (`src/*.ts`) | Status |
|---|---|---|---|---|
| 1 | **`1 / 2 / 3+` Adaptive Sizing** | `1` file -> inline fast-path (`0` workers); `2` slices -> `1–2` workers + direct check; `3+` slices -> disjoint vertical slices + independent `verifier`. | `startNewHandoff` mounts 4 tools on root without forcing worker spawn. | PASS |
| 2 | **Zero Phase-1 Blocking Scouts** | Explicitly bans read-only `explorer`/`scout` waves; coordinator inspects directly, calls `swarm{action:'plan'}`, then dispatches vertical-slice owners. | `COORDINATOR_ACTIVE_DENY_TOOLS` blocks competing `subagent*` tools. | PASS |
| 3 | **`[checkpoint]` Live Runnable Entrypoint** | On `2+` slices, defines shared interfaces upfront; core owner lands a compiling entrypoint (with minimal stubs) at first `[checkpoint]` for incremental wiring. | `parseBoardTag` tags `[checkpoint]` posts; board wakes `@mentions`. | PASS |
| 4 | **Self-Contained Public Briefs & Warm Reuse** | Cold `add` sees no chat history (unless `fork`); briefs require `ownedPaths`, shared contracts/`notebook_recall` citations, test cmd, and `[done]` target; `waiting` (`0` tokens) reused via `@name`. | `tools.ts` posts `@<name> <brief>` durably on board before `spawnWorker`. | PASS |
| 5 | **`#seq` Zero-Copy Pointers** | Never copy-paste peer outputs; cite `#seq` and dereference selectively via `read_board{seqs:[...]}`. | `read_board` supports `seqs`, `since`, `status`; `board.ts` truncates >500-char wake previews to `#seq`. | PASS |
| 6 | **`@name` Doorbell (Never a CC)** | Peer handoffs (`author <-> verifier`/`critic`) `@mention` only the next acting peer; `@coordinator` tagged only on final `[done]`, `[checkpoint]`, or `[blocked]`. | `shouldWakeMember` wakes strictly matched `@name` / `@prefix` / `@all` targets. | PASS |
| 7 | **Same-Turn `[done]` + `swarm_wait(since)` Anti-Race** | Workers call `post_message` + `swarm_wait(since)` in the same turn; `since` MUST be the highest `#seq` actually read (**never** blind `board_head_seq`). | `isConcurrencySafe: false` runs `[post_message, swarm_wait]` sequentially; `swarmWait` checks unread `seq > since` before `concludeTurn()`. | PASS |
| 8 | **`land` Before Permanent `kill`** | Verified `tree` slices must run `swarm{action:'land', name}` before `kill`; `kill` permanently tombstones the name and deletes the worktree (never used as pause). | `worktree.ts` stages `git add -N` untracked files + 3-way merge; `sessions.ts` blocks reviving `killed` names. | PASS |
| 9 | **Unaddressed Closing `[done]`** | Coordinator closes by posting `[done] <summary>` **without `@`**, then delivers a Chinese summary of files, test outputs, and residual risks. | `board.ts:194` detects coordinator `tag === 'done' && mentions.length === 0`, marks `status = 'done'`, and detaches scope. | PASS |
| 10 | **`Boost` 4-Step Adversarial Loop** | On `--boost`, coupled core tasks, or `attempts >= 2`: spawns forked read-only `critic` (`tier:'boost', fork:'<worker>'`) + upgrades author -> **Write -> Critic Challenge (`file:line` + `#seq`) -> Fix -> Full-Suite `verifier`**. | `sessions.ts` resolves `boostModel` / high effort, supports sibling `fork` via `observeSession`, and auto-escalates at `attempts >= 2`. | PASS |
| 11 | **`Teamwork` Structured Milestone DAG** | `swarm{action:'plan'}` records `id`, `title`, `owner`, `blockedBy`, `ownedPaths`, `acceptance`, `status`; `teamwork` mode mandates upfront DAG registration before `add`. | `tools.ts` persists `PlanTask[]` in `plugin:dsh-swarm/roster`; `<dsh_swarm_state>` renders `[依赖:...]`. | PASS |
| 12 | **`LLMnotBook@0.6.0` Root-Only Harmony** | Coordinator queries `notebook_recall` (`@recent`/decisions) pre-plan, pastes verbatim citations into briefs, **never** switches root model, and archives summary in main `cwd`. | `tools.ts` & `sessions.ts` hard-reject `model` switch on `coordinator`; `COMPETING_WORKER_DENY_TOOLS` hides `notebook_recall` on side workers. | PASS |

---

## 3. Token Footprint & KV-Cache Efficiency Benchmarks

Measured deterministically in `test/prompt-eval.test.ts` (`A1`, `A4`) using calibrated CJK + ASCII BPE token estimation (`0.68` tokens/CJK char + `0.28` tokens/ASCII byte) and live `SystemPrompt.assemble({ session })` admissions:

| Prompt Component / Metric | Raw Antigravity Baseline | `dsh-swarm` (`src/prompt.ts`) | Savings / Cache Property |
|---|---|---|---|
| **Coordinator Static Protocol** (`dsh-swarm:protocol` + mode overlay) | `~4,300` tokens (`native_swarm_coordination`, 388 lines) | **`~760–855` tokens** (`1,520–1,720` chars, ceiling `<= 1,050` tokens) | **~80% fewer static prompt tokens** |
| **Worker / Verifier / Critic Static Protocol** | `~1,900` tokens (`<swarm_worker>`, 175 lines) | **`~460–535` tokens** (`920–1,080` chars, ceiling `<= 700` tokens) | **~72% fewer per-worker system tokens** |
| **Turn `2..N` System-Prompt Delta (`systemUpdates`)** | `0` (static skill) | **`0` messages / `0` bytes** (mode overlay baked into static section) | **100% KV-prefix cache hit across all turns** |
| **Dynamic `<dsh_swarm_state>` Tail** (8 tasks, 4 live + 6 killed members) | Unbounded if roster grows linearly | **`~245` tokens** (`540` chars, ceiling `<= 340` tokens; collapses `已终止:6`) | **Bounded O(active) tail; zero tombstone bloat** |
| **Peer-to-Peer Handoff Coordinator Wakeups** (3 slices -> verifier -> PASS) | `0` intermediate wakeups | **`0` intermediate wakeups** (coordinator runs `3` steps total) | **Eliminates N-slice CC turn amplification** |
| **Idle Stall Monitoring Cost** | `swarm_monitor` LLM cron every 3 min | **`0` LLM tokens** (30-line Host `setInterval` Cordis watchdog) | **100% monitoring token elimination** |

---

## 4. Role & Mode Overlay Specialization Matrix

| Target | Entry Builder | Key Behavioral Specializations Verified in `A2` & `A3` |
|---|---|---|
| **`coordinator` (`auto`/`swarm`)** | `buildCoordinatorProtocol({ mode: 'swarm' \| 'auto', ... })` | Strict `1 / 2 / 3+` adaptive sizing + automatic escalation to `boost` + `critic` on 2 consecutive slice verification failures. |
| **`coordinator` (`fast`)** | `buildCoordinatorProtocol({ mode: 'fast', ... })` | Skips `grill-me` (`ask_user_question`), locks sensible defaults immediately, biases toward inline or minimal-slice execution. |
| **`coordinator` (`boost`)** | `buildCoordinatorProtocol({ mode: 'boost', ... })` | Routes core slices & verification to `tier: 'boost'`; mandates **Write -> Forked `critic` Challenge -> Fix -> Full-Contract `verifier`** before `land`. |
| **`coordinator` (`team`/`teamwork`)** | `buildCoordinatorProtocol({ mode: 'teamwork' \| 'team', ... })` | Requires full `swarm{action:'plan'}` DAG (`blockedBy`, `ownedPaths`, `acceptance`) upfront before `swarm{action:'add'}` and tracks status to `done`. |
| **`worker` (`tree` / `inherit`)** | `buildWorkerProtocol({ role: 'worker', ... })` | End-to-end vertical slice ownership; bans `npm/pnpm install` on linked `tree` `node_modules`; enforces `ownedPaths` on `inherit`; requires `land` + `kill` on sub-helpers; adds high-reasoning self-audit hint when `tier === 'boost'`. |
| **`verifier` (Read-Only)** | `buildWorkerProtocol({ role: 'verifier', ... })` | Hard read-only (`write`/`edit`/`apply_patch` denied); breadth-first full-contract verification; routes `file:line` + `#seq` defects directly to `@<author>` (no `@coordinator` CC); re-runs full test suite after every fix batch. |
| **`critic` (Forked Boost Challenger)** | `buildWorkerProtocol({ role: 'critic', ... })` | Hard read-only adversarial reviewer (`tier: 'boost'`, supports `fork`); hunts races, untracked data-loss, path escapes, and contract drift; emits actionable fixes or `NO_BLOCKING_DEFECTS` (zero style nitpicks) + same-turn `swarm_wait`. |

---

## 5. End-to-End Multi-Turn Evaluation Suite (`10/10` Passed)

All deterministic contract checks (`A1–A5`) and multi-turn scripted Cordis + real Git worktree + Mock-LLM workflow evaluations (`Scenarios 1–5`) live in [`packages/dsh-swarm/test/prompt-eval.test.ts`](../packages/dsh-swarm/test/prompt-eval.test.ts) and run cleanly via isolated `env\win\node\node.exe`:

| Test ID | Workflow / Contract Under Test | Key Verified Assertions | Result |
|---|---|---|---|
| **`A1`** | Multi-Turn KV Prefix-Cache Stability | 4 turns of mutating plan/roster/boost/kill states -> `1` initial `system/message`, `0` updates on Turns `2..4`, clean retirement notice on dispose. | PASS |
| **`A2`** | Role Contracts (`coordinator`/`worker`/`verifier`/`critic`) | All 12 Antigravity + 4-pillar prompt invariants present across all 4 roles and `tree`/`inherit`/`boost` permutations. | PASS |
| **`A3`** | Mode Overlays (`auto`, `fast`, `boost`, `team`) & Headless | 4 distinct normalized overlays + automatic non-interactive `grill-me` skip when `hasUserQuestions === false`. | PASS |
| **`A4`** | Token-Budget Ceilings & LF Hygiene | Coordinator `<= 1,050` tokens, Worker/Verifier/Critic `<= 700` tokens, crowded state `<= 340` tokens, `CR = 0`. | PASS |
| **`A5`** | Scoped Worker Isolation & Disposal | Worker prompt mounts and disposes cleanly without leaking sections or runtime context after teardown. | PASS |
| **`Scenario 1`** | 1-File Trivial Fast-Path | `/handoff` edits `src/version.ts` inline in `2` coordinator steps with **`0` workers spawned** (`members.length === 1`). | PASS |
| **`Scenario 2`** | 3-Slice `teamwork` + `[checkpoint]` + `verifier` + `land` + `kill` | Upfront 3-task `blockedBy` DAG, 3 real Git worktrees (1 modified + 2 brand-new files), `[checkpoint]` entrypoint, read-only `verifier` (`#seq` lookup), **`0` intermediate coordinator CC wakeups**, loss-free `land` before `kill`. | PASS |
| **`Scenario 3`** | `boost` Deep-Dive (`2x` Fail -> Forked `critic` -> Fix -> PASS) | `w-bucket` fails `verifier` twice on `default-fast` -> escalated to `mock/boost-pro` + forked read-only `critic-bucket` (`isSeeded === true`) -> root-cause fix -> `verifier` full-suite PASS -> landed. | PASS |
| **`Scenario 4`** | Ambiguous `grill-me` Gate (Interactive vs. `--fast`/Headless) | Interactive root asks `2 <= 3` `(推荐)` choices via `ask_user_question` (hidden on side workers); headless `/handoff --fast` makes `0` question calls and finishes one-shot. | PASS |
| **`Scenario 5`** | `LLMnotBook@0.6.0` Coexistence Contract | Root recalls `[prev-sess#12 · docs/arch.md:L18]` pre- and post-swarm (`allowed === true`), rejects `model` switch on `coordinator`, hides `notebook_recall` on side workers, and runs boosted worker in isolated worktree (`cwd` SHA-256 isolated). | PASS |
