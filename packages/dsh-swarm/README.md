# `dsh-swarm` User Manual (English)

> Ultra-lean 4-pillar autonomous multi-agent collaboration plugin for `@deepseek-ai/dsh` (`>=0.3.0-rc.0 <0.4.0`, Node `^24.22.3 || >=26.13.1`):
> **`Git Tree` + `Wakeup` + `Public Board` + root-only `LLMnotBook` compatibility**.

[简体中文手册](README.zh.md) · [Back to Repository Home](../../README.md)

---

## Install with an AI Agent

If you use **Claude Code, Cursor, Codex, Antigravity, or DSH**, paste this one-line prompt directly into your AI assistant:

> **Copy-paste prompt for users:**
> "Read `https://github.com/TanPowasd/Lingshu-swarm` (`packages/dsh-swarm/README.md` 'Install with an AI Agent'), check my OS / Node / `dsh` version first, ask whether to install into my existing `~/.dsh` or an isolated sandbox, then install `dsh-swarm`, run the self-check checklist, and confirm zero lingering processes."

### Deterministic SOP for AI Agents

1. **Preflight (read-only):** Verify `engines.node` (`^24.22.3 || >=26.13.1`), `engines.dsh` (`>=0.3.0-rc.0 <0.4.0`), `git`, and whether `~/.dsh` exists:
   - Windows (PowerShell 5.1+ safe — `;`, no `&&`): `node -v; git --version; Get-Command dsh -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source; if (Get-Command dsh -ErrorAction SilentlyContinue) { dsh --version }; Test-Path "$env:USERPROFILE\.dsh"`
   - WSL2 / Linux: `node -v; git --version; command -v dsh && dsh --version || echo "dsh: not found"; test -d "$HOME/.dsh" && echo "~/.dsh: exists" || echo "~/.dsh: absent"`
