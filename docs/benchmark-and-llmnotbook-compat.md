# `LLMnotBook@0.6.0` Coexistence Proof & Token-Efficiency Benchmark (`dsh-swarm`)

> **Historical baseline** This document covers an earlier Handoff design. Collaboration and project memory now run independently. See the [feature guide](features.md) for current development and configuration, and [project memory](project-memory.md) for direct recall, grants and manual review.

> **Test Suite:** [llmnotbook-compat.test.ts](../packages/dsh-swarm/test/llmnotbook-compat.test.ts) (`12/12 PASS`, Win `7.48s` / WSL2 ext4 `0.89s`, `tsc --noEmit` `0` errors)
> **Runtime:** Isolated Windows Node `v24.24.0` (`env/win/node/node.exe`), ephemeral `os.tmpdir()` workspaces cleaned in `finally` — zero access to `env/win/sandbox-home` or user `~/.dsh`.
> **Companion Chinese Mirror:** [benchmark-and-llmnotbook-compat.zh.md](./benchmark-and-llmnotbook-compat.zh.md)

---

## 1. Executive Summary

- **`LLMnotBook@0.6.0` Coexistence (`100%` Pass):** Zero namespace collisions across `cordis.patch.yml`, RPC channels, HTTP routes, Sidebar Right tabs, CSS prefixes (`sw-*` vs `ln-*`), `SessionProjection`, `PluginRecordMap`, `MessageSourceMap`, slash commands, and tools. All 3 golden runtime guarantees pass against an in-process Cordis host with a faithful `LLMnotBook@0.6.0` guard simulator (plus non-Git `inherit` fallback check).
- **Token & Cost Efficiency (`Std-12k`, 4-slice task, post-slim `#87`):** Using **real measured `dsh-swarm` prompts & slimmed tool JSON schemas** captured from live Cordis wire payloads, `dsh-swarm` achieves:
  - **`-60.4%` peak context tokens** (`-62.3%` peak chars) vs. Single-Agent Serial `(A)` (`5,997` vs `15,128` tok).
  - **`-82.2%` total input tokens** (`-83.9%` under naive `chars/4`) vs. Naive Chatty Swarm `(B)`.
  - **`-90.9%` weighted cost units** vs. `(B)` (`99.95` vs. `1,098.64`), **`-73.7%`** vs. strong-only serial `(A2-3x)` (`380.22`), and **`-21.1%`** vs. default-only serial `(A1-1x)` (`126.74`) **while including parallel worktrees + independent `verifier` + `boost` retry**.
  - **`-77.8%` coordinator turns** (`9 -> 2`) and **`0` watchdog/monitor tokens** (vs. `26,080` tokens on Naive Swarm `(B)`).
- **Real Defects Caught & Fixed During This Audit:** 4 concrete fixes landed across the swarm (see Section 5), including a P0 CSS comment-termination bug in `tokens.css:9` and worker `notebook_recall` schema/token leakage in `protocol.ts`.

---

## 2. Static Namespace & Asset Coexistence Matrix

Ground-truth `TanPowasd/LLMnotBook@0.6.0` contracts verified in [four-pillar-advisory.md](./four-pillar-advisory.md) and swarm board `#44`/`#77`:

| Surface | `dsh-swarm` | `LLMnotBook@0.6.0` | Result |
| --- | --- | --- | --- |
| `cordis.patch.yml` row ID / package | `id: dsh-swarm`, `name: dsh-swarm` | `dsh-llmnotbook` (`dshHomePath('llmnotbook')`) | **0 collisions** |
| Top-level `inject` (Headless safety) | No `connection` / `webServer`; lazy `ctx.inject(['connection', 'webServer'])` (RPC) & `ctx.inject(['webServer'])` (artifact) | Hard-requires `connection` & `webServer` (`src/index.ts:27`) -> dormant `PENDING` in headless | **Pass (Headless-safe)** |
| RPC channel & auth | `/dsh-swarm` (`peer?.principal?.kind === 'owner'`) | `/llmnotbook` (`peer?.principal?.kind === 'owner'`) | **0 collisions** |
| HTTP artifact route | `/api/dsh-swarm/artifact` (`auth: 'required'`, owner-only) | None under `/api/dsh-swarm/` | **0 collisions** |
| Sidebar Right tab ID / kind / order | `id: 'dsh-swarm'`, `kind: 'dsh-swarm'`, header `order: 55`, guide `order: 56` | `llmnotbook` (`order: 50/55`) | **0 ID collisions** |
| CSS prefix (`style.css`, `tokens.css`, `hive.css`, `surfaces.css`) | Strict `.sw-*` / `--sw-*` / `sw-*` keyframes (plus local `--_hv-*` aliases inside `.sw-hv-root`) | `ln-*` | **0 collisions** |
| `SessionProjection` key | `dshSwarm` (`summary: false`) | Separate storage | **0 collisions** |
| `PluginRecordMap` keys | `plugin:dsh-swarm/board`, `plugin:dsh-swarm/roster` (`ignorable: true`) | `$DSH_HOME/llmnotbook/projects/<sha256>/` | **0 collisions** |
| `MessageSourceMap` kind | `dsh-swarm-dispatch` | `llmnotbook-reminder` | **0 collisions** |
| Slash commands | `/handoff`, `/swarm` | `/notebook` | **0 collisions** |
| Tool visibility (`notebook_recall`) | Coordinator keeps it; `origin: 'side'` workers deny it (`COMPETING_WORKER_DENY_TOOLS`) | Read-only `notebook_recall` (`host: 'independent'`) | **Pass (0 worker schema leak)** |

