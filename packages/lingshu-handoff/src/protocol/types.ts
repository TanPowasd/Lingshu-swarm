/**
 * Core client-safe protocol constants, domain schemas, event-sourced ledger records,
 * and session projection type augmentations for `dsh-swarm`.
 *
 * @module dsh-swarm/protocol/types
 */

import { z } from 'zod'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const PLUGIN_NAME = 'dsh-swarm' as const
export const RPC_CHANNEL = '/dsh-swarm' as const
export const ARTIFACT_ROUTE = '/api/dsh-swarm/artifact' as const
export const TELEMETRY_SSE_ROUTE = '/api/dsh-swarm/events' as const
export const PROJECTION_KEY = 'dshSwarm' as const
export const SUMMARY_PROJECTION_KEY = 'dshSwarmSummary' as const
export const BOARD_RECORD_TYPE = 'plugin:dsh-swarm/board' as const
export const ROSTER_RECORD_TYPE = 'plugin:dsh-swarm/roster' as const
export const DELTA_RECORD_TYPE = 'plugin:dsh-swarm/delta' as const
export const DISPATCH_MESSAGE_SOURCE_KIND = 'dsh-swarm-dispatch' as const
export const DEFAULT_CHANNEL = 'main' as const
export const BOARD_WIRE_LIMIT = 60
export const AUTO_BOOST_FAILURE_THRESHOLD = 2
export const DEFAULT_APPROVAL_TIMEOUT_MS = 60_000
export const DEFAULT_TELEMETRY_THROTTLE_MS = 500
export const DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS = 20
export const DEFAULT_MAX_WORKER_STEPS = 25
export const DEFAULT_WORKER_SILENCE_TIMEOUT_MS = 180_000
export const DEFAULT_OSCILLATION_FAILURE_THRESHOLD = 3
export const DEFAULT_BUDGET_WARN_RATIO = 0.8
export const DEFAULT_CIRCUIT_BREAKER_THRESHOLD = 3
export const DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS = 60_000
export const DEFAULT_WSL_DISTRO = 'Ubuntu-24.04' as const
export const DEFAULT_MIN_FREE_MEM_MB = 1536

/** Valid member name: lowercase a-z0-9 start, up to 24 chars of a-z, 0-9, -, _. */
export const MEMBER_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/

export const RESERVED_MEMBER_NAMES: ReadonlySet<string> = new Set([
  'all',
  'coordinator',
  'human',
  'watchdog',
])

/**
 * Competing & interactive dsh-base tools denied on ALL `origin: 'side'` workers
 * (including `worker`, `verifier`, and `critic` roles).
 * Necessary because dsh-user-questions/src/index.ts:164 and dsh-tool-goal/src/authority.ts:66
 * guard only `origin === 'subagent'`, not `origin === 'side'`.
 * Phase C trims `'get_goal'` as well so workers never carry unused goal tool schemas.
 */
export const COMPETING_WORKER_DENY_TOOLS = [
  'ask_user_question',
  'create_goal',
  'update_goal',
  'get_goal',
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
  'notebook_recall',
] as const

/** Additional file-mutation tools denied on read-only `verifier` and `critic` roles. */
export const READONLY_ROLE_DENY_TOOLS = [
  'write',
  'edit',
  'apply_patch',
  'str_replace_editor',
] as const

/**
 * Competing subagent, goal, workflow, and legacy team-task tools temporarily denied on `root.ctx`
 * while a `/handoff` is active (saves ~2,600 schema chars/turn and prevents channel/goal collisions
 * since `/handoff` already disarms `/goal`).
 * Deliberately keeps `ask_user_question` and `notebook_recall` available for root-only synergy.
 */
export const COORDINATOR_ACTIVE_DENY_TOOLS = [
  'create_goal',
  'update_goal',
  'get_goal',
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
] as const

// ---------------------------------------------------------------------------
// Core Domain Enums & Basic Value Schemas
// ---------------------------------------------------------------------------

export const handoffModeSchema = z.enum(['swarm', 'boost', 'teamwork', 'fast'])
export type HandoffMode = z.infer<typeof handoffModeSchema>

export const handoffStatusSchema = z.enum(['idle', 'active', 'paused', 'done', 'cancelled'])
export type HandoffStatus = z.infer<typeof handoffStatusSchema>

export const memberRoleSchema = z.enum(['coordinator', 'worker', 'verifier', 'critic'])
export type MemberRole = z.infer<typeof memberRoleSchema>

export const workerRoleSchema = z.enum(['worker', 'verifier', 'critic'])
export type WorkerRole = z.infer<typeof workerRoleSchema>

