# Lingshu-swarm

> **Swarm in shape, Handoff at its core.** A zero-core-fork, 4-pillar autonomous multi-agent collaboration kernel (`packages/dsh-swarm`) for [`@deepseek-ai/dsh`](https://www.npmjs.com/package/@deepseek-ai/dsh) (verified baseline `0.3.0-rc.4`).

[简体中文说明](README.zh.md) · [Plugin Manual (EN)](packages/dsh-swarm/README.md) · [插件完整手册（中文）](packages/dsh-swarm/README.zh.md)

Invoke **`/handoff <objective>`** (or its full-parity alias **`/swarm <objective>`**) once to delegate end-to-end engineering work to a durable multi-agent kernel uniting four complementary modes:

- **`swarm`** — Parallel peer sessions (`origin: 'side'`), dual-plane kernel (compact ledger + zero-JSONL SSE live telemetry), targeted `@mention` wakeup, and kernel-clamped zero-token `swarm_wait`
- **`boost`** — True 3-tier model routing (`workerModel` / default / `boostModel` + `SwarmRouter` 3-state circuit breaker, 4 presets, `modelAllowlist`, sticky failover & opt-in read-only CC Switch SQLite import) with diff-only adversarial critique loops
- **`teamwork`** — Structured incremental task lists (`plan` / `ownedPaths` / `blockedBy` / `acceptance`), heterogeneous runners (`agent`: `dsh`, `claude`, `codex`, `wsl:*`), automatic DAG advancement, and Verified Shadow Integration Queue before touching `rootCwd`
- **`grill-me` (lightweight gate)** — On ambiguous interactive goals, checks project memory and codebase first and asks at most 3 crisp multiple-choice questions via native `ask_user_question` (auto-skipped on `--fast` or headless)

---

## Four-Pillar Architecture

```mermaid
flowchart TD
    U["User: /handoff or /swarm objective"] --> C["Root Coordinator (Main repo cwd · Pinned default model)"]
    C -->|"1. Pre-flight recall (optional)"| NB["Pillar 4 · LLMnotBook<br/>(Cross-session decisions & @recent evidence · Root-only)"]
    C -->|"2. Light clarify (<= 3 Qs)"| Q["ask_user_question<br/>(Auto-skipped in --fast / headless)"]
    C -->|"3. Plan & dispatch"| B["Pillar 3 · Public Board<br/>(Append-only #seq · @name doorbell · PluginRecordMap)"]
    B <-->|"Atomic swarm_wait (0 tokens) + Host watchdog"| W["Pillar 2 · Wakeup<br/>(SwarmSessionManager · origin: side · 429 failover)"]
    W --> W1["Worker A (default model)"]
    W --> W2["Worker B (boost escalation after 2 failures)"]
    W --> V["Verifier / Critic (read-only · boostModel)"]
    W1 --> T1["Pillar 1 · Git Tree<br/>(.dsh-swarm/worktrees/w-a + node_modules link)"]
    W2 --> T2["Pillar 1 · Git Tree<br/>(.dsh-swarm/worktrees/w-b + stash create snapshot)"]
    T1 & T2 -->|"git add -N -> diff --binary -> apply --3way"| C
    C -->|"Land + final summary"| NB
```

> **Why keep `LLMnotBook` strictly on the Root Coordinator?** `TanPowasd/LLMnotBook@0.6.0` hashes projects by normalized `cwd`, blocks `origin: 'side'` workers from calling `notebook_recall`, and revokes recall authorization if the root agent switches model routes. `dsh-swarm` keeps the root coordinator pinned to the user's default model while isolated worktree workers naturally filter out intermediate noise — zero lock contention and zero fork required. See [`docs/four-pillar-advisory.md`](docs/four-pillar-advisory.md).

---

## Quickstart

> **Safe-by-default guarantee:** Every launcher and default installer in this repository isolates runtime state inside a dedicated sandbox directory and **never** reads or modifies your real `~/.dsh` or `~/.agents`. Your global profile is touched only when you explicitly pass `-Target global` (or `--target global`) and confirm.

### 1. Windows Isolated Runtime (Ready Now)

The isolated Windows environment pins `@deepseek-ai/dsh@0.3.0-rc.4`, Node.js `v24.24.0`, `pnpm@11.7.0`, and portable PowerShell `7.4.22` (`env/win/pwsh/pwsh.exe`, via `.\scripts\setup-pwsh7-win.ps1`) under `env/win/` with sandbox root `env/win/sandbox-home/`:

```powershell
# Inspect isolated runtime version (zero global ~/.dsh touch)
.\scripts\dsh-win.ps1 --version

# Build packages/dsh-swarm using the isolated Node.js binary
.\scripts\dev-web-win.ps1 -BuildOnly

# Preview sandbox installation (no build, no writes)
.\scripts\install-dsh-swarm-win.ps1 -DryRun

# Install into isolated sandbox-home web profile
.\scripts\install-dsh-swarm-win.ps1
```

Reset the Windows sandbox directory anytime:

```powershell
.\scripts\reset-win-env.ps1              # Wipe and recreate sandbox-home
.\scripts\reset-win-env.ps1 -KeepDotEnv  # Keep sandbox-home\.dsh\.env
```

### 2. One-Click Isolated Web UI Launchers (Windows & WSL2)

Build, install/refresh into the isolated `web` profile, and launch the browser UI in one command:

```powershell
# Windows default: http://127.0.0.1:3188 (DEEPSEEK_* scrubbed by default)
.\scripts\dev-web-win.ps1

# Forward ambient DEEPSEEK_* env vars, custom port, skip auto-opening browser
.\scripts\dev-web-win.ps1 -PassDeepSeekEnv -Port 3200 -NoOpen

# Dry-run without building or launching
.\scripts\dev-web-win.ps1 -DryRun -PassDeepSeekEnv -Port 3200 -NoOpen
```

```bash
# WSL2 / Linux 1:1 mirror (http://127.0.0.1:3188; never touches real ~/.dsh)
bash scripts/dev-web-wsl.sh --skip-build --no-open   # On /mnt/<drive> with prebuilt lib/
bash scripts/dev-web-wsl.sh --dry-run --pass-deepseek-env --port 3200 --no-open
```

Open any session in the browser and type `/handoff <your objective>` (or click the **Swarm** icon in the session header) to open the right-sidebar collaboration board (live SSE telemetry, KV cache/budget meter, transactional diff preview & rollback, and adaptive Hive/DAG view).

### 3. WSL2 (`Ubuntu-24.04`) Isolated Runtime (Verified)

The isolated WSL2 runtime (`Linux 6.6.87.2-microsoft-standard-WSL2 x86_64`) is **verified live** with Node.js `v24.24.0`, `pnpm@12.30.1`, and `@deepseek-ai/dsh@0.3.0-rc.4` (Phase E microkernel `9/9` Vitest suites, `133/133` tests PASS on native ext4 in `8.59s` and Windows in `40.49s`; see [`env/wsl/README.md`](env/wsl/README.md), [`docs/env-verification-report.md`](docs/env-verification-report.md), and [`docs/dsh-swarm-architecture.md`](docs/dsh-swarm-architecture.md) §0):

```powershell
# 1. Verify WSL2 readiness and bootstrap native ext4 runtime (Node v24.24.0 + dsh 0.3.0-rc.4)
.\scripts\dsh-wsl.ps1 -CheckOnly
.\scripts\dsh-wsl.ps1 -Setup

# 2. Smoke check
.\scripts\dsh-wsl.ps1 --version
.\scripts\dsh-wsl.ps1 headless --dump-config
```

Then inside WSL, install `dsh-swarm` into the isolated sandbox runtime:

```bash
bash scripts/install-dsh-swarm-wsl.sh --dry-run
bash scripts/install-dsh-swarm-wsl.sh --skip-build  # Use prebuilt lib/ on /mnt/<drive> checkouts
```

> **Performance & build tip:** On a Windows `/mnt/<drive>` checkout, `packages/dsh-swarm/node_modules/@esbuild` holds only `win32-x64`, so pass `--skip-build` after building on Windows. For fastest `pnpm`/`git worktree` I/O and native Linux builds, clone onto WSL ext4 (e.g. `~/Lingshu-swarm`) and run `npm install --no-package-lock --legacy-peer-deps` inside `packages/dsh-swarm` before running `install-dsh-swarm-wsl.sh`.

### 4. Optional: Explicit Global `dsh` Profile Install

To opt in to installing `dsh-swarm` into your real `dsh` profile (always supports dry-run and requires interactive confirmation):

```powershell
# Windows (-Target global required; prompts for 'yes' unless -Yes is passed)
.\scripts\install-dsh-swarm-win.ps1 -Target global -Profile web -DryRun
.\scripts\install-dsh-swarm-win.ps1 -Target global -Profile web

# Uninstall anytime
dsh plugin --profile web remove dsh-swarm
```

```bash
# WSL / Linux (--target global required; non-interactive runs require --yes)
bash scripts/install-dsh-swarm-wsl.sh --target global --profile web --dry-run
bash scripts/install-dsh-swarm-wsl.sh --target global --profile web

# Uninstall anytime
dsh plugin --profile web remove dsh-swarm
```

---

## Repository Layout

| Path | Purpose |
|---|---|
| [`packages/dsh-swarm/`](packages/dsh-swarm/README.md) | `dsh-swarm` modular microkernel plugin (`SwarmKernel`, `DshHookGateway`, `ActionRegistry`, `11`-module DAG, `14` thin facades, Host ESM + Browser `client.js` + tests) |
| [`scripts/dev-web-win.ps1`](scripts/dev-web-win.ps1) / [`scripts/dev-web-wsl.sh`](scripts/dev-web-wsl.sh) | One-click Windows & WSL2 isolated Web UI builders and launchers |
| [`scripts/install-dsh-swarm-win.ps1`](scripts/install-dsh-swarm-win.ps1) | Opt-in Windows installer (`sandbox` default, explicit `global`) |
| [`scripts/install-dsh-swarm-wsl.sh`](scripts/install-dsh-swarm-wsl.sh) | Mirror WSL / Linux opt-in installer (strict LF) |
| [`scripts/dsh-win.ps1`](scripts/dsh-win.ps1) / [`scripts/reset-win-env.ps1`](scripts/reset-win-env.ps1) / [`scripts/setup-pwsh7-win.ps1`](scripts/setup-pwsh7-win.ps1) | Zero-leak Windows sandbox launcher, reset utility, and portable `pwsh 7.4.22` installer |
| [`scripts/dsh-wsl.ps1`](scripts/dsh-wsl.ps1) / [`scripts/dsh-wsl.sh`](scripts/dsh-wsl.sh) | WSL2 preflight bridge and zero-leak Linux launcher |
| [`env/wsl/`](env/wsl/README.md) | Native ext4 WSL runtime manifest and `setup-wsl.sh` |
| [`examples/smoke-plugin/`](examples/smoke-plugin/README.md) | Minimal runnable `dsh` smoke-plugin reference |
| `docs/` | 1:1 paired English & Simplified Chinese design specs, audits, and reports (below) |

---

## Documentation Index (1:1 Bilingual Pairs)

| Topic | English | Simplified Chinese |
|---|---|---|
| **`dsh-swarm` User Manual (commands, config, Web UI, troubleshooting)** | [`packages/dsh-swarm/README.md`](packages/dsh-swarm/README.md) | [`packages/dsh-swarm/README.zh.md`](packages/dsh-swarm/README.zh.md) |
| **Phase D Four-Pillar Sign-Off Report** | [`docs/phase7-mira-ccswitch-signoff.md`](docs/phase7-mira-ccswitch-signoff.md) | [`docs/phase7-mira-ccswitch-signoff.zh.md`](docs/phase7-mira-ccswitch-signoff.zh.md) |
| **Phase C / v0.2 Final Sign-Off Report** | [`docs/phase6-v02-signoff.md`](docs/phase6-v02-signoff.md) | [`docs/phase6-v02-signoff.zh.md`](docs/phase6-v02-signoff.zh.md) |
| **Phase 5 Final Sign-Off Report** | [`docs/phase5-final-signoff.md`](docs/phase5-final-signoff.md) | [`docs/phase5-final-signoff.zh.md`](docs/phase5-final-signoff.zh.md) |
| **Four-Pillar Advisory (V1 baseline)** | [`docs/four-pillar-advisory.md`](docs/four-pillar-advisory.md) | [`docs/four-pillar-advisory.zh.md`](docs/four-pillar-advisory.zh.md) |
| **Phase 4 Baseline Verification Report** | [`docs/phase4-verification-report.md`](docs/phase4-verification-report.md) | [`docs/phase4-verification-report.zh.md`](docs/phase4-verification-report.zh.md) |
| **UI Design System (Dark & Light)** | [`docs/ui-design-system.md`](docs/ui-design-system.md) | [`docs/ui-design-system.zh.md`](docs/ui-design-system.zh.md) |
| **Security & Reliability Audit Report** | [`docs/security-and-reliability-audit.md`](docs/security-and-reliability-audit.md) | [`docs/security-and-reliability-audit.zh.md`](docs/security-and-reliability-audit.zh.md) |
| **`LLMnotBook` Compatibility & Token Benchmark** | [`docs/benchmark-and-llmnotbook-compat.md`](docs/benchmark-and-llmnotbook-compat.md) | [`docs/benchmark-and-llmnotbook-compat.zh.md`](docs/benchmark-and-llmnotbook-compat.zh.md) |
| **Prompt Contract & Multi-Turn Eval Report** | [`docs/prompt-benchmarks.md`](docs/prompt-benchmarks.md) | [`docs/prompt-benchmarks.zh.md`](docs/prompt-benchmarks.zh.md) |
| **`dsh-swarm` Architecture Spec (Phase E Microkernel + Phase 3 baseline)** | [`docs/dsh-swarm-architecture.md`](docs/dsh-swarm-architecture.md) | [`docs/dsh-swarm-architecture.zh.md`](docs/dsh-swarm-architecture.zh.md) |
| **Antigravity Swarm Analysis** | [`docs/antigravity-swarm-analysis.md`](docs/antigravity-swarm-analysis.md) | [`docs/antigravity-swarm-analysis.zh.md`](docs/antigravity-swarm-analysis.zh.md) |
| **`@deepseek-ai/dsh` Internals & Zero-Leak Isolation** | [`docs/dsh-internals-and-isolation.md`](docs/dsh-internals-and-isolation.md) | [`docs/dsh-internals-and-isolation.zh.md`](docs/dsh-internals-and-isolation.zh.md) |
| **`@deepseek-ai/dsh` Plugin SDK Guide** | [`docs/dsh-plugin-sdk-guide.md`](docs/dsh-plugin-sdk-guide.md) | [`docs/dsh-plugin-sdk-guide.zh.md`](docs/dsh-plugin-sdk-guide.zh.md) |
| **Phase 1 Environment Verification Report** | [`docs/env-verification-report.md`](docs/env-verification-report.md) | [`docs/env-verification-report.zh.md`](docs/env-verification-report.zh.md) |
| **WSL Clean Runtime Guide** | [`env/wsl/README.md`](env/wsl/README.md) | [`env/wsl/README.zh.md`](env/wsl/README.zh.md) |
| **Minimal Smoke Plugin Example** | [`examples/smoke-plugin/README.md`](examples/smoke-plugin/README.md) | [`examples/smoke-plugin/README.zh.md`](examples/smoke-plugin/README.zh.md) |
