# `dsh-swarm` Architecture Specification

> **Historical baseline** This document covers an earlier Handoff design. Collaboration and project memory now run independently. See the [feature guide](features.md) for current development and configuration, and [project memory](project-memory.md) for direct recall, grants and manual review.

> **Document Role:** Canonical English Architecture Specification (`docs/dsh-swarm-architecture.md`).
> A 1:1 Simplified Chinese mirror ([`docs/dsh-swarm-architecture.zh.md`](dsh-swarm-architecture.zh.md)) is maintained alongside this document by `@env-win` after architectural verification. All user-facing UI labels, slash-command outputs, and CLI messages specified herein are **Simplified Chinese first** (`zh-CN` default, `en-US` fallback).
>
> **Target Runtime:** `@deepseek-ai/dsh@0.3.0-rc.4` (`@deepseek-ai/cordis@~4.2.1`, Node.js `^24.22.3 || >=26.13.1` per `dsh/package.json`, verified on `v24.24.0`, Windows 11 + WSL2 Ubuntu).
> **Design Basis:** Synthesizes verified `dsh@0.3.0-rc.4` internals ([dsh-internals-and-isolation.md](dsh-internals-and-isolation.md), [dsh-plugin-sdk-guide.md](dsh-plugin-sdk-guide.md)) and Antigravity `44.9.1` orchestration patterns ([antigravity-swarm-analysis.md](antigravity-swarm-analysis.md)) under all five approved Phase 3 baseline decisions. Sections 1–8 below retain the original Phase 3 baseline specification; **Section 0** documents the implemented **Phase E Modular Microkernel** production layout.

---

## 0. Implemented Phase E Microkernel Architecture (Production Layout)

Phase E refactored `packages/dsh-swarm/src/` from flat monolithic backend `.ts` files into a zero-circular-dependency **modular microkernel** while keeping all external `/dsh-swarm` RPCs (now **`29`** with `auto-dispatch`) and LLM tool schemas `100%` backward-compatible (**`148/148` tests across `9` suites on both Windows and WSL2 ext4**).

### 0.1 Before vs. After Refactoring Comparison

| Dimension | Pre-Phase E (Monolithic Root Files) | Post-Phase E (Modular Microkernel) |
|---|---|---|
| **Plugin Entry (`src/index.ts`)** | `~1,300+` lines combining config, RPCs, HTTP/SSE, lifecycle & tool wiring | **`129` lines** pure topological assembly (`SwarmKernel.use(...)` + `boot()` + `dispose()`) |
| **Root Backend Files** | `14` large flat `.ts` files (incl. `1,670`-line `protocol.ts`) | **`14` thin re-export facades (`7L–16L`)** + **`115` modular backend `.ts` files** (max **`646L`**, `<= 650L` cap) |
| **DSH Cordis Hook Wiring** | Scattered direct `ctx.on(...)` / `agent.ctx.on(...)` across modules | **Single gateway `src/kernel/hook-gateway.ts` (`DshHookGateway`)** covering all `15` `DSH_MANAGED_EVENTS` |
| **API / Auth / Validation** | Separate per-handler auth & schema checks across RPC / tools / commands | **Unified `src/kernel/action-registry.ts` (`ActionRegistry`)** backing all **`29`** RPCs, tools & commands |
| **Cross-Module Wiring** | Ad-hoc `attach*()` setter coupling | **`SwarmEventBus`** (`20` typed events, `4` waterfalls) + **`ServiceToken<T>`** DI (`provide`/`require`) |
| **OS Subprocess Primitives** | `wsl.exe`, `taskkill`, env scrubbing & distro regexes duplicated in callers | **Single exit `src/modules/proc/*`** (zero duplicate definitions outside `proc/`) |
| **Browser UI (`src/client.tsx`, `src/ui/*`, CSS)** | `11` UI files (`lib/client.js`) | **`11` UI files** (`683,294 B`, `hasZod: false`, `hasNode: false`, incl. non-swarm Choice Card + `EnvDrawer` auto-dispatch controls) |

### 0.2 Four Microkernel Core Primitives (`src/kernel/`)

| Primitive | File | Core Contract |
|---|---|---|
| **`SwarmKernel`** | `src/kernel/kernel.ts` | Topological module boot (`SwarmModule`: `id`, `dependsOn?`, `setup(kctx)`, `dispose?()`), cycle/missing-dep detection, setup rollback, typed `ServiceToken<T>` DI, scoped cleanup (`sessionScopeId`/`workerScopeId`), and reverse-order `dispose()`. |
| **`DshHookGateway`** | `src/kernel/hook-gateway.ts` | **Sole Cordis hook gateway** for all `15` `DSH_MANAGED_EVENTS` (`6` waterfall incl. sync `AsyncIterable` `llm/stream`, `2` serial, `7` emit). Deterministic phases: **`guard` (`{ prepend: true }` FIFO) → `policy` → `bridge` → `telemetry`**. `disposeScope(scope)` detaches listeners automatically with zero leaks. |
| **`ActionRegistry`** | `src/kernel/action-registry.ts` | Unified API engine (`define` / `invoke` / `invokeRpc` / `findByRpc` / `findByTool` / `findByCommand`) with auth tiers (`public` \| `owner` \| `coordinator` \| `internal`), Zod `inputSchema` validation, and standardized `SwarmActionError` codes (`BAD_REQUEST`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `UNLANDED_CHANGES`, `METHOD_NOT_FOUND`, `INTERNAL`). |
| **`SwarmEventBus`** | `src/kernel/event-bus.ts` | Strongly typed internal event bus (`20` `SwarmEventMap` events incl. `autoDispatch:evaluated` & `autoDispatch:escalation` + `4` `SwarmWaterfallMap` hooks: `route:select`, `worker:before-spawn`, `land:before-apply`, `prompt:enrich`). |

> **Schema Split (`src/protocol/*`):** The former `1,670`-line `src/protocol.ts` is now a `10L` facade re-exporting `src/protocol/{index,types,runtime,rpc,tools}.ts` (max `532L`), preserving `112/112` legacy runtime exports, **`29` `SWARM_RPC_METHODS`** (incl. `evaluateAutoDispatch` & `setAutoDispatchMode`), and schema budgets (`swarmToolArgsSchema = 1,899 <= 2,200`, `workerSwarmToolArgsSchema = 1,229 <= 1,400`).

### 0.3 Acyclic 12-Module DAG (`L0`–`L4`)

| Layer | Module ID | `dependsOn` | Provided `ServiceToken<T>` | Responsibility |
|---|---|---|---|---|
| **L0** | `proc` | `[]` | `swarm.proc.shell`, `swarm.proc.wsl`, `swarm.proc.sysload` | Sole OS primitive exit (`pwsh 7`, `wsl.exe`, `taskkill`, `SAFE_WSL_DISTRO_RE`, env scrubbing, output pruning, `SystemLoadMonitor`) |
| **L0** | `prompt` | `[]` | `swarm.prompt` | KV-cache-stable coordinator/worker prompt builders, `LLMnotBook` state formatting & static `prompt:enrich` waterfall |
| **L0** | `store-board` | `[]` | `swarm.store`, `swarm.board` | Durable JSONL store, dual projections (`dshSwarm` / `dshSwarmSummary`), public board runtime, stop-gate & 2-tier watchdog |
| **L0** | `router` | `[]` | `swarm.router` | `SwarmRouter`, 3-state circuit breaker, passive `llm/stream` probe, routing presets, tariff ledger & read-only CC Switch SQLite import |
| **L1** | `workspace` | `['proc']` | `swarm.workspace` | Git worktree lifecycle, WSL2 ext4 mirror protocol, 3-way merge, `previewLand`, atomic rollback & `ownedPaths` write-scope guard |
| **L1** | `runners` | `['proc']` | `swarm.cliRunner`, `swarm.runnerRegistry` | Unified `WorkerRunner` registry for heterogeneous external CLI/ACP workers (`claude`, `codex`, `wsl:*`) plus zero-secret stdio-tunneled `wsl-llm-bridge.ts` (`wsl-llm-wire.ts`) for `wsl:dsh` |
| **L1** | `telemetry-sse` | `['proc', 'store-board', 'router']` | `swarm.telemetry` | In-memory `LiveTelemetryHub`, `clearSessionGates` on scope disposal, watchdog evaluator & coalesced SSE stream |
| **L2** | `shadow-verify` | `['proc', 'workspace']` | `swarm.shadowVerify` | Verified shadow integration worktree queue (`pwsh7` / `wsl-bash` / `posix-sh`) incl. atomic multi-tree `verifyAndLandBatch` (`batch.ts`) |
| **L2** | `human-loop` | `['store-board', 'telemetry-sse']` | `swarm.humanLoop` | Worker `approval/request` countdown guard hooks & bidirectional Choice Card question bridge |
| **L3** | `auto-dispatch` | `['store-board', 'human-loop', 'telemetry-sse']` | `swarm.autoDispatch` | Zero-token pre-turn task scoring (`scorer.ts`), 1-click Choice Card suggestions (`suggest` default), guarded auto-start (`auto`), `/swarm auto` downgrade, & solo-session dynamic escalation (`escalation.ts`) |
| **L3** | `orchestrator` | `['proc', 'workspace', 'shadow-verify', 'prompt', 'store-board', 'router', 'runners', 'telemetry-sse', 'human-loop']` | `swarm.orchestrator` | Worker lifecycle, independent `:tombstone` & worker scope cleanup, 3-tier routing, failover, backpressure & cross-Agent relay |
| **L4** | `api-adapters` | *All 11 L0–L3 modules* | `swarm.apiAdapters.workerHooks` | Unified **`29`-RPC** `ActionRegistry` actions, slash commands, HTTP/SSE/artifact adapter, lifecycle hooks & config reader |

*Note: Within `api-adapters`, `board.attachTelemetry(telemetry)` and `board.bindUnlandedTreeChecker(...)` remain as explicit L4 bridge calls to keep `store-board` at L0 with zero upward dependency on `telemetry-sse` or `workspace`.*

### 0.4 Four Permanent Architecture Gates (`test/unit.test.ts`)

1. **Single Hook Gateway, Single OS Primitive Exit & File-Size Ceilings:** `src/index.ts <= 180L` (`129L`), all `14` thin facades `<= 30L` (`7L–16L`), all `115` modular backend `.ts` files `<= 650L` (`646L` max), zero direct `.on('agent|tools|llm|user-questions|approval|session/...')` outside `src/kernel/hook-gateway.ts`, and zero duplicate `wsl.exe` / `taskkill` / `SAFE_*DISTRO` / `scrub*Env` definitions outside `src/modules/proc/*`.
2. **`SwarmKernel` Topological Boot & Pluggability:** Verifies dependency-ordered `setup()`, custom module registration via `createServiceToken`, reverse-order `dispose()`, and deterministic rejection of circular dependencies.
3. **`DshHookGateway` Phase Ordering & Scope Cleanup:** Verifies deterministic `guard -> policy -> bridge -> telemetry` dispatch order and zero remaining listeners after `disposeScope()`.
4. **`ActionRegistry` Uniform Governance:** Verifies owner auth rejection (`FORBIDDEN`), Zod validation (`BAD_REQUEST`), typed error mapping (`CONFLICT`), and typed success envelope through `invokeRpc()`.

### 0.5 Default-WSL2 A1-Plus Capabilities (v5 Hardening)

Live `muyusvip / deepseek-v4.1-flash` testing (`v1`–`v5`, [`docs/env-verification-report.md`](env-verification-report.md) §6.5) drove four production upgrades built cleanly on top of the microkernel:

- **Default-WSL2 Auto-Routing (`defaultAgentEnv: 'auto'`):** Built-in `dsh` workers route automatically to native WSL2 ext4 (`wsl:dsh`) when available — even with `externalAgentsEnabled: false` — falling back to Windows host (`pwsh 7.4.22`) with an explicit `fallbackReason` if WSL2 is unavailable, or honoring explicit `host:dsh` when host execution is requested.
- **Zero-Secret Stdio-Tunneled `wsl-llm-bridge` (`src/modules/runners/wsl-llm-bridge.ts` + `wsl-llm-wire.ts`):** Proxies WSL2 `wsl:dsh` model calls back to the Windows host over a multiplexed stdio loopback tunnel (`18 MiB` frame cap). Zero real API keys enter WSL2; ephemeral runtime temp files live under `$CLEAN_ROOT/runtime/tmp` (`0600`) and self-clean on exit.
- **Atomic Batch Shadow Verification (`src/modules/shadow-verify/batch.ts` + `swarm({ action: 'land', name: 'all' })`):** Combines all unlanded worker worktrees in one shared shadow integration tree, runs `verifyCommand` exactly once (`wsl-bash` when any WSL member is present), aborts with zero `rootCwd` writes on conflict or failure, and lands each member with its own rollback bundle (reverse `rollbackLand` on partial commit error) — breaking cross-module single-tree verification deadlocks.
- **Decoupled Single-Flight `waitForInitialWslProbe` (`src/adapter/env-probes.ts`):** Tracks WSL probing independently of slower `probeAvailableAgents` / `probePwshEnvironment` calls with retry-safe `.finally` cleanup (`12,000 ms` ceiling), cutting real cold-start probe latency from `6,423 ms` to **`130 ms` (`49x`)** and eliminating cold-start fallback races.

### 0.6 Pluggable `auto-dispatch` Module (12th Microkernel Plugin)

`src/modules/auto-dispatch/{scorer,escalation,index}.ts` adds zero-token task triage and solo-session escalation without touching the LLM prompt prefix:

- **Zero-Token Deterministic Scorer (`scorer.ts`, `< 5ms`, measured `0.03–0.06ms`):** Hard-vetoes pure Q&A and trivial single-file edits while boosting multi-module parallel edits, independent security/review audits, and architecture refactors (`0` scheduler LLM tokens).
- **Default `autoDispatchMode: 'suggest'` (`'off' | 'suggest' | 'auto'`):** In ordinary non-swarm chats (`state === null`), emits a non-blocking 1-click Choice Card (`autodisp-*`: **`一键启动 Swarm`** / **`继续单代理`** / **`本次会话不再提示`**) above the composer with zero fake active-swarm pills. Hot-switchable inside **`EnvDrawer` → `执行底座`** (`setAutoDispatchMode` RPC). `/handoff --force` forces Swarm; `/swarm auto <task>` evaluates explicitly; in `'auto'` mode, `/handoff <small task>` automatically downgrades straight to single-agent to save tokens.
- **Default `autoEscalationEnabled: true` (`escalation.ts`):** Monitors solo root sessions and fires a deduplicated Choice Card (`autoesc-*`, `15 min` cooldown) when context reaches `>= 60,000` tokens or the same test/build command fails `>= 2` consecutive times.
- **Protocol & Security:** Adds `evaluateAutoDispatch` and `setAutoDispatchMode` (`SWARM_RPC_METHODS = 29`, `owner` auth, strict boundary validation + UNC/NUL `cwd` rejection) and emits `autoDispatch:evaluated` / `autoDispatch:escalation` on `SwarmEventBus`.

---

## Locked Architectural Decisions

| # | Decision Area | Approved Baseline | Key Engineering Anchor |
|---|---|---|---|
| **D1** | Multi-Agent Orchestration Substrate | **Option B — Dedicated `SwarmSessionManager` directly on `ctx.agents`** | `meta: { origin: 'side', parentSession: root.id, cwd }` + pinned `session/title` (`source: { kind: 'user' }`) + clean cancel-with-`'parent'` + `whenIdle()` shutdown before `handle.dispose()` |
| **D2** | Model Routing & Quality Escalation | **Option A — Adaptive `boost` Role-Tier Router + Auto-Escalation + 429 Failover** | Role tiers (`planner`/`coordinator`/`worker`/`verifier`/`boost`), automatic adversarial challenge-verify on `attempts >= 2`, log-pure `agent.model.select()` + end-turn + `agent.followup()` failover |
| **D3** | Parallel File Safety & Workspaces | **Option A — Default `workspace: "inherit"` + Hard Write-Scope Guard + Optional Git Worktree `share`** | Monotonic `agent.ctx.tools.guard()` covering `write`/`edit`/`apply_patch`/`pwsh`/`bash`, hard read-only verifier `agent.ctx.tools.restrict()`, non-mutating `git worktree add --detach` with instant `inherit` fallback |
| **D4** | Message Board & Persistence | **Option A — Single `main` Board MVP with V2 Multi-Channel Schema Reserved** | Append-only `PluginRecordMap` (`appendPluginRecord()`, `ignorable: true`) with `channel` + `control` reserved fields for zero-migration V2 expansion |
| **D5** | User Experience Surface | **Option A — Native Zero-Polling `dsh.client` Web UI (Chinese-First) + Clean Headless/CLI UX** | Push-only `useProjection('dshSwarm')` + `dshSwarmSummary` + SRC `@Remote()` RPCs over `/api` + 5 native `dsh` UI integration surfaces |

