# Lingshu-swarm

> **Swarm in shape, Handoff at its core.** A zero-core-fork, 4-pillar autonomous multi-agent collaboration kernel (`packages/dsh-swarm`) for [`@deepseek-ai/dsh`](https://www.npmjs.com/package/@deepseek-ai/dsh) (verified baseline `0.3.0-rc.4`).

[简体中文说明](README.zh.md) · [Plugin Manual (EN)](packages/dsh-swarm/README.md) · [插件完整手册（中文）](packages/dsh-swarm/README.zh.md)

Invoke **`/handoff <objective>`** (or its full-parity alias **`/swarm <objective>`**) once to delegate end-to-end engineering work to a durable multi-agent kernel uniting four complementary modes:

- **`swarm`** — Parallel peer sessions (`origin: 'side'`), dual-plane kernel (compact ledger + zero-JSONL SSE live telemetry), targeted `@mention` wakeup, and kernel-clamped zero-token `swarm_wait`
- **`boost`** — True 3-tier model routing (`workerModel` / default / `boostModel` + `SwarmRouter` 3-state circuit breaker, 4 presets, `modelAllowlist`, sticky failover & opt-in read-only CC Switch SQLite import) with diff-only adversarial critique loops
- **`teamwork`** — Structured incremental task lists (`plan` / `ownedPaths` / `blockedBy` / `acceptance`), heterogeneous runners (`agent`: `dsh`, `claude`, `codex`, `wsl:*`), automatic DAG advancement, and Verified Shadow Integration Queue before touching `rootCwd`
- **`grill-me` (lightweight gate)** — On ambiguous interactive goals, checks project memory and codebase first and asks at most 3 crisp multiple-choice questions via native `ask_user_question` (auto-skipped on `--fast` or headless)
- **`auto-dispatch` (zero-token pre-turn triage, `suggest` default)** — Local `< 5ms` scorer (`0.03–0.06ms`, `0` LLM tokens) pops a non-blocking 1-click Choice Card in ordinary non-swarm chats (`一键启动 Swarm` / `继续单代理` / `本次会话不再提示`), downgrades small tasks in `auto` mode (`/swarm auto <task>`), supports `/handoff --force`, and triggers dynamic solo-session escalation (`>= 60k` ctx or `>= 2` repeated test failures)

---

## Install with an AI Agent

If you use **Claude Code, Cursor, Codex, Antigravity, or DSH**, paste this one-line prompt directly into your AI assistant:

> **Copy-paste prompt for users:**
> "Read `https://github.com/TanPowasd/Lingshu-swarm` (its `README.md` 'Install with an AI Agent' section), check my OS / Node / `dsh` version first, ask me whether to install into my existing `~/.dsh` or an isolated sandbox, then install `dsh-swarm`, run the post-install verification checklist, and confirm zero lingering processes."

### For AI Agents — Deterministic Installation SOP

#### Step 1: Environment Preflight (Read-Only)

Run read-only checks first (`packages/dsh-swarm/package.json` requires `engines.node`: `^24.22.3 || >=26.13.1`, `engines.dsh`: `>=0.3.0-rc.0 <0.4.0`):

```powershell
# Windows (PowerShell 5.1+ safe — use `;`, not `&&`)
node -v; git --version; Get-Command dsh -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source; if (Get-Command dsh -ErrorAction SilentlyContinue) { dsh --version }; Test-Path "$env:USERPROFILE\.dsh"
```

```bash
# WSL2 / Linux / macOS
node -v; git --version; command -v dsh && dsh --version || echo "dsh: not found"; test -d "$HOME/.dsh" && echo "~/.dsh: exists" || echo "~/.dsh: absent"
```

#### Step 2: Ask the User Before Modifying `~/.dsh` (Mandatory Gate)

Stop and ask the user to choose one option before writing to any profile:
- **Path A (Existing Host `dsh`):** Modify the user's real `~/.dsh/profiles/<profile>` (`web` / `headless` / `desktop` — if `desktop`, ask the user to quit DeepSeek Harness Desktop first).
- **Path B (Zero-Pollution Isolated Sandbox — Safest Default):** Keep everything inside `env/win/` (Windows + portable PowerShell `7.4.22`) or `~/.lingshu-swarm-clean/` (WSL2 native ext4). Real `~/.dsh` and `~/.agents` are never read or modified.

#### Step 3: Execute the Chosen Path (Exact Verified Flags)

##### Path A1 — Install from GitHub Release `.tgz` (No Clone Needed)

Download `dsh-swarm-0.1.0.tgz` from [GitHub Releases (`latest`)](https://github.com/TanPowasd/Lingshu-swarm/releases/latest) and **always verify the official release digest online** (do not hardcode a tarball checksum inside the tarball itself):

```bash
# WSL2 / Linux (with gh CLI logged in or unauthenticated public repo access)
TAG="$(gh release view --repo TanPowasd/Lingshu-swarm --json tagName -q .tagName)"
ASSET="$(gh release view "$TAG" --repo TanPowasd/Lingshu-swarm --json assets -q '.assets[] | select(.name | endswith(".tgz")) | .name' | head -n1)"
EXPECTED_DIGEST="$(gh release view "$TAG" --repo TanPowasd/Lingshu-swarm --json assets -q ".assets[] | select(.name==\"$ASSET\") | .digest")"
gh release download "$TAG" --repo TanPowasd/Lingshu-swarm --pattern "$ASSET" --dir /tmp/dsh-swarm-dl
ACTUAL_SHA256="$(sha256sum "/tmp/dsh-swarm-dl/$ASSET" | awk '{print $1}')"
echo "Expected: $EXPECTED_DIGEST | Actual: sha256:$ACTUAL_SHA256"
# Proceed ONLY when sha256:<ACTUAL_SHA256> matches EXPECTED_DIGEST exactly:
dsh plugin --profile web add "/tmp/dsh-swarm-dl/$ASSET"
rm -rf /tmp/dsh-swarm-dl
```

```powershell
# Windows PowerShell 5.1+ (uses ConvertFrom-Json to avoid PS 5.1 quote-stripping)
$dl = Join-Path $env:TEMP 'dsh-swarm-dl'; New-Item -ItemType Directory -Force $dl | Out-Null
$rel = gh release view --repo TanPowasd/Lingshu-swarm --json tagName,assets | ConvertFrom-Json
$asset = $rel.assets | Where-Object { $_.name.EndsWith('.tgz') } | Select-Object -First 1
gh release download $rel.tagName --repo TanPowasd/Lingshu-swarm --pattern $asset.name --dir $dl
$actual = (Get-FileHash -Algorithm SHA256 (Join-Path $dl $asset.name)).Hash.ToLowerInvariant()
Write-Host "Expected: $($asset.digest) | Actual: sha256:$actual"
# Proceed ONLY when "sha256:$actual" -eq $asset.digest:
dsh plugin --profile web add (Join-Path $dl $asset.name)
Remove-Item -Recurse -Force $dl
```

##### Path A2 — Clone Repo & Install into Existing Host `dsh` (Prebuilt `lib/` Ready)

The repository ships prebuilt `packages/dsh-swarm/lib/{index,protocol,client}.js`, so `-SkipBuild` / `--skip-build` installs in seconds without running `npm install`:

```powershell
# Windows (global opt-in; omit -Yes for interactive 'yes' prompt, pass -Yes ONLY after user confirms)
git clone https://github.com/TanPowasd/Lingshu-swarm.git
Set-Location Lingshu-swarm
.\scripts\install-dsh-swarm-win.ps1 -Target global -Profile web -SkipBuild -DryRun
.\scripts\install-dsh-swarm-win.ps1 -Target global -Profile web -SkipBuild
# Alternative direct CLI (links packages/dsh-swarm and auto-mounts cordis.patch.yml):
# dsh plugin --profile web add .\packages\dsh-swarm
```

```bash
# WSL2 / Linux (clone onto native ext4 such as ~/Lingshu-swarm, NEVER /mnt/c or /mnt/f!)
git clone https://github.com/TanPowasd/Lingshu-swarm.git ~/Lingshu-swarm
cd ~/Lingshu-swarm
bash scripts/install-dsh-swarm-wsl.sh --target global --profile web --skip-build --dry-run
bash scripts/install-dsh-swarm-wsl.sh --target global --profile web --skip-build
# Non-interactive shell ONLY after user explicitly approves: add --yes
# Alternative direct CLI (links packages/dsh-swarm and auto-mounts cordis.patch.yml):
# dsh plugin --profile web add ./packages/dsh-swarm
```

> `packages/dsh-swarm/cordis.patch.yml` (`- insert: [{ id: dsh-swarm, name: dsh-swarm, config: {} }]`) is mounted automatically by `dsh plugin add` via `dsh.bundle.patch`. Override config in `$DSH_HOME/profiles/<profile>/cordis.patch.yml` (full object replacement per `id`).

##### Path B — Zero-Pollution Isolated Sandbox (Windows `pwsh 7` or WSL2 Native ext4)

```powershell
# Windows sandbox (note: env\win\node\ and env\win\node_modules\ are gitignored on fresh clones;
# ensure Node v24.24.0 at env\win\node\node.exe + `npm ci` inside env\win\ first if absent)
.\scripts\setup-pwsh7-win.ps1 -SkipIfPresent
.\scripts\install-dsh-swarm-win.ps1 -Target sandbox -Profile web -SkipBuild -RequirePwsh7
.\scripts\dev-web-win.ps1 -SkipBuild -RequirePwsh7 -NoOpen
```

```bash
# WSL2 native ext4 sandbox (setup-wsl.sh auto-installs SHA-256-verified Node v24.24.0 + pnpm + dsh 0.3.0-rc.4)
# From Windows PowerShell: .\scripts\dsh-wsl.ps1 -CheckOnly ; .\scripts\dsh-wsl.ps1 -Setup
git clone https://github.com/TanPowasd/Lingshu-swarm.git ~/Lingshu-swarm
cd ~/Lingshu-swarm
bash env/wsl/setup-wsl.sh
bash scripts/install-dsh-swarm-wsl.sh --target sandbox --profile web --skip-build
bash scripts/dev-web-wsl.sh --skip-build --no-open
```

#### Step 4: Mandatory Post-Install Self-Check

1. Confirm composed config mounts `id: dsh-swarm` (and `pwsh-sandbox` pointing to `env\win\pwsh\pwsh.exe` when running Windows sandbox with `-RequirePwsh7`):
   - Host `dsh`: `dsh web --dump-config` (check for `id: dsh-swarm`)
   - Windows sandbox: `$env:LINGSHU_REQUIRE_PWSH7='1'; .\scripts\dsh-win.ps1 --profile web --dump-config`
   - WSL2 sandbox: `bash scripts/dsh-wsl.sh web --dump-config`
2. If installed from a cloned repo, verify prebuilt bundles exist: `packages/dsh-swarm/lib/{index.js,protocol.js,client.js}`.
3. *(Optional, only after `npm install --legacy-peer-deps` in `packages/dsh-swarm` on native OS filesystem)* Run `npx vitest run test/unit.test.ts` (expect `52/52` passed, including the 4 Phase E microkernel gates, v5 WSL2/batch-land tests, and `auto-dispatch` tests).
4. Confirm zero lingering background `dsh`/`node`/`pwsh` server processes remain from verification (use `--no-open` and stop any smoke server cleanly after probing).

#### Step 5: Hard Pitfalls for AI Agents

- **Never modify `~/.dsh` or `~/.agents` without explicit user consent.** Default to `--dry-run` / `-DryRun` and Path B sandbox first.
- **Windows PowerShell 5.1 traps:** Never use `&&` or `||` (use `;` and check `$LASTEXITCODE`). Prefer `pwsh 7` (`env\win\pwsh\pwsh.exe`) or our `.ps1` wrappers, which handle UTF-8 no-BOM and PS 5.1 quote-stripping.
- **WSL2 `/mnt/<drive>` trap:** NEVER run `npm install` for Linux `node_modules` or run Git worktrees inside `/mnt/c` or `/mnt/f` — always clone onto WSL native ext4 (e.g., `~/Lingshu-swarm`).
- **Never mix Windows & Linux `node_modules`:** `@esbuild/win32-x64` cannot run under Linux (and vice versa). Reuse prebuilt `lib/` with `--skip-build` / `-SkipBuild`, or install `node_modules` separately inside each OS's native filesystem.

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

The isolated WSL2 runtime (`Linux 6.6.87.2-microsoft-standard-WSL2 x86_64`) is **verified live** with Node.js `v24.24.0`, `pnpm@12.30.1`, and `@deepseek-ai/dsh@0.3.0-rc.4` (dual-platform `9/9` Vitest suites, **`148/148` tests PASS** — WSL2 ext4 `29.58s`, Windows `147.39s`; `defaultAgentEnv: 'auto'` routes built-in `dsh` workers to `wsl:dsh` over the zero-secret stdio-tunneled `wsl-llm-bridge`, with atomic `swarm({ action: 'land', name: 'all' })` batch shadow verification & pluggable `auto-dispatch` Choice Card; see [`env/wsl/README.md`](env/wsl/README.md), [`docs/env-verification-report.md`](docs/env-verification-report.md) §6.5–§6.6, and [`docs/dsh-swarm-architecture.md`](docs/dsh-swarm-architecture.md) §0):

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

## Live A/B Benchmark (`muyusvip / deepseek-v4.1-flash`, v5)

Honest head-to-head results on hidden-test blind grading (`defaultAgentEnv: 'auto'`, `externalAgentsEnabled: false`, `540s` cap; `DeepSeek V4 Flash` valley/peak tariffs per 1M: `$0.15/$0.003/$0.60`–`$0.30/$0.006/$1.20` = `¥1/¥0.02/¥4`–`¥2/¥0.04/¥8`; full ledger & 6 fixed `v1–v5` bugs in [`docs/env-verification-report.md`](docs/env-verification-report.md) §6.5):

| Run | Arm / Env | Hidden Grade | Wall | Total Tokens (KV Hit) | Peak Ctx | Valley / Peak USD |
|---|---|---:|---:|---:|---:|---:|
| `bench1-a` | Single `dsh` (`host`) | `32/32` (100%) | `70.81s` | `104,335` (`88.89%`) | `22,855` | `$0.00976` / `$0.01951` |
| `bench1-b-v5` | Swarm (`4/4 wsl:dsh` + `land all`) | `32/32` (100%) | `540.03s` | `1,367,455` (`86.81%`) | `46,322` | `$0.06808` / `$0.13616` |
| `bench2-a` | Single `dsh` (`host`) | `23/24` (95.8%) | `156.19s` | `385,689` (`96.12%`) | `34,830` | `$0.01645` / `$0.03290` |
| `bench2-b-v5` | Swarm (`3/3 wsl:dsh`, `540s` cap) | `10/24` (2/4 done) | `540.15s` | `1,009,212` (`90.19%`) | `49,147` | `$0.05025` / `$0.10049` |

> **When to use Swarm vs. Single Agent:** For small tasks a single fast model finishes in 1–3 minutes (`104–386k tok`), Single Agent is faster and ~6–13× cheaper. Use **`/handoff` Swarm** when you need multi-module worktree isolation, atomic cross-module shadow verification + rollback (`swarm({ action: 'land', name: 'all' })`), long-context anti-pollution, crash recovery, or heterogeneous external CLI agents (`claude`, `codex`, `wsl:*`). In `bench1-b-v5`, `4/4` workers auto-routed via zero-secret `wsl-llm-bridge` and landed `+746 -16` in one `2s` `wsl-bash` batch shadow verify (**-43.6% tokens** vs v1); `bench2-b-v5` was cut off by slow `71 tok/s` provider throughput on `path-pager`.

---

## Repository Layout

| Path | Purpose |
|---|---|
| [`packages/dsh-swarm/`](packages/dsh-swarm/README.md) | `dsh-swarm` modular microkernel plugin (`SwarmKernel`, `DshHookGateway`, `ActionRegistry`, `12`-module DAG incl. `auto-dispatch`, `14` thin facades, Host ESM + Browser `client.js` + `148` tests) |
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
