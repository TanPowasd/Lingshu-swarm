# Handoff

[简体中文](README.zh.md) · [Module center](../dsh-swarm/README.md) · [AI handoff](../../docs/ai-handoff.md)

Handoff is a standalone native module. Its commands, skill, projections, tools, panels and listeners belong to the module lifetime. Existing logs keep their event format. Pause with `/handoff pause`, let members stop, then update, disable or uninstall. Enable again to resume a paused task.

## 1. Build and install

Run `npm run build` in this directory. Copy the file named in `dist/current.txt` to the inbox shown in the module center, check the source and fingerprint, install and enable. The offline kit also supports `node scripts/modules.mjs pack <this-directory> --stage web`. Memory, PTC and LLMnotBook are optional.

`npm run build:cli` emits `lib/brief.js` and `lib/protocol.js`. `npm run export:skill -- <parent-dir>` exports a Codex skill with the recovery CLI and refuses to overwrite existing directories. For the CLI build, set `LINGSHU_BUILD_HOME` to a directory with esbuild and zod installed if needed.

## 2. From task to handoff

Try `/handoff --team Implement order pagination and test the last page`. Members work in trees and post evidence to the board. The coordinator uses `swarm`, `post_message`, `read_board` and `swarm_wait`. These tools appear only in active collaboration scopes. Check landed work, rollbacks and verification before sharing a `/handoff brief` snapshot.

## 3. `/handoff` & `/swarm` Command Reference

The [AI handoff guide](../../docs/ai-handoff.md) covers resuming with evidence and handling blockers. Preview and copy Markdown or JSON from the Web overview. For offline use, run `node lib/brief.js [--json] <root-session-log>` on a `.jsonl` or `.jsonl.zstd` file.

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
| `/handoff help` (or `帮助`) | Shows common commands. Use `--` to preserve flags in the objective |
| `/handoff brief [--json]` (or `交接`) | Read-only snapshot of next steps, dependencies, acceptance, land and rollback evidence and board excerpts. Leaves cursors unchanged |
| `/handoff memory` (or `记忆`) | Preview a draft for review when both features are enabled |
| `/handoff pause` (or `暂停`) | Pauses active tasks and workers |
| `/handoff resume [note]` (or `继续 [note]`) | Continues the same tasks and worktrees, passes the brief to the coordinator and records the extra instruction on the board |
| `/handoff cancel` (or `终止` / `取消`) | Cancels the run, disposes worker sessions, and removes temporary Git worktrees & shadow tree |
| `/handoff land <member>` (or `合入 <成员>`) | Runs shadow verification (when enabled) and transactionally lands a member's Git worktree changes onto the main worktree |
| `/handoff unland <landId>` (or `rollback` / `撤销合入` / `回滚合入`) | Reverses a single recorded transactional land cleanly without clobbering unrelated landed files |
| `/handoff export` (or `导出`) | Exports a Simplified Chinese Markdown handover report covering the plan, token/KV cache stats, landed files, and key board milestones |

> **Note:** All subcommands and hints are shared identically between `/handoff` and `/swarm` via the same `commandHandler`.

---

## 4. `cordis.patch.yml` Configuration Reference

The bundled [`cordis.patch.yml`](../dsh-swarm/cordis.patch.yml) ships with `config: {}`. Override settings in `$DSH_HOME/profiles/<profile>/cordis.patch.yml` (or global `$DSH_HOME/cordis.patch.yml`) under `id: dsh-swarm`.

Include all desired overrides in a single `config` block. You may set `featureOptions.handoff` before installation. Use the module center to control activation. Settings cannot install or authorize code.

```yaml
- id: dsh-swarm
  config:
    featureOptions:
      handoff:
        maxActiveWorkers: 3
```

Keys under `featureOptions.handoff` take priority over existing flat Handoff options. Flat options remain supported as shown below.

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

## 5. Project memory and LLMnotBook

Run `/lingshu memory` independently of Handoff to inspect direct recall availability. With the optional LLMnotBook 0.6.0 plugin in the same Web profile, review the project, provider, model and sources in the notebook before granting read access. A visible tool alone does not establish authorization.