2. **Ask before mutating `~/.dsh`:** Offer **Path A** (existing host `~/.dsh/profiles/<profile>`; quit Desktop first if `desktop`) vs. **Path B** (zero-pollution isolated sandbox under `env/win/` or `~/.lingshu-swarm-clean/`).
3. **Run the chosen path (verified flags only):**
   - **Path A1 — GitHub Release `.tgz` (no clone):** Fetch the latest `.tgz` from [GitHub Releases (`latest`)](https://github.com/TanPowasd/Lingshu-swarm/releases/latest), compare `sha256sum` / `Get-FileHash` against `gh release view "$TAG" --repo TanPowasd/Lingshu-swarm --json assets` `.digest` (do not hardcode the tarball hash inside the package), then run `dsh plugin --profile web add <path-to-tgz>`.
   - **Path A2 — Cloned repo (`lib/` is prebuilt):** Run from repo root using `-SkipBuild` / `--skip-build` (and `-DryRun` / `--dry-run` first). Windows: `.\scripts\install-dsh-swarm-win.ps1 -Target global -Profile web -SkipBuild` (pass `-Yes` only after explicit user approval). WSL2/Linux on native ext4 (never `/mnt/c` or `/mnt/f`): `bash scripts/install-dsh-swarm-wsl.sh --target global --profile web --skip-build` (pass `--yes` only after explicit approval in non-interactive shells). Direct CLI `dsh plugin --profile web add ./packages/dsh-swarm` also auto-mounts `cordis.patch.yml` (`id: dsh-swarm`).
   - **Path B — Isolated sandbox:** Windows (`env\win\node\node.exe` + `npm ci` in `env\win\` required if absent on a fresh clone): `.\scripts\setup-pwsh7-win.ps1 -SkipIfPresent` -> `.\scripts\install-dsh-swarm-win.ps1 -Target sandbox -Profile web -SkipBuild -RequirePwsh7` -> `.\scripts\dev-web-win.ps1 -SkipBuild -RequirePwsh7 -NoOpen`. WSL2 ext4 (`~/Lingshu-swarm`): `bash env/wsl/setup-wsl.sh` (or `.\scripts\dsh-wsl.ps1 -Setup`) -> `bash scripts/install-dsh-swarm-wsl.sh --target sandbox --profile web --skip-build` -> `bash scripts/dev-web-wsl.sh --skip-build --no-open`.
4. **Mandatory post-install self-check:** Verify `--dump-config` contains `id: dsh-swarm` (and `pwsh-sandbox` when `-RequirePwsh7` is used), confirm `lib/{index.js,protocol.js,client.js}` exist when installed from source, optionally run `npx vitest run test/unit.test.ts` (`52/52` after native `npm install --legacy-peer-deps`), and confirm `0` lingering background `dsh`/`node`/`pwsh` processes.
5. **AI guardrails:** Never touch `~/.dsh` or `~/.agents` without consent; avoid `&&`/`||` and PS 5.1 quote/encoding bugs on Windows; never install Linux `node_modules` or run Git worktrees on WSL `/mnt/c` or `/mnt/f`; never mix Windows & Linux `node_modules`. See the full command snippets in [`README.md`](../../README.md).

---

## 1. Key Capabilities

- **Minimal 4-tool scoped surface:** `swarm`, `post_message`, `read_board`, and `swarm_wait` (all `host: 'independent'`), mounted **only** on active `/handoff` coordinator and worker scopes so ordinary `dsh` sessions incur zero prompt or schema overhead.
- **Dual-plane kernel & zero-polling live Web UI:** Durable compact ledger (`plugin:dsh-swarm/board`, `roster`, `delta`, all `ignorable: true`) paired with dual projections (`dshSwarmSummary` ~200B for Activity Island + `dshSwarm` for sidebar workbench) and an in-memory `LiveTelemetryHub` streamed over authenticated SSE (`GET /api/dsh-swarm/events`) with zero JSONL bloat.
- **Transactional Git Tree & Verified Shadow Integration Queue:** Snapshots dirty tracked edits via `git stash create`, enforces dual-root `SEC-4` confinement (native ext4 `nativeWtRoot` for WSL `/mnt/*` repos, reusable fixed slot pools on Windows), checks platform compatibility before linking subpackage `node_modules` (depth `<= 2`), executes read-only `previewLand` on a temp `GIT_INDEX_FILE`, runs `shadowIntegration` verification in `.dsh-swarm/integration` with scrubbed env before atomically landing into `rootCwd`, and supports single-land `rollbackLand` (`.dsh-swarm/rollbacks/<landId>/`).
- **OS-enforced read-only roles & 60s interactive approval:** `verifier`/`critic` enforce `sandbox/mode: 'read-only'`; Web workers bridge `approval/request` (`{ prepend: true }`) to a 60s countdown approval banner (auto-fail-closed to `'deny'` on timeout or headless).
- **Zero-token parking, kernel-clamped wakeup & 3-tier routing:** `swarm_wait` clamps `since` to the kernel-tracked delivered cursor (eliminating missed wakeups), removes dynamic `dsh-swarm:state` context from workers (0 `<system-reminder>` churn), trims `get_goal`/`workflow`/`team_task_*` schemas, routes `workerModel` / default / `boostModel` + `fallbackChain` (`{ prepend: true }` 429/5xx failover), and enforces soft step heartbeats (20), hard caps (25), oscillation checks (3), and token/USD budget circuit breakers.

### Modular Microkernel Architecture (Phase E)

`packages/dsh-swarm/src/` runs on a zero-circular-dependency microkernel (`src/index.ts` `129L`, `14` thin backward-compatible root facades `7L–16L`, `115` backend `.ts` files `<= 646L`, `11` UI files; full DAG in [`docs/dsh-swarm-architecture.md`](../../docs/dsh-swarm-architecture.md) §0):

- **`src/kernel/`:** `SwarmKernel` (topological boot, `ServiceToken<T>` DI, reverse `dispose()`), `DshHookGateway` (sole Cordis hook gateway for all `15` `DSH_MANAGED_EVENTS` with `guard -> policy -> bridge -> telemetry` order and `disposeScope()`), `ActionRegistry` (unified auth + Zod validation + `SwarmActionError` backing all **`29`** RPCs, tools & commands), and `SwarmEventBus` (`20` typed events + `4` waterfalls).
- **`src/protocol/*` & `src/modules/*` (`12` DAG modules across `L0`–`L4`):** `proc` (sole OS primitive exit: `pwsh 7`, `wsl.exe`, `taskkill`, env scrubbing), `prompt`, `store-board`, `router`, `workspace`, `runners` (incl. zero-secret stdio-tunneled `wsl-llm-bridge.ts`), `telemetry-sse`, `shadow-verify` (incl. atomic multi-tree `verifyAndLandBatch` in `batch.ts`), `human-loop`, **`auto-dispatch`** (`scorer.ts`, `escalation.ts`, `index.ts` — `< 5ms` zero-token scoring, default `suggest` Choice Card, `auto` small-task downgrade, solo-session escalation), `orchestrator`, and `src/adapter/` (`api-adapters`, incl. decoupled `waitForInitialWslProbe`).
- **Extending `dsh-swarm`:** Register a new `SwarmModule` (`id`, `dependsOn`, `setup(kctx)`) on `SwarmKernel`, expose services via `createServiceToken<T>(...)`, attach lifecycle listeners via `kctx.hooks.on(..., { phase, scope })`, and expose APIs via `kctx.actions.define(...)`. All `4` architectural red lines are permanently enforced in `test/unit.test.ts` (**`9/9` suites, `148/148` tests** on both Windows `147.39s` and WSL2 ext4 `29.58s`). Live `muyusvip / deepseek-v4.1-flash` A/B & `auto-dispatch` results are documented in [`docs/env-verification-report.md`](../../docs/env-verification-report.md) §6.5–§6.6.

---

## 2. Build & Install

### Build, Typecheck & Test

```bash
cd packages/dsh-swarm
npm run build   # esbuild outputs lib/protocol.js, lib/index.js, lib/client.js
npm run check   # TypeScript typecheck (tsc --noEmit)
npm test        # Vitest unit test suite
```

### Install into Isolated Sandbox (Safe Default)

```powershell
# Windows (writes to env\win\sandbox-home\.dsh\profiles\web; never touches real ~/.dsh)
.\scripts\install-dsh-swarm-win.ps1

# Or build + install + launch the isolated Web UI in one command
.\scripts\dev-web-win.ps1
```

```bash
# WSL / Linux (writes to ~/.lingshu-swarm-clean/sandbox-home/.dsh/profiles/web)
bash scripts/install-dsh-swarm-wsl.sh --skip-build   # On /mnt/<drive> with prebuilt lib/

# Or build + install + launch the isolated WSL2 Web UI in one command
bash scripts/dev-web-wsl.sh --skip-build
```

### Install into Real Global Profile (Explicit Opt-In)

```powershell
# Windows
.\scripts\install-dsh-swarm-win.ps1 -Target global -Profile web
# Uninstall: dsh plugin --profile web remove dsh-swarm
```

```bash
# WSL / Linux
bash scripts/install-dsh-swarm-wsl.sh --target global --profile web
# Uninstall: dsh plugin --profile web remove dsh-swarm
```

---

## 3. `/handoff` & `/swarm` Command Reference

`/swarm` is a full-parity alias of `/handoff` sharing the exact same handler (including Chinese subcommand aliases):

| Command | Behavior |
|---|---|
| `/handoff <objective>` | Starts default `swarm` mode using the `1 / 2 / 3+` adaptive sizing law |
| `/handoff --fast <objective>` | **Fast mode (`fast`)**: alias `--mode=fast`; skips `grill-me` clarification and executes directly |
| `/handoff --boost <objective>` | **Boost mode (`boost`)**: alias `--mode=boost`; enables `tier: "boost"` experts (`critic` / `verifier` / escalated retries) and strict adversarial critique loops |
| `/handoff --team <objective>` | **Teamwork mode (`teamwork`)**: aliases `--teamwork` / `--mode=team` / `--mode=teamwork`; creates a structured milestone plan via `swarm{action:"plan"}` before dispatching parallel workers |
| `/handoff --force <objective>` | Forces Swarm execution even if `autoDispatchMode: 'auto'` would downgrade a small task to single-agent |
| `/swarm auto <objective>` | Explicitly evaluates the objective via the `< 5ms` zero-token `auto-dispatch` scorer (in `'auto'` mode, small tasks run cleanly as single-agent) |
| `/handoff status` (or `状态` / empty) | Prints a live status summary (mode, progress, member counts, last 5 board posts) |
| `/handoff pause` (or `暂停`) | Pauses active tasks and workers |
| `/handoff resume [note]` (or `继续 [note]`) | Resumes a paused run and optionally wakes the coordinator with an extra instruction |
| `/handoff cancel` (or `终止` / `取消`) | Cancels the run, disposes worker sessions, and removes temporary Git worktrees & shadow tree |
| `/handoff land <member>` (or `合入 <成员>`) | Runs shadow verification (when enabled) and transactionally lands a member's Git worktree changes onto the main worktree |
| `/handoff unland <landId>` (or `rollback` / `撤销合入` / `回滚合入`) | Reverses a single recorded transactional land cleanly without clobbering unrelated landed files |
| `/handoff export` (or `导出`) | Exports a Simplified Chinese Markdown handover report covering the plan, token/KV cache stats, landed files, and key board milestones |

> **Note:** All subcommands and hints are shared identically between `/handoff` and `/swarm` via the same `commandHandler`.

---

## 4. `cordis.patch.yml` Configuration Reference

The bundled [`cordis.patch.yml`](cordis.patch.yml) ships with `config: {}`. Override settings in `$DSH_HOME/profiles/<profile>/cordis.patch.yml` (or global `$DSH_HOME/cordis.patch.yml`) under `id: dsh-swarm`.

> **Important:** Cordis patches **replace** the entire `config` object for matching `id` rows rather than deep-merging. Include every field you want to override in one `config` block.

All fields use Schemastery `.volatile()` on the host runtime so configuration updates hot-reload cleanly:

```yaml
- id: dsh-swarm
  name: dsh-swarm
  config:
    workerModel: deepseek-chat        # Optional cost-efficient model for routine worker slices (3-tier routing)
    workerProvider: deepseek          # Optional provider override for worker tier
    workerReasoningEffort: low        # Optional reasoning effort for worker tier
    boostProvider: deepseek           # Optional provider override for boost tier (defaults to root provider)
    boostModel: deepseek-reasoner     # Optional model id or "<provider>/<model>" for boost tier
    boostReasoningEffort: high        # Optional reasoning effort for boost tier (e.g. "high")
    fallbackChain:                    # Optional ordered 429/5xx failover model specs
      - deepseek/deepseek-chat
    maxActiveWorkers: 4               # Max concurrently running worker turns (1-16, default 4)
    defaultWorkspace: tree            # Default workspace mode: tree (Git worktree) | inherit (shared + ownedPaths guard)
    watchdogIntervalMs: 30000         # Zero-token host watchdog interval in ms (>=2000, default 30000)
    idleEvictMs: 300000               # Quiet-waiting worker idle eviction timeout in ms (>=10000, default 300000)
    stallTimeoutMs: 120000            # Stall threshold in ms before nudging coordinator (>=5000, default 120000)
    workerSilenceTimeoutMs: 180000    # Silent working worker liveness timeout in ms (>=5000, default 180000)
    workerSoftHeartbeatSteps: 20      # Soft step heartbeat within a single wake window (>=1, default 20)
    maxWorkerSteps: 25                # Hard step ceiling within a single wake window (>=1, default 25)
    maxSwarmTokens: 0                 # Optional total billed token cap (0 = unlimited)
    maxEstimatedCostUsd: 0            # Optional estimated USD budget cap (0 = unlimited)
    verifyCommand: auto               # Optional shadow verification command ('auto' or explicit shell command)
    shadowIntegration: true           # Verify candidate diff in shadow tree before landing into rootCwd
    autoAdvanceDag: true              # Auto-advance Teamwork plan DAG states and wake ready downstream tasks
    approvalTimeoutMs: 60000          # Web 60s approval countdown before fail-closed 'deny' (>=1000, default 60000)
    costPerMillionInputUsd: 0.28      # Illustrative uncached input price per 1M tokens (USD)
    costPerMillionCachedInputUsd: 0.028 # Illustrative cached input price per 1M tokens (USD)
    costPerMillionOutputUsd: 0.42     # Illustrative output price per 1M tokens (USD)
    boostCostMultiplier: 3.0          # Cost multiplier applied to boost tier usage
```

### Configuration Keys

| Key | Type / Constraint | Default | Description |
|---|---|---|---|
| `workerModel` | `string` (optional) | *unset* | Cost-efficient model spec for routine `worker` slices (3-tier routing) |
| `workerProvider` | `string` (optional) | *root provider* | Fallback provider id when `workerModel` omits `<provider>/` |
| `workerReasoningEffort` | `string` (optional) | *unset* | Reasoning effort for routine `worker` tier |
| `boostModel` | `string` (optional) | *unset* | Model spec (`"<provider>/<model>"` or bare model id) for `tier: 'boost'` (`verifier`, `critic`, escalated workers) |
| `boostProvider` | `string` (optional) | *root provider* | Fallback provider id when `boostModel` omits a `<provider>/` prefix |
| `boostReasoningEffort` | `string` (optional) | *unset* | Reasoning effort passed to the model router for `boost` tier (e.g. `"high"`) |
| `fallbackChain` | `string[]` (optional) | *unset* | Ordered fallback model specs (`<provider>/<model>` or `<model>`) for `{ prepend: true }` 429/5xx failover |
| `maxActiveWorkers` | `integer` (`1..16`) | `4` | Maximum concurrent running worker turns; overflow queues FIFO |
| `defaultWorkspace` | `'tree' \| 'inherit'` | `'tree'` | Default worker isolation mode; auto-falls back to `'inherit'` outside ready Git repos |
| `watchdogIntervalMs` | `integer` (`>= 2000`) | `30000` | Zero-token host stall watchdog polling interval (ms) |
| `idleEvictMs` | `integer` (`>= 10000`) | `300000` | Timeout before quietly waiting idle workers are evicted (ms) |
| `stallTimeoutMs` | `integer` (`>= 5000`) | `120000` | Inactivity threshold before the watchdog nudges the coordinator (ms) |
| `workerSilenceTimeoutMs` | `integer` (`>= 5000`) | `180000` | Silent `working` worker liveness threshold (ms) |
| `workerSoftHeartbeatSteps` | `integer` (`>= 1`) | `20` | Soft heartbeat step prompt inside a single worker wake window |
| `maxWorkerSteps` | `integer` (`>= 1`) | `25` | Hard step ceiling inside a single worker wake window |
| `maxSwarmTokens` | `integer` (`>= 0`) | `0` | Optional total billed token cap (`0` = unlimited; warns at 80%, pauses at 100%) |
| `maxEstimatedCostUsd` | `number` (`>= 0`) | `0` | Optional total estimated USD budget cap (`0` = unlimited) |
| `verifyCommand` | `string` (optional) | *unset* | Shadow-integration verify command (`'auto'` or explicit command) |
| `shadowIntegration` | `boolean` | `true` | Enable Verified Shadow Integration Queue before landing into `rootCwd` |
| `autoAdvanceDag` | `boolean` | `true` | Automatically advance Teamwork plan DAG states and wake newly ready downstream tasks |
| `approvalTimeoutMs` | `integer` (`>= 1000`) | `60000` | Web interactive approval timeout before failing closed to `'deny'` (ms) |
| `costPerMillionInputUsd` | `number` (`>= 0`) | `0.28` | Uncached input tariff per 1M tokens (USD) |
| `costPerMillionCachedInputUsd` | `number` (`>= 0`) | `0.028` | Cached input tariff per 1M tokens (USD) |
| `costPerMillionOutputUsd` | `number` (`>= 0`) | `0.42` | Output tariff per 1M tokens (USD) |
| `boostCostMultiplier` | `number` (`>= 0`) | `3.0` | Cost multiplier for `boost` tier usage |
| `activePreset` | `string` (optional) | *unset* | Active routing preset id (`balanced`, `heterogeneous`, `failover`, `economy`, or custom) |
| `routingPresets` | `RoutingPreset[]` (optional) | *unset* | Custom routing presets merged alongside `BUILTIN_ROUTING_PRESETS` (supports `roleAgents`) |
| `modelAllowlist` | `string[]` (optional) | *unset* | Allowlist restricting automated routing & failover target models |
| `circuitBreakerThreshold` | `integer` (`>= 1`) | `2` | Consecutive failures before tripping a route's circuit breaker open |
| `circuitBreakerCooldownMs` | `integer` (`>= 5000`) | `60000` | Cooldown before entering `half_open` single-probe recovery (ms) |
| `providerPricing` | `Record<string, ProviderTariff>` (optional) | *unset* | Per-provider/model tariff overrides used in live token & ledger accounting |
| `externalAgentsEnabled` | `boolean` | `true` | Enable external CLI/ACP runner dispatch (`claude`, `codex`, `wsl:claude`, `wsl:codex`; built-in `wsl:dsh` stays allowed) |
| `wslEnabled` | `boolean` | `true` | Enable WSL2 bridge execution for `wsl:*` agents & `/mnt/<drive>` worktrees |
| `defaultAgentEnv` | `'auto' \| 'wsl' \| 'host'` | `'auto'` | Default environment for built-in `dsh` workers (`'auto'` prefers WSL2 ext4 via zero-secret `wsl-llm-bridge`, falling back to host; `'host'` / explicit `host:dsh` forces Windows host) |
| `wslDistro` | `string` | `'Ubuntu-24.04'` | Default WSL2 distro name (strictly validated by `SAFE_WSL_DISTRO_RE`) |
| `pwsh7Path` | `string` (optional) | *unset* | Explicit portable `pwsh.exe` path override (e.g. `env/win/pwsh/pwsh.exe`) |
| `requirePwsh7` | `boolean` | `false` | Fail fast if PowerShell 7.4+ is unavailable when running sandboxed Windows commands |
| `minFreeMemMb` | `integer` (`>= 128`) | `512` | Minimum free system memory threshold enforced by `SystemLoadMonitor` (MB) |
| `autoDispatchMode` | `'off' \| 'suggest' \| 'auto'` | `'suggest'` | Zero-token pre-turn triage mode (`'suggest'` shows 1-click Choice Card; `'auto'` starts Swarm / downgrades small tasks) |
| `autoDispatchThreshold` | `integer` (`0..100`) | `60` | Minimum deterministic score required to suggest or auto-start Swarm |
| `autoEscalationEnabled` | `boolean` | `true` | Emit deduplicated dynamic escalation Choice Cards (`autoesc-*`, 15 min cooldown) on solo root sessions |
| `autoEscalationContextTokens` | `integer` (`>= 0`) | `60000` | Solo context token threshold that triggers escalation suggestion |
| `autoEscalationTestFailures` | `integer` (`>= 1`) | `2` | Consecutive failures of the same test/build command triggering escalation suggestion |

---

## 5. Co-Installing with `LLMnotBook` (Best Practices)

`dsh-swarm` pairs cleanly with [`TanPowasd/LLMnotBook@0.6.0`](https://github.com/TanPowasd/LLMnotBook) with zero forks and zero overlapping responsibilities:

- **Public Board** = hot, intra-run coordination (ownership, `@verifier` wakeups, `#14 [done]`).
- **`LLMnotBook`** = cold, cross-session verified project memory (decisions, `replaces`/`conflicts`, `@recent` progress, verbatim citations).

### Why the Root Coordinator Stays on the Default Model While Workers/Verifiers Get `boost`

`LLMnotBook@0.6.0` enforces three code-level invariants (see [`docs/four-pillar-advisory.md`](../../docs/four-pillar-advisory.md)):
1. **Project isolation by `cwd` SHA-256:** Workers in `.dsh-swarm/worktrees/<name>` hash to an unconfigured empty project — they never read stale state, pollute the main notebook, or contend on `writer.lock`.
2. **Root-only `notebook_recall`:** Any `origin: 'side'` or child session receives `unavailable` from `notebook_recall`.
3. **Model-route grant pinning:** Switching the root agent's model route (e.g. to `boost` or a failover model) immediately revokes `LLMnotBook` recall authorization until the user re-grants it in the sidebar.

Consequently, **`dsh-swarm` explicitly forbids `swarm{action:"model"}` on `coordinator`**. Follow this pattern:
1. Install both `dsh-swarm` and `LLMnotBook` into the same `dsh` profile (e.g. `web`).
2. Keep the **Root Coordinator** on the main repo `cwd` with your authorized default model. Before spawning workers, it calls `notebook_recall` and pastes verbatim citations into worker briefs on the Public Board.
3. Escalate **Workers / Verifiers / Critics** to `config.boostModel` (`tier: "boost"`) inside isolated worktrees.
4. After landing verified patches, write the final summary in the root session so `LLMnotBook` archives it cleanly under the main `cwd`.

> **Note:** In `dsh headless`, `LLMnotBook@0.6.0` stays dormant because it injects `connection`/`webServer` at top level; `dsh-swarm` detects whether `notebook_recall` is present and skips it cleanly.

---

## 6. Scoped 4-Tool Contract (LLM Slim Surface vs. Human Escape Hatches)

To minimize context overhead (`Compact-3k` peak tokens `-33.8%` vs. serial single agent; `Std-12k` `-60.4%`), the LLM-facing tool surface is deliberately trimmed while keeping **all 29 human Web UI RPCs and `/handoff` slash commands intact** (locked by a permanent schema-budget test in `test/unit.test.ts`):

- **Coordinator `swarm` (`<= 2,200 chars` JSON Schema):** 8 actions (`title | plan | add | land | model | kill | status | models`), 15 parameters (`force?: boolean` to override unlanded `kill` guard). Disarms `create_goal`/`update_goal`/`get_goal` while active; retains `ask_user_question` and root-only `notebook_recall`.
- **Worker / Verifier / Critic `swarm` (`<= 1,400 chars` JSON Schema):** 6 actions (also removes `title`/`plan`), 13 parameters (also omits `title`/`planItems`).
- **Moved off LLM tools onto human-only RPC / slash commands:** `unland` / `landId` (`/handoff 撤销合入 <landId>` + `rollbackLand` RPC), `includeFiles` / `skipVerify` (`LandDiffModal` + `landWorker` RPC), `replaceAll` (LLM `plan` always incremental upserts), `contextMode` (kernel auto-injects `'diff'` for cross-model `verifier`/`critic`), `discardUnlanded` (replaced by `force?: boolean`), and `post_message.channel` (LLM posts to `main`; RPC retains `channel`).

| Tool | Key LLM Parameters | Purpose |
|---|---|---|
| `swarm` | `action` (`8` coord / `6` worker), `name`, `role`, `brief`, `workspace`, `ownedPaths`, `fork`, `agent?`, `tier`, `model`, `n`, `tasks`, `reason`, `force?`, `title?` (coord), `planItems?` (coord) | Manage roster (incl. `dsh`/`host:dsh`/`wsl:dsh`/`claude`/`codex`/`wsl:*`), incremental `plan` upsert, atomic shadow-verified `land` (use `name: "all"` or `"w1,w2"` for multi-tree batch verify), hot-switch worker models, or guarded `kill` (`force: true` discards unlanded WIP) |
| `post_message` | `text`, `tag?`, `meta?` | Append a `#seq` post on `main`, auto-parse `@mentions`, leading tags, and `Screenshot:` paths, and wake matching peers (`isConcurrencySafe: false`) |
| `read_board` | `since?`, `limit?=20`, `seqs?`, `status?` | Incremental reads (`since`), targeted lookups (`seqs`), or roster/plan snapshot (`status: true`) (`isConcurrencySafe: true`) |
| `swarm_wait` | `since?`, `mentions_only?=true` | Atomically checks for posts with `seq > effectiveSince` (optional `since`, kernel-clamped to `<= deliveredCursor`); if none, parks at zero token cost |

---

## 7. Web UI Guide (1:1 Google Antigravity Style)

After installing into the `web` profile (e.g. via `.\scripts\dev-web-win.ps1` or `bash scripts/dev-web-wsl.sh`), `dsh-swarm` renders a Dark & Light Chinese-first UI modeled on **Google Antigravity's native `swarm_board`** with pure-SVG **`22×18` `PixelBee`** avatars (`sw-bee-svg`, deterministic per-member hues, crowned dark-hex `#1C1B22` queen tile, zero Canvas/external assets; design tokens in [`docs/ui-design-system.md`](../../docs/ui-design-system.md)):

1. **Entry & Native DSH Surfaces (Progressive Disclosure):**
   - Click the hexagonal **Swarm (蜂群协作)** button in the session header or run `/handoff <objective>` to open the low-chrome right-sidebar workbench (sticky title row with status dot, `1` primary CTA + `···` overflow menu, hairline progress line, and plain underline tabs);
   - **Single-Row `34px` Composer Dock** (`conversation.input.dock`, `order: 20`): adaptive `@container (max-width: 580px)` capsule with `PixelBee` badge shown above the chat input only when a handoff is active (`mode · status · cache % · progress · blockers` + `Interject / ▶ / Open Panel`); hidden on normal chats;
   - **Inline Command View Card** (`conversation.chat.commandview`, queen hex tile) and floating **Activity Island** (`ctx.sessionPanelActivities`, `order: 240`).
2. **4 Right-Sidebar Tabs:**
   - **Overview (`总览`):** Compact single-row **`TriageInbox`** (excludes `working` workers and regular DAG waits; shows `Codex · WSL` / `Claude` pending lands), story-first **Goal Hero** card with crowned queen hex tile, multi-segment SVG completion ring (`2 / 5`), embedded live `previewOnly` hexagonal hive (`查看完整蜂巢 →`), collapsed single-line **`Token · KV 缓存`** summary strip (auto-expands at budget `>= 80%`), Threads-style task list with `1x` pixel-bee owner chips, and **`ScreenshotReel`**;
   - **Board (`消息板`):** Progressive **`#channel` strip** (`全部频道 / #main / #ui`, hidden on `#main`-only runs), borderless flat hover message rows with `32×28` pixel-bee avatars, `author → @recipient`, search + collapsible filter pills, **Load Older** pagination, clickable `#seq` jumps, and sticky composer (`Ctrl+Enter` / `Cmd+Enter`);
   - **Members & Trees (`成员与工作树`):** Searchable roster with `50×44` `2x` pixel-bee tiles, runtime chips (`Claude` / `Codex · WSL`), collapsed `hidden` retired group, `<= 2` primary actions (**Preview & Land (`预览并合入`)** + **Live Activity (`实时动态`)**), and an 8-item WAI-ARIA keyboard/`Esc` **`···` overflow menu** (**Undo Land**, **Steer**, **Reject & Retry**, **Boost**, **Switch Model/Route**, **Relay to Agent**, **Open Session (read-only)**, **Kill**);
   - **DAG & Hive (`依赖图与蜂巢`):** Renders `HiveDagView` with warm flat-top hexes, golden queen center, green perimeter progress rings, interior bottom-edge runtime chips (`Claude` / `Codex·WSL`), message flight arcs, `⏮ / ◀ / ▶` + **`3px` hairline replay scrubber**, plus **SVG Task DAG** and **Split View** toggles.
   - **Compute & Environment Slide-Over Drawer (`● 算力与环境`):** `min(100%, 460px)` drawer with `3` tabs (**`模型路由`**, **`异构 Agent`**, **`执行底座`**), `4` routing preset cards, live probe, and opt-in read-only **CC Switch SQLite import**.
3. **Workspace-Jailed Artifact Route:** `GET /api/dsh-swarm/artifact?sessionId=<id>&path=<path>` enforces owner-only auth (`auth: 'required'`), dual-root (`resolvedRootCwd | nativeWtRoot`) lexical + `realpathSync.native` jail checks, `.png/.jpg/.jpeg/.webp/.svg` allowlist (`20 MiB` cap), `X-Content-Type-Options: nosniff`, and strict SVG `CSP` sandboxing.
4. **Live Telemetry SSE Route & 29 `/dsh-swarm` RPC Endpoints:**
   - **SSE Stream:** `GET /api/dsh-swarm/events?sessionId=<id>` (`auth: 'required'`, owner-only, `MAX_SSE_CONNECTIONS = 32`, `peer.signal` revocation, instant `"v":1` snapshot + 500ms coalesced frames, 0 JSONL writes; frontend opens `EventSource` only while `status` is `'active'` or `'paused'` — or for non-swarm `pendingQuestion` Choice Cards via the shared telemetry store).
   - **Direct RPCs (`POST /dsh-swarm/<method>`):** `getState`, `getTelemetry`, `pause`, `resume`, `cancel`, `postHumanMessage`, `landWorker`, `landMember`, `previewLand`, `getFileDiff`, `rollbackLand`, `boostWorker`, `killWorker`, `killMember`, `steerWorker`, `rejectAndRetryWorker`, `resolveApproval`, `getBoardPage`, `exportReport`, `getEnvironment`, `applyRoutingPreset`, `probeRoutes`, `switchMemberModel`, `importCcSwitch`, `relayToWorker`, `answerQuestion`, `probeAgents`, `evaluateAutoDispatch`, `setAutoDispatchMode`.

---

## 8. Headless CLI Guide

Because `/dsh-swarm` RPC is lazily bound inside `ctx.inject(['connection', 'webServer'], ...)`, `dsh-swarm` runs cleanly inside `dsh headless` with zero web server dependencies. Raw `/handoff ...` and `/swarm ...` user messages are intercepted via `agent/inbox/claimed` + `agent/pre-step`.

```powershell
# Windows isolated sandbox example
.\scripts\dsh-win.ps1 plugin --profile headless add .\packages\dsh-swarm

$env:LINGSHU_PASS_DEEPSEEK_ENV = '1'
.\scripts\dsh-win.ps1 headless "/handoff --fast Add edge-case tests for utils.ts and pass vitest"
```

```bash
# WSL isolated sandbox example
bash scripts/dsh-wsl.sh plugin --profile headless add ./packages/dsh-swarm
LINGSHU_PASS_DEEPSEEK_ENV=1 bash scripts/dsh-wsl.sh headless "/handoff --team Split frontend/backend contracts and verify"
```

Inspect the composed config tree offline (no API key required):

```powershell
.\scripts\dsh-win.ps1 web --dump-config
```

---

## 9. Troubleshooting

| Symptom | Cause & Fix |
|---|---|
| `dsh: skipping profile bundle "dsh-swarm"` or incompatibility error | Verify `dsh --version` satisfies `engines.dsh` (`>=0.3.0-rc.0 <0.4.0`) and that `npm run build` produced `lib/`. |
| Error: cannot switch root coordinator model | Intentional safeguard protecting `LLMnotBook` authorization. Switch a worker/verifier/critic instead via `swarm{action:"model", name:"<worker>", tier:"boost"}`. |
| Worker fell back to `inherit` instead of `tree` | The workspace is not a Git repo, has no commits (`HEAD`), or `git worktree add` failed. Create an initial commit to enable isolated `tree` worktrees on new runs. |
| Land reports a merge conflict | The worker's worktree is preserved at `.dsh-swarm/worktrees/<name>`. Resolve overlapping edits in the main worktree, then re-run `/handoff land <name>` or click **Preview & Land (`预览并合入`)**. |
| Windows `EBUSY` / `EPERM` during worktree cleanup | A child process still holds file handles. Always stop via `/handoff cancel` or **终止** so `whenIdle()` settles and the `node_modules` junction is unlinked before removal. |
| Run shows `paused` after a process restart | Safe reconciliation: `agent/created (source === 'resume')` marks pre-crash `working`/`waiting` members as `stopped` and pauses the run. Run `/handoff resume` or click **继续** to continue. |
| `dsh-wsl.ps1` reports `HCS_E_SERVICE_NOT_AVAILABLE` | On a fresh Windows host, enable WSL2 virtualization and reboot. See [`env/wsl/README.md`](../../env/wsl/README.md), then run `.\scripts\dsh-wsl.ps1 -CheckOnly` and `-Setup`. |
| `install-dsh-swarm-wsl.sh` flags `win32-x64` `esbuild` on `/mnt/<drive>` | Pass `--skip-build` to reuse Windows-built `lib/`, or clone onto native WSL ext4 and run `npm install --no-package-lock --legacy-peer-deps` before building natively. |
| `dev-web-win.ps1` reports missing `esbuild` | Install devDependencies in `packages/dsh-swarm` (`npm install`) and re-run `.\scripts\dev-web-win.ps1`. |
