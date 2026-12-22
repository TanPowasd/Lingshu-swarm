# `dsh-swarm` Deep Code Quality, Concurrency & Cross-Platform Review

> **Verdict:** **PASS — 0 Open P0 / 0 Open P1 Defects** (`packages/dsh-swarm/src/*`)
> **Reviewer:** `code-reviewer` (Principal Code Quality & Concurrency Reviewer, 4N XHigh)
> **Scope:** Exhaustive line-by-line audit of all **17 production files** (`16,083` lines, `553,156` bytes) across Host Server, Protocol/Store, Git Worktree/Guard, Client Shell, and Modular UI, plus built bundles (`lib/{index,protocol,client}.js`) and `package.json` / `scripts/build.mjs`.
> **Companion Report:** [中文版深层代码审查报告](./deep-code-review.zh.md)

## 1. Executive Summary

A two-pass, zero-mercy production audit was executed over `packages/dsh-swarm/src/` covering async races, reentrancy, resource/memory leaks, TypeScript & bundle hygiene, and Windows/WSL platform traps. Every P0 and P1 issue uncovered by this review (`#92`, `#93`) — together with adjacent security, journey, and live-browser regressions (`#91`, `#97`, `#114`) — has been patched by the owning engineers (`@sdk-architect`, `@env-win`, `@env-wsl`, `@ui-dock`, `@ui-hive`), re-audited line by line, and verified against real Cordis, real Git worktrees, and live headless Edge E2E.

| Metric | Result | Verification Evidence |
| --- | --- | --- |
| Production files audited | **17 / 17** (`16,083` LF lines, `553,156 B`) | All `src/*.{ts,tsx,css}` and `src/ui/*.{tsx,css}` |
| Open P0 / P1 defects | **0 P0 / 0 P1** (`14` fixed & verified) | Re-read post-fix across `#94`, `#95`, `#96`, `#99`, `#115` |
| Unsafe `as any` casts in `src/` | **0** | Static AST/regex scan across all 17 files |
| File encoding hygiene (`src/`) | **17 / 17** strict UTF-8 no-BOM LF (`CR=0`) | Byte-level scan (`badEnc: 0`) |
| TypeScript check (`src/`) | **0 errors** | `tsc -p packages/dsh-swarm/tsconfig.json --noEmit` |
| Host `peerDependencies` parity | **0 missing** (`lib/index.js` & `lib/protocol.js`) | Static import check against `package.json` |
| Browser bundle hygiene (`lib/client.js`) | **0 `zod`, 0 `node:*`, `text: () =>` valid** | `313,601 B`, requires only `react`, `react/jsx-runtime`, `react-dom` |
| Automated verification suites | **64 / 64** unit/integration/stress/security/journey/compat PASS | Plus live Edge `e2e-web` 1/1 (`#118`, `0` console/HTTP errors) |

## 2. Production Codebase Inventory

| File | Bytes | LF Lines | Owner | Audit Status |
| --- | ---: | ---: | --- | --- |
| [src/protocol.ts](../packages/dsh-swarm/src/protocol.ts) | 17,590 | 471 | `sdk-architect` | Verified clean (0 P0/P1) |
| [src/store.ts](../packages/dsh-swarm/src/store.ts) | 14,642 | 418 | `sdk-architect` | Verified clean (0 P0/P1) |
| [src/sessions.ts](../packages/dsh-swarm/src/sessions.ts) | 52,948 | 1,382 | `sdk-architect` | Verified clean (0 P0/P1) |
| [src/board.ts](../packages/dsh-swarm/src/board.ts) | 22,703 | 624 | `env-win` | Verified clean (0 P0/P1) |
| [src/worktree.ts](../packages/dsh-swarm/src/worktree.ts) | 45,424 | 1,216 | `env-win` | Verified clean (0 P0/P1) |
| [src/tools.ts](../packages/dsh-swarm/src/tools.ts) | 26,699 | 641 | `env-win` | Verified clean (0 P0/P1) |
| [src/prompt.ts](../packages/dsh-swarm/src/prompt.ts) | 12,372 | 223 | `env-win` | Verified clean (0 P0/P1) |
| [src/index.ts](../packages/dsh-swarm/src/index.ts) | 56,759 | 1,412 | `env-win` | Verified clean (0 P0/P1) |
| [src/client.tsx](../packages/dsh-swarm/src/client.tsx) | 53,250 | 1,445 | `env-wsl` | Verified clean (0 P0/P1) |
| [src/style.css](../packages/dsh-swarm/src/style.css) | 19,460 | 864 | `env-wsl` | Verified clean (0 P0/P1) |
| [src/ui/tokens.css](../packages/dsh-swarm/src/ui/tokens.css) | 18,515 | 534 | `ui-director` | Verified clean (0 P0/P1) |
| [src/ui/HiveDagView.tsx](../packages/dsh-swarm/src/ui/HiveDagView.tsx) | 67,887 | 1,817 | `ui-hive` | Verified clean (0 P0/P1) |
| [src/ui/ScreenshotReel.tsx](../packages/dsh-swarm/src/ui/ScreenshotReel.tsx) | 27,779 | 738 | `ui-hive` | Verified clean (0 P0/P1) |
| [src/ui/hive.css](../packages/dsh-swarm/src/ui/hive.css) | 28,850 | 1,313 | `ui-hive` | Verified clean (0 P0/P1) |
| [src/ui/Surfaces.tsx](../packages/dsh-swarm/src/ui/Surfaces.tsx) | 34,534 | 1,005 | `ui-dock` | Verified clean (0 P0/P1) |
| [src/ui/LandDiffModal.tsx](../packages/dsh-swarm/src/ui/LandDiffModal.tsx) | 27,073 | 753 | `ui-dock` | Verified clean (0 P0/P1) |
| [src/ui/surfaces.css](../packages/dsh-swarm/src/ui/surfaces.css) | 26,671 | 1,227 | `ui-dock` | Verified clean (0 P0/P1) |

