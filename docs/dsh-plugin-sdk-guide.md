# `@deepseek-ai/dsh` Plugin SDK & `dsh-swarm` Architecture Guide

> **Ground-Truth Reference Version:** `@deepseek-ai/dsh@0.3.0-rc.4` (verified directly against `env/win/node_modules/@deepseek-ai/*` source & `.d.ts` files).
> **Scope:** Complete plugin discovery, manifest & patch schema, module resolution, full Cordis Plugin SDK surface, minimal working smoke-plugin blueprint, `dsh-swarm` (`/handoff` = `grill-me` + `boost` + `teamwork` + `swarm`) capability & gap matrix, and Windows vs WSL plugin guidelines.

---

## 1. Architecture Overview: Cordis Microkernel + Profile/Bundle Layers

`@deepseek-ai/dsh` is built on [`@deepseek-ai/cordis`](../env/win/node_modules/@deepseek-ai/cordis) (`~4.2.1`): there is no monolithic privileged core to fork. Every capability — model adapters, tool registries, session store, compaction, subagents, agent teams, goals, plan mode, slash commands, permissions, and Web UI surfaces — is an ordinary Cordis plugin registered on `ctx`.

### 1.1 Plugin Discovery & Composition Layer Order

Verified from [`dsh/src/profile-boot.ts:210-235,325-351`](../env/win/node_modules/@deepseek-ai/dsh/src/profile-boot.ts) and [`dsh-app-boot/src/profile-context.ts:68-86`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/profile-context.ts):

Every `dsh --profile <name>` launch mounts an empty root config (`$DSH_HOME/profiles/<name>/cordis.yml` rewritten to `[]` on every boot) and applies YAML **patch layers** in this exact order (later layers win per row `id`):

1. **Bundle layers** listed in `$DSH_HOME/profiles/<name>/package.json` -> `dsh.profile.bundles`, in array order (e.g., `@deepseek-ai/dsh-base`, then surface bundle such as `@deepseek-ai/dsh-web-app` or `@deepseek-ai/dsh-headless`, then installed user bundles in the order added).
2. **Per-profile user patch:** `$DSH_HOME/profiles/<name>/cordis.patch.yml` (optional; HMR-watched on `web`).
3. **Home-level global patch:** `$DSH_HOME/cordis.patch.yml` (optional; applies across **every** profile and outranks per-profile overrides).
4. **CLI `--patch <path>` overlays:** applied in argv order (required to exist; missing file fails loud).
5. **Telemetry opt-out patch:** if `DSH_TELEMETRY_DISABLED` is non-empty and row `session-telemetry-otel` exists, appends `{ id: 'session-telemetry-otel', disabled: true }`.

