/**
 * Shared types, runtime records, and constants for `src/modules/orchestrator`.
 *
 * @module dsh-swarm/modules/orchestrator/types
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { DshHookGateway, SwarmEventBus } from '../../kernel/index.js'
import type {
  DshSwarmConfig,
  ModelRoute,
  ModelTier,
  RosterMember,
  RoutingTier,
  WorkerContextMode,
  WorkerRole,
  WorkspaceMode,
} from '../../protocol/index.js'
import type { ExternalCliWorkerRunner, ExternalWorkerTurnResult } from '../runners/index.js'
import type { SwarmRouter } from '../router/index.js'
import type { DispatchReason, SwarmStore } from '../store-board/index.js'
import type { SystemLoadMonitor } from '../proc/index.js'
import type { HumanLoopService } from '../human-loop/index.js'
import type { LiveTelemetryHub } from '../telemetry-sse/index.js'

export const MAX_FAILOVERS_PER_TURN = 2
export const DEFAULT_COOLDOWN_MS = 60_000
export const MAX_DIFF_BRIEF_BYTES = 16 * 1024
export const COMPACTION_PRESSURE_TOKENS = 120_000
export const SAFE_GIT_SHA_RE = /^[0-9a-f]{40,64}$/i
export const REASONING_MODEL_RE = /(?:reasoner|r1|thinking|opus|o1|o3|pro|max)/i

export interface WorkerSetupInfo {
  readonly rootAgent: Agent
  readonly handoffId: string
  readonly member: RosterMember
  readonly isResume: boolean
}

export interface WorkerHooks {
  setupWorker?: (workerCtx: Context, workerAgent: Agent, info: WorkerSetupInfo) => void | Promise<void>
  onWorkerIdle?: (rootSessionId: SessionId, memberName: string, agent: Agent) => void
  onWorkerError?: (rootSessionId: SessionId, memberName: string, error: unknown) => void
  onFailover?: (rootSessionId: SessionId, memberName: string, from: ModelRoute, to: ModelRoute) => void
  onInitialBriefDelivered?: (workerSessionId: SessionId, seq: number) => void
  onBudgetAlert?: (rootAgent: Agent, kind: 'warn' | 'exceeded', budgetPct: number) => void | Promise<void>
  onExternalTurnComplete?: (rootAgent: Agent, memberName: string, result: ExternalWorkerTurnResult) => void | Promise<void>
}

export interface SpawnWorkerOptions {
  readonly rootAgent: Agent
  readonly handoffId: string
  readonly name: string
  readonly role: WorkerRole
  readonly spawnedBy: string
  readonly treeOwner?: string
  readonly workspaceMode: WorkspaceMode
  readonly workspacePath: string
  readonly baseSha?: string
  readonly ownedPaths?: readonly string[]
  readonly fork?: string
  readonly contextMode?: WorkerContextMode
  readonly diffSummary?: string
  readonly tier?: ModelTier
  readonly model?: string
  readonly agent?: string
  readonly wslWorkspacePath?: string
  readonly wslDistro?: string
  readonly initialBrief?: string
  readonly initialBriefFromSeq?: number
  readonly signal?: AbortSignal
}

export interface RelayToWorkerOptions {
  readonly fromWorker: string
  readonly toWorker?: string
  readonly targetAgent?: string
  readonly targetModel?: string
  readonly targetProvider?: string
  readonly workspacePath?: string
  readonly wslWorkspacePath?: string
  readonly note?: string
  readonly includeDiff?: boolean
  readonly keepSource?: boolean
}

export interface AvailableModelEntry {
  readonly provider: string
  readonly model: string
  readonly name: string
  readonly reasoningEfforts?: readonly string[]
  readonly contextWindow?: number
}

export interface PersistedWorktreeRef {
  readonly name: string
  readonly workspaceMode: WorkspaceMode
  readonly workspacePath: string
  readonly baseSha?: string
  readonly ownedPaths?: readonly string[]
}

export interface RecoverySummary {
  readonly recovered: boolean
  readonly state: import('../../protocol/index.js').SwarmStateView | null
  readonly resumableMembers: RosterMember[]
  readonly existingWorktrees: PersistedWorktreeRef[]
}

export interface FailureEscalationResult {
  readonly attempts: number
  readonly shouldBoost: boolean
  readonly escalated: boolean
  readonly member?: RosterMember
  readonly model?: ModelRoute
  readonly boostEffective?: boolean
}

export interface ResolvedModelResult {
  readonly route: ModelRoute
  readonly boostEffective: boolean
  readonly routingTier: RoutingTier
}

export interface LiveWorkerEntry {
  readonly rootSessionId: SessionId
  readonly handoffId: string
  readonly name: string
  readonly role: WorkerRole
  readonly handle: AgentHandle
  holdsSlot: boolean
  pendingFailoverContinue: { text: string } | null
  failoverCount: number
  idleTimer: ReturnType<typeof setTimeout> | null
  disposing: Promise<void> | null
  wasRunning: boolean
}

export interface ExternalResumedEntry {
  readonly rootSessionId: SessionId
  readonly handoffId: string
  readonly memberName: string
  readonly role: WorkerRole
  readonly agent: Agent
  killed: boolean
  failoverCount: number
  pendingFailoverContinue: { text: string } | null
  wasRunning: boolean
}

export interface QueuedDispatch {
  readonly rootAgent: Agent
  readonly memberName: string
  readonly role: WorkerRole
  readonly handoffId: string
  readonly texts: string[]
  reason: DispatchReason
  fromSeq?: number
  toSeq?: number
}

export interface SessionUsageTarget {
  readonly rootSessionId: SessionId
  readonly memberName: string
  readonly getTier: () => ModelTier
  readonly getRoute: () => { readonly provider: string; readonly model: string; readonly agentRuntime?: string } | undefined
  readonly rootAgent: Agent
}

export interface TrackedWorkerView {
  readonly managed: LiveWorkerEntry | undefined
  readonly ext: ExternalResumedEntry | undefined
  readonly rootSessionId: SessionId
  readonly handoffId: string
  readonly name: string
  readonly role: WorkerRole
  getFailoverCount(): number
  setFailoverCount(v: number): void
  getPendingContinue(): { text: string } | null
  setPendingContinue(v: { text: string } | null): void
  getWasRunning(): boolean
  setWasRunning(v: boolean): void
  isClosed(): boolean
}

/** Shared mutable orchestrator state passed cleanly to decomposed helper modules. */
export interface OrchestratorContext {
  readonly ctx: Context
  readonly store: SwarmStore
  readonly getConfig: () => DshSwarmConfig
  readonly hooks: WorkerHooks
  readonly gateway: DshHookGateway
  readonly events?: SwarmEventBus
  getTelemetry(): LiveTelemetryHub | undefined
  getHumanLoop(): HumanLoopService | undefined
  getRouter(): SwarmRouter | undefined
  getCliRunner(): ExternalCliWorkerRunner | undefined
  getLoadMonitor(): SystemLoadMonitor | undefined
  readonly liveByKey: Map<string, LiveWorkerEntry>
  readonly liveBySessionId: Map<SessionId, LiveWorkerEntry>
  readonly trackedRoots: Map<SessionId, Agent>
  readonly selfResumingSessionIds: Set<SessionId>
  readonly externalResumed: Map<SessionId, ExternalResumedEntry>
  readonly sessionUsageTargets: Map<SessionId, SessionUsageTarget>
  readonly externalActiveKeys: Set<string>
  readonly wakeQueue: QueuedDispatch[]
  readonly cooldowns: Map<string, number>
  readonly inFlightResumes: Map<string, Promise<LiveWorkerEntry>>
  readonly spawningKeys: Set<string>
  readonly memberFailureCounts: Map<string, number>
  readonly pendingSlots: Set<string>
  isDisposed(): boolean
  setDisposed(v: boolean): void
  getActiveRunning(): number
  setActiveRunning(v: number): void
  keyOf(rootSessionId: SessionId, memberName: string): string
  currentConcurrency(): number
  isExternalSpec(spec: { readonly kind: string; readonly env: string }): boolean
  isExternalCliMember(member: Pick<RosterMember, 'agentRuntime' | 'agentEnv'>): boolean
  getRootBaselineRoute(rootAgent: Agent): ModelRoute
  isProviderRegistered(provider: string): boolean
  getLiveWorker(rootSessionId: SessionId, name: string): Agent | undefined
  registerRoot(rootAgent: Agent): void
  configureWorkerScope(agentCtx: Context, workerAgent: Agent, info: WorkerSetupInfo): Promise<void>
}
