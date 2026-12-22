# Phase C / v0.2 Final Sign-Off Report: Dual-Plane Hardened `dsh-swarm` (`0.1.0` -> v0.2 Architecture)

> **Bilingual Counterpart:** Simplified Chinese 1:1 edition at [`docs/phase6-v02-signoff.zh.md`](phase6-v02-signoff.zh.md).
>
> **Master Gate Verdict:** **PASS (`9/9` Test Suites, `118/118` Tests on BOTH Windows `33.47s` and WSL2 ext4 `7.97s`, `0` TypeScript/Build Errors, `0` Open P0/P1/Security/UX Defects, `18/18` Issues Closed + LLM Tool Schema Slimming + UI Progressive Disclosure + 1:1 Google Antigravity PixelBee Swarm UI Locked, Live Windows Edge `6` Screenshots & `menu_probe` + WSL2 `dev-web-wsl.sh` SSE Verified, `0` Host Leakage, `0` Lingering Processes).**

---

## 1. Master Gate Verdict & Artifact Footprint

All Phase C Grand Slam (P0 + P1 + P2) upgrades converged across `19` source files (`15` `.ts`/`.tsx` + `4` `.css`) and `9` test suites (`115` tests), audited independently by **4N** (`#51` -> `#59`), **4C** (`#47`/`#49` -> `#58` + `#63`), and **`@wsl-verifier`**:

| Check | Command / Target | Measured Result | Verdict |
|---|---|---|---|
| **TypeScript Strict Gate** | `tsc --noEmit` (`15` `.ts`/`.tsx` + `9` `test/` files) | `exit=0`, `0` errors, `0` real `as any` casts in `src/` | PASS |
| **Dual Bundle Build & Purity** | `node scripts/build.mjs` + bundle import audit | `index.js` `421,436 B`, `protocol.js` `24,684 B`, `client.js` `579,075 B`; `missingDeps: []`, `hasLoader: true`, `hasTextFn: true`, `hasZod: false`, `hasNode: false`, `4` CSS layers, `sw-bee-svg` pure SVG | PASS |
| **Windows Vitest Regression** | `env\win\node\node.exe` single-pass `vitest run` | **`9/9` files passed, `118/118` tests passed (`33.47s`, `exit=0`)** incl. live Edge+Playwright (`32.73s`) & `menu_probe` | PASS |
| **WSL2 ext4 Vitest Regression** | `Ubuntu-24.04` native ext4 single-pass `vitest run` | **`9/9` files passed, `118/118` tests passed (`7.97s`, `exit=0`)** | PASS |
| **Live WSL2 `dev-web-wsl.sh` & SSE** | Isolated temp `web` profile HTTP + SSE probe | `authStatus: 303`, `GET /` `200`, `client.js` `200` (`579,106 B`), unauth RPC/artifact/SSE `401`, auth SSE `200 text/event-stream; charset=utf-8` (`"v":1` snapshot) | PASS |
| **Script Hygiene & AST** | `scripts/*.ps1` (5 files) + `scripts/*.sh` (3 files) + `env/wsl/setup-wsl.sh` | PS 5.1 AST `0` errors; `bash -n` exit `0`; `dev-web-wsl.sh --dry-run` exit `0` | PASS |
| **Host Isolation & Teardown** | Windows & WSL2 global dirs + process scan | Win `.dsh` (`52`) & `.agents` (`2`, `15` skills) unchanged; WSL `~/.dsh` & `~/.agents` `ABSENT`; `0` lingering `dsh`/`node` procs | PASS |

---

## 2. Phase C Grand Slam Capabilities Delivered