---

## 1. Executive Vision & Core Mental Model

### 1.1 "Swarm in Form, Handoff in Kernel"

`dsh-swarm` introduces **`/handoff`** (with `/swarm` as a full-parity alias) to `@deepseek-ai/dsh`. Users invoke `/handoff <objective>` once and hand end-to-end execution over to an autonomous, durable multi-agent kernel that fuses four proven workflows into a single coherent architecture:

1. **Structured Clarification (`grill-me` -> `GRILL` phase):** Before spending tokens writing code against ambiguous requirements, the coordinator runs a tight, bounded interview using native `ctx.userQuestions` (interactive Web/TUI) or explicit logged assumptions (headless CLI) until every high-impact decision is locked.
2. **Adaptive Intelligence & Challenge-Verify (`boost` -> `ModelRouter` + `VERIFY` escalation):** Routine implementation slices run on fast, cost-efficient models; architecture planning, independent verification, and stubborn failures (`attempts >= 2`) automatically escalate to stronger reasoning models or an adversarial challenger-verifier loop.
3. **Contracted Parallel Ownership (`teamwork` -> Task DAG + Hard Write-Scope Guard):** Work decomposes into an acyclic task DAG (`handoff_task`) where every slice owns explicit, non-overlapping filesystem paths (`ownedPaths`), enforced monotonically at tool dispatch (`agent.ctx.tools.guard()`), eliminating silent file clobbering without mandatory Git worktree friction.
4. **Event-Driven Peer Swarm (`swarm` -> `SwarmSessionManager` + Durable Board + Zero-Cost `swarm_wait`):** Workers live as independent `dsh` sessions (`origin: 'side'`) coordinated over an append-only durable board (`PluginRecordMap`). Idle workers sleep via `swarm_wait` (`exec.concludeTurn()`) at **zero LLM token cost**, wake deterministically on `@name`/`@all` doorbells, support arbitrary sibling/coordinator `fork`, and are supervised by a **zero-token host-side Cordis watchdog**.

### 1.2 Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> GRILL: "/handoff <objective> (ambiguous)"
    [*] --> PLAN: "/handoff --fast <objective> or clear spec"
    [*] --> EXECUTE: "Trivial 1-file fast-path"

    GRILL --> PLAN: "Requirements locked (or headless auto-defaults)"
    GRILL --> PAUSED: "User /handoff pause or abort"

    PLAN --> EXECUTE: "Plan approved (plan-review card or auto mode)"
    PLAN --> GRILL: "User requests clarification revision"
    PLAN --> PAUSED: "User /handoff pause"

    EXECUTE --> VERIFY: "All implementation tasks done + checkpoints green"
    EXECUTE --> PAUSED: "Budget cap / user pause"
    EXECUTE --> FAILED: "Unrecoverable blocker / user cancel"

    VERIFY --> EXECUTE: "Verifier rejects slice (attempts < max -> fix; attempts >= 2 -> boost)"
    VERIFY --> SYNTHESIZE: "Independent verifier passes all acceptance criteria"
    VERIFY --> PAUSED: "Budget cap / user pause"

    SYNTHESIZE --> DONE: "Final summary delivered + workers cleanly settled/killed"
    PAUSED --> GRILL: "/handoff resume (from GRILL)"
    PAUSED --> PLAN: "/handoff resume (from PLAN)"
    PAUSED --> EXECUTE: "/handoff resume (from EXECUTE)"
    PAUSED --> VERIFY: "/handoff resume (from VERIFY)"
    DONE --> [*]
    FAILED --> [*]
```

### 1.3 Layered System Architecture

```text
+------------------------------------------------------------------------------+
|  LAYER 5: UX Surfaces (Chinese-First)                                        |
|  - Native dsh.client Web UI (Right Sidebar Tab, Composer Dock, Activity      |
|    Island, Slash Command Card, Native userQuestions Plan Review)             |
|  - Headless / CLI Formatter (/handoff status|plan|pause|resume|cancel)       |
|  - Push Projections: useProjection('dshSwarm') + dshSwarmSummary             |
|  - Control RPCs: TypertRemoteService SRC @Remote() over /api                 |
+--------------------------------------+---------------------------------------+
                                       | (Zero-polling push / /api RPC)
+--------------------------------------v---------------------------------------+
|  LAYER 4: Dynamic Prompt & Cost-Efficiency Engine                            |
|  - Scoped ctx.systemPrompt.section() (cache-stable rules + compact delta)    |
|  - Sizing law (1 / 2 / 3+), Zero Phase-1 scouts, #seq pointers, [checkpoint] |
|  - Same-turn [done] + swarm_wait, Windows + POSIX Screenshot: evidence       |
+--------------------------------------+---------------------------------------+
                                       |
+--------------------------------------v---------------------------------------+
|  LAYER 3: Handoff Protocol, Tools, Guards, Stop-Gate & Watchdog              |
|  - /handoff & /swarm commands + headless pre-step hook + /goal auto-disarm   |
|  - Tools: swarm, post_message, read_board, swarm_wait, handoff_{plan,task,   |
|    phase} (scoped on handoff agents only, host: 'independent')               |
|  - Hard Write-Scope Guard (write/edit/apply_patch/pwsh/bash) + Read-Only     |
|    Verifier restrict() + Optional non-mutating Git worktree share            |
|  - agent/turn-stopping Stop-Gate (!isParkedOnSwarmWait) + Zero-Token Watchdog|
+--------------------------------------+---------------------------------------+
                                       |
+--------------------------------------v---------------------------------------+
|  LAYER 2: SwarmSessionManager & boost Model Router                           |
|  - Dedicated manager over ctx.agents.create()/resume() (origin: 'side')      |
|  - Pinned user-source session/title, non-'user' dispatch source              |
|  - Clean shutdown: cancel({ kind: 'parent' }) + whenIdle() -> dispose()      |
|  - Arbitrary sibling/coordinator fork via ctx.sessionQuery.observeSession()  |
|  - Bounded concurrency queue + idle eviction + permanent kill tombstones     |
|  - Role-tier router + attempts>=2 boost escalation + 429 end-turn failover   |
+--------------------------------------+---------------------------------------+
                                       |
+--------------------------------------v---------------------------------------+
|  LAYER 1: Durable State & Projections (Root Session Log = Single Source)     |
|  - PluginRecordMap via appendPluginRecord() (ignorable: true) +              |
|    pluginRecordOf() (5 schemas: handoff-state, task-dag, roster, board-post, |
|    plan-view)                                                                |
|  - Pure synchronous Zod SessionProjections: dshSwarmSummary + dshSwarm       |
|    (SessionProjectionSummaryExcluded<SwarmWireView> | null)                  |
+------------------------------------------------------------------------------+
```

### 1.4 Non-Negotiable System Invariants

1. **Zero Core Modifications:** `dsh-swarm` ships strictly as an out-of-repo Cordis plugin package (`packages/dsh-swarm/`) installed via `dsh plugin --profile <name> add ./packages/dsh-swarm`. Zero patches to `node_modules/@deepseek-ai/*`.
2. **100% Session Reconstructability & Forward Safety:** Every durable handoff record uses `appendPluginRecord()` (which stamps `ignorable: true`), so disabling or uninstalling `dsh-swarm` never breaks session reload (`validateStoredEvents()` at `dsh-session-persistence/src/storage-contract.ts:58-77`).
3. **Zero Scope Leakage:** Handoff tools (`swarm`, `post_message`, `read_board`, `swarm_wait`, `handoff_*`) and system-prompt sections are registered exclusively on handoff-participating `agent.ctx` scopes—never globally—so ordinary `dsh` sessions incur zero prompt-token or tool-schema overhead.
4. **Cross-Platform Symmetry:** Identical behavior on Windows (`pwsh`, drive letters, CRLF/LF normalization) and WSL/Linux (`bash`, POSIX paths).

---

## 2. Package Structure & Cordis Plugin Composition

### 2.1 Directory Layout (`packages/dsh-swarm/`)

```text
packages/dsh-swarm/
├── package.json
├── cordis.patch.yml                     # Required dsh.bundle overlay mounting dsh-swarm into profiles
├── tsconfig.json
├── tsdown.config.ts
├── locale/
│   ├── zh.json                          # Simplified Chinese display metadata & UI copy (zh primary)
│   └── en.json                          # Required by dsh-app-boot/src/package-meta.ts:179 for plugin meta
├── src/
│   ├── index.ts                         # Host Cordis plugin entry (Service + Config + apply)
│   ├── types.ts                         # Client-safe shared types & Config interface (zero Node imports)
│   ├── shared/
│   │   ├── constants.ts                 # Record type keys, phase enums, tag/mention/screenshot regexes
│   │   ├── schemas.ts                   # Zod schemas for PluginRecordMap payloads & projection views
│   │   ├── fold.ts                      # Pure synchronous projection reducers (init/apply)
│   │   ├── dag.ts                       # Task DAG cycle check (Kahn), ready-queue & critical path
│   │   ├── mentions.ts                  # @mention, #seq, [done]/[checkpoint], Win+POSIX Screenshot: parser
│   │   └── i18n.ts                      # Shared locale keys & Chinese-first formatting helpers
│   ├── server/
│   │   ├── service.ts                   # DshSwarmService (extends TypertRemoteService, @Remote RPCs)
│   │   ├── persistence.ts               # Typed appendPluginRecord() / pluginRecordOf() helpers
│   │   ├── projections.ts               # dshSwarm & dshSwarmSummary ProjectionDefinitions
│   │   ├── session-manager.ts           # SwarmSessionManager (ctx.agents, origin:'side', fork, settle, queue)
│   │   ├── model-router.ts              # Adaptive boost ModelRouter (role tiers, escalation, 429 failover)
│   │   ├── workspace-manager.ts         # Optional non-mutating Git worktree manager + inherit fallback
│   │   ├── write-scope-guard.ts         # Hard agent.ctx.tools.guard() + verifier restrict() + Win/POSIX paths
│   │   ├── board-runtime.ts             # Live waiter table, wakeup routing, atomic swarm_wait park/wake
│   │   ├── stop-gate.ts                 # agent/turn-stopping verification gate + swarm_wait interlock
│   │   ├── watchdog.ts                  # Zero-token host-side Cordis stall watchdog
│   │   ├── commands.ts                  # /handoff & /swarm command handlers + headless pre-step + /goal disarm
│   │   ├── prompt-engine.ts             # Scoped ctx.systemPrompt.section() builders (phase + role aware)
│   │   ├── artifact-route.ts            # Optional ctx.webServer screenshot serving (workspace-jailed, auth required)
│   │   └── tools/
│   │       ├── index.ts                 # Scoped tool registration matrix per role
│   │       ├── swarm-tool.ts            # `swarm` (status/models/add/model/kill/title)
│   │       ├── board-tools.ts           # `post_message`, `read_board`, `swarm_wait`
│   │       └── handoff-tools.ts         # `handoff_plan`, `handoff_task`, `handoff_phase`
│   └── client/
│       ├── index.ts                     # Browser Cordis entry (`export const inject`, `apply(ctx, config)`)
│       ├── rpc.ts                       # Typed wrapper over ctx.connection.rpc.call('/api', 'dshSwarm/*', { args })
│       ├── locales.ts                   # LocaleNamespaceMap registration (zh-CN default + en-US)
│       ├── components/
│       │   ├── SwarmBoardTab.tsx        # Right-sidebar 4-tab container (总览/消息板/成员/任务依赖图 & 蜂巢)
│       │   ├── OverviewPane.tsx         # Phase stepper, plan card, budget meter, pause/resume/boost controls
│       │   ├── MessageBoardPane.tsx     # #seq feed, @mention pills, human reply composer, Screenshot reel
│       │   ├── RosterPane.tsx           # Member cards, role/tier badges, one-click openSession, kill/model
│       │   ├── DagHivePane.tsx          # Interactive SVG task DAG + live hexagonal Hive pulse view
│       │   ├── HandoffDock.tsx          # Compact conversation.input.dock composer pill
│       │   ├── HandoffCommandRow.tsx    # conversation.chat.commandview inline slash-command card
│       │   └── SwarmActivity.ts         # ctx.sessionPanelActivities adapter (Activity Island)
│       └── styles.css                   # Scoped/namespaced CSS embedded via client bundle meta()
└── test/
    ├── unit/                            # Pure fold, DAG, Write-Scope Win/POSIX, mentions/screenshot tests
    └── integration/                     # In-process Cordis harness with mock LlmAdapter
```

### 2.2 `package.json` Manifest, `dsh.bundle` & `dsh.client` Declaration

Verified against `dsh-package-manifest/src/types.ts:8-100`, `dsh-plugin-manager/src/operations.ts:109-111`, `dsh-client-modules/src/client/manifest.ts:238-258`, `dsh-client-modules/README.md:34,50-68`, and `dsh-client-ui-agent-team/package.json:1-85`:

```json
{
  "name": "dsh-swarm",
  "version": "0.1.0",
  "description": "Autonomous /handoff multi-agent swarm kernel for DeepSeek Harness (grill-me + boost + teamwork + swarm)",
  "type": "module",
  "main": "./lib/index.js",
  "types": "./lib/types/index.d.ts",
  "engines": {
    "dsh": ">=0.3.0-rc.0 <0.4.0",
    "node": "^24.22.3 || >=26.13.1"
  },
  "exports": {
    ".": {
      "types": "./lib/types/index.d.ts",
      "default": "./lib/index.js"
    },
    "./client": {
      "types": "./lib/types/client/index.d.ts",
      "default": "./lib/client.js"
    },
    "./types": {
      "types": "./lib/types/types.d.ts",
      "default": "./lib/types.js"
    },
    "./locale/*.json": "./locale/*.json",
    "./package.json": "./package.json"
  },
  "dsh": {
    "manifestVersion": 1,
    "bundle": {
      "patch": "./cordis.patch.yml"
    },
    "client": {
      "platform": "web",
      "inject": [
        "@deepseek-ai/dsh-api-session-controller",
        "@deepseek-ai/dsh-client-connection",
        "@deepseek-ai/dsh-client-locale",
        "@deepseek-ai/dsh-client-ui-chat",
        "@deepseek-ai/dsh-client-ui-conversation",
        "@deepseek-ai/dsh-client-ui-primitives",
        "@deepseek-ai/dsh-client-ui-session",
        "@deepseek-ai/dsh-client-ui-session-panel",
        "@deepseek-ai/dsh-client-ui-sidebar-right",
        "@deepseek-ai/dsh-client-ui-workspace"
      ],
      "external": [
        "@deepseek-ai/dsh-client-store"
      ]
    }
  },
  "files": [
    "cordis.patch.yml",
    "lib/",
    "locale/"
  ],
  "scripts": {
    "build": "tsdown",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "~4.2.1",
    "@deepseek-ai/dsh-agent": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-commands": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-llm": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-session": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-session-projection": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-session-query": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-session-store": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-system-prompt": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-tools": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-typert-protocol": ">=0.3.0-rc.0 <0.4.0"
  },
  "dependencies": {
    "@deepseek-ai/schemastery": "~3.20.1",
    "zod": "4.6.6"
  }
}
```

**Critical Packaging Rules (verified in Phase 1 & Phase 3):**
- **Mandatory `dsh.bundle` Declaration:** Per `dsh-plugin-manager/src/operations.ts:109-111`, any package installed via `dsh plugin add` without `dsh.bundle.patch` emits `declares no dsh.bundle — installed as a plain dependency, not a profile layer` and **never mounts** either the Host service or `dsh.client`. Both `dsh.bundle: { patch: "./cordis.patch.yml" }` and shipping `cordis.patch.yml` in `files` are mandatory.
- **Locale Metadata Convention:** `dsh-app-boot/src/package-meta.ts:179` strictly probes `${specifier}/locale/en.json` to discover `meta.title`/`meta.description` and sibling locale files (matching `dsh-client-ui-agent-team/locale/{en.json,zh.json}`). Using `en-US.json`/`zh-CN.json` without `en.json`/`zh.json` silently omits plugin display metadata.
- **Peer vs Dev Dependencies & SemVer Range:** `@deepseek-ai/cordis` and all `@deepseek-ai/dsh-*` runtime packages MUST remain in `peerDependencies` using `>=0.3.0-rc.0 <0.4.0` (paired with `engines.dsh: ">=0.3.0-rc.0 <0.4.0"`, avoiding breakage on `0.3.0-rc.5+` while mirroring exact installed versions in `devDependencies` for typechecking/testing) so Node ESM resolves the Host's exact singleton class instances rather than duplicate copies.
- **No Client `Config` Export:** Because the Host plugin declares top-level `.volatile()` Config fields that `dsh-client-modules/src/config-sync.ts` automatically syncs to the browser (`apply(ctx, config: SyncedConfig<DshSwarmConfig>)`), the `./client` entry **MUST NOT** export its own `Config` schema (`dsh-client-modules/README.md:54`: *"A Client face that exports its own `Config` schema keeps ordinary Cordis configuration and fails to activate when its row also carries synced values"*).
- **Prebuilt Client Artifact Requirement:** `dsh-client-modules/src/index.ts:120-138` requires `./lib/client.js` to exist on disk before `dsh web` launches (throws `MissingClientBundleError` otherwise).

### 2.3 Installation & `cordis.patch.yml` Composition

Installing into any isolated or production profile uses the official CLI (verified in [dsh-plugin-sdk-guide.md](dsh-plugin-sdk-guide.md) and [env-verification-report.md](env-verification-report.md)):

```powershell
# Windows (isolated profile)
dsh plugin --profile lingshu-dev add ./packages/dsh-swarm
```

```bash
# WSL / Linux (isolated profile)
dsh plugin --profile lingshu-dev add ./packages/dsh-swarm
```

**Critical `cordis.patch.yml` Schema Invariant (`dsh-app-boot/src/index.ts:578-608`):**
`parsePatchList()` requires every `cordis.patch.yml` (both package bundle patches and profile overlay patches) to be a **top-level YAML array (`PatchOptions[]`)** — a top-level YAML mapping crashes `dsh` at boot with `must be a top-level YAML array of loader patch entries` (`dsh-app-boot/src/index.ts:600`). Relative local paths MUST always use **POSIX forward slashes** (`./packages/dsh-swarm`, never `.\packages\dsh-swarm`) so `cordis-plugin-loader` resolves identically on Windows and WSL2.

**(a) Package Bundle Patch (`packages/dsh-swarm/cordis.patch.yml`, referenced by `dsh.bundle.patch`):**
```yaml
# Mounted automatically when installed via `dsh plugin add ./packages/dsh-swarm`
- insert:
    - id: dsh-swarm
      name: dsh-swarm
```

**(b) Optional User Profile Config Override (`<profileDir>/cordis.patch.yml`):**
```yaml
# Top-level YAML array targeting the mounted `dsh-swarm` entry id
- id: dsh-swarm
  config:
    defaultMode: auto
    maxConcurrentWorkers: 4
    maxTotalWorkers: 8
    idleEvictMs: 300000
    stallCheckIntervalMs: 30000
    stallTimeoutMs: 180000
    workerSilenceTimeoutMs: 240000
    defaultWorkspaceMode: inherit
    autoBoostAfterFailures: 2
    maxSwarmTurns: 80
    maxEstimatedCostUsd: 5.0
    tiers:
      planner: null
      coordinator: null
      worker: null
      verifier: null
      boost: null
```

### 2.4 Cordis Service `inject` Graph & Graceful Degradation

`DshSwarmService` separates **hard required** services from **optional** services bound lazily via `ctx.inject([...], scope => ...)`:

| Tier | Cordis Service Key | Source Package | Usage & Fallback When Absent |
|---|---|---|---|
| **Required** | `agents` | `@deepseek-ai/dsh-agent` | Create/resume/get worker sessions; lifecycle events (`agent/created`, `agent/status`, `agent/turn-stopping`, `agent/request-error`, `agent/pre-step`) |
| **Required** | `sessions` | `@deepseek-ai/dsh-session-store` | Lookup live sessions, `appendPluginRecord()` durable writes |
| **Required** | `sessionProjections` | `@deepseek-ai/dsh-session-projection` | Register `dshSwarm` & `dshSwarmSummary` pure projections |
| **Required** | `tools` | `@deepseek-ai/dsh-tools` | Scoped `agent.ctx.tools.register()`, `guard()`, `restrict()` |
| **Required** | `systemPrompt` | `@deepseek-ai/dsh-system-prompt` | Scoped `agent.ctx.systemPrompt.section()` dynamic instructions |
| **Required** | `commands` | `@deepseek-ai/dsh-commands` | Register `/handoff` and `/swarm` slash commands |
| **Required** | `llm` | `@deepseek-ai/dsh-llm` | `listProviders()`, `listModels()`, `resolveModelInfo()` for `boost` tier resolution |
| **Optional** | `sessionQuery` | `@deepseek-ai/dsh-session-query` | `observeSession()` for arbitrary sibling/coordinator `fork`. *Fallback:* if absent, `fork` rejects with actionable diagnostic and instructs fresh brief spawn. |
| **Optional** | `sessionTitle` | `@deepseek-ai/dsh-session-title` | `rename()` for pinned worker titles. *Fallback:* direct `session.append('session/title', { title, messageSeqs: [], source: { kind: 'user' } })`. |
| **Optional** | `userQuestions` | `@deepseek-ai/dsh-user-questions` | Interactive `GRILL` Q&A and `intent: { kind: 'plan-review' }` approval cards. *Fallback:* headless auto-assumptions mode (logs assumptions in Plan). |
| **Optional** | `agentDefaultModel` | `@deepseek-ai/dsh-agent-default-model` | Baseline default `ModelSelection` (`currentSelection()`). *Fallback:* inherit root `agent.model.current()`. |
| **Optional** | `goals` | `@deepseek-ai/dsh-goal` | Detect & `disarm()` armed `/goal` on root session when `/handoff` activates (prevents `goal-round-driver` wakeup collision). *Fallback:* no-op if `/goal` plugin not loaded. |
| **Optional** | `typertGateway` | `@deepseek-ai/dsh-api-gateway` | `hasLiveClient()` check to detect headless vs live Web UI; automatic SRC `@Remote()` endpoint export on `DshSwarmService`. *Fallback:* headless mode. |
| **Optional** | `webServer` | `@deepseek-ai/dsh-host-webserver` | Register authenticated screenshot artifact route `GET /api/dsh-swarm/artifact` (workspace-jailed). *Fallback:* screenshots shown as clickable paths without inline thumbnail preview. |

### 2.5 Host Plugin `Config` Schema (Schemastery)

Host `Config` uses `@deepseek-ai/schemastery` (mandatory for Cordis plugin configuration, whereas `SessionProjection` uses `zod`). Top-level UI-relevant fields are marked `.volatile()` so changes hot-sync to the browser without restarting the plugin (`dsh-client-modules/README.md:52-54`):

```ts
import z from '@deepseek-ai/schemastery'

export interface ModelTierOverride {
  provider: string
  model: string
  reasoningEffort?: string
}

/** Plain config value shape in `src/types.ts` (consumed by `SyncedConfig<DshSwarmConfig>` on the Client face). */
export interface DshSwarmConfig {
  defaultMode: 'auto' | 'fast' | 'strict'
  maxConcurrentWorkers: number
  maxTotalWorkers: number
  idleEvictMs: number
  stallCheckIntervalMs: number
  stallTimeoutMs: number
  workerSilenceTimeoutMs: number
  defaultWorkspaceMode: 'inherit' | 'share'
  autoBoostAfterFailures: number
  maxSwarmTurns: number
  maxEstimatedCostUsd: number
  tiers: {
    planner?: ModelTierOverride | null
    coordinator?: ModelTierOverride | null
    worker?: ModelTierOverride | null
    verifier?: ModelTierOverride | null
    boost?: ModelTierOverride | null
  }
}

