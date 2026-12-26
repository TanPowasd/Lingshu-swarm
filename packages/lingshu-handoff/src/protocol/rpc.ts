/**
 * `/dsh-swarm` direct RPC payload, reply, and method-catalog contracts.
 * Pure TypeScript interfaces + frozen method list (zero Node or Zod runtime imports).
 *
 * @module dsh-swarm/protocol/rpc
 */

import type {
  AgentEnv,
  ApprovalDecision,
  BoardMessage,
  ModelRoute,
  ModelTier,
  RosterMember,
  ShadowVerifyStatus,
  SwarmStateView,
} from './types.js'
import type {
  AgentRuntimeInfo,
  AutoDispatchConfigSummary,
  AutoDispatchDecision,
  AutoDispatchMode,
  CcSwitchImportResult,
  DefaultAgentEnv,
  LiveTelemetryFrame,
  ProviderLedgerEntry,
  PwshEnvironmentStatus,
  RouteHealthSnapshot,
  RouteProbeResult,
  RoutingPreset,
  SystemLoadSnapshot,
  WslEnvironmentStatus,
} from './runtime.js'

// ---------------------------------------------------------------------------
// `/dsh-swarm` Direct RPC Contract (ctx.connection.rpc.handle / .call)
// ---------------------------------------------------------------------------

export interface LandResult {
  readonly ok: boolean
  readonly workerName: string
  readonly appliedFiles: readonly string[]
  readonly summary: string
  readonly conflict?: string
  readonly landId?: string
  readonly shadowVerify?: ShadowVerifyStatus
  readonly skippedVerify?: boolean
}

export interface RollbackLandResult {
  readonly ok: boolean
  readonly landId: string
  readonly workerName?: string
  readonly restoredFiles: readonly string[]
  readonly removedFiles: readonly string[]
  readonly summary: string
  readonly error?: string
}

export interface LandPreviewFile {
  readonly status: 'A' | 'M' | 'D' | 'R'
  readonly path: string
  readonly ownedPathWarning?: boolean
  readonly buildArtifactWarning?: boolean
  readonly truncated?: boolean
}

export interface LandPreviewResult {
  readonly ok: boolean
  readonly workerName: string
  readonly baseSha?: string
  readonly stat: string
  readonly diff: string
  readonly files: readonly LandPreviewFile[]
  readonly truncated: boolean
  readonly error?: string
}

/** Alias matching Phase C architecture terminology for worktree diff preview payloads. */
export type SwarmWorktreeDiffPreview = LandPreviewResult

export interface FileDiffResult {
  readonly ok: boolean
  readonly workerName: string
  readonly filePath: string
  readonly diff: string
  readonly truncated: boolean
  readonly error?: string
}

export interface SteerWorkerReply {
  readonly ok: boolean
  readonly workerName: string
  readonly delivery: 'steered' | 'dispatched' | 'queued'
  readonly seq?: number
  readonly state: SwarmStateView | null
}

export interface RejectAndRetryWorkerReply {
  readonly ok: boolean
  readonly workerName: string
  readonly attempts: number
  readonly escalated: boolean
  readonly delivery: 'steered' | 'dispatched' | 'queued'
  readonly model?: ModelRoute
  readonly seq?: number
  readonly state: SwarmStateView | null
}

export interface ResolveApprovalReply {
  readonly ok: boolean
  readonly approvalId: string
  readonly decision: ApprovalDecision
  readonly resolved: boolean
}

export interface EnvironmentStatusReply {
  readonly ok: boolean
  readonly activePreset: string
  readonly routingPresets: readonly RoutingPreset[]
  readonly routeHealth: readonly RouteHealthSnapshot[]
  readonly providerLedger: readonly ProviderLedgerEntry[]
  readonly agents: readonly AgentRuntimeInfo[]
  readonly wsl: WslEnvironmentStatus
  readonly pwsh: PwshEnvironmentStatus
  readonly systemLoad: SystemLoadSnapshot | null
  readonly modelAllowlist: readonly string[]
  readonly externalAgentsEnabled: boolean
  readonly defaultAgentEnv?: DefaultAgentEnv
  readonly effectiveDefaultEnv?: AgentEnv
  readonly autoDispatch?: AutoDispatchConfigSummary
}