> **Critical Patch Semantics (`dsh-base/cordis.patch.yml:6-10`, `dsh-app-boot/src/index.ts:619-627`):**
> - Patching an existing row by `id` **replaces its entire `config` object** — it does **not** deep-merge keys! When overriding an upstream row, restate all required keys.
> - Row order does **not** control activation order; Cordis activates each plugin as soon as all services listed in its `inject` array are provided.
> - Relative paths (`./...` or `../...`) or absolute paths in `insert` entries are converted to `file://` URLs anchored beside the patch file (`anchorInsertedPluginNames`, `dsh-app-boot/src/index.ts:566-576`). **Windows pitfall:** only `./` and `../` trigger relative anchoring — NEVER use Windows backslashes `.\` in YAML patch files!

### 1.2 Two-Anchor Module Resolution & Runtime Interception (CRITICAL!)

Verified from [`dsh-app-boot/src/profile.ts:347-451,742-765`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/profile.ts) and [`dsh-app-boot/src/profile-resolution/resolver.ts:201-242,536-549`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/profile-resolution/resolver.ts):

1. **Bundle lookup order (`resolveBundleDir`):**
   - Anchor 1: the running `dsh` installation (`INSTALL_ANCHOR`). Built-in bundles (`@deepseek-ai/dsh-base`, etc.) always resolve from the running `dsh` installation.
   - Anchor 2: `$DSH_HOME/profiles/<name>/package.json` (`node_modules/`).
2. **In-memory Node ESM & CJS resolver interception (`PluginPackages` / `installRuntimeInterception`):**
   - Intercepts bare package imports (like `@deepseek-ai/cordis`, `@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-llm`) so plugins share the host's **singletons** (e.g., one `Context`, one `Service`, one `ToolArgsError` class identity) instead of loading duplicate copies.
   - **WHO RECEIVES INTERCEPTION (`findInterceptionLayer`, `resolver.ts:234-242`):**
     1. Modules physically inside `$DSH_HOME/profiles/<name>/...` (installed packages).
     2. Modules inside an **external linked root** (`linkedRoots`: a symlink/junction in `$DSH_HOME/profiles/<name>/node_modules/<pkg>` created by `dsh plugin --profile <name> add ./my-plugin`), **for packages declared in `peerDependencies`** (`readPeerNames`, `resolver.ts:245-256`).
   - **WHO DOES NOT RECEIVE INTERCEPTION:**
     - A standalone plugin file outside `$DSH_HOME/profiles/<name>/` loaded **only** via `--patch ./path/to/plugin.js` (NOT installed/linked in `<profile>/node_modules/`) does **NOT** trigger bare-specifier interception!
     - **Authoring consequence:**
       - For **zero-dep `--patch` plugins** (or quick tests): access everything via `ctx.<service>` and pass plain objects (e.g., raw `ToolDefinition` objects to `ctx.tools.register(...)` instead of `import { defineTool } from '@deepseek-ai/dsh-tools'`). Zero bare `@deepseek-ai/*` runtime imports required!
       - For **full bundle plugins** (like `dsh-swarm`): declare shared `@deepseek-ai/*` packages in **both `peerDependencies` and `devDependencies`** (for type-checking/unit tests) and install/link into the profile via `dsh plugin --profile <name> add ./pkg`.

### 1.3 Compatibility Preflight & Platform Admission

Verified from [`dsh-app-boot/src/plugin-compatibility.ts:51-102`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/plugin-compatibility.ts), [`dsh-app-boot/src/compatibility-preflight.ts:29-140`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/compatibility-preflight.ts), and [`dsh-app-boot/src/bundle-platform.ts:27-35`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/bundle-platform.ts):

- **Version rule (`evaluatePluginCompatibility`):**
  - If `package.json` declares `engines.dsh` (SemVer range, evaluated with `{ includePrerelease: true }`), **only `engines.dsh` is checked** and `peerDependencies` are ignored for compatibility gating.
  - Otherwise, every `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` entry in `peerDependencies` must satisfy the running runtime version (`0.3.0-rc.4`).
  - For file-path plugins (`--patch`), preflight walks **upward** from the plugin file to find the nearest `package.json`. Incompatible plugins are automatically disabled before import (`row.disabled = true`) unless exempted via `dsh plugin --profile <name> allow-version <pkg@ver> --dsh-version <exact> --accept-risk`.
- **Platform rule (`assertBundlePlatform`):**
  - `dsh.bundle.platforms`: optional non-empty array of Node `process.platform` names (`'win32'`, `'linux'`, `'darwin'`, ...) plus the special `'wsl'` token. Omitting `platforms` admits all operating systems.
- **Module formats & TypeScript:**
  - ESM (`"type": "module"` or `.mjs`) is standard; CJS (`.cjs`) also resolves through the CJS hook.
  - Under Node `v24.22.3+`, erasable TypeScript syntax runs natively via Node's built-in type stripping, but published/git-installed packages should compile to `lib/*.js` + `lib/types/*.d.ts` (and provide a self-contained `prepare` script if installed from GitHub; pnpm >=10 requires user opt-in under `allowBuilds` in `<profile>/pnpm-workspace.yaml`, `dsh/src/plugin.ts:104-106`).

---

## 2. Plugin Manifest & Entry-Point Schema

### 2.1 `package.json` Schema (`dsh-package-manifest/src/types.ts:8-100`)

```jsonc
{
  "name": "dsh-my-plugin",
  "version": "0.1.0",
  "type": "module",
  "main": "lib/index.js",
  "exports": {
    ".": { "types": "./lib/types/index.d.ts", "default": "./lib/index.js" },
    "./client": "./lib/client.js",      // optional: only if declaring dsh.client
    "./locale/*.json": "./locale/*.json", // optional: localized display metadata
    "./package.json": "./package.json"
  },
  "icon": "./icon.svg",                 // optional: SVG/PNG/JPEG/WebP <= 256 KiB
  "engines": {
    "dsh": ">=0.3.0-rc.0 <0.4.0",       // SemVer range (prereleases included)
    "node": "^24.22.3 || >=26.13.1"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "~4.2.1",
    "@deepseek-ai/dsh-agent": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-commands": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-tools": ">=0.3.0-rc.0 <0.4.0"
  },
  "dsh": {
    "manifestVersion": 1,
    "bundle": {
      "patch": "./cordis.patch.yml",    // string OR string[] applied in order
      "platforms": ["win32", "linux", "darwin", "wsl"], // optional; omit for all
      "listedByDefault": true           // optional; default true
    },
    "client": {                         // optional: browser UI extension
      "platform": "web",
      "inject": [],
      "immediately": false,
      "external": []
    }
  }
}
```

### 2.2 `cordis.patch.yml` Schema (`cordis-plugin-include` `PatchOptions[]`)

Top-level **YAML array** of patch entries (`dsh-app-boot/src/index.ts:578-608`):

```yaml
# 1. Insert new plugin rows (optionally inside a cordis:group with service isolation)
- insert:
    - id: my-plugin
      name: dsh-my-plugin               # bare package name (for installed bundles) OR ./index.js (for --patch)
      disabled: false                   # boolean OR !!js expression
      inject: [commands, tools]         # optional row-level injection barrier for !!js config
      config:
        somePath: !!js dshHomePath('my-plugin')

# 2. Override or disable an existing row by id (replaces ENTIRE config object!)
- id: agent-team
  config:
    defaultEnabled: true
    maxTasks: 256

# 3. Disable an upstream row
- id: some-optional-row
  disabled: true
```

Available globals in `!!js` expressions (`dsh-app-boot/src/index.ts:44-50`, `dsh-sdk-app/cordis.patch.yml:80`):
`ctx`, `dshHomePath(...segments)`, `dshPath(category, ...segments)`, `baseUrl`, `process`.

### 2.3 Three Plugin Entry-Point Forms (`docs/user/develop/basic/index.md:105-138`)

1. **Function module (recommended for most plugins):**
   ```ts
   import type { Context } from '@deepseek-ai/cordis'
   import z from '@deepseek-ai/schemastery'

   export const name = 'my-plugin'
   export const inject = ['commands', 'tools', 'systemPrompt'] // or { commands: { required: true }, userQuestions: { required: false } }
   export const Config = z.object({ enabled: z.boolean().default(true).volatile() })

   export function apply(ctx: Context, config: { enabled: { get(): boolean } }) {
     // All ctx.* registrations are fiber-owned effects and auto-clean on unload/HMR!
   }
   ```
2. **Object default export:** `export default { name, inject, Config, apply(ctx, config) { ... } }`.
3. **Service class default export** (when providing a new `ctx.<service>` to other plugins):
   ```ts
   import { Context, Service } from '@deepseek-ai/cordis'
   export default class MyService extends Service {
     static inject = ['agents', 'sessionProjections']
     constructor(ctx: Context, config: Config) { super(ctx, 'myService') }
     protected async [Service.init]() { /* async setup before dependents activate */ }
   }
   ```

---

## 3. Complete Plugin SDK Reference

Every service key, method, and event below is verified directly against `@deepseek-ai/dsh@0.3.0-rc.4` source.

### 3.1 Cordis Context, Scopes (`agent.ctx`), Effects & Config

| API | Contract | Source |
|---|---|---|
| `ctx.effect(fn, label?)` | Register reversible sync/async effect (returns disposer; generator `function*` yields nested disposers torn down LIFO) | `@deepseek-ai/cordis` |
| `ctx.inject(deps, callback)` | Activate optional child sub-plugin only when `deps` become available (e.g., `ctx.inject(['commands'], ...)`) | `dsh-plan-mode/src/index.ts:264` |
| `agent.ctx` | Agent-scoped Cordis child context (`@deepseek-ai/dsh-scope`). Registrations on `agent.ctx` (tools, prompt sections, commands, listeners, `tools.restrict()`) apply **only to that agent** and auto-unwind on agent disposal | `dsh-agent/src/runtime-types.ts:203` |
| `z.<type>().volatile()` | Hot-updatable live config field (read via `.get()`), exposed as live Settings forms via `ctx.settings` (`dsh-settings/src/index.ts`) and synced to Web client | `dsh-settings/src/index.ts`, `dsh-subagent/src/index.ts:198-201` |
| `ctx.on(event, listener, opts?)` | Subscribe to Cordis events (`emit`, `serial`, `parallel`, `waterfall`). `{ prepend: true }` runs earlier in waterfalls; `{ global: true }` observes across scopes | `dsh-agent/src/model-selection.ts:179`, `dsh-user-questions/src/index.ts:124` |

### 3.2 Slash Commands (`ctx.commands` — `@deepseek-ai/dsh-commands`)

Verified from [`dsh-commands/src/index.ts:32-490`](../env/win/node_modules/@deepseek-ai/dsh-commands/src/index.ts):

- **Name grammar:** `/^[a-z][a-z0-9_-]*$/u` (without leading `/`).
- **Registration:**
  ```ts
  const dispose = ctx.commands.register({
    definitionId?: CommandDefinitionId, // optional stable id for client UI customization
    name: 'handoff',
    description: 'Launch autonomous handoff workflow',
    input?: { hint: '<task or subcommand>', attachments?: true },
    recordInput?: boolean,              // default true (logs args in command/run)
    handler: async (invocation: CommandInvocation): Promise<CommandResult> => {
      // invocation = { commandId, agent, rawInput, attachments, signal }
      return { kind: 'success', text: '...', sourceEventSeq?: seq }
      // or { kind: 'error', text: 'non-empty error' }
    },
  })
  ```
- **Runtime methods:**
  - `ctx.commands.list(agent)` (`@Remote`) -> `readonly CommandDescriptor[]` (name-sorted after agent-scoped shadowing).
  - `ctx.commands.find(agent, name)` -> `CommandDefinition | undefined`.
  - `ctx.commands.execute(agent, line, submittedAttachments, signal)` (`@Remote`) -> `Promise<CommandExecution | undefined>`. Automatically appends durable `command/run` and `command/done` events to `agent.session` **without** sending the command to the LLM; handler drives the agent explicitly via `agent.steer()` / `agent.followup()` / `ctx.agents` / `ctx.subagents` if desired!
- **Event:** `'commands/change'()` (`emit`).

### 3.3 Custom Tools & Execution Pipeline (`ctx.tools` — `@deepseek-ai/dsh-tools`)

Verified from [`dsh-tools/src/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/index.ts), [`contracts.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/contracts.ts), [`events.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/events.ts), [`schema.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/schema.ts), [`agent-tools.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/agent-tools.ts), and [`registry.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/registry.ts):

- **Defining tools:**
  - **Typed DSL (`defineTool` from `@deepseek-ai/dsh-tools`):** validates input arguments against `parameters`, enforces output value against `output.schema` (enforced JSON Schema subset: `type`, `properties`, `required`, `additionalProperties`, `items`, `enum`, `const`, `oneOf` — `dsh-tools/src/json-schema.ts:76-87`), and projects model content via `output.render(args, value)`.
  - **Raw `ToolDefinition` (zero-import compatible):** pass `{ name, description, parameters: { type: 'object', properties, required, additionalProperties }, output: { schema, render }, execute(args, exec), host?, timeoutMs?, isConcurrencySafe?, guidance?, presentCall?, presentResult? }` directly to `ctx.tools.register(tool)`.
  - **Reserved name:** `'run_code'` cannot be registered or restricted (`dsh-tools/src/entries.ts:55-57`).
  - **`host` modes:** omitted = local host only; `'independent'` = host-agnostic (recommended for orchestration/swarm/question/planning tools); `'bound'` / `'explicit'` for remote exec-host-aware tools (`contracts.ts:109-122`).
- **`ToolRunContext` (`exec` passed to `execute(args, exec)`):**
  - `exec.callId`, `exec.rootCallId`, `exec.name`, `exec.arguments`, `exec.agent`, `exec.signal`, `exec.host`, `exec.parent`.
  - `exec.deferContext(userMessage)` — attaches a follow-up `UserMessage` emitted right after `tool/result` (`contracts.ts:357`).
  - `exec.concludeTurn()` — **monotonic terminal turn marker**: stops the agent loop immediately after committing this step's results (used by structured-output / handoff-gate tools, `contracts.ts:366`).
- **Progressive per-Agent tool disclosure:**
  - `new AgentToolRegistry()` (`@deepseek-ai/dsh-tools/pipeline`): register tools on it, include once via `ctx.tools.include(registry)`, then call `registry.set(agent, ['tool_a', 'tool_b'])` to toggle visibility per agent dynamically (exact pattern used by `dsh-plan-mode` and `dsh-tool-agent-team`!).
  - `agent.ctx.tools.restrict({ allow?: string[], deny?: string[] })`: scoped allow/deny mask over inherited tools (must be called on a scoped context such as `agent.ctx`, `dsh-tools/src/index.ts:273-296`).
- **Monotonic guard:** `ctx.tools.guard((exec) => string | ToolGuardDenial | undefined)` — runs **after** `tools/pre-execute` and cannot be overridden to allow (`dsh-tools/src/index.ts:583-585`).
- **Batch execution:** `ctx.tools.execute({ calls: ToolCallBlock[], signal, agent?, maxParallelToolCalls?, toolStep?, log? })` where each `ToolCallBlock` is `{ type: 'tool-call', id, name, arguments: JSON.stringify(...) }` (`dsh-tools/src/registry.ts:52-82`, `dsh-llm/src/types.ts:112-119`).
- **Tool Pipeline Events (`dsh-tools/src/events.ts`):**
  1. `'tools/pre-execute'` (`waterfall`): return `{ kind: 'allow' } | { kind: 'deny', reason, info? } | { kind: 'cancel' } | { kind: 'ask', reason?, displayReason? }` or `next()`. *(Note: cannot rewrite tool arguments because args are already logged/frozen.)*
  2. `'tools/execute'` (`waterfall`): wrap dispatch lifetime (timeouts/retries/metrics; only `exec.signal` is replaceable).
  3. `'tools/post-execute'` (`waterfall`): return `{ kind: 'accept', content? | value?, additionalContexts? } | { kind: 'block', feedback, info?, additionalContexts? }` or `next()`.
  4. `'tools/result'` (`emit`): observe deep-frozen final outcome (errors contained).
  5. `'tools/change'` (`emit`): tool catalog or restriction mutated.

### 3.4 Agent Lifecycle, Driving & Loop Hooks (`ctx.agents` — `@deepseek-ai/dsh-agent`)

Verified from [`dsh-agent/src/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-agent/src/index.ts) and [`dsh-agent/src/runtime-types.ts`](../env/win/node_modules/@deepseek-ai/dsh-agent/src/runtime-types.ts):

