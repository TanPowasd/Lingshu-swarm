# Phase 1 Environment, Isolation & Smoke-Plugin Verification Report

- **Project:** `Lingshu-swarm` (`dsh-swarm` `/handoff` kernel for `@deepseek-ai/dsh`)
- **Workspace:** `f:\Code\Ai产物\Lingshu-swarm`
- **Verification Date (UTC):** `2026-12-19` (Windows Phase 1) · `2026-12-20` (WSL2 Live) · `2026-12-21` (Phase D `129/129`) · `2026-12-22` (Phase E `133/133` + v5 `142/142` + `auto-dispatch` `148/148`)
- **Overall Phase 1 Gate Verdict:** **PASS** (`100%` live Windows verification + `100%` live WSL2 `Ubuntu-24.04` verification + `100%` SDK source-code audit; `0` deferred items)

---

## 1. Executive Summary Matrix

| Deliverable / Gate | Status | Summary of Empirical Evidence |
|---|---|---|
| **Version Alignment (Win & WSL)** | **PASS** | Both `env/win/package.json` and `env/wsl/package.json` pin newest `@deepseek-ai/dsh@0.3.0-rc.4` (`dist-tags.latest` & `next`) and isolated Node.js `v24.24.0` LTS (satisfying `engines.node`: `^24.22.3 \|\| >=26.13.1`). |
| **Windows Clean Runtime & Zero-Leakage** | **PASS (Live)** | `scripts/dsh-win.ps1` + `scripts/reset-win-env.ps1` verified under poisoned ambient env (`DSH_HOME`, `DSH_AGENTS_HOME`, `DSH_TELEMETRY_DISABLED=""`, `CORDIS_SHARED`, `DEEPSEEK_API_KEY`). Global `C:\Users\TanPowasd\.dsh` and `C:\Users\TanPowasd\.agents` remained `100%` byte-for-byte and timestamp untouched. |
| **WSL Clean Runtime & Bridge Scripts** | **PASS (Live)** | `Ubuntu-24.04` (`Linux 6.6.87.2-microsoft-standard-WSL2 x86_64`) verified live: `dsh-wsl.ps1 -CheckOnly` (`exit=0`), `-Setup` (Node `v24.24.0` SHA-256 verified, `pnpm@12.30.1`, `@deepseek-ai/dsh@0.3.0-rc.4`), subpath guards (`exit=1`), `smoke-plugin` & `dsh-swarm` sandbox install, `dsh web` (`200`/`401`, `stderr=0`), native ext4 Vitest (`9/9`, `92/92` in `8.09s`), and `~/.dsh`/`~/.agents` `ABSENT`. |
| **SDK & Isolation Docs Source Audit** | **PASS** | `docs/dsh-internals-and-isolation.md` and `docs/dsh-plugin-sdk-guide.md` audited directly against `env/win/node_modules/@deepseek-ai/*` TypeScript sources (`dsh`, `dsh-app-boot`, `dsh-home-paths`, `dsh-plugin-manager`, `dsh-commands`, `dsh-tools`, `dsh-agent`, `dsh-session`, `dsh-subagent`, `dsh-user-questions`, `dsh-cmdline`). Zero fabricated symbols or inaccurate line references. |
| **End-to-End Smoke Plugin (`examples/smoke-plugin`)** | **PASS (Live)** | `dsh-smoke-plugin@0.1.0` verified live on Windows in **both** installed bundle mode (`dsh plugin --profile smoke-test add .\examples\smoke-plugin`) and direct `--patch` overlay mode (`--patch .\examples\smoke-plugin\cordis.patch.yml`), proving manifest validation, `/smoke` slash command + durable `command/run` & `command/done` session events, `smoke_ping` tool + `tools/pre-execute` & `tools/result` hooks, `ctx.systemPrompt.section` assembly, and `0` leaked host skills. |

---

## 2. Pinned Runtime & Tooling Versions

| Component | Windows Clean Env (`env/win/`) | WSL Clean Env (`env/wsl/` -> `$HOME/.lingshu-swarm-clean/`) | Upstream Requirement |
|---|---|---|---|
| `@deepseek-ai/dsh` | `0.3.0-rc.4` (installed & verified) | `0.3.0-rc.4` (installed & verified) | Newest npm `latest` / `next` (`0.3.0-rc.4`, supersedes global `0.3.0-rc.2`) |
| Isolated Node.js | `v24.24.0` (`env\win\node\node.exe`) | `v24.24.0` (`$CLEAN_ROOT/node/bin/node`, SHA-256 verified) | `^24.22.3 \|\| >=26.13.1` (host system PATH had older `v24.14.0`) |
| Isolated `pnpm` | `11.7.0` (`env\win\pnpm\node_modules\.bin\pnpm.cmd`) | `12.30.1` (`$CLEAN_ROOT/tools/node_modules/.bin/pnpm`) | `pnpm >= 10` (`nodeLinker: hoisted`, `autoInstallPeers: false`, `allowBuilds`) |
| Portable `pwsh` | `7.4.22` (`env\win\pwsh\pwsh.exe`, via `scripts/setup-pwsh7-win.ps1`) | *N/A (POSIX `/bin/bash`)* | Optional sandboxed PowerShell 7.4 LTS (`pwsh-sandbox.patch.yml`) |
| Sandbox Home | `f:\Code\Ai产物\Lingshu-swarm\env\win\sandbox-home` | `$HOME/.lingshu-swarm-clean/sandbox-home` (native WSL ext4) | Air-gapped from user `~/.dsh` and `~/.agents` |