---

## 3. Runtime Coexistence Proof (3 Golden Guarantees)

All runtime tests ran in-process on real `@deepseek-ai/*` Cordis services (`LlmRuntime`, `JsonlSessionPersistence`, `SessionStore`, `SessionProjectionRegistry`, `SqliteSessionQueryEngine`, `AgentRegistry`, `AgentLoop`, `ToolsService`, `SystemPrompt`, `CommandRuntime`, `GoalService`, `UserQuestionService`) paired with `MockLlmNotBookPlugin` mirroring `LLMnotBook@0.6.0`'s exact guards (`cwd` SHA-256 hash isolation, `session/event` `!configured()` early return, `!origin && !parentSession` main-agent guard, and exact `sameRoute()` grant check).

| Guarantee | Test Scenario | Empirical Result |
| --- | --- | --- |
| **1. Root Coordinator Exact-Route Grant** | `/handoff --boost` with worker `w1` escalation (`boost-pro`), simulated worker 429 failover, 3 tool switch attempts on coordinator (`name: 'coordinator'`, omitted `name`, `name: 'root-g1'`), and 2 `/dsh-swarm` `boostWorker` RPC attempts | **PASS (`1,352 ms`)**: All 5 coordinator-switch attempts refused; `root.model` stayed `mock/default-fast`; `root.session.header` kept `!origin && !parentSession` and main `cwd` hash; coordinator prompt advertised `` `notebook_recall` 可用 ``; **3/3** `notebook_recall` calls returned `status: 'ok'`; closing summary archived in main `cwd` hash; `w1` saw zero `notebook_recall` schema |
| **2. Worktree `cwd` Isolation & Zero Contention** | Real `git init` repo with 2 `workspace: 'tree'` workers (`slice-a`, `slice-b`) + 1 forked `critic-a` (`fork: 'slice-a'`, `workspace: 'tree'`) | **PASS (`3,141 ms`)**: All 3 workers ran with `origin: 'side'`, truthy `parentSession`, and **3 distinct SHA-256 `cwd` hashes** (zero collision with main repo or siblings); `writer.lock` writes from workers = **`0`**; main notebook chatter entries from workers = **`0`**; `observeSkippedUnconfigured > 0`; `notebook_recall` stripped and direct bypass call blocked (`仅允许本项目主代理。`) |
| **2b. Non-Git `inherit` Fallback Guard** | Ephemeral non-Git directory forcing automatic `workspace: 'inherit'` (`worker.cwd === root.cwd`) | **PASS (`295 ms`)**: `origin: 'side'` and `parentSession: root.id` remain enforced; `notebook_recall` stripped and direct bypass call blocked (`仅允许本项目主代理。`), while Root Coordinator recall stayed `status: 'ok'`. *(Honest note: because `LLMnotBook/src/core.ts:86-96` gates `observe()` on `db.configured()` rather than `origin`, `tree` mode is strictly preferred for zero-noise `observe()` isolation.)* |
| **3. Headless Mode Dormancy Safety** | `connection` and `webServer` absent, `appExit` provided; `MockLlmNotBookPlugin` stays `PENDING`/dormant | **PASS (`289 ms`)**: `dsh-swarm` booted cleanly, empty RPC channel list, `notebook_recall` absent, coordinator prompt stated `` 无 `notebook_recall` ``, non-Git `/handoff --fast` fell back to `inherit` and reached `status: 'done'` with `0` errors |

