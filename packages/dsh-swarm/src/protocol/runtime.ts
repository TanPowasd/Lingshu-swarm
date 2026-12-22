/**
 * Phase D multi-provider routing, heterogeneous runtime, environment probe,
 * live SSE telemetry frame, and plugin configuration contracts for `dsh-swarm`.
 *
 * @module dsh-swarm/protocol/runtime
 */

import { z } from 'zod'
import {
  DEFAULT_APPROVAL_TIMEOUT_MS,
  DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
  DEFAULT_MAX_WORKER_STEPS,
  DEFAULT_MIN_FREE_MEM_MB,
  DEFAULT_WORKER_SILENCE_TIMEOUT_MS,
  DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS,
  DEFAULT_WSL_DISTRO,
  agentEnvSchema,
  awaitingHumanSchema,
  externalAgentKindSchema,
  handoffModeSchema,
  liveWorkerTelemetrySchema,
  shadowVerifyStatusSchema,
  tokenTotalsSchema,
  type WorkspaceMode,
} from './types.js'

// ---------------------------------------------------------------------------
// Phase D Pillar 1–4 Contracts (CC Switch, Mira External Agents, WSL2, PWSH7)
// ---------------------------------------------------------------------------

export const circuitBreakerStateSchema = z.enum(['closed', 'open', 'half_open'])
export type CircuitBreakerState = z.infer<typeof circuitBreakerStateSchema>

export const defaultAgentEnvSchema = z.enum(['auto', 'wsl', 'host'])
export type DefaultAgentEnv = z.infer<typeof defaultAgentEnvSchema>

// ---------------------------------------------------------------------------
// Auto-Dispatch & Dynamic Escalation Contracts (Pluggable Microkernel Module)
// ---------------------------------------------------------------------------

export const DEFAULT_AUTO_DISPATCH_THRESHOLD = 60
export const DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS = 60_000
export const DEFAULT_AUTO_ESCALATION_TEST_FAILURES = 2

export const autoDispatchModeSchema = z.enum(['off', 'suggest', 'auto'])
export type AutoDispatchMode = z.infer<typeof autoDispatchModeSchema>

export const autoDispatchVerdictSchema = z.enum(['single', 'suggest_swarm', 'auto_swarm'])
export type AutoDispatchVerdict = z.infer<typeof autoDispatchVerdictSchema>

/** Zero-token local heuristic evaluation (<5ms) deciding single-agent vs Swarm handoff. */
export const autoDispatchDecisionSchema = z.object({
  score: z.number().min(0).max(100),
  threshold: z.number().min(0).max(100),
  verdict: autoDispatchVerdictSchema,
  shouldUseSwarm: z.boolean(),
  reasons: z.array(z.string()),
  recommendedMode: handoffModeSchema,
  recommendedWorkers: z.number().int().min(1).max(16),
  savingsHint: z.string(),
  forced: z.boolean().optional(),
  downgradedFromHandoff: z.boolean().optional(),
  evaluatedAt: z.number().nonnegative(),
  elapsedMs: z.number().nonnegative(),
})
export type AutoDispatchDecision = z.infer<typeof autoDispatchDecisionSchema>

export const autoEscalationTriggerSchema = z.enum(['context_bloat', 'test_oscillation'])
export type AutoEscalationTrigger = z.infer<typeof autoEscalationTriggerSchema>

/** Runtime signal emitted when a solo session bloats (>60k tok) or oscillates (>=2 test failures). */
export const autoEscalationSignalSchema = z.object({
  sessionId: z.string().min(1),
  trigger: autoEscalationTriggerSchema,
  reason: z.string().min(1),
  contextTokens: z.number().int().nonnegative().optional(),
  consecutiveTestFailures: z.number().int().nonnegative().optional(),
  failingCommand: z.string().optional(),
  recommendedMode: handoffModeSchema,
  recommendedWorkers: z.number().int().min(1).max(16),
  suggestedCommand: z.string().min(1),
  triggeredAt: z.number().nonnegative(),
})
export type AutoEscalationSignal = z.infer<typeof autoEscalationSignalSchema>

/** Active Auto-Dispatch & Dynamic Escalation configuration snapshot exposed to Web UI (`EnvDrawer`). */
export const autoDispatchConfigSummarySchema = z.object({
  mode: autoDispatchModeSchema,
  threshold: z.number().int().min(0).max(100),
  escalationEnabled: z.boolean(),
  escalationContextTokens: z.number().int().nonnegative(),
  escalationTestFailures: z.number().int().positive(),
})
export type AutoDispatchConfigSummary = z.infer<typeof autoDispatchConfigSummarySchema>

