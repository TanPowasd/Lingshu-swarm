# End-to-End Handoff Journey & Resilience Report (`dsh-swarm@0.1.0`)

> **Bilingual Counterpart:** Simplified Chinese 1:1 edition at [`docs/handoff-journey-report.zh.md`](handoff-journey-report.zh.md).
>
> **Verdict:** **PASS — All 4 Core Real-World Journeys + 2 Hardening Sub-Journeys (`6/6` Vitest E2E Cases Passing in `10.64s`, `0` TypeScript Errors, `4/4` Journey Defects Caught & Remediated, `0` Host Mutations).**

---

## 1. North Star & Validation Scope

`packages/dsh-swarm` embodies a single-entry autonomous orchestration philosophy: *"Swarm in execution, Handoff in experience"*—a user invokes one `/handoff` command and lets the coordinator autonomously decompose work, coordinate isolated workers, escalate tough failures to higher-reasoning review, land conflict-free code, and return a concise Simplified Chinese handover summary at low token cost.

To validate this North Star under real production pressure, [`packages/dsh-swarm/test/handoff-journeys.test.ts`](../packages/dsh-swarm/test/handoff-journeys.test.ts) runs against the **real in-process `@deepseek-ai/*` Cordis runtime** (`LlmRuntime`, `JsonlSessionPersistencePlugin`, `PersistedSessionDataService`, `SessionStore`, `SessionProjectionRegistry`, `SqliteSessionQueryEngine`, `SystemPrompt`, `ToolsService`, `CommandRuntime`, `AgentRegistry`, `AgentLoop`, `SessionTitleService`, `GoalService`, `UserQuestionService`), **real Windows Git worktrees**, **real `/dsh-swarm` owner RPC handlers**, and a deterministic programmable `LlmAdapter` using isolated `env\win\node\node.exe` (`v24.24.0`).

---

## 2. Kernel Defects Caught by Journeys & Remediated (`JRN-1` – `JRN-4`)

Running the full end-to-end journeys exposed four concrete UX, restart-recovery, and concurrency defects in `packages/dsh-swarm/src/` (reported in board `#97`, remediated by `@sdk-architect` in `#99` and `@env-win` in `#115`, and locked in with deterministic regression assertions):

| ID | Severity | Module & Lines | Journey Friction / Production Bug | Verified Architectural Fix |
|---|---|---|---|---|
| `JRN-1` | High | `src/index.ts`, `src/store.ts` | When `dsh` crashed mid-coordinator-turn (`coordinator.state === 'working'`), reloading from JSONL set `status: 'paused'` and workers to `'stopped'`, yet left `coordinator.state === 'working'` (contradictory `paused · 1 working` UI/status). Raw headless `/handoff resume` messages were also ignored by `agent/inbox/claimed`. | `SwarmStore.reconcileAfterRestart` resets stale `coordinator.state` to `'waiting'`; `resumeHandoff` defers `rootAgent.followup` via `queueMicrotask`; `agent/inbox/claimed` intercepts raw `/handoff resume` (and `/handoff <goal>` on paused sessions) so headless CLI recovers seamlessly. |
| `JRN-2` | Medium | `src/index.ts` | The slash command `/handoff land <member>` applied changes cleanly via `worktrees.landTree`, but did not persist `member.landed = true` on the roster—unlike `swarm{action:'land'}` and `/dsh-swarm` `landWorker` RPC—causing `/handoff export` and Web UI to misreport `tree (未合入)`. | Persisted `landed: true` via `store.saveRoster` inside `/handoff land <member>` on `res.ok`, matching tool and RPC landing semantics 100%. |
| `JRN-3` | Critical | `src/board.ts` | In headless one-shot mode (`appExit` without `webServer`), `SwarmBoardRuntime.swarmWait` yielded on `await readAllBoardPosts(...)` before registering `headlessCoordWaiters`. Whenever a worker posted `@coordinator [done]` during an async disk read (`truncatedBeforeSeq > 0`), `postMessage` routed to `followup` instead of resolving a waiter, causing a **100% deterministic permanent deadlock** (and stale pre-`await` roster clobbers). | Synchronously re-reads `freshState = store.getState(rootAgent.session)` after `await readAllBoardPosts(...)`, merges `allPosts` with `freshState.board` by `seq`, checks wake-eligible unread posts with zero intervening `await` before registering `headlessCoordWaiters`, and saves roster from `freshState`. |
| `JRN-4` | Medium | `src/sessions.ts` | `agent/error` listener lacked `if (liveEntry.disposing !== null) return` (present on `agent/status`). Killing an active mid-turn worker during human intervention (`Journey 3`) could emit a transient abort error and spam a bogus `[blocked] @coordinator` watchdog alert onto the board. | Added `if (liveEntry.disposing !== null) return` in `SwarmSessionManager` `agent/error` handler so intentional `kill`/`pause`/`dispose` teardowns remain silent and clean. |

