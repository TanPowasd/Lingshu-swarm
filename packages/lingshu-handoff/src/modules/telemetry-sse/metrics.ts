/**
 * Pure telemetry metrics calculation, token/cost accounting, tool-oscillation tracking,
 * triage badge counting, and immutable `LiveTelemetryFrame` builders.
 *
 * @module dsh-swarm/modules/telemetry-sse/metrics
 */

import {
  DEFAULT_BUDGET_WARN_RATIO,
  DEFAULT_OSCILLATION_FAILURE_THRESHOLD,
  type AwaitingHumanState,
  type LiveTelemetryFrame,
  type LiveWorkerTelemetry,
  type ModelTier,
  type RouteHealthSnapshot,
  type SystemLoadSnapshot,
  type TokenTotals,
} from '../../protocol/index.js'
import {
  clampNonNegInt,
  clonePendingQuestion,
  cloneProviderLedger,
  cloneRouteHealth,
  roundBudgetPct,
  roundRatio,
  roundUsd,
  type InternalSessionState,
  type InternalWorkerState,
  type TokenPricingConfig,
  type TokenRecordResult,
  type TokenUsageRouteInput,
  type ToolEndTelemetryResult,
  type TriageCountExtras,
  type UsageSampleInput,
} from './types.js'

const TEST_CMD_RE = /\b(?:vitest|jest|pytest|mocha|ava|cargo\s+test|go\s+test|npm\s+test|pnpm\s+test|tsc(?:\s|$)|eslint|biome|mypy|ruff|phpunit|rspec)\b/i

/** Classify whether a tool + target/command looks like a verification/test command. */
export function isLikelyTestToolCall(toolName: string, targetSummary?: string): boolean {
  const lowerTool = toolName.toLowerCase()
  if (lowerTool !== 'bash' && lowerTool !== 'pwsh' && lowerTool !== 'run_command' && lowerTool !== 'shell') {
    return false
  }
  return typeof targetSummary === 'string' && TEST_CMD_RE.test(targetSummary)
}

export function createEmptySessionState(sessionId: string, handoffId?: string): InternalSessionState {
  return {
    sessionId,
    ...(handoffId !== undefined ? { handoffId } : {}),
    frameSeq: 0,
    workers: new Map(),
    totals: {
      input: 0,
      cachedInput: 0,
      output: 0,
      reasoning: 0,
      estimatedCostUsd: 0,
      totalBilledTokens: 0,
      boostBilledTokens: 0,
    },
    budget: {
      maxSwarmTokens: 0,
      maxEstimatedCostUsd: 0,
      warnRatio: DEFAULT_BUDGET_WARN_RATIO,
      warnEmitted: false,
    },
    shadowVerify: null,
    questionAwaiting: null,
    pendingQuestion: null,
    pendingApprovals: [],
    providerLedger: new Map(),
    triageExtras: {
      blockedTasks: 0,
      unlandedWorkers: 0,
    },
    lastPublishedAwaitingKey: 'null',
    subscribers: new Set(),
    flushTimer: null,
    dirty: false,
  }
}

export function createInitialWorkerState(key: string, now: number): InternalWorkerState {
  return {
    member: key,
    phase: 'idle',
    currentTool: null,
    targetSummary: null,
    step: 0,
    turnStartedAt: null,
    lastActivityAt: now,
    recentActions: [],
    tokens: { input: 0, cachedInput: 0, output: 0, reasoning: 0 },
    lastFailureSig: null,
    oscillationCount: 0,
    softHeartbeatFiredTurnAt: null,
    hardLimitFiredTurnAt: null,
    oscillationAlertedAtCount: 0,
  }
}

export function computeAwaitingHuman(st: InternalSessionState): AwaitingHumanState | null {
  // Active approval banner takes priority over question banner because approvals have a 60s timer.
  const activeApproval = st.pendingApprovals.find(a => !a.settled)
  if (activeApproval !== undefined) {
    return {
      kind: 'approval',
      id: activeApproval.record.id,
      member: activeApproval.record.member,
      summary: activeApproval.record.summary,
      expiresAt: activeApproval.record.expiresAtIso,
      expiresAtMs: activeApproval.record.expiresAt,
    }
  }
  return st.questionAwaiting
}

export function computeDerivedMetrics(st: InternalSessionState): {
  tokenTotals: TokenTotals
  cacheHitRate: number
  boostShare: number
  budgetPct: number
} {
  const t = st.totals
  const promptTotal = t.input + t.cachedInput
  const cacheHitRate = promptTotal > 0 ? roundRatio(t.cachedInput / promptTotal) : 0
  const boostShare = t.totalBilledTokens > 0 ? roundRatio(t.boostBilledTokens / t.totalBilledTokens) : 0
  const tokenRatio = st.budget.maxSwarmTokens > 0 ? t.totalBilledTokens / st.budget.maxSwarmTokens : 0
  const costRatio = st.budget.maxEstimatedCostUsd > 0 ? t.estimatedCostUsd / st.budget.maxEstimatedCostUsd : 0
  const budgetPct = roundBudgetPct(Math.max(tokenRatio, costRatio))
  return {
    tokenTotals: {
      input: t.input,
      cachedInput: t.cachedInput,
      output: t.output,
      reasoning: t.reasoning,
      estimatedCostUsd: roundUsd(t.estimatedCostUsd),
    },
    cacheHitRate,
    boostShare,
    budgetPct,
  }
}