export const memberStateSchema = z.enum(['working', 'waiting', 'stopped', 'killed'])
export type MemberState = z.infer<typeof memberStateSchema>

export const modelTierSchema = z.enum(['default', 'boost'])
export type ModelTier = z.infer<typeof modelTierSchema>

export const routingTierSchema = z.enum(['worker', 'coordinator', 'boost'])
export type RoutingTier = z.infer<typeof routingTierSchema>

export const workerContextModeSchema = z.enum(['diff', 'fork', 'fresh'])
export type WorkerContextMode = z.infer<typeof workerContextModeSchema>

export const workspaceModeSchema = z.enum(['tree', 'inherit'])
export type WorkspaceMode = z.infer<typeof workspaceModeSchema>

export const wakeModeSchema = z.enum(['mentions', 'all'])
export type WakeMode = z.infer<typeof wakeModeSchema>

export const taskStatusSchema = z.enum(['pending', 'in_progress', 'verifying', 'done', 'blocked'])
export type TaskStatus = z.infer<typeof taskStatusSchema>

export const boardTagSchema = z.enum(['note', 'done', 'checkpoint', 'blocked', 'stall', 'claim', 'decision'])
export type BoardTag = z.infer<typeof boardTagSchema>

export const approvalDecisionSchema = z.enum(['allow', 'deny'])
export type ApprovalDecision = z.infer<typeof approvalDecisionSchema>

export const shadowVerifyPhaseSchema = z.enum(['idle', 'applying', 'verifying', 'passed', 'failed'])
export type ShadowVerifyPhase = z.infer<typeof shadowVerifyPhaseSchema>

export const awaitingHumanKindSchema = z.enum(['question', 'approval'])
export type AwaitingHumanKind = z.infer<typeof awaitingHumanKindSchema>

export const agentEnvSchema = z.enum(['host', 'wsl'])
export type AgentEnv = z.infer<typeof agentEnvSchema>

export const externalAgentKindSchema = z.enum(['dsh', 'claude', 'codex', 'gemini', 'opencode', 'acp'])
export type ExternalAgentKind = z.infer<typeof externalAgentKindSchema>

export const modelRouteSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  reasoningEffort: z.string().min(1).optional(),
})
export type ModelRoute = z.infer<typeof modelRouteSchema>

// ---------------------------------------------------------------------------
// Rollback, Attention, Token & Live Worker Telemetry Schemas
// ---------------------------------------------------------------------------

/** Durable audit entry for a single transactional `landTree` operation (supports per-land `unland`). */
export const rollbackEntrySchema = z.object({
  landId: z.string().min(1),
  member: z.string().min(1),
  landedAt: z.number().nonnegative(),
  files: z.array(z.string()),
  /** Historical records without this field carry no verification claim. */
  verification: z.enum(['passed', 'skipped', 'unrecorded']).optional(),
  verifyCommand: z.string().optional(),
  rolledBack: z.boolean().optional(),
  rolledBackAt: z.number().nonnegative().optional(),
})
export type RollbackEntry = z.infer<typeof rollbackEntrySchema>

/** Human attention gate surfaced in `dshSwarmSummary` (Activity Island orange badge) and SSE telemetry. */
export const awaitingHumanSchema = z.object({
  kind: awaitingHumanKindSchema,
  id: z.string().min(1).optional(),
  member: z.string().min(1).optional(),
  summary: z.string(),
  expiresAt: z.string().optional(),
  expiresAtMs: z.number().int().nonnegative().optional(),
})
export type AwaitingHumanState = z.infer<typeof awaitingHumanSchema>

/** Aggregated swarm token & estimated cost totals (disjoint uncached input + cached input + output + reasoning). */
export const tokenTotalsSchema = z.object({
  input: z.number().int().nonnegative(),
  cachedInput: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  reasoning: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative(),
})
export type TokenTotals = z.infer<typeof tokenTotalsSchema>

export const EMPTY_TOKEN_TOTALS: Readonly<TokenTotals> = Object.freeze({
  input: 0,
  cachedInput: 0,
  output: 0,
  reasoning: 0,
  estimatedCostUsd: 0,
})

/** Per-worker cumulative token accounting (in-memory hot telemetry). */
export const workerTokenUsageSchema = z.object({
  input: z.number().int().nonnegative(),
  cachedInput: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  reasoning: z.number().int().nonnegative(),
})
export type WorkerTokenUsage = z.infer<typeof workerTokenUsageSchema>

/** Single bounded action entry inside `LiveWorkerTelemetry.recentActions`. */
export const liveWorkerActionSchema = z.object({
  tool: z.string().min(1),
  targetSummary: z.string(),
  startedAt: z.number().nonnegative(),
  finishedAt: z.number().nonnegative().optional(),
  ok: z.boolean().optional(),
})
export type LiveWorkerAction = z.infer<typeof liveWorkerActionSchema>