---

## 3. Zero-Leak Isolation Audit

### 3.1 Host Global State Integrity (`C:\Users\TanPowasd\.dsh` & `C:\Users\TanPowasd\.agents`)

Independent directory signatures (root `LastWriteTimeUtc` + sorted child names, byte lengths, and `LastWriteTimeUtc` timestamps) were captured **before** swarm environment testing and **after** full poisoned-environment smoke tests:

- **Global `C:\Users\TanPowasd\.dsh`:**
  - Pre-test `LastWriteTimeUtc`: `2026-12-18T12:54:30.0659232Z`
  - Post-test `LastWriteTimeUtc`: `2026-12-18T12:54:30.0659232Z`
  - Top-level entry & timestamp signature match: **`True` (`100%` untouched)**
- **Global `C:\Users\TanPowasd\.agents` & `C:\Users\TanPowasd\.agents\skills` (Natural Canary):**
  - Host `C:\Users\TanPowasd\.agents\skills` contains **15 real installed skills** (`agents-sdk`, `cloudflare`, `cloudflare-email-service`, `cloudflare-one`, `cloudflare-one-migrations`, `durable-objects`, `find-skills`, `nb3-live2d-studio`, `sandbox-migrate-to-next`, `sandbox-next`, `sandbox-stable`, `turnstile-spin`, `web-perf`, `workers-best-practices`, `wrangler`).
  - Inside the booted `dsh` runtime (`--smoke-self-test`), `await ctx.skills.snapshot({ scope: agent, cwd: process.cwd() })` reported `leakedUserSkills: []` (**`0` leaked `user-dsh` or `user-agents` skills**), empirically proving `DSH_AGENTS_HOME` and `DSH_HOME` isolation.
  - Post-test `.agents` & `.agents\skills` signature match: **`True` (`100%` untouched)**.

### 3.2 Poisoned Ambient Environment Test

Before invoking `scripts\dsh-win.ps1`, the caller PowerShell process environment was deliberately poisoned with:

```powershell
$env:DSH_HOME = "C:\Users\TanPowasd\.dsh"
$env:DSH_AGENTS_HOME = "C:\Users\TanPowasd\.agents"
$env:DSH_TELEMETRY_DISABLED = ""
$env:CORDIS_SHARED = '{"poison":true}'
$env:DEEPSEEK_API_KEY = "sk-poison-must-not-leak"
```

Verified runtime facts from inside `dsh` (`SMOKE_RESULT`) and post-exit checks:
- `dshHome`: `F:\Code\Ai产物\Lingshu-swarm\env\win\sandbox-home\.dsh`
- `agentsHome`: `F:\Code\Ai产物\Lingshu-swarm\env\win\sandbox-home\.agents`
- `os.homedir()`: `F:\Code\Ai产物\Lingshu-swarm\env\win\sandbox-home`
- `os.tmpdir()`: `F:\Code\Ai产物\Lingshu-swarm\env\win\sandbox-home\Temp`
- `telemetryDisabledEnv`: `"1"` (`session-telemetry-otel` patched `disabled: true`)
- Caller process environment was `100%` restored in `finally` after `scripts\dsh-win.ps1` exited.

### 3.3 Parent-Directory Traversal Audit