1. **Dual-Plane Kernel (`src/protocol.ts`, `src/telemetry.ts`, `src/store.ts`, `src/board.ts`):** Compact `ignorable: true` durable ledger (`board`, `roster`, `delta`) paired with ~200B `dshSwarmSummary` (`awaitingHuman`, `tokenTotals`, `budgetPct`) + full `dshSwarm` projection, plus an in-memory `LiveTelemetryHub` (`500ms` coalesced frames, instant `"v":1` snapshot, `0` JSONL writes).
2. **Verified Shadow Integration Queue & Transactional Git Tree (`src/shadow.ts`, `src/worktree.ts`):** Pre-land verification inside `.dsh-swarm/integration` with `scrubVerifyEnv()` (strips `KEY|PASSWORD|SECRET|TOKEN` and `DSH_*`), transactional `.dsh-swarm/rollbacks/<landId>/` rollback bundles, selective `includeFiles`, read-only temp `GIT_INDEX_FILE` `previewLand`, on-demand `getFileDiff`, `hasUnlandedChanges` kill guard, and Chinese `/handoff 合入` & `/handoff 撤销合入`.
3. **OS-Enforced Read-Only Roles & 60s Approval Banner (`src/sessions.ts`):** `verifier`/`critic` enforce `sandbox/mode: 'read-only'`; Web workers run `approval/policy: 'ask'` with `{ prepend: true }` `approval/request` 60s countdown bridge (auto-fail-closed `'deny'` on timeout or headless).
4. **Node 24 SSE Telemetry & Token/KV Cache Dashboard (`src/index.ts`, `src/client.tsx`, `src/ui/Surfaces.tsx`):** Owner-only `GET /api/dsh-swarm/events` (`MAX_SSE_CONNECTIONS = 32`, `peer.signal` revocation, `onReqClose` premature-close guard); `EventSource` gated strictly to `'active' | 'paused'` handoffs; live KV cache hit rate, Boost share, budget progress bar (`0..1` -> `0%..100%`), `exportReport` button, selective `LandDiffModal`, and adaptive narrow-sidebar `HiveDagView`.
5. **True 3-Tier Routing, Schema Trimming & `contextMode: 'diff'` (`src/prompt.ts`, `src/tools.ts`, `src/sessions.ts`):** `workerModel` / default / `boostModel` + `fallbackChain` (`{ prepend: true }` 429/5xx failover gated strictly on `!hasNotebookRecall` for root coordinator); workers drop dynamic `dsh-swarm:state` context (`0` `<system-reminder>` churn); `swarm_wait` clamps `since` to kernel-delivered cursor; `COORDINATOR_ACTIVE_DENY_TOOLS` trims `workflow` + `team_task_*` and workers trim `get_goal`; cross-model `critic` supports clean `contextMode: 'diff'`.
6. **`LLMnotBook` Bidirectional Flywheel & First-Class WSL2 DX (`scripts/dev-web-wsl.sh`):** Closing `[done]` compiles `## 架构决策与避坑记录` from decisions/blockers/boosts/rollbacks; WSL `/mnt/<drive>` repos use native ext4 `nativeWtRoot` with dual-root `SEC-4` `realpathSync.native` artifact jail; `scripts/dev-web-wsl.sh` mirrors `scripts/dev-web-win.ps1`.

---

## 3. Unified 9-Suite Dual-Platform Vitest Matrix (`118/118` Tests)

| Suite | Tests | WSL2 ext4 Time | Key Phase C Verified Coverage | Result |
|---|---:|---:|---|---|
| `test/unit.test.ts` | `31` | `636ms` | `rollbackLand`, selective `includeFiles`, read-only `previewLand`, `getFileDiff`, dual-root, `scrubVerifyEnv`, shadow verify queue, permanent **LLM Tool Schema Budget Gate** | `31/31` PASS |
| `test/integration.test.ts` | `12` | `7,128ms` | OS `sandbox/mode: 'read-only'`, `approval/policy: 'ask'` + 60s bridge, `{ prepend: true }` 429 failover, `killed` tombstone anti-hijack | `12/12` PASS |
| `test/prompt-eval.test.ts` | `11` | `906ms` | Zero worker `dsh-swarm:state` churn, kernel-clamped `swarm_wait`, slim prompt locks (`内核自动注入 diff`, `force:true`), `5` multi-turn scenarios | `11/11` PASS |
| `test/stress.test.ts` | `5` | `1,282ms` | `1,000`-event `LiveTelemetryHub` coalescing, exact token/cache math (`42.86%`), `0` JSONL writes, dynamic `BOARD_WIRE_LIMIT` | `5/5` PASS |
| `test/e2e-web.test.ts` | `1` | `1,798ms` | Live `dsh web` + SSE `401`/`200 text/event-stream` `"v":1`; Windows Edge+Playwright (`32.73s`, `6` Antigravity shots + `menu_probe`) | `1/1` PASS |
| `test/security-fault.test.ts` | `16` | `1,027ms` | SSE `/api/dsh-swarm/events` `403`/`405`/`400`/`200`, dual-root `resolveManagedWorktreeRoots`, POSIX backslash traversal | `16/16` PASS |
| `test/llmnotbook-compat.test.ts` | `12` | `862ms` | 3-tier routing savings, `## 架构决策与避坑记录` flywheel, `!hasNotebookRecall` coordinator failover gating (`Compact-3k` `peakTok -33.8%`, `Std-12k` `peakTok -60.4%` / `cost -90.9%` vs naive) | `12/12` PASS |
| `test/ui-ux.test.tsx` | `23` | `200ms` | Budget bar, SSE gating, progressive disclosure, permanent **PixelBee `22×18` & Antigravity `swarm_board` contract (`5.7`)**, 4-layer CSS PostCSS AST | `23/23` PASS |
| `test/handoff-journeys.test.ts` | `7` | `1,697ms` | Journey 7 Shadow Integration red->green, bare `kill` refusal on unlanded `tree`, Chinese `/handoff 撤销合入` & `合入` | `7/7` PASS |
| **Total** | **`118`** | **`7.97s` (Win: `33.47s`)** | **Zero failures, zero skipped, zero hangs after 1:1 Antigravity UI (`#118`)** | **`118/118` PASS** |

