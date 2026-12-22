// src/protocol/types.ts
import { z } from "zod";
var PLUGIN_NAME = "dsh-swarm";
var RPC_CHANNEL = "/dsh-swarm";
var ARTIFACT_ROUTE = "/api/dsh-swarm/artifact";
var TELEMETRY_SSE_ROUTE = "/api/dsh-swarm/events";
var PROJECTION_KEY = "dshSwarm";
var SUMMARY_PROJECTION_KEY = "dshSwarmSummary";
var BOARD_RECORD_TYPE = "plugin:dsh-swarm/board";
var ROSTER_RECORD_TYPE = "plugin:dsh-swarm/roster";
var DELTA_RECORD_TYPE = "plugin:dsh-swarm/delta";
var DISPATCH_MESSAGE_SOURCE_KIND = "dsh-swarm-dispatch";
var DEFAULT_CHANNEL = "main";
var BOARD_WIRE_LIMIT = 60;
var AUTO_BOOST_FAILURE_THRESHOLD = 2;
var DEFAULT_APPROVAL_TIMEOUT_MS = 6e4;
var DEFAULT_TELEMETRY_THROTTLE_MS = 500;
var DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS = 20;
var DEFAULT_MAX_WORKER_STEPS = 25;
var DEFAULT_WORKER_SILENCE_TIMEOUT_MS = 18e4;
var DEFAULT_OSCILLATION_FAILURE_THRESHOLD = 3;
var DEFAULT_BUDGET_WARN_RATIO = 0.8;
var DEFAULT_CIRCUIT_BREAKER_THRESHOLD = 3;
var DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS = 6e4;
var DEFAULT_WSL_DISTRO = "Ubuntu-24.04";
var DEFAULT_MIN_FREE_MEM_MB = 1536;
var MEMBER_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/;
var RESERVED_MEMBER_NAMES = /* @__PURE__ */ new Set([
  "all",
  "coordinator",
  "human",
  "watchdog"
]);
var COMPETING_WORKER_DENY_TOOLS = [
  "ask_user_question",
  "create_goal",
  "update_goal",
  "get_goal",
  "subagent",
  "subagent_fork",
  "list_subagent_models",
  "send_message",
  "list_agents",
  "wait_agent",
  "interrupt_agent",
  "workflow",
  "team_task_create",
  "team_task_list",
  "team_task_get",
  "team_task_update",
  "notebook_recall"
];
var READONLY_ROLE_DENY_TOOLS = [
  "write",
  "edit",
  "apply_patch",
  "str_replace_editor"
];
var COORDINATOR_ACTIVE_DENY_TOOLS = [
  "create_goal",
  "update_goal",
  "get_goal",
  "subagent",
  "subagent_fork",
  "list_subagent_models",
  "send_message",
  "list_agents",
  "wait_agent",
  "interrupt_agent",
  "workflow",
  "team_task_create",
  "team_task_list",
  "team_task_get",
  "team_task_update"
];
var handoffModeSchema = z.enum(["swarm", "boost", "teamwork", "fast"]);
var handoffStatusSchema = z.enum(["idle", "active", "paused", "done", "cancelled"]);
var memberRoleSchema = z.enum(["coordinator", "worker", "verifier", "critic"]);
var workerRoleSchema = z.enum(["worker", "verifier", "critic"]);
var memberStateSchema = z.enum(["working", "waiting", "stopped", "killed"]);
var modelTierSchema = z.enum(["default", "boost"]);
var routingTierSchema = z.enum(["worker", "coordinator", "boost"]);
var workerContextModeSchema = z.enum(["diff", "fork", "fresh"]);
var workspaceModeSchema = z.enum(["tree", "inherit"]);
var wakeModeSchema = z.enum(["mentions", "all"]);
var taskStatusSchema = z.enum(["pending", "in_progress", "verifying", "done", "blocked"]);
var boardTagSchema = z.enum(["note", "done", "checkpoint", "blocked", "stall", "claim", "decision"]);
var approvalDecisionSchema = z.enum(["allow", "deny"]);
var shadowVerifyPhaseSchema = z.enum(["idle", "applying", "verifying", "passed", "failed"]);
var awaitingHumanKindSchema = z.enum(["question", "approval"]);
var agentEnvSchema = z.enum(["host", "wsl"]);
var externalAgentKindSchema = z.enum(["dsh", "claude", "codex", "gemini", "opencode", "acp"]);
var modelRouteSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  reasoningEffort: z.string().min(1).optional()
});
var rollbackEntrySchema = z.object({
  landId: z.string().min(1),
  member: z.string().min(1),
  landedAt: z.number().nonnegative(),
  files: z.array(z.string()),
  rolledBack: z.boolean().optional(),
  rolledBackAt: z.number().nonnegative().optional()
});
var awaitingHumanSchema = z.object({
  kind: awaitingHumanKindSchema,
  id: z.string().min(1).optional(),
  member: z.string().min(1).optional(),
  summary: z.string(),
  expiresAt: z.string().optional(),
  expiresAtMs: z.number().int().nonnegative().optional()
});
var tokenTotalsSchema = z.object({
  input: z.number().int().nonnegative(),
  cachedInput: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  reasoning: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative()
});
var EMPTY_TOKEN_TOTALS = Object.freeze({
  input: 0,
  cachedInput: 0,
  output: 0,
  reasoning: 0,
  estimatedCostUsd: 0
});
var workerTokenUsageSchema = z.object({
  input: z.number().int().nonnegative(),
  cachedInput: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  reasoning: z.number().int().nonnegative()
});
var liveWorkerActionSchema = z.object({
  tool: z.string().min(1),
  targetSummary: z.string(),
  startedAt: z.number().nonnegative(),
  finishedAt: z.number().nonnegative().optional(),
  ok: z.boolean().optional()
});
var liveWorkerPhaseSchema = z.enum(["idle", "thinking", "tool", "streaming"]);
var liveWorkerTelemetrySchema = z.object({
  member: z.string().min(1),
  phase: liveWorkerPhaseSchema.optional(),
  currentTool: z.string().nullable(),
  targetSummary: z.string().nullable(),
  step: z.number().int().nonnegative(),
  turnStartedAt: z.number().nonnegative().nullable(),
  lastActivityAt: z.number().nonnegative(),
  recentActions: z.array(liveWorkerActionSchema),
  tokens: workerTokenUsageSchema,
  oscillationCount: z.number().int().nonnegative()
});
var shadowVerifyStatusSchema = z.object({
  member: z.string().min(1),
  phase: shadowVerifyPhaseSchema,
  command: z.string().optional(),
  startedAt: z.number().nonnegative().optional(),
  finishedAt: z.number().nonnegative().optional(),
  summary: z.string().optional(),
  tailLines: z.array(z.string()).optional(),
  landId: z.string().optional()
});
var planTaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  owner: z.string().optional(),
  blockedBy: z.array(z.string()).optional(),
  ownedPaths: z.array(z.string()).optional(),
  acceptance: z.string().optional(),
  status: taskStatusSchema,
  attempts: z.number().int().nonnegative(),
  boosted: z.boolean().optional(),
  updatedAt: z.number().optional()
});
var rosterMemberSchema = z.object({
  name: z.string().min(1),
  role: memberRoleSchema,
  state: memberStateSchema,
  sessionId: z.string().min(1).optional(),
  spawnedBy: z.string().min(1),
  forkedFrom: z.string().min(1).optional(),
  workspaceMode: workspaceModeSchema,
  workspacePath: z.string(),
  baseSha: z.string().optional(),
  ownedPaths: z.array(z.string()).optional(),
  tier: modelTierSchema,
  model: modelRouteSchema.optional(),
  boostEffective: z.boolean().optional(),
  agentRuntime: z.string().min(1).max(64).optional(),
  agentEnv: agentEnvSchema.optional(),
  externalSessionId: z.string().min(1).optional(),
  routeProvider: z.string().min(1).optional(),
  routeModel: z.string().min(1).optional(),
  stickyRouteKey: z.string().min(1).optional(),
  contextMode: workerContextModeSchema.optional(),
  wakeMode: wakeModeSchema.optional(),
  waitSince: z.number().int().nonnegative().optional(),
  lastPostedSeq: z.number().int().nonnegative().optional(),
  landed: z.boolean().optional(),
  lastLandId: z.string().min(1).optional(),
  landHistory: z.array(rollbackEntrySchema).optional(),
  killReason: z.string().optional(),
  updatedAt: z.number()
});
var authorRoleSchema = z.enum(["coordinator", "worker", "verifier", "critic", "human", "system"]);
var boardRecordSchema = z.object({
  v: z.literal(1),
  handoffId: z.string().min(1),
  seq: z.number().int().positive(),
  author: z.string().min(1),
  authorRole: authorRoleSchema,
  text: z.string(),
  mentions: z.array(z.string()),
  tag: boardTagSchema,
  screenshots: z.array(z.string()),
  channel: z.string().min(1),
  meta: z.record(z.string(), z.unknown()).optional(),
  ts: z.number()
});
var swarmMetricsSchema = z.object({
  turnsUsed: z.number().int().nonnegative(),
  boostEscalations: z.number().int().nonnegative(),
  failovers: z.number().int().nonnegative(),
  stallNudges: z.number().int().nonnegative(),
  tokenUsage: tokenTotalsSchema.optional(),
  cacheHitRate: z.number().min(0).max(1).optional(),
  boostShare: z.number().min(0).max(1).optional(),
  budgetPct: z.number().nonnegative().optional()
});
var swarmMetricsDeltaSchema = z.object({
  turnsUsed: z.number().int().optional(),
  boostEscalations: z.number().int().optional(),
  failovers: z.number().int().optional(),
  stallNudges: z.number().int().optional()
});
var rosterSnapshotRecordSchema = z.object({
  v: z.literal(1),
  handoffId: z.string().min(1),
  status: handoffStatusSchema,
  mode: handoffModeSchema,
  title: z.string(),
  objective: z.string(),
  members: z.array(rosterMemberSchema),
  plan: z.array(planTaskSchema),
  metrics: swarmMetricsSchema,
  landHistory: z.array(rollbackEntrySchema).optional(),
  awaitingHuman: awaitingHumanSchema.nullable().optional(),
  updatedAt: z.number()
});
var rosterMemberPatchSchema = z.object({
  state: memberStateSchema.optional(),
  tier: modelTierSchema.optional(),
  model: modelRouteSchema.optional(),
  boostEffective: z.boolean().optional(),
  agentRuntime: z.string().min(1).max(64).optional(),
  agentEnv: agentEnvSchema.optional(),
  externalSessionId: z.string().min(1).optional(),
  routeProvider: z.string().min(1).optional(),
  routeModel: z.string().min(1).optional(),
  /** Empty string `''` clears `stickyRouteKey` in `applyMemberPatchFields`. */
  stickyRouteKey: z.string().optional(),
  contextMode: workerContextModeSchema.optional(),
  wakeMode: wakeModeSchema.optional(),
  waitSince: z.number().int().nonnegative().optional(),
  lastPostedSeq: z.number().int().nonnegative().optional(),
  landed: z.boolean().optional(),
  lastLandId: z.string().min(1).optional(),
  killReason: z.string().optional(),
  ownedPaths: z.array(z.string()).optional(),
  workspaceMode: workspaceModeSchema.optional(),
  workspacePath: z.string().optional(),
  baseSha: z.string().optional()
});
var swarmDeltaRecordSchema = z.discriminatedUnion("op", [
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("status"),
    status: handoffStatusSchema,
    mode: handoffModeSchema.optional(),
    title: z.string().optional(),
    objective: z.string().optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("member_upsert"),
    member: rosterMemberSchema,
    metricsDelta: swarmMetricsDeltaSchema.optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("member_patch"),
    name: z.string().min(1),
    patch: rosterMemberPatchSchema,
    metricsDelta: swarmMetricsDeltaSchema.optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("plan_upsert"),
    items: z.array(planTaskSchema),
    replaceAll: z.boolean().optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("land_record"),
    entry: rollbackEntrySchema,
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("land_rollback"),
    landId: z.string().min(1),
    member: z.string().min(1).optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("metrics_sync"),
    metricsDelta: swarmMetricsDeltaSchema.optional(),
    tokenUsage: tokenTotalsSchema.optional(),
    cacheHitRate: z.number().min(0).max(1).optional(),
    boostShare: z.number().min(0).max(1).optional(),
    budgetPct: z.number().nonnegative().optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("awaiting_human"),
    awaitingHuman: awaitingHumanSchema.nullable(),
    ts: z.number()
  })
]);
var swarmSummaryViewSchema = z.object({
  handoffId: z.string().min(1),
  status: handoffStatusSchema,
  mode: handoffModeSchema,
  title: z.string(),
  activeCount: z.number().int().nonnegative(),
  waitingCount: z.number().int().nonnegative(),
  blockedCount: z.number().int().nonnegative(),
  unlandedCount: z.number().int().nonnegative(),
  doneTasks: z.number().int().nonnegative(),
  totalTasks: z.number().int().nonnegative(),
  awaitingHuman: awaitingHumanSchema.nullable(),
  tokenTotals: tokenTotalsSchema,
  budgetPct: z.number().nonnegative(),
  updatedAt: z.number()
});
var swarmStateViewSchema = z.object({
  handoffId: z.string().min(1),
  status: handoffStatusSchema,
  mode: handoffModeSchema,
  title: z.string(),
  objective: z.string(),
  members: z.array(rosterMemberSchema),
  plan: z.array(planTaskSchema),
  boardHeadSeq: z.number().int().nonnegative(),
  truncatedBeforeSeq: z.number().int().nonnegative(),
  board: z.array(boardRecordSchema),
  metrics: swarmMetricsSchema,
  landHistory: z.array(rollbackEntrySchema).optional(),
  awaitingHuman: awaitingHumanSchema.nullable().optional(),
  updatedAt: z.number()
});

