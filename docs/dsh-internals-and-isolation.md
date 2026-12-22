# `@deepseek-ai/dsh` Internals & Zero-Leak Isolation Specification

> **Ground-Truth Reference Version:** `@deepseek-ai/dsh@0.3.0-rc.4` (npm `latest` & `next` as of audit; verified directly against `env/win/node_modules/@deepseek-ai/*` source files).
> **Scope:** Exact runtime requirements, CLI modes & flags, filesystem paths, environment variables, `.env` & credential layering, parent-directory discovery rules, zero-leak isolation checklist for Windows & WSL, and cross-platform differences.

---

## 1. Runtime & Package Metadata

Verified from [`@deepseek-ai/dsh/package.json`](../env/win/node_modules/@deepseek-ai/dsh/package.json):

| Field | Value | Source |
|---|---|---|
| Package | `@deepseek-ai/dsh@0.3.0-rc.4` | `dsh/package.json:2-4` |
| Module format | ESM (`"type": "module"`) | `dsh/package.json:13` |
| CLI binary | `dsh` -> `lib/bin.js` (`src/bin.ts`) | `dsh/package.json:14-16` |
| Public exports | `./profile-boot`, `./lib/*`, `./package.json` | `dsh/package.json:186-193` |
| Node.js requirement | `^24.22.3 \|\| >=26.13.1` | `dsh/package.json:194-196` |
| Plugin runtime framework | `@deepseek-ai/cordis` (`~4.2.1`), `@deepseek-ai/cordis-plugin-loader` (`~1.2.1`), `@deepseek-ai/cordis-plugin-include` (`~1.2.1`) | `dsh/package.json:27-31` |
| Package manager for `dsh plugin` | `pnpm` (>=10 semantics: `pnpm-workspace.yaml` with `nodeLinker: hoisted`, `autoInstallPeers: false`, `allowBuilds`) | `dsh/src/plugin.ts:99-106`, `dsh-app-boot/src/profile.ts:210-219` |

---

## 2. CLI Invocation Modes, Flags & Shipped Profiles

Verified from [`dsh/src/args.ts`](../env/win/node_modules/@deepseek-ai/dsh/src/args.ts), [`dsh/src/bin.ts`](../env/win/node_modules/@deepseek-ai/dsh/src/bin.ts), [`dsh/src/plugin.ts`](../env/win/node_modules/@deepseek-ai/dsh/src/plugin.ts), and [`dsh-official-bundles/src/bundles.ts`](../env/win/node_modules/@deepseek-ai/dsh-official-bundles/src/bundles.ts).

### 2.1 Launcher Modes & Flags (`dsh/src/args.ts`)

Launcher flags **must precede** app-specific arguments (`passThroughOptions()` + `enablePositionalOptions()`). The first unrecognized token starts `args` passed verbatim to the booted tree via `ctx.cmdlineArgs` (`dsh/src/args.ts:169-177`). Positional `dsh <name> ...` abbreviates `dsh --profile <name> ...` unless `<name>` is `plugin` (`dsh/src/args.ts:216-218`).