const tierOverrideSchema = z.union([
  z.const(null),
  z.object({
    provider: z.string().required(),
    model: z.string().required(),
    reasoningEffort: z.string(),
  }),
])

/** Host-only Schemastery schema (uses `z.const(null)` and `.step(1)`, NOT Zod `.null()`/`.int()`). */
export const Config = z.object({
  defaultMode: z.union(['auto', 'fast', 'strict']).default('auto').volatile(),
  maxConcurrentWorkers: z.number().step(1).min(1).max(16).default(4).volatile(),
  maxTotalWorkers: z.number().step(1).min(1).max(32).default(8).volatile(),
  idleEvictMs: z.number().step(1).min(10_000).default(300_000),
  stallCheckIntervalMs: z.number().step(1).min(5_000).default(30_000),
  stallTimeoutMs: z.number().step(1).min(30_000).default(180_000),
  workerSilenceTimeoutMs: z.number().step(1).min(30_000).default(240_000),
  defaultWorkspaceMode: z.union(['inherit', 'share']).default('inherit').volatile(),
  autoBoostAfterFailures: z.number().step(1).min(1).max(5).default(2).volatile(),
  maxSwarmTurns: z.number().step(1).min(5).max(500).default(80).volatile(),
  maxEstimatedCostUsd: z.number().min(0.1).max(500).default(5.0).volatile(),
  tiers: z.object({
    planner: tierOverrideSchema.default(null),
    coordinator: tierOverrideSchema.default(null),
    worker: tierOverrideSchema.default(null),
    verifier: tierOverrideSchema.default(null),
    boost: tierOverrideSchema.default(null),
  }).default({}),
})
```
*Host-side runtime reads top-level `.volatile()` fields via `Volatile<T>.get()` (`@deepseek-ai/cordis`, matching `dsh-agent-default-model/src/index.ts:25-32,69-73`); Client-side receives synced `SyncedConfigRef` wrappers via `apply(ctx, config: SyncedConfig<DshSwarmConfig>)` (`dsh-client-modules/README.md:54`).*

---

## 3. Kernel Layer 1 — Durable State, `PluginRecordMap` Schemas & `SessionProjection`

### 3.1 Verified Out-of-Repo Session Persistence Rules

Direct inspection of `dsh@0.3.0-rc.4` establishes four **strict, non-negotiable** persistence constraints:

1. **Never Call Raw `session.append()` for Custom Event Types:** `Session.append()` (`dsh-session-store/src/index.ts:198-203`) never sets `ignorable: true`. On session reload, `validateStoredEvents()` (`dsh-session-persistence/src/storage-contract.ts:58-77`) rejects any event whose `type` is absent from `KNOWN_SESSION_EVENT_TYPES` (`dsh-session/src/known-event-types.ts:22-88`) unless `event.ignorable === true`, throwing `SessionFormatUnsupportedError`.
2. **Mandatory `PluginRecordMap` + `appendPluginRecord()` + `pluginRecordOf()`:** Out-of-repo plugins MUST declare record keys matching `PLUGIN_RECORD_TYPE = /^plugin:[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/u` (`dsh-session-store/src/index.ts:101`) by augmenting `PluginRecordMap` (`@deepseek-ai/dsh-session-store`), write via `appendPluginRecord(session, type, data)` (`dsh-session-store/src/index.ts:156-162,438-455`, which automatically stamps `ignorable: true`), and read via `pluginRecordOf(event)` (`dsh-session-store/src/index.ts:143,172-176`).
3. **Never Append Synchronously Inside `session/event`:** `dsh-session-store/src/index.ts:458-470` throws on re-entrant appends during `session/event` dispatch. All reactive follow-up writes MUST be deferred asynchronously (e.g., queued microtask / worker wakeup scheduler) or driven from tool handlers and RPC endpoints.
4. **Always Use Async `await session.readEvents()`:** Synchronous `session.events` is deprecated (`dsh-session-query/src/observation.ts:34-38`). All derived state MUST come from `ProjectionHandle.stateOf(session)` (O(1) synchronous fold read), with cold replay/audit using `await session.readEvents()`.

### 3.2 `PluginRecordMap` Declaration & Complete Record Schemas

All handoff state is stored **exclusively on the root coordinator's Session log** as append-only records under five canonical `plugin:dsh-swarm/*` keys. Worker sessions hold their own ordinary conversation turns and never duplicate board or DAG state.

```ts
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ModelSelection } from '@deepseek-ai/dsh-agent/types'

export type HandoffPhase =
  | 'IDLE'
  | 'GRILL'
  | 'PLAN'
  | 'EXECUTE'
  | 'VERIFY'
  | 'SYNTHESIZE'
  | 'PAUSED'
  | 'DONE'
  | 'FAILED'

export type HandoffMode = 'auto' | 'fast' | 'strict'
export type MemberRole = 'coordinator' | 'planner' | 'worker' | 'verifier' | 'boost'
export type MemberState = 'working' | 'waiting' | 'stopped' | 'killed'
export type TaskStatus = 'pending' | 'ready' | 'in_progress' | 'verifying' | 'done' | 'failed' | 'blocked'
export type BoardTag = 'note' | 'claim' | 'checkpoint' | 'done' | 'blocked' | 'decision' | 'alert'

/** 1. Handoff lifecycle & configuration snapshot delta. */
export interface HandoffStateRecord {
  readonly v: 1
  readonly handoffId: string
  readonly op: 'start' | 'phase' | 'pause' | 'resume' | 'title' | 'budget' | 'finish' | 'fail'
  readonly phase: HandoffPhase
  readonly previousPhase?: HandoffPhase
  readonly mode?: HandoffMode
  readonly objective?: string
  readonly title?: string
  readonly reason?: string
  readonly grillDecisions?: readonly { readonly question: string; readonly answer: string }[]
  readonly budget?: {
    readonly maxSwarmTurns: number
    readonly maxEstimatedCostUsd: number
  }
  readonly ts: number
}

/** 2. Task DAG mutations (append-only task creation & state transitions). */
export interface TaskDagRecord {
  readonly v: 1
  readonly handoffId: string
  readonly op: 'create' | 'assign' | 'status' | 'escalate' | 'evidence'
  readonly taskId: string
  readonly title?: string
  readonly description?: string
  readonly dependsOn?: readonly string[]
  readonly ownedPaths?: readonly string[]
  readonly acceptanceCriteria?: readonly string[]
  readonly assignee?: string | null
  readonly status?: TaskStatus
  readonly attempts?: number
  readonly escalatedToBoost?: boolean
  readonly evidence?: string
  readonly failureReason?: string
  readonly ts: number
}

/** 3. Swarm roster mutations & permanent kill tombstones. */
export interface RosterRecord {
  readonly v: 1
  readonly handoffId: string
  readonly op: 'register' | 'state' | 'model' | 'workspace' | 'kill'
  readonly name: string                    // lowercase /^[a-z0-9][a-z0-9_-]{0,23}$/, not all|coordinator|coordinator-*
  readonly role?: MemberRole
  readonly state?: MemberState
  readonly workerSessionId?: SessionId     // omitted for coordinator (uses root session)
  readonly spawnedBy?: string              // 'coordinator' or parent worker name
  readonly forkedFrom?: string             // optional source member name
  readonly taskId?: string
  readonly ownedPaths?: readonly string[]
  readonly workspaceMode?: 'inherit' | 'share'
  readonly workspacePath?: string          // resolved cwd (root cwd for inherit; worktree path for share)
  readonly tier?: MemberRole
  readonly model?: ModelSelection
  readonly parkedSinceSeq?: number         // set when state === 'waiting'
  readonly parkedMentionsOnly?: boolean
  readonly killReason?: string
  readonly ts: number
}

/** 4. Durable message board entry (V2 multi-channel & structured control reserved). */
export interface BoardPostRecord {
  readonly v: 1
  readonly handoffId: string
  readonly seq: number                     // strictly monotonic 1, 2, 3... per handoffId
  readonly author: string                  // 'coordinator' | 'human' | 'watchdog' | worker name
  readonly authorRole: MemberRole | 'human' | 'system'
  readonly text: string
  readonly mentions: readonly string[]     // normalized targets without '@', e.g. ['verifier', 'all']
  readonly tag: BoardTag
  readonly screenshots: readonly string[]  // extracted verified Win/POSIX Screenshot: paths
  /** V2 Reserved (D4 Option A): defaults to 'main' in MVP. */
  readonly channel: string
  /** V2 Reserved (D4 Option A): optional structured control envelope (e.g., verify/verdict). */
  readonly control?: {
    readonly kind: string
    readonly payload: Record<string, unknown>
  }
  readonly ts: number
}

/** 5. Versioned execution plan & approval record. */
export interface PlanViewRecord {
  readonly v: 1
  readonly handoffId: string
  readonly revision: number                // monotonic 1, 2, ...
  readonly markdown: string
  readonly assumptions: readonly string[]
  readonly risks: readonly string[]
  readonly verificationPlan: string
  readonly approval: 'draft' | 'approved' | 'auto-approved' | 'rejected'
  readonly approvedBy?: 'human' | 'auto'
  readonly feedback?: string
  readonly ts: number
}

declare module '@deepseek-ai/dsh-session-store' {
  interface PluginRecordMap {
    'plugin:dsh-swarm/handoff-state': HandoffStateRecord
    'plugin:dsh-swarm/task-dag': TaskDagRecord
    'plugin:dsh-swarm/roster': RosterRecord
    'plugin:dsh-swarm/board-post': BoardPostRecord
    'plugin:dsh-swarm/plan-view': PlanViewRecord
  }
}
```

### 3.3 Dual `SessionProjection` Architecture (Zod Schemas + Summary Exclusion)

Verified against `dsh-session-projection/src/index.ts:3,451` and `dsh-session-projection/src/types.ts:28-73`:
- `ProjectionDefinition.stateSchema` and `wire.viewSchema` MUST be **Zod** (`zod`) schemas.
- `apply(state, event)` MUST be **pure, synchronous, non-throwing**, and MUST return the **exact same `state` reference (`Object.is`)** for unrelated events so `dsh-session-projection` skips redundant checkpoint serialization and wire broadcasts.
- Heavy state (full board feed, task DAG, plan markdown) MUST be excluded from session-list summaries using `wire: { summary: false }` paired with `SessionProjectionSummaryExcluded<T>` in `SessionProjectionMap`, with **`| null` placed strictly OUTSIDE the wrapper** (`dsh-session-projection/src/types.ts:28-33`).

To keep the Workspace session list featherweight while giving the active session instant zero-polling reactivity, `dsh-swarm` registers **two** complementary projections:

```ts
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'

/** Lightweight summary included in sessions.list & Activity Island (summary: true). */
export interface SwarmSummaryWireView {
  readonly handoffId: string
  readonly active: boolean
  readonly phase: HandoffPhase
  readonly mode: HandoffMode
  readonly title: string
  readonly workingCount: number
  readonly waitingCount: number
  readonly totalMembers: number
  readonly doneTasks: number
  readonly totalTasks: number
  readonly failedTasks: number
  readonly boardSeq: number
  readonly updatedAt: number
}

/** Full reactive state pushed only to opened/followed sessions (summary: false). */
export interface SwarmWireView {
  readonly handoffId: string
  readonly active: boolean
  readonly phase: HandoffPhase
  readonly pausedFromPhase: HandoffPhase | null
  readonly mode: HandoffMode
  readonly objective: string
  readonly title: string
  readonly grillDecisions: readonly { readonly question: string; readonly answer: string }[]
  readonly plan: {
    readonly revision: number
    readonly markdown: string
    readonly assumptions: readonly string[]
    readonly risks: readonly string[]
    readonly verificationPlan: string
    readonly approval: 'draft' | 'approved' | 'auto-approved' | 'rejected'
  } | null
  readonly tasks: readonly ProjectedTask[]
  readonly roster: readonly ProjectedMember[]
  readonly board: {
    readonly headSeq: number
    readonly truncatedBeforeSeq: number      // wire caps recent window (e.g. last 200 posts); full history via RPC
    readonly posts: readonly BoardPostRecord[]
  }
  readonly metrics: {
    readonly turnsUsed: number
    readonly maxSwarmTurns: number
    readonly estimatedCostUsd: number
    readonly maxEstimatedCostUsd: number
    readonly boostEscalations: number
    readonly failovers: number
  }
  readonly failureReason: string | null
  readonly updatedAt: number
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    dshSwarmSummary: SwarmSummaryWireView | null
    /** Note: `| null` strictly outside SessionProjectionSummaryExcluded per dsh-session-projection/src/types.ts:28-33 */
    dshSwarm: SessionProjectionSummaryExcluded<SwarmWireView> | null
  }
}
```

**Host Fold State vs Wire View:**
- `dshSwarm` internal `state` retains the full folded task map, roster map, and board ring/archive metadata plus a `failure: string | null` poison slot (mirroring `dsh-goal/src/index.ts:86,143-156`) so malformed records never crash the projection registry.
- `wire.view(state)` slices the latest 200 board posts (`BOARD_WIRE_WINDOW = 200`) to keep WebSocket projection frames bounded (<64 KiB) even in long overnight `/handoff` runs; older posts remain durably stored in the session log and queryable via `read_board{since, limit}` or the `dshSwarm/getBoardPage` RPC.

### 3.4 Process Restart & Crash Recovery

Because every state transition, task edge, roster assignment, and board post is durably appended to the root session log:
1. When `dsh` restarts and resumes a root session (`agent/created` with `source === 'resume'`), `dsh-session-projection` replays or restores the checkpointed `dshSwarm` state synchronously before the first turn.
2. `DshSwarmService` inspects `dshSwarmProjection.stateOf(root.session)`. If `active === true`:
   - Re-attaches coordinator scoped tools, write-scope rules (none for coordinator unless configured), stop-gate, and dynamic system prompt section onto `root.ctx`.
   - Reconciles every non-`killed` member in `roster`: any member that was `working` or `waiting` before the crash is reconciled in-memory as **`stopped`** (preserving its `workerSessionId` and `parkedSinceSeq`), and wakes lazily via `ctx.agents.resume({ resumeSessionId, setup })` the next time it is `@mentioned` or when the user runs `/handoff resume`.
   - If the handoff was mid-execution when the process died, transitions durably to `PAUSED` (or auto-resumes only if explicitly triggered by the user) so a cold restart never spends surprise API tokens without consent.

---

## 4. Kernel Layer 2 — `SwarmSessionManager` & `boost` Model Router

### 4.1 `SwarmSessionManager` (Decision 1 Option B — Dedicated Manager on `ctx.agents`)

`SwarmSessionManager` manages worker sessions directly on `ctx.agents` (`dsh-agent/src/index.ts:67-196`) rather than wrapping `dsh-subagent`, completely eliminating subagent depth/nesting limits, rigid parent-only forks, and hardcoded `subagent` catalog checks.

#### 4.1.1 Verified `origin: 'side'` Creation Recipe

Every worker session is created with:

```ts
const workerSessionId = brandString<SessionId>(`swarm-${handoffShortId}-${name}-${randomUUID().slice(0, 8)}`)

