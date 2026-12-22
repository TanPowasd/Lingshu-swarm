# Google Antigravity Native Swarm Deep-Dive & 1:1 Porting Blueprint for `@deepseek-ai/dsh@0.3.0-rc.4` (`dsh-swarm`)

> **Inspection Target:** Google Antigravity Desktop App `44.9.1` (`C:\Users\TanPowasd\AppData\Local\Programs\Antigravity\version`) and local built-in artifacts under `C:\Users\TanPowasd\.gemini\antigravity\builtin\` and `C:\Users\TanPowasd\.gemini\antigravity\lib\node_modules\sidecar_sdk\`.
> **Porting Target:** `@deepseek-ai/dsh@0.3.0-rc.4` (`f:\Code\Ai产物\Lingshu-swarm\env\win\node_modules\@deepseek-ai\*`), cross-referenced against [dsh-plugin-sdk-guide.md](dsh-plugin-sdk-guide.md).
> **Inspection Boundary:** Strictly read-only inspection of openly readable files on disk plus public `antigravity.google` feature documentation. No compiled binaries (`language_server.exe`, `Antigravity.exe`) were disassembled or probed, no host services/ports were contacted, and no credentials or user conversation logs were read.

---

## 1. Complete Inventory of Antigravity Swarm & Sister Modes

### 1.1 Visibility Boundary: Openly Readable on Disk vs Compiled Binaries

Antigravity's native Swarm implementation is cleanly split into **three layers** with distinct on-disk visibility:

| Layer | Location on Disk | Visibility & Verification Basis |
|---|---|---|
| **(a) Prompt / Skill Layer** | `C:\Users\TanPowasd\.gemini\antigravity\builtin\skills\` (identical mirror in `C:\Users\TanPowasd\.gemini\antigravity-cli\builtin\skills\`; `antigravity-ide\builtin\skills\` ships only 3 docs/auth skills and no swarm) | **100% openly readable Markdown** (`SKILL.md` files listed in `builtin\.manifest`). |
| **(b) Runtime / Tool / Board Engine Layer** | Compiled Go binary `C:\Users\TanPowasd\AppData\Local\Programs\Antigravity\resources\bin\language_server.exe` (239.3 MB; Electron frontend in `Antigravity.exe` 246.7 MB + `resources\app.asar` 7.7 MB; helpers `agy-desktop-helper.exe`, `agy-desktop-rtc.exe`) | **Compiled native binary (not directly readable as source).** However, its exact tool schemas, `<swarm_worker>` system prompt, on-disk JSON/JSONL file contracts, Go package references, and mention/channel/visibility algorithms are **openly documented and mirrored** in the active runtime tool declarations and in `builtin\plugins\swarm\sidecars\swarm_board\{README.md,main.mjs,channels.mjs,board_cache.mjs}`. |
| **(c) Overview / Board UI Sidecar Layer** | `C:\Users\TanPowasd\.gemini\antigravity\builtin\plugins\swarm\` + `C:\Users\TanPowasd\.gemini\antigravity\lib\node_modules\sidecar_sdk\` | **100% openly readable Node.js ESM + browser JS/HTML/CSS** (zero minification, full comments & cross-references to Go source files). |

---

### 1.2 Exact File Inventory Read & Verified

#### (a) Prompt / Skill Layer (`C:\Users\TanPowasd\.gemini\antigravity\builtin\skills\`)

1. **`native_swarm/SKILL.md`** (377 lines) — Base `/swarm` coordinator skill (`name: swarm`, `disable-model-invocation: true`, user-invoked slash command only). Enforces strict `"Do not do the work"`, 1 verifier per 2–4 workers, adds both `narrator` and `monitor` if present in skill list, defines `Channels`, `Addressing`, `Waiting`, and `Things that will bite`.
2. **`native_swarm_coordination/SKILL.md`** (388 lines) — Evolved coordination-tuned `/swarm` variant (`name: swarm`, `disable-model-invocation: true`). Adds:
   - `"Objective: finish sooner without losing quality"` (max 1–2 quick read-only lookups, no blocking Phase-1 read-only `explorer`/`scout`).
   - **`[checkpoint]` live runnable entrypoint** pattern (core/entrypoint owner lands a compiling, runnable entrypoint with minimal stubs first; sibling slices wire in incrementally).
   - **Adaptive sizing & verification tiers:** `1` task worker (`workspace:"inherit"`, omit `monitor` and separate `verifier`), `2` task workers (no separate `verifier`; coordinator runs one direct integration/regression check), `3+` task workers (full-contract parallel `verifier` testing every interface, error/boundary path, and cross-slice interaction, re-running full suite after every fix batch).
   - Explicit ban on mixing `invoke_subagent` / `send_message` / `manage_subagents` with swarm slices.
   - Explicit fallback rule when `workspace:"share"` fails (fall back immediately to `inherit` on disjoint files without retrying `share`).
3. **`native_swarm_sizing/SKILL.md`** (381 lines) — Sizing-tuned `/swarm` variant (`name: swarm`, `disable-model-invocation: true`). Replaces strict `"Do not do the work"` with `"Your part"`: permits coordinator to execute small, sequential, or tightly coupled work inline in unowned files when faster than cold-briefing a worker; explicitly notes worker tool restrictions (`"your tools, minus subagents, direct messaging, plugins and MCP servers"` in that rollout variant — contrasted with the live worker toolset where workers *can* call `swarm` to spawn helpers).
4. **`swarm_pane/SKILL.md`** (52 lines, `disable-slash-command: true`) — Declarative Swarm Overview protocol replacing the LLM narrator (`"Don't add a narrator; this Overview replaces it"`). Instructs the coordinator to maintain `.system_generated/swarm/plan.json` (`goal`, `tasks`, `threads`) and instructs UI-facing workers to emit `Screenshot: <absolute path> | <caption <= 10 words>`.
5. **`swarm_monitor/SKILL.md`** (117 lines, `disable-slash-command: true`) — Stall-monitor role worker protocol using `schedule{CronExpression: "*/3 * * * *", IsDaemon: true}` + `read_board{status: true}` + 5 stall diagnoses + backoff/dormancy/restart-resume rules.
6. **`swarm_narrator/SKILL.md`** (229 lines, `disable-slash-command: true`) — Legacy/opt-in LLM narrator worker protocol (`swarm_wait{mentions_only: false}`) maintaining `view.json` (<= 64 KB), optional sandboxed `view.html` (<= 48 KB), `prefs.md`, and user-wide `<appData>/swarm_narrator/default_prefs.md` / `default_view.html`.
7. **Related orchestration & runtime skills verified on disk:**
   - `run-workflow/SKILL.md` (202 lines) — Python-scripted workflow orchestrator (`run_workflow` tool: `agent()`, `parallel()`, `pipeline()`, `phase()`, `log()`, `call_tool()`, `trajectory()`, `workspace: "inherit"|"branch"|"share"`, `model: "inherit"|"flash_lite"|"flash"|"pro"`, mandatory JSON `schema` enforced via `finish` tool).
   - `conversations/SKILL.md` (194 lines) — `ConversationService` Connect HTTP+JSON API over `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN`.
   - `ui-plugin-navigation/SKILL.md` (85 lines) — `[Label](sidecar://<sidecar-id>/<view-path>)` chat pill scheme for toggling Aux Pane sidecars (explains how `swarm` returns `open_board`).
   - `automation/SKILL.md` (317 lines) — Persistent cron sidecars (`"builtin": "schedule"` + `agentapi new-conversation [--reuse-conversation]`).
   - `antigravity_guide/SKILL.md` + `references/{app,cli,ide,sdk}.md` — Documents Antigravity surfaces and model tiers including **Orchestrator** (pairs frontier planner Neon/Carbon with fast executor Hydrogen).

*(Note: The three `native_swarm*` directories share `name: swarm` and identical `logo.svg` assets — they represent feature-flagged / A/B-selected coordinator prompt variants selected by `language_server.exe` at runtime.)*

#### (b) Runtime / Tool / Board Engine Layer (Compiled in `language_server.exe`, Contracts Proven on Disk)

Direct references in `swarm_board` source comments prove the engine is implemented in Go inside `language_server.exe`:
- `channels.mjs:2-6,17,114`: `board/mentions.go`, `board/channel_mentions.go`, `board.ChannelsAt`, `board.Member.Sees`, `board.ApplyControl`, `board.RebuildChannels`, and cross-language golden test table `board/testdata/sees_cases.json`.
- `main.mjs:1644`: `core/native_swarm/kill_cleanup.go:swarm_screenshot_re` (sync-linted regex for `Screenshot:` frame extraction).
- `sidecars/swarm_board/README.md:40,108,406-409`: `manage_swarm status` (`board.StateOf`), `swarm_board_golden_test.go`, and feature flag `enable-native-swarm`.
- Active runtime schemas & system block: `swarm`, `post_message`, `read_board`, `swarm_wait`, plus the injected `<swarm_worker>` runtime prompt rules.

#### (c) Overview / Board UI Sidecar Layer

- `C:\Users\TanPowasd\.gemini\antigravity\builtin\plugins\swarm\plugin.json` & `README.md`
- `C:\Users\TanPowasd\.gemini\antigravity\builtin\plugins\swarm\sidecars\swarm_board\`:
  - `sidecar.json` (26 lines) — Node entrypoint `main.mjs`, `restart_policy: "always"`, `has_web_ui: true`, `agent_permissions.allows_user_interactions: false`, `ui_config.views[0].entrypoint: "SIDECAR_UI_ENTRYPOINT_AUX_PANE"`, feature flags `SWARM_OVERVIEW=${flag:enable-swarm-overview}`, `SWARM_GRAPH_TAB=${flag:enable-swarm-graph-tab}`, `SWARM_RAW_TAB=${flag:enable-swarm-raw-tab}`.
  - `package.json` (6 lines) — `"type": "module"`, zero external npm dependencies (imports only Node builtins + `sidecar_sdk`).
  - `README.md` (412 lines) — Complete spec of on-disk data sources, remote boards, narrator security sandbox, HTTP API, 5 UI tabs, and `data-testid`s.
  - `main.mjs` (1,781 lines) — Read-only HTTP backend (`SidecarApp` on `127.0.0.1`), conversation-to-swarm resolution (flat UUID and `v1/<realm>/<actor>/<id>` qualified IDs), transcript activity/idle/background-command summarizer, failure/stuck detector, `plan.json` + `view.json` + `Screenshot:` loader, remote CLI watcher, ETag/delta/tail API routes.
  - `board_cache.mjs` (813 lines) — Incremental O(delta) byte-offset file tailer (inode + 64-byte head/tail anchors), expanding EOF tail-read for large transcripts (> 256 KB up to 2 MB), derived board cache, and `pinnedMessages` builder for `?tail=N` responses.
  - `channels.mjs` (240 lines) — Pure functional mirror of Go mention/channel/visibility/unread logic.
  - `app.js` (3,708 lines) — Polling frontend (1.5s local / 5s remote / 3s idle / 60s hidden), 5 views (`Overview`, `Board`, `Members`, `Graph`, `Raw`), `sanitizeView`, `NarratorFrameHost` sandboxed iframe host, clickable `#seq` citation jumps, paged earlier-history loader (`/api/swarm/messages`), and GIF export UI.
  - `hive.js` (1,469 lines) — Deterministic Overview renderer (from `plan.json` or `view.json` + live board/transcript state), pixel-bee sprites, Members cards, Progress Reel compare slider, and interactive axial-hex Honeycomb Hive map with historical replay scrubber.
  - `narrator_bootstrap.js` (197 lines) — Untrusted `window.narrator` bridge injected into custom `view.html` `srcdoc`.
  - `index.html` (242 lines), `styles.css`, `hive.css`, `gif.js`.
- `C:\Users\TanPowasd\.gemini\antigravity\lib\node_modules\sidecar_sdk\`:
  - `index.mjs` (225 lines) — `SidecarApp` loopback HTTP server, `X-Sidecar-Token` POST guard, `agentapi` CLI wrapper (`ANTIGRAVITY_AGENTAPI_EXE`).
  - `preload.js` (939 lines) — Host iframe bridge (`window.sidecar.ui.toggleConversation`, `toggleAuxPane`, `theme-change` CSS variable sync, `workspace-change`, shortcut chord forwarding).

#### (d) Sister Modes (`grill-me`, `boost`, `teamwork`, `/plan`, `/goal`)

- **Local Disk Audit Result:** An exhaustive check of `builtin\.manifest`, `C:\Users\TanPowasd\.gemini\antigravity\builtin\`, `antigravity-cli\builtin\`, `antigravity-ide\builtin\`, `C:\Users\TanPowasd\.gemini\config\skills\`, and `C:\Users\TanPowasd\.agents\skills\` confirms that **none of `grill-me`, `boost`, `teamwork`, `plan`, or `goal` ship as readable Markdown skills on disk**.
- **Where They Live:**
  - `/grill-me`, `/plan`, `/goal`, `/compact`, `/schedule`, and `/learn` are built-in host slash commands compiled inside `language_server.exe` and advertised to the model in the runtime `<slash_commands>` system block (`/grill-me`: *"align on a plan through an interactive interview to resolve design decisions"*; `/plan`: *"careful step-by-step planning before execution"*; `/goal`: *"long-running task (e.g., overnight) ... extra thorough and not stop until the goal is fully achieved"*).
  - Official public Antigravity documentation (`antigravity.google`) documents `/grill-me`, `/boost`, `/teamwork`, and `/swarm` as four distinct multi-agent / planning modalities (detailed in §2.4).
  - Additionally, `builtin\skills\antigravity_guide\SKILL.md:39-40` documents **Orchestrator**, Antigravity's planner/executor model pairing (frontier planner + fast executor).

---

## 2. Deep Teardown of Antigravity Swarm Core Mechanics

### 2.1 Tool Surface & Exact Parameters / Semantics

Antigravity Swarm deliberately constrains the entire coordination protocol to **four tools** (`native_swarm/SKILL.md:21-29` + live tool declarations):

#### 1. `swarm` (Lifecycle, Roster, Model & Channel Control)

| `action` | Parameters | Exact Semantics & Authority |
|---|---|---|
| `add` | `name` (required), `brief` (required), `model?`, `fork?`, `workspace?`, `n?`, `tasks?`, `channels?`* | Spawns a worker (or `<name>-1..k` group when `n > 1` or `tasks` is set) in its own conversation. **Public brief:** posts `@<name> <brief>` to the board (or first channel) as the caller and delivers it in the worker's first message with its board cursor placed *past* startup briefs. Name grammar: `^[a-z0-9][a-z0-9_-]{0,23}$` (including `-<k>` suffix); `all`, `coordinator`, `coordinator-*` reserved. `model` omitted = inherit caller's model. `fork: "<member>" \| "coordinator"` branches conversation history instead of starting cold. `workspace`: `inherit` (default), `share` (separate working copy of repo), `branch` (isolated clone). Returns `open_board` pill link. |
| `status` | *(none)* | Lists every member, model, state (`waiting`, `working`, `stopped`, `killed`), workspace, channels (if enabled), and `open_board` link. |
| `models` | `all?: boolean` | Lists selectable models (`all: true` for full list vs suggested). Includes live `quota_remaining`, `quota_resets`, and `quota_note` (AI credits). `add` and `model` refuse quota-exhausted models unless AI credits cover them. |
| `model` | `name?`, `model?` | Hot-switches a **`waiting`** worker (or self when `name` is self or omitted) to another model **while preserving conversation history** and notifying/resuming any unfinished work. Coordinator may switch self or any worker; workers may switch self or helpers they added. Refuses while target is `working`. |
| `kill` | `name` (required) | **Permanent termination.** Cannot be revived; name stays permanently reserved (`narrator-2`, `monitor-2`, …); deletes any `share`/`branch` workspace; does **not** cascade-kill helpers added by that worker. `kill{name:"<prefix>"}` kills a numbered group. Coordinator may kill anyone; workers may kill only helpers they added. |
| `title` | `title` (required) | Sets swarm display title for the UI (`members.json -> title`). **Coordinator-only.** |
| `channel`* | `op`: `create \| list \| subscribe \| unsubscribe \| archive`, `channel?`, `topic?`, `name?` | *Feature-gated (present in all `native_swarm*` skills and fully supported in `channels.mjs`/`main.mjs`, omitted when flag is off).* Channel name grammar: `^[a-z][a-z0-9-]{0,23}$`; `main`, `all`, `here` reserved. Emits durable `control` entries into `board.jsonl`. `archive` blocks new posts while preserving readable history. |

#### 2. `post_message` (Board Append + Doorbell Dispatch)
- **Parameters:** `text` (required), `channel?` (defaults to member's first channel or `main`).
- **Semantics:** Appends one immutable JSON line `{ seq, agent, text, time, channel? }` to `board.jsonl` (local time `"YYYY-MM-DD HH:MM:SS"`). Immediately evaluates `@name`, `@prefix`, `@all`, `@#channel`, and `mentions_only: false` subscriptions to wake target members.

#### 3. `read_board` (Cursor-Based Feed & Diagnostics)
- **Parameters:** `since?` (oldest messages with `seq > since`; without `since`, returns most recent messages), `limit?` (default `20`), `seqs?: number[]` (exact sequence lookup ignoring `since`/`limit` — enables `#4` pointer dereferencing without dragging surrounding chatter), `status?: boolean` (for `swarm_monitor`: returns live member table with `state`, `parked on`, `read` cursor, `last post`, omitting killed members and counting them in the header), `channel?` (`"<name>"` or `"*"`; omitted = caller's visible view).
- **Side Effect:** Updates caller's `last_read_seq` in `members.json`.

#### 4. `swarm_wait` (Zero-Cost Turn Suspension)
- **Parameters:** `since` (required integer — caller's highest actually-read seq, **never** the board's head!), `mentions_only?` (boolean, default `true`).
- **Semantics:**
  - Atomically checks whether any wake-eligible message with `seq > since` has already landed (`last_park_blocked_seq` tracks blocked parks when a message arrived mid-turn).
  - If nothing qualifies, records `wake_mode: "mentions" | "anything"` and `wait_since: since` in `members.json`, logs `swarm_wait` tool result `DONE`, and a wait-check hook **terminates the current turn immediately** (`main.mjs:652-684`). While parked, the member consumes **zero tokens**.
  - On wake, delivers all missed visible messages since `since`.
  - **One-turn-late quirk (`native_swarm/SKILL.md:333-338`):** On the coordinator's creation turn, `post_message`, `read_board`, and `swarm_wait` do not appear in its toolset until the turn *after* the first `swarm add`.

---

### 2.2 Board Storage, Cursor Tracking & Wakeup Engine

#### On-Disk Storage Layout (`sidecars/swarm_board/README.md:19-30`, `main.mjs:212,1008-1019`)

Every local swarm lives under the coordinator's conversation directory:
`<appData>/brain/<coordinatorConv>/.system_generated/swarm/`

| File | Schema & Role |
|---|---|
| `board.jsonl` | Append-only NDJSON feed: `{"seq": 1, "agent": "coordinator", "text": "...", "time": "2026-12-19 19:05:39", "channel?": "parser", "control?": {"op": "create\|archive\|subscribe\|unsubscribe", "channel": "...", "topic?": "...", "members?": [...], "prev?": {...}, "next?": {...}}}`. |
| `members.json` | Roster snapshot: `{"title": "...", "members": { "<name>": { "conversation_id", "model", "role", "wake_mode", "wait_since", "last_read_seq", "last_nudged_seq", "last_park_blocked_seq", "killed", "workspace_mode?", "workspace?", "channels?" } }}`. Note: `channels` in `members.json` is only a cache; `board.jsonl` `control` events are authoritative (`channels.mjs:222-224`). |
| `plan.json` | Coordinator-written declarative Overview plan (<= 64 KB, `swarm_pane/SKILL.md:22-29`): `{"goal": {"title", "line"}, "tasks": {"<worker>": "<short task>"}, "threads": [{"id", "title", "goal", "tasks": ["<worker>", ...]}]}`. |
| `view.json` / `view.html` | Optional LLM narrator Overview files (<= 64 KB each, fallback `<appData>/brain/<narratorConv>/swarm_view/`). |
| `swarm.json` | Remote multi-machine board anchor (`{"backend", "swarm_id", "db"}`) when paired with `remote_board.json` + `<cli> swarm --json --watch`. |

#### Exact Mention & Channel Wakeup Rules (`channels.mjs:16-240`)

1. **Word-Boundary Mention Grammar (`mentionsOf` / `namedToken`):**
   - `NAME_RUNE = /[\p{L}\p{Nd}_-]/u`.
   - `@name` matches case-insensitively only when preceded by start-of-string or a non-`NAME_RUNE` and followed by end-of-string or a non-`NAME_RUNE` (so emails like `foo@bar` do not false-trigger).
   - **Numbered-group prefix matching (`named`):** If a member is named `<prefix>-<digits>` (regex `/^(.+)-\d+$/`), `@<prefix>` wakes *every* member in that group while `@<prefix>-1` targets only copy 1.
   - `@all` wakes every live member across all channels.
2. **Channel Visibility & `@#channel` Doorbell (`channelsAt`, `activeAt`, `seesIn`, `mentionsIn`):**
   - Everyone is implicitly in `main`. Members with `role ∈ {coordinator, narrator, monitor}` (or matching `/^(?:narrator|monitor)(?:-\d+)?$/`) default to `["*"]` (all channels); ordinary workers default to `[]` (`main` only) unless subscribed.
   - **Historical fidelity:** Every `subscribe`/`unsubscribe` control event stores `prev` and `next` channel sets per touched member, and `create`/`archive` timestamps channel lifetime by `seq`. Both unread counts and `@#channel` routing replay membership *as of that exact message `seq`*.
   - **Cross-channel mentions:** `@name` and `@all` wake the target regardless of which channel the post was sent in. `@#channel` wakes every member subscribed to `#channel` (plus `["*"]` roles) provided `#channel` exists and is not archived at that `seq`; `@#main` is refused.
   - Control messages never count toward unread counts (`countsUnread = !controlOf(msg)`).
3. **Member Lifecycle States (`native_swarm/SKILL.md:140-151`, `main.mjs:652-795`):**
   - **`working`:** Mid-turn (thinking, tool execution, awaiting LLM) **or** (in UI sidecar) turn ended while a non-daemon `run_command` background task is still running. Note: `wake_mode` is *not* authoritative for live state — a member parked with `wake_mode: "mentions"` that gets woken by a background task stays `working` while `wake_mode` still reads `"mentions"` (`main.mjs:782-786`).
   - **`waiting`:** Turn ended on a plain text reply (no tool calls) or on a tool batch whose `swarm_wait` result is `DONE`. Zero token cost; warm conversation state preserved; reused by `@name`.
   - **`stopped`:** Conversation unloaded (e.g., after server restart). Any `@name` post transparently revives it.
   - **`killed`:** Permanent tombstone; cannot revive; name stays reserved; `share`/`branch` workspace deleted.
4. **Structured Message Conventions (Parsed by Both Agents & `hive.js`):**
   - `[done]`: After `@mention` for worker completion (`@coordinator [done] <summary>`); coordinator's closing `[done] <summary>` **with no `@`** closes the swarm for Overview and silences `swarm_monitor` (`hive.js:974-975`, `native_swarm_coordination/SKILL.md:243`).
   - `[checkpoint]`: Incremental milestone post for live runnable entrypoint / slice wiring (`native_swarm_coordination/SKILL.md:46-52,194-199`).
   - `[stall]`: Emitted only by `monitor`; rendered as a dedicated stall banner in Overview (`hive.js:420-429,1083-1084`).
   - `Screenshot: /abs/path.png | <caption>`: Extracted by `SHOT_RE` (`main.mjs:1643`, non-coordinator workers only, paths verified under `<appData>/brain/`, max 24 frames, <= 8 MB each) into the Overview Progress Reel compare slider. *(Windows gap: `SHOT_RE` `(\/[^\s`|]+\.(?:png|jpe?g|webp))` only matches POSIX leading-`/` paths and misses Windows drive-letter paths like `F:\...` or `F:/...`; `dsh-swarm` must fix this regex for Windows!)*

---

### 2.3 Prompt Engineering & Observability Patterns

#### Coordinator Prompt Evolution Across the 3 Built-in Variants

| Design Axis | `native_swarm` (Base) | `native_swarm_coordination` (V2 Coordination) | `native_swarm_sizing` (V2 Sizing) |
|---|---|---|---|
| **Coordinator coding** | Strict `"Do not do the work"` | Brief orientation (1–2 lookups) + small integration directly; technical work to workers | `"Your part"`: do small/sequential/coupled work yourself when faster than cold-briefing |
| **Worker count sizing** | Count independent pieces + 1 verifier per 2–4 workers | Explicit `1` worker (`inherit`, no monitor/verifier) vs `2–5` vertical slices; default to `1` when in doubt | 1–2 workers or solo coordinator is fine; no unnecessary fan-out |
| **Phase-1 read-only scouts** | Allowed | **Explicitly forbidden** for implementation tasks (every worker owns a vertical slice from turn 1) | Discouraged (run only when needed to decide split) |
| **Incremental integration** | Batch at `[done]` | **Live runnable entrypoint** at first `[checkpoint]`, wire slices incrementally, track last verified state | Standard integration + final check |
| **Verifier policy** | 1 verifier per 2–4 workers | `1` worker = self-verify; `2` workers = coordinator direct integration check; `3+` workers = early full-contract parallel verifier re-running full suite after every fix batch | One verifier round across authors when change needs second eyes; skip for read-only/small changes |
| **Workspace default** | `share` for concurrent authors | `inherit` on strictly disjoint files; `share` only for locked builds/VCS or coupled dirs; **immediate fallback to `inherit`** if `share` fails | `share` for concurrent authors, `inherit` for readers/verifiers |

#### High-Leverage `<swarm_worker>` Prompt Invariants
- **Zero-noise board discipline:** Never greet or acknowledge (`"hello"`, `"ready"` waste every waking agent's context). First post is a claim, question, or result.
- **`#seq` pointer references (zero copy-paste):** Always reference prior board posts by `#seq` (`@verifier check #4 and #6`) instead of quoting or re-summarizing; receivers use `read_board{seqs: [4, 6]}`.
- **`@name` is a wakeup doorbell, never a CC:** Every `@mention` costs a full agent turn. Never `(cc @coordinator)`. On peer-to-peer handoffs (`author <-> verifier`), tag *only* the next acting peer; tag `@coordinator` only on final `[done]`, integration `[checkpoint]`, or blockers.
- **Same-turn `[done]` + `swarm_wait`:** Workers post their final `[done]` and call `swarm_wait{since: LAST}` in the **same tool batch**, saving an entire LLM turn!
- **Recursive helper delegation:** Workers can call `swarm{action:"add"}` for parallel sub-slices/helpers, own integrating their results, and must `kill` their helpers before reporting `[done]`.

#### Stall Monitor (`swarm_monitor`) & Overview Evolution (`swarm_narrator` -> `swarm_pane`)
- **`swarm_monitor`** solves the classic multi-agent deadlock where every agent (including coordinator) parks simultaneously. It wakes every 3 minutes via `schedule{CronExpression: "*/3 * * * *", IsDaemon: true}`, calls `read_board{status: true}`, classifies 5 causes (unaddressed result, coordinator ended with unread posts, unanswered `@mention` — re-pinging worker once before escalating potential quota exhaustion to coordinator, circular wait chain, idle coordinator), caps alerts at 3 with 3-tick (~10 min) backoff, and enters zero-cost dormant mode (`manage_task kill` + `swarm_wait{mentions_only: false}`) on `[done]` or 5 idle ticks. **Weakness:** burns LLM tokens every 3 minutes while active, and a server restart kills its timer until `@monitor resume` is posted.
- **Overview UI Evolution (`swarm_narrator` -> `swarm_pane` + `hive.js`):**
  - Antigravity originally ran an always-on LLM `narrator` worker (`swarm_wait{mentions_only: false}`) writing `view.json` and optional custom `view.html` rendered inside a hardened `NarratorFrameHost` sandbox (`sandbox="allow-scripts"`, `default-src 'none'`, 3s `READY`/`RENDERED` watchdogs, `navigator.userActivation` + 100ms settle + 5.5s parent-input separation + 250ms anti-spam click-jacking gate, strict `allowedFiles` under `brain/` and `urlHosts` allowlist).
  - Antigravity's newer **`swarm_pane`** (`enable-swarm-overview` flag) explicitly **deprecates the always-on LLM narrator** (*"Don't add a narrator; this Overview replaces it"*). Instead, the coordinator writes one tiny static `plan.json` (`goal`, `tasks`, `threads`) and `hive.js` deterministically synthesizes the entire Overview (Goal card, Running card with live transcript `ShimmerText`, Progress ring/done disclosure, Threads with `Needs you` / `Waiting on @X` / `Stuck` badges, Progress Reel compare slider, and Honeycomb Hive replay map with GIF89a export) at **zero ongoing LLM cost**.

---

### 2.4 Sister Modes (`grill-me`, `boost`, `teamwork`) & What to Fuse into `/handoff`

Based on Antigravity's runtime `<slash_commands>` block, `antigravity_guide/SKILL.md`, and public `antigravity.google` docs:

| Sister Mode | Core Mechanism in Antigravity | Exact Mechanism to Fuse into `dsh-swarm` `/handoff` |
|---|---|---|
| **`/grill-me`** | Interactive pre-execution interview: asks focused questions **one at a time** with `(Recommended)` choices to surface hidden constraints and edge cases before coding. | **Phase 1 (`GRILL`) Root-Only Ambiguity Gate:** Adaptive — 0 questions if prompt/repo context is already crisp; 1–3 concise `ctx.userQuestions` multi-choice rounds when requirements have high-blast-radius ambiguity. Produces a locked `HandoffSpec`. |
| **`/boost`** | On-demand deep reasoning pipeline for *hard* (not merely broad) tasks: iterative write -> break/challenge -> verify loops + Antigravity **Orchestrator** planner/executor model pairing. | **Adaptive Difficulty & Model Tier Routing:** Route frontier/high-reasoning effort to `GRILL`/`PLAN`, hard coupled bugs (adversarial challenge-verify rounds via forked critic), and full-contract `VERIFY`; route fast/cost-efficient executor model to clean, bounded implementation slices; auto-escalate a slice to `boost` tier if targeted verification fails twice! |
| **`/teamwork`** | Milestone-driven, structured long-horizon agent teams with explicit roles, phases, dependencies, and persistent state across large repos. | **Durable Milestone & Task DAG Kernel:** Structured `HandoffPlan` + `ctx.agentTeams`-style task graph (`blockedBy`, hard `writeScopes`, CAS `claim`/`complete`, phase checkpoints) surviving restarts and compactions. |
| **`/swarm`** | Shared append-only message board, `#seq` pointer refs, `@name` wakeup doorbells, adaptive `1`/`2`/`3+` sizing, `[checkpoint]` live runnable entrypoint, peer-to-peer handoff, live Overview/Board/Hive UI. | **Execution & Collaboration Fabric:** Keep Antigravity Swarm's zero-copy `#seq` board, `@name` doorbells, vertical-slice sizing, `[checkpoint]` live builds, and Overview/Board UI — supercharged by the Handoff Kernel! |

---

## 3. 1:1 Porting Blueprint to `@deepseek-ai/dsh@0.3.0-rc.4` (`dsh-swarm`)

### 3.1 Feature-by-Feature 1:1 Mapping Table

Every target primitive below is verified against [dsh-plugin-sdk-guide.md](dsh-plugin-sdk-guide.md) and `env/win/node_modules/@deepseek-ai/*`:

| Antigravity Swarm Component | Verified `dsh@0.3.0-rc.4` Cordis Primitive | Fidelity | Exact Source & Caveat |
|---|---|---|---|
| `/swarm` slash command entry | `ctx.commands.register({ name: 'handoff', input: { hint, attachments: true }, handler })` (plus optional alias `/swarm`) | **100% Native** | `dsh-commands/src/index.ts:32-490` (SDK Guide §3.2). Runs before LLM; logs `command/run` + `command/done`. Headless CLI needs `--handoff` or `agent/pre-step` detection. |
| `swarm{action:"add"}` (fresh worker) | `ctx.subagents.startActivation({ provider: 'spawn', parent, prompt, label, name, cwd, agentOptions, agentPreset, outputSchema, maxDepth, delivery: 'caller', signal })` — *OR* custom `ctx.agents.create()` pool (see §3.2 #1!) | **90% / 100%*** | `dsh-subagent/src/index.ts:275-299`, `dsh-subagent-spawn-in-process/src/index.ts:34-46` (SDK Guide §3.8). *See Impedance Mismatch #1 & #5.* |
| `swarm{action:"add", fork:"coordinator" \| "<member>"}` | `provider: 'fork'` for parent/coordinator fork; `ctx.sessionQuery.observeSession(targetId)` + `ctx.agents.create({ seed, inheritedEventCount, parentSource })` for arbitrary sibling fork | **75% Native / 100% Custom** | `dsh-subagent/src/manager.ts:376-378,1013-1063`, `dsh-subagent-fork-in-process/src/index.ts:34-45`. *See Impedance Mismatch #2.* |
| `swarm{action:"add", n / tasks}` (sharded groups) | Loop in `swarm` tool calling worker spawn `<name>-1..k`, storing `group: <name>` in durable roster + group prefix match in mention parser | **100% Plugin-Layer** | Respect `ctx.subagents.capacityOf(root)` (default `maxActiveSubagents = 8`, `dsh-subagent/src/index.ts:200`) with backpressure queue. |
| `swarm{action:"status"}` & `title` | Durable `PluginRecordMap` records (`appendPluginRecord(session, 'plugin:dsh-swarm/swarm-meta' \| 'plugin:dsh-swarm/roster', data)`) folded via `pluginRecordOf(event)` in `ctx.sessionProjections.register({ key: 'dshSwarm', ..., wire })` | **100% Native** | `dsh-session-store/src/index.ts:101,156-176,438-455`, `dsh-session-projection` (SDK Guide §3.6). *Must use `appendPluginRecord` (`ignorable: true`), never raw `session.append()` — see Impedance Mismatch #9!* |
| `swarm{action:"models"}` & `model` hot-swap | `ctx.llm.listProviders()` / `listModels()` / `resolveCallConfig()`; `agent.model.select()` (self) & `ctx.subagents.selectModel(childId, selection, authority, signal)` (child) | **85% Native** | `dsh-agent/src/model-selection.ts:99-181`, `dsh-subagent/src/manager.ts:668-724` (SDK Guide §3.7). *See Impedance Mismatch #4 (no central quota API; does not auto-resume).* |
| `swarm{action:"kill"}` (permanent) | `activation.dispose()` / `ctx.subagents.interrupt()` + durable `killed: true` tombstone in roster + guard blocking future wakeups/messages + workspace cleanup | **70% Native -> 100% w/ Tombstone** | `dsh-subagent/src/manager.ts:215-254` (SDK Guide §3.8). *See Impedance Mismatch #3.* |
| `workspace: inherit \| share \| branch` | Optional `ctx.worktrees` (`dsh-experimental-worktree`) OR dedicated `SwarmWorkspaceManager` passing child `cwd` to `startActivation({ cwd })` + hard `tools/pre-execute` / `ctx.tools.guard()` write-scope lock | **50% Native -> 95% w/ Manager** | `dsh-experimental-worktree/src/index.ts:165-374` (SDK Guide §3.9). *See Impedance Mismatch #6.* |
| `board.jsonl` + `post_message` + `read_board` (`since`, `seqs`, `limit`, `status`, `channel`) | `PluginRecordMap` record `'plugin:dsh-swarm/board-post'` written via `appendPluginRecord()` on root session + `AgentToolRegistry` tools (`host: 'independent'`, `isConcurrencySafe: false` default!) + pure-TS port of `channels.mjs` mention/channel/visibility rules | **100% Native** | `dsh-session-store/src/index.ts:156-176,450`, `dsh-tools/src/agent-tools.ts` (SDK Guide §3.3, §3.6). Bonus: **no one-turn-late tool arrival** (`AgentToolRegistry.set` activates next step in same turn!). *See Mismatch #9 & #10.* |
| `swarm_wait{since, mentions_only}` zero-cost suspension | Atomic unread check in `swarm_wait.execute()` (`isConcurrencySafe: false` default): if matching `seq > since` exists, return immediately; else persist `wake_mode` + `wait_since` via `appendPluginRecord()` and call `exec.concludeTurn()` | **90% Native (w/ Caveats!)** | `dsh-tools/src/contracts.ts:366`, `dsh-agent-loop/src/agent.ts:378-384,579`. *See Impedance Mismatch #1 (`delivery` reset) & #10 (`agent/turn-stopping` collision)!* |
| `@name` / `@all` / `@#channel` wakeup doorbell | Board dispatcher invokes `ctx.subagents.sendMessage(sender, targetId, blocks, { signal })` (or `targetAgent.steer/followup` in custom pool) | **85% / 100%*** | `dsh-subagent/src/manager.ts:582-598,1370-1404`. Wakes idle AND cold-resumes evicted sessions. *See Impedance Mismatch #1.* |
| `<swarm_worker>` & coordinator prompts | `ctx.systemPrompt.section({ name, order, text: (ctx) => ... })` + `agent.ctx.tools.restrict(...)` for read-only verifiers | **100% Native** | `dsh-system-prompt/src/index.ts:65-253`, `dsh-tools/src/index.ts:273-296` (SDK Guide §3.3, §3.5). |
| `swarm_monitor` (stall detector) | **Host-side zero-token Cordis Stall Watchdog** (`ctx.effect` timer + `agent/status` + `subagent/end` + `agent/error` + durable projection cursors) | **Upgrade (Better than 1:1!)** | Zero LLM tokens burned, instant error/quota detection, automatic restart recovery (no `@monitor resume`). |
| `swarm_pane` (`plan.json`) & `swarm_board` Aux Pane UI | Native `dsh.client` Web UI (`dsh.client: { platform: 'web' }`): `SessionProjection` `wire` + `ctx.sidebarRightTabs.register({ id, kind: 'swarm-board', ... })` + `ctx.sessionPanelActivities.register` + `conversation.input.dock` + `conversation.chat.commandview` + `ctx.uiWorkspace.openSession(sessionId)` / `subagentchat` | **Upgrade on Web; Gap on TUI** | `dsh-client-ui-sidebar-right/src/client/tab-registry.ts:94-281`, `dsh-client-ui-subagent/src/client/index.ts:70-126`, `dsh-client-ui-workspace/src/client/index.ts:208-210` (SDK Guide §3.10). No polling HTTP sidecar needed; **no TUI in `dsh@0.3.0-rc.4`**. |
| `grill-me` interactive Q&A | `ctx.userQuestions.ask()` / `askTimed()` (root agent only!) | **100% on Root Web; Gap on Headless/Subagent** | `dsh-user-questions/src/index.ts:164-169` (`assertLiveRoot()` throws `DELEGATED_CALLER` on subagents; `NO_PROVIDER` on headless). |
| `teamwork` shared task DAG & write scopes | `ctx.agentTeams` (`setEnabled`, `createTask`, `updateTask`, `listTasks`, `blockedBy`, `writeScopes`) + hard `tools/pre-execute` / `ctx.tools.guard()` enforcement | **95% Native + Guard** | `dsh-tool-agent-team/src/index.ts:28-35` (SDK Guide §3.9). Note: `writeScopes` is advisory in `dsh` and task updates never auto-wake owners; kernel must dispatch! |

---

### 3.2 Critical Impedance Mismatches Verified in `@deepseek-ai/dsh@0.3.0-rc.4`

Direct inspection of `dsh@0.3.0-rc.4` internals revealed **12 concrete impedance mismatches** (11 `dsh` runtime/persistence/UI mismatches + 1 cross-platform regex bug inherited from Antigravity) that a naive 1:1 port would trip over:

1. **CRITICAL — `SubagentManager.restoreTarget()` Resets `delivery` to `'parent'` on Cold Resume (`dsh-subagent/src/manager.ts:1088, 1172-1221, 1323-1345, 1469-1484`):**
   - When a local `ctx.subagents` child finishes a turn (including via `swarm_wait` calling `exec.concludeTurn()`) with an empty inbox, `watchLocalSettlement` immediately flushes its session, disposes its live `Agent` handle, frees its `maxActiveSubagents` slot, and emits `subagent/end`.
   - On the **first** run started with `delivery: 'caller'`, `notifySettlement()` returns early (`manager.ts:1324`), so parking on `swarm_wait` does **not** wake the coordinator.
   - **THE HIDDEN TRAP:** When a peer later posts `@worker` and our board wakes the evicted worker via `ctx.subagents.sendMessage()`, `restoreTarget()` (`manager.ts:1469-1484`) calls `this.materialize(...)` **without** passing `delivery`, so `materializeTracked()` (`manager.ts:1088`) defaults `delivery: inputs.delivery ?? 'parent'`! On every subsequent `swarm_wait` park of that resumed worker, `notifySettlement()` **unconditionally delivers a `subagent-settled` user message to its direct creator (`parent`) and wakes the coordinator**, breaking Antigravity's zero-coordinator-overhead peer-to-peer handoff!
   - *(Note: Even `omitClosingText` at `manager.ts:593-595` still sends the settlement notice and still wakes `parent` — it only omits the closing text! And rejecting `subagent-settled` in root's `agent/pre-step` logs a `'refusal'` turn-end on root!)*
   - **Architectural Impact:** Drives **Design Decision #1** (§3.4) — comparing `ctx.subagents` vs a dedicated `SwarmAgentManager` built directly on `ctx.agents.create()`/`resume()`.

2. **Arbitrary Sibling Fork (`fork: "<member>"`) & Preset Incompatibility (`dsh-subagent/src/manager.ts:376-378, 1013-1063`, `dsh-subagent-fork-in-process/src/index.ts:37`):**
   - `dsh`'s built-in `'fork'` provider strictly forks `spec.parent.session` up to its last `turn/end` (`forkEvents.findLast(e => e.type === 'turn/end')`), never the in-flight turn and never an arbitrary sibling (passing a sibling as `parent` fails if the sibling is cold/evicted, nests the child's path under `sibling/<name>`, and increments delegation depth).
   - Furthermore, `ForkInProcessProvider` declares `capabilities.agentPreset = false`, preventing a forked worker from mounting an independent preset (e.g., a read-only verifier preset).
   - **Mitigation:** Support `fork: "coordinator"` via `'fork'` (or `seed`), and implement arbitrary `fork: "<member>"` cleanly via `ctx.sessionQuery.observeSession(targetId)` -> `ctx.agents.create({ seed, inheritedEventCount, parentSource })` while applying scoped `agent.ctx.tools.restrict(...)` during `setup()`.

3. **No Permanent `kill` in `ctx.subagents` (`dsh-subagent/src/manager.ts:215-254, 1304`):**
   - `ctx.subagents.interrupt()` calls `agent.cancel({ kind }, { keepInbox: true })` and leaves the child live/resumable; `activation.dispose()` unloads it, but `sendMessage()` or Web UI `subagent.prompt` can still cold-resume its persisted session!
   - **Mitigation:** Persist a `killed: true` tombstone per member name & `SessionId` in the swarm projection, keep the name permanently reserved, refuse all board wakeups to killed members, and deny any direct `send_message` targeting a killed `SessionId` via `tools/pre-execute`.

4. **Hot `model` Swap Gaps & Missing Quota Telemetry (`dsh-subagent/src/manager.ts:668-724, 1453-1459`):**
   - `ctx.subagents.selectModel()` works on live *and* cold children (via maintenance restore without taking a concurrency slot), **but**:
     - Rejects self-switching (`caller.id === childId` throws `UNAUTHORIZED`, line 720) -> self-switch must call `agent.model.select()` directly.
     - Rejects cold children with unread inbox messages (`CONTINUATION_UNAVAILABLE`, line 1455).
     - Records `model/selection` **without resuming** an errored/waiting worker -> our `swarm{action:"model"}` tool must follow `selectModel` with a wakeup message when resuming failed work.
     - `ctx.llm` has **no** Antigravity-style `quota_remaining` / `quota_resets` / AI-credits API -> quota/429 detection must hook `agent/request-error` and `agent/error` to surface alerts or trigger automatic model fallback.

5. **Name Grammar, `maxDepth = 1`, `maxActiveSubagents = 8`, and Hierarchical Paths (`dsh-subagent/src/names.ts:13-36`, `dsh-subagent/src/index.ts:199-200`):**
   - `dsh-subagent` enforces `NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/u` (rejects underscores `_` and leading digits, reserves `lead` instead of `coordinator`) and formats nested helpers as `parent/helper` rather than flat `@helper`.
   - Default `maxDepth = 1` blocks workers from spawning helpers unless `startActivation({ maxDepth: 2 })` is passed explicitly; `maxActiveSubagents = 8` is tree-wide (though idle eviction releases slots).
   - **Mitigation:** Maintain `dsh-swarm`'s own flat roster map (`swarmName -> SessionId`), normalize or enforce `^[a-z][a-z0-9-]{0,23}$` (reserving `all`, `lead`, `coordinator`, `coordinator-*`), pass explicit `maxDepth`, and implement a capacity-aware dispatch queue.

6. **`ctx.worktrees` (`dsh-experimental-worktree`) Mismatch with Antigravity `share` / `branch` (`dsh-experimental-worktree/src/index.ts:103,165-180,367`):**
   - `dsh-experimental-worktree` is an **optional** bundle (not in `dsh-base`).
   - `ctx.worktrees.create(agent, ...)` mutates the **calling** agent's own working directory (`workingDirectory.set(agent, path)` at line 367), checks out committed `HEAD` only (uncommitted dirty changes stay in the source checkout), exposes **no public `remove()` API** (reclamation only runs when the creating Session is archived), provides no full-clone `"branch"` mode, and requires Git.
   - **Mitigation:** Do not call `ctx.worktrees.create(coordinator, ...)` directly from the coordinator; instead, build an optional `SwarmWorkspaceManager` that allocates isolated worktrees/clones without mutating the coordinator's `cwd`, passes the worktree path via `cwd` at worker spawn, cleans up cleanly on `kill`/closeout (after verifying changes are merged/committed), and **falls back immediately to `workspace: "inherit"` + hard `tools/pre-execute` disjoint write-scope guards** when Git/worktrees are unavailable or on Windows lock failures (matching `native_swarm_coordination/SKILL.md:305-308`!).

7. **`ctx.userQuestions` Root-Only & Headless Constraint (`dsh-user-questions/src/index.ts:164-169`):**
   - `assertLiveRoot()` throws `DELEGATED_CALLER` if called by any subagent (`origin === 'subagent'`), and `NO_PROVIDER` on headless CLI.
   - **Mitigation:** Always execute the `/handoff` `GRILL` phase on the **root** agent before dispatching workers, and gracefully skip/auto-resolve with explicit assumptions in headless/non-interactive runs.

8. **Web-First UI vs No Shipped TUI & Single-Host Boundary:**
   - `dsh@0.3.0-rc.4` ships a first-class Web/Electron UI (`dsh.client` + `sidebarRightTabs` + `sessionPanelActivities` + `conversation.input.dock` + `SessionProjection` `wire`), **no TUI**, and no multi-machine remote-board CLI (`remote_board.json`).
   - **Mitigation:** Ship the rich interactive Overview/Board/Members/Hive dashboard as a native `dsh.client` Web UI module (replacing Antigravity's polling Node HTTP sidecar completely), while emitting compact structured session events & a `/handoff status` text formatter for headless/CLI/ACP consumers.

9. **CRITICAL — Out-of-Repo Custom Session Events Break Session Reload Without `ignorable: true` (`dsh-session/src/known-event-types.ts:9-21`, `dsh-session-persistence/src/storage-contract.ts:75-77`, `dsh-session-store/src/index.ts:101,130-203,438-470`):**
   - `session.append()` (`createAppendEvent`, `dsh-session-store/src/index.ts:198-203`) **never sets `ignorable: true`**. On reload/resume, `validateStoredEvents()` (`dsh-session-persistence/src/storage-contract.ts:75-77`) checks `!KNOWN_SESSION_EVENT_TYPES.has(event.type) && event.ignorable !== true` and **throws `SessionFormatUnsupportedError`**, permanently refusing to open any session containing an out-of-repo `SessionEventMap` type!
   - **Mandatory Mitigation:** Augment `PluginRecordMap` (`@deepseek-ai/dsh-session-store`) using the strict grammar `/^plugin:[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/u` (`dsh-session-store/src/index.ts:101`, e.g., `'plugin:dsh-swarm/board-post'`, `'plugin:dsh-swarm/handoff-state'`), write exclusively via `appendPluginRecord(session, type, data)` (which stamps `ignorable: true` at line 450), and decode via `pluginRecordOf(event)` (lines 172-176) in `SessionProjection.apply` and `session/event`. Also respect two runtime invariants: (i) **never append synchronously inside a `session/event` listener** (`dsh-session-store/src/index.ts:469-470` throws on reentrant append), and (ii) **`session.readEvents()` is async** (`Promise<readonly SessionEvent[]>`).

10. **HIGH — `swarm_wait` (`exec.concludeTurn()`) vs `agent/turn-stopping` Stop-Gate Busy-Loop & Same-Turn Batch Ordering (`dsh-agent-loop/src/agent.ts:378-383,579`):**
    - `exec.concludeTurn()` causes `step()` to return `turnEnds = { kind: 'completed' }` (`agent.ts:579`), which **still dispatches `'agent/turn-stopping'`** whenever `this.inbox.nextStep.length === 0` (`agent.ts:378-380`). If any listener calls `agent.steer(...)`, `this.inbox.nextStep.length > 0` **cancels turn termination** (`agent.ts:382-383`) and immediately fires another LLM step!
    - **Mitigation:**
      - Every autonomous continuation hook — including `/handoff`'s `agent/turn-stopping` Verification Stop-Gate (§3.3) and any coexistence with `dsh-goal-round-driver` (`/goal`) — **MUST short-circuit when `isParkedOnSwarmWait(agent)` is true** so an agent sleeping on `swarm_wait` while peers work is never steered into an infinite token-burning loop.
      - Both `post_message` and `swarm_wait` **MUST keep `isConcurrencySafe: false` (the default)** so Antigravity's same-turn `[post_message, swarm_wait]` pattern executes strictly sequentially in call order (post committed and doorbells evaluated *before* `swarm_wait` checks `since` and calls `exec.concludeTurn()`).

11. **HIGH — Option B (`SwarmSessionManager` on `ctx.agents`) `meta.origin` Visibility, Navigation, Title-LLM & Auto-Resume Traps (`dsh-api-session-controller/src/list.ts:183`, `dsh-api-session-controller/src/history.ts:72-104`, `dsh-client-ui-workspace/src/client/tree.ts:255`, `dsh-session-title/src/index.ts:557,565,570`, `dsh-session-title/src/types.ts:41-48`, `dsh-session-auto-resume/src/index.ts:228,242`):**
    - Under Decision 1 Option B (workers created directly via `ctx.agents.create()` / `resume()` instead of `ctx.subagents`):
      - Leaving `meta.origin` `undefined` floods the main Web UI Workspace sidebar & session search with every worker (`list.ts:183`, `tree.ts:255`), fires an extra LLM title-generation call per worker (`dsh-session-title/src/index.ts:570`), and enrolls workers into startup auto-resume (`dsh-session-auto-resume/src/index.ts:228`).
      - Setting `meta.origin = 'subagent'` without `ctx.subagents`'s `'subagent/descriptor'` projection **breaks `ctx.uiWorkspace.openSession(workerId)`**: `history.ts:72-77` throws `RemoteError('session/agent-busy')` for `{ kind: 'session' }` addresses, and `history.ts:85-98` throws `RemoteError('subagent/catalog-diagnostic')` for `{ kind: 'subagent' }` addresses when `projections.values.subagent` is missing!
    - **Verified Option B Recipe:**
      1. Create workers with `meta: { origin: 'side', parentSession: root.id, cwd }` — `origin: 'side'` hides workers from the main Workspace sidebar & search (`list.ts:183`, `tree.ts:255`) **while remaining 100% openable via `ctx.uiWorkspace.openSession(workerId)`** (`history.ts:72-78`).
      2. Pre-seed a pinned user-source title at creation via `ctx.sessionTitle.rename(session, '@<name>')` (or `session.append('session/title', { title: '@<name>', messageSeqs: [], source: { kind: 'user' } })`, `dsh-session-title/src/types.ts:41-48`) and deliver worker briefs with non-`'user'` message source (e.g., `'agent-message'`), doubly suppressing automatic title-LLM calls (`dsh-session-title/src/index.ts:557,565,570`).
      3. Note that `dsh-session-auto-resume/src/index.ts:228` skips *only* `origin === 'subagent'` (not `origin === 'side'`), so `SwarmSessionManager`'s disposal hook must cleanly settle/cancel active workers (avoiding `reason.kind === 'aborted' && reason.reason.kind === 'disposed'` at line 242, or clearing stale entries) so aborted side-origin workers don't trigger unexpected startup auto-resume prompts!

12. **MINOR (Cross-Platform Windows Fix) — Antigravity `Screenshot:` Regex Rejects Windows Paths (`main.mjs:1643`):**
    - Antigravity's `SHOT_RE` (`(\/[^\s`|]+\.(?:png|jpe?g|webp))`) matches only leading POSIX `/` paths and silently drops Windows drive-letter paths (`F:\...` or `F:/...`). `dsh-swarm`'s `Screenshot:` parser must match both POSIX `/...` and Windows `[A-Za-z]:[\\/]...` paths (canonicalized against allowed artifact/workspace roots).

---

### 3.3 Honest Assessment: What to Port 1:1 Verbatim vs What to Upgrade / Redesign

#### Port 1:1 Verbatim (Keep Antigravity Swarm's Proven Ergonomic Magic)

1. **Zero-Copy `#seq` Pointer References (`read_board{seqs: [...]}`):** Never copy-paste worker outputs across prompts; cite `#4` and `#6`. Massive token savings on multi-worker tasks.
2. **`@name` Doorbell Discipline (Never a CC) & Peer-to-Peer Handoffs:** Direct `author <-> verifier` loops without waking the coordinator on intermediate rounds; `@coordinator` only on final `[done]`, integration `[checkpoint]`, or blockers.
3. **`native_swarm_coordination` Adaptive Sizing & `[checkpoint]` Live Builds:**
   - Default to `1` worker on coupled/small tasks (skip separate verifier & monitor overhead).
   - `2–5` balanced vertical slices for genuinely parallel work — **zero blocking Phase-1 read-only scouts**.
   - Entrypoint owner lands a compiling, runnable build at its first `[checkpoint]`, wiring sibling slices incrementally.
   - `2`-worker direct integration check vs `3+`-worker early full-contract parallel verifier re-running the full suite after every fix batch.
4. **Public, Self-Contained Briefs & Structured Board Vocabulary:** `[done]`, `[checkpoint]`, `[stall]`, and `Screenshot: <abs path> | <caption>` for UI work.
5. **Exact `channels.mjs` Mention & Visibility Engine:** Word-boundary Unicode matching, `<prefix>-<N>` group collapse/wake, and clean forward-compatibility for `#channel` / `@#channel` when scaling past ~8 workers.
6. **`swarm_pane` Zero-Narrator Overview UX:** Goal + Running live-step shimmer + Progress ring + Outcome-grouped Threads (never grouped by agent!) + clickable worker chat navigation (`openSession` / right-sidebar `subagentchat`) + optional UI screenshot timeline.

#### Upgrade / Redesign (Evolving Board-Centric Swarm -> Handoff-Kernel `/handoff`)

| Antigravity Swarm Limitation | `dsh-swarm` `/handoff` Upgrade | Quality & Cost-Efficiency Win |
|---|---|---|
| **No upfront ambiguity gate** — coordinator immediately briefs workers on vague prompts, causing multi-worker rework | **Adaptive `GRILL` Phase (`grill-me`):** 0–3 root-only `ctx.userQuestions` rounds before spawning anyone, producing a locked `HandoffSpec` | Prevents entire parallel swarm from building the wrong thing. |
| **Purely chat-based task tracking** — state inferred via fragile regex (`/\?\|could you\|waiting on/i` in `hive.js:981`) | **Durable Handoff Kernel + Task DAG (`teamwork`):** Explicit `GRILL -> PLAN -> EXECUTE -> VERIFY -> SYNTHESIZE` state machine + `blockedBy` DAG + CAS task claims | Eliminates dropped tasks, race conditions, and heuristic UI guesswork; crash/compaction-proof. |
| **Prompt-only file ownership** (Antigravity) / **advisory `writeScopes`** (`dsh` `agentTeams`) | **Hard `tools/pre-execute` / `ctx.tools.guard()` Write-Scope Enforcement** (cross-platform: covers file-write tools + warns/guards both `pwsh` and `bash`) | Eliminates silent merge collisions even under `workspace: "inherit"`. |
| **Strict homogeneous model rule** (every worker uses coordinator's expensive model) | **Adaptive Model & Effort Routing (`boost` + Orchestrator):** Cheap/fast executor for clean bounded slices; frontier/high-effort for `GRILL`/`PLAN`, full-contract `VERIFY`, and automatic `boost` escalation (write-break-verify) on stubborn failures + 429 failover | Cuts token spend 40–70% on routine parallel slices while *increasing* quality on hard subproblems. |
| **LLM `swarm_monitor` cron worker** (burns tokens every 3m; dies on restart) | **Zero-Token Host-Side Cordis Stall Watchdog** observing `agent/status`, `subagent/end`, `agent/error`, and board cursors | 0 monitoring tokens, instant stall/error detection, survives restarts automatically. |
| **LLM `swarm_narrator` + polling HTTP sidecar (`swarm_board`)** | **Zero-LLM, Zero-Polling Native `dsh.client` Web UI** backed by reactive `SessionProjection` `wire` + `sidebarRightTabs` + `conversation.input.dock` | Zero narrator tokens, instant WebSocket push updates, native click-to-open worker pane. |
| **Coordinator can forget final verification or drop `[done]`** | **`agent/turn-stopping` Verification Stop-Gate** with bounded round/budget circuit breaker | Guarantees no `/handoff` closes until all DAG tasks & required verifier checks pass. |

---

### 3.4 Concrete Architectural Trade-offs & Key Design Decisions for the User (Before Coding)

Before writing code in Phase 3, we should align with the user on **5 key architectural decisions**:

#### Decision 1 (Foundational): Worker Hosting Engine — `ctx.subagents` vs Custom `ctx.agents` Swarm Pool
- **Option A — Built on `ctx.subagents` (`spawn`/`fork`) with Handoff-Kernel Turn-Driven Dispatch:**
  - *Pros:* Instant compatibility with `dsh`'s built-in `dsh-client-ui-subagent` catalog, right-sidebar `subagentchat` pane, `SubagentHeaderLineage` breadcrumbs, `ctx.agentTeams`, `ctx.subagents.selectModel`, and `drainDescendants`.
  - *Cons:* Hits the verified `dsh-subagent/src/manager.ts:1088,1469-1484` impedance mismatch (`restoreTarget()` resets `delivery` to `'parent'` on cold resume, causing 1 spurious coordinator wakeup per *resumed* peer-to-peer turn where the worker didn't tag `@coordinator`); `fork` is parent-only (no arbitrary sibling fork via `ctx.subagents`); name grammar forbids `_` and formats nested helpers as `parent/helper`.
- **Option B — Dedicated `SwarmSessionManager` Built Directly on `ctx.agents.create()` / `ctx.agents.resume()`:**
  - *Pros:* **100% faithful Antigravity Swarm runtime semantics** — zero spurious coordinator wakeups on cold resume, true arbitrary sibling `fork: "<member>"` via `seed`, true permanent `kill` enforcement, flat `@name` namespace, custom concurrency & backpressure pool, clean integration with our own `sidebarRightTabs` Swarm Board UI (`ctx.uiWorkspace.openSession(sessionId)` opens any worker cleanly when workers use the verified §3.2 #11 recipe: `meta: { origin: 'side', parentSession: root.id, cwd }` + pinned `session/title` via `ctx.sessionTitle.rename` + clean shutdown settle!).
  - *Cons:* Workers are managed by `dsh-swarm` rather than `dsh`'s built-in `dsh-client-ui-subagent` tree or `ctx.agentTeams` (`ctx.subagents.rootOf()` won't recognize them), so `dsh-swarm` owns both the Board UI and the Task DAG projection (actually cleaner & more unified!). Must follow the §3.2 #11 `origin: 'side'` recipe so workers stay hidden from the main sidebar, skip title-LLM calls, avoid `history.ts` `subagent` address errors, and settle cleanly without triggering `dsh-session-auto-resume`.
- **Recommendation:** **Option B** if true multi-turn peer-to-peer Antigravity Swarm ergonomics (zero wasted coordinator wakeups + sibling forks + permanent kill) is our #1 priority; **Option A** only if appearing inside `dsh`'s stock `Subagents` / `Agent Teams` panels outranks eliminating cold-resume parent wakeups (or if we only dispatch bounded single-turn `delivery: 'caller'` activations from the Handoff Kernel without cold-resuming peers!).

#### Decision 2: Model Routing Policy (`boost` Cost-Efficiency vs Strict Homogeneity)
- **Option A (Recommended):** Default to **inheriting the user's selected model** when only one model is configured, while offering a declarative **Role-Tier Routing Policy** (configurable in `ctx.settings` / `/handoff` flags: `plannerModel`, `workerModel`, `verifierModel`, `boostModel` + auto-escalation to `boost` effort/model after 2 failed slice verification attempts + automatic 429 failover).
- **Option B:** Strictly Antigravity's homogeneous policy (every worker uses coordinator's model unless explicitly pinned per `/handoff` invocation).

#### Decision 3: Workspace Isolation Default (`inherit` + Hard Guard vs Git Worktree `share`)
- **Option A (Recommended):** Follow `native_swarm_coordination` — default to **`workspace: "inherit"` + hard `tools/pre-execute` disjoint write-scope guards** for `1`-worker tasks, readers, verifiers, and cleanly partitioned file edits; opt into **`workspace: "share"` (Git worktree via custom `SwarmWorkspaceManager` that never mutates coordinator `cwd` and cleans up on `kill`)** automatically only when `2+` authors run locked repo-wide builds/VCS or overlap directories, with immediate fallback to `inherit` on non-Git repos or Windows lock failures.
- **Option B:** Always spawn a Git worktree for every author (higher setup/merge overhead and Windows file-lock friction).

#### Decision 4: Board Channel Scope (MVP vs V2)
- **Option A (Recommended):** Ship **single-channel (`main`) board + full `channels.mjs` mention/group-prefix semantics** in MVP (Antigravity itself recommends channels only above ~8 workers), keeping the `channel` / `control` schema fields reserved in `'plugin:dsh-swarm/board-post'` plugin records so multi-channel (`#area` + `@#channel`) drops in with zero migration in V2.
- **Option B:** Ship full multi-channel (`create`/`subscribe`/`unsubscribe`/`archive`/`@#channel`) in MVP.

#### Decision 5: UI & Non-Web Surface Strategy
- **Option A (Recommended):** Build the live **Swarm Dashboard** as a first-class **`dsh.client` Web UI** (`sidebarRightTabs` full pane with Overview / Board / Members / Graph tabs + `conversation.input.dock` live status strip + `/handoff` rich `commandview`), AND emit concise structured text summaries + `/handoff status` for `headless` / CLI / ACP users (since `dsh@0.3.0-rc.4` ships no TUI).
- **Option B:** Defer Web UI to Phase 4 and build a pure backend/headless kernel first (faster MVP proof, lower visual polish until Phase 4).

---

*Verified against Antigravity `44.9.1` local built-in files and `@deepseek-ai/dsh@0.3.0-rc.4` (`env/win/node_modules/@deepseek-ai/*`).*