export interface ApplyRoutingPresetReply {
  readonly ok: boolean
  readonly activePreset: string
  readonly applied: RoutingPreset
  readonly persisted: boolean
  readonly warning?: string
}

export interface ProbeRoutesReply {
  readonly ok: boolean
  readonly results: readonly RouteProbeResult[]
  readonly routeHealth: readonly RouteHealthSnapshot[]
  readonly probedAt: number
}

export interface SwitchMemberModelReply {
  readonly ok: boolean
  readonly workerName: string
  readonly member?: RosterMember
  readonly model?: ModelRoute
  readonly previousModel?: ModelRoute
  readonly stickyRouteKey?: string
  readonly error?: string
}

export interface RelayToWorkerReply {
  readonly ok: boolean
  readonly fromWorker: string
  readonly toWorker: string
  readonly targetAgent: string
  readonly seq?: number
  readonly member?: RosterMember
  readonly state: SwarmStateView | null
  readonly error?: string
}

export interface AnswerQuestionReply {
  readonly ok: boolean
  readonly questionId: string
  readonly resolved: boolean
  readonly deliveredVia?: 'foreground' | 'userQuestions' | 'telemetry' | 'none'
  readonly error?: string
}

export interface ProbeAgentsReply {
  readonly ok: boolean
  readonly agents: readonly AgentRuntimeInfo[]
  readonly wsl: WslEnvironmentStatus
  readonly pwsh: PwshEnvironmentStatus
  readonly probedAt: number
}

export interface EvaluateAutoDispatchReply {
  readonly ok: boolean
  readonly mode: AutoDispatchMode
  readonly decision: AutoDispatchDecision
}

export interface SetAutoDispatchModeReply {
  readonly ok: boolean
  readonly autoDispatch: AutoDispatchConfigSummary
  readonly persisted: boolean
  readonly warning?: string
}

export interface LandWorkerPayload {
  sessionId: string
  workerName: string
  includeFiles?: readonly string[]
  skipVerify?: boolean
}

export interface KillWorkerPayload {
  sessionId: string
  workerName: string
  reason?: string
  discardUnlanded?: boolean
}

