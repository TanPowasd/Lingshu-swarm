# Phase D Final Sign-Off Report: Four-Pillar Heterogeneous Swarm, `SwarmRouter`, CC Switch Read-Only Import & `pwsh 7.4.22`

> **Bilingual Counterpart:** Simplified Chinese 1:1 edition at [`docs/phase7-mira-ccswitch-signoff.zh.md`](phase7-mira-ccswitch-signoff.zh.md).
>
> **Master Gate Verdict:** **PASS (`9/9` Test Suites, `129/129` Tests on BOTH Windows `41.86s` and WSL2 ext4 `9.30s`, `0` TypeScript/Build Errors, `15/15` 4N Red-Team Findings + `4C` Pixel Items + `4` Wave-4 Verification Fixes Closed, Live Windows `pwsh 7.4.22` + `7` Edge v2 Screenshots + WSL2 `dev-web-wsl.sh` SSE `stderr=0` Verified, `0` Host Leakage, `0` Lingering Processes).**

---

## 1. Master Gate Verdict & Artifact Footprint

Phase D expanded `dsh-swarm` with four production pillars — **`SwarmRouter` (3-state circuit breaker + presets + sticky failover + read-only CC Switch SQLite import)**, **Heterogeneous External CLI / ACP Worker Runner (`claude`, `codex`, `dsh`, `wsl:*`)**, **First-Class Dual-OS Execution (`pwsh 7.4.22` portable sandbox + WSL2 ext4 bridge)**, and **Progressive Disclosure UI v2 (`TriageInbox`, `算力与环境` Drawer, `#channel` Bar, Antigravity `PixelBee` Hive)**:

| Check | Command / Target | Measured Result | Verdict |
|---|---|---|---|
| **TypeScript Strict Gate** | `tsc --noEmit` | `WIN_TSC_EXIT=0`, `0` errors | PASS |
| **Dual Bundle Build & Purity** | `node scripts/build.mjs` + import audit (Win & WSL2 ext4) | `client.js` `670,020 B`, `index.js` `655,812 B`, `protocol.js` `37,365 B` (identical bytes on Win & WSL2); `missingDeps: []`, `hasLoader: true`, `hasTextFn: true`, `hasZod: false`, `hasNode: false`, `4` CSS layers | PASS |
| **Windows `pwsh 7.4.22` Sandbox** | `scripts/setup-pwsh7-win.ps1` + `dsh-win.ps1 --dump-config` | `pwsh.exe` `7.4.22` (exe SHA-256 `f67f4988...7bdabaf`, zip SHA-256 `5f89f518...9bd6359`); `DUMP_CONFIG_EXIT=0`, `LINES=1437`, `HAS_PWSH_SANDBOX=3`, `HAS_DSH_SWARM=1` | PASS |
| **PowerShell Script AST** | All `6` `scripts/*.ps1` (PS 5.1 parser) | `TOTAL_PS_AST_ERRORS=0` (`dev-web-win`, `dsh-win`, `dsh-wsl`, `install-dsh-swarm-win`, `reset-win-env`, `setup-pwsh7-win`) | PASS |
| **Solo Windows Vitest Gate** | `env\win\node\node.exe` single-pass `vitest run` | **`9/9` files passed, `129/129` tests passed (`41.86s`, `exit=0`)** incl. live Edge+Playwright (`30.83s`) | PASS |
| **WSL2 ext4 Vitest Gate** | `Ubuntu-24.04` `/home/tanpowasd/.lingshu-swarm-clean/ext4-repo` | **`9/9` files passed, `129/129` tests passed (`9.30s`, `exit=0`)** | PASS |
| **Live WSL2 `dev-web-wsl.sh` SSE** | Isolated `web` profile HTTP + SSE probe | `authStatus: 303`, `getRoot: 200`, `client.js` `200` (`670,051 B`), unauth RPC/artifact/SSE `401`, auth SSE `200 text/event-stream; charset=utf-8` (`"v":1`), `AFTER_SIGTERM_CODE=000`, `WEB_STDERR_BYTES=0` | PASS |
| **Host Isolation & Teardown** | Windows & WSL2 global dirs + process scan | Win `.dsh` (`52`) & `.agents` (`2`, `15` skills) unchanged; WSL `~/.dsh` & `~/.agents` `ABSENT`; `0` lingering `dsh`/`node`/`pwsh` procs | PASS |

---

## 2. Phase D Four-Pillar Architecture Summary