export const systemLoadPressureSchema = z.enum(['normal', 'elevated', 'high', 'critical'])
export type SystemLoadPressure = z.infer<typeof systemLoadPressureSchema>

export const triageInboxStageSchema = z.union([z.literal(1), z.literal(2), z.literal(3)])
export type TriageInboxStage = z.infer<typeof triageInboxStageSchema>

export const triageInboxKindSchema = z.enum([
  'question',
  'approval',
  'blocked',
  'circuit_open',
  'ready_to_land',
])
export type TriageInboxKind = z.infer<typeof triageInboxKindSchema>

/** Per-model/provider USD tariff per 1M tokens for multi-provider cost accounting. */
export const providerTariffSchema = z.object({
  inputPerMillionUsd: z.number().nonnegative(),
  cachedInputPerMillionUsd: z.number().nonnegative(),
  outputPerMillionUsd: z.number().nonnegative(),
  reasoningPerMillionUsd: z.number().nonnegative().optional(),
})
export type ProviderTariff = z.infer<typeof providerTariffSchema>

/** Real-time 3-state circuit breaker & throughput health for one `(provider, model)` route. */
export const routeHealthSnapshotSchema = z.object({
  routeKey: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  state: circuitBreakerStateSchema,
  consecutiveFailures: z.number().int().nonnegative(),
  totalRequests: z.number().int().nonnegative(),
  totalSuccesses: z.number().int().nonnegative(),
  totalFailures: z.number().int().nonnegative(),
  successRate: z.number().min(0).max(1),
  avgTtftMs: z.number().nonnegative().nullable(),
  avgTokensPerSec: z.number().nonnegative().nullable(),
  lastLatencyMs: z.number().nonnegative().nullable().optional(),
  lastError: z.string().optional(),
  lastFailureAt: z.number().nonnegative().optional(),
  lastSuccessAt: z.number().nonnegative().optional(),
  cooldownUntil: z.number().nonnegative().optional(),
  openedAt: z.number().nonnegative().optional(),
  priority: z.number().int().nonnegative().optional(),
})
export type RouteHealthSnapshot = z.infer<typeof routeHealthSnapshotSchema>

/** Named multi-provider / heterogeneous routing preset switchable from Web UI or slash command. */
export const routingPresetSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
  description: z.string().max(240),
  builtin: z.boolean().optional(),
  workerModel: z.string().min(1).optional(),
  workerProvider: z.string().min(1).optional(),
  workerReasoningEffort: z.string().min(1).optional(),
  boostModel: z.string().min(1).optional(),
  boostProvider: z.string().min(1).optional(),
  boostReasoningEffort: z.string().min(1).optional(),
  fallbackChain: z.array(z.string().min(1)).optional(),
  roleAgents: z.record(z.string(), z.string().min(1)).optional(),
  maxActiveWorkers: z.number().int().min(1).max(16).optional(),
  circuitBreakerThreshold: z.number().int().min(1).max(20).optional(),
  circuitBreakerCooldownMs: z.number().int().min(5_000).optional(),
})
export type RoutingPreset = z.infer<typeof routingPresetSchema>

/** Built-in provider-agnostic routing presets (never hardcode unconfigured provider keys). */
export const BUILTIN_ROUTING_PRESETS: readonly RoutingPreset[] = Object.freeze([
  Object.freeze({
    id: 'balanced',
    name: '均衡默认',
    description: '常规切片走高效工蜂档，验收与审计自动升配 Boost，兼顾速度、质量与成本。',
    builtin: true,
    maxActiveWorkers: 4,
    circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
    circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  }),
  Object.freeze({
    id: 'heterogeneous',
    name: '异构全栈',
    description: '按擅长自动混编外部 CLI（UI/重构优先 Claude、算法/验收优先 Codex，未安装自动回退 DSH）。',
    builtin: true,
    roleAgents: {
      worker: 'dsh',
      verifier: 'codex',
      critic: 'claude',
    },
    maxActiveWorkers: 4,
    circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
    circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  }),
  Object.freeze({
    id: 'failover',
    name: '多商容灾',
    description: '高敏感 2 次失败快速熔断 + 45s 冷却探活，按优先级自动切备用线路并锁定单工蜂 KV 缓存。',
    builtin: true,
    maxActiveWorkers: 4,
    circuitBreakerThreshold: 2,
    circuitBreakerCooldownMs: 45_000,
  }),
  Object.freeze({
    id: 'economy',
    name: '极速省钱',
    description: '工蜂采用低推理开销快速并发，仅在失败升级或关键验收时切入高配模型。',
    builtin: true,
    workerReasoningEffort: 'low',
    boostReasoningEffort: 'medium',
    maxActiveWorkers: 4,
    circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
    circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  }),
])