---

## 4. Deterministic Token & Cost-Efficiency Benchmark (4-Slice Task)

### 4.1 Methodology & Exact Measured Overhead

- **Estimator (deterministic, zero external tokenizer dep):** Bilingual `estimateTokens(text) = ceil(cjk * 1.15 + other / 4)`. Naive `chars/4` is also printed side by side for cross-checking.
- **Cost Units (explicitly illustrative, NOT vendor USD pricing):** `default = 1.0x`, `boost / homogeneous expensive = 3.0x` (`costUnits = sum(inputTokens * tierRatio) / 1000`).
- **Task Fixture (identical across A/B/C):** 4 vertical slices (`auth-api`, `ui-panel`, `storage-db`, `e2e-tests`) where `ui-panel` fails review once (defect feedback + fix + full re-test) and 4 monitoring intervals (~3m each = 12m run).
- **Real Wire Payloads Measured Live from Cordis (`dsh-swarm`, post-slim `#87`):**
  - Coordinator `toolNames`: `[ask_user_question, post_message, read_board, swarm, swarm_wait]` *(disarms `create_goal`, `update_goal`, `get_goal` while active)*
  - Worker `toolNames`: `[post_message, read_board, swarm, swarm_wait]` *(both `notebook_recall` and `get_goal` trimmed)*
  - Coordinator static prompt: **`2,674 chars (~1,393 tok)`** | tools JSON: **`4,138 chars (~1,035 tok)`** *(down from Phase C `7,413 chars / ~2,501 tok`, **`-58.6%` tok**)*
  - Worker static prompt: **`1,493 chars (~623 tok)`** | tools JSON: **`2,111 chars (~528 tok)`** *(down from Phase C `4,259 chars / ~1,712 tok`, **`-69.2%` tok**)*

### 4.2 Compact Scale (`Compact-3k`, ~3k chars/slice — Stress-Testing Fixed Overhead)

| Strategy | Turns | Coord Turns | Monitor Turns | Peak Chars | Peak Tokens | Total Input Tok | Naive `chars/4` | Cost Units | Watchdog Tok |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `(A1) Compact-3k Serial (1x)` | 15 | 15 | 0 | 16,015 | 4,004 | 34,397 | 34,397 | 34.40 | 0 |
| `(A2) Compact-3k Serial (3x)` | 15 | 15 | 0 | 16,015 | 4,004 | 34,397 | 34,397 | 103.19 | 0 |
| `(B) Compact-3k Naive Swarm` | 41 | 9 | 4 | 31,627 | 7,907 | 103,658 | 103,658 | 310.97 | 7,360 |
| **`(C) Compact-3k dsh-swarm` (post-slim `#87`)** | **19** | **2** | **0** | **7,702** | **2,650** | **38,151** | **32,106** | **58.00** | **0** |

**Deltas (`Compact-3k`, `#87`):** `peakChars` vs `(A)` = **`-51.9%`** | `peakTok` vs `(A)` = **`-33.8%`** *(reversed from Phase C pre-slim `+3.0%` at `4,126` vs `4,004`!)* | `totalInputTok` vs `(B)` = **`-63.2%`** (`chars/4`: **`-69.0%`**) | `costUnits` vs `(B)` = **`-81.3%`** | `costUnits` vs `(A2-3x)` = **`-43.8%`** | `coordTurns` vs `(B)` = **`-77.8%` (`9 -> 2`)**.

> **Honest Break-Even Insight:** Even after slimming tool schemas by 58.6%–69.2%, spawning multiple workers on tiny ~3k-char/slice tasks still costs more than a cheap solo default agent `(A1-1x)` (`58.00` vs `34.40`), while now slashing peak context by `-33.8%` and beating strong serial `(A2-3x)` by `-43.8%`. Follow the **`1 / 2 / 3+` Sizing Law** for trivial single-file edits.

### 4.3 Standard Scale (`Std-12k`, ~12k chars/slice — Realistic Multi-File Engineering)