1. **`SwarmRouter` & CC Switch Read-Only Import (`src/router.ts`, `src/protocol.ts`):** 3-state circuit breaker with `halfOpenProbeStartedAt` self-healing & `finally` release; `4` built-in routing presets (`balanced`, `heterogeneous`, `failover`, `economy`) + custom `routingPresets` + `modelAllowlist`; per-route tariff ledger (`providerPricing`); explicit opt-in read-only SQLite preview/import (`importCcSwitch` RPC, never exposes raw API keys, rejects `\0`/UNC/ADS/`..`/non-DB extensions/`>64 MiB`).
2. **Heterogeneous External CLI & ACP Runner (`src/cli-worker.ts`, `src/sessions.ts`):** Supports `agent` runner specs (`dsh`, `claude`, `codex`, `wsl:dsh`, `wsl:claude`, `wsl:codex`) with scrubbed env, zero-`shell: true` Win32 `.cmd` shim resolution (`resolveWin32Command`), WSL2 isolated `wsl:dsh` execution, NDJSON/ACP streaming (`2 MiB` line cap, `session/load` resume), `enforceReadOnlyCleanTree`, and safe `relayToWorker` cross-OS handoff.
3. **First-Class Dual-OS Execution (`scripts/setup-pwsh7-win.ps1`, `src/wsl-bridge.ts`):** Portable `env/win/pwsh/pwsh.exe` (`7.4.22`, UTF-8 profile + `pwsh-sandbox.patch.yml`); hardened WSL2 Git bridge (`--verbatim-files-from`, `$CLEAN_ROOT/wt/` dual guard, strict `SAFE_WSL_DISTRO_RE`, `/proc/version` detection, `64 KiB` line cap, `fallback` shadow status).
4. **Progressive Disclosure UI v2 (`src/ui/TriageInbox.tsx`, `src/ui/HiveDagView.tsx`, `src/client.tsx`):** `TriageInbox` filters out active `working` workers and regular DAG-waiting tasks, rendering compact single-row `.sw-triage-row` cards (`Codex · WSL` / `Claude`); `算力与环境` slide-over drawer (`min(100%, 460px)`) houses `模型路由` / `异构 Agent` / `执行底座` tabs; progressive `#channel` strip hides when only `#main` exists; `27` total `/dsh-swarm` RPC endpoints (`+8` in Phase D).

---

## 3. Unified 9-Suite Dual-Platform Vitest Matrix (`129/129` Tests)

| Suite | Tests | WSL2 ext4 Time | Windows Time | Result |
|---|---:|---:|---:|---|
| `test/unit.test.ts` | `37` | `870ms` | `13.45s` (solo) | `37/37` PASS |
| `test/integration.test.ts` | `13` | `7,876ms` | `16.81s` | `13/13` PASS |
| `test/prompt-eval.test.ts` | `12` | `1,369ms` | `18.19s` | `12/12` PASS |
| `test/security-fault.test.ts` | `17` | `1,500ms` | `19.37s` | `17/17` PASS |
| `test/stress.test.ts` | `5` | `1,585ms` | `13.51s` | `5/5` PASS |
| `test/llmnotbook-compat.test.ts` | `12` | `1,291ms` | `14.27s` | `12/12` PASS |
| `test/handoff-journeys.test.ts` | `8` | `2,836ms` | `40.48s` | `8/8` PASS |
| `test/ui-ux.test.tsx` | `24` | `321ms` | `247ms` | `24/24` PASS |
| `test/e2e-web.test.ts` | `1` | `3,933ms` | `30.83s` (Edge) | `1/1` PASS |
| **Total (single pass)** | **`129`** | **`9.30s`** | **`41.86s`** | **`129/129` PASS** |

---

## 4. Red-Team Closure Ledger (`4N` `#170` + `4C` `#171` + `Wave 4` `#176`–`#178`)

### 4.1 4N Backend & Security Red-Team (`#170`: `7` P0 + `7` P1 + `1` Re-Review = `15` Closed)