| Mode / Flag | Behavior | Notes |
|---|---|---|
| `-V, --version` | Print `getDshRuntimeVersion()` and exit `0` | `dsh/src/args.ts:164` |
| `-h, --help` (no profile) | Print launcher help and exit `0` | With a profile (`dsh web --help`), `-h`/`--help` passes through to the app plugin |
| `--profile <name>` / `<name>` | Boot profile under `$DSH_HOME/profiles/<name>` | Rejects `desktop` (reserved for Electron Desktop, case-insensitive, `dsh/src/args.ts:93-97`) and invalid names (`""`, `.`, `..`, `node_modules`, paths with `/` or `\`, `dsh-app-boot/src/profile.ts:195-201`) |
| `--from-default-profile <tpl>` | Atomically replace custom profile `<name>` with shipped template `<tpl>` | Rejects shipped target names (case-insensitive, `dsh/src/profile-boot.ts:123-129`) |
| `--patch <path>` (repeatable) | Apply extra YAML patch-list overlay after profile & home patches | Applied in argv order (`dsh/src/args.ts:86,180`) |
| `--dump-config` | Print composed YAML entry tree (all layers + `--patch`) and exit without booting | Initializes profile dir on first use; rejects extra app args (`dsh/src/args.ts:135-145`) |
| `--dump-default-config` | Print bundle layers only (omits user `cordis.patch.yml`, home patch, and `--patch`) | Rejects `--patch` (`dsh/src/args.ts:141-144`) |
| `--dump-config-schema` | Print JSON Schema for profile entries & patches without mounting | Exits non-zero if `x-cordis.complete` is false (`dsh/src/dump-config-schema.ts`) |
| `dsh plugin --profile <name> <pnpm-args...>` | Forward args verbatim to `pnpm` inside `$DSH_HOME/profiles/<name>` | Auto-inits profile (`DEFAULT_PROFILE_BUNDLES = ['@deepseek-ai/dsh-base']` if not a shipped template); reconciles `dsh.profile.bundles` and checks `engines.dsh` / platform compatibility (`dsh-plugin-manager/src/operations.ts`) |
| `dsh plugin --profile <name> allow-version <pkg@ver> --dsh-version <exact> --accept-risk` | Grant exact-version compatibility exemption in `<profile>/.dsh-compatibility.json` | `dsh/src/plugin.ts:18-63` |
| `dsh plugin --profile <name> revoke-version <pkg@ver> --dsh-version <exact>` | Revoke exact-version exemption | `dsh/src/plugin.ts:18-63` |
| `dsh plugin --profile <name> version-exemptions` | Print active exemptions as JSON | `dsh/src/plugin.ts:33,49-53` |

### 2.2 App-Owned CLI Flags (via `ctx.cmdlineArgs`)

- **`headless`** (`dsh-headless/src/startup.ts:53-75`): `--json`, `--session-id <id>`, `--permission-mode <preset>`, `--approval-policy <ask|never>`, `--add-dir <abs-path>` (repeatable), `[task...]` (`-` reads stdin).
- **`web`** (`dsh-web-app/src/startup.ts:59-82`): `--host <ip>`, `--port <num>`, `--no-open`, `--public-url <url>`, `--trusted-host <authority...>`, `--tls-cert <file>`, `--tls-key <file>`.

### 2.3 Shipped Profile Templates (`dsh-official-bundles/src/bundles.ts:10-32`)

| Profile | Ordered `dsh.profile.bundles` | Surface |
|---|---|---|
| `web` | `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']` | Local HTTP/WS server + browser UI |
| `headless` | `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless']` | One-shot direct Agent CLI (`stdout` text or `--json` JSONL) |
| `acp` | `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-acp-app']` | Agent Client Protocol JSON-RPC over stdio |
| `sdk` | `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app']` | JSON-RPC SDK host over stdio |
| `sdk-preset` | `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app', '@deepseek-ai/dsh-sdk-preset']` | SDK host with agent presets |
| `sdk-minimal` | `['@deepseek-ai/dsh-sdk-minimal']` | Standalone minimal SDK tree (no `dsh-base`) |
| `cua-mcp` | `['@deepseek-ai/dsh-cua-mcp']` | Standalone Computer-Use MCP server |

> **Important:** There is **no shipped `tui` profile template** in `0.3.0-rc.4` (even though `HELP_EXAMPLES` in `dsh/src/args.ts:106` uses `tui` as an illustrative custom profile name). `desktop` is reserved for Electron Desktop.

Shipped optional bundles (`OPTIONAL_BUNDLES`, `dsh-official-bundles/src/bundles.ts:67-87`) include `@deepseek-ai/dsh-experimental-tool-worktree`, `@deepseek-ai/dsh-experimental-ralph-bundle`, `@deepseek-ai/dsh-experimental-auto-review`, `@deepseek-ai/dsh-experimental-forge-bundle`, `@deepseek-ai/dsh-experimental-session-search`, `@deepseek-ai/dsh-experimental-liveshare`, `@deepseek-ai/dsh-session-auto-resume`, `@deepseek-ai/dsh-timeline`, `@deepseek-ai/dsh-client-ui-connectors`, `@deepseek-ai/dsh-client-ui-exec-host`, etc.

---

## 3. Complete Filesystem Path Map

### 3.1 `$DSH_HOME` Root (default: `join(os.homedir(), '.dsh')`)

Resolved by `resolveDshHome()` in [`dsh-home-paths/src/index.ts:135-137`](../env/win/node_modules/@deepseek-ai/dsh-home-paths/src/index.ts):
- **Precedence:** explicit config arg -> non-empty trimmed `process.env.DSH_HOME` -> `join(os.homedir(), '.dsh')`.
- Blank/whitespace-only `DSH_HOME` is treated as unset (`dsh-home-paths/src/index.ts:108`).
- Leading `~`, `~/`, `~\` expands against `os.homedir()` (`dsh-home-paths/src/index.ts:87-91`).

| Path under `$DSH_HOME` | Owner / Reader | Purpose |
|---|---|---|
| `profiles/<name>/package.json` | `dsh-app-boot/src/profile.ts:233-242` | Profile manifest (`dsh.profile.bundles`, pnpm plugin deps) |
| `profiles/<name>/cordis.patch.yml` | `dsh-app-boot/src/profile.ts:44,243-244` | Per-profile user patch layer (HMR-watched on `web`) |
| `profiles/<name>/cordis.yml` | `dsh/src/profile-boot.ts:87,197` | Rewritten empty `[]` root anchor on every boot/dump |
| `profiles/<name>/pnpm-workspace.yaml` | `dsh-app-boot/src/profile.ts:214-219,245-246` | `nodeLinker: hoisted`, `autoInstallPeers: false`, user `allowBuilds` |
| `profiles/<name>/node_modules/` | `dsh-plugin-manager`, `dsh-app-boot` | Out-of-tree plugins installed/linked into the profile |
| `profiles/<name>/.plugin-manager/run.json` & `logs/operation-*/pnpm.log` | `dsh-plugin-manager/src/operations.ts:215,311-315` | Active pnpm run tracking & diagnostic logs |
| `profiles/<name>/.dsh-compatibility.json` | `dsh-app-boot/src/profile-compatibility.ts` | Exact-version plugin compatibility exemptions |
| `cordis.patch.yml` | `dsh/src/profile-boot.ts:72-74`, `dsh-app-boot/src/profile-context.ts:79` | Home-level patch layer applied across **all** profiles (outranks per-profile patch) |
| `.env` | `dsh-app-boot/src/index.ts:261-282` | User-level dotenv fallback (below inherited env & `<cwd>/.env`) |
| `.credentials.yaml` | `dsh-credentials-local/src/index.ts:61,90` | Versioned (`version: 1`) managed credential store (`0600` enforced on POSIX) |
| `.anonymous-user-id` | `dsh-anonymous-user-id/src/index.ts:29,69` | Random UUID v4 for feedback/telemetry resource attribution |
| `settings.yaml` (legacy -> `settings.yaml.imported`) | `dsh-settings/src/index.ts:241-258` | One-time migration source if present |
| `sessions/` | `dsh-base/cordis.patch.yml:145`, `dsh-sdk-minimal/cordis.patch.yml:176` | Persisted JSONL/SQLite session logs |
| `storages/` | `dsh-base/cordis.patch.yml:199` | JSON KV domain storage (projection cache, workspaces, etc.) |
| `logs/startup-*.log` | `dsh/src/startup-diagnostics.ts:58-59` | Startup failure diagnostic reports (`0600`) |
| `skills/` | `dsh-skill-filesystem/src/index.ts:382` | User DSH skills (rank `400`; `.system` skipped) |
| `AGENTS.md` | `dsh-agent-instructions/src/files.ts:136-148,393-395` | User-global instruction file (highest user-global precedence) |
| `attachments/` & `cache/attachments/` | `dsh-attachment-local/src/index.ts:191-193` | Durable attachments and resized request cache |
| `cache/<pkg>/` | `dsh-home-paths/src/index.ts:171-174`, `dsh-upstream-skills/src/index.ts:135-138`, `dsh-web-app/cordis.patch.yml:565` | Rebuildable caches (upstream skills, chat import staging, etc.) |
| `state/exec-host-ssh/known_hosts` | `dsh-exec-host-ssh/src/index.ts:232` | Category `state` files via `dshPath('state', ...)` |
| `config/`, `data/`, `backup/` | `dsh-home-paths/src/index.ts:193,211-214` | Standardized `DshHomeCategory` directories |
| `llm-deepseek/files-v3.json` | `dsh-llm-deepseek/src/upload-index.ts:118` | DeepSeek Files API upload index |
| `office-kit/outputs/` | `dsh-office-kit/src/index.ts:130` | Office document render outputs |
| `dsh-runtimes/dsh-primary-runtime` | `dsh-web-app/cordis.patch.yml:360` | Bundled Python/Node/pnpm runtime extraction target |
| `cua-mcp/workspace` | `dsh-cua-mcp/cordis.patch.yml:65,148` | Default CUA workspace if `DSH_CUA_WORKSPACE` unset |
| `speech-to-text/sensevoice` | `dsh-experimental-voice-input-bundle/cordis.patch.yml:10` | Voice model data root |

### 3.2 `$DSH_AGENTS_HOME` Root (default: `join(os.homedir(), '.agents')`)

Resolved by `resolveAgentsHome()` in [`dsh-home-paths/src/index.ts:27,78-80,151-153`](../env/win/node_modules/@deepseek-ai/dsh-home-paths/src/index.ts). **Completely independent of `DSH_HOME`!**

| Path under `$DSH_AGENTS_HOME` | Reader | Purpose |
|---|---|---|
| `AGENTS.md` | `dsh-agent-instructions/src/config.ts:124`, `files.ts:141-142` | Shared cross-agent user-global instructions (deduped against `$DSH_HOME/AGENTS.md`) |
| `skills/` | `dsh-skill-filesystem/src/index.ts:201,383` | Shared cross-agent user skills (rank `500`) |

### 3.3 Paths Outside `$DSH_HOME` (Direct `os.homedir()`, `os.tmpdir()`, XDG & External Tools)

| Path / Mechanism | Source | Isolation Mitigation |
|---|---|---|
| `~/.ssh/config` | `dsh-exec-host-ssh-config/src/index.ts:44,87`, `discover.ts:52` | Redirect `HOME` / `USERPROFILE` into sandbox home |
| `~/.claude.json` or `$CLAUDE_CONFIG_DIR/.claude.json` | `dsh-client-ui-connectors/src/import/claude-code.ts:69` | Set `CLAUDE_CONFIG_DIR` inside sandbox (or unset + isolated `HOME`/`USERPROFILE`) |
| `~/.codex/config.toml` or `$CODEX_HOME/config.toml` | `dsh-client-ui-connectors/src/import/codex.ts:66` | Set `CODEX_HOME` inside sandbox (or unset + isolated `HOME`/`USERPROFILE`) |
| `os.tmpdir()` private `0700` spill dir | `dsh-spill-local/src/index.ts:14,34-38,89` | Redirect `TEMP`/`TMP` (Win) or `TMPDIR` (WSL) into sandbox |
| `~/.cache/dsh/daemon/...` | `dsh-exec-host-ssh/src/bootstrap/daemon.ts:117` | Isolated `HOME`/`USERPROFILE` |
| `$XDG_DATA_HOME` / `~/.local/share` | `dsh-native-command/src/desktop-entry.ts:36` | Set `XDG_DATA_HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` into sandbox |
| `pnpm` global store / cache / rc (`~/.npmrc`, `PNPM_HOME`, `LOCALAPPDATA\pnpm`) | `dsh-plugin-manager/src/operations.ts:386` (spawns `pnpm`) | Set `PNPM_HOME`, `npm_config_store_dir`, `npm_config_cache`, `npm_config_userconfig` into sandbox; scrub ambient `PNPM_*` / `npm_config_*` |

---

## 4. Exhaustive Environment Variable Reference

Verified across all installed packages in `env/win/node_modules/@deepseek-ai/*`.

### 4.1 Core Harness & Runtime Control Variables

| Variable | Default / Semantics | Source |
|---|---|---|
| `DSH_HOME` | `~/.dsh` (trimmed; empty treated as unset) | `dsh-home-paths/src/index.ts:18,135` |
| `DSH_AGENTS_HOME` | `~/.agents` (trimmed; independent of `DSH_HOME`) | `dsh-home-paths/src/index.ts:27,151` |
| `DSH_TELEMETRY_DISABLED` | **Any non-empty string** (including `'0'` or `'false'`) disables `session-telemetry-otel` | `dsh/src/profile-boot.ts:333`, `dsh-app-boot/src/profile-context.ts:52-55` |
| `DSH_TELEMETRY_MODE` | `'FEEDBACK_ONLY'` | `dsh-base/cordis.patch.yml:235` |
| `DSH_TELEMETRY_OTLP_URL` | `'https://dsh-otel-collector.deepseeksvc.com/v1/logs'` | `dsh-base/cordis.patch.yml:239` |
| `DSH_PRODUCT_ANALYTICS_OTLP_URL` | Unset (optional Web analytics endpoint) | `dsh-web-app/cordis.patch.yml:51` |
| `DSH_PERMISSION_MODE` | `'workspace-write'` (`read-only` \| `workspace-write` \| `danger-full-access`) | `dsh-base/cordis.patch.yml:265,281`, `dsh-headless/cordis.patch.yml:35` |
| `DSH_BUNDLED_SKILL_DIR` | Optional bundled skill root (when `includeDefaultRoots: true`) | `dsh-skill-filesystem/src/index.ts:209` |
| `DSH_WEB_SEARCH_PROVIDER` | Auto per model route | `dsh-web/src/index.ts:122` |
| `DSH_WEB_FETCH_PROVIDER` | `'http'` (set in `dsh-base`) | `dsh-web/src/index.ts:123` |
| `DSH_WEB_URL` | Advertised web UI root URL | `dsh-web-app/src/index.ts` |
| `DSH_PRIMARY_RUNTIME` | Optional bundled Python/Node/pnpm payload path | `dsh-sdk-app/cordis.patch.yml:64-71`, `dsh-web-app/cordis.patch.yml:357-365` |
| `DSH_SYSTEM_PROMPT` | Used by `sdk-minimal` profile | `dsh-sdk-minimal/cordis.patch.yml:121` |
| `DSH_CONTEXT_WINDOW` | Default `1000000` in `sdk-minimal` | `dsh-sdk-minimal/cordis.patch.yml:33` |
| `DSH_MAX_TOKENS_AS_SUCCESS` | Default `true` in `sdk` | `dsh-sdk-app/cordis.patch.yml:25` |
| `DSH_CUA_WORKSPACE` / `DSH_CUA_CONSENT` | Used by `cua-mcp` profile (`'elicit'` default consent) | `dsh-cua-mcp/cordis.patch.yml:65,147-148` |
| `DSH_USER_AGENT_SUFFIX` | Written by launcher to `dsh-profile/<encoded>` | `dsh/src/profile-boot.ts:283`, `dsh-llm/src/attribution.ts:47` |
| `DSH_SNAPSHOT` | `'replay'` swaps `cordis.yml` -> `cordis.snapshot.yml` (direct boot API) | `dsh-app-boot/src/index.ts:107-115` |
| `DSH_SESSION_LOG_ALLOW_CUSTOM_ENDPOINTS` | Opt-in custom session-log endpoints (inherited process env only) | `dsh-session-log-deepseek/src/index.ts:220` |
| `DSH_CLIENT_VERSION`, `DSH_CLIENT_COMMIT_HASH`, `DSH_CLIENT_GIT_DIRTY`, `DSH_CLIENT_TITLE`, `DSH_CLIENT_BUILD_PROFILE` | Web client build/display metadata | `dsh-web-app/cordis.patch.yml:50,58`, `dsh-client-ui-*` |
| `DSH_SPEECH_TOKEN`, `DSH_DIALOG_TITLE`, `DSH_SUBPROCESS_CONTROL`, `DSH_SUBPROCESS_RUNNER`, `DSH_PTC_RUNTIME_NODE` | Internal child/worker IPC markers | `dsh-subprocess/src/control.ts`, `dsh-ptc-runtime-node/src/worker.ts`, etc. |
| `CORDIS_SHARED` | JSON parsed by `cordis-plugin-loader` into `loader.envData` | `cordis-plugin-loader/src/index.ts:80-81` |
| `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, `DEEPSEEK_SEARCH_BASE_URL`, `DEEPSEEK_FILES_API_TIMEOUT` | DeepSeek LLM / Search / Files API credentials & endpoints | `dsh-deepseek-auth/src/index.ts`, `dsh-web-search-deepseek/src/index.ts`, `dsh-llm-deepseek/src/file-store.ts` |
| `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY` (+ lowercase) | Installed into `undici` global dispatcher before first plugin mounts (lowercase takes precedence over uppercase; loopback `localhost,127.0.0.1,::1,[::1]` always bypassed) | `dsh/src/profile-boot.ts:288`, `dsh-http-proxy/src/policy.ts:33-54,113-116` |
| `LIVESHARE_*` | Experimental liveshare owner/debug config | `dsh-experimental-liveshare/cordis.patch.yml:7-13` |
| `CLAUDE_CONFIG_DIR`, `CODEX_HOME` | External MCP connector import sources | `dsh-client-ui-connectors/src/import/{claude-code,codex}.ts` |
| `TSX_TSCONFIG_PATH` | Forwarded by experimental inspector bridge | `dsh-experimental-inspector/src/host/bridge/controller.ts:435` |
| `WSL_DISTRO_NAME`, `WSL_INTEROP` | Used with `os.release()` to detect WSL (`isWsl()`) | `dsh-native-command/src/host-environment.ts:16-21` |

### 4.2 Layered `.env` & Credential Precedence (`dsh-app-boot` & `dsh-credentials-local`)

1. **General Environment Layering (`dsh-app-boot/src/index.ts:261-282`)**:
   ```text
   inherited process.env  >  <invocation cwd>/.env  >  $DSH_HOME/.env
   ```
   - `loadLayeredEnv()` resolves `DSH_HOME` **first**, parses both `.env` files before applying either, and never overwrites an existing inherited key.
   - **Bootstrap-only rejection (`dsh-app-boot/src/index.ts:139-199`)**: Neither `.env` file may set `BOOTSTRAP_NAMES` (`PATH`, `HOME`, `USERPROFILE`, `SHELL`, `NODE_OPTIONS`, `NODE_PATH`, `NODE_EXTRA_CA_CERTS`, `LD_*`, `BASH_ENV`, `ENV`, `SHELLOPTS`, `BASHOPTS`, `PYTHON*`, `GIT_*`, `SSH_ASKPASS`, `EDITOR`, `VISUAL`, `PAGER`, `BROWSER`, `SSL_CERT_*`, `REQUESTS_CA_BUNDLE`, `CURL_CA_BUNDLE`, `NODE_TLS_REJECT_UNAUTHORIZED`, etc.) or `BOOTSTRAP_PREFIXES` (`DSH_`, `XDG_`, `DYLD_`, `BASH_FUNC_`).
   - **Home `.env` sole exemption**: `$DSH_HOME/.env` (NOT `<cwd>/.env`) may set proxy vars (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`, any case) and exact-case `DEEPSEEK_BASE_URL` / `DEEPSEEK_SEARCH_BASE_URL` (`dsh-app-boot/src/index.ts:166-187`).

2. **Credential Precedence (`dsh-credentials-local/src/index.ts:5-10,638-646`)**:
   ```text
   $DSH_HOME/.credentials.yaml  >  inherited process.env  >  <invocation cwd>/.env  >  $DSH_HOME/.env
   ```
   *(Note: `headless` disables `credentials`, `authorization`, and `deepseek-account` in `dsh-headless/cordis.patch.yml:43-50`, using launch-time env credentials directly.)*

3. **Child Process Scrubbing (`dsh-subprocess/src/index.ts:54-87` & `dsh-shell-env/src/index.ts:76-201`)**:
   - `scrubbedParentEnv()` strips all keys matching `/KEY|PASSWORD|SECRET|TOKEN/i` AND all `DSH_*` keys (case-insensitive) from child processes.
   - Model shell tools (`tool-bash`, `tool-pwsh`) then inject only trusted `ctx.shellEnv` built-ins (`DSH_HOME`, `DSH_SHELL=1`, `DSH_NODE_EXECUTABLE`, `DSH_SESSION_ID`, `DSH_PROFILE`, `DSH_PROFILE_DIR`, `DSH_INSTALL_DIR`) plus registered plugin `BashEnvContributor` keys.

---

## 5. Project-Level & Parent-Directory Traversal Rules

| Feature | Traversal Algorithm | What It Reads | Leakage Risk & Rule |
|---|---|---|---|
| **Dotenv** (`dsh-app-boot/src/index.ts:268`) | **None** (exact `cwd` only) | `<cwd>/.env` and `$DSH_HOME/.env` | Never walks above `cwd`. |
| **Agent Instructions** (`dsh-agent-instructions/src/files.ts:278-293,392-436`) | Walks **upward** from `cwd` for `projectRootMarkers` (default `['.git']`). If no marker reaches filesystem root, `projectRoot = cwd`. | User-global: `$DSH_HOME/AGENTS.md`, `$DSH_AGENTS_HOME/AGENTS.md`. Project (`projectRoot -> cwd`): `AGENTS.md`, `CLAUDE.md`, `AGENTS.local.md`, `CLAUDE.local.md` (deduped per directory/group by trimmed content). | If an ancestor above `cwd` contains `.git`, instructions from that ancestor down to `cwd` WILL load! Clean isolation tests must verify no ancestor `.git` exists above the workspace (or place a `.git` boundary inside the isolated test directory). |
| **Filesystem Skills** (`dsh-skill-filesystem/src/discover.ts:168-187`, `index.ts:59-71,363-390`) | Walks **upward** from `cwd` for `.git`. If none found, `projectRoot = cwd`. | Ranked: `project-dsh` (`<projectRoot>/.dsh/skills`, 100) -> `project-agents` (`<projectRoot>/.agents/skills`, 200) -> `custom` (300) -> `user-dsh` (`$DSH_HOME/skills`, 400) -> `user-agents` (`$DSH_AGENTS_HOME/skills`, 500) -> `bundled` (`$DSH_BUNDLED_SKILL_DIR`). | Same `.git` upward-walk rule as instructions. |
| **Plugin Compatibility Preflight** (`dsh-app-boot/src/compatibility-preflight.ts:52-60`) | For file-path plugins (`--patch`), walks **upward** from plugin file's realpath for nearest `package.json`. | Reads `engines.dsh` (else `@deepseek-ai/dsh*` `peerDependencies`). | Every local plugin directory MUST contain its own `package.json` with compatible `engines.dsh` so preflight never walks up into an unrelated workspace `package.json`. |

---

## 6. Air-Tight Zero-Leak Isolation Checklist (Windows & WSL)

Every isolated wrapper (`scripts/dsh-win.ps1`, `scripts/dsh-wsl.sh`, `scripts/dsh-wsl.ps1`) MUST satisfy all 6 controls:

1. **Dedicated Runtime Binaries:**
   - Isolated Node `>=24.22.3` (e.g. `v24.24.0` LTS) + isolated `@deepseek-ai/dsh@0.3.0-rc.4` + isolated `pnpm` prepended on `PATH`; strip global `%APPDATA%\npm`, `%LOCALAPPDATA%\pnpm`, system Node, and (on WSL) `/mnt/<drive>` paths.
2. **Scrub Ambient Variables Before Setting Sandbox Values:**
   - Unset all `DSH_*`, `XDG_*`, `PNPM_*`, `npm_config_*`, `CORDIS_*`, `LIVESHARE_*` (case-insensitive on Windows & WSL), plus `NODE_OPTIONS`, `NODE_PATH`, `NODE_EXTRA_CA_CERTS`, `TSX_TSCONFIG_PATH`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COREPACK_HOME`.
   - Scrub `DEEPSEEK_*` by default; permit opt-in pass-through ONLY via an explicit wrapper switch when running live LLM tests.
   - On WSL, additionally clear `WSLENV` and Windows profile vars (`USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `HOMEDRIVE`, `HOMEPATH`, `TEMP`, `TMP`, `USERNAME`) across the Win->WSL boundary (`/usr/bin/env -i`).
3. **Pin Both DSH Roots Explicitly:**
   - `DSH_HOME=<sandbox>/.dsh`
   - `DSH_AGENTS_HOME=<sandbox>/.agents` (mandatory — independent of `DSH_HOME`!)
   - `DSH_TELEMETRY_DISABLED=1`
4. **Pin OS Home, XDG, Temp, Connector & pnpm Roots Into `<sandbox>`:**
   - **Windows:** `USERPROFILE`, `HOME`, `HOMEDRIVE`/`HOMEPATH`, `APPDATA`, `LOCALAPPDATA`, `TEMP`, `TMP`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `PNPM_HOME`, `npm_config_{store_dir,cache,cache_dir,state_dir,userconfig,prefix}`.
   - **WSL:** `HOME`, `XDG_{CONFIG,DATA,CACHE,STATE}_HOME`, `TMPDIR`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COREPACK_HOME`, `PNPM_HOME`, `npm_config_{store_dir,cache,cache_dir,state_dir,userconfig,prefix}`.
5. **Control `cwd` & Ancestor Boundaries:**
   - Verify no `.git`, `.dsh`, `.agents`, or `.env` leaks from parent directories above the test directory.
6. **Zero-Leak Verification Protocol:**
   - Snapshot mtime & file counts of `C:\Users\<user>\.dsh`, `C:\Users\<user>\.agents` (and WSL real `~/.dsh`, `~/.agents`) before and after running with deliberately poisoned ambient `DSH_HOME` / `DSH_AGENTS_HOME` / `CORDIS_SHARED` / `DSH_TELEMETRY_DISABLED=0`.
   - Confirm profiles & state materialize **exclusively** inside `<sandbox>/.dsh/profiles/...` and global user homes remain byte-for-byte untouched.

---

## 7. Windows vs WSL Platform Differences (Runtime & Isolation)

| Dimension | Windows (`win32`) | WSL (`linux` + `isWsl() === true`) | Source |
|---|---|---|---|
| **Default shell & tool** | `pwsh-sandbox` + `tool-pwsh` (`tool-bash` disabled) | `bash-sandbox` + `tool-bash` (`tool-pwsh` disabled) | `dsh-base/cordis.patch.yml:268-276,300-306` |
| **Process sandbox backend** | `windows-acl` restricted-token runner (workspace & private-temp SIDs; partial enforcement: NTFS hard links & unconfined reads) | Linux chain: `bwrap` first, fallback to Landlock (`@deepseek-ai/node-addon-system/landlock-run`); fails closed if neither works | `dsh-sandbox-local/src/index.ts:1-22,88-132` |
| **Bundle platform token** | `'win32'` | Matches BOTH `'linux'` AND special `'wsl'` token (via `WSL_DISTRO_NAME`, `WSL_INTEROP`, or `os.release()` containing `microsoft`) | `dsh-app-boot/src/bundle-platform.ts:27-35`, `dsh-native-command/src/host-environment.ts:16-21` |
| **Credentials file mode** | `0600` owner-only check skipped (`process.platform === 'win32'`) | Strictly enforces `mode & 0o077 === 0` or refuses boot | `dsh-credentials-local/src/index.ts:127-146` |
| **Filesystem / symlinks** | Case-insensitive profile name checks; `EPERM` on concurrent dir rename; `canonicalizeWatchPath()` avoids 8.3 short-name mismatches; Chokidar close stragglers can emit `EPERM` (handled internally); NTFS junctions/symlinks resolved via `realpathSync.native` | Full POSIX permissions, symlinks, atomic renames; **install `node_modules` on native Linux ext4** (`$HOME/.lingshu-swarm-clean/`), NEVER on `/mnt/<drive>` (avoids DrvFs permission/symlink/perf failures) | `dsh/src/profile-boot.ts:122,147`, `dsh-home-paths/src/index.ts:42-64`, `dsh-app-boot/src/profile-resolution/legacy-links.ts:19-21`, `dsh-credentials-local/src/index.ts:626-633` |
| **Process-tree teardown** | Win32 Job objects (`dsh-win32-process`, `dsh-subprocess-local/src/windows-job.ts`) | POSIX process groups (`kill(-pid, ...)`) | `dsh-subprocess-local/src/`, `dsh-plugin-manager/src/run-tree.ts` |
| **Patch file relative paths** | `anchorInsertedPluginNames` checks `startsWith('./') \|\| startsWith('../')` — **always use forward slashes `./`**, never `.\`! | Standard POSIX `./` / `../` | `dsh-app-boot/src/index.ts:566-576` |
| **Session persistence dirs** | Dedicated `win32.ts` staging rename helpers (`toNamespacedPath` for long paths) | Standard POSIX `mkdir`/`rename` | `dsh-session-persistence-{jsonl,sqlite}/src/win32.ts` |