export interface SwarmRpcPayloads {
  getState: { sessionId: string }
  getTelemetry: { sessionId: string }
  pause: { sessionId: string; reason?: string }
  resume: { sessionId: string; note?: string }
  cancel: { sessionId: string; reason?: string }
  postHumanMessage: { sessionId: string; text: string; channel?: string }
  landWorker: LandWorkerPayload
  landMember: LandWorkerPayload
  previewLand: { sessionId: string; workerName: string }
  getFileDiff: { sessionId: string; workerName: string; filePath: string }
  rollbackLand: { sessionId: string; landId: string }
  boostWorker: { sessionId: string; workerName: string; model?: string; provider?: string; reasoningEffort?: string }
  killWorker: KillWorkerPayload
  killMember: KillWorkerPayload
  steerWorker: { sessionId: string; workerName: string; message: string; channel?: string }
  rejectAndRetryWorker: { sessionId: string; workerName: string; reason: string; taskId?: string; forceBoost?: boolean }
  resolveApproval: { sessionId: string; approvalId: string; decision: ApprovalDecision; reason?: string }
  getBoardPage: { sessionId: string; beforeSeq?: number; limit?: number }
  exportReport: { sessionId: string }
  getEnvironment: { sessionId?: string; refresh?: boolean }
  applyRoutingPreset: { sessionId?: string; presetId: string; customPreset?: RoutingPreset; persist?: boolean }
  probeRoutes: { sessionId?: string; routeKeys?: readonly string[]; timeoutMs?: number }
  switchMemberModel: {
    sessionId: string
    workerName: string
    provider?: string
    model?: string
    tier?: ModelTier
    reasoningEffort?: string
    pinSticky?: boolean
  }
  importCcSwitch: { sessionId?: string; dbPath?: string; dryRun?: boolean; selectedIds?: readonly string[] }
  relayToWorker: {
    sessionId: string
    fromWorker: string
    toWorker?: string
    targetAgent?: string
    targetModel?: string
    targetProvider?: string
    note?: string
    includeDiff?: boolean
    keepSource?: boolean
  }
  answerQuestion: {
    sessionId: string
    questionId: string
    answer: string
    selectedOptionIds?: readonly string[]
  }
  probeAgents: { sessionId?: string; includeWsl?: boolean; forceRefresh?: boolean }
  evaluateAutoDispatch: {
    sessionId?: string
    prompt: string
    mode?: AutoDispatchMode
    threshold?: number
    force?: boolean
    fromHandoff?: boolean
    cwd?: string
  }
  setAutoDispatchMode: {
    sessionId?: string
    mode: AutoDispatchMode
    threshold?: number
    escalationEnabled?: boolean
    escalationContextTokens?: number
    escalationTestFailures?: number
    persist?: boolean
  }
}

export interface SwarmRpcReplies {
  getState: { state: SwarmStateView | null }
  getTelemetry: { frame: LiveTelemetryFrame | null }
  pause: { state: SwarmStateView | null }
  resume: { state: SwarmStateView | null }
  cancel: { state: SwarmStateView | null }
  postHumanMessage: { seq: number; woke: readonly string[]; state: SwarmStateView | null }
  landWorker: LandResult
  landMember: LandResult
  previewLand: LandPreviewResult
  getFileDiff: FileDiffResult
  rollbackLand: RollbackLandResult
  boostWorker: { member: RosterMember; model: ModelRoute }
  killWorker: { killed: string; state: SwarmStateView | null }
  killMember: { killed: string; state: SwarmStateView | null }
  steerWorker: SteerWorkerReply
  rejectAndRetryWorker: RejectAndRetryWorkerReply
  resolveApproval: ResolveApprovalReply
  getBoardPage: { posts: readonly BoardMessage[]; hasMore: boolean }
  exportReport: { markdown: string; handoffId: string; title: string }
  getEnvironment: EnvironmentStatusReply
  applyRoutingPreset: ApplyRoutingPresetReply
  probeRoutes: ProbeRoutesReply
  switchMemberModel: SwitchMemberModelReply
  importCcSwitch: CcSwitchImportResult
  relayToWorker: RelayToWorkerReply
  answerQuestion: AnswerQuestionReply
  probeAgents: ProbeAgentsReply
  evaluateAutoDispatch: EvaluateAutoDispatchReply
  setAutoDispatchMode: SetAutoDispatchModeReply
}

export type SwarmRpcMethod = keyof SwarmRpcPayloads

export const SWARM_RPC_METHODS: readonly SwarmRpcMethod[] = [
  'getState',
  'getTelemetry',
  'pause',
  'resume',
  'cancel',
  'postHumanMessage',
  'landWorker',
  'landMember',
  'previewLand',
  'getFileDiff',
  'rollbackLand',
  'boostWorker',
  'killWorker',
  'killMember',
  'steerWorker',
  'rejectAndRetryWorker',
  'resolveApproval',
  'getBoardPage',
  'exportReport',
  'getEnvironment',
  'applyRoutingPreset',
  'probeRoutes',
  'switchMemberModel',
  'importCcSwitch',
  'relayToWorker',
  'answerQuestion',
  'probeAgents',
  'evaluateAutoDispatch',
  'setAutoDispatchMode',
] as const