const handle = await ctx.agents.create({
  sessionId: workerSessionId,
  meta: {
    origin: 'side',                  // Hidden from Workspace sidebar/search (dsh-api-session-controller/src/list.ts:181-183, dsh-client-ui-workspace/src/client/tree.ts:19,255)
                                     // Yet directly openable via ctx.uiWorkspace.openSession(id) without subagent/catalog-diagnostic error (dsh-api-session-controller/src/history.ts:72-98)
    parentSession: rootAgent.id,
    cwd: resolvedWorkspacePath,
    delegationDepth: (rootAgent.session.header.delegationDepth ?? 0) + 1,
  },
  agentOptions: {
    provider: initialModel.provider,
    model: initialModel.model,
    ...(initialModel.reasoningEffort ? { reasoningEffort: initialModel.reasoningEffort } : {}),
  },
  setup: async (agentCtx, workerAgent) => {
    // 1. Suppress title-LLM calls permanently (dsh-session-title/src/index.ts:565)
    workerAgent.session.append('session/title', {
      title: `@${name} · ${roleLabelZh(role)}`,
      messageSeqs: [],
      source: { kind: 'user' },
    })

    // 2. Install model-switch notice middleware (dsh-agent/src/model-selection.ts:160-180)
    installModelSelection(agentCtx)

    // 3. Install role-scoped tools (post_message, read_board, swarm_wait, optional swarm/handoff_task)
    registerWorkerTools(agentCtx, workerAgent, descriptor)

    // 4. Install Hard Write-Scope Guard + mandatory `origin: 'side'` competing/interactive tool deny-list.
    //    CRITICAL: Because workers use `origin: 'side'` (not `'subagent'`), `dsh-user-questions/src/index.ts:164`
    //    and `dsh-tool-goal/src/authority.ts:66` do NOT automatically block `ask_user_question` or goal tools,
    //    nor are `dsh-base`'s subagent/workflow/team tools hidden! `tools.restrict({ deny })` safely accepts
    //    any name even when absent in minimal profiles (`dsh-tools/src/index.ts:267`).
    installWriteScopeGuard(agentCtx, descriptor)
    agentCtx.tools.restrict({
      deny: [
        'ask_user_question',
        'create_goal',
        'update_goal',
        'subagent',
        'subagent_fork',
        'list_subagent_models',
        'send_message',
        'list_agents',
        'wait_agent',
        'interrupt_agent',
        'workflow',
        'team_task_create',
        'team_task_list',
        'team_task_get',
        'team_task_update',
        ...(role === 'verifier' ? ['write', 'edit', 'apply_patch'] : []),
      ],
    })

    // 5. Install scoped system prompt section + turn-stopping gate + 429 failover listener
    installSwarmPromptSection(agentCtx, rootAgent.id, descriptor)
    installWorkerStopGate(agentCtx, rootAgent.id, name)
    installFailoverListener(agentCtx, rootAgent.id, name)
  },
})
```

#### 4.1.2 Title-LLM Suppression & Non-`'user'` Message Source

Per `dsh-session-title/src/index.ts:139,500,565`, `dsh-session-title` skips title generation whenever a session already carries a `session/title` with `source.kind === 'user'` OR when incoming messages do not have `source.kind === 'user'`. `dsh-swarm` applies **both** defenses:
1. Pre-seeds `session/title` (`source: { kind: 'user' }`) in `setup` (zero extra LLM call on worker creation).
2. Declares a custom `MessageSourceMap` variant `'dsh-swarm-dispatch'` for all coordinator briefs, board wakeups, and watchdog nudges:

```ts
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'dsh-swarm-dispatch': {
      kind: 'dsh-swarm-dispatch'
      handoffId: string
      reason: 'brief' | 'board-wake' | 'failover-continue' | 'watchdog-nudge' | 'stop-gate'
      fromSeq?: number
      toSeq?: number
    }
  }
}
```

#### 4.1.3 Auto-Resume Trap Prevention (Clean Shutdown Settle Protocol)

**Critical Verified Edge Case:** `dsh-session-auto-resume/src/index.ts:228` skips only `origin === 'subagent'`—it **does** observe `origin === 'side'` sessions! At line `242`:
```ts
if (reason.kind !== 'aborted' || reason.reason.kind !== 'disposed') this.mark(session.id, false)
```
If `handle.dispose()` is called while a side worker is actively running, `dsh-agent-loop` records `turn/end` with `aborted/disposed`, causing `dsh-session-auto-resume` to flag that dead worker session as an interrupted session needing auto-resume!

**Mandatory `SwarmSessionManager.settleAndDispose(entry)` Protocol:**
```ts
async settleAndDispose(entry: LiveWorkerEntry): Promise<void> {
  // Step 1: If running or holding pending inbox work, cancel with cause { kind: 'parent' }
  //         so turn/end records aborted/parent -> auto-resume line 242 calls mark(id, false)!
  if (entry.handle.agent.status === 'running'
      || entry.handle.agent.inbox.nextTurn.length > 0
      || entry.handle.agent.inbox.nextStep.length > 0) {
    entry.handle.agent.cancel({ kind: 'parent' })
  }
  // Step 2: Await complete driver quiescence BEFORE disposal
  await entry.handle.agent.whenIdle()
  // Step 3: Safe to dispose handle; zero active turn exists so no aborted/disposed event is ever emitted
  await entry.handle.dispose()
}
```
This same protocol runs on: worker `kill`, idle eviction, `/handoff cancel`, root `agent/disposed`, and plugin unload (`ctx.on('dispose')`).

#### 4.1.4 Arbitrary Sibling & Coordinator `fork`

Unlike `dsh-subagent` (which only forks the immediate parent), `SwarmSessionManager` supports `fork: "<member>" | "coordinator"` by reading an exact immutable cut through `ctx.sessionQuery.observeSession()` (`dsh-session-query/src/observation.ts:17-52,110-172`):

```ts
async buildForkSeed(sourceSessionId: SessionId, signal?: AbortSignal): Promise<{
  seed: readonly SessionEvent[]
  inheritedEventCount: SessionLogOffset
  parentSource: { sessionId: SessionId; endSeq: SessionLogOffset }
}> {
  const query = this.ctx.get('sessionQuery')
  if (query === undefined) {
    throw new Error('dsh-swarm: fork requires ctx.sessionQuery; omit fork to spawn a fresh worker')
  }
  using obs = await query.observeSession(sourceSessionId, { projectionMode: 'none', signal })
  // Read full contiguous events uniformly from the exact cut (works for both live & prepared via ReadonlySessionData.readEvents, dsh-session-data/src/data.ts:177)
  const rawEvents = await obs.data.readEvents()
  // Strip any in-flight trailing open tool call / unpaired turn if source is currently mid-step:
  // cut cleanly at the last completed turn/end or assistant/message boundary.
  const cleanPrefix = trimToBalancedTurnBoundary(rawEvents, obs.persistedEventCount)
  const endSeq = SessionLogOffset(cleanPrefix.length)
  return {
    seed: cleanPrefix,
    inheritedEventCount: endSeq,
    parentSource: { sessionId: sourceSessionId, endSeq },
  }
}
```
Passing `meta: { origin: 'side', parentSession: sourceSessionId, isSeeded: true, cwd }`, `inheritedEventCount`, `seed`, and `parentSource` into `ctx.agents.create()` (`dsh-agent/src/index.ts:81-108`) gives the forked worker a warm prefix copy of any teammate's or coordinator's reasoning history without duplicating storage on disk!

#### 4.1.5 Zero-Cost `waiting`, Idle Eviction, Cold `resume`, Permanent `kill` & Concurrency Queue

| Worker State | Live in Memory? | Token Cost | Transition Rules |
|---|---|---|---|
| **`working`** | Yes (`AgentHandle`) | Active LLM steps | Holds 1 slot in the bounded concurrency semaphore (`maxConcurrentWorkers`, default `4`). |
| **`waiting`** | Yes (idle `AgentHandle`) | **0 tokens** | Entered when worker calls `swarm_wait` (`exec.concludeTurn()`). Releases concurrency slot immediately. Wakes in <1ms via `agent.followup(deltaMsg)` when a matching board post lands. |
| **`stopped`** | No (evicted or post-restart) | **0 tokens, 0 RAM** | Entered after `idleEvictMs` (default `5 min`) of quiet `waiting` via clean `settleAndDispose()` OR after host process restart. Automatically revived via `ctx.agents.resume({ resumeSessionId, setup })` when a matching `@mention` or `@all` arrives, receiving all unread posts since `parkedSinceSeq`. |
| **`killed`** | No (permanently disposed) | **0 tokens, 0 RAM** | Terminal tombstone in `'plugin:dsh-swarm/roster'`. Removes owned `share` worktree after verifying/landing changes. Any attempt to wake, `@mention`, or re-`add` a killed name fails loudly (`name "<x>" was permanently killed; choose a new name`). |

**Bounded Concurrency Queue (`WakeupScheduler`):**
- Maintains `activeRunningCount <= config.maxConcurrentWorkers` per host (or per handoff).
- Priority order when slots free up:
  1. `coordinator` wakeups (never starved behind workers)
  2. `verifier` / `boost` wakeups (unblocks completion fastest)
  3. `worker` wakeups (FIFO, coalescing multiple missed board posts `#a..#b` into ONE compact wakeup prompt!)