/** Per-`(provider, model)` cumulative token & USD ledger entry (multi-provider cost breakdown). */
export const providerLedgerEntrySchema = z.object({
  routeKey: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  requests: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  reasoningTokens: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative(),
  agentRuntime: z.string().min(1).optional(),
})
export type ProviderLedgerEntry = z.infer<typeof providerLedgerEntrySchema>

/** Active endpoint latency & connectivity speedtest result (`probeRoutes` RPC). */
export const routeProbeResultSchema = z.object({
  routeKey: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  ok: z.boolean(),
  latencyMs: z.number().nonnegative().nullable(),
  ttftMs: z.number().nonnegative().nullable().optional(),
  statusCode: z.number().int().optional(),
  circuitState: circuitBreakerStateSchema,
  error: z.string().optional(),
  probedAt: z.number().nonnegative(),
})
export type RouteProbeResult = z.infer<typeof routeProbeResultSchema>

/** Sanitized read-only provider entry previewed from `~/.cc-switch/cc-switch.db` (never exposes raw API keys). */
export const ccSwitchProviderCandidateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  appType: z.string().min(1),
  protocol: z.enum([
    'openai-completions',
    'openai-responses',
    'anthropic-messages',
    'google-generative-ai',
    'unknown',
  ]),
  baseUrl: z.string().optional(),
  models: z.array(z.string()),
  hasApiKey: z.boolean(),
  apiKeyMasked: z.string().optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().nonnegative().optional(),
  selected: z.boolean().optional(),
})
export type CcSwitchProviderCandidate = z.infer<typeof ccSwitchProviderCandidateSchema>

/** Result of an explicit opt-in read-only CC Switch SQLite inspection or import (`importCcSwitch` RPC). */
export const ccSwitchImportResultSchema = z.object({
  ok: z.boolean(),
  dryRun: z.boolean(),
  dbPath: z.string(),
  found: z.boolean(),
  candidates: z.array(ccSwitchProviderCandidateSchema),
  importedIds: z.array(z.string()),
  skippedIds: z.array(z.string()),
  warnings: z.array(z.string()),
  error: z.string().optional(),
})
export type CcSwitchImportResult = z.infer<typeof ccSwitchImportResultSchema>

/** Probe metadata for a host or WSL2 agent execution backend (`dsh`, `claude`, `codex`, `gemini`, `opencode`, `acp:*`). */
export const agentRuntimeInfoSchema = z.object({
  id: z.string().min(1),
  kind: externalAgentKindSchema,
  env: agentEnvSchema,
  displayName: z.string().min(1),
  available: z.boolean(),
  authenticated: z.boolean().optional(),
  version: z.string().optional(),
  executablePath: z.string().optional(),
  supportsResume: z.boolean(),
  supportsReadOnly: z.boolean(),
  supportsStreaming: z.boolean(),
  strengths: z.string().optional(),
  error: z.string().optional(),
  probedAt: z.number().nonnegative().optional(),
})
export type AgentRuntimeInfo = z.infer<typeof agentRuntimeInfoSchema>

/** Built-in isolated WSL2 ext4 runtime environment probe snapshot. */
export const wslEnvironmentStatusSchema = z.object({
  platform: z.enum(['win32', 'linux', 'darwin', 'other']),
  inWsl: z.boolean(),
  enabled: z.boolean(),
  available: z.boolean(),
  distro: z.string().optional(),
  cleanRoot: z.string().optional(),
  isolatedEnvReady: z.boolean(),
  nodeVersion: z.string().optional(),
  gitVersion: z.string().optional(),
  setupHint: z.string().optional(),
  error: z.string().optional(),
  checkedAt: z.number().nonnegative(),
})
export type WslEnvironmentStatus = z.infer<typeof wslEnvironmentStatusSchema>