| ID | Group / Owner | Remediated Finding | Status |
|---|---|---|---|
| `P0-W1` | `@kernel-worktree` | `wsl-bridge.ts:1309` added `--verbatim-files-from` blocking GNU tar `-T` option injection | CLOSED |
| `P0-W2` | `@kernel-worktree` | Dual `$CLEAN_ROOT/wt/` sandbox guard + `assertSafeWslWorktreePath` + strict `SAFE_DISTRO_RE` / `SAFE_WSL_DISTRO_RE` | CLOSED |
| `P1-W3` / `P1-W4` | `@kernel-worktree` | WSL selective `includeFiles` rename escape guard, `isFile()` check, `/proc/version` WSL check, `'fallback'` shadow status, `64 KiB` line cap | CLOSED |
| `P0-R1` | `@kernel-runtime` | `router.ts` `halfOpenProbeStartedAt` self-healing + `observed()` `finally` release; `probeRoutes` timer cleanup; `validateSqliteDbPath` (`\0`/UNC/ADS/`..`/ext/`<=64 MiB`) | CLOSED |
| `P0-R2` | `@kernel-runtime` | `cli-worker.ts` WSL2 `snapshotDirtyFiles` + `enforceReadOnlyCleanTree`, shell-free `resolveWin32Command`, `settled` double-finalize guard, `2 MiB` NDJSON/ACP cap, ACP `session/load` | CLOSED |
| `P0-R3` | `@kernel-runtime` | Unified `wsl:dsh` on WSL2 isolated root; `relayToWorker` pre-validates names, avoids `killed` collisions, appends board post after dispatch, separates host/WSL paths | CLOSED |
| `P1-R4` | `@kernel-runtime` | Per-route `resolveRouteTariff` + `router.recordLedgerUsage`, active preset `fallbackChain`, `modelAllowlist` check, `pinSticky: false` clear, cancel suppresses false `[blocked]` | CLOSED |
| `P1-PROTO` | `@arch-optimizer` | Relaxed `rosterMemberPatchSchema.stickyRouteKey` (`protocol.ts:710`) so `''` sentinel clears stickiness during delta replay (while `rosterMemberSchema` keeps `.min(1)`) | CLOSED |
| `P0-A1` | `@kernel-api` | `index.ts:1315` `user-questions/request` `{ prepend: true }`; `ASK_TIMED_OUT` no longer passes aborted `req.signal` | CLOSED |
| `P0-A2` | `@kernel-api` | Defense-in-depth validation on `importCcSwitch`, `applyRoutingPreset` (`routingPresetSchema.safeParse`), and `switchMemberModel` (blocks `coordinator` & `sessionId`) | CLOSED |
| `P1-A3` | `@kernel-api` | Single-owner `loadMonitor` lease released on `agent/disposed`; no premature `wsl:*` rejection pre-probe; Schemastery `roleAgents`/`builtin` & barrel exports | CLOSED |

### 4.2 4C UI/UX/Prompt Audit (`#171`) & Wave 4 Cross-Platform Gate Fixes (`#176`–`#178`)

| Area | Owner | Remediated Item | Status |
|---|---|---|---|
| Hive chip overlap | `@ui-hive` (`#166`) | Moved `.sw-hive-runtime-chip` (`Claude` / `Codex·WSL`) inside each hexagon's flat bottom edge (`y = radius * 0.866 - 14`) | CLOSED |
| Triage & header polish | `@ui-shell` (`#167`) | Excluded `working` workers & regular DAG-waiting tasks; compact single-row `.sw-triage-row`; pill-bordered `● 算力与环境` button | CLOSED |
| Drawer width & `#channel` | `tokens.css` / `@wsl-builder` (`#169`) | `.sw-drawer` width `min(100%, 460px)` (4 symmetric 3-line preset cards); showcase seeds `channel: 'ui'` for progressive `#channel` strip | CLOSED |
| WSL2 `test/unit.test.ts:1559` | `@qa-tests` (`#178`) | Platform-branched `buildCliCommand('wsl:codex')` assertion (Linux runs native `executable: 'codex'`, Windows wraps `wsl.exe`) | CLOSED |
| `Scenario 2` load tolerance | `@qa-tests` (`#178`) | Asserts strict zero-CC board invariant + `coordStep` `3..4` for benign `followup` vs `swarm_wait` `wokeImmediately` race | CLOSED |
| Win 9-way Git timeouts | `@wsl-builder` (`#177`) / `@qa-tests` (`#175`) | Widened real-Git timeouts (`unit` `20s`, `prompt-eval` `30s`, `security-fault` `1.4` `20s`, `handoff-journeys` `Journey 1` `25s`/`35s`) | CLOSED |

---

## 5. LLM Tool Schema Budget Gate & Token Benchmarks (`#170`, `task-440` / `task-445`)