- **Coalescing invariant:** If a worker is queued (or `working`) while 3 board messages targeting it arrive (`#12`, `#14`, `#15`), it receives **one** batched delta (`#12..#15`) upon wakeup rather than 3 separate LLM turns.

---

### 4.2 Adaptive `boost` Model Router (Decision 2 Option A)

#### 4.2.1 Role-Tier Resolution & Capability Discovery

`ModelRouter` resolves concrete `ModelSelection` (`{ provider, model, reasoningEffort? }`) for five semantic tiers:

| Tier | Default Assignment Strategy | Purpose |
|---|---|---|
| **`coordinator`** | Inherits root session's selected model (or `config.tiers.coordinator`) | High-level decomposition, board synthesis, user communication |
| **`planner`** | Strongest reasoning model available (e.g., `reasoningEffort: 'high'` or reasoning-capable model from `ctx.llm.listModels()`) | `GRILL` design decisions, architecture planning, DAG ownership split |
| **`worker`** | Fast, cost-efficient coding model (inherits root or `config.tiers.worker` with standard reasoning effort) | Parallel file implementation, unit test writing, scoped edits |
| **`verifier`** | Independent high-precision model (`config.tiers.verifier` or `planner`-class reasoning effort) | Read-only adversarial audit, test execution, acceptance verification |
| **`boost`** | Maximum capability / reasoning tier (`config.tiers.boost`, or highest reasoning effort supported by `ctx.llm.resolveModelInfo()`) | Automatic escalation on stubborn slice failures (`attempts >= 2`) or explicit `/handoff boost` |

**Zero-Config Out-of-the-Box Behavior:**
- If the user configures **no** explicit `config.tiers.*` overrides, `ModelRouter` inspects:
  1. `rootAgent.model.current()` / `ctx.agentDefaultModel?.currentSelection()` (`dsh-agent-default-model/src/index.ts:68`) as the baseline route.
  2. `ctx.llm.resolveModelInfo(provider, model)` (`dsh-llm/src/index.ts:755-860`) to inspect supported `reasoning.efforts`! When the active provider/model supports multi-level `reasoningEffort` (e.g. `low`/`medium`/`high` or `deepseek-reasoner` alongside `deepseek-chat` in `ctx.llm.listModels(provider)` at `dsh-llm/src/index.ts:700`), `ModelRouter` automatically differentiates `worker` (standard/fast) vs `planner`/`verifier`/`boost` (maximum reasoning) without requiring a single line of user config!
  3. Any explicit `config.tiers.<role>` override is validated against `ctx.llm.listProviders()` (`dsh-llm/src/index.ts:465`) and gracefully falls back to the root selection with a warning if the configured provider is currently unavailable.

#### 4.2.2 Automatic `boost` Escalation (Challenge-Verify Loop)

When a task in `'plugin:dsh-swarm/task-dag'` transitions to `failed` or is rejected by `verifier`:
1. `attempts` increments durably.
2. When `attempts >= config.autoBoostAfterFailures` (default `2`):
   - Marks `escalatedToBoost: true` on the task record.
   - Upgrades the assigned worker (via `agent.model.select(boostSelection)`) OR recommends/spawns a dedicated `boost` specialist with an adversarial root-cause prompt ("Prior 2 attempts failed with `<evidence>`; assume the previous hypothesis is wrong, reproduce directly, isolate the exact root cause, and submit a minimal verified fix").
   - Pairs the escalated fix with an independent `verifier` pass before the task can reach `done`.

#### 4.2.3 Source-Verified 429 / Quota Failover Mechanism

**Critical Verified `dsh-agent-loop` Behavior (`dsh-agent-loop/src/agent.ts:291,431-432,530-545`):**
- `prepareStep()` captures `const selection = this.model.current()` ONCE at line `291`.
- Inside `step()`, the `while (true)` retry loop calls `this.prepareRequest(turn, step, decision.selection, signal)` at line `432` using that **same pinned `decision.selection`**.
- Furthermore, `'agent/request'` is `@deprecated` and forbids changing `provider`/`model`/`reasoningEffort` (`dsh-agent/src/runtime-types.ts:355-366`), and `llm/stream` loop requests arrive **deep-frozen** (`dsh-llm/src/index.ts:70-74`).

Therefore, calling `agent.model.select(fallback)` and returning `{ kind: 'retry' }` from `agent/request-error` **WOULD NOT SWITCH MODELS**—it would infinitely retry the stale failed model!

**Correct Log-Pure Failover Protocol:**
```ts
agentCtx.on('agent/request-error', async ({ agent, provider, failure }, next) => {
  const isQuotaOrRateLimit =
    failure.status === 429
    || failure.code === 'RATE_LIMIT'
    || failure.code === 'QUOTA_EXCEEDED'
    || failure.code === 'OVERLOADED'

  if (!isQuotaOrRateLimit) return next()

  // Let built-in transient backoff exhaust first unless it's a hard quota error;
  // once fallback is warranted:
  const current = agent.model.current()
  const fallback = router.selectFailover(role, current, failure.providerRetryAfterMs)
  if (fallback === undefined) return next()

  // 1. Mark failed route cooling down (honoring failure.providerRetryAfterMs or 60s default)
  router.markCoolingDown(provider, current?.model, failure.providerRetryAfterMs ?? 60_000)

  // 2. Durably record the new model selection for the NEXT step (dsh-agent/src/model-selection.ts:113)
  agent.model.select(fallback)
  await recordModelSwitchOnRoster(rootSession, memberName, fallback, `429/quota failover from ${provider}/${current?.model}`)

  // 3. Schedule ONE continuation wake AFTER this failed turn settles cleanly to idle.
  //    Do NOT return { kind: 'retry' } (which would reuse stale decision.selection at agent.ts:432)!
  schedulePostFailureContinuation(agent, {
    from: `${provider}/${current?.model}`,
    to: `${fallback.provider}/${fallback.model}`,
  })

  // Return undefined so the failed attempt closes cleanly, freeing prepareStep() on the next turn
  // to read agent.model.current() -> fallback (and installModelSelection injects the model-change notice).
  return undefined
})
```
A per-turn failover counter cap (`maxFailoversPerTurn = 2`) prevents ping-pong loops if all configured routes are rate-limited; if exhausted, the worker posts `[blocked]` to `@coordinator` and pauses cleanly.

#### 4.2.4 Budget Guardrails

Every `assistant/message` with `usage` on the root session and every managed `origin: 'side'` worker session updates an in-memory cost accumulator (backed by `ctx.llm.resolveModelInfo()` / configured pricing table fallback) and increments `turnsUsed`:
- **80% Soft Warning:** Appends a system notice to the board (`[alert] 已使用 80% 轮次/预算，请收口剩余任务并进入验证阶段`).
- **100% Hard Guardrail:** Automatically transitions handoff to `PAUSED` (`reason: 'budget_limit_reached'`), cleanly settles active workers, and notifies the user with exact usage metrics and a one-click **"提高预算并继续"** / `/handoff resume --add-turns 40` path.

---

## 5. Kernel Layer 3 — Handoff Protocol, Tool Contracts, Write-Scope Guard, Stop-Gate & Watchdog

### 5.1 Entry Points, `/swarm` Alias, Headless CLI & `/goal` Coexistence

#### 5.1.1 Slash Commands (`/handoff` and `/swarm`)

Registered globally via `ctx.commands.register()` (`dsh-commands/src/index.ts:61-78`) with Simplified Chinese descriptions and input hints:

| Command | Grammar | Behavior |
|---|---|---|
| `/handoff <目标>` | Start new autonomous handoff (mode = `config.defaultMode`) | Initializes `'plugin:dsh-swarm/handoff-state'`, attaches coordinator scoped tools & prompt, scope-denies competing `dsh-base` subagent tools on `root.ctx` for the handoff lifetime, disarms any active `/goal`, pushes `dshSwarmSummary`/`dshSwarm` projection (which the Browser Client observes to auto-open the right-sidebar tab), and queues the initial coordinator turn (`GRILL` or `PLAN`/`EXECUTE` fast-path). |
| `/handoff --fast <目标>` | Skip `GRILL`, go straight to `PLAN` -> `EXECUTE` (auto-approve plan) | Ideal for well-specified engineering tasks. |
| `/handoff --strict <目标>` | Require explicit human plan approval + mandatory independent `verifier` | High-assurance production changes. |
| `/handoff status` | Print compact Chinese status table (phase, tasks, roster, cost, last 5 board posts) | Zero LLM tokens; returns `CommandResult { kind: 'success', text }`. |
| `/handoff plan` | Display latest plan revision & acceptance criteria | Zero LLM tokens. |
| `/handoff pause` | Transition to `PAUSED`, cleanly settle all active workers (`cancel({ kind: 'parent' })` + `whenIdle()`) | Safe instant brake; preserves all state & worker sessions for later resume. |
| `/handoff resume [说明]` | Resume from `PAUSED` (or post-crash state), optionally injecting human steering note | Re-arms stop-gate & watchdog; wakes coordinator with missed board delta. |
| `/handoff boost [taskId]` | Manually escalate current handoff or specific task to `boost` tier | Switches active worker/verifier to `boost` model on next step. |
| `/handoff cancel` | Permanently terminate current handoff, settle & dispose all workers, clean worktrees | Marks handoff `FAILED` (`reason: 'user_cancelled'`); releases coordinator scoped tools. |
| `/swarm ...` | Exact alias for `/handoff ...` | Muscle-memory compatibility for Antigravity `/swarm` users; does not collide with built-in `/team`. |

#### 5.1.2 Headless CLI Support (`dsh headless "/handoff ..."` / Non-Interactive Execution)

In headless one-shot CLI runs (`dsh headless "/handoff <目标>"` or `dsh --profile <headless-profile> "/handoff <目标>"` — verified against `dsh/src/args.ts:162-195` and `dsh-headless/src/startup.ts:53-65`, where `dsh` takes positional `[task...]` arguments and has no `-p` flag):
1. A lightweight global `agent/pre-step` listener inspects the first step's incoming `'user'` text; if it starts with `/handoff ` or `/swarm ` and no `command/run` handled it, the listener intercepts it, boots the handoff kernel identically to the slash command (including scope-denying competing `dsh-base` subagent tools on `root.ctx` until the handoff finishes/cancels), and rewrites the admitted message into the structured coordinator kickoff prompt.
2. **Non-Interactive `GRILL` Auto-Bypass:** When `ctx.get('userQuestions') === undefined` OR (in web mode) `ctx.get('typertGateway')?.hasLiveClient() === false` and no TUI interactive answerer is mounted, `handoff_plan` and `GRILL` automatically switch to `auto` mode: the coordinator documents its explicit assumptions in `PlanViewRecord.assumptions`, self-approves (`approval: 'auto-approved'`), and proceeds autonomously without blocking on an unanswerable prompt!

#### 5.1.3 `/goal` Coexistence Interlock (Verified Trap Fix)

**Verified Interaction (`dsh-goal-round-driver/src/index.ts:177-180,274-301`):**
`dsh-goal-round-driver` does NOT use `agent/turn-stopping`. Instead, it listens to `agent/status === 'idle'` and checks `await ctx.subagents.waitForTreeWork(agent)`. Because `dsh-swarm` workers are `origin: 'side'` sessions managed by `SwarmSessionManager` (not `ctx.subagents`), `waitForTreeWork(rootAgent)` returns `false`! If a user had an armed `/goal` on the same session when starting `/handoff`, `goal-round-driver` would fire spurious goal rounds every time the coordinator parks on `swarm_wait`!

**Exact Fix:** Inside `/handoff` activation:
```ts
const goals = ctx.get('goals')
if (goals !== undefined) {
  const activeGoal = goals.get(rootAgent)
  if (activeGoal !== undefined && activeGoal.activation === 'armed') {
    goals.disarm(rootAgent) // dsh-goal/src/index.ts:292 — removes process-local continuation authority without deleting user's goal
    // Emit clear Chinese notice: "检测到当前会话已启用 /goal 自动续跑，已自动解除其自动续跑以免与 /handoff 冲突；完成后可使用 /goal resume 恢复。"
  }
}
```

---

### 5.2 Complete LLM Tool Contracts

All `dsh-swarm` tools obey `ToolDefinition` (`dsh-tools/src/contracts.ts:57-160`):
- `host: 'independent'` (runs identically regardless of remote/local exec host selection).
- Strict lossless-JSON `output.schema` + pure `output.render(args, value)` returning concise model-facing text blocks.
- Scoped registration via `agent.ctx.tools.register(...)` — **zero global registration**.

#### Role Tool Visibility Matrix

| Tool Name | `coordinator` | `planner` | `worker` | `verifier` | `boost` | `isConcurrencySafe` |
|---|---|---|---|---|---|---|
| `swarm` | Full (`status`/`models`/`add`/`model`/`kill`/`title`) | `status`/`models` | `status`/`models`/`add` (helpers), `model`/`kill` (own helpers only) | `status`/`models` | Same as assigned role | `args.action === 'status' \|\| args.action === 'models'` |
| `post_message` | Yes | Yes | Yes | Yes | Yes | **`false` (CRITICAL)** |
| `read_board` | Yes | Yes | Yes | Yes | Yes | `true` |
| `swarm_wait` | Yes | Yes | Yes | Yes | Yes | **`false` (CRITICAL)** |
| `handoff_plan` | Full (`propose`/`update`/`approve`/`get`) | `propose`/`update`/`get` | `get` | `get` | `get` | `args.action === 'get'` |
| `handoff_task` | Full (`create`/`assign`/`update`/`complete`/`fail`/`list`) | `create`/`list` | `claim`/`update`/`complete`/`fail`/`list` | `update`/`complete`/`fail`/`list` | Full on assigned task | `args.action === 'list'` |
| `handoff_phase` | Full (`transition`/`status`) | `status` | `status` | `status` | `status` | `args.action === 'status'` |

#### Detailed Tool Specifications

1. **`swarm`** — Manage swarm roster & worker lifecycle.
   - **Parameters:**
     - `action`: `'status' | 'models' | 'add' | 'model' | 'kill' | 'title'` (required)
     - `name?`: string (`/^[a-z0-9][a-z0-9_-]{0,23}$/`, forbidden: `all`, `coordinator`, `coordinator-*`, `human`, `watchdog`)
     - `role?`: `'worker' | 'verifier' | 'planner' | 'boost'` (default `'worker'`, for `add`)
     - `brief?`: string (required for `add`; posted publicly to board as `@<name> <brief>`)
     - `ownedPaths?`: `string[]` (required for `role: 'worker'` on `add` when `workspace: 'inherit'`; validated non-overlapping with active workers!)
     - `taskId?`: string (optional DAG task binding)
     - `tasks?`: `string[]` (sharded fan-out `<name>-1..k`, each paired with `brief` and optional per-shard `ownedPaths`)
     - `n?`: integer `1..8` (homogeneous copies `<name>-1..n`)
     - `fork?`: string (`'coordinator'` or existing member name)
     - `workspace?`: `'inherit' | 'share'` (default from config `'inherit'`)
     - `tier?`: `'planner' | 'worker' | 'verifier' | 'boost'` (semantic tier override)
     - `model?`: string (`"<provider>/<model>"` or model id from `action: 'models'`, for `add`/`model`)
     - `title?`: string (for `action: 'title'`, coordinator only)
     - `all?`: boolean (for `action: 'models'`)
   - **Ownership Enforcement:** A worker calling `kill` or `model` on a member it did not spawn (`member.spawnedBy !== callerName`) is rejected with a clear error. `title` is coordinator-only.
   - **Disjoint Ownership Validation:** On `add` with `workspace: 'inherit'`, if two active (`working`/`waiting`/`stopped`) workers declare overlapping `ownedPaths` (e.g., `src/server/` and `src/server/router.ts`), `swarm.add` rejects loudly before spawning unless `workspace: 'share'` is selected or the earlier worker is killed/re-scoped.