---

## 4. Red-Team & Final-Gate Defect Closure Ledger (`18/18` Closed, `0` Open)

### 4.1 4N Kernel & Security Audit (`#51` -> `#59`: `3` P0 + `7` P1 = `10` Closed)

| # | Severity | Location | Remediated Issue | Status |
|---:|---|---|---|---|
| 1 | P0 | `src/sessions.ts:1615-1631,1834-1855` | Web 60s `approval/request` bridge dead under `policy: 'never'` -> switched non-headless telemetry workers to `'ask'` + `{ prepend: true }` bridge | CLOSED |
| 2 | P0 | `src/shadow.ts:124-140,255-268` | Unscrubbed `process.env` leaked to verify scripts -> added `scrubVerifyEnv()` filtering `KEY/PASSWORD/SECRET/TOKEN` & `DSH_*` | CLOSED |
| 3 | P0 | `src/index.ts:1870-1951` | Node 24 SSE `req.on('close')` premature disconnect + missing `peer.signal` revocation & cap -> guarded `onReqClose`, abort listener, `MAX_SSE_CONNECTIONS = 32` | CLOSED |
| 4 | P1 | `src/sessions.ts:553-590,1653-1805` | `externalResumed` worker dropped status/error/429 tracking + `killed` tombstone hardening | CLOSED |
| 5 | P1 | `src/sessions.ts:1165,1185,2203,2264` | Queued initial brief did not advance `lastDeliveredSeqByAgent` cursor | CLOSED |
| 6 | P1 | `src/board.ts:808-834` | Headless coordinator `swarm_wait` wake missed concurrent posts during `await readAllBoardPosts` | CLOSED |
| 7 | P1 | `src/board.ts:231,290` | `silentAlertsByMember` / `hardLimitAlertsByMember` never reset after recovery | CLOSED |
| 8 | P1 | `src/shadow.ts:549-554` | Empty merge-plan early return left `shadowVerify` stuck on `'applying'` | CLOSED |
| 9 | P1 | `src/worktree.ts:1535,1844,2397,2425,2456` | Modify/delete conflict guard, `rollbackLand` deleted-file refusal & `SAFE_BACKUP_FILE_RE` + `try/catch`, `previewLand` filter parity | CLOSED |
| 10 | P1 | `src/tools.ts:152-221,606-624`, `src/index.ts:731,872` | Partial/empty `includeFiles` falsely marked `landed: true` & advanced DAG; `ask_user_question` non-timeout throw leaked `awaitingHuman` | CLOSED |

### 4.2 4C UI / UX / Prompt Red-Team & Pixel Audit (`#47`/`#49` -> `#58`: `6` Closed)