- **`ctx.agents` (`AgentRegistry`) methods:**
  - `create(options: CreateAgentOptions): Promise<AgentHandle>` — mints live Session + Agent with optional `meta` (`cwd`, `parentSession`, `isSeeded`, `origin`, `delegationDepth`, `agentPreset`), `seed`, `parentSource`, `agentOptions`, and `setup(agentCtx, agent)` (runs before `agent/created` so all scoped tools/prompts/listeners exist before step 1!). Returns `{ agent, dispose(): Promise<void> }`.
  - `resume(options: ResumeAgentOptions): Promise<AgentHandle>` — loads persisted session and mounts fresh scoped world.
  - `get(sessionId)`, `list()`, `turnBoundaryOf(session)` -> `{ openTurnStartSeq, lastStepStartSeq, lastStepBoundary, lastTurn }`.
  - `currentInitiator()`, `requireInitiator()`, `withInitiator(agent, fn)`, `withoutInitiator(fn)` — `AsyncLocalStorage` causal attribution.
- **`Agent` instance surface:**
  - Properties: `id`, `options`, `session`, `model`, `inbox` (`nextTurn`, `nextStep`, `clear`, `append`, `prepend`, `replace`, `remove`, `splice`), `status` (`'idle' | 'running'`), `ctx` (agent-scoped Cordis `Context`).
  - Driving methods:
    - `agent.followup(userMessage)` — queues a new turn and wakes the driver.
    - `agent.steer(userMessage)` — delivers at the **nearest step boundary** (or wakes an idle agent); used inside `agent/turn-stopping` to force continuation!
    - `agent.inject(userMessage)` — queues context for the next pre-step **without** waking an idle driver.
    - `agent.send(message, target: 'next-turn' | 'next-step', wakeup: boolean)`.
    - `agent.cancel(cause, { keepInbox? })`, `agent.whenIdle()`, `agent.runMaintenance(async (signal) => ...)`.