export function computeTriageCountForState(
  st: InternalSessionState | undefined,
  globalRouteHealth: readonly RouteHealthSnapshot[],
  extras?: TriageCountExtras,
): number {
  let count = 0
  if (st !== undefined) {
    for (const appr of st.pendingApprovals) {
      if (!appr.settled) count += 1
    }
    if ((st.pendingQuestion !== null && !st.pendingQuestion.settled) || st.questionAwaiting !== null) {
      count += 1
    }
    for (const w of st.workers.values()) {
      if (w.oscillationCount >= DEFAULT_OSCILLATION_FAILURE_THRESHOLD) {
        count += 1
      }
    }
  }
  const routes = st !== undefined && st.routeHealth !== undefined ? st.routeHealth : globalRouteHealth
  for (const r of routes) {
    if (r.state === 'open') count += 1
  }
  const blockedTasks = Math.max(0, Math.trunc(extras?.blockedTasks ?? st?.triageExtras.blockedTasks ?? 0))
  const unlandedWorkers = Math.max(0, Math.trunc(extras?.unlandedWorkers ?? st?.triageExtras.unlandedWorkers ?? 0))
  return count + blockedTasks + unlandedWorkers
}

export function recordWorkerToolEnd(
  w: InternalWorkerState,
  toolName: string,
  ok: boolean,
  now: number,
  options?: {
    readonly isTestCommand?: boolean
    readonly commandSignature?: string
    readonly oscillationThreshold?: number
  },
): ToolEndTelemetryResult {
  const prevTarget = w.targetSummary ?? ''

  for (let i = w.recentActions.length - 1; i >= 0; i -= 1) {
    const a = w.recentActions[i]
    if (a.tool === toolName && a.finishedAt === undefined) {
      w.recentActions[i] = { ...a, finishedAt: now, ok }
      break
    }
  }

  if (w.currentTool === toolName) {
    w.currentTool = null
    w.targetSummary = null
  }
  w.phase = 'thinking'
  w.lastActivityAt = now

  const threshold = Math.max(2, options?.oscillationThreshold ?? DEFAULT_OSCILLATION_FAILURE_THRESHOLD)
  const isTest = options?.isTestCommand ?? isLikelyTestToolCall(toolName, options?.commandSignature ?? prevTarget)
  const sig = (options?.commandSignature ?? `${toolName}:${prevTarget}`).trim().toLowerCase()

  if (isTest || !ok) {
    if (ok) {
      if (isTest || (w.lastFailureSig !== null && sig === w.lastFailureSig)) {
        w.oscillationCount = 0
        w.lastFailureSig = null
        w.oscillationAlertedAtCount = 0
      }
    } else if (isTest) {
      if (w.lastFailureSig === sig) {
        w.oscillationCount += 1
      } else {
        w.lastFailureSig = sig
        w.oscillationCount = 1
        w.oscillationAlertedAtCount = 0
      }
    }
  }

  return {
    oscillationCount: w.oscillationCount,
    oscillationTriggered: w.oscillationCount >= threshold,
  }
}