2. **`post_message`** — Append a message to the durable shared board and wake `@mentioned` peers.
   - **Parameters:** `text: string` (required, max 16 KiB), `tag?: BoardTag` (auto-inferred from leading `[done]` / `[checkpoint]` / `[blocked]` / `[claim]` if omitted), `channel?: string` (default `'main'`).
   - **Semantics:** `isConcurrencySafe: () => false` (guarantees sequential execution when paired with `swarm_wait` in the same assistant step!). Atomically allocates `nextSeq = headSeq + 1`, parses `@mentions` and `Screenshot: <path>` references, appends `'plugin:dsh-swarm/board-post'`, updates waiter table, and dispatches wakeups to matching sleeping/stopped peers. Returns `{ seq, deliveredTo, wakeQueued }`.

3. **`read_board`** — Read board feed or compact roster snapshot.
   - **Parameters:** `since?: number` (return oldest posts with `seq > since`), `limit?: number` (default `20`, max `100`), `seqs?: number[]` (exact targeted fetch ignoring `since`/`limit`), `channel?: string` (default `'main'`), `status?: boolean` (return roster snapshot instead of messages).
   - **Semantics:** `isConcurrencySafe: () => true`. Pure O(1) read from `dshSwarm` projection (falls back to `await rootSession.readEvents()` only when requesting `since`/`seqs` older than the projection's 200-post wire window).

4. **`swarm_wait`** — Park at zero token cost until a relevant board post arrives.
   - **Parameters:** `since: number` (required — highest `seq` the caller has already read), `mentions_only?: boolean` (default `true`; wakes only on `@<self>`, `@<group-prefix>`, or `@all`; `false` wakes on any post).
   - **Atomic Race-Free Protocol (`isConcurrencySafe: () => false`):**
     1. Synchronously checks board posts with `seq > since` matching `(self, mentions_only)` (excluding caller's own posts).
     2. **Immediate wake branch (anti-missed-wakeup):** If `>= 1` matching post already landed while the caller was working, returns `{ wokeImmediately: true, headSeq, posts }` and does **NOT** call `exec.concludeTurn()`!
     3. **Sleep branch:** Otherwise, records `waiters.park(memberName, { since, mentionsOnly })`, appends `'plugin:dsh-swarm/roster'` (`op: 'state', state: 'waiting', parkedSinceSeq: since, parkedMentionsOnly: mentionsOnly`), releases the worker's concurrency slot, and calls **`exec.concludeTurn()`** (`dsh-tools/src/contracts.ts:366`)! The turn closes cleanly with zero extra LLM calls.

5. **`handoff_plan`** — Propose, update, inspect, or submit the execution plan for approval.
   - **Parameters:** `action: 'propose' | 'update' | 'approve' | 'get'`, `markdown?`, `assumptions?`, `risks?`, `verificationPlan?`.
   - **Interactive Plan Approval Integration:** When `action === 'propose'` in interactive `strict` or `auto` (non-fast) mode and `ctx.userQuestions` is available with a live client, calls `ctx.userQuestions.ask()` using native `intent: { kind: 'plan-review', approve: '批准并开始执行', callId: exec.callId }` (`dsh-user-questions/src/types.ts:25-36`) with options `['批准并开始执行', '需要修改方案']`. In headless or `--fast` mode, commits `approval: 'auto-approved'` immediately and returns `{ approved: true, mode: 'auto' }`.

6. **`handoff_task`** — Manage the structured Task DAG.
   - **Parameters:** `action: 'create' | 'assign' | 'claim' | 'update' | 'complete' | 'fail' | 'list'`, `taskId?`, `title?`, `description?`, `dependsOn?: string[]`, `ownedPaths?: string[]`, `acceptanceCriteria?: string[]`, `assignee?`, `status?`, `evidence?`, `reason?`.
   - **Invariants:**
     - `create` runs Kahn's topological sort (`src/shared/dag.ts`); rejects cycles or unknown `dependsOn` IDs synchronously.
     - Automatically promotes `pending` -> `ready` whenever all `dependsOn` tasks reach `done`.
     - `complete` from a `worker` transitions to `verifying` (when a verification policy requires independent sign-off) or `done` (for trivial/fast mode); only `verifier` or `coordinator` (after verifying) may mark a verified slice `done` in `strict`/`auto` mode.
     - `fail` increments `attempts`; when `attempts >= config.autoBoostAfterFailures`, sets `escalatedToBoost: true` and returns `{ escalateRecommended: true, boostTier }`.

7. **`handoff_phase`** — Controlled phase state-machine transitions.
   - **Parameters:** `action: 'transition' | 'status'`, `to?: HandoffPhase`, `reason?: string`.
   - **Preconditions:**
     - `PLAN -> EXECUTE`: requires an approved plan (`approval === 'approved' | 'auto-approved'`) and `>= 1` task (or explicit fast-path marker).
     - `EXECUTE -> VERIFY`: requires zero tasks in `pending | ready | in_progress`.
     - `VERIFY -> SYNTHESIZE`: requires zero tasks in `verifying | failed | blocked` (or explicit human waiver recorded on board).
     - `SYNTHESIZE -> DONE`: automatically settles & disposes any remaining live non-killed workers cleanly (via `settleAndDispose`) and emits final handoff completion record.

---

### 5.3 Hard Write-Scope Guard & Optional `SwarmWorkspaceManager` (Decision 3 Option A)

#### 5.3.1 Monotonic `agent.ctx.tools.guard()` Enforcement

Installed on every worker's `agent.ctx` via `agentCtx.tools.guard(exec => ...)` (`dsh-tools/src/index.ts:583-600`). Because Cordis tool guards evaluate **after** `tools/pre-execute` and approval presets, even a `yolo`/permissive approval preset **cannot** bypass `dsh-swarm`'s write-scope isolation!

**Verified `dsh-base` Tool Surface Covered:**

| Tool Name | Verified Source | Path Extraction & Guard Logic |
|---|---|---|
| `write` | `dsh-tool-fs/src/write.ts:21,66` | Extracts `args.file_path`; resolves against `workerCwd`; asserts canonical path is inside workspace root AND inside `worker.ownedPaths`. |
| `edit` | `dsh-tool-fs/src/edit.ts:32,79` | Extracts `args.file_path`; same canonical containment check. |
| `apply_patch` | `dsh-tool-fs/src/apply-patch.ts:21,34` | Parses every `*** Add File: <p>`, `*** Update File: <p>`, `*** Move to: <p>`, `*** Delete File: <p>` header in `args.input`; ALL targets must satisfy canonical containment. |
| `bash` | `dsh-tool-bash/src/index.ts:5,320` | Deterministic write-command & redirection guard (see below). |
| `pwsh` | `dsh-tool-pwsh/src/index.ts:64,304` | Deterministic PowerShell write-cmdlet, redirection & git-mutation guard (see below). |
| `read`, `read_image`, `glob`, `grep` | `dsh-tool-fs`, `dsh-tool-fs-search` | Always allowed (read-only across workspace so workers can inspect interfaces/types outside their write scope). |

**Cross-Platform Canonical Path Containment Algorithm (`src/server/write-scope-guard.ts`):**
1. Strip Windows extended-length prefix (`\\?\`) and normalize separators to POSIX `/`.
2. Resolve relative paths against `workerCwd` (`path.resolve(workerCwd, rawPath)`).
3. Walk upward to the deepest existing ancestor and call `fs.realpathSync.native()` to defeat symlink/junction escapes (both POSIX symlinks and Windows NTFS directory junctions), then re-append the non-existent tail segments.
4. On `process.platform === 'win32'`, compare drive letters & path prefixes **case-insensitively** (`F:/Code/...` === `f:/code/...`).
5. Require `canonicalPath` to be inside `canonicalWorkspaceRoot` AND match at least one `ownedPath` (exact file match or directory prefix + `/`, or compiled glob matcher).

**Deterministic `bash` & `pwsh` Mutation Guard:**
- **Always denied for `inherit`-mode workers** (unless the command targets only verified paths inside `ownedPaths`, or explicitly allowed temp/build dirs like `dist/`, `.cache/`):
  - Destructive Git mutations: `git checkout`, `git reset`, `git clean`, `git stash`, `git rebase`, `git merge`, `git commit`, `git push`, `git apply` (only coordinator/workspace-manager performs git commits or branch merges!).
  - Unscoped shell file writes: redirections (`>`, `>>`, `1>`, `2>`, `*>`), `tee`, `sed -i`, `perl -i`, `python -c ... open(..., 'w')`, `node -e ... writeFile`, `mv`, `cp`, `rm`, `del`, `Remove-Item`, `Set-Content`, `Add-Content`, `Out-File`, `Move-Item`, `Copy-Item`, `New-Item`, `[IO.File]::Write*`.
- **Safe allowed shell commands:** Build/test/typecheck/lint runners (`npm test`, `pnpm test`, `vitest`, `tsc --noEmit`, `eslint`, `cargo test`, `pytest`, `git status`, `git diff`, `git log`).
- **Actionable Denial Message:** Returns `{ code: 'DSH_SWARM_WRITE_SCOPE_DENIED', reason: '写入路径 "<path>" 超出你的 ownedPaths ([...])。请改用 write/edit/apply_patch 修改你负责的文件，或在消息板 @coordinator 申请扩大写入范围。' }`.

**Mandatory `origin: 'side'` Worker & Active Coordinator Tool Restrictions (`dsh-tools/src/index.ts:267,273-296`):**
- **All `origin: 'side'` Workers:** Because `dsh-user-questions/src/index.ts:164` and `dsh-tool-goal/src/authority.ts:66` guard only `origin === 'subagent'`, every worker's `setup()` MUST call `agentCtx.tools.restrict({ deny: ['ask_user_question', 'create_goal', 'update_goal', 'subagent', 'subagent_fork', 'list_subagent_models', 'send_message', 'list_agents', 'wait_agent', 'interrupt_agent', 'workflow', 'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update'] })` so workers cannot pop surprise interactive prompts, mutate goals, or bypass `SwarmSessionManager` via `dsh-base`'s competing subagent/team tools.
- **Hard Read-Only Verifier Enforcement:** Every `role: 'verifier'` agent extends that deny list with `['write', 'edit', 'apply_patch']` (`dsh-tools/src/index.ts:273-296`), completely removing file-mutation tool schemas from the verifier's LLM tool list so it physically cannot "silently fix" bugs instead of reporting them!
- **Active Coordinator (`root.ctx`) Scope Guard:** While a `/handoff` is active on a root session, `DshSwarmService` holds a disposable `root.ctx.tools.restrict({ deny: ['subagent', 'subagent_fork', 'list_subagent_models', 'send_message', 'list_agents', 'wait_agent', 'interrupt_agent'] })` effect (disposed automatically when `/handoff` reaches `DONE`/`FAILED` or cancels), guaranteeing the coordinator always delegates through `dsh-swarm`'s `swarm` tool rather than accidentally spawning unmanaged `dsh-subagent` trees.

#### 5.3.2 Optional Non-Mutating `SwarmWorkspaceManager` (`workspace: 'share'`)

When a task explicitly needs isolated concurrent builds or overlapping file edits (`swarm{action:'add', workspace:'share'}`):
1. **Pre-flight Check:** Verifies `git --version` succeeds, `git rev-parse --is-inside-work-tree` is `true`, and `rootCwd` has a valid `HEAD`. If any check fails (non-git folder, empty repo with zero commits, or worktree creation error), **immediately and transparently falls back to `workspace: 'inherit'` + Write-Scope Guard** and posts a `[note]` on the board explaining the fallback.
2. **Non-Mutating Provisioning:** Runs `git worktree add --detach "<rootCwd>/.dsh-swarm/worktrees/<name>-<shortId>" HEAD` (ensuring `.dsh-swarm/` is added to `.git/info/exclude`—never polluting `.gitignore` or the user's tracked working tree!). Unlike `dsh-experimental-worktree`, it **never** modifies the user's current branch or staged index.
3. **Landing & Cleanup:** Before `kill`, `SwarmWorkspaceManager.exportPatch(worktreePath)` captures `git diff HEAD` (plus untracked files) so the coordinator can review/apply changes deterministically; on `kill`, runs `git worktree remove --force <worktreePath>` and `git worktree prune`.

---

### 5.4 `agent/turn-stopping` Verification Stop-Gate & `swarm_wait` Interlock

Verified against `dsh-agent/src/runtime-types.ts:402-418` and `dsh-agent-loop/src/agent.ts:378-383,579`:
`exec.concludeTurn()` still dispatches `agent/turn-stopping` when `inbox.nextStep.length === 0`. Therefore, our stop-gate enforces a strict 3-layer short-circuit:

```ts
agentCtx.on('agent/turn-stopping', async ({ agent, signal }) => {
  if (signal.aborted) return

  // INTERLOCK #1 (CRITICAL): Never block an agent cleanly parked on swarm_wait!
  if (boardRuntime.isParkedOnSwarmWait(agent.id)) return

  const state = getSwarmState(rootSession)
  if (state === null || !state.active) return
  if (state.phase === 'PAUSED' || state.phase === 'DONE' || state.phase === 'FAILED') return

  if (agent.id === rootSession.id) {
    // Coordinator stop-gate: do not drop out to user mid-execution/verify with unfinished work
    if (state.phase === 'GRILL' || state.phase === 'PLAN') return // waiting on human answer/approval is legal
    const hasOpenWork =
      state.roster.some(m => m.state === 'working')
      || state.tasks.some(t => t.status !== 'done')
    if (!hasOpenWork) return

    // Bounded nudge counter prevents infinite steering loops (max 3 consecutive nudges)
    if (stopGateNudges.increment(agent.id) > 3) return

    agent.steer(createSwarmDispatchMessage({
      reason: 'stop-gate',
      text: buildCoordinatorStopGateNudge(state),
      // e.g.: "当前仍有未完成任务或工作中的成员。若正在等待成员回报，请调用 swarm_wait；若所有任务均已验证通过，请调用 handoff_phase 推进至 SYNTHESIZE/DONE。"
    }))
    return
  }

  // Worker stop-gate: ensure worker posted result & called swarm_wait before going silent
  const member = state.roster.find(m => m.workerSessionId === agent.id)
  if (member === undefined || member.state === 'killed') return
  if (boardRuntime.hasPostedSinceLastWake(agent.id)) return // already posted; allow idle
  if (stopGateNudges.increment(agent.id) > 1) return

  agent.steer(createSwarmDispatchMessage({
    reason: 'stop-gate',
    text: '你尚未在消息板汇报结果。请在同一轮内调用 post_message（以 [done] 或 [blocked] 开头并 @coordinator）并调用 swarm_wait 进入零成本等待。',
  }))
})
```
The per-agent `stopGateNudges` counter resets to `0` on every legitimate tool call (`post_message`, `swarm_wait`, `handoff_phase`) or human user turn.

---

### 5.5 Zero-Token Host-Side Cordis Stall Watchdog

Replaces Antigravity's LLM-powered `swarm_monitor` agent with a deterministic, **0-token** TypeScript supervisor bound to Cordis effect disposal (`ctx.setInterval(tick, config.stallCheckIntervalMs)`):

| Stall Condition | Detection Predicate | Deterministic Host Action |
|---|---|---|
| **1. All-Asleep Deadlock** | `phase ∈ {EXECUTE, VERIFY}`, `>= 1` task not `done`, **0** members `working`, **0** queued wakeups, quiet for `> stallCheckIntervalMs` | Posts `[alert]` from `watchdog` `@coordinator` listing stuck `ready`/`in_progress` tasks and wakes coordinator immediately. |
| **2. Orphaned Task** | Task in `in_progress`/`verifying` whose `assignee` is `killed` or `stopped` for `> stallTimeoutMs` without board activity | Re-marks task `ready` (if `assignee` killed) or wakes `@coordinator` with exact orphaned task ID + last board `#seq`. |
| **3. Silent Hung Worker** | Member `state === 'working'` with **0** `agent/assistant-stream` chunks and **0** tool completions for `> workerSilenceTimeoutMs` | Posts `[alert]` `@coordinator` naming the hung worker (never blindly kills a long test run without warning; coordinator decides to inspect/cancel/replace). |
| **4. Ping-Pong Loop** | `>= 12` consecutive board posts without any `handoff_task` or `handoff_phase` state transition | Posts `[alert]` `@coordinator` advising explicit tie-break decision or `boost` escalation. |

All watchdog alerts carry per-condition exponential cooldown (`1x -> 2x -> 4x`) so the watchdog never spams the board.

---

## 6. Kernel Layer 4 — Dynamic Prompt & Cost-Efficiency Engine

### 6.1 Prompt-Cache-Friendly Two-Part Section Architecture

`ctx.systemPrompt.section()` (`dsh-system-prompt/src/index.ts:66-101,190-196`) is registered scoped on each handoff agent's `agent.ctx` with `interpolate: false` and split cleanly into two sections to maximize LLM KV-cache hit rate:

1. **Static Protocol Section (`name: 'dsh-swarm:protocol'`, fixed per role):** Registered once when the agent enters the handoff. Never mutates across turns, preserving 100% prompt-prefix cache stability!
2. **Compact Dynamic Context (`ctx.systemPrompt.context({ name: 'dsh-swarm:state', order: 90, text: ... })`, `dsh-system-prompt/src/index.ts:114-125`):** Materialized as a compact runtime context snapshot (<250 tokens) only when phase, roster, or task summary changes—keeping the system prompt prefix untouched!

### 6.2 Baked-In Antigravity Coordination Laws (`native_swarm_coordination`)

Encoded concisely into `dsh-swarm:protocol` (strictly budgeted: `<= 650 tokens` for coordinator, `<= 400 tokens` for workers, `<= 350 tokens` for verifier):

| Law | Enforced Rule | Token / Quality Impact |
|---|---|---|
| **1 / 2 / 3+ Sizing Law** | **1 task / single file:** do NOT spawn workers; coordinator executes & verifies directly (fast-path). **2 independent slices:** spawn 1–2 workers (or coordinator takes 1 + 1 worker). **3+ slices / multi-module:** coordinator delegates parallel disjoint workers + dedicated read-only `verifier`. | Eliminates 100% of swarm overhead on simple tasks. |
| **Zero Phase-1 Scouts** | Never spawn read-only "explorer/scout" workers just to read files before planning. Coordinator inspects the repo directly (`glob`/`grep`/`read`) and spawns workers only for concrete implementation or verification slices. | Saves 1–3 wasted worker sessions (~30k–80k tokens) per run. |
| **Non-Overlapping Ownership** | Every `worker` spawn declares explicit disjoint `ownedPaths` enforced by the Host Write-Scope Guard. | Zero merge conflicts, zero silent overwrites. |
| **`#seq` Pointers, Zero Re-Quoting** | Refer to earlier posts as `#4` instead of pasting prior messages. No greetings, no "acknowledging", no empty "done" posts—every post carries concrete file paths, commands run, and outcomes. | Cuts board context growth by ~60%. |
| **`@name` Doorbell (Never CC)** | `@mention` ONLY the exact peer(s) who must act next. Never tag `@coordinator` on worker->verifier peer handoffs; tag `@coordinator` only on `[done]` final deliverables, blockers, or when no next peer exists. | Prevents cascade wakeups and wasted turns. |
| **Same-Turn `[done]` + `swarm_wait`** | Workers MUST emit `post_message("@<next> [done] ...")` and `swarm_wait(since: <last_read_seq>)` in the **exact same assistant step** (`isConcurrencySafe: false` guarantees strict order). | Saves 1 full LLM round-trip per worker completion. |
| **`[checkpoint]` & `Screenshot:` Evidence** | Long or UI/server slices post `[checkpoint]` once a runnable entrypoint exists so `verifier` starts early. Visual checks include `Screenshot: <abs-or-workspace-path>` (supporting both Windows `f:\...` and POSIX `/...` paths) to populate the Web UI Screenshot Reel. | Enables overlapped execute+verify pipelines and visual QA. |
| **Prompt-Bounded `read_board`** | Default `read_board` returns at most 20 posts; targeted reads use `seqs: [12, 15]`. | Prevents O(N²) context blowup in long runs. |

### 6.3 Phase-Specific Prompt Guidance Matrix

| Phase | Active Coordinator Focus |
|---|---|
| **`GRILL`** | Ask at most 3–5 high-leverage clarifying questions via `ask_user_question` (recommended option first, `(推荐)` prefix); lock scope, constraints, and acceptance criteria; transition to `PLAN`. |
| **`PLAN`** | Inspect codebase directly (zero scout workers); decompose into disjoint DAG tasks (`handoff_task{action:'create'}`); call `handoff_plan{action:'propose'}` for review; transition to `EXECUTE`. |
| **`EXECUTE`** | Apply `1 / 2 / 3+` sizing; spawn workers with explicit `ownedPaths` & clear "what done looks like"; park on `swarm_wait` while workers run; unblock `[blocked]` posts; escalate stubborn failures (`boost`). |
| **`VERIFY`** | Spawn or wake read-only `verifier` (never self-verify non-trivial work); verify builds, tests, contracts, and edge cases; bounce failures directly back to owning worker; transition to `SYNTHESIZE` once green. |
| **`SYNTHESIZE`** | Settle/kill all temporary workers cleanly; deliver crisp Chinese summary citing modified files, verification commands & results, and any residual risks; transition to `DONE`. |

### 6.4 Quantitative Token & Cost Efficiency Model

| Task Profile | Naive Subagent Loop (Unbounded Polling + Uniform Frontier Model + Scout Phase) | `dsh-swarm` Handoff Kernel (`1/2/3+` Sizing + Zero-Cost `swarm_wait` + Tiered Router + Zero-Token Watchdog) | Expected Savings |
|---|---|---|---|
| **Small (1–2 files, clear bugfix)** | 1 scout + 1 worker + 1 monitor + polling (~120k input / 12k output tokens) | Fast-path solo execution (0 workers spawned, 0 swarm tools overhead, ~28k input / 4k output tokens) | **~75% tokens / ~80% cost** |
| **Medium (3–6 files, feature + tests)** | Uniform frontier model across 3 workers + LLM monitor + re-quoted board (~480k input / 45k output) | Tiered `worker` (fast) + `verifier` (high) + `#seq` pointers + same-turn `[done]` + `swarm_wait` + 0-token watchdog (~210k input / 24k output) | **~55% tokens / ~65% cost** |
| **Large (8+ files, full-stack + visual QA)** | Repeated overwrite conflicts, stale retries, lost state on crash (~1.4M input / 110k output) | Disjoint `ownedPaths` guard (0 clobbers), `boost` auto-escalation only on `attempts>=2`, crash-resumable `PluginRecordMap` (~650k input / 62k output) | **~50% tokens / ~60% cost + higher pass@1** |

---

## 7. Kernel Layer 5 — Native `dsh.client` Web UI (Chinese-First) & Headless/CLI UX

### 7.1 Zero-Polling Reactive Data Plane & Control RPCs

1. **Host -> Browser Push (Zero Polling):**
   - Opened session components read `useProjection('dshSwarm')` (`dsh-api-session-controller/src/client/sessions/projection-store.ts:38-45`, provided via `SessionStandardProps` in `dsh-client-ui-session/src/client/index.ts:154`).
   - Session list badges and Activity Panel read `scope.sessions.list.getSnapshot().projectionsBySession[sessionId]?.values.dshSwarmSummary` (exact pattern verified in `dsh-client-ui-agent-team/src/client/mount.ts:85`).
   - Both receive live push frames over the existing Session Controller control stream—**zero `setInterval` polling in the browser**.

2. **Browser -> Host Mutations via SRC `@Remote()` RPCs (Zero Private Codegen):**
   - `DshSwarmService` extends `TypertRemoteService` (`super(ctx, 'dshSwarm')`).
   - `TypertGatewayService.resolveSrcDescriptor()` (`dsh-api-gateway/src/index.ts:868-989`) automatically discovers `@Remote('<method>')` methods on active `TypertRemoteService` instances without requiring `@deepseek-ai/dsh-typert-generator`!
   - **Strict SRC Method Signature Rule (`dsh-api-gateway/src/index.ts:902-915,1563-1605`):** Every `@Remote()` method MUST use plain unique identifier parameters (NO destructuring, NO default values, NO rest params) with optional trailing `signal: AbortSignal`. To avoid lookup-provider ambiguity, all methods take `sessionId: SessionId` as a plain JSON string and resolve `this.ctx.agents.get(sessionId)` internally.
   - **Exact Browser Invocation (`dsh-api-gateway/src/index.ts:1238-1260`, `dsh-client-connection/src/client/index.ts:164`):**
     ```ts
     export async function callSwarmRpc<T>(
       ctx: ClientContext,
       method: SwarmRpcMethod,
       args: Record<string, unknown>,
       signal?: AbortSignal,
     ): Promise<ConnectionRpcResult<T>> {
       return ctx.connection.rpc.call('/api', `dshSwarm/${method}`, { args }, signal) as Promise<ConnectionRpcResult<T>>
     }
     ```
   - **Exported `@Remote()` Endpoints on `DshSwarmService`:**
     - `dshSwarm/pause(sessionId)`
     - `dshSwarm/resume(sessionId, note)`
     - `dshSwarm/cancel(sessionId)`
     - `dshSwarm/postHumanMessage(sessionId, text, channel)`
     - `dshSwarm/killWorker(sessionId, workerName)`
     - `dshSwarm/switchWorkerModel(sessionId, workerName, provider, model, reasoningEffort)`
     - `dshSwarm/boostTask(sessionId, taskId)`
     - `dshSwarm/extendBudget(sessionId, addTurns, addCostUsd)`
     - `dshSwarm/getBoardPage(sessionId, beforeSeq, limit)` (lazy history pagination beyond the 200-post wire window)

3. **Authenticated Workspace-Jailed Screenshot Endpoint (Optional `ctx.webServer`):**
   - Registered via `ctx.webServer.register({ kind: 'exact', path: '/api/dsh-swarm/artifact', auth: 'required', handler })` (`dsh-host-webserver/src/index.ts:117-125,520-527`).
   - Query: `?sessionId=<id>&path=<encodedPath>`.
   - Security: validates `sessionId` exists, canonicalizes `path` with `realpathSync`, enforces containment inside the session's `cwd` (and extension allowlist `.png | .jpg | .jpeg | .webp | .svg`), serves `X-Content-Type-Options: nosniff` and `Content-Security-Policy: script-src 'none'` for SVGs. Never serves files outside the session workspace.

### 7.2 Five Native Web UI Integration Surfaces (Chinese-First)

All copy is loaded from `locale/zh.json` (Simplified Chinese primary) and `locale/en.json` (English fallback, also required by `dsh-app-boot/src/package-meta.ts:179`) and registered via `ctx.locale.register('dsh-swarm', { zh, en })` (`dsh-client-ui-agent-team/src/client/mount.ts:35`):

| # | Native `dsh` Surface | Exact Verified Registration API | Chinese-First UX Behavior |
|---|---|---|---|
| **1** | **Right-Sidebar Collaboration Panel** | 2-stage registration (`dsh-client-ui-sidebar-right/src/client/{index.ts:186,231,tab-registry.ts:253}`): `ctx.sidebarRightTabs.register({ id: 'dsh-swarm.board', kind: 'dsh-swarm', keepMounted: true, title: () => t('tabTitle') })` + `ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: 'dsh-swarm.board', locale: 'dsh-swarm' }, SwarmBoardTab))`. **Client-side auto-open:** Because `/handoff` runs on the Host while `ctx.sidebarRight.openTab('dsh-swarm')` lives in the Browser Client, the client plugin subscribes to the active on-screen session's `dshSwarmSummary`/`dshSwarm` projection and calls `ctx.sidebarRight.openTab('dsh-swarm')` once per newly observed active `handoffId` (`active: true`). | **4 Sub-Tabs:**<br>• **总览 (Overview):** 5-stage phase stepper (`需求澄清` -> `方案规划` -> `并行执行` -> `独立验证` -> `汇总交付`), live objective & plan markdown, budget progress bar (`轮次 / 预估费用`), quick actions (`暂停` / `继续` / `增强推理 Boost` / `终止`).<br>• **消息板 (Board):** Real-time `#seq` feed with `@mention` chips, tag pills (`[done]` 绿色 / `[checkpoint]` 蓝色 / `[blocked]` 红色 / `[alert]` 琥珀色), member filter, inline human reply box (`@coordinator` / `@成员` / `@all`), and **可视化截图卷轴 (Screenshot Reel)** matching both POSIX (`/...`) and Windows (`[A-Za-z]:\\...` / `[A-Za-z]:/...`) paths.<br>• **成员 (Roster):** Live member cards showing role (`协调者`/`规划者`/`执行者`/`验证者`/`增强专家`), status dot (`工作中`/`休眠等待`/`已停驻`/`已终止`), active model & tier badge, `ownedPaths` chip list, one-click **"查看会话"** (`ctx.uiWorkspace.openSession(workerSessionId)`, `dsh-client-ui-workspace/src/client/index.ts:208`), **"切换模型"**, and **"终止成员"**.<br>• **任务依赖图 & 蜂巢 (DAG & Hive):** Interactive SVG DAG of tasks & dependency edges (click node to highlight assignee & acceptance criteria; one-click **"升级 Boost"** on failed nodes) + live hexagonal Hive topology pulsing along active `@mention` edges. |
| **2** | **Composer Dock Pill** | `ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({ name: 'conversation.input.dock', id: 'dsh-swarm', order: 20, locale: 'dsh-swarm', inject: (sessionId) => ... }, HandoffDock))` (`dsh-client-ui-conversation/src/client/apply.ts:355`, `dsh-client-ui-goal/src/client/index.ts:102-154`) | Compact pill above the chat input when a handoff is active: `[并行执行] 任务 3/5 · 2 名成员工作中 · 预估 $0.42` + buttons **"打开协作面板"** / **"暂停"** / **"继续"**. Renders `null` when session has no active handoff. |
| **3** | **Session Activity Panel & Floating Island** | `ctx.sessionPanelActivities.register({ id: 'dsh-swarm', order: 240, showOnIsland: true, title: () => t('activityTitle'), observe: (sessionId) => ... })` (`dsh-client-ui-session-panel/src/client/activities.ts:151,173`) | Surfaces active `/handoff` progress directly on the floating Session Activity Island (`order: 240`, cleanly positioned between subagents `200` and shared-tasks `250`). |
| **4** | **Inline Slash-Command Card** | `ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({ name: 'conversation.chat.commandview', key: 'handoff', locale: 'dsh-swarm' }, HandoffCommandRow))` (plus `key: 'swarm'`; `dsh-client-ui-agent-team/src/client/mount.ts:37-39`) | Renders `/handoff` and `/swarm` command invocations as structured Chinese lifecycle cards in the chat transcript with click-to-open panel shortcut. |
| **5** | **Native Plan Review & Grill Cards** | Zero custom modal code — driven directly via Host `ctx.userQuestions.ask()` (`intent: { kind: 'plan-review' }` & structured `AskUserQuestionItem[]`, `dsh-user-questions/src/types.ts:25-71`) | Automatically inherits `dsh`'s native Web UI AND TUI question/plan-review rendering, keyboard shortcuts, and late-reply durability. |

### 7.3 `Screenshot:` Cross-Platform Regex (Fixes Antigravity Windows Gap)

Antigravity's original `SHOT_RE` (`main.mjs:1643`, audited in [antigravity-swarm-analysis.md](antigravity-swarm-analysis.md) §2.3) matched only POSIX leading `/` paths, missing Windows drive paths. `dsh-swarm`'s parser supports both:

```ts
// Matches: Screenshot: /abs/path.png | Screenshot: F:\dir\shot.png | Screenshot: f:/dir/shot.webp | Screenshot: ./artifacts/ui.png
export const SCREENSHOT_RE =
  /(?:^|\s)Screenshot:\s*((?:[A-Za-z]:[\\/]|\/|\.\.?[\\/])[^\s"'`<>|]+?\.(?:png|jpe?g|webp|svg))(?=$|\s|[,;)])/gim