- **Agent Lifecycle & Loop Events (`dsh-agent/src/runtime-types.ts:276-431`):**
  - `'agent/created'` (`serial`, awaited): `{ agent, source: 'startup' | 'resume' | 'clear' | 'compact', signal? }`.
  - `'agent/disposed'` (`emit`): `{ agent }`.
  - `'agent/status'` (`emit`): `{ agent, status: 'idle' | 'running' }`.
  - `'agent/inbox/inserted'`, `'agent/inbox/claimed'`, `'agent/inbox/discarded'` (`emit`).
  - `'agent/pre-step'` (`waterfall`): `{ agent, messages, turn, step, signal, modelSelection }` -> `{ kind: 'reject' } | { kind: 'enter', messages, startsRequestSeries?: true }`. Primary hook for message rewriting, context/narration injection, and automatic compaction!
  - `'agent/request'` (`waterfall`, **@deprecated**): use `agent.model.select()` before step preparation instead (`runtime-types.ts:363-366`).
  - `'agent/request-error'` (`waterfall`): `{ agent, turn, step, provider, failure, retryPolicy, signal }` -> `{ kind: 'retry' } | undefined`.
  - `'agent/assistant-stream'` (`emit`): live `{ agent, frame: start | chunk | end }` frames.
  - `'agent/turn-stopping'` (`serial`, awaited): `{ agent, turn, signal }` — calling `agent.steer(...)` here keeps the turn running for another step (used by autonomous loops/verifiers!).
  - `'agent/error'` (`emit`): `{ agent, turn, step, error }`.

### 3.5 System Prompt & Runtime Context (`ctx.systemPrompt` — `@deepseek-ai/dsh-system-prompt`)

Verified from [`dsh-system-prompt/src/index.ts:65-253,550-760`](../env/win/node_modules/@deepseek-ai/dsh-system-prompt/src/index.ts):

- `ctx.systemPrompt.section({ name, order, text, interpolate?, complete?, replacement?, retirement? })`:
  - `text` may be static string or `(context: AssembleContext) => string` (return `''` to omit dynamically).
  - `complete: true` replaces the entire system prompt for that scope (at most one active complete section per scope).
  - `retirement` provides literal supersession notice if a previously admitted section is disposed mid-session.
  - `ctx.systemPrompt.getSectionOrder(orderName)` resolves canonical positions (`HARNESS_IDENTITY: -1000`, `DEPLOYMENT_PERSONA_PREFIX: 0`, `PLAN_POLICY: 500`, `TEAM_POLICY: 600`, `PTC_ONLY: 800`, `TOOL_*: 1000..3000`, `MCP_SERVERS: 3100`, `TOOLS_SDK: 5000`, `STRUCTURED_OUTPUT: 9900`, `DEPLOYMENT_PERSONA_SUFFIX: 10200`).
- `ctx.systemPrompt.context({ name, order, text, interpolate?, required? })`: contributes dynamic user-role runtime context snapshots (`getContextOrder`: `WORKING_DIRECTORY: 100`, `SANDBOX_POLICY: 110`, `APPROVAL_POLICY: 115`, `SUBAGENT_DELEGATION: 120`, ...).
- `ctx.systemPrompt.variable(name, (context) => string | undefined)`: registers `{{name}}` prompt variable.
- `ctx.systemPrompt.assemble(context?)`: runs providers + `'system-prompt/assemble'` (`waterfall`) and returns `PromptAssembly` (`{ sections, contexts, variables, tools, systemUpdates }`).
- `'system-prompt/change'` (`emit`).

### 3.6 Session Log, Projections, Forking & Compaction

- **`ctx.sessions` (`@deepseek-ai/dsh-session` / `dsh-session-store`):**
  - Durable append-only log (`session.append(type, data, surfaceIntent?)`, `await session.readEvents()` [async `Promise<readonly SessionEvent[]>`], `session.deriveMessages()`, `session.header`, `session.surface`).
  - **CRITICAL — Out-of-Repo Plugin Persistence Contract (`dsh-session/src/known-event-types.ts:9-21`, `dsh-session-persistence/src/storage-contract.ts:75-77`, `dsh-session-store/src/index.ts:101,130-203,438-470`):** `session.append()` **never sets `ignorable: true`**, and on session reload/resume `validateStoredEvents` **throws `SessionFormatUnsupportedError` and refuses to open the log** for any event type outside `KNOWN_SESSION_EVENT_TYPES` unless `event.ignorable === true`! Do **NOT** append custom out-of-repo event types via `SessionEventMap` + `session.append()`. Instead:
    1. Augment `PluginRecordMap` (`declare module '@deepseek-ai/dsh-session-store'`) using the strict plugin-record grammar `/^plugin:[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/u` (e.g., `'plugin:dsh-swarm/board-post'`).
    2. Write via `appendPluginRecord(session, 'plugin:<ns>/<name>', data)` from `@deepseek-ai/dsh-session-store` (sets `ignorable: true` at `dsh-session-store/src/index.ts:450`, snapshots lossless JSON, and survives fork/resume cleanly).
    3. Read back in `SessionProjection.apply` or `session/event` via `pluginRecordOf(event)` (`dsh-session-store/src/index.ts:172-176`).
    4. Never perform synchronous reentrant appends inside a `session/event` listener (`dsh-session-store/src/index.ts:469-470` throws `'session append cannot reenter while another append is being published'`).
  - Events: `'session/created'` (`emit`), `'session/disposed'` (`emit`), `'session/event'` (`emit`), `'session/flush'` (`parallel`).
- **`ctx.sessionProjections` (`@deepseek-ai/dsh-session-projection`):**
  - `await ctx.sessionProjections.register({ key, stateVersion, stateSchema, init, apply, wire? })` — pure synchronous fold driven automatically on every committed event and cached across resumes. Optional `wire: { viewSchema, view, summary? }` streams the projection directly to Web UI clients (`useProjection(key)`)!
- **Forking (`@deepseek-ai/dsh-session/src/fork.ts`, `dsh-api-session-controller/src/commands.ts:303`):**
  - `buildForkSeed(...)` / `source.data.fork(childId, { at, meta })` or `ctx.agents.create({ sessionId, seed, parentSource, inheritedEventCount, meta: { isSeeded: true, parentSession } })` forks any session at a clean turn boundary.
- **`ctx.compaction` (`@deepseek-ai/dsh-compaction`):**
  - `compactIfNeeded(agent, 'pressure' | 'context-overflow', signal)`
  - `compactNow(agent, signal, sourceCommandId?)` — manual idle-session compaction (used by `/compact`).
  - `compactRegion(startSeq, endSeq, agent, signal?)` — compact a specific tool-call-balanced surface range into a summary checkpoint!
  - Event: `'compaction/summary-error'` (`waterfall`).