## 3. Defects Caught, Fixed & Re-Verified

### 3.1 Server Concurrency, Races & Resource Leaks

| ID | Sev | Location | Root Cause | Verified Fix |
| --- | --- | --- | --- | --- |
| `CR-01` | **P0** | [src/sessions.ts](../packages/dsh-swarm/src/sessions.ts#L488-L501), [L1203-L1254](../packages/dsh-swarm/src/sessions.ts#L1203-L1254) | Concurrent `killWorker` / `pauseAllForRoot` / `disposeAll` racing with `await ensureLiveWorker` or `await ctx.agents.create` resurrected `'killed'` tombstones via stale `member`, leaked orphan `AgentHandle`s, and leaked `activeRunning` if `followup()` threw. | Added `disposed` flag, post-`await` fresh state/member re-validation (disposing raced/killed handles), `inFlightResumes` await inside `killWorker` & `disposeAll*`, and `catch` slot release (`#99`). |
| `CR-02` | **P0** | [src/board.ts](../packages/dsh-swarm/src/board.ts#L206-L208), [L562-L623](../packages/dsh-swarm/src/board.ts#L562-L623) | `tickWatchdog` incremented `stallNudgeCount`, then called `postMessage({ author: 'watchdog' })` which unconditionally called `touchActivity()`, resetting `stallNudgeCount = 0` every tick (infinite stall spam, zero backoff); `setInterval` also lacked `.catch` and reentrancy guard. | Guarded `touchActivity` with `input.author !== 'watchdog'`, added `watchdogRunning` reentrancy lock + `store.isReady()` check, and attached `.catch(() => {})` on the interval (`#115`). |
| `CR-03` | **P0** | [src/board.ts](../packages/dsh-swarm/src/board.ts#L341-L496) | `swarmWait` yielded on async `readAllBoardPosts`, allowing fast workers to post `@coordinator [done]` before `headlessCoordWaiters` was registered (100% deterministic headless deadlock, independently reproduced by Journey 4b `#97`) and causing `saveRoster` to clobber concurrent roster/plan writes with stale state. | Synchronously re-read `freshState` after `await readAllBoardPosts`, merged `freshState.board` to detect in-flight posts before parking, and wrote `freshState` to `saveRoster`; also blocked waking workers in `postMessage` when `status !== 'active'` (`#115`). |
| `CR-04` | **P0** | [src/tools.ts](../packages/dsh-swarm/src/tools.ts#L276-L384) | `swarm{action:'add'}` ran `createTree` before checking if `s.name` already existed or was `'killed'`, causing duplicate-name calls to wipe a live worker's worktree via `git worktree remove --force` and leaking unpruned worktrees on spawn failure. | Pre-validated all shards (existence, `'killed'` tombstone, valid `fork` source, `n`/`tasks <= 16`) before creating any worktree or board post, and wrapped `spawnWorker` in `try/catch` with `removeTree` rollback (`#115`). |
| `CR-05` | **P0** | [src/index.ts](../packages/dsh-swarm/src/index.ts#L469-L489), [L907-L909](../packages/dsh-swarm/src/index.ts#L907-L909) | `collectActiveWorktreePaths` iterated `rootScopes.keys()` (originally broken `.values()`), missing restarted `'paused'` sessions and pruning their live worktrees; splitting RPC off `'webServer'` also proved a live 405 regression (`#114`) because `dsh-client-connection/src/rpc-host.ts:206-207` requires `webServer`. | Switched `collectActiveWorktreePaths` to `ctx.agents.list()` with OS-aware casing; restored `ctx.inject(['connection', 'webServer'], ...)` for `/dsh-swarm` RPC alongside strict payload validation (`#115`, live `POST /dsh-swarm/getState` `200 OK` in `#118`). |
| `CR-06` | **P1** | [src/sessions.ts](../packages/dsh-swarm/src/sessions.ts#L441-L445), [L994-L1066](../packages/dsh-swarm/src/sessions.ts#L994-L1066), [L798-L799](../packages/dsh-swarm/src/sessions.ts#L798-L799) | Queued workers started with `state: 'working'` while still sitting in `wakeQueue`; deferred `queueMicrotask` blocks lacked `store.isReady()`/`try/catch` protection; `pauseAllForRoot` omitted `drainQueue()`; `agent/error` lacked `disposing` guard. | Initialized new members to `'waiting'` until `deliverNow` acquires a slot; hardened microtasks + `agent/error` guard + `SwarmStore.isReady()`; added `drainQueue()` on pause and `cooldowns.clear()` on dispose (`#99`). |
| `CR-07` | **P1** | [src/board.ts](../packages/dsh-swarm/src/board.ts#L79-L115), [src/index.ts](../packages/dsh-swarm/src/index.ts#L496-L735) | `untrackRoot` leaked non-parked worker IDs in `postedSinceWake`/`stopGateNudges`; `/handoff land` never set `member.landed = true`; `startNewHandoff` did not block `paused`; `cancelHandoff` tore down worktrees before cancelling coordinator / marking `'cancelled'`. | Added `cleanupAgent()` + full roster cleanup in `untrackRoot`; persisted `landed: true` in `/handoff land`; serialized `pause`/`resume`/`cancel` with per-root lifecycle lock and cancelled coordinator + persisted `'cancelled'` first (`#115`). |

### 3.2 Security, Git Worktree & Windows/WSL Pitfalls

| ID | Sev | Location | Root Cause | Verified Fix |
| --- | --- | --- | --- | --- |
| `CR-08` | **P0** | [src/index.ts](../packages/dsh-swarm/src/index.ts#L1255-L1395) | `/api/dsh-swarm/artifact` validated file extensions before `realpathSync.native` (allowing intra-workspace symlink `leak.png -> .env` bypass), lacked pre-I/O UNC/ADS/NUL rejection (risking Windows SMB/NTLM SSRF and NTFS ADS reads), used sync `readFileSync` without outer `try/catch`, and omitted SVG `sandbox` CSP. | Rejected NUL/UNC/ADS + lexical escapes pre-I/O, re-checked `Object.hasOwn(ARTIFACT_MIME, extname(realFile))` post-`realpathSync.native`, switched to async `readFile` inside `try/catch`, and enforced `script-src 'none'; sandbox` on SVGs (`#115`). |
| `CR-09` | **P0** | [src/worktree.ts](../packages/dsh-swarm/src/worktree.ts#L92-L154), [L457-L666](../packages/dsh-swarm/src/worktree.ts#L457-L666), [L971-L998](../packages/dsh-swarm/src/worktree.ts#L971-L998) | Git default `core.quotepath=true` corrupted CJK/Unicode filenames into octal escapes in `previewLand`/`landTree`; 3-way delete branch compared raw CRLF against LF blob (false conflicts on Windows `autocrlf=true`); renames read missing `dstPath`; conflicting new files silently overwrote via `copyFileSync`; `workerName`/`baseSha`/sandbox bounds were unvalidated before `rmSync`. | Injected `-c core.quotepath=false` and `-z` NUL parsing; normalized CRLF/LF on `D` + fixed `R` rename source; always staged post-manifest new files via `git add -N`; enforced strict `workerName`/`baseSha` regexes, sandbox containment before `rmSync`, and dangling-junction-safe unlink (`#115`). |
| `CR-10` | **P1** | [src/protocol.ts](../packages/dsh-swarm/src/protocol.ts#L60-L66), [src/worktree.ts](../packages/dsh-swarm/src/worktree.ts#L1054-L1216) | `READONLY_ROLE_DENY_TOOLS` and `installOwnedPathsGuard` omitted `str_replace_editor`; `apply_patch` guard failed open on leading-whitespace headers; dangling symlinks escaped `existsSync`-based canonicalization. | Added `'str_replace_editor'` to `READONLY_ROLE_DENY_TOOLS` (`#99`) and `installOwnedPathsGuard` (fail-closed, leading-whitespace `apply_patch` regex, `lstatSync`+`readlinkSync` dangling-symlink resolution, UNC/ADS/NUL rejection, `#115`). |

### 3.3 Client Shell, React Lifecycle & CSS Architecture

| ID | Sev | Location | Root Cause | Verified Fix |
| --- | --- | --- | --- | --- |
| `CR-11` | **P0** | [src/style.css](../packages/dsh-swarm/src/style.css#L29-L66) | Blanket `.sw-panel svg { width: 15px; height: 15px; }` `(0,1,1)` overrode `.sw-dag-svg` and `.sw-hive-svg` `(0,1,0)`, collapsing both SVG visualizations to `15×15px`, while `.sw-panel button` `(0,1,1)` overrode `hive.css` buttons. | Scoped icon sizing via `:where(...)` excluding DAG/Hive/Reel SVGs and lowered button resets to `:where(.sw-panel) button` `(0,0,1)` (`#94`; verified in live Edge screenshots `#118`). |
| `CR-12` | **P0** | [src/ui/LandDiffModal.tsx](../packages/dsh-swarm/src/ui/LandDiffModal.tsx#L368-L391), [L551-L580](../packages/dsh-swarm/src/ui/LandDiffModal.tsx#L551-L580) | `previewLand` returns `{ ok: true, error: '<conflict>', diff, files }` on merge conflict so the diff remains inspectable, but the modal only checked `if (!res.ok)`, silently hiding conflict banners. | Added dedicated `previewConflict` state populated whenever `res.ok && res.error`, surfacing a prominent conflict alert banner while keeping the diff browsable (`#95`). |
| `CR-13` | **P1** | [src/client.tsx](../packages/dsh-swarm/src/client.tsx#L357-L394), [src/ui/Surfaces.tsx](../packages/dsh-swarm/src/ui/Surfaces.tsx#L269-L304) | Both `useSwarmProjection` and `useResolvedSwarmState` read `getSessions()` once during `subscribe()`; if mounted before `ctx.inject(['sessions'])` resolved, `sessions.list.subscribe()` was never attached and live updates froze. | Dynamically swapped `sessions.list.subscribe(onChange)` inside the `subscribeSessionsChange` callback with full teardown cleanup (`#94`, `#95`). |
| `CR-14` | **P1** | [src/client.tsx](../packages/dsh-swarm/src/client.tsx#L419-L466), [src/ui/LandDiffModal.tsx](../packages/dsh-swarm/src/ui/LandDiffModal.tsx#L341-L357), [src/ui/HiveDagView.tsx](../packages/dsh-swarm/src/ui/HiveDagView.tsx#L1095-L1110), [src/ui/ScreenshotReel.tsx](../packages/dsh-swarm/src/ui/ScreenshotReel.tsx#L172-L191) | Unaborted RPC controllers / uncleared jump & copy timers on unmount; `LandDiffModal` focus/Escape effect depended on `[open, applyPhase, onClose]` (stealing focus on every parent render); `HiveDagView` called `setPlaying(false)` inside `setReplayIdx` updater; `ScreenshotReel` leaked `failedMap`/`retryMap` across sessions; `Surfaces.tsx` retained `clickHandlers` on dispose. | Tracked & cleaned all timers/controllers/maps on unmount/dispose; split `LandDiffModal` focus/Escape effect to `[open]` with refs + broadened quoted CJK `DIFF_GIT_RE`; moved replay stop check to `useEffect`; added `sessionId` reset & `draggingRef` in `ScreenshotReel` (`#94`, `#95`, `#96`). |

## 4. Bundle Hygiene, Cross-Platform & Residual P2 Notes

- **Host ESM Bundles (`lib/index.js`, `lib/protocol.js`):** Every non-`node:` runtime import (`@deepseek-ai/{schemastery,dsh-brand,dsh-agent,dsh-llm,dsh-session,dsh-session-store,dsh-tools}`, `zod`) is declared in `package.json` `dependencies` or `peerDependencies` (`missingDeps: []`).
- **Browser Lazy-CJS Bundle (`lib/client.js`, `318,144 B`):** Starts with `window.__ModuleLoader__.load(...)`, bundles all 4 CSS layers via `meta: () => ({ stylesheets: { 'dsh-swarm.css': { text: () => ... } } })`, contains **zero** `zod` and **zero** `node:*` imports, and requires only browser-provided `'react'`, `'react/jsx-runtime'`, and `'react-dom'`.
- **Non-blocking P2 Observations (Acceptable / Future Polish):**
  1. `src/sessions.ts:1281` (`drainQueue`): adding an early `if (this.disposed || !this.store.isReady()) return` guard is a nice belt-and-suspenders hardening alongside `disposeAll()` clearing `wakeQueue` before `store.dispose()`.
  2. `src/tools.ts:266` (`action: 'plan'`): returning `deps.store.getState(rootAgent.session)?.plan ?? nextPlan` reflects any `attempts`/`boosted` increments applied in the post-save escalation loop on the same tool response.
  3. `src/ui/LandDiffModal.tsx:314-321`, `src/client.tsx:393`, `src/ui/Surfaces.tsx:302` (resolved in `#122`/`#123`): synchronous `initialPreview` error/conflict derivation and SSR `getServerSnapshot` parity were also verified closed during final sweep.
  4. `src/tools.ts` contains 10 `as unknown as JsonValue` casts strictly to bridge typed return objects onto `@deepseek-ai/dsh-tools`'s `JsonValue` schema (zero `as any` anywhere in `src/`).

## 5. Independent Verification Matrix

All verification commands ran under isolated `env/win/node/node.exe` (`v24.24.0`) with zero touches to `env/win/sandbox-home` or `C:\Users\TanPowasd\.dsh`:

| Suite / Check | Scope | Result |
| --- | --- | --- |
| `tsc -p packages/dsh-swarm/tsconfig.json --noEmit` (`src/**`) | Full strict TypeScript check on all 17 `src/` files | **0 errors** |
| Bundle & encoding scanner (`lib/{index,protocol,client}.js`, `src/**`) | `peerDependencies`, zero `zod`/`node:*`, `text: () =>`, `CR=0`, `as any: 0` | **PASS (100%)** |
| [test/unit.test.ts](../packages/dsh-swarm/test/unit.test.ts) | Protocol parsers, store projection/recovery, real-Git worktree & guard | **21 / 21 PASS** (`4.80s`) |
| [test/integration.test.ts](../packages/dsh-swarm/test/integration.test.ts) | Real Cordis end-to-end invariants, 429 failover, watchdog, RPC, headless | **11 / 11 PASS** (`10.28s`) |
| [test/stress.test.ts](../packages/dsh-swarm/test/stress.test.ts) | 10-worker backpressure (`<=4`), `swarm_wait` races, 4-worktree Windows merge, 250-post JSONL | **4 / 4 PASS** (`7.38s`) |
| [test/security-fault.test.ts](../packages/dsh-swarm/test/security-fault.test.ts) | Artifact HTTP jail, RPC fuzzing, Windows CJK/ADS/UNC/junctions, fault injection | **14 / 14 PASS** (`10.50s`) |
| [test/handoff-journeys.test.ts](../packages/dsh-swarm/test/handoff-journeys.test.ts) | Multi-slice Boost, crash/restart recovery, human intervention, headless deadlock guard | **6 / 6 PASS** (`#126`) |
| [test/prompt-eval.test.ts](../packages/dsh-swarm/test/prompt-eval.test.ts) | KV-cache prefix stability, Antigravity invariants, token budgets, 5 end-to-end workflows | **10 / 10 PASS** (`#124`) |
| [test/llmnotbook-compat.test.ts](../packages/dsh-swarm/test/llmnotbook-compat.test.ts) | `LLMnotBook@0.6.0` coexistence & deterministic 4-slice token/cost benchmarks | **9 / 9 PASS** (`#117`) |
| [test/e2e-web.test.ts](../packages/dsh-swarm/test/e2e-web.test.ts) | Live `dsh web` + headless Edge Dark/Light rendering + `200 OK` RPC & artifact route | **1 / 1 PASS** (`#118`) |