```

### 7.4 `dsh.client` Build & Lazy-CJS Bundling Contract

Verified against `dsh-client-modules/README.md:34,63,83` and `dsh-client-ui-goal/lib/client.js`:
- `tsdown.config.ts` compiles two targets:
  1. **Host & Shared ESM:** `src/index.ts` -> `lib/index.js`, `src/types.ts` -> `lib/types.js`, plus `.d.ts` declarations under `lib/types/`.
  2. **Browser Lazy-CJS Bundle (`lib/client.js`):** Bundles `src/client/index.ts` as CJS wrapped with a tiny Rollup/Rolldown banner+footer plugin producing the exact `window.__ModuleLoader__.load` contract:
     ```js
     window.__ModuleLoader__.load({
       id: 'dsh-swarm',
       factory: (require) => {
         const exports = {};
         const module = { exports };
         // ... compiled CJS bundle calling require('react'), require('react/jsx-runtime'),
         //     require('@deepseek-ai/cordis'), require('@deepseek-ai/dsh-client-store'), etc.
         return module.exports;
       },
       meta: () => ({
         stylesheets: {
           'dsh-swarm.css': { text: /* inlined namespaced CSS string */ },
         },
       }),
     });
     ```
- **Externals:**
  - Baseline modules provided by the `dsh` Web shell (`dsh-client-modules/README.md:63`): `react`, `react-dom`, `react/jsx-runtime`, `@deepseek-ai/cordis`, `@deepseek-ai/dsh-client-ui-slots/client`, `@deepseek-ai/dsh-client-ui-primitives/client`, `@deepseek-ai/dsh-client-ui-dockkit/client`.
  - Non-baseline runtime imports explicitly listed in `package.json -> dsh.client.external`: `@deepseek-ai/dsh-client-store`.
  - All other `@deepseek-ai/dsh-*` client types (`dsh-api-session-controller/client`, `dsh-client-ui-sidebar-right/client`, etc.) are imported with `import type` and erased at build time.

### 7.5 Headless & CLI Output Format (Chinese-First)

When running `/handoff status` or completing a headless run (`dsh headless "/handoff <目标>"` or `dsh --profile <headless-profile> "/handoff <目标>"`), `src/shared/i18n.ts` renders deterministic, clean Chinese Markdown:

```text
[Handoff 协作状态] 阶段：并行执行 (EXECUTE) · 模式：auto
目标：为项目新增用户导出接口与单元测试
进度：任务 3/5 已完成（1 进行中，1 待验证）｜ 成员：2 工作中 / 1 休眠等待 / 0 已终止
预算：已用 14/80 轮 ｜ 预估费用 $0.38 / $5.00