// src/protocol/runtime.ts
import { z as z2 } from "zod";
var circuitBreakerStateSchema = z2.enum(["closed", "open", "half_open"]);
var defaultAgentEnvSchema = z2.enum(["auto", "wsl", "host"]);
var DEFAULT_AUTO_DISPATCH_THRESHOLD = 60;
var DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS = 6e4;
var DEFAULT_AUTO_ESCALATION_TEST_FAILURES = 2;
var autoDispatchModeSchema = z2.enum(["off", "suggest", "auto"]);
var autoDispatchVerdictSchema = z2.enum(["single", "suggest_swarm", "auto_swarm"]);
var autoDispatchDecisionSchema = z2.object({
  score: z2.number().min(0).max(100),
  threshold: z2.number().min(0).max(100),
  verdict: autoDispatchVerdictSchema,
  shouldUseSwarm: z2.boolean(),
  reasons: z2.array(z2.string()),
  recommendedMode: handoffModeSchema,
  recommendedWorkers: z2.number().int().min(1).max(16),
  savingsHint: z2.string(),
  forced: z2.boolean().optional(),
  downgradedFromHandoff: z2.boolean().optional(),
  evaluatedAt: z2.number().nonnegative(),
  elapsedMs: z2.number().nonnegative()
});
var autoEscalationTriggerSchema = z2.enum(["context_bloat", "test_oscillation"]);
var autoEscalationSignalSchema = z2.object({
  sessionId: z2.string().min(1),
  trigger: autoEscalationTriggerSchema,
  reason: z2.string().min(1),
  contextTokens: z2.number().int().nonnegative().optional(),
  consecutiveTestFailures: z2.number().int().nonnegative().optional(),
  failingCommand: z2.string().optional(),
  recommendedMode: handoffModeSchema,
  recommendedWorkers: z2.number().int().min(1).max(16),
  suggestedCommand: z2.string().min(1),
  triggeredAt: z2.number().nonnegative()
});
var autoDispatchConfigSummarySchema = z2.object({
  mode: autoDispatchModeSchema,
  threshold: z2.number().int().min(0).max(100),
  escalationEnabled: z2.boolean(),
  escalationContextTokens: z2.number().int().nonnegative(),
  escalationTestFailures: z2.number().int().positive()
});
var systemLoadPressureSchema = z2.enum(["normal", "elevated", "high", "critical"]);
var triageInboxStageSchema = z2.union([z2.literal(1), z2.literal(2), z2.literal(3)]);
var triageInboxKindSchema = z2.enum([
  "question",
  "approval",
  "blocked",
  "circuit_open",
  "ready_to_land"
]);
var providerTariffSchema = z2.object({
  inputPerMillionUsd: z2.number().nonnegative(),
  cachedInputPerMillionUsd: z2.number().nonnegative(),
  outputPerMillionUsd: z2.number().nonnegative(),
  reasoningPerMillionUsd: z2.number().nonnegative().optional()
});
var routeHealthSnapshotSchema = z2.object({
  routeKey: z2.string().min(1),
  provider: z2.string().min(1),
  model: z2.string().min(1),
  state: circuitBreakerStateSchema,
  consecutiveFailures: z2.number().int().nonnegative(),
  totalRequests: z2.number().int().nonnegative(),
  totalSuccesses: z2.number().int().nonnegative(),
  totalFailures: z2.number().int().nonnegative(),
  successRate: z2.number().min(0).max(1),
  avgTtftMs: z2.number().nonnegative().nullable(),
  avgTokensPerSec: z2.number().nonnegative().nullable(),
  lastLatencyMs: z2.number().nonnegative().nullable().optional(),
  lastError: z2.string().optional(),
  lastFailureAt: z2.number().nonnegative().optional(),
  lastSuccessAt: z2.number().nonnegative().optional(),
  cooldownUntil: z2.number().nonnegative().optional(),
  openedAt: z2.number().nonnegative().optional(),
  priority: z2.number().int().nonnegative().optional()
});
var routingPresetSchema = z2.object({
  id: z2.string().min(1).max(64),
  name: z2.string().min(1).max(64),
  description: z2.string().max(240),
  builtin: z2.boolean().optional(),
  workerModel: z2.string().min(1).optional(),
  workerProvider: z2.string().min(1).optional(),
  workerReasoningEffort: z2.string().min(1).optional(),
  boostModel: z2.string().min(1).optional(),
  boostProvider: z2.string().min(1).optional(),
  boostReasoningEffort: z2.string().min(1).optional(),
  fallbackChain: z2.array(z2.string().min(1)).optional(),
  roleAgents: z2.record(z2.string(), z2.string().min(1)).optional(),
  maxActiveWorkers: z2.number().int().min(1).max(16).optional(),
  circuitBreakerThreshold: z2.number().int().min(1).max(20).optional(),
  circuitBreakerCooldownMs: z2.number().int().min(5e3).optional()
});
var BUILTIN_ROUTING_PRESETS = Object.freeze([
  Object.freeze({
    id: "balanced",
    name: "均衡默认",
    description: "常规切片走高效工蜂档，验收与审计自动升配 Boost，兼顾速度、质量与成本。",
    builtin: true,
    maxActiveWorkers: 4,
    circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
    circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS
  }),
  Object.freeze({
    id: "heterogeneous",
    name: "异构全栈",
    description: "按擅长自动混编外部 CLI（UI/重构优先 Claude、算法/验收优先 Codex，未安装自动回退 DSH）。",
    builtin: true,
    roleAgents: {
      worker: "dsh",
      verifier: "codex",
      critic: "claude"
    },
    maxActiveWorkers: 4,
    circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
    circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS
  }),
  Object.freeze({
    id: "failover",
    name: "多商容灾",
    description: "高敏感 2 次失败快速熔断 + 45s 冷却探活，按优先级自动切备用线路并锁定单工蜂 KV 缓存。",
    builtin: true,
    maxActiveWorkers: 4,
    circuitBreakerThreshold: 2,
    circuitBreakerCooldownMs: 45e3
  }),
  Object.freeze({
    id: "economy",
    name: "极速省钱",
    description: "工蜂采用低推理开销快速并发，仅在失败升级或关键验收时切入高配模型。",
    builtin: true,
    workerReasoningEffort: "low",
    boostReasoningEffort: "medium",
    maxActiveWorkers: 4,
    circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
    circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS
  })
]);
var providerLedgerEntrySchema = z2.object({
  routeKey: z2.string().min(1),
  provider: z2.string().min(1),
  model: z2.string().min(1),
  requests: z2.number().int().nonnegative(),
  inputTokens: z2.number().int().nonnegative(),
  cachedInputTokens: z2.number().int().nonnegative(),
  outputTokens: z2.number().int().nonnegative(),
  reasoningTokens: z2.number().int().nonnegative(),
  estimatedCostUsd: z2.number().nonnegative(),
  agentRuntime: z2.string().min(1).optional()
});
var routeProbeResultSchema = z2.object({
  routeKey: z2.string().min(1),
  provider: z2.string().min(1),
  model: z2.string().min(1),
  ok: z2.boolean(),
  latencyMs: z2.number().nonnegative().nullable(),
  ttftMs: z2.number().nonnegative().nullable().optional(),
  statusCode: z2.number().int().optional(),
  circuitState: circuitBreakerStateSchema,
  error: z2.string().optional(),
  probedAt: z2.number().nonnegative()
});
var ccSwitchProviderCandidateSchema = z2.object({
  id: z2.string().min(1),
  name: z2.string().min(1),
  appType: z2.string().min(1),
  protocol: z2.enum([
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
    "unknown"
  ]),
  baseUrl: z2.string().optional(),
  models: z2.array(z2.string()),
  hasApiKey: z2.boolean(),
  apiKeyMasked: z2.string().optional(),
  enabled: z2.boolean().optional(),
  priority: z2.number().int().nonnegative().optional(),
  selected: z2.boolean().optional()
});
var ccSwitchImportResultSchema = z2.object({
  ok: z2.boolean(),
  dryRun: z2.boolean(),
  dbPath: z2.string(),
  found: z2.boolean(),
  candidates: z2.array(ccSwitchProviderCandidateSchema),
  importedIds: z2.array(z2.string()),
  skippedIds: z2.array(z2.string()),
  warnings: z2.array(z2.string()),
  error: z2.string().optional()
});
var agentRuntimeInfoSchema = z2.object({
  id: z2.string().min(1),
  kind: externalAgentKindSchema,
  env: agentEnvSchema,
  displayName: z2.string().min(1),
  available: z2.boolean(),
  authenticated: z2.boolean().optional(),
  version: z2.string().optional(),
  executablePath: z2.string().optional(),
  supportsResume: z2.boolean(),
  supportsReadOnly: z2.boolean(),
  supportsStreaming: z2.boolean(),
  strengths: z2.string().optional(),
  error: z2.string().optional(),
  probedAt: z2.number().nonnegative().optional()
});
var wslEnvironmentStatusSchema = z2.object({
  platform: z2.enum(["win32", "linux", "darwin", "other"]),
  inWsl: z2.boolean(),
  enabled: z2.boolean(),
  available: z2.boolean(),
  distro: z2.string().optional(),
  cleanRoot: z2.string().optional(),
  isolatedEnvReady: z2.boolean(),
  nodeVersion: z2.string().optional(),
  gitVersion: z2.string().optional(),
  setupHint: z2.string().optional(),
  error: z2.string().optional(),
  checkedAt: z2.number().nonnegative()
});
var pwshEnvironmentStatusSchema = z2.object({
  required: z2.boolean(),
  available: z2.boolean(),
  bundled: z2.boolean(),
  path: z2.string().optional(),
  version: z2.string().optional(),
  majorVersion: z2.number().int().nonnegative().optional(),
  utf8Locked: z2.boolean(),
  curlAliasRemoved: z2.boolean().optional(),
  fallbackBlocked: z2.boolean(),
  shadowEngine: z2.enum(["pwsh7", "wsl-bash", "posix-sh", "fallback"]),
  setupHint: z2.string().optional(),
  error: z2.string().optional(),
  checkedAt: z2.number().nonnegative()
});
var systemLoadSnapshotSchema = z2.object({
  cpuPercent: z2.number().min(0).max(100),
  freeMemMb: z2.number().nonnegative(),
  totalMemMb: z2.number().nonnegative(),
  memUsedPercent: z2.number().min(0).max(100),
  rssMb: z2.number().nonnegative(),
  activeWorkers: z2.number().int().nonnegative(),
  configuredMaxWorkers: z2.number().int().positive(),
  recommendedMaxWorkers: z2.number().int().positive(),
  throttled: z2.boolean(),
  pressure: systemLoadPressureSchema,
  sampledAt: z2.number().nonnegative()
});
var pendingQuestionOptionSchema = z2.object({
  id: z2.string().min(1),
  label: z2.string().min(1),
  description: z2.string().optional(),
  value: z2.string().optional(),
  recommended: z2.boolean().optional()
});
var pendingQuestionStateSchema = z2.object({
  id: z2.string().min(1),
  callId: z2.string().min(1).optional(),
  sessionId: z2.string().min(1),
  member: z2.string().min(1).optional(),
  title: z2.string().optional(),
  prompt: z2.string().min(1),
  options: z2.array(pendingQuestionOptionSchema),
  allowFreeText: z2.boolean().optional(),
  multiSelect: z2.boolean().optional(),
  createdAt: z2.number().nonnegative(),
  timedOutInChat: z2.boolean().optional()
});
var triageInboxItemSchema = z2.object({
  id: z2.string().min(1),
  stage: triageInboxStageSchema,
  kind: triageInboxKindSchema,
  member: z2.string().min(1).optional(),
  taskId: z2.string().min(1).optional(),
  title: z2.string().min(1),
  summary: z2.string(),
  createdAt: z2.number().nonnegative(),
  expiresAtMs: z2.number().int().nonnegative().optional(),
  question: pendingQuestionStateSchema.optional(),
  approvalId: z2.string().min(1).optional(),
  routeKey: z2.string().min(1).optional(),
  agentRuntime: z2.string().min(1).optional()
});
var liveTelemetryFrameSchema = z2.object({
  v: z2.literal(1),
  sessionId: z2.string().min(1),
  handoffId: z2.string().optional(),
  seq: z2.number().int().nonnegative(),
  ts: z2.number().nonnegative(),
  workers: z2.record(z2.string(), liveWorkerTelemetrySchema),
  tokenTotals: tokenTotalsSchema,
  cacheHitRate: z2.number().min(0).max(1),
  boostShare: z2.number().min(0).max(1),
  budgetPct: z2.number().nonnegative(),
  shadowVerify: shadowVerifyStatusSchema.nullable(),
  awaitingHuman: awaitingHumanSchema.nullable(),
  systemLoad: systemLoadSnapshotSchema.nullable().optional(),
  routeHealth: z2.array(routeHealthSnapshotSchema).optional(),
  providerLedger: z2.array(providerLedgerEntrySchema).optional(),
  pendingQuestion: pendingQuestionStateSchema.nullable().optional(),
  triageCount: z2.number().int().nonnegative().optional()
});
var DEFAULT_SWARM_CONFIG = Object.freeze({
  maxActiveWorkers: 4,
  defaultWorkspace: "tree",
  watchdogIntervalMs: 3e4,
  idleEvictMs: 3e5,
  stallTimeoutMs: 12e4,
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
  boostCostMultiplier: 3,
  circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
  circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  externalAgentsEnabled: true,
  wslEnabled: true,
  defaultAgentEnv: "auto",
  wslDistro: DEFAULT_WSL_DISTRO,
  requirePwsh7: true,
  minFreeMemMb: DEFAULT_MIN_FREE_MEM_MB,
  autoDispatchMode: "suggest",
  autoDispatchThreshold: DEFAULT_AUTO_DISPATCH_THRESHOLD,
  autoEscalationEnabled: true,
  autoEscalationContextTokens: DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS,
  autoEscalationTestFailures: DEFAULT_AUTO_ESCALATION_TEST_FAILURES
});