### 3.7 Dynamic Model Selection, Routing & Presets

- **Per-Agent Dynamic Switching (`dsh-agent/src/model-selection.ts:99-181`):**
  - `agent.model.current()` -> `Readonly<ModelSelection> | undefined` (`{ provider, model, reasoningEffort? }`).
  - `agent.model.select({ provider, model, reasoningEffort? })` — durably appends `'model/selection'` to `agent.session`; takes effect on the **very next step**! `installModelSelection(agentCtx)` automatically injects a `[model changed: ...]` notice.
- **Child Subagent Dynamic Switching (`dsh-subagent/src/index.ts:425-432`):**
  - `await ctx.subagents.selectModel(childId, selection, { kind: 'user' } | { kind: 'ancestor', agent }, signal)` — switches a live or cold child's model dynamically without sending a message!
- **Model Catalog & Validation (`ctx.llm` — `dsh-llm/src/index.ts`):**
  - `ctx.llm.listProviders()`, `ctx.llm.listModels(provider)`, `ctx.llm.resolveModel(provider, model, signal?)`, `ctx.llm.resolveCallConfig(selection)`, `ctx.llm.registerAdapter(providers, adapter)`.
  - Waterfall event: `'llm/stream'` (`options, next`) — intercepts every model stream (note: agent-loop requests arrive deep-frozen to preserve log reconstructability).
- **Defaults & Presets:**
  - `ctx.agentDefaultModel` (`@deepseek-ai/dsh-agent-default-model`): `currentSelection()`, `saveSelection(selection)`.
  - `ctx.agentPresets` (`@deepseek-ai/dsh-agent-preset-registry`): declarative named capability sets (`register(definition)`, `mount(agentCtx, id)`, `select(agent, id)`).

### 3.8 Subagents (`spawn` & `fork`), Tree Messaging & Control (`ctx.subagents` — `@deepseek-ai/dsh-subagent`)

Verified from [`dsh-subagent/src/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-subagent/src/index.ts), [`types.ts`](../env/win/node_modules/@deepseek-ai/dsh-subagent/src/types.ts), and [`dsh-tool-subagent-control/src/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-tool-subagent-control/src/index.ts):

- **Shipped providers in `dsh-base`:**
  - `'spawn'` (`@deepseek-ai/dsh-subagent-spawn-in-process`): fresh local continuable child Agent; supports `agentOptions` (custom `provider`/`model`/`reasoningEffort`/`maxTokens`!), `outputSchema`, `depthLimit`, `agentPreset`.
  - `'fork'` (`@deepseek-ai/dsh-subagent-fork-in-process`): KV-cache-preserving child forked from parent's completed turns (`inheritsParentContext: true`).
- **Programmatic API on `ctx.subagents`:**
  - `startActivation({ provider: 'spawn' | 'fork', parent, prompt: ContentBlock[], label, name?, childId?, cwd?, agentOptions?, agentPreset?, outputSchema?, maxDepth?, delivery: 'parent' | 'caller', signal })` -> `Promise<SubagentActivation>` (`{ childId, name, messageId?, result: Promise<SubagentResult>, dispose() }`).
    - `delivery: 'caller'` returns the structured/text `SubagentResult` purely to the calling plugin without auto-notifying the parent model; `delivery: 'parent'` notifies the parent model automatically!
    - `outputSchema`: enforces structured JSON output validated in `result.structured`!
  - `sendMessage(sender, targetId, content: ContentBlock[], { signal })` — delivers to any member in the same subagent tree (wakes idle children, **cold-resumes** unloaded continuable children!).
  - `resolveName(caller, 'lead' | '<name>' | '<parent>/<child>', signal)` -> `SessionId`.
  - `namesOf(agent)` -> `{ self, parent? }`; `rootOf(caller)` -> root `Agent`.
  - `listDescendants(...)`, `capacityOf(caller)` -> `{ running, limit }`.
  - `interrupt(targetSessionId, { kind: 'user' } | { kind: 'ancestor', agent })`.
  - `selectModel(childId, selection, authority, signal)`.
  - `waitForTreeWork(root)` / `drainDescendants([root])`.
  - Config limits (volatile): `maxActiveSubagents` (default `8`), `maxDepth` (default `1` — overridable per call via `maxDepth` when provider supports `depthLimit`!).
- **Events:** `'subagent/provider-added'`, `'subagent/provider-removed'`, `'subagent/start'` (scoped to tree root), `'subagent/end'` (scoped to tree root).
- **Model-facing tools in `dsh-base`:** `subagent`, `subagent_fork`, `send_message`, `list_agents`, `wait_agent` (and optional `interrupt_agent` when `tool-subagent-control.interrupt !== false`).

### 3.9 Agent Teams, Goals, Plan Mode, User Questions, Workflows & Experimental Capabilities

| Service / Package | Key APIs | Relevance to `dsh-swarm` |
|---|---|---|
| **`ctx.agentTeams`** (`dsh-agent-team` + `dsh-tool-agent-team`, in `dsh-base`) | `isEnabled(agent)`, `setEnabled(root, true\|false, signal)`, `createTask(caller, { subject, description, blockedBy?, writeScopes? })`, `getTask`, `listTasks`, `updateTask` (CAS actions: `claim`, `release`, `edit`, `set_dependencies`, `complete`, `reopen`, `reassign`, `delete`). Exposes `team_task_{create,list,get,update}` + `team:policy` automatically when enabled! | Built-in durable shared task board with dependency DAG (`blockedBy`) and advisory `writeScopes` overlap warnings! **Note:** task updates do NOT auto-start owners; caller uses `sendMessage` (`dsh-tool-agent-team/src/index.ts:34`). |
| **`ctx.goals`** (`dsh-goal` + `dsh-goal-round-driver`, in `dsh-base`) | `get(agent)`, `create`, `edit`, `pause`, `resume`, `clear`, `disarm`; durable multi-round autonomous loop (`defaultMaxGoalRounds: 256`). | Ready-made multi-round autonomous goal loop & `/goal` pattern. |
| **`ctx.planMode`** (`dsh-plan-mode`, in `dsh-base`) | Logged `plan/mode` state, `/plan [off\|msg]`, `plan:policy` + `plan:status` prompt sections, progressive `exit_plan_mode` tool backed by `ctx.userQuestions`. | Reference implementation for modal state transitions + plan approval gates. |
| **`ctx.userQuestions`** (`dsh-user-questions`, in `dsh-base`) | `ask(request)` (blocking) & `askTimed(request, callId, timeoutMs)` (returns answer or `{ pending: true, callId }`), `answer(agent, callId, answer)`. | Native interactive multi-choice Q&A for **`grill-me`**! **Critical constraint:** `assertLiveRoot()` throws `DELEGATED_CALLER` if called from a subagent (`origin === 'subagent'`, `dsh-user-questions/src/index.ts:164-169`). Must run on the **root** agent! |
| **`ctx.workflowEngine`** (`dsh-workflow` + `dsh-workflow-ptc`, in `dsh-base`) | `start({ script, args, parent, signal })` + `workflow/*` events (`start`, `phase`, `log`, `agent-start`, `agent-end`, `end`). | Structured JS orchestration over subagents (`agent()`, `parallel()`, `pipeline()`, `phase()`, `log()`). |
| **`ctx.worktrees`** (`dsh-experimental-worktree` + `dsh-experimental-tool-worktree`, optional bundle) | `create`, `enter`, `exit` Git worktrees under `.agents/worktrees`. | Optional isolated workspace branches per worker; not enabled in `dsh-base` by default. |
| **Auto-Review** (`dsh-experimental-auto-review`, optional bundle) | LLM-backed `tools/pre-execute` authorization gate (`AUTO_PRESET = 'auto'`). | Reference pattern for automated safety/quality gates via `tools/pre-execute`. |