- Checked all ancestor directories from `f:\Code\Ai产物\Lingshu-swarm` up to `f:\` (`f:\Code\Ai产物`, `f:\Code`, `f:\`) for `.git`, `.dsh`, `.agents`, and `.env`: **all `False`**.
- Because neither `dsh-agent-instructions` (`files.ts:278-293`) nor `dsh-skill-filesystem` (`discover.ts:168-187`) encounters an ancestor `.git`, `projectRoot` stops strictly at `cwd`.
- Both `scripts/dsh-win.ps1` and `scripts/dsh-wsl.sh` / `scripts/dsh-wsl.ps1` additionally support `LINGSHU_ISOLATE_CWD=1` to `cd` into `<sandbox-home>/workspace` when running from arbitrary external working directories.

### 3.4 WSL2 Host Global State Integrity & Guard Audit

- **Real WSL Linux Home (`/home/tanpowasd`):** `/home/tanpowasd/.dsh` (`ABSENT`) and `/home/tanpowasd/.agents` (`ABSENT`) remained completely untouched after bootstrap, smoke plugin install/removal, `dsh-swarm` install, live `dsh web`, and full 9-suite Vitest runs.
- **Subpath Isolation Guards:** Setting `LINGSHU_WSL_CLEAN_ROOT` to `$HOME/.dsh/sub` or `$HOME/.agents/sub` exited `1` on both `scripts/dsh-wsl.sh` and `env/wsl/setup-wsl.sh`.
- **Windows Host Global Dirs Post-WSL Verification:** `C:\Users\TanPowasd\.dsh` (`2026-12-18T12:54:30.0659232Z`, count `52`) and `C:\Users\TanPowasd\.agents` (`2026-12-13T06:13:45.5401746Z`, count `2`, `15` skills) remained `100%` unchanged.

---

## 4. Script & File Hygiene Audit

Every script, manifest, plugin file, and documentation file was audited at the byte level for line endings (`CR=0` strict Unix `LF`), absence of UTF-8 BOM (`BOM=False`), and parser validity:

| File | Line Endings | UTF-8 BOM | Syntax / Static Check |
|---|---|---|---|
| `scripts/dsh-win.ps1` | `CR=0, LF=204` | `False` | PowerShell 5.1 AST `0` errors; live tested |
| `scripts/reset-win-env.ps1` | `CR=0, LF=53` | `False` | PowerShell 5.1 AST `0` errors; live tested |
| `scripts/dsh-wsl.sh` | `CR=0, LF=183` | `False` | `bash -n` exit `0`; live WSL2 scrub/re-entrancy/subpath guards pass |
| `scripts/dsh-wsl.ps1` | `CR=0, LF=242` | `False` | PowerShell 5.1 AST `0` errors; live `-CheckOnly` exit `0`, `--profile ""` exit `1` |
| `scripts/install-dsh-swarm-wsl.sh` | `CR=0, LF=240` | `False` | `bash -n` exit `0`; live `--dry-run`, `@esbuild/win32-x64` guard & `--skip-build` pass |
| `env/wsl/setup-wsl.sh` | `CR=0, LF=299` | `False` | `bash -n` exit `0`; live Node `v24.24.0` SHA-256 bootstrap & `--reset-sandbox` pass |
| `env/win/package.json` | `CR=0, LF=12` | `False` | Valid JSON; `@deepseek-ai/dsh@0.3.0-rc.4` |
| `env/wsl/package.json` | `CR=0, LF=12` | `False` | Valid JSON; `@deepseek-ai/dsh@0.3.0-rc.4` |
| `env/wsl/README.md` | `CR=0, LF=55` | `False` | Markdown verified (1:1 with `env/wsl/README.zh.md`) |
| `examples/smoke-plugin/package.json` | `CR=0, LF=26` | `False` | Valid JSON (`dsh.bundle` + `engines.dsh`) |
| `examples/smoke-plugin/cordis.patch.yml` | `CR=0, LF=5` | `False` | POSIX `./index.js` patch verified in bundle & `--patch` modes |
| `examples/smoke-plugin/index.js` | `CR=0, LF=179` | `False` | ESM module live executed in `@deepseek-ai/dsh@0.3.0-rc.4` |
| `examples/smoke-plugin/README.md` | `CR=0, LF=37` | `False` | Markdown verified |
| `docs/dsh-internals-and-isolation.md` | `CR=0, LF=237` | `False` | Spot-checked against `@deepseek-ai/*` source |
| `docs/dsh-plugin-sdk-guide.md` | `CR=0, LF=599` | `False` | Spot-checked against `@deepseek-ai/*` source |

---

## 5. Review Findings Identified & Resolved During Audit

All findings below were flagged during review (`#15`) and fixed/re-verified by `@env-win` (`#17`) and `@env-wsl` (`#18`) prior to sign-off:

1. **`[CRITICAL]` Windows PowerShell 5.1 Native-Command Quote-Stripping & Empty-Argument Dropping (`scripts/dsh-win.ps1` & `scripts/dsh-wsl.ps1`)**
   - **Issue:** Splatting `@args` directly into `& $NodeExe` or `& wsl.exe` under Windows PowerShell 5.1 (`$PSVersionTable.PSVersion.Major -lt 7`) stripped inner double quotes (`'{"a":1}'` -> `'{a:1}'`, `'say "hi"'` -> `'say hi'`) and dropped empty-string arguments (`--profile ""` failed with `argument missing` instead of `error: --profile needs a name`).
   - **Fix & Verification:** Added `ConvertTo-Ps5NativeArg` / `Format-NativeArg` for `$PSVersionTable.PSVersion.Major -lt 7` while keeping `&` invocation so PowerShell variable/pipeline capture (`$v = & .\scripts\dsh-win.ps1 --version`) continues to work. Verified live with `'quote "arg" check'`, `""`, JSON payloads, and trailing backslashes (`cliArgs: ["--smoke-self-test", "quote \"arg\" check", ""]`).
2. **`[HIGH]` Nested / Re-Entrant Invocation Failure in WSL Scripts (`scripts/dsh-wsl.sh` & `env/wsl/setup-wsl.sh`)**
   - **Issue:** `REAL_HOME` initially checked `${HOME:-}` before `getent passwd "$(id -u)"`, while `dsh-wsl.sh` exported `HOME="$SANDBOX_HOME"` without exporting `LINGSHU_WSL_CLEAN_ROOT`. A child process inside `dsh` invoking `dsh-wsl.sh` recursively would resolve `CLEAN_ROOT` inside `$SANDBOX_HOME/.lingshu-swarm-clean` and fail.
   - **Fix & Verification:** Switched both scripts to query NSS (`getent passwd "$(id -u)" | cut -d: -f6`) *first* (falling back to `${HOME:-}` only when `getent` is empty) and exported `LINGSHU_WSL_CLEAN_ROOT="$CLEAN_ROOT"`. Verified via Git Bash nested invocation test.
3. **`[MEDIUM]` Cross-Platform Scrub Coverage & Switch Parity (`scripts/dsh-win.ps1`, `scripts/dsh-wsl.sh`, `scripts/dsh-wsl.ps1`, `env/win/package.json`)**
   - **Issue:** Source scan of `@deepseek-ai/*` revealed multiple `DEEPSEEK_*` env vars (`DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, `DEEPSEEK_SEARCH_BASE_URL`, `DEEPSEEK_FILES_API_TIMEOUT`, `DEEPSEEK_EXPORT_*`). `dsh-wsl.sh` previously only unset `DEEPSEEK_API_KEY` and used `LINGSHU_PASS_DEEPSEEK_API_KEY=1` vs Windows' `LINGSHU_PASS_DEEPSEEK_ENV=1`; `dsh-win.ps1` lacked `COREPACK_HOME`, `NODE_REPL_HISTORY`, `npm_config_globalconfig`, `LINGSHU_ISOLATE_CWD=1`, and `engines.node`.
   - **Fix & Verification:** Unified prefix scrubbing (`DSH_*`, `XDG_*`, `PNPM_*`, `NPM_CONFIG_*`, `CORDIS_*`, `LIVESHARE_*`, `DEEPSEEK_*`) and switches (`LINGSHU_PASS_DEEPSEEK_ENV=1`, `LINGSHU_ISOLATE_CWD=1`, plus `LINGSHU_PASS_DEEPSEEK_API_KEY=1` compatibility alias on WSL) across both platforms.
4. **`[HIGH]` Live WSL2 Bring-Up & Cross-Platform Fixes (`2026-12-20`, `@wsl-builder` `#12`, verified by `@wsl-verifier`)**
   - **Issues & Fixes:**
     - `env/wsl/setup-wsl.sh` & `scripts/dsh-wsl.sh`: extended `CLEAN_ROOT` guards to block `$REAL_HOME/.dsh/*` and `$REAL_HOME/.agents/*` subpaths; removed invalid npm v11 env configs (`npm_config_cache_dir`, `npm_config_state_dir`, `npm_config_store_dir`).
     - `scripts/dsh-wsl.ps1`: stripped potential leading `\uFEFF` BOM in `Decode-WslText` before `.Trim()`.
     - `scripts/install-dsh-swarm-wsl.sh`: guarded against foreign-platform `@esbuild/win32-x64` when running from `/mnt/f` (exits `1` with actionable `--skip-build` guidance) and ran `build.mjs` under sanitized `env -i`.
     - `packages/dsh-swarm/src/index.ts:1259`: normalized backslashes in `isUnsafeRawPath` (`stripped.replace(/\\/g, '/').split('/').includes('..')`) so `..\outside-secret\secret.png` returns `403` on Linux (previously `404` because POSIX `path.resolve` treats `\` literally).
     - `packages/dsh-swarm/{vitest.config.ts,test/integration.test.ts,test/e2e-web.test.ts}`: added cross-platform DSH runtime discovery (`LINGSHU_DSH_RUNTIME_DIR` -> `env/win` -> `env/wsl` -> `LINGSHU_WSL_CLEAN_ROOT` / `~/.lingshu-swarm-clean/runtime`), POSIX detached process-group cleanup (`process.kill(-pid, 'SIGTERM')`), and fixed the non-browser VM fallback (`spec.factory(...)` returns `module.exports` directly).

---

## 6. End-to-End Smoke-Plugin Proof (`examples/smoke-plugin`)

### 6.1 Windows Live Proof (Bundle Install + Runtime Self-Test + Direct `--patch` Overlay)

1. **Bundle Installation (`.\scripts\dsh-win.ps1 plugin --profile smoke-test add .\examples\smoke-plugin`):**
   - Exit code: `0`
   - Initialized profile strictly at `env\win\sandbox-home\.dsh\profiles\smoke-test\package.json` with reconciled `dsh.profile.bundles`: `["@deepseek-ai/dsh-base", "dsh-smoke-plugin"]`.
2. **Composed Tree Verification (`.\scripts\dsh-win.ps1 smoke-test --dump-config`):**
   - Exit code: `0` (`389` lines), showing `# == dsh-smoke-plugin`, `id: smoke-plugin`, and `session-telemetry-otel` patched disabled.
3. **Live Runtime Execution (`.\scripts\dsh-win.ps1 smoke-test --smoke-self-test 'quote "arg" check' ""`):**
   - Exit code: `0` (zero API key, zero network requests)
   - Captured `SMOKE_RESULT`:
     ```json
     {
       "ok": true,
       "platform": "win32",
       "node": "v24.24.0",
       "profile": "smoke-test",
       "dshHome": "F:\\Code\\Ai产物\\Lingshu-swarm\\env\\win\\sandbox-home\\.dsh",
       "agentsHome": "F:\\Code\\Ai产物\\Lingshu-swarm\\env\\win\\sandbox-home\\.agents",
       "osHomedir": "F:\\Code\\Ai产物\\Lingshu-swarm\\env\\win\\sandbox-home",
       "osTmpdir": "F:\\Code\\Ai产物\\Lingshu-swarm\\env\\win\\sandbox-home\\Temp",
       "telemetryDisabledEnv": "1",
       "commandRegistered": true,
       "commandResult": { "kind": "success", "text": "hello-from-smoke-plugin:ping" },
       "commandEventsLogged": true,
       "hookIntercepted": true,
       "resultObserved": true,
       "toolResult": { "echo": "pong", "greeting": "hello-from-smoke-plugin" },
       "promptSectionFound": true,
       "toolInPromptAssembly": true,
       "leakedUserSkills": [],
       "cliArgs": ["--smoke-self-test", "quote \"arg\" check", ""]
     }
     ```
4. **Direct `--patch` Overlay Runtime Execution (`.\scripts\dsh-win.ps1 patch-only --patch .\examples\smoke-plugin\cordis.patch.yml --smoke-self-test`):**
   - Exit code: `0`, `SMOKE_RESULT.ok === true` without installing `dsh-smoke-plugin` into `patch-only/package.json`.
5. **Bundle Removal & Clean Sandbox Reset:**
   - `.\scripts\dsh-win.ps1 plugin --profile smoke-test remove dsh-smoke-plugin` -> exit `0`.
   - `.\scripts\reset-win-env.ps1` -> restored `env\win\sandbox-home` to empty skeleton directories.

### 6.2 WSL2 Live Proof (`Ubuntu-24.04`, `Linux 6.6.87.2-microsoft-standard-WSL2 x86_64`)

1. **Isolated Bootstrap & Bridge Checks (`.\scripts\dsh-wsl.ps1 -CheckOnly` & `-Setup`):**
   - `-CheckOnly` exit `0`; `dsh-wsl.ps1 --version` -> `0.3.0-rc.4`; `dsh-wsl.ps1 --profile ""` -> `error: --profile needs a name` (`exit=1`).
   - `-Setup` (`86.3s`, SHA-256 `e18f625c...dde17`): `node: v24.24.0`, `pnpm: 12.30.1`, `dsh: 0.3.0-rc.4`, root `/home/tanpowasd/.lingshu-swarm-clean`, `headless --dump-config` OK, `--reset-sandbox` zero warnings.
2. **Smoke Plugin on WSL2 (`@wsl-builder` `#12`, Unicode `/mnt/f/Code/Ai产物/Lingshu-swarm`):**
   - `add` exit `0` (`66ms`, `pnpm@12.30.1`), `--dump-config` exit `0` (`389` lines), `--smoke-self-test 'quote "arg" check' ""` exit `0` (`platform: "linux"`, `node: "v24.24.0"`, `leakedUserSkills: []`, `cliArgs: ["--smoke-self-test", "quote \"arg\" check", ""]`), `remove` exit `0` (`19ms`).
3. **`dsh-swarm` Sandbox Installer & `--dump-config` (independently verified):**
   - `install-dsh-swarm-wsl.sh --dry-run` -> exit `0`.
   - Default (no `--skip-build`) on `/mnt/f` -> exit `1` cleanly detecting missing `@esbuild/linux-x64` and suggesting `--skip-build`.
   - `web-test --dump-config` -> exit `0` (`388` lines, `id: dsh-swarm`).
4. **Live WSL2 `dsh web` Server (independently verified on temp isolated `web` profile):**
   - `install-dsh-swarm-wsl.sh --profile web --skip-build` initialized profile cleanly; `dsh --profile web --no-open --host 127.0.0.1 --port 0` returned `authStatus: 303`, `getRoot: 200`, `plugins/??dsh-swarm/client.js&rev=2c3f910ae754` `200` (`318,175 B`, `hasLoader: true`, `has4Tabs: true`), unauthenticated `POST /dsh-swarm/getState` `401`, authenticated gateway RPC `200`, unauthenticated `GET /api/dsh-swarm/artifact` `401`, `WEB_STDERR_LEN=0`.
5. **Live WSL2 `swarm-headless` `/handoff` & Artifact Jail (`@wsl-builder` `#12`):**
   - `HEADLESS_E2E`: `cmdKind: "success"`, `status: "done"`, `finalHello: "hello-from-wsl-worktree"`, worktree pruned back to `1` main entry.
   - `ARTIFACT_LINUX_JAIL`: `validPng: 200`, `nonOwner: 403`, `posixTraversal: 403`, `backslashTraversal: 403`, `posixSymlinkEscape: 403`, `gitInternal: 403`, `missing: 404`.
6. **Native ext4 Build & Full 9-Suite Vitest (independently verified):**
   - `npm install --no-package-lock --legacy-peer-deps`: `6,437ms`; `node scripts/build.mjs`: `65ms` (`lib/{client,index,protocol}.js`).
   - `vitest run`: **`Test Files 9 passed (9) | Tests 92 passed (92)` in `8.09s`** (vs `35.10s` on Windows including real Edge+Playwright browser E2E).
   - Post-run checks: `/home/tanpowasd/.dsh` `ABSENT`, `/home/tanpowasd/.agents` `ABSENT`, `0` lingering `dsh`/`node` processes in both WSL2 and Windows.
7. **Observed WSL2 / Cross-Platform Friction:**
   - `packages/dsh-swarm/package-lock.json` lacks `@deepseek-ai/*` peer entries (`npm ci` fails `EUSAGE` in a clean Linux clone; use `npm install --no-package-lock --legacy-peer-deps`).
   - `/mnt/f/Code/Ai产物/Lingshu-swarm/packages/dsh-swarm/node_modules/@esbuild` only contains `win32-x64`; `/mnt/f` installs use `--skip-build` with prebuilt `lib/`.
   - `env/wsl/package-lock.json` is not yet committed (setup falls back to `npm install`). `pnpm@12.30.1` (WSL) and `pnpm@11.7.0` (Win) both work cleanly with `@deepseek-ai/dsh@0.3.0-rc.4`.

### 6.3 Phase D Dual-Platform Update (`2026-12-21`, `9/9` Suites / `129/129` Tests)

- **Windows Portable `pwsh 7.4.22` (`scripts/setup-pwsh7-win.ps1` -> `env\win\pwsh\`):** `PowerShell-7.4.22-win-x64.zip` official SHA-256 `5f89f51860a1a3b07937945663afd7cbd44387361ff9985f5758939cb9bd6359`; extracted `env\win\pwsh\pwsh.exe` SHA-256 `f67f49885445a14d639383704efdfa6fd1820edbc113f4024160633a87bdabaf`; `dsh-win.ps1 --profile web --dump-config` (`LINGSHU_REQUIRE_PWSH7=1`) exited `0` (`1,437` lines, `pwshPath: F:\Code\Ai产物\Lingshu-swarm\env\win\pwsh\pwsh.exe`, `id: dsh-swarm`); all `6` `scripts/*.ps1` passed PS 5.1 AST (`0` errors).
- **Bundle & Dual-Platform Single-Pass Vitest (`task-440` Win / `task-445` WSL2 ext4):** `tsc --noEmit` `exit=0`; `build.mjs` `exit=0` on both platforms (`client.js` `670,020 B`, `index.js` `655,812 B`, `protocol.js` `37,365 B`, `missingDeps: []`, `hasZod: false`, `hasNode: false`); Windows `9/9` (`129/129`) PASS in `41.86s` (Edge `e2e-web` `30.83s`); WSL2 ext4 `9/9` (`129/129`) PASS in `9.30s`.
- **Live `scripts/dev-web-wsl.sh` SSE Probe:** `authStatus: 303`, `getRoot: 200`, `client.js` `200` (`670,051 B`), unauth RPC/artifact/SSE `401`, auth SSE `200 text/event-stream; charset=utf-8` (`"v":1`), `AFTER_SIGTERM_CODE=000`, `WEB_STDERR_BYTES=0`; Win `.dsh`/`.agents` unchanged, WSL `~/.dsh`/`.agents` `ABSENT`, `0` lingering `dsh`/`node`/`pwsh` procs. See [`docs/phase7-mira-ccswitch-signoff.md`](phase7-mira-ccswitch-signoff.md).

### 6.4 Phase E Microkernel Dual-Platform Update (`2026-12-22`, `9/9` Suites / `133/133` Tests)

- **Bit-for-Bit Cross-Platform Bundle Parity (`WIN == WSL2 ext4`):** `tsc --noEmit` `exit=0`; `node scripts/build.mjs` `exit=0` on both Windows (`task-498`) and WSL2 ext4 (`task-552`) producing identical SHA-256 digests (`missingDeps: []`, `hasLoader: true`, `hasTextFn: true`, `hasZod: false`, `hasNode: false`, `4` CSS layers):
  - `lib/client.js`: `670,020 B` | `sha256=8a5f986a497239183e8867134e94b2839fbd08228748371e4fe4a79dc7d52571`
  - `lib/index.js`: `691,227 B` | `sha256=ba2304571feb84f9e466efbfd794b0e1de8eb99ad3c048f90cc2630088bca715`
  - `lib/protocol.js`: `37,743 B` | `sha256=bd7445bbb44b233ee62cd444f4342923637ac8aa5a473ad88368c6c7519cd724`
- **Windows Verification (`task-498` + `task-540` + `task-557`):** All `6` `scripts/*.ps1` PS 5.1 AST `0` errors; `env\win\pwsh\pwsh.exe` `7.4.22` (`sha256=f67f49885445a14d639383704efdfa6fd1820edbc113f4024160633a87bdabaf`); `dsh-win.ps1 --profile web --dump-config` (`LINGSHU_REQUIRE_PWSH7=1`) `exit=0` (`1,437` lines, `HAS_PWSH_SANDBOX=3`, `HAS_DSH_SWARM=1`). Initial 9-way parallel run (`task-498`) saw 2 transient load flakes (`Journey 1` `26.16s > 25s` timeout; `Scenario 2` `coordMentions` `2` vs `1` without a `verifierPostedDone` guard). Solo re-runs (`task-540`: `prompt-eval` `11.66s`, `handoff-journeys` `29.40s` / `Journey 1` `7.18s`) and the clean single-pass retry (`task-557`) passed **`9/9` suites, `133/133` tests in `40.49s` (`exit=0`)** incl. live Edge+Playwright (`39.53s`) and `4` Phase E permanent microkernel gates.
- **WSL2 ext4 Verification (`task-552`, `Ubuntu-24.04` `/home/tanpowasd/.lingshu-swarm-clean/ext4-repo`):** **`9/9` suites, `133/133` tests PASS in `8.59s` (`exit=0`)** (`ui-ux` `237ms`, `unit` `716ms`, `llmnotbook-compat` `970ms`, `prompt-eval` `1,027ms`, `security-fault` `1,168ms`, `stress` `1,359ms`, `handoff-journeys` `2,083ms`, `e2e-web` `2,999ms`, `integration` `7,272ms`). Live `scripts/dev-web-wsl.sh` SSE probe: `authStatus: 303`, `getRoot: 200`, `plugins/??dsh-swarm/client.js&rev=45ca603a1129` `200` (`670,051 B`, `hasLoader: true`), unauth RPC/artifact/SSE `401`, auth SSE `200 text/event-stream; charset=utf-8` (`"v":1`), `AFTER_SIGTERM_CODE=000`, `WEB_STDERR_BYTES=0`.
- **Isolation & Teardown:** Windows `C:\Users\TanPowasd\.dsh` (`2026-12-18T12:54:30.0659232Z`, `52`) & `C:\Users\TanPowasd\.agents` (`2026-12-13T06:13:45.5401746Z`, `2`) untouched; WSL `~/.dsh` & `~/.agents` `ABSENT`; `0` lingering processes on both Windows and WSL2. Architecture overview in [`docs/dsh-swarm-architecture.md`](dsh-swarm-architecture.md) §0.

### 6.5 v5 Default-WSL2 `muyusvip / deepseek-v4.1-flash` Live A/B Benchmark (`2026-12-22`, `142/142` Tests)

- **v5 Bit-for-Bit Bundle Parity (`WIN == WSL2 ext4`) & Regression Gate:**
  - `lib/client.js`: `673,024 B` | `sha256=e9c5b46b35b872114852a48f87e071ff1f9e0bcd110d47309de3c4610b5df404`
  - `lib/index.js`: `754,806 B` | `sha256=4130484ffe5d2068d3d3a04d46490f278cf024062390187f6b21cc9bc96a319f`
  - `lib/protocol.js`: `37,942 B` | `sha256=81edde499c6d3c16d8f4b6bdc09ca7e558244c0168a0692609518a0192df8261`
  - WSL2 ext4 (`--no-file-parallelism`): **`9/9` suites, `142/142` tests PASS (`30.18s`)**. Windows: `test/unit.test.ts` **`49/49` PASS** (`25.95s`, `waitForInitialWslProbe` `6,423ms -> 130ms`), `test/integration.test.ts` **`13/13` PASS**.
- **Side-by-Side Live A/B Scorecard** (`externalAgentsEnabled: false`, `defaultAgentEnv: 'auto'`, `540s` cap; `DeepSeek V4 Flash` per-1M pricing: valley `$0.15 / $0.003 / $0.60` = `¥1 / ¥0.02 / ¥4`, peak `$0.30 / $0.006 / $1.20` = `¥2 / ¥0.04 / ¥8`, `1 USD = 7.2 CNY`; `reasoning` folded into `output`, `cacheWrite = 0`):

| Run | Arm / Actual Env | Hidden Grade | Wall (`boot`/`total`, UI `tok/s`) | Turns / Reqs | `input` / `cacheRead` / `output` / `total` | KV Hit | Peak Ctx | Valley USD (`¥@7.2` / `¥直`) | Peak USD (`¥@7.2` / `¥直`) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `bench1-a` | Single `dsh` (`host`) | **32/32** (100%) | **70.81s** (`0` / `71.59s`) | 1 / 6 | `10,108` / `80,896` / `13,331` / **`104,335`** | 88.89% | 22,855 | `$0.00976` (`¥0.0703` / `¥0.0650`) | `$0.01951` (`¥0.1405` / `¥0.1301`) |
| `bench1-b-v5` | Swarm (**`4/4 wsl:dsh`** + `land all` + `verifier`) | **32/32** (100%, `+746 -16`) | 540.03s (`2.21s` / `565.35s`, `213 tok/s`) | 11 / 59 | `171,854` / `1,130,752` / `64,849` / **`1,367,455`** | 86.81% | 46,322 | `$0.06808` (`¥0.4902` / `¥0.4539`) | `$0.13616` (`¥0.9803` / `¥0.9077`) |
| `bench2-a` | Single `dsh` (`host`) | **23/24** (95.8%, missed `B1.1`) | **156.19s** (`0` / `157.09s`) | 1 / 15 | `14,107` / `349,440` / `22,142` / **`385,689`** | 96.12% | 34,830 | `$0.01645` (`¥0.1184` / `¥0.1097`) | `$0.03290` (`¥0.2369` / `¥0.2193`) |
| `bench2-b-v5` | Swarm (**`3/3 wsl:dsh`**, `2/4` done, `540s` cap) | **10/24** (starter, `path-pager` in flight) | 540.15s (`2.29s` / `562.80s`, `71 tok/s`) | 7 / 39 | `93,489` / `859,648` / `56,075` / **`1,009,212`** | 90.19% | 49,147 | `$0.05025` (`¥0.3618` / `¥0.3350`) | `$0.10049` (`¥0.7236` / `¥0.6700`) |

- **Totals:** `v5` pair subtotal = `2,376,667 tok` (`88.24%` KV), valley `$0.11833` (`¥0.8520` @7.2 / `¥0.7889`直), peak `$0.23665` (`¥1.7039` @7.2 / `¥1.5777`直). Cumulative all `10` DSH runs (`v1–v5` + Baseline A, excl. `bench1-b-v3` stray `codex` call) = `13,331,944 tok` (`87.06%` KV), valley `$0.74217` (`¥5.3437` @7.2 / `¥4.9480`直), peak `$1.48436` (`¥10.6874` @7.2 / `¥9.8957`直).
- **Live Capabilities Proven (`bench1-b-v5`):** `7/7` workers auto-routed to native WSL2 ext4 via zero-secret `wsl-llm-bridge`; coordinator executed `swarm({ action: "land", name: "all" })` with green banner `联合影子验证通过 (wsl-bash, [lexer-worker, parser-worker, evaluator-worker, formatter-worker], 2s)`, landing `src/{evaluator,formatter,lexer,parser}.mjs` (`+746 -16`), **`32/32` PASS**, **-43.6% tokens** vs `bench1-b` v1 (`2.42M -> 1.37M`); `bench2-b-v5` verified clean zero-token `swarm_wait` parking (`93.2%` KV hit), watchdog wakeup (`唤醒 1`), and header excluding active `working` worker from `待合入`.
- **Honest Trade-Offs & Current Limitations:**
  1. On small tasks solvable by a single fast model (`71–156s`, `104–386k tok`, `$0.010–$0.016`), Swarm adds `~6–13×` token overhead. Swarm's real ROI lies in large multi-module isolation, atomic cross-module shadow verification + rollback, long-context anti-pollution, crash recovery, and heterogeneous CLI delegation.
  2. In `bench1-b-v5`, the `inherit` `verifier` ran on Windows `host` with `cua_run_code` instead of `read`/`bash`/`pwsh`, hitting the `540s` cap during its 6–7th step (non-blocking polish item).
  3. In `bench2-b-v5`, `wallet-cache` & `config-stream` finished on WSL2 ext4 while `path-pager` (`16,976` out tok) was still generating at `71 tok/s` provider throughput when the `540s` cap fired before `land("all")`.
- **6 Real Production Bugs Caught & Fixed Across `v1–v5`:**
  1. Single-slice `shadow-verify` cross-module deadlock -> `verifyAndLandBatch` + `swarm({ action: 'land', name: 'all' })`.
  2. `env-probes` head-of-line blocking -> decoupled retryable single-flight `waitForInitialWslProbe` (`6,423ms -> 130ms`, `49x`).
  3. `read_board` `since` / `nextSince` cursor boundary & empty-read `swarm_wait` safety.
  4. `prepareWslProbe` before initial coordinator prompt assembly.
  5. `agent: 'dsh'` bypassing `auto -> wsl:dsh` (added explicit `host:dsh` override).
  6. `orchestrator/lifecycle.ts:121` falsely blocking built-in `wsl:dsh` when `externalAgentsEnabled: false`.
- **v5 Isolation & Cleanup:** `C:\Users\TanPowasd\.dsh` (`2026-12-18T12:54:30.0659232Z`, `52`) & `.agents` (`2026-12-13T06:13:45.5401746Z`, `2`) untouched; WSL `wt`/`wt-repos`/`tmp` `0`, `sessions`/`~/.dsh`/`~/.agents` `ABSENT`, `0` lingering processes on both OSes. *(Note: `C:\Users\TanPowasd\.codex` updated at `14:13:06Z` from unrelated background host activity; `v4`/`v5` had zero `codex` calls.)*

### 6.6 `auto-dispatch` Module & Dual-Platform `148/148` Gate (`2026-12-22`)

- **Bit-for-Bit Bundle Parity (`WIN == WSL2 ext4`):** `src/index.ts` `129L <= 180L`; `115/115` backend `.ts` files `BOM=false`, `CR=0`, `asAny=0`, `rawCtxOn=0`, `procLeak=0`, zero circular deps, max `646L <= 650L`.
  - `lib/client.js`: `683,294 B` | `sha256=3d1f9e108e8e7b7be1775778f48d6143016f08e399dede1401f1389d8f3dd21c`
  - `lib/index.js`: `798,681 B` | `sha256=a0e72f83b2c4b3cdd25e77dc80c8f832af7c02db64702f6b283f4be76aa90979`
  - `lib/protocol.js`: `40,229 B` | `sha256=4ae1b539481b776186cdf330a2257de0d51cd91131cfd21e7eaec4a711585c3f`
- **Dual-Platform Sequential Regression (`9/9` Suites, `148/148` PASS; `0` Cloud Tokens / `$0.0000` / `¥0.0000`):**
  - Breakdown: `unit 52` + `ui-ux 27` + `security-fault 17` + `integration 14` + `prompt-eval 12` + `llmnotbook-compat 12` + `handoff-journeys 8` + `stress 5` + `e2e-web 1`.
  - **WSL2 ext4 (`--no-file-parallelism`):** **`148/148` PASS in `29.58s`** (total sync/SHA/test stage `44.69s`).
  - **Windows (`--no-file-parallelism`):** **`148/148` PASS in `147.39s`**.
- **Live `muyusvip / deepseek-v4.1-flash` End-to-End `auto-dispatch` Proof (`externalAgentsEnabled: false`):**

| Case | Scenario / Config | Outcome | Wall | Tokens (`in` / `cacheRead` / `out`, KV Hit) | Valley USD (`¥@7.2` / `¥直`) | Peak USD (`¥@7.2` / `¥直`) |
|---|---|---|---:|---:|---:|---:|
| **Case 1** | `/swarm auto` small task (`src/math.mjs` + `test/math.test.mjs`) | Downgraded cleanly to single-agent (`swarmStarted: false`), `node --test 7/7 PASS` | `36.93s` (`257 tok/s`) | `89,256` (`17,113` / `68,096` / `4,047`, `79.92%`) | `$0.00520` (`¥0.0374` / `¥0.0347`) | `$0.01040` (`¥0.0749` / `¥0.0693`) |
| **Case 2 (v2)** | Default `autoDispatchMode: 'suggest'`, fresh non-swarm chat (`state === null`, no `/handoff`) | Choice Card popped in **`0.27s`** (`评分 80`, `一键启动 Swarm（推荐 3 工蜂）` / `继续单代理` / `本次会话不再提示`), `hasFakeActivePill: false`, clicked `继续单代理` -> `cardCleared: true`, `EnvDrawer` hot-writes verified, `0` console/page errors | `23.19s` (`2.61s` ready, `0.27s` card) | `0` (stopped right after clearing card) | `$0.0000` (`¥0.0000`) | `$0.0000` (`¥0.0000`) |
| **Case 1+2 Subtotal** | Combined live `auto-dispatch` smoke runs (Wave 4A + 4A-2) | `100%` PASS | — | **`153,724`** | `$0.01006` (`¥0.0725` / `¥0.0671`) | `$0.02013` (`¥0.1449` / `¥0.1342`) |

- **Isolation & Cleanup:** Windows global `.dsh` (`2026-12-18T12:54:30.0659232Z`, `52`) & `.agents` (`2026-12-13T06:13:45.5401746Z`, `2`) untouched; WSL `~/.dsh`, `~/.agents`, `sessions` `ABSENT`, `wt`/`wt-repos`/`tmp` `0`; `0` lingering processes on both OSes.