// src/protocol/rpc.ts
var SWARM_RPC_METHODS = [
  "getState",
  "getTelemetry",
  "pause",
  "resume",
  "cancel",
  "postHumanMessage",
  "landWorker",
  "landMember",
  "previewLand",
  "getFileDiff",
  "rollbackLand",
  "boostWorker",
  "killWorker",
  "killMember",
  "steerWorker",
  "rejectAndRetryWorker",
  "resolveApproval",
  "getBoardPage",
  "exportReport",
  "getEnvironment",
  "applyRoutingPreset",
  "probeRoutes",
  "switchMemberModel",
  "importCcSwitch",
  "relayToWorker",
  "answerQuestion",
  "probeAgents",
  "evaluateAutoDispatch",
  "setAutoDispatchMode"
];

// src/protocol/tools.ts
import { z as z3 } from "zod";
var SWARM_TOOL_DESCRIPTIONS = Object.freeze({
  swarm: "Manage swarm roster, plan, and worktrees.",
  workerSwarm: "Manage helper workers and worktrees.",
  post_message: "Post to board and wake @mentioned members.",
  read_board: "Read board posts or roster status.",
  swarm_wait: "Sleep at zero tokens until matching board post."
});
var swarmActionSchema = z3.enum([
  "status",
  "models",
  "title",
  "plan",
  "add",
  "land",
  "model",
  "kill"
]).describe("Action");
var workerSwarmActionSchema = z3.enum([
  "status",
  "models",
  "add",
  "land",
  "model",
  "kill"
]).describe("Action");
var swarmPlanInputItemSchema = z3.object({
  id: z3.string().min(1),
  title: z3.string().min(1),
  owner: z3.string().optional(),
  blockedBy: z3.array(z3.string()).optional(),
  ownedPaths: z3.array(z3.string()).optional(),
  acceptance: z3.string().optional(),
  status: taskStatusSchema.optional(),
  attempts: z3.number().int().nonnegative().optional(),
  boosted: z3.boolean().optional()
});
var swarmToolArgsSchema = z3.object({
  action: swarmActionSchema,
  title: z3.string().optional().describe("Handoff title"),
  planItems: z3.array(swarmPlanInputItemSchema).optional().describe("Plan tasks (upsert by id)"),
  name: z3.string().optional().describe("Member name"),
  role: workerRoleSchema.optional().describe("Member role"),
  brief: z3.string().optional().describe("Task brief"),
  workspace: workspaceModeSchema.optional().describe("tree or inherit"),
  ownedPaths: z3.array(z3.string()).optional().describe("Owned paths"),
  fork: z3.string().optional().describe("Fork source"),
  tier: modelTierSchema.optional().describe("Model tier"),
  model: z3.string().optional().describe("Model id or provider/model"),
  agent: z3.string().min(1).max(64).optional().describe("Runner id (e.g. dsh, claude, codex, wsl:claude)"),
  n: z3.number().int().min(1).max(16).optional().describe("Replica count"),
  tasks: z3.array(z3.string()).max(16).optional().describe("Shard targets"),
  reason: z3.string().optional().describe("Kill reason"),
  force: z3.boolean().optional().describe("Force kill unlanded WIP")
});
var workerSwarmToolArgsSchema = swarmToolArgsSchema.omit({ title: true, planItems: true }).extend({ action: workerSwarmActionSchema });
var postMessageArgsSchema = z3.object({
  text: z3.string().min(1).describe("Message text"),
  tag: boardTagSchema.optional().describe("Optional tag"),
  meta: z3.record(z3.string(), z3.unknown()).optional().describe("Optional metadata")
});
var readBoardArgsSchema = z3.object({
  since: z3.number().int().nonnegative().optional().describe("After seq"),
  limit: z3.number().int().min(1).max(100).optional().describe("Max posts"),
  seqs: z3.array(z3.number().int().positive()).optional().describe("Exact seqs"),
  status: z3.boolean().optional().describe("Roster summary")
});
var swarmWaitArgsSchema = z3.object({
  since: z3.number().int().nonnegative().optional().describe("Last seen seq"),
  mentions_only: z3.boolean().optional().describe("Wake on @mentions only")
});
function isValidMemberName(name) {
  if (!MEMBER_NAME_RE.test(name)) return false;
  if (RESERVED_MEMBER_NAMES.has(name)) return false;
  if (name.startsWith("coordinator-")) return false;
  return true;
}
var ACP_SERVER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;
function parseAgentRuntimeSpec(raw) {
  if (raw === void 0) {
    return { id: "dsh", kind: "dsh", env: "host" };
  }
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) {
    return { id: "dsh", kind: "dsh", env: "host" };
  }
  if (trimmed.length > 64) return null;
  let env = "host";
  let rest = trimmed;
  if (rest.startsWith("wsl:")) {
    env = "wsl";
    rest = rest.slice(4);
  } else if (rest.startsWith("host:")) {
    env = "host";
    rest = rest.slice(5);
  }
  const prefix = env === "wsl" ? "wsl:" : "";
  if (rest === "dsh") {
    return { id: `${prefix}dsh`, kind: "dsh", env };
  }
  if (rest === "claude" || rest === "claude-code") {
    return { id: `${prefix}claude`, kind: "claude", env };
  }
  if (rest === "codex") {
    return { id: `${prefix}codex`, kind: "codex", env };
  }
  if (rest === "gemini" || rest === "gemini-cli") {
    return { id: `${prefix}gemini`, kind: "gemini", env };
  }
  if (rest === "opencode") {
    return { id: `${prefix}opencode`, kind: "opencode", env };
  }
  if (rest.startsWith("acp:")) {
    const serverId = rest.slice(4);
    if (!ACP_SERVER_ID_RE.test(serverId)) return null;
    return { id: `${prefix}acp:${serverId}`, kind: "acp", env, acpServerId: serverId };
  }
  return null;
}
var MENTION_RE = /(?:^|(?<![A-Za-z0-9._-]))@([a-z0-9][a-z0-9_-]{0,23})(?![A-Za-z0-9_-]|\.[A-Za-z])/gi;
function parseMentions(text) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  MENTION_RE.lastIndex = 0;
  let match;
  while ((match = MENTION_RE.exec(text)) !== null) {
    const target = match[1].toLowerCase();
    if (!seen.has(target)) {
      seen.add(target);
      out.push(target);
    }
  }
  return out;
}
function memberMatchesMention(memberName, mention) {
  const name = memberName.toLowerCase();
  const target = mention.toLowerCase();
  if (target === "all" || target === name) return true;
  if (name.startsWith(`${target}-`)) {
    const suffix = name.slice(target.length + 1);
    return /^\d+$/.test(suffix);
  }
  return false;
}
function shouldWakeMember(member, msg) {
  if (member.state === "killed") return false;
  if (msg.author.toLowerCase() === member.name.toLowerCase()) return false;
  if (msg.seq <= (member.waitSince ?? 0)) return false;
  if (member.wakeMode === "all") return true;
  return msg.mentions.some((m) => memberMatchesMention(member.name, m));
}
var LEADING_TAG_RE = /^\s*(?:@[a-z0-9][a-z0-9_-]{0,23}[\s,;:]*)+\[(done|checkpoint|blocked|stall|claim|decision)\]|^\s*\[(done|checkpoint|blocked|stall|claim|decision)\]/i;
function parseBoardTag(text) {
  const m = LEADING_TAG_RE.exec(text);
  const raw = (m?.[1] ?? m?.[2])?.toLowerCase();
  switch (raw) {
    case "done":
    case "checkpoint":
    case "blocked":
    case "stall":
    case "claim":
    case "decision":
      return raw;
    default:
      return "note";
  }
}
var SCREENSHOT_RE = /(?:^|[\s(\["'`])Screenshot:\s*((?:[A-Za-z]:[\\/]|\/|\.\.?[\\/])[^\s"'`<>|]+?\.(?:png|jpe?g|webp|svg))(?=$|[\s,;:)\]"'`])/gim;
function extractScreenshots(text) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  SCREENSHOT_RE.lastIndex = 0;
  let match;
  while ((match = SCREENSHOT_RE.exec(text)) !== null) {
    const p = match[1];
    if (!seen.has(p)) {
      seen.add(p);
      out.push(p);
    }
  }
  return out;
}
function isTaskReady(task, plan) {
  if (!task.blockedBy || task.blockedBy.length === 0) return true;
  const statusById = new Map(plan.map((t) => [t.id, t.status]));
  return task.blockedBy.every((depId) => statusById.get(depId) === "done");
}
function shouldAutoBoostTask(task) {
  return task.boosted === true || task.attempts >= AUTO_BOOST_FAILURE_THRESHOLD;
}
function applyTaskFailureAttempt(plan, taskId, now = Date.now()) {
  let updatedTask;
  let shouldEscalateBoost = false;
  const nextPlan = plan.map((item) => {
    if (item.id !== taskId) return item;
    const nextAttempts = item.attempts + 1;
    const nextBoosted = item.boosted === true || nextAttempts >= AUTO_BOOST_FAILURE_THRESHOLD;
    shouldEscalateBoost = nextBoosted;
    updatedTask = {
      ...item,
      attempts: nextAttempts,
      boosted: nextBoosted,
      updatedAt: now
    };
    return updatedTask;
  });
  return { plan: nextPlan, task: updatedTask, shouldEscalateBoost };
}
function mergePlanTasks(existing, incoming, replaceAll = false) {
  if (replaceAll) {
    return incoming.map((item) => ({ ...item }));
  }
  const byId = /* @__PURE__ */ new Map();
  const order = [];
  for (const prev of existing) {
    byId.set(prev.id, prev);
    order.push(prev.id);
  }
  for (const next of incoming) {
    if (!byId.has(next.id)) order.push(next.id);
    byId.set(next.id, next);
  }
  return order.map((id) => byId.get(id)).filter(Boolean);
}
function computeSwarmSummaryView(state, overrides) {
  let activeCount = 0;
  let waitingCount = 0;
  let unlandedCount = 0;
  for (const m of state.members) {
    if (m.state === "killed") continue;
    if (m.state === "working") activeCount += 1;
    else if (m.state === "waiting") waitingCount += 1;
    if (m.role !== "coordinator" && m.workspaceMode === "tree" && m.landed !== true) {
      unlandedCount += 1;
    }
  }
  let blockedCount = 0;
  let doneTasks = 0;
  for (const t of state.plan) {
    if (t.status === "blocked") blockedCount += 1;
    if (t.status === "done") doneTasks += 1;
  }
  const awaitingHuman = overrides?.awaitingHuman !== void 0 ? overrides.awaitingHuman : state.awaitingHuman ?? null;
  const tokenTotals = overrides?.tokenTotals ?? state.metrics.tokenUsage ?? { ...EMPTY_TOKEN_TOTALS };
  const budgetPct = overrides?.budgetPct ?? state.metrics.budgetPct ?? 0;
  return {
    handoffId: state.handoffId,
    status: state.status,
    mode: state.mode,
    title: state.title,
    activeCount,
    waitingCount,
    blockedCount,
    unlandedCount,
    doneTasks,
    totalTasks: state.plan.length,
    awaitingHuman,
    tokenTotals,
    budgetPct,
    updatedAt: state.updatedAt
  };
}
var BUILD_ARTIFACT_SEGMENT_RE = /^(?:dist|build|out|coverage|node_modules|\.vite|\.vite-temp|\.turbo|\.next|\.nuxt|\.cache|\.parcel-cache|__pycache__|\.pytest_cache|target)$/i;
var BUILD_ARTIFACT_FILE_RE = /(?:\.tsbuildinfo|\.log|\.tmp|\.swp|\.bak|\.map|\.pyc|\.pyo|\.DS_Store|Thumbs\.db)$/i;
function isBuildArtifactPath(relPosixPath) {
  const norm = relPosixPath.replace(/\\/g, "/").replace(/^\.\//, "").trim();
  if (!norm) return false;
  const parts = norm.split("/").filter(Boolean);
  for (const seg of parts.slice(0, -1)) {
    if (BUILD_ARTIFACT_SEGMENT_RE.test(seg)) return true;
  }
  const last = parts[parts.length - 1] ?? "";
  if (BUILD_ARTIFACT_SEGMENT_RE.test(last)) return true;
  return BUILD_ARTIFACT_FILE_RE.test(last);
}
function normalizePosixPrefix(raw) {
  return raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").trim();
}
function isPathOutsideOwnedPaths(relPosixPath, ownedPaths) {
  if (!ownedPaths || ownedPaths.length === 0) return false;
  const target = normalizePosixPrefix(relPosixPath);
  if (!target) return false;
  for (const rawOwner of ownedPaths) {
    const cleaned = normalizePosixPrefix(rawOwner.replace(/\/\*+$/, ""));
    if (!cleaned || cleaned === "." || cleaned === "*") return false;
    if (target === cleaned || target.startsWith(`${cleaned}/`)) {
      return false;
    }
  }
  return true;
}
export {
  ARTIFACT_ROUTE,
  AUTO_BOOST_FAILURE_THRESHOLD,
  BOARD_RECORD_TYPE,
  BOARD_WIRE_LIMIT,
  BUILTIN_ROUTING_PRESETS,
  COMPETING_WORKER_DENY_TOOLS,
  COORDINATOR_ACTIVE_DENY_TOOLS,
  DEFAULT_APPROVAL_TIMEOUT_MS,
  DEFAULT_AUTO_DISPATCH_THRESHOLD,
  DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS,
  DEFAULT_AUTO_ESCALATION_TEST_FAILURES,
  DEFAULT_BUDGET_WARN_RATIO,
  DEFAULT_CHANNEL,
  DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
  DEFAULT_MAX_WORKER_STEPS,
  DEFAULT_MIN_FREE_MEM_MB,
  DEFAULT_OSCILLATION_FAILURE_THRESHOLD,
  DEFAULT_SWARM_CONFIG,
  DEFAULT_TELEMETRY_THROTTLE_MS,
  DEFAULT_WORKER_SILENCE_TIMEOUT_MS,
  DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS,
  DEFAULT_WSL_DISTRO,
  DELTA_RECORD_TYPE,
  DISPATCH_MESSAGE_SOURCE_KIND,
  EMPTY_TOKEN_TOTALS,
  MEMBER_NAME_RE,
  PLUGIN_NAME,
  PROJECTION_KEY,
  READONLY_ROLE_DENY_TOOLS,
  RESERVED_MEMBER_NAMES,
  ROSTER_RECORD_TYPE,
  RPC_CHANNEL,
  SUMMARY_PROJECTION_KEY,
  SWARM_RPC_METHODS,
  SWARM_TOOL_DESCRIPTIONS,
  TELEMETRY_SSE_ROUTE,
  agentEnvSchema,
  agentRuntimeInfoSchema,
  applyTaskFailureAttempt,
  approvalDecisionSchema,
  authorRoleSchema,
  autoDispatchConfigSummarySchema,
  autoDispatchDecisionSchema,
  autoDispatchModeSchema,
  autoDispatchVerdictSchema,
  autoEscalationSignalSchema,
  autoEscalationTriggerSchema,
  awaitingHumanKindSchema,
  awaitingHumanSchema,
  boardRecordSchema,
  boardTagSchema,
  ccSwitchImportResultSchema,
  ccSwitchProviderCandidateSchema,
  circuitBreakerStateSchema,
  computeSwarmSummaryView,
  defaultAgentEnvSchema,
  externalAgentKindSchema,
  extractScreenshots,
  handoffModeSchema,
  handoffStatusSchema,
  isBuildArtifactPath,
  isPathOutsideOwnedPaths,
  isTaskReady,
  isValidMemberName,
  liveTelemetryFrameSchema,
  liveWorkerActionSchema,
  liveWorkerPhaseSchema,
  liveWorkerTelemetrySchema,
  memberMatchesMention,
  memberRoleSchema,
  memberStateSchema,
  mergePlanTasks,
  modelRouteSchema,
  modelTierSchema,
  parseAgentRuntimeSpec,
  parseBoardTag,
  parseMentions,
  pendingQuestionOptionSchema,
  pendingQuestionStateSchema,
  planTaskSchema,
  postMessageArgsSchema,
  providerLedgerEntrySchema,
  providerTariffSchema,
  pwshEnvironmentStatusSchema,
  readBoardArgsSchema,
  rollbackEntrySchema,
  rosterMemberPatchSchema,
  rosterMemberSchema,
  rosterSnapshotRecordSchema,
  routeHealthSnapshotSchema,
  routeProbeResultSchema,
  routingPresetSchema,
  routingTierSchema,
  shadowVerifyPhaseSchema,
  shadowVerifyStatusSchema,
  shouldAutoBoostTask,
  shouldWakeMember,
  swarmActionSchema,
  swarmDeltaRecordSchema,
  swarmMetricsDeltaSchema,
  swarmMetricsSchema,
  swarmPlanInputItemSchema,
  swarmStateViewSchema,
  swarmSummaryViewSchema,
  swarmToolArgsSchema,
  swarmWaitArgsSchema,
  systemLoadPressureSchema,
  systemLoadSnapshotSchema,
  taskStatusSchema,
  tokenTotalsSchema,
  triageInboxItemSchema,
  triageInboxKindSchema,
  triageInboxStageSchema,
  wakeModeSchema,
  workerContextModeSchema,
  workerRoleSchema,
  workerSwarmActionSchema,
  workerSwarmToolArgsSchema,
  workerTokenUsageSchema,
  workspaceModeSchema,
  wslEnvironmentStatusSchema
};
//# sourceMappingURL=protocol.js.map