/** Built-in portable PowerShell 7.4 LTS & dual-engine shadow verification status. */
export const pwshEnvironmentStatusSchema = z.object({
  required: z.boolean(),
  available: z.boolean(),
  bundled: z.boolean(),
  path: z.string().optional(),
  version: z.string().optional(),
  majorVersion: z.number().int().nonnegative().optional(),
  utf8Locked: z.boolean(),
  curlAliasRemoved: z.boolean().optional(),
  fallbackBlocked: z.boolean(),
  shadowEngine: z.enum(['pwsh7', 'wsl-bash', 'posix-sh', 'fallback']),
  setupHint: z.string().optional(),
  error: z.string().optional(),
  checkedAt: z.number().nonnegative(),
})
export type PwshEnvironmentStatus = z.infer<typeof pwshEnvironmentStatusSchema>

/** Cross-platform host CPU/memory & adaptive concurrency backpressure snapshot (Space Load Monitor). */
export const systemLoadSnapshotSchema = z.object({
  cpuPercent: z.number().min(0).max(100),
  freeMemMb: z.number().nonnegative(),
  totalMemMb: z.number().nonnegative(),
  memUsedPercent: z.number().min(0).max(100),
  rssMb: z.number().nonnegative(),
  activeWorkers: z.number().int().nonnegative(),
  configuredMaxWorkers: z.number().int().positive(),
  recommendedMaxWorkers: z.number().int().positive(),
  throttled: z.boolean(),
  pressure: systemLoadPressureSchema,
  sampledAt: z.number().nonnegative(),
})
export type SystemLoadSnapshot = z.infer<typeof systemLoadSnapshotSchema>

/** One selectable Choice Card option in Mira's interactive pending-question prompt. */
export const pendingQuestionOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  value: z.string().optional(),
  recommended: z.boolean().optional(),
})
export type PendingQuestionOption = z.infer<typeof pendingQuestionOptionSchema>

/** Live structured human question bridged bidirectionally between main chat and Swarm Choice Cards. */
export const pendingQuestionStateSchema = z.object({
  id: z.string().min(1),
  callId: z.string().min(1).optional(),
  sessionId: z.string().min(1),
  member: z.string().min(1).optional(),
  title: z.string().optional(),
  prompt: z.string().min(1),
  options: z.array(pendingQuestionOptionSchema),
  allowFreeText: z.boolean().optional(),
  multiSelect: z.boolean().optional(),
  createdAt: z.number().nonnegative(),
  timedOutInChat: z.boolean().optional(),
})
export type PendingQuestionState = z.infer<typeof pendingQuestionStateSchema>

/** Single prioritized card inside Mira's 3-stage `Needs you` Triage Inbox. */
export const triageInboxItemSchema = z.object({
  id: z.string().min(1),
  stage: triageInboxStageSchema,
  kind: triageInboxKindSchema,
  member: z.string().min(1).optional(),
  taskId: z.string().min(1).optional(),
  title: z.string().min(1),
  summary: z.string(),
  createdAt: z.number().nonnegative(),
  expiresAtMs: z.number().int().nonnegative().optional(),
  question: pendingQuestionStateSchema.optional(),
  approvalId: z.string().min(1).optional(),
  routeKey: z.string().min(1).optional(),
  agentRuntime: z.string().min(1).optional(),
})
export type TriageInboxItem = z.infer<typeof triageInboxItemSchema>

/** Coalesced SSE payload frame pushed by `/api/dsh-swarm/events` (500ms throttle + immediate initial snapshot). */
export const liveTelemetryFrameSchema = z.object({
  v: z.literal(1),
  sessionId: z.string().min(1),
  handoffId: z.string().optional(),
  seq: z.number().int().nonnegative(),
  ts: z.number().nonnegative(),
  workers: z.record(z.string(), liveWorkerTelemetrySchema),
  tokenTotals: tokenTotalsSchema,
  cacheHitRate: z.number().min(0).max(1),
  boostShare: z.number().min(0).max(1),
  budgetPct: z.number().nonnegative(),
  shadowVerify: shadowVerifyStatusSchema.nullable(),
  awaitingHuman: awaitingHumanSchema.nullable(),
  systemLoad: systemLoadSnapshotSchema.nullable().optional(),
  routeHealth: z.array(routeHealthSnapshotSchema).optional(),
  providerLedger: z.array(providerLedgerEntrySchema).optional(),
  pendingQuestion: pendingQuestionStateSchema.nullable().optional(),
  triageCount: z.number().int().nonnegative().optional(),
})
export type LiveTelemetryFrame = z.infer<typeof liveTelemetryFrameSchema>

