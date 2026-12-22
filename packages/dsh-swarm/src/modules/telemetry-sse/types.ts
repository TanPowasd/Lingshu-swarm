/**
 * Shared public & internal type contracts for `dsh-swarm` ephemeral telemetry,
 * human-in-the-loop gates, token/cost metrics, and watchdog evaluators.
 *
 * @module dsh-swarm/modules/telemetry-sse/types
 */

import type { SwarmEventBus } from '../../kernel/index.js'
import type {
  ApprovalDecision,
  AwaitingHumanState,
  LiveTelemetryFrame,
  LiveWorkerAction,
  LiveWorkerPhase,
  PendingQuestionOption,
  PendingQuestionState,
  ProviderLedgerEntry,
  ProviderTariff,
  RouteHealthSnapshot,
  ShadowVerifyStatus,
  SystemLoadSnapshot,
  TokenTotals,
} from '../../protocol/index.js'

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type TelemetrySubscriber = (frame: LiveTelemetryFrame) => void

export interface TokenPricingConfig {
  readonly inputPerMillionUsd: number
  readonly cachedInputPerMillionUsd: number
  readonly outputPerMillionUsd: number
  readonly boostMultiplier: number
}

export interface BudgetPolicyConfig {
  readonly maxSwarmTokens?: number
  readonly maxEstimatedCostUsd?: number
  readonly warnRatio?: number
}

export interface PendingApprovalRecord {
  readonly id: string
  readonly sessionId: string
  readonly member: string
  readonly toolName: string
  readonly summary: string
  readonly createdAt: number
  readonly expiresAt: number
  readonly expiresAtIso: string
}

export interface ApprovalRequestInput {
  readonly member: string
  readonly toolName: string
  readonly summary: string
  readonly timeoutMs?: number
  readonly headless?: boolean
  readonly signal?: AbortSignal
}

export interface ApprovalRequestHandle {
  readonly id: string
  readonly record: PendingApprovalRecord
  readonly promise: Promise<ApprovalDecision>
}

export interface PendingQuestionAnswer {
  readonly questionId: string
  readonly answer: string
  readonly selectedOptionIds?: readonly string[]
  readonly answeredAt: number
}

export interface PendingQuestionInput {
  readonly id?: string
  readonly callId?: string
  readonly member?: string
  readonly title?: string
  readonly prompt: string
  readonly options?: readonly PendingQuestionOption[]
  readonly allowFreeText?: boolean
  readonly multiSelect?: boolean
  readonly timedOutInChat?: boolean
  readonly signal?: AbortSignal
}

export interface PendingQuestionHandle {
  readonly id: string
  readonly state: PendingQuestionState
  /** Resolves with the user's answer via `answerPendingQuestion()`, or `null` if cleared/aborted/disposed. */
  readonly promise: Promise<PendingQuestionAnswer | null>
  /** Cancel/clear this question without answering (e.g. when answered directly in the main chat UI). */
  readonly clear: () => void
}

export interface TokenUsageRouteInput {
  readonly provider?: string
  readonly model?: string
  readonly agentRuntime?: string
  readonly tariff?: ProviderTariff
}

export interface TriageCountExtras {
  readonly blockedTasks?: number
  readonly unlandedWorkers?: number
}

export interface UsageSampleInput {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cacheReadTokens?: number
  readonly cacheWriteTokens?: number
  readonly reasoningTokens?: number
}

export interface PreStepTelemetryResult {
  readonly step: number
  readonly softHeartbeatDue: boolean
  readonly hardLimitReached: boolean
}

export interface ToolEndTelemetryResult {
  readonly oscillationCount: number
  readonly oscillationTriggered: boolean
}

export interface TokenRecordResult {
  readonly tokenTotals: TokenTotals
  readonly cacheHitRate: number
  readonly boostShare: number
  readonly budgetPct: number
  readonly budgetWarningDue: boolean
  readonly budgetExceeded: boolean
}

export type WatchdogAlertKind =
  | 'silent_worker'
  | 'step_soft_heartbeat'
  | 'step_hard_limit'
  | 'oscillation_loop'
  | 'budget_warn'
  | 'budget_exceeded'

export interface WatchdogAlert {
  readonly kind: WatchdogAlertKind
  readonly member?: string
  readonly detail: string
  readonly steps?: number
  readonly silentMs?: number
  readonly oscillationCount?: number
  readonly budgetPct?: number
}

export interface WatchdogInspectOptions {
  readonly workingMembers: readonly string[]
  readonly workerSilenceTimeoutMs?: number
  readonly maxWorkerSteps?: number
  readonly softHeartbeatSteps?: number
  readonly oscillationThreshold?: number
  readonly now?: number
}