export const liveWorkerPhaseSchema = z.enum(['idle', 'thinking', 'tool', 'streaming'])
export type LiveWorkerPhase = z.infer<typeof liveWorkerPhaseSchema>

/** Ephemeral in-memory telemetry for one swarm member (NEVER persisted to JSONL). */
export const liveWorkerTelemetrySchema = z.object({
  member: z.string().min(1),
  phase: liveWorkerPhaseSchema.optional(),
  currentTool: z.string().nullable(),
  targetSummary: z.string().nullable(),
  step: z.number().int().nonnegative(),
  turnStartedAt: z.number().nonnegative().nullable(),
  lastActivityAt: z.number().nonnegative(),
  recentActions: z.array(liveWorkerActionSchema),
  tokens: workerTokenUsageSchema,
  oscillationCount: z.number().int().nonnegative(),
})
export type LiveWorkerTelemetry = z.infer<typeof liveWorkerTelemetrySchema>

/** Live progress of the Verified Shadow Integration Queue during `land`. */
export const shadowVerifyStatusSchema = z.object({
  member: z.string().min(1),
  phase: shadowVerifyPhaseSchema,
  command: z.string().optional(),
  startedAt: z.number().nonnegative().optional(),
  finishedAt: z.number().nonnegative().optional(),
  summary: z.string().optional(),
  tailLines: z.array(z.string()).optional(),
  landId: z.string().optional(),
})
export type ShadowVerifyStatus = z.infer<typeof shadowVerifyStatusSchema>

// ---------------------------------------------------------------------------
// Durable Event-Sourced Ledger & Projection Schemas
// ---------------------------------------------------------------------------

/** Structured Teamwork plan/task item carried inside the roster snapshot & delta ledger. */
export const planTaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  owner: z.string().optional(),
  blockedBy: z.array(z.string()).optional(),
  ownedPaths: z.array(z.string()).optional(),
  acceptance: z.string().optional(),
  status: taskStatusSchema,
  attempts: z.number().int().nonnegative(),
  boosted: z.boolean().optional(),
  updatedAt: z.number().optional(),
})
export type PlanTask = z.infer<typeof planTaskSchema>

/** Member entry in the swarm roster. */
export const rosterMemberSchema = z.object({
  name: z.string().min(1),
  role: memberRoleSchema,
  state: memberStateSchema,
  sessionId: z.string().min(1).optional(),
  spawnedBy: z.string().min(1),
  /** The original tree allocation remains keyed by its creator across agent relays. */
  treeOwner: z.string().min(1).optional(),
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
  updatedAt: z.number(),
})
export type RosterMember = z.infer<typeof rosterMemberSchema>

export const authorRoleSchema = z.enum(['coordinator', 'worker', 'verifier', 'critic', 'human', 'system'])
export type AuthorRole = z.infer<typeof authorRoleSchema>

/** Single durable board message (`plugin:dsh-swarm/board`). */
export const boardRecordSchema = z.object({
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
  ts: z.number(),
})
export type BoardRecord = z.infer<typeof boardRecordSchema>
export type BoardMessage = BoardRecord

/** Bounded excerpts evicted from the live board, derived from existing events only. */
export const handoffEvidenceSchema = boardRecordSchema.pick({
  seq: true, author: true, authorRole: true, text: true, tag: true,
}).extend({
  taskId: z.string().optional(),
  target: z.string().optional(),
})
export type HandoffEvidence = z.infer<typeof handoffEvidenceSchema>

export const swarmMetricsSchema = z.object({
  turnsUsed: z.number().int().nonnegative(),
  boostEscalations: z.number().int().nonnegative(),
  failovers: z.number().int().nonnegative(),
  stallNudges: z.number().int().nonnegative(),
  tokenUsage: tokenTotalsSchema.optional(),
  cacheHitRate: z.number().min(0).max(1).optional(),
  boostShare: z.number().min(0).max(1).optional(),
  budgetPct: z.number().nonnegative().optional(),
})
export type SwarmMetrics = z.infer<typeof swarmMetricsSchema>

export const swarmMetricsDeltaSchema = z.object({
  turnsUsed: z.number().int().optional(),
  boostEscalations: z.number().int().optional(),
  failovers: z.number().int().optional(),
  stallNudges: z.number().int().optional(),
})
export type SwarmMetricsDelta = z.infer<typeof swarmMetricsDeltaSchema>