// ---------------------------------------------------------------------------
// Plugin Configuration Shape (Plain Values; Host Uses Schemastery `.volatile()`)
// ---------------------------------------------------------------------------

/** Plugin configuration shape (plain values; Host applies Schemastery defaults & `.volatile()`). */
export interface DshSwarmConfig {
  /** Optional cost-efficient model id (or `<provider>/<model>`) for routine `worker` slices (3-tier routing). */
  workerModel?: string
  /** Optional provider override for routine `worker` tier; defaults to root session provider. */
  workerProvider?: string
  /** Optional reasoning effort for routine `worker` tier. */
  workerReasoningEffort?: string
  /** Optional model id (or `<provider>/<model>`) for `boost` tier (verifier, critic, escalated workers). */
  boostModel?: string
  /** Optional provider override for `boost` tier; defaults to root session provider. */
  boostProvider?: string
  /** Optional reasoning effort for `boost` tier (e.g. `'high'`). */
  boostReasoningEffort?: string
  /** Optional ordered fallback model specs (`<provider>/<model>` or `<model>`) for 429/5xx failover. */
  fallbackChain?: readonly string[]
  /** Maximum concurrently running worker turns (default 4). */
  maxActiveWorkers: number
  /** Default worker workspace isolation mode (`'tree'` or `'inherit'`). */
  defaultWorkspace: WorkspaceMode
  /** Zero-token host watchdog interval in ms (default 30_000). */
  watchdogIntervalMs: number
  /** Quiet-waiting idle eviction timeout in ms (default 300_000). */
  idleEvictMs: number
  /** Stall threshold in ms before nudging coordinator (default 120_000). */
  stallTimeoutMs: number
  /** Silent `working` worker liveness timeout in ms (default 180_000). */
  workerSilenceTimeoutMs: number
  /** Soft heartbeat step count within a single worker wake window (default 20). */
  workerSoftHeartbeatSteps: number
  /** Hard step ceiling within a single worker wake window (default 25). */
  maxWorkerSteps: number
  /** Optional total swarm billed token budget cap (`0` = unlimited). */
  maxSwarmTokens: number
  /** Optional total swarm estimated USD budget cap (`0` = unlimited). */
  maxEstimatedCostUsd: number
  /** Optional shadow-integration verification command (`'auto'` or explicit shell command). */
  verifyCommand?: string
  /** Enable Verified Shadow Integration Queue before landing into `rootCwd` (default `true`). */
  shadowIntegration: boolean
  /** Automatically advance Teamwork plan DAG states and wake newly ready downstream tasks (default `true`). */
  autoAdvanceDag: boolean
  /** Timeout in ms for interactive Web approval banners before failing closed to `'deny'` (default 60_000). */
  approvalTimeoutMs: number
  /** Illustrative uncached input price per 1M tokens in USD (default `0.28`). */
  costPerMillionInputUsd: number
  /** Illustrative cached input price per 1M tokens in USD (default `0.028`). */
  costPerMillionCachedInputUsd: number
  /** Illustrative output price per 1M tokens in USD (default `0.42`). */
  costPerMillionOutputUsd: number
  /** Cost multiplier applied to `boost` tier usage when no route-specific tariff is configured (default `3.0`). */
  boostCostMultiplier: number
  /** Active named routing preset id (e.g. `'balanced'`, `'heterogeneous'`, `'failover'`, `'economy'`). */
  activePreset?: string
  /** Optional custom routing presets merged alongside `BUILTIN_ROUTING_PRESETS`. */
  routingPresets?: readonly RoutingPreset[]
  /** Optional model/provider allowlist restricting automated routing & failover targets. */
  modelAllowlist?: readonly string[]
  /** Consecutive failures before opening a route's circuit breaker (default `3`). */
  circuitBreakerThreshold: number
  /** Cooldown window in ms before an open circuit breaker enters `half_open` probe (default `60_000`). */
  circuitBreakerCooldownMs: number
  /** Optional per-route/model USD tariff overrides keyed by `<provider>/<model>` or `<model>`. */
  providerPricing?: Readonly<Record<string, ProviderTariff>>
  /** Enable heterogeneous external CLI/ACP worker runtimes (`claude`, `codex`, `gemini`, `opencode`, `acp:*`; default `true`). */
  externalAgentsEnabled: boolean
  /** Enable built-in isolated WSL2 ext4 worktree bridge & `wsl:*` runtimes on Windows (default `true`). */
  wslEnabled: boolean
  /**
   * Default execution environment on Windows when `agent` is omitted:
   * - `'auto'` (default): prefer WSL2 ext4 (`wsl:dsh` + `wsl-bash` shadow verify) when ready,
   *   and seamlessly fall back to Windows host + portable `pwsh 7` otherwise.
   * - `'wsl'`: prefer WSL2 strictly (records an explicit fallback warning when WSL2 is unavailable).
   * - `'host'`: force host runtime (`pwsh 7` on Windows) unless caller explicitly passes `agent: 'wsl:*'`.
   */
  defaultAgentEnv?: DefaultAgentEnv
  /** Default WSL2 distro name for built-in isolated ext4 execution (default `'Ubuntu-24.04'`). */
  wslDistro: string
  /** Optional explicit path to portable/installed PowerShell 7 (`pwsh.exe`). */
  pwsh7Path?: string
  /** Require PowerShell 7 on Windows and block silent fallback to legacy PowerShell 5.1 (default `true`). */
  requirePwsh7: boolean
  /** Minimum free host RAM in MiB before adaptive Space Load Monitor throttles concurrency (default `1536`). */
  minFreeMemMb: number
  /**
   * Pre-turn local heuristic Auto-Dispatch mode (0 cloud LLM tokens, `<5ms`):
   * - `'off'`: disable pre-turn automatic suggestions and `/handoff` micro-task downgrade.
   * - `'suggest'` (default): surface a 1-click Choice Card when a normal chat task scores `>= threshold`.
   * - `'auto'`: automatically start Swarm on complex tasks and downgrade tiny `/handoff` tasks unless `--force`.
   */
  autoDispatchMode?: AutoDispatchMode
  /** Heuristic complexity/parallelism threshold (`0–100`, default `60`) for recommending Swarm. */
  autoDispatchThreshold?: number
  /** Enable mid-session dynamic escalation hints when a solo agent bloats or oscillates (default `true`). */
  autoEscalationEnabled?: boolean
  /** Solo session context token threshold triggering dynamic escalation hint (default `60_000`). */
  autoEscalationContextTokens?: number
  /** Consecutive failing test runs on the same target triggering oscillation escalation hint (default `2`). */
  autoEscalationTestFailures?: number
}