- **Schema Budget Gate (locked in `test/unit.test.ts`):** `swarmToolArgsSchema = 1,899 chars (<= 2,200)`, `workerSwarmToolArgsSchema = 1,229 chars (<= 1,400)`, `SWARM_RPC_METHODS = 27`.
- **Live Cordis Wire Payloads (`task-440` Win / `task-445` WSL2):**
  - Coordinator (`[ask_user_question, post_message, read_board, swarm, swarm_wait]`): `2,871 chars` Win / `2,674 chars` WSL2 prompt; `toolsJson` **`4,228 chars (~1,057 tok)`**.
  - Worker (`[post_message, read_board, swarm, swarm_wait]`): `1,493 chars` Win / `1,510 chars` WSL2 prompt; `toolsJson` **`2,201 chars (~551 tok)`**.

| Benchmark | `peakChars` vs `(A)` | `peakTok` vs `(A)` | `totalInputTok` vs `(B)` | `costUnits` vs `(B)` | `costUnits` vs `(A2-strong)` |
|---|---:|---:|---:|---:|---:|
| **`Compact-3k` (Win)** | `-50.1%` | `-29.8%` (`2,810` vs `4,004`) | `-62.5%` | `-81.0%` (`58.93` vs `310.97`) | `-42.9%` |
| **`Compact-3k` (WSL2)** | `-51.3%` | `-33.2%` (`2,673` vs `4,004`) | `-62.7%` | `-81.1%` (`58.77` vs `310.97`) | `-43.0%` |
| **`Std-12k` (Win)** | `-62.2%` | `-60.2%` (`6,019` vs `15,128`) | `-82.0%` | `-90.8%` (`100.88` vs `1,098.64`) | `-73.5%` |
| **`Std-12k` (WSL2)** | `-62.2%` | `-60.2%` (`6,024` vs `15,128`) | `-82.1%` | `-90.8%` (`100.72` vs `1,098.64`) | `-73.5%` |

---

## 6. Verified v2 `1440×900` Edge Screenshots (`#171`, `#173`)

All 7 screenshots reside under `C:\Users\TanPowasd\.gemini\antigravity\brain\b9a64944-613f-41a2-bf82-ef35e550afd8\` (`env_drawer_probe: {closed_before:true, opened:true, tab_count:3, closed_on_esc:true}`, `menu_probe: {opened:true, closed_on_esc:true, visible_menu_items:8}`, `triage_visible:true`, `channels_visible:true`, `0` console/page/HTTP errors):

| Screenshot File | Bytes | Verified Surface |
|---|---:|---|
| `e2e-swarm-dark.png` | `141,269` | Dark Overview: `● 算力与环境` pill, compact `TriageInbox`, Goal Hero, Hive preview, Token strip, `T1`/`T2` |
| `e2e-swarm-light.png` | `141,213` | Light Overview: crisp contrast & unclipped single-row `SwarmDock` |
| `e2e-swarm-env-drawer-dark.png` | `125,342` | `算力与环境` slide-over drawer (`模型路由` / `异构 Agent` / `执行底座`, 4 symmetric preset cards, CC Switch import) |
| `e2e-swarm-hive-dark.png` | `156,635` | Dark Hex Hive: `Claude` & `Codex·WSL` chips seated inside bottom flat edges, `#8 / #8` scrubber |
| `e2e-swarm-members-dark.png` | `148,723` | Dark Members roster: `50×44` `2x` pixel-bee avatars, runtime chips, `<= 2` primary buttons |
| `e2e-swarm-members-menu-dark.png` | `158,398` | Dark Members `···` popover: 8 unclipped items incl. `切换模型/线路` & `接力给其他 Agent` |
| `e2e-swarm-board-light.png` | `160,209` | Light Board: progressive `全部频道 / #main / #ui` strip, borderless `32×28` pixel-bee rows |

**Synced Bilingual Documentation Pairs:** [`docs/phase7-mira-ccswitch-signoff.md`](phase7-mira-ccswitch-signoff.md) / [`docs/phase7-mira-ccswitch-signoff.zh.md`](phase7-mira-ccswitch-signoff.zh.md), [`docs/env-verification-report.md`](env-verification-report.md) / [`docs/env-verification-report.zh.md`](env-verification-report.zh.md), [`README.md`](../README.md) / [`README.zh.md`](../README.zh.md), and [`packages/dsh-swarm/README.md`](../packages/dsh-swarm/README.md) / [`packages/dsh-swarm/README.zh.md`](../packages/dsh-swarm/README.zh.md).