### 3.10 UI / Client Extension Surface (Web UI vs No Built-in TUI)

Verified from [`dsh/docs/subsystems/client-modules.md`](../env/win/node_modules/@deepseek-ai/dsh/docs/subsystems/client-modules.md), [`dsh-client-ui-agent-team/src/client/mount.ts`](../env/win/node_modules/@deepseek-ai/dsh-client-ui-agent-team/src/client/mount.ts), [`dsh-client-ui-goal/src/client/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-client-ui-goal/src/client/index.ts), and [`dsh-action-cards/src/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-action-cards/src/index.ts):

- **No shipped TUI surface in `0.3.0-rc.4`:** `dsh` ships Web UI (`web` + Desktop Electron), one-shot CLI (`headless`), ACP (`acp`), SDK (`sdk`/`sdk-preset`/`sdk-minimal`), and `cua-mcp`. Custom terminal/TUI adapters can be written as a surface bundle consuming `ctx.agents`, `session/event`, and `agent/assistant-stream`.
- **Rich Web UI Extension Surface (First-Class!):**
  - Any package with `package.json -> dsh.client: { platform: 'web' }` and `exports["./client"]` is auto-discovered by `ctx.clientModules`, bundled into `/plugins`, and loaded in the browser's Cordis client context!
  - **Host-to-Client State & RPC:**
    - Register a `ProjectionDefinition` with `wire: { viewSchema, view }` on `ctx.sessionProjections` -> browser reads live reactive state via `useProjection(key)` or `sessions.binding(id).session.projections.faceOf(key)`.
    - Extend `TypertRemoteService` with `@Remote` / `@Remote({ mode: 'stream' })` methods -> auto-exposed to `ctx.remote.<namespace>.*` over WebSocket (`dsh-typert-protocol`, `dsh-api-gateway`).
  - **Browser UI Slots (`ctx.slots.inject(slotName, ...)`):**
    - `conversation.input.dock` — live status bar / control strip above the composer (used by `GoalDock`!).
    - `conversation.session.panel.activity.item.content` + `ctx.sessionPanelActivities.register({ id, order, title, observe })` — right-side Session Activity Panel widgets (used by `TeamBoard` / subagents / jobs!).
    - `conversation.chat.commandview` — custom rich rendering of slash-command invocations (e.g., `/handoff`).
    - `conversation.chat.node` — custom conversation timeline cards (`ConversationNodeDefinition`).
    - `conversation.input.model.options` / `conversation.input.model.pane` — composer mode toggles & popovers.
    - `shell.overlay` — modals / confirmation overlays.
  - **Action Cards (`ctx.actionCards`):** register interactive post-answer action cards (`ActionCardKind`) with schema-validated verbs.

### 3.11 Permissions, Settings, Credentials, Storage, Skills, Shell Env & Cmdline

- **`ctx.permissionPresets`** (`dsh-permission-presets`): `read-only`, `workspace-write`, `danger-full-access` (plus optional `auto`), wrapping `setSandboxMode` (`dsh-sandbox-policy`) and `setApprovalPolicy` (`dsh-user-approval`).
- **`ctx.settings`** (`dsh-settings`): live form projection over volatile `Config` fields (`describe`, `update`, `replace`, `mutate`, `configure({ auto: false })`).
- **`ctx.credentials`** (`dsh-credentials-local`): `resolve`, `describe`, `set`, `unset`, `readRecord`, `modifyRecord`.
- **`ctx.storage.domain` / `ctx.storageDomain`** (`dsh-storage-domain` + `dsh-storage-json`): schema-validated durable KV tables under `$DSH_HOME/storages/` (`defineDomain`, `ctx.storageDomain.open(spec)`).
- **`ctx.skills`** (`dsh-skill` + `dsh-skill-filesystem`): `registerProvider`, project/user/custom skill discovery.
- **`ctx.shellEnv`** (`dsh-shell-env`): `register(contributor)` to inject custom `DSH_*` env vars into model shell executions.
- **`ctx.cmdlineArgs` / `ctx.appReady` / `ctx.appExit`** (`dsh-cmdline`): read CLI flags (`ctx.get('cmdlineArgs')?.get()`), run post-boot hook (`ctx.get('appReady')?.onReady(fn)`), request clean bounded shutdown (`ctx.get('appExit')?.(code)`).

---

## 4. Copy-Paste Minimal Working Smoke-Plugin Blueprint

This blueprint is **zero-dependency** (no bare `@deepseek-ai/*` runtime imports required), so it works identically in **both** modes:
1. **Bundle install mode:** `dsh plugin --profile smoke-test add ./examples/smoke-plugin` (exercises `dsh.bundle`, `engines.dsh`, `pnpm` linking, and profile reconciliation).
2. **Direct `--patch` overlay mode:** `dsh --profile smoke-test --patch ./examples/smoke-plugin/cordis.patch.yml`.

It empirically proves — with **zero API key and zero network calls** — manifest parsing, Cordis activation, `/smoke` slash command registration & execution, `smoke_ping` tool registration + `tools/pre-execute` hook interception + execution, `ctx.systemPrompt.section` assembly, and clean bounded exit.

### File 1: `examples/smoke-plugin/package.json`

```json
{
  "name": "dsh-smoke-plugin",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "./index.js",
  "exports": {
    ".": "./index.js",
    "./package.json": "./package.json"
  },
  "engines": {
    "dsh": ">=0.3.0-rc.0 <0.4.0"
  },
  "dsh": {
    "manifestVersion": 1,
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  }
}
```

### File 2: `examples/smoke-plugin/cordis.patch.yml`

```yaml
- insert:
    - id: smoke-plugin
      name: ./index.js
      config:
        greeting: hello-from-smoke-plugin
```