export const DEFAULT_SWARM_CONFIG: Readonly<
  DshSwarmConfig & {
    readonly defaultAgentEnv: DefaultAgentEnv
    readonly autoDispatchMode: AutoDispatchMode
    readonly autoDispatchThreshold: number
    readonly autoEscalationEnabled: boolean
    readonly autoEscalationContextTokens: number
    readonly autoEscalationTestFailures: number
  }
> = Object.freeze({
  maxActiveWorkers: 4,
  defaultWorkspace: 'tree',
  watchdogIntervalMs: 30_000,
  idleEvictMs: 300_000,
  stallTimeoutMs: 120_000,
  workerSilenceTimeoutMs: DEFAULT_WORKER_SILENCE_TIMEOUT_MS,
  workerSoftHeartbeatSteps: DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS,
  maxWorkerSteps: DEFAULT_MAX_WORKER_STEPS,
  maxSwarmTokens: 0,
  maxEstimatedCostUsd: 0,
  shadowIntegration: true,
  autoAdvanceDag: true,
  approvalTimeoutMs: DEFAULT_APPROVAL_TIMEOUT_MS,
  costPerMillionInputUsd: 0.28,
  costPerMillionCachedInputUsd: 0.028,
  costPerMillionOutputUsd: 0.42,
  boostCostMultiplier: 3.0,
  circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
  circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  externalAgentsEnabled: true,
  wslEnabled: true,
  defaultAgentEnv: 'auto',
  wslDistro: DEFAULT_WSL_DISTRO,
  requirePwsh7: true,
  minFreeMemMb: DEFAULT_MIN_FREE_MEM_MB,
  autoDispatchMode: 'suggest',
  autoDispatchThreshold: DEFAULT_AUTO_DISPATCH_THRESHOLD,
  autoEscalationEnabled: true,
  autoEscalationContextTokens: DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS,
  autoEscalationTestFailures: DEFAULT_AUTO_ESCALATION_TEST_FAILURES,
})