任务列表：
  [已完成] T1 定义导出 Schema 与类型 (@backend-1)
  [已完成] T2 实现 CSV/JSON 流式导出 (@backend-1)
  [待验证] T3 添加权限校验中间件 (@backend-2)
  [进行中] T4 编写集成测试与边界用例 (@tester-1)
  [等待中] T5 全量回归与文档更新 (依赖: T3, T4)

最近消息板（#14–#16）：
  #14 @backend-1 [done]: T2 已完成，新增 src/export/stream.ts，单测 12/12 通过
  #15 @backend-2 [checkpoint]: T3 中间件已挂载，请 @verifier 先行审查鉴权边界
  #16 @verifier: 收到 #15，正在验证未授权/跨租户边界用例
```

---

## 8. Phased Vertical-Slice Implementation Roadmap & Verification Plan

### 8.1 Milestone Breakdown (M1–M5) & Non-Overlapping Ownership

Designed for parallel multi-agent Phase 4 implementation where every author owns strictly disjoint files:

| Milestone | Vertical Slice Goal | Owned Files | Acceptance Gate |
|---|---|---|---|
| **M1: Durable Kernel & State Machine** | Package scaffold (`package.json` with `dsh.bundle` + `cordis.patch.yml`), Schemastery `Config`, `PluginRecordMap` persistence helpers, Zod `dshSwarm` & `dshSwarmSummary` projections, pure DAG & mention/screenshot parsers | `packages/dsh-swarm/{package.json,cordis.patch.yml,tsconfig.json,tsdown.config.ts}`, `locale/{zh.json,en.json}`, `src/{types.ts,index.ts}`, `src/shared/*`, `src/server/{persistence.ts,projections.ts}` | Unit tests prove pure fold `Object.is` stability, cycle rejection, Win+POSIX `Screenshot:` parsing, valid top-level array `cordis.patch.yml`, and JSONL reload survival with plugin unloaded (`ignorable: true`). |
| **M2: `SwarmSessionManager` & `boost` Model Router** | Option B `origin: 'side'` lifecycle, pinned `session/title`, clean `cancel('parent')`+`whenIdle()` settle, sibling/coordinator `fork`, bounded concurrency queue, idle eviction, tiered `ModelRouter` + 429 failover | `src/server/{session-manager.ts,model-router.ts,workspace-manager.ts}` | Integration tests with mock `LlmAdapter` prove: hidden from session list, openable via history API, zero `dsh-session-auto-resume` marks on dispose, sibling `fork` prefix fidelity, 429 end-turn failover switches `decision.selection` on next step, worktree fallback to `inherit`. |
| **M3: Protocol, Tools, Guards, Stop-Gate & Watchdog** | `/handoff` & `/swarm` commands, headless pre-step, `/goal` auto-disarm, 7 scoped LLM tools, Hard Write-Scope Guard (`write`/`edit`/`apply_patch`/`pwsh`/`bash`), read-only verifier `restrict()`, `agent/turn-stopping` interlock, zero-token watchdog, scoped prompt engine | `src/server/{service.ts,board-runtime.ts,write-scope-guard.ts,stop-gate.ts,watchdog.ts,commands.ts,prompt-engine.ts,artifact-route.ts}`, `src/server/tools/*` | Integration tests prove: same-turn `post_message` + `swarm_wait` parks cleanly without stop-gate interference, write-scope guard denies out-of-scope edits & shell redirections on both Win & POSIX, verifier cannot call `write`/`edit`/`apply_patch`, watchdog breaks simulated all-asleep deadlock at 0 LLM tokens, `/goal` auto-disarms. |
| **M4: Native Chinese-First Web UI & SRC RPCs** | Lazy-CJS `lib/client.js` build pipeline, Chinese-first locales, SRC `@Remote()` client wrapper, Right-Sidebar 4-tab panel (Overview/Board+Screenshot Reel/Roster+openSession/DAG+Hive), Composer Dock, Activity Island, Slash Command Card | `src/client/*` | `dsh web` boots cleanly with zero `client-modules` composition errors; Playwright smoke test verifies all 4 Chinese tabs render reactively without polling, human reply wakes coordinator, "查看会话" opens side worker session cleanly, Screenshot Reel loads workspace-jailed PNGs. |
| **M5: End-to-End Cross-Platform Verification & Polish** | Full live `/handoff` end-to-end runs on isolated Windows (`env/win`) AND WSL (`env/wsl`) profiles, headless + Web parity, crash-restart recovery test, token-efficiency benchmark report | `test/integration/*`, `docs/` verification report | 100% green unit + integration + Win/WSL live smoke suite; zero leaks to host `~/.dsh`; verified cost/latency metrics documented. |

### 8.2 Parallel Phase 4 Execution Topology

During Phase 4 implementation, milestones split cleanly across specialists with zero file conflicts:
- **`kernel-core` (M1 + M2):** Owns `packages/dsh-swarm/{package.json,cordis.patch.yml}`, `src/shared/*`, `src/server/{persistence,projections,session-manager,model-router,workspace-manager}.ts`.
- **`protocol-engine` (M3):** Owns `src/server/{service,board-runtime,write-scope-guard,stop-gate,watchdog,commands,prompt-engine,artifact-route}.ts` and `src/server/tools/*` (starts immediately once M1 types in `src/types.ts` and `src/shared/*` land as a `[checkpoint]`).
- **`web-ui` (M4):** Owns `src/client/*` and `locale/*` (runs in parallel with M2/M3 against the frozen `SwarmWireView` and SRC `@Remote()` contracts in `src/types.ts`!).
- **`verifier` (Continuous M1–M5):** Read-only auditor running unit tests, Cordis in-process integration suite, `dsh plugin add` + live Win/WSL smoke tests, and Playwright UI verification.

### 8.3 Three-Tier Verification Matrix

| Tier | Harness | Mandatory Test Cases |
|---|---|---|
| **Tier 1: Unit Tests** | `vitest` (Node `v24.24.0`, zero network) | 1. All 5 `PluginRecordMap` Zod schemas & pure `apply()` reference stability (`Object.is`) on unrelated events.<br>2. DAG cycle detection, topological readiness unlock, failure counter + `boost` escalation flag.<br>3. Write-Scope Guard path canonicalization: Windows drive case (`F:\` vs `f:/`), `\\?\` prefix, `..` traversal, symlink/junction escape, `apply_patch` multi-file header extraction, `pwsh`/`bash` redirection & git mutation denial.<br>4. `@mention`, `#seq`, `[done]`/`[checkpoint]`, and Windows + POSIX `Screenshot:` regex extraction. |
| **Tier 2: In-Process Cordis Integration** | Real `Cordis Context` + `dsh-agent-loop` + `dsh-session-persistence-jsonl` + `dsh-session-auto-resume` + `dsh-goal` + mock `LlmAdapter` | 1. **Uninstall/Reload Safety:** Persist all 5 `plugin:dsh-swarm/*` records -> dispose `dsh-swarm` -> reload session via `dsh-session-persistence-jsonl` -> zero `SessionFormatUnsupportedError`.<br>2. **Option B Clean Teardown:** Spawn `origin: 'side'` worker -> abort/settle -> dispose -> assert `dsh-session-auto-resume` records **0** interrupted sessions and `dsh-session-title` fires **0** title LLM requests.<br>3. **`swarm_wait` + Stop-Gate Interlock:** Worker emits `[post_message, swarm_wait]` in one step -> sequential execution -> `concludeTurn()` closes turn cleanly -> stop-gate does NOT re-steer.<br>4. **Missed-Wakeup Race Test:** Post `@worker-1` while `worker-1` is mid-step -> `worker-1` calls `swarm_wait(oldSince)` -> returns immediately with the new post without sleeping.<br>5. **429 Failover Test:** Mock adapter returns `LlmError('RATE_LIMIT', { status: 429 })` -> verify router records `model/selection` fallback, ends turn cleanly (no stale retry), wakes on next turn with fallback `decision.selection`.<br>6. **Arbitrary Sibling `fork`:** Spawn `worker-a` -> run 1 turn -> spawn `worker-b` with `fork: 'worker-a'` -> verify `worker-b` sees `worker-a`'s history prefix.<br>7. **`/goal` Disarm:** Arm a goal on root -> run `/handoff` -> assert `ctx.goals.get(root).activation === 'disarmed'`.<br>8. **Zero-Token Watchdog:** Park all members with 1 pending task -> advance fake timer -> verify `watchdog` wakes `@coordinator` with 0 LLM calls. |
| **Tier 3: Live Cross-Platform Smoke (Win + WSL)** | Isolated `env/win` & `env/wsl` profiles (`dsh-win.ps1`, `dsh-wsl.sh`) | 1. `dsh plugin --profile <smoke> add ./packages/dsh-swarm` succeeds cleanly as a `dsh.bundle` profile layer on both Windows & WSL (no plain-dependency warning).<br>2. Headless `dsh headless "/handoff <目标>"` (or `dsh --profile <smoke-headless> "/handoff <目标>"`) runs full `PLAN -> EXECUTE -> VERIFY -> DONE` cycle cleanly with Chinese summary.<br>3. `dsh web` serves `lib/client.js` with zero console/boot errors; Playwright confirms client-side auto-open of right-sidebar tab on active `handoffId`, all 4 Chinese tabs, Composer Dock, Activity Island, `openSession()` on `origin: 'side'` worker, and workspace-jailed `Screenshot:` thumbnail rendering.<br>4. Zero files written to host `%USERPROFILE%\.dsh` or WSL `~/.dsh`. |

---

## Appendix A: Verified `@deepseek-ai/dsh@0.3.0-rc.4` Source Citations

Every runtime mechanism in this specification was verified directly against `env/win/node_modules/@deepseek-ai/*`:

- **Session Persistence & `PluginRecordMap`:** `dsh-session-store/src/index.ts:101,143,156-176,198-203,438-470`; `dsh-session-persistence/src/storage-contract.ts:58-77`; `dsh-session/src/known-event-types.ts:22-88`.
- **Session Projections & Summary Exclusion:** `dsh-session-projection/src/index.ts:3,451`; `dsh-session-projection/src/types.ts:28-73`; `dsh-api-session-controller/src/client/sessions/projection-store.ts:38-45`.
- **Agent Lifecycle, Model Selection & Retry Loop:** `dsh-agent/src/index.ts:67-196`; `dsh-agent/src/runtime-types.ts:191-272,291-431`; `dsh-agent/src/model-selection.ts:99-181`; `dsh-agent-loop/src/agent.ts:291,378-383,423-565`.
- **Session Query (`observeSession`), Title & Auto-Resume:** `dsh-session-query/src/index.ts:159-164`; `dsh-session-query/src/observation.ts:17-52,110-172`; `dsh-session-title/src/index.ts:139,500,565`; `dsh-session-auto-resume/src/index.ts:228,242`.
- **Side Session Visibility & Opening:** `dsh-api-session-controller/src/list.ts:181-183`; `dsh-api-session-controller/src/history.ts:72-98`; `dsh-client-ui-workspace/src/client/index.ts:208`; `dsh-client-ui-workspace/src/client/tree.ts:19,255`.
- **LLM Catalog & Default Model:** `dsh-llm/src/index.ts:70-78,465,700,755-860`; `dsh-agent-default-model/src/index.ts:68`.
- **Tools, Guards, Restrictions & `concludeTurn`:** `dsh-tools/src/index.ts:168-198,273-296,583-600`; `dsh-tools/src/contracts.ts:57-160,360-366,455`; `dsh-tool-fs/src/{write.ts:21,66, edit.ts:32,79, apply-patch.ts:21,34}`; `dsh-tool-bash/src/index.ts:5,320`; `dsh-tool-pwsh/src/index.ts:64,304`.
- **Package Manifest, Bundle Installation, CLI Args & Locale Meta:** `dsh/package.json`; `dsh/src/args.ts:162-195`; `dsh-headless/src/startup.ts:53-65`; `dsh-package-manifest/src/types.ts:8-100`; `dsh-plugin-manager/src/operations.ts:109-111`; `dsh-app-boot/src/index.ts:578-608`; `dsh-app-boot/src/package-meta.ts:179`.
- **System Prompt, Commands, User Questions & `/goal`:** `dsh-system-prompt/src/index.ts:66-125`; `dsh-commands/src/index.ts:61-78`; `dsh-user-questions/src/index.ts:164`; `dsh-user-questions/src/types.ts:25-71`; `dsh-goal/src/index.ts:292,355`; `dsh-tool-goal/src/authority.ts:66`; `dsh-goal-round-driver/src/index.ts:177-180,274-301`.
- **Typert SRC `@Remote()` Gateway, Connection RPC & WebServer:** `dsh-api-gateway/src/index.ts:255-261,357-364,855-989,1238-1260,1563-1632`; `dsh-client-connection/src/client/index.ts:164`; `dsh-host-webserver/src/index.ts:117-125,520-527`.
- **Client Modules & Native Web UI Slots:** `dsh-client-modules/README.md:34,50-68,83`; `dsh-client-modules/src/index.ts:120-138`; `dsh-client-modules/src/client/manifest.ts:238-258`; `dsh-client-ui-sidebar-right/src/client/{index.ts:186,231, tab-registry.ts:253}`; `dsh-client-ui-conversation/src/client/apply.ts:355`; `dsh-client-ui-goal/src/client/index.ts:102-154`; `dsh-client-ui-session-panel/src/client/activities.ts:151,173`; `dsh-client-ui-agent-team/src/client/mount.ts:35-39,72-109`; `dsh-client-ui-session/src/client/index.ts:148-157`.