*(Note: Using `./index.js` works for BOTH `dsh plugin add ./examples/smoke-plugin` AND `--patch ./examples/smoke-plugin/cordis.patch.yml` because `anchorInsertedPluginNames` resolves `./index.js` relative to `cordis.patch.yml` in every layer! Always use forward slash `./`, never `.\`.)*

### File 3: `examples/smoke-plugin/index.js`

```js
export const name = 'smoke-plugin'
export const inject = ['commands', 'tools', 'systemPrompt', 'agents']

export function apply(ctx, config = {}) {
  const greeting = typeof config.greeting === 'string' ? config.greeting : 'hello-from-smoke-plugin'
  let hookSawSmokePing = false

  // 1. Register a slash command (/smoke)
  ctx.commands.register({
    name: 'smoke',
    description: 'Smoke-test slash command',
    input: { hint: '[text]' },
    handler: ({ rawInput }) => ({
      kind: 'success',
      text: `${greeting}:${rawInput.trim() || 'ok'}`,
    }),
  })

  // 2. Register a custom tool using raw ToolDefinition (zero bare imports required)
  ctx.tools.register({
    name: 'smoke_ping',
    host: 'independent',
    description: 'Echo a smoke-test message.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        message: { type: 'string', description: 'Message to echo' },
      },
      required: ['message'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          echo: { type: 'string' },
          greeting: { type: 'string' },
        },
        required: ['echo', 'greeting'],
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      return { echo: String(args.message), greeting }
    },
  })

  // 3. Register a tools/pre-execute waterfall hook
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name === 'smoke_ping') hookSawSmokePing = true
    return next()
  })

  // 4. Register a system prompt section
  ctx.systemPrompt.section({
    name: 'smoke:section',
    order: 5000,
    interpolate: false,
    text: `SMOKE_PLUGIN_ACTIVE:${greeting}`,
  })

  // 5. Optional self-test harness triggered only when --smoke-self-test is passed
  const cliArgs = ctx.get('cmdlineArgs')?.get() ?? []
  if (!cliArgs.includes('--smoke-self-test')) return

  const ready = ctx.get('appReady')
  const exit = ctx.get('appExit')
  if (!ready || !exit) return

  ready.onReady(() => {
    void (async () => {
      let handle
      try {
        const ac = new AbortController()
        const sessionId = `smoke-${Date.now()}`
        handle = await ctx.agents.create({
          sessionId,
          meta: { cwd: process.cwd() },
        })
        const { agent } = handle

        const cmdList = ctx.commands.list(agent).map(c => c.name)
        const cmdExec = await ctx.commands.execute(agent, '/smoke ping', [], ac.signal)
        const toolBatch = await ctx.tools.execute({
          calls: [{
            type: 'tool-call',
            id: 'call-smoke-1',
            name: 'smoke_ping',
            arguments: JSON.stringify({ message: 'pong' }),
          }],
          agent,
          signal: ac.signal,
        })
        const assembly = await ctx.systemPrompt.assemble({
          scope: agent,
          agent,
          session: agent.session,
        })
        const sectionFound = assembly.sections.some(
          s => s.name === 'smoke:section' && s.text.includes(greeting),
        )
        const toolOutcome = toolBatch.results[0]?.result

        const report = {
          ok:
            cmdList.includes('smoke')
            && cmdExec?.result.kind === 'success'
            && cmdExec.result.text === `${greeting}:ping`
            && hookSawSmokePing === true
            && toolOutcome?.isError === false
            && toolOutcome.value?.echo === 'pong'
            && sectionFound === true,
          platform: process.platform,
          node: process.version,
          dshHome: ctx.get('profileContext')?.home,
          commandRegistered: cmdList.includes('smoke'),
          commandResult: cmdExec?.result,
          hookIntercepted: hookSawSmokePing,
          toolResult: toolOutcome?.isError ? toolOutcome.error : toolOutcome?.value,
          promptSectionFound: sectionFound,
        }
        process.stdout.write(`SMOKE_RESULT=${JSON.stringify(report)}\n`)
        await handle.dispose()
        handle = undefined
        exit(report.ok ? 0 : 1)
      } catch (err) {
        if (handle) await handle.dispose().catch(() => {})
        process.stderr.write(`SMOKE_ERROR=${err instanceof Error ? err.stack : String(err)}\n`)
        exit(1)
      }
    })()
  })
}
```

### Verification Commands (Windows & WSL)

```powershell
# 1. Install bundle into an isolated custom profile & verify manifest/layer composition:
.\scripts\dsh-win.ps1 plugin --profile smoke-test add .\examples\smoke-plugin
.\scripts\dsh-win.ps1 smoke-test --dump-config          # Must show "# == dsh-smoke-plugin" & row "id: smoke-plugin"

# 2. Live runtime execution proof (zero API key, zero network):
.\scripts\dsh-win.ps1 smoke-test --smoke-self-test      # Must print SMOKE_RESULT={"ok":true,...} and exit 0