- In **灵枢 · PTC**, ordinary SDK calls run inside `run_code`. The main session must call `notebook_recall` directly. Nested programs and worker sessions cannot retrieve evidence. If absent, use the current checkout, instructions and confirmed board records.
- Check the quoted text, conflicts and applicability. The Handoff receipt stores only status, count, flags and time. DSH chat history can retain raw tool responses.
- Preview `/handoff memory` or choose **AI 交接简报 → 记忆草稿**. Check the main tree, rollbacks and unfinished work before manually adding selected material to the notebook. Lingshu never grants access or writes notes. Upstream automatic archival is off by default.

[Access, review and privacy](../../docs/project-memory.md) · [Skill rules](skills/lingshu-handoff/references/memory.md)

---

## 6. Scoped 4-Tool Contract (LLM Slim Surface vs. Human Escape Hatches)

To minimize context overhead (`Compact-3k` peak tokens `-33.8%` vs. serial single agent; `Std-12k` `-60.4%`), the LLM-facing tool surface is deliberately trimmed while keeping **all 29 human Web UI RPCs and `/handoff` slash commands intact** (locked by a permanent schema-budget test in `test/unit.test.ts`):

- **Coordinator `swarm` (`<= 2,200 chars` JSON Schema):** 9 actions (`brief | title | plan | add | land | model | kill | status | models`), 15 parameters (`force?: boolean` to override unlanded `kill` guard). Disarms `create_goal`/`update_goal`/`get_goal` while active; retains `ask_user_question` and root-only `notebook_recall`.
- **Worker / Verifier / Critic `swarm` (`<= 1,400 chars` JSON Schema):** 7 actions (also removes `title`/`plan`), 13 parameters (also omits `title`/`planItems`).
- **Moved off LLM tools onto human-only RPC / slash commands:** `unland` / `landId` (`/handoff 撤销合入 <landId>` + `rollbackLand` RPC), `includeFiles` / `skipVerify` (`LandDiffModal` + `landWorker` RPC), `replaceAll` (LLM `plan` always incremental upserts), `contextMode` (kernel auto-injects `'diff'` for cross-model `verifier`/`critic`), `discardUnlanded` (replaced by `force?: boolean`), and `post_message.channel` (LLM posts to `main`; RPC retains `channel`).

| Tool | Key LLM Parameters | Purpose |
|---|---|---|
| `swarm` | `action` (`9` coord / `7` worker), `name`, `role`, `brief`, `workspace`, `ownedPaths`, `fork`, `agent?`, `tier`, `model`, `n`, `tasks`, `reason`, `force?`, `title?` (coord), `planItems?` (coord) | Manage roster (incl. `dsh`/`host:dsh`/`wsl:dsh`/`claude`/`codex`/`wsl:*`), incremental `plan` upsert, atomic shadow-verified `land` (use `name: "all"` or `"w1,w2"` for multi-tree batch verify), hot-switch worker models, or guarded `kill` (`force: true` discards unlanded WIP) |
| `post_message` | `text`, `tag?`, `meta?` | Append a `#seq` post on `main`, auto-parse `@mentions`, leading tags, and `Screenshot:` paths, and wake matching peers (`isConcurrencySafe: false`) |
| `read_board` | `since?`, `limit?=20`, `seqs?`, `status?` | Incremental reads (`since`), targeted lookups (`seqs`), or roster/plan snapshot (`status: true`) (`isConcurrencySafe: true`) |
| `swarm_wait` | `since?`, `mentions_only?=true` | Atomically checks for posts with `seq > effectiveSince` (optional `since`, kernel-clamped to `<= deliveredCursor`); if none, parks at zero token cost |

---

## 7. Web panel

Open 灵枢 → 蜂群协作. The overview shows tasks, pending questions, evidence and the brief. Review environments, worktrees and incoming changes in the member view. Use board sequence numbers to locate original posts. Preview and copy leave the task unchanged. Project memory adds a draft preview.

## 8. Headless

Run from the extracted release. Verify the source and stop processes using the target profile before first activation.

```sh
dsh plugin --profile headless add ./dsh-swarm-0.3.0.tgz
node stage-modules.mjs --profile headless --trust-and-enable handoff
dsh --profile headless --patch ./headless-ptc.patch.yml "/handoff --fast Check the pagination boundary"
```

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