| # | Severity | Location | Remediated Issue | Status |
|---:|---|---|---|---|
| 11 | P0 | `src/client.tsx:447,455,463`, `src/index.ts:258-265`, `src/ui/Surfaces.tsx:442-458` | Launchpad `--mode=...` flag mismatch -> canonical `--team`/`--boost`/`--fast` plus bidirectional `--mode=` parser | CLOSED |
| 12 | P0 | `src/client.tsx:1686-1687,1978-2020` | `budgetPct` `0..1` ratio rendered as `0%–1%` -> scaled by `100` for display, warnings & tone | CLOSED |
| 13 | P0 | `src/client.tsx:1664-1684`, `src/ui/Surfaces.tsx:521-553` | Cold SSE zero-frame (`seq: 0`) masked persisted Token/KV cache metrics -> fallback to persisted metrics | CLOSED |
| 14 | P1 | `src/style.css:586-588,706` | `.sw-body` flex-shrink clipped `T2` & `ScreenshotReel` -> added `:where(.sw-body > *) { flex: none; }` | CLOSED |
| 15 | P1 | `src/client.tsx:900-915,1062,2772`, `src/ui/Surfaces.tsx:390,417` | Idle/completed/non-swarm tabs opened SSE -> strictly gated to `'active' | 'paused'` handoffs | CLOSED |
| 16 | P1 | `src/ui/LandDiffModal.tsx:511-517,1005-1047`, `src/client.tsx:599,889` | Truncated files hidden in default all-files view -> `missingDiffMetas` stub cards; `.sw-scope` composer exclusion; ISO `expiresAt` fallback | CLOSED |

### 4.3 Independent Final-Gate Catch & Hardening (`#67` -> `#72` / `#75`: `2` Closed)

| # | Severity | Location | Remediated Issue | Status |
|---:|---|---|---|---|
| 17 | P1 (OOM) | `test/llmnotbook-compat.test.ts:1802-1896` | Case B mock responder returned `post_message('[done]')` without `!sawBackup` / `idx` cap, triggering a `4,089 MB` V8 heap OOM loop that blocked Vitest's `20s` timeout on WSL2 ext4 -> fixed with guard, cap, assertions & `finally` teardown (`20/20` Windows+WSL2 stress runs by `@qa-tests`, `20/20` + `10/10` by `@kernel-runtime`) | CLOSED |
| 18 | P2 (Hardening) | `src/sessions.ts` (`#75`) | Async failover race hardening: `coordDisposed`/`coordFailoverInFlight`/`workerFailoverInFlight`, post-await `agent.status === 'idle'` immediate continue, `state.status === 'active'` guard, and clean slot release when `fallback === undefined` | CLOSED |

---

## 5. Post-Phase-C LLM Tool Surface Slimming (`#78` -> `#87`)

Human-only escape hatches (all `19` Web UI RPCs and `/handoff` slash commands such as `/handoff 撤销合入 <landId>`) remain `100%` intact, while LLM-visible tool schemas were trimmed and permanently guarded in `test/unit.test.ts`:

| Metric | Before Slimming (Phase C) | After Slimming (`#87`) | Delta |
|---|---:|---:|---:|
| Coordinator `toolsJson` (incl. `ask_user_question`) | `7,413 chars (~2,501 tok)` | `4,138 chars (~1,035 tok)` | **`-44.2%` chars / `-58.6%` tok** |
| Worker `toolsJson` (`4` tools) | `4,259 chars (~1,712 tok)` | `2,111 chars (~528 tok)` | **`-50.4%` chars / `-69.2%` tok** |
| `Compact-3k` `peakTok` vs. `(A)` Serial | `4,126` vs `4,004` (`+3.0%`) | `2,650` vs `4,004` (`-33.8%`) | **`-36.8 pp` reversal** |
| `Std-12k` `peakTok` vs. `(A)` Serial | `7,181` vs `15,128` (`-52.5%`) | `5,997` vs `15,128` (`-60.4%`) | **`-7.9 pp` better** |
| `Std-12k` `costUnits` vs. Naive Swarm `(B)` | `134.87` vs `1,098.64` (`-87.7%`) | `99.95` vs `1,098.64` (`-90.9%`) | **`-3.2 pp` cheaper** (`-21.1%` vs `A1-1x`) |

---

## 6. UI Progressive Disclosure Slimming & 4C Pixel Sign-Off (`#91` -> `#104`)

All advanced actions remain 100% accessible while cutting visual density via progressive disclosure (zero feature loss):