# 3. Direct --patch overlay proof (without installing into profile):
.\scripts\dsh-win.ps1 headless --patch .\examples\smoke-plugin\cordis.patch.yml --dump-config
```

*(Same commands work with `./scripts/dsh-wsl.sh` once WSL2 is enabled.)*

---

## 5. `dsh-swarm` Feasibility, Capability & Gap Matrix

`dsh-swarm` builds a top-quality `/handoff` mode fusing Antigravity's **`grill-me` + `boost` + `teamwork` + `swarm`** via a durable handoff kernel. Below is the verified mapping against `@deepseek-ai/dsh@0.3.0-rc.4`:

| `dsh-swarm` Requirement | Native `dsh@0.3.0-rc.4` Capability | Support Level | Gaps, Constraints & Recommended Kernel Design |
|---|---|---|---|
| **`/handoff` slash command entry & subcommands** (`status`, `pause`, `resume`, `cancel`, `mode`) | `ctx.commands.register({ name: 'handoff', input: { hint, attachments: true }, handler })` | **Native (100%)** | Runs before LLM turn; logs `command/run` + `command/done`; works on Web UI & any command-aware adapter. For `headless` CLI (which does not parse `/slash` interactively), expose a `--handoff` app/patch flag or detect `/handoff` in `agent/pre-step`. |
| **Durable Handoff Kernel state machine** (`GRILL` -> `PLAN/SPLIT` -> `SWARM/EXECUTE` -> `VERIFY` -> `SYNTHESIZE`) | `PluginRecordMap` + `appendPluginRecord(session, 'plugin:dsh-swarm/handoff-state', data)` + `pluginRecordOf(event)` + `ctx.sessionProjections.register(...)` + `ctx.storageDomain.open(...)` | **Native (100%)** | Must use `appendPluginRecord` (sets `ignorable: true`) — raw `session.append()` with unknown types breaks session reload (`dsh-session-persistence/src/storage-contract.ts:75-77`). `wire` view automatically feeds live Web UI widgets! |
| **`grill-me` (interactive ambiguity resolution / structured Q&A)** | `ctx.userQuestions.ask()` / `askTimed()` + `dsh-tool-ask-user` + `dsh-plan-mode` pattern | **Native (Root Only)** | **CRITICAL CONSTRAINT:** `UserQuestionService.assertLiveRoot()` throws `DELEGATED_CALLER` if called by a subagent (`origin === 'subagent'`, `dsh-user-questions/src/index.ts:164-169`). **Design:** run `grill-me` phase strictly on the **root** agent (progressive tool disclosure via `AgentToolRegistry` + phase prompt section); in `headless` where no UI answerer is mounted (`NO_PROVIDER`), skip/auto-resolve or fail cleanly with guidance. |
| **`boost` (dynamic model/reasoning routing by phase & task difficulty for quality + cost efficiency)** | `agent.model.select({ provider, model, reasoningEffort })` + `ctx.subagents.selectModel(childId, ...)` + `startActivation({ agentOptions })` + `ctx.llm.listModels()` | **Native (100%)** | Can route cheap/fast models (`deepseek-flash` / low effort) to mechanical workers & deep reasoning models to architect/verifier/hard tasks, per-step and per-worker! Validate availability via `ctx.llm.resolveCallConfig()` before switching to fail gracefully if user only configured one model. |
| **`teamwork` (shared task DAG, write-scope partitioning, CAS claims)** | `ctx.agentTeams` (`setEnabled(root, true)`, `createTask`, `updateTask`, `listTasks`, `blockedBy`, `writeScopes`) | **Native (95%)** | **Gap 1:** `writeScopes` overlap is advisory warning only (not a hard lock) -> enforce strict per-worker write-scope checks in our plugin via `tools/pre-execute` or `ctx.tools.guard()` on file-mutating tools! **Gap 2:** Task changes do NOT auto-start idle owners -> our handoff kernel MUST listen to `session/event` / `subagent/end` and dispatch ready tasks via `ctx.subagents.sendMessage()` or `startActivation()`. |
| **`swarm` (parallel workers, KV-cache forks, peer messaging, verifier loop)** | `ctx.subagents.startActivation({ provider: 'spawn' \| 'fork', outputSchema, ... })`, `sendMessage`, `resolveName`, `interrupt`, `waitForTreeWork`, `drainDescendants` | **Native (90%)** | **Gap 1:** Default `maxActiveSubagents = 8`, `maxDepth = 1` (volatile settings). Pass explicit `maxDepth` when needed and respect `capacityOf(root)` backpressure queue inside our kernel. **Gap 2:** No built-in pub/sub "shared message board" feed across peers (`send_message` is point-to-point) -> our plugin can add durable `'plugin:dsh-swarm/board-post'` plugin records via `appendPluginRecord()` + `board_post` / `board_read` tools on `AgentToolRegistry` with `@mention` auto-wake via `ctx.subagents.sendMessage()` (or a dedicated `ctx.agents` worker pool; see `docs/antigravity-swarm-analysis.md` §3.2 #1)! |
| **Isolated worker workspaces (Git worktrees)** | `@deepseek-ai/dsh-experimental-worktree` (`ctx.worktrees`: `create`, `enter`, `exit`) | **Optional Bundle** | Not mounted in `dsh-base` by default. `dsh-swarm` should treat `ctx.worktrees` as optional (`ctx.inject(['worktrees'], ...)`) and fall back to strict `tools/pre-execute` disjoint-write-scope guards when worktrees are unavailable or repo is non-git. |
| **Autonomous multi-round continuation & stop-gate verification** | `agent/turn-stopping` (`agent.steer(...)`) + `exec.concludeTurn()` + `ctx.goals` | **Native (100%)** | `agent/turn-stopping` lets the kernel prevent premature stopping until all swarm tasks & verifier checks pass, with a hard round/budget circuit breaker! |
| **Context hygiene (handoff compaction & clean forks)** | `ctx.compaction.compactNow()` / `compactRegion()` + `subagent_fork` (`inheritsParentContext: true`) + `ctx.agents.create({ seed, parentSource })` | **Native (100%)** | Use `spawn` (fresh context + structured handoff brief) for independent workers to cut token cost; use `fork` when workers need parent exploration KV-cache reuse; compact root before final synthesis if context pressure is high. |
| **System prompt & tool shaping per phase** | `ctx.systemPrompt.section({ name, order, text })` + `AgentToolRegistry.set(agent, ...)` + `agent.ctx.tools.restrict(...)` | **Native (100%)** | Dynamically shape each phase's instructions (`GRILL`, `PLAN`, `EXECUTE`, `VERIFY`) and restrict read-only verifier workers from write tools via `agent.ctx.tools.restrict({ deny: [...] })`! |
| **Live Status UI / Progress Dashboard** | Web UI: `dsh.client` + `ctx.slots` (`conversation.input.dock`, `conversation.session.panel.activity.item.content`, `conversation.chat.commandview`) + `SessionProjection` + `@Remote` RPCs | **Native on Web; None on TUI** | **Gap:** No shipped TUI in `0.3.0-rc.4`. Build `dsh-swarm`'s live dashboard as a `dsh.client` Web UI module (dock strip + session activity panel + `/handoff` command view), and emit structured progress events on `session/event` so headless/ACP/SDK clients observe clean transcripts too. |
| **Tool argument rewriting in pre-execute hooks** | `tools/pre-execute` returns `allow \| deny \| cancel \| ask` (arguments are frozen) | **Unsupported (by design)** | Enforce policy via denial + corrective feedback (or `tools/post-execute` result enrichment / `additionalContexts`), never by mutating tool args. |

---

## 6. Windows vs WSL Plugin Authoring Rules

| Concern | Rule for Cross-Platform Plugins (`dsh-swarm` & Smoke Plugin) | Source |
|---|---|---|
| **Patch file paths** | Always use POSIX `./` / `../` in `cordis.patch.yml` (never `.\`) | `dsh-app-boot/src/index.ts:569` |
| **Platform declaration** | Omit `dsh.bundle.platforms` (supports Win, Linux, macOS, WSL). Only set `['win32', 'linux', 'darwin', 'wsl']` if explicitly restricting | `dsh-app-boot/src/bundle-platform.ts:27-35` |
| **Shell tool neutrality** | Never hardcode `bash` or `pwsh` tool names in guards/restrictions; on `win32`, `dsh-base` mounts `tool-pwsh` (disabling `tool-bash`), while on Linux/WSL it mounts `tool-bash` (disabling `tool-pwsh`)! Check tool capabilities or cover both names | `dsh-base/cordis.patch.yml:300-306` |
| **Host declaration on orchestration tools** | Set `host: 'independent'` on swarm/board/handoff tools so they work identically even when an agent targets a remote exec host | `dsh-tools/src/contracts.ts:114-122` |
| **Linked dev checkouts & peers** | Declare `@deepseek-ai/*` runtime APIs in **both** `peerDependencies` and `devDependencies`; install/link with `dsh plugin --profile <name> add ./pkg` (Windows junctions & Linux symlinks are both tracked as `linkedRoots` via `realpathSync.native`) | `dsh-app-boot/src/profile.ts:269-318`, `resolver.ts:234-256` |
| **WSL filesystem placement** | In WSL, keep the runtime and profile directory on native ext4 (`$HOME/.lingshu-swarm-clean/`), not `/mnt/f/...`, to preserve POSIX `0600` modes, symlink speed, and `bwrap`/Landlock compatibility | `dsh-credentials-local/src/index.ts:127-146`, `dsh-sandbox-local/src/index.ts:88-94` |
| **Line endings** | Keep all shell scripts strict LF (`\n`); keep JS/TS/YAML/JSON UTF-8 without BOM | Standard cross-platform hygiene |