export function applyTokenUsageSample(
  st: InternalSessionState,
  w: InternalWorkerState,
  usage: UsageSampleInput,
  tier: ModelTier | 'worker' | 'fast',
  pricing: TokenPricingConfig,
  now: number,
  route?: TokenUsageRouteInput,
): TokenRecordResult {
  const input = clampNonNegInt(usage.inputTokens)
  const cachedInput = clampNonNegInt(usage.cacheReadTokens)
  const cacheWrite = clampNonNegInt(usage.cacheWriteTokens)
  const output = clampNonNegInt(usage.outputTokens)
  const reasoning = clampNonNegInt(usage.reasoningTokens)

  const uncachedInput = input + cacheWrite
  w.tokens.input += uncachedInput
  w.tokens.cachedInput += cachedInput
  w.tokens.output += output
  w.tokens.reasoning += reasoning
  w.lastActivityAt = now

  st.totals.input += uncachedInput
  st.totals.cachedInput += cachedInput
  st.totals.output += output
  st.totals.reasoning += reasoning

  const billedDelta = uncachedInput + cachedInput + output
  st.totals.totalBilledTokens += billedDelta
  if (tier === 'boost') {
    st.totals.boostBilledTokens += billedDelta
  }

  let deltaUsd: number
  if (route?.tariff !== undefined) {
    const tariff = route.tariff
    const reasoningRate = tariff.reasoningPerMillionUsd ?? 0
    deltaUsd = (
      (uncachedInput * tariff.inputPerMillionUsd)
      + (cachedInput * tariff.cachedInputPerMillionUsd)
      + (output * tariff.outputPerMillionUsd)
      + (reasoning * reasoningRate)
    ) / 1_000_000
  } else {
    const tierMultiplier = tier === 'boost'
      ? pricing.boostMultiplier
      : tier === 'fast'
        ? 0.4
        : 1.0
    deltaUsd = (
      (uncachedInput * pricing.inputPerMillionUsd)
      + (cachedInput * pricing.cachedInputPerMillionUsd)
      + (output * pricing.outputPerMillionUsd)
    ) * tierMultiplier / 1_000_000
  }
  st.totals.estimatedCostUsd += deltaUsd

  const provider = route?.provider?.trim()
  const model = route?.model?.trim()
  if (provider && model) {
    const routeKey = `${provider}/${model}`
    const prev = st.providerLedger.get(routeKey)
    if (prev === undefined) {
      st.providerLedger.set(routeKey, {
        routeKey,
        provider,
        model,
        requests: 1,
        inputTokens: uncachedInput,
        cachedInputTokens: cachedInput,
        outputTokens: output,
        reasoningTokens: reasoning,
        estimatedCostUsd: deltaUsd,
        ...(route?.agentRuntime ? { agentRuntime: route.agentRuntime } : {}),
      })
    } else {
      st.providerLedger.set(routeKey, {
        ...prev,
        requests: prev.requests + 1,
        inputTokens: prev.inputTokens + uncachedInput,
        cachedInputTokens: prev.cachedInputTokens + cachedInput,
        outputTokens: prev.outputTokens + output,
        reasoningTokens: prev.reasoningTokens + reasoning,
        estimatedCostUsd: prev.estimatedCostUsd + deltaUsd,
        ...(route?.agentRuntime ? { agentRuntime: route.agentRuntime } : {}),
      })
    }
  }

  const derived = computeDerivedMetrics(st)
  let budgetWarningDue = false
  if (derived.budgetPct >= st.budget.warnRatio && derived.budgetPct < 1 && !st.budget.warnEmitted) {
    st.budget.warnEmitted = true
    budgetWarningDue = true
  }

  return {
    ...derived,
    budgetWarningDue,
    budgetExceeded: derived.budgetPct >= 1,
  }
}

export function buildLiveTelemetryFrame(
  st: InternalSessionState,
  incrementSeq: boolean,
  now: number,
  globalSystemLoad: SystemLoadSnapshot | null,
  globalRouteHealth: readonly RouteHealthSnapshot[],
): LiveTelemetryFrame {
  if (incrementSeq) st.frameSeq += 1
  const workers: Record<string, LiveWorkerTelemetry> = {}
  for (const [k, w] of st.workers.entries()) {
    workers[k] = {
      member: w.member,
      phase: w.phase,
      currentTool: w.currentTool,
      targetSummary: w.targetSummary,
      step: w.step,
      turnStartedAt: w.turnStartedAt,
      lastActivityAt: w.lastActivityAt,
      recentActions: w.recentActions.map(a => ({ ...a })),
      tokens: { ...w.tokens },
      oscillationCount: w.oscillationCount,
    }
  }
  const derived = computeDerivedMetrics(st)
  const providerLedger = cloneProviderLedger(st.providerLedger)
  const pendingQuestion = st.pendingQuestion !== null && !st.pendingQuestion.settled
    ? clonePendingQuestion(st.pendingQuestion.state)
    : null
  const effLoad = st.systemLoad !== undefined ? st.systemLoad : globalSystemLoad
  const effRoutes = st.routeHealth !== undefined ? st.routeHealth : globalRouteHealth
  return {
    v: 1,
    sessionId: st.sessionId,
    ...(st.handoffId !== undefined ? { handoffId: st.handoffId } : {}),
    seq: st.frameSeq,
    ts: now,
    workers,
    tokenTotals: derived.tokenTotals,
    cacheHitRate: derived.cacheHitRate,
    boostShare: derived.boostShare,
    budgetPct: derived.budgetPct,
    shadowVerify: st.shadowVerify
      ? { ...st.shadowVerify, ...(st.shadowVerify.tailLines ? { tailLines: [...st.shadowVerify.tailLines] } : {}) }
      : null,
    awaitingHuman: computeAwaitingHuman(st),
    systemLoad: effLoad ? { ...effLoad } : null,
    routeHealth: cloneRouteHealth(effRoutes),
    ...(providerLedger.length > 0 ? { providerLedger } : {}),
    pendingQuestion,
    triageCount: computeTriageCountForState(st, globalRouteHealth),
  }
}