/** Whole-value durable roster & plan snapshot (`plugin:dsh-swarm/roster`, retained for start/recovery/legacy replay). */
export const rosterSnapshotRecordSchema = z.object({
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
  updatedAt: z.number(),
})
export type RosterSnapshotRecord = z.infer<typeof rosterSnapshotRecordSchema>

/**
 * Compact event-sourced durable delta record (`plugin:dsh-swarm/delta`).
 * Replaces per-tick full `RosterSnapshotRecord` writes on durable transitions (`add`, `kill`,
 * `land`, `unland`, `boost`, `plan`, `status`, low-frequency `awaiting_human`), eliminating
 * JSONL write amplification while staying 100% compatible with legacy `RosterSnapshotRecord` logs.
 */
export const rosterMemberPatchSchema = z.object({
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
  baseSha: z.string().optional(),
})
export type RosterMemberPatch = z.infer<typeof rosterMemberPatchSchema>

/** A historical lookup outcome, never a grant or a copy of the notebook. */
export const notebookCheckSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('evidence'),
    count: z.number().int().positive(),
    partial: z.boolean().optional(),
    ambiguous: z.boolean().optional(),
    conflict: z.boolean().optional(),
  }),
  z.object({ status: z.literal('insufficient') }),
  z.object({ status: z.literal('unavailable') }),
  z.object({ status: z.literal('unknown') }),
])
export type NotebookCheck = z.infer<typeof notebookCheckSchema>

export const swarmDeltaRecordSchema = z.discriminatedUnion('op', [
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal('notebook_check'),
    check: notebookCheckSchema,
    ts: z.number(),
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal('status'),
    status: handoffStatusSchema,
    mode: handoffModeSchema.optional(),
    title: z.string().optional(),
    objective: z.string().optional(),
    ts: z.number(),
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal('member_upsert'),
    member: rosterMemberSchema,
    metricsDelta: swarmMetricsDeltaSchema.optional(),
    ts: z.number(),
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal('member_patch'),
    name: z.string().min(1),
    patch: rosterMemberPatchSchema,
    metricsDelta: swarmMetricsDeltaSchema.optional(),
    ts: z.number(),
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal('plan_upsert'),
    items: z.array(planTaskSchema),
    replaceAll: z.boolean().optional(),
    ts: z.number(),
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal('land_record'),
    entry: rollbackEntrySchema,
    ts: z.number(),
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal('land_rollback'),
    landId: z.string().min(1),
    member: z.string().min(1).optional(),
    ts: z.number(),
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal('metrics_sync'),
    metricsDelta: swarmMetricsDeltaSchema.optional(),
    tokenUsage: tokenTotalsSchema.optional(),
    cacheHitRate: z.number().min(0).max(1).optional(),
    boostShare: z.number().min(0).max(1).optional(),
    budgetPct: z.number().nonnegative().optional(),
    ts: z.number(),
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal('awaiting_human'),
    awaitingHuman: awaitingHumanSchema.nullable(),
    ts: z.number(),
  }),
])
export type SwarmDeltaRecord = z.infer<typeof swarmDeltaRecordSchema>

/**
 * Lightweight reactive summary projection (`dshSwarmSummary`, `summary: true`, ~200B).
 * Included in workspace session summaries & Activity Island so unopened background sessions
 * light up orange `attention` immediately without opening SSE connections.
 */
export const swarmSummaryViewSchema = z.object({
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
  updatedAt: z.number(),
})
export type SwarmSummaryView = z.infer<typeof swarmSummaryViewSchema>

/** Projected reactive full state pushed to opened Web UI sessions via `useProjection('dshSwarm')`. */
export const swarmStateViewSchema = z.object({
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
  earlierEvidence: z.array(handoffEvidenceSchema).optional(),
  lastNotebookCheck: z.object({ check: notebookCheckSchema, at: z.number() }).optional(),
  metrics: swarmMetricsSchema,
  landHistory: z.array(rollbackEntrySchema).optional(),
  awaitingHuman: awaitingHumanSchema.nullable().optional(),
  updatedAt: z.number(),
})
export type SwarmStateView = z.infer<typeof swarmStateViewSchema>

// ---------------------------------------------------------------------------
// Session Projection Type Merge (Client-Safe `/types` Outlet Only!)
// ---------------------------------------------------------------------------

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Lightweight ~200B summary included in session-list & Activity Island (`summary: true`). */
    dshSwarmSummary: SwarmSummaryView | null
    /** Note: `| null` placed strictly outside SessionProjectionSummaryExcluded per dsh-session-projection/src/types.ts:28-33. */
    dshSwarm: SessionProjectionSummaryExcluded<SwarmStateView> | null
  }
}
