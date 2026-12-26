/**
 * Shared types for the unified `runners` backend registry (DSH native, CLI NDJSON, ACP stdio).
 *
 * @module dsh-swarm/modules/runners/types
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'
import type {
  AgentEnv,
  ModelRoute,
  ParsedAgentRuntime,
  ProviderTariff,
  WorkerRole,
} from '../../protocol/index.js'
import type { LiveTelemetryHub } from '../../telemetry.js'

export interface CliCommandPlan {
  readonly executable: string
  readonly args: string[]
  readonly env: NodeJS.ProcessEnv
  readonly useWsl: boolean
}

export interface ParsedStreamEvent {
  readonly externalSessionId?: string
  readonly toolStart?: { readonly name: string; readonly targetSummary: string }
  readonly toolEnd?: { readonly name: string; readonly ok: boolean }
  readonly textDelta?: string
  readonly finalText?: string
  readonly reasoningDelta?: string
  readonly usage?: {
    readonly inputTokens: number
    readonly outputTokens: number
    readonly cacheReadTokens?: number
    readonly reasoningTokens?: number
  }
  readonly finished?: boolean
  readonly error?: string
}

export interface ExternalWorkerUsageEvent {
  readonly provider: string
  readonly model: string
  readonly agentRuntime: string
  readonly inputTokens: number
  readonly cachedInputTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly estimatedCostUsd: number
}

export interface ExternalWorkerTurnInput {
  readonly rootSessionId: string
  readonly memberName: string
  readonly role: WorkerRole
  readonly runtimeSpec: ParsedAgentRuntime | string
  readonly workspacePath: string
  readonly wslWorkspacePath?: string
  readonly wslDistro?: string
  readonly prompt: string
  readonly resumeId?: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly telemetry?: LiveTelemetryHub
  readonly providerPricing?: Readonly<Record<string, ProviderTariff>>
  readonly llm?: Context['llm']
  readonly route?: ModelRoute
  readonly onUsage?: (event: ExternalWorkerUsageEvent) => void
}

export interface ExternalWorkerTurnResult {
  readonly ok: boolean
  readonly exitCode: number | null
  readonly externalSessionId?: string
  readonly summaryText: string
  readonly changedFiles: string[]
  readonly readOnlyViolation: boolean
  readonly cancelled?: boolean
  readonly error?: string
  readonly durationMs: number
}

export interface ProbeAgentsOptions {
  readonly wslEnabled?: boolean
  readonly wslDistro?: string
  readonly forceRefresh?: boolean
  readonly timeoutMs?: number
  readonly execCommand?: (
    executable: string,
    args: readonly string[],
    timeoutMs: number,
  ) => Promise<{ ok: boolean; stdout: string; stderr: string }>
}

export interface WslGitTarget {
  readonly distro?: string
  readonly workspacePath: string
}

/** Unified external worker runner backend interface. */
export interface WorkerRunner {
  readonly id: string
  supports(spec: ParsedAgentRuntime): boolean
  runTurn(input: ExternalWorkerTurnInput): Promise<ExternalWorkerTurnResult>
  cancel(rootSessionId: string, memberName: string): Promise<void>
  cancelAllForRoot(rootSessionId: string): Promise<void>
  disposeAll(): Promise<void>
}

export function formatRuntimeEnvLabel(env: AgentEnv): string {
  return env === 'wsl' ? 'WSL2 ext4' : '宿主机'
}

export function computeUsageCostUsd(
  usage: NonNullable<ParsedStreamEvent['usage']>,
  tariff: ProviderTariff | undefined,
): number {
  if (tariff === undefined) return 0
  const cached = usage.cacheReadTokens ?? 0
  const reasoning = usage.reasoningTokens ?? 0
  return (
    (usage.inputTokens * tariff.inputPerMillionUsd)
    + (cached * tariff.cachedInputPerMillionUsd)
    + (usage.outputTokens * tariff.outputPerMillionUsd)
    + (reasoning * (tariff.reasoningPerMillionUsd ?? 0))
  ) / 1_000_000
}