---

## 3. End-to-End Journey Verification Matrix (`6/6` Passed)

Executed via isolated Windows Node (`env\win\node\node.exe` `v24.24.0`, `vitest run test/handoff-journeys.test.ts --reporter=verbose` -> **`6/6` passed in `10.64s`, `exit=0`**; `tsc --noEmit` -> **`0` errors**):

| Journey | Scenario & Real-Runtime Flow Exercised | Key Invariants Proven | Duration | Result |
|---|---|---|---|---|
| `Journey 1` | **Full Multi-Slice Teamwork + Boost Escalation + Conflict-Safe Landing:** `/handoff --team` -> 3-slice `plan` (`api`, `ui`, `tests` with `blockedBy`) -> 2 Git worktrees (`api`, `ui` + root `node_modules` junction) + read-only `verifier` -> `verifier` rejects `ui` twice -> `ui` escalates to `tier: 'boost'` (`mock/boost-pro`) + forked read-only `critic` (`fork: 'ui'`) -> fix -> `verifier` PASS -> RPC `previewLand` + `land` `api` -> same-line conflict on `ui` (`src/shared.ts`) -> resolve in preserved worktree -> clean `previewLand` + `land` -> `kill` -> closing `[done]` -> `/handoff export` & `exportReport` RPC. | `verifier`/`critic` receive zero write tools; `critic` inherits `ui` history (`forkedFrom: 'ui'`); `ui` runs on `boost-pro` (`boostEscalations >= 1`) while root stays locked on `default-fast` (`LLMnotBook` safe); conflicted `land` preserves `ui` worktree and leaves zero `<<<<<<<` markers in main tree; `git worktree list` returns to `1` and root `node_modules` stays intact; Chinese Markdown export & RPC match. | `3984 ms` | PASS |
| `Journey 2` | **Mid-Flight Crash & Restart Recovery (`/handoff resume`):** Active 2-slice plan + 2 Git worktrees with WIP files + board `#1..#5` + coordinator actively `'working'` mid-turn -> `ctx1.fiber.dispose()` (full process crash) -> fresh `ctx2` reloads same JSONL store -> `/handoff resume` -> cold-resumes both workers in existing worktrees -> lands `worker-a` (tool) & `worker-b` (`/handoff land`) -> `kill` -> `[done]`. | Reload reconciles `status: 'paused'`, `coordinator.state: 'waiting'`, workers `'stopped'` with intact `handoffId`, `plan`, `#1..#5`, and worktree paths; resumed workers retain pre-crash history and WIP files; board `#seq` continues monotonically (`1..5 -> 6..`); both tool `land` and slash `/handoff land` persist `landed: true`; all 4 WIP+final files land cleanly. | `2757 ms` | PASS |
| `Journey 2b` | **Headless Raw-Message Crash Recovery (`dsh headless "/handoff resume"`):** Crash mid-handoff -> fresh headless `ctx2` (`appExit` without `webServer`) -> raw user message `/handoff resume 继续收尾` -> `await root.whenIdle()` once. | `agent/inbox/claimed` + `agent/pre-step` re-attach coordinator tools and rewrite kickoff; headless in-turn `swarm_wait` completes resumed worker and reaches `status: 'done'` in a single unbroken turn with Chinese summary. | `127 ms` | PASS |
| `Journey 3` | **Mid-Swarm Human Intervention via Board RPC:** Active `slice-a` and mid-LLM-stream held `slice-b` while coordinator is parked on `swarm_wait` -> owner RPC `postHumanMessage` posts `@coordinator 暂停 slice-b，改用 JWT 方案` -> coordinator wakes immediately, kills active `slice-b`, spawns `slice-b-jwt` in new worktree, lands both, closes `[done]`. | RPC wakes `coordinator` immediately; active `slice-b` cancels cleanly (`cancel({ kind: 'parent' })` + `whenIdle()`), deletes obsolete worktree, writes permanent `'killed'` tombstone with JWT reason, emits `0` spurious watchdog `[blocked]` errors; `slice-a` & `slice-b-jwt` land `src/module-a.ts` & `src/auth-jwt.ts`. | `3383 ms` | PASS |
| `Journey 4` | **Non-Git Workspace + Headless CLI One-Shot (`/handoff --fast 修复工具函数`):** Ephemeral non-Git directory + `appExit` (no `webServer`) + `defaultWorkspace: 'tree'` -> raw user message `/handoff --fast 修复工具函数` -> single `await root.whenIdle()`. | Automatic fallback to `workspaceMode: 'inherit'` with Chinese `fallbackReason`; `installOwnedPathsGuard` hard-blocks both `write('src/secret-config.ts')` and `edit('../outside-escape.ts')` while permitting `src/utils.ts`; headless in-turn `swarm_wait` prevents premature exit; emits clean Chinese final summary. | `280 ms` | PASS |
| `Journey 4b` | **Headless `swarm_wait` Async Disk-Read Race Hardening:** Seeds `205` board records (`truncatedBeforeSeq > 0`) forcing `readAllBoardPosts` into async `session.readEvents()`, and deterministically interleaves worker `@coordinator [done]` right inside that read window. | Previously deadlocked 100% of runs (`> 4000 ms` timeout); after `JRN-3` fix in `src/board.ts`, resolves cleanly in `111 ms` with `status: 'done'` and zero missed wakeups. | `111 ms` | PASS |