export interface LiveTelemetryHubOptions {
  readonly throttleMs?: number
  readonly pricing?: Partial<TokenPricingConfig>
  readonly now?: () => number
  readonly events?: SwarmEventBus
  readonly onAwaitingHumanChange?: (sessionId: string, awaiting: AwaitingHumanState | null) => void
}

// ---------------------------------------------------------------------------
// Internal Session State Structures
// ---------------------------------------------------------------------------

export const MAX_RECENT_ACTIONS = 12
export const MAX_SHADOW_TAIL_LINES = 30
export const MAX_SHADOW_LINE_CHARS = 240
export const MAX_TARGET_SUMMARY_CHARS = 160

export interface InternalWorkerState {
  readonly member: string
  phase: LiveWorkerPhase
  currentTool: string | null
  targetSummary: string | null
  step: number
  turnStartedAt: number | null
  lastActivityAt: number
  recentActions: LiveWorkerAction[]
  tokens: {
    input: number
    cachedInput: number
    output: number
    reasoning: number
  }
  lastFailureSig: string | null
  oscillationCount: number
  softHeartbeatFiredTurnAt: number | null
  hardLimitFiredTurnAt: number | null
  oscillationAlertedAtCount: number
}

export interface InternalPendingApproval {
  readonly record: PendingApprovalRecord
  readonly resolve: (decision: ApprovalDecision) => void
  readonly timer: ReturnType<typeof setTimeout> | null
  readonly cleanupAbort: (() => void) | null
  settled: boolean
}

export interface InternalPendingQuestion {
  readonly state: PendingQuestionState
  readonly settle: (answer: PendingQuestionAnswer | null) => void
  readonly cleanupAbort: (() => void) | null
  settled: boolean
}

export interface InternalSessionState {
  readonly sessionId: string
  handoffId?: string
  frameSeq: number
  workers: Map<string, InternalWorkerState>
  totals: {
    input: number
    cachedInput: number
    output: number
    reasoning: number
    estimatedCostUsd: number
    totalBilledTokens: number
    boostBilledTokens: number
  }
  budget: {
    maxSwarmTokens: number
    maxEstimatedCostUsd: number
    warnRatio: number
    warnEmitted: boolean
  }
  shadowVerify: ShadowVerifyStatus | null
  questionAwaiting: AwaitingHumanState | null
  pendingQuestion: InternalPendingQuestion | null
  pendingApprovals: InternalPendingApproval[]
  systemLoad?: SystemLoadSnapshot | null
  routeHealth?: RouteHealthSnapshot[]
  providerLedger: Map<string, ProviderLedgerEntry>
  triageExtras: {
    blockedTasks: number
    unlandedWorkers: number
  }
  lastPublishedAwaitingKey: string
  subscribers: Set<TelemetrySubscriber>
  flushTimer: ReturnType<typeof setTimeout> | null
  dirty: boolean
}

// ---------------------------------------------------------------------------
// Pure Normalization & Cloning Helpers
// ---------------------------------------------------------------------------

export function clampNonNegInt(n: number | undefined): number {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return 0
  return Math.trunc(n)
}

export function roundUsd(v: number): number {
  return Math.round(v * 1_000_000) / 1_000_000
}

export function roundRatio(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0
  if (v >= 1) return 1
  return Math.round(v * 10_000) / 10_000
}

export function roundBudgetPct(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0
  return Math.round(v * 10_000) / 10_000
}

export function truncateText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(0, maxChars - 1))}…`
}

export function awaitingKey(state: AwaitingHumanState | null): string {
  if (state === null) return 'null'
  return `${state.kind}|${state.id ?? ''}|${state.member ?? ''}|${state.summary}|${state.expiresAt ?? ''}`
}

export function clonePendingQuestion(q: PendingQuestionState): PendingQuestionState {
  return {
    ...q,
    options: q.options.map(o => ({ ...o })),
  }
}

export function cloneRouteHealth(routes: readonly RouteHealthSnapshot[]): RouteHealthSnapshot[] {
  return routes.map(r => ({ ...r }))
}

export function cloneProviderLedger(map: ReadonlyMap<string, ProviderLedgerEntry>): ProviderLedgerEntry[] {
  const entries: ProviderLedgerEntry[] = []
  for (const entry of map.values()) {
    entries.push({ ...entry, estimatedCostUsd: roundUsd(entry.estimatedCostUsd) })
  }
  return entries
}