| Strategy | Turns | Coord Turns | Monitor Turns | Peak Chars | Peak Tokens | Total Input Tok | Naive `chars/4` | Cost Units | Watchdog Tok |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `(A1) Std-12k Serial (1x)` | 15 | 15 | 0 | 60,511 | 15,128 | 126,741 | 126,741 | 126.74 | 0 |
| `(A2) Std-12k Serial (3x)` | 15 | 15 | 0 | 60,511 | 15,128 | 126,741 | 126,741 | 380.22 | 0 |
| `(B) Std-12k Naive Swarm` | 41 | 9 | 4 | 116,707 | 29,177 | 366,213 | 366,213 | 1,098.64 | 26,080 |
| **`(C) Std-12k dsh-swarm` (post-slim `#87`)** | **19** | **2** | **0** | **22,790** | **5,997** | **65,170** | **59,124** | **99.95** | **0** |

**Deltas (`Std-12k`, `#87`):** `peakChars` vs `(A)` = **`-62.3%`** | `peakTok` vs `(A)` = **`-60.4%`** *(up from pre-slim `-52.5%`)* | `totalInputTok` vs `(A)` = **`-48.6%`** | `totalInputTok` vs `(B)` = **`-82.2%`** (`chars/4`: **`-83.9%`**) | `costUnits` vs `(B)` = **`-90.9%`** *(up from `-87.7%`)* | `costUnits` vs `(A2-3x)` = **`-73.7%`** | `costUnits` vs `(A1-1x)` = **`-21.1%`** | `coordTurns` vs `(B)` = **`-77.8%` (`9 -> 2`)**.

```mermaid
flowchart LR
  A["(A) Serial 12k: 126.7k tok, 15.1k peak"] --> C["(C) dsh-swarm (#87): 65.2k tok, 6.0k peak, 100.0 cost"]
  B["(B) Naive Swarm: 366.2k tok, 29.2k peak, 1098.6 cost"] --> C
```

### 4.4 Where the Savings Come From

1. **Zero-copy `#seq` pointers:** Short handoffs referencing `#seq` (`read_board{seqs:[...]}`) replace verbatim 2–9 KB copy-pasted reports.
2. **Non-CC `@name` wakeup doorbell:** `worker <-> verifier` defect loops never wake `@coordinator` (`9 -> 2` coordinator turns, `-77.8%`).
3. **Same-turn `[done] + swarm_wait`:** Eliminates separate post and wait round-trips (`41 -> 19` total turns).
4. **0-token Host Watchdog:** Cordis `setInterval` watchdog replaces LLM monitor polling (`26,080 -> 0` tokens on `Std-12k`).
5. **2-tier `boost` routing:** Coordinator and clean workers stay at `1.0x` (protecting `LLMnotBook`'s root grant!); only `verifier` and escalated retries run at `3.0x`.

---

## 5. Issues Caught & Verified During This Track

| # | Severity | Location | Finding | Resolution |
| --- | --- | --- | --- | --- |
| 1 | **P0 (CSS Parser)** | `src/ui/tokens.css:9` | Comment contained literal `*/` inside `(--dsw-*/--dsh-*)`, prematurely closing the block comment before `body, .sw-scope` | Fixed by `@ui-director` (`#88`, `--dsw-* and --dsh-*`); `esbuild` CSS warnings `[]` |
| 2 | **P2 (Token/UX)** | `src/protocol.ts:39-55` | `COMPETING_WORKER_DENY_TOOLS` omitted `'notebook_recall'`, leaking schema tokens & risking futile `{ status: 'unavailable' }` calls on workers | Fixed by `@sdk-architect` (`#81`); verified absent from live worker `toolNames` |
| 3 | **P2 (Token Leak)** | `src/board.ts:261` | `wakeupText` inlined unbounded `record.text` into every woken peer's inbox | Fixed by `@env-win` (`#86`); posts `> 500` chars truncate with `read_board{seqs:[#seq]}` pointer |
| 4 | **P2 (Token Leak)** | `src/prompt.ts:135-143` | `formatStateContext` previously listed every `killed` member on every turn | Fixed by `@env-win` (`#86`) per `#71`; folds killed members into `已终止:N` |

*Resolved in `#79`–`#87`:* `'get_goal'` (and coordinator `'create_goal'`/`'update_goal'`) are now trimmed, and LLM tool schemas are permanently gated in `test/unit.test.ts` (`<= 2,200 chars` coord `swarm`, `<= 1,400 chars` worker `swarm`).

---

## 6. Repro Command & Hygiene

```powershell
cd packages\dsh-swarm
..\..\env\win\node\node.exe .\node_modules\vitest\vitest.mjs run test/llmnotbook-compat.test.ts --reporter=verbose
```

Verified result: `Test Files 1 passed (1) · Tests 12 passed (12) · Win 7.48s / WSL2 ext4 0.89s` (`exit=0`).