---

## 4. Architectural Highlights Validated Across All Journeys

1. **Zero-Cost Sleep + Single-Turn Headless Continuity:** Interactive/Web coordinators and all workers park at zero token cost via `exec.concludeTurn()` with the `!isParkedOnSwarmWait` stop-gate interlock; headless one-shot coordinators suspend in-turn on `headlessCoordWaiters` with post-`await` projection re-verification so `dsh headless` neither exits early nor deadlocks on truncated boards.
2. **Conflict-Safe, Index-Free Git Worktree Landing:** Parallel slices edit freely in detached Git worktrees linked to root `node_modules` via Windows NTFS junctions. `previewLand` and `landTree` use index-free in-memory `git merge-file -p` fallback on dirty/multi-worker repos: same-line conflicts return clear Chinese diagnostics while guaranteeing **zero mutation to the main tree** and **100% preservation of the worker's worktree** so the author can resolve and re-land in place.
3. **Stateless Crash-Safe Persistence:** Because roster snapshots, Teamwork plans, board `#seq` logs, and worktree untracked manifests are durably stored in zstd JSONL (`ignorable: true`) and `.dsh-swarm/`, killing the entire Cordis process mid-turn loses zero progress and reconnects cleanly on `/handoff resume`.
4. **High-Quality / High-ROI 2-Tier Boost & `LLMnotBook` Harmony:** Routine slices stay on the fast default route; read-only `verifier`/`critic` and `2x`-rejected slices escalate to `tier: 'boost'` with forked context (`fork: '<worker>'`), while the root coordinator's model and main repo `cwd` remain strictly locked to preserve `LLMnotBook`'s memory grant.

---

## 5. Isolation & File Hygiene Verification

- **Ephemeral Workspace Isolation:** Every journey in [`packages/dsh-swarm/test/handoff-journeys.test.ts`](../packages/dsh-swarm/test/handoff-journeys.test.ts) executes exclusively inside `os.tmpdir()` (`dsh-journey-*`) and unlinks all NTFS `node_modules` junctions before recursive removal in `finally`.
- **Zero Host or Shared-Sandbox Touch:** `C:\Users\TanPowasd\.dsh`, `C:\Users\TanPowasd\.agents`, and `env\win\sandbox-home` remained 100% untouched across all runs.
- **Encoding & Ownership Discipline:** Strict ownership respected (zero edits to `src/*`, `env/*`, or other test files); `test/handoff-journeys.test.ts`, `docs/handoff-journey-report.md`, and `docs/handoff-journey-report.zh.md` are verified UTF-8 without BOM with Unix LF endings (`CR=0, BOM=False, endsLF=True`).