- **Header & Overview Telemetry De-duplication:** Sticky sidebar header reduced to `1` primary CTA (`继续`/`暂停`) + `···` overflow menu and a single compact `缓存 76% · $0.02` pill; `Token · KV 缓存` in Overview defaults to a collapsed single-line summary strip (auto-expands when budget `>= 80%`), freeing `~95px` so `T1–T5` all fit cleanly above the fold.
- **Single-Row `34px` `SwarmDock` Capsule:** Narrow-pane `@container (max-width: 580px)` rules fit `Teamwork · 已暂停 · [缓存 76%] · 2/5 · 1阻塞` + `[插话] · [▶] · [打开面板]` on one unclipped row inside `~445px` chat width.
- **Member Cards (`<= 2` Primary Actions) & WAI-ARIA `···` Overflow Menu:** Unlanded worktrees highlight `预览并合入` + `实时动态`; secondary actions (`撤销此次合入`, `插话改向`, `驳回重做`, `升档 Boost`, `查看会话 (只读)`, destructive `终止`) live inside a keyboard-navigable `···` popover verified live (`menu_probe: {"opened":true,"closed_on_esc":true,"visible_menu_items":6}`).
- **Live Edge Playwright 6-Screenshot 4C Sign-Off (`#104` by `@ux-prompt-optimizer`):** Initial progressive-disclosure pass verified `6` Dark/Light screenshots with `0` clipping, `0` contrast defects, and `0` console/page/HTTP errors.

---

## 7. 1:1 Google Antigravity Native Swarm UI (`PixelBee` + Warm Hex Hive, `#109` -> `#117`)

Built directly on top of the progressive-disclosure architecture with zero Canvas/external assets and locked by permanent contract test `5.7` (`test/ui-ux.test.tsx` `23/23 PASS`):

- **Pure-SVG `22×18` `PixelBee` Engine & Queen Tile:** SSR-safe SVG pixel bees (`sw-bee-svg`, `sw-bee-wing-f0`/`f1`, `sw-bee-working`) with deterministic per-member hues (`getBeeAccentColor`) plus a dark-hex `#1C1B22` crowned queen tile (`--sw-queen-tile` / `--sw-queen-pattern`) carried across `Overview`, `Board`, `Members`, `Hive`, `SwarmDock`, `SwarmCommandCard`, and `LandDiffModal`.
- **Story-First `总览` (`Overview`):** Replaces legacy 2×2 KPI boxes with a **Goal Hero** card, multi-segment SVG completion ring (`2 / 5 项任务已完成`), embedded live `previewOnly` hexagonal hive (`查看完整蜂巢 →`), collapsed single-line `Token · KV 缓存` summary strip, and Threads-style task rows with `1x` pixel-bee owner chips.
- **Warm Flat-Top Hexagonal `蜂巢图` & `3px` Scrubber:** Golden center queen hex (`协调者 2/5`) surrounded by hue-tinted worker hexes with green perimeter progress rings, Boost badges, message flight arcs, and `⏮ / ◀ / ▶` + `3px` hairline replay scrubber (`#7 / #7`).
- **Borderless `消息板` & `50×44` `2x` `成员与树` Roster:** Flat hover message rows with `32×28` pixel-bee avatars and `→ @recipient` headers; `2x` (`44×36` in `50×44` tile) member roster with collapsed `hidden` retired group, `<= 2` primary actions per card, and unclipped 6-item WAI-ARIA `···` menu (`menu_probe: {"opened":true,"closed_on_esc":true,"visible_menu_items":6}`).
- **Live Edge Playwright 6-Screenshot 4C Sign-Off (`#117` by `@ux-prompt-optimizer`):** All 6 `1440×900` Dark/Light screenshots (`e2e-swarm-dark.png`, `e2e-swarm-light.png`, `e2e-swarm-hive-dark.png`, `e2e-swarm-members-dark.png`, `e2e-swarm-members-menu-dark.png`, `e2e-swarm-board-light.png`) passed with `0` console/page/HTTP errors.
- **Documentation Pairs Updated:** [`docs/phase6-v02-signoff.md`](phase6-v02-signoff.md) / [`docs/phase6-v02-signoff.zh.md`](phase6-v02-signoff.zh.md), [`docs/benchmark-and-llmnotbook-compat.md`](benchmark-and-llmnotbook-compat.md) / [`docs/benchmark-and-llmnotbook-compat.zh.md`](benchmark-and-llmnotbook-compat.zh.md), [`README.md`](../README.md) / [`README.zh.md`](../README.zh.md), and [`packages/dsh-swarm/README.md`](../packages/dsh-swarm/README.md) / [`packages/dsh-swarm/README.zh.md`](../packages/dsh-swarm/README.zh.md) — strict 1:1 parity, UTF-8 without BOM, Unix LF (`CR=0`), `0` broken relative links.
