/**
 * Schemastery `.volatile()` configuration schema & safe plain/volatile reader.
 *
 * @module dsh-swarm/adapter/config
 */

import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { FeatureSettings } from 'dsh-swarm/platform'
import {
  DEFAULT_SWARM_CONFIG,
  type AutoDispatchMode,
  type DefaultAgentEnv,
  type DshSwarmConfig,
  type ProviderTariff,
  type RoutingPreset,
} from '../protocol/index.js'

export type MaybeVolatile<T> = Volatile<T> | T

/**
 * Safely read either a Cordis/Schemastery `.volatile()` reference (`.get()`)
 * or a plain config value supplied directly in unit/integration tests.
 */
export function readVolatile<T>(value: MaybeVolatile<T> | undefined): T | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'object' && 'get' in value && typeof (value as { get?: unknown }).get === 'function') {
    return (value as Volatile<T>).get() as T
  }
  return value as T
}

export interface Config extends Omit<
  DshSwarmConfig,
  'fallbackChain' | 'routingPresets' | 'modelAllowlist' | 'providerPricing'
> {
  fallbackChain?: string[]
  routingPresets?: Array<Omit<RoutingPreset, 'fallbackChain'> & { fallbackChain?: string[] }>
  modelAllowlist?: string[]
  providerPricing?: Record<string, ProviderTariff>
}

export interface VolatileConfig {
  workerModel?: MaybeVolatile<string | undefined>
  workerProvider?: MaybeVolatile<string | undefined>
  workerReasoningEffort?: MaybeVolatile<string | undefined>
  boostModel?: MaybeVolatile<string | undefined>
  boostProvider?: MaybeVolatile<string | undefined>
  boostReasoningEffort?: MaybeVolatile<string | undefined>
  fallbackChain?: MaybeVolatile<readonly string[] | undefined>
  maxActiveWorkers?: MaybeVolatile<number>
  defaultWorkspace?: MaybeVolatile<'tree' | 'inherit'>
  watchdogIntervalMs?: MaybeVolatile<number>
  idleEvictMs?: MaybeVolatile<number>
  stallTimeoutMs?: MaybeVolatile<number>
  workerSilenceTimeoutMs?: MaybeVolatile<number>
  workerSoftHeartbeatSteps?: MaybeVolatile<number>
  maxWorkerSteps?: MaybeVolatile<number>
  maxSwarmTokens?: MaybeVolatile<number>
  maxEstimatedCostUsd?: MaybeVolatile<number>
  verifyCommand?: MaybeVolatile<string | undefined>
  shadowIntegration?: MaybeVolatile<boolean>
  autoAdvanceDag?: MaybeVolatile<boolean>
  approvalTimeoutMs?: MaybeVolatile<number>
  costPerMillionInputUsd?: MaybeVolatile<number>
  costPerMillionCachedInputUsd?: MaybeVolatile<number>
  costPerMillionOutputUsd?: MaybeVolatile<number>
  boostCostMultiplier?: MaybeVolatile<number>
  activePreset?: MaybeVolatile<string | undefined>
  routingPresets?: MaybeVolatile<readonly RoutingPreset[] | undefined>
  modelAllowlist?: MaybeVolatile<readonly string[] | undefined>
  circuitBreakerThreshold?: MaybeVolatile<number>
  circuitBreakerCooldownMs?: MaybeVolatile<number>
  providerPricing?: MaybeVolatile<Readonly<Record<string, ProviderTariff>> | undefined>
  externalAgentsEnabled?: MaybeVolatile<boolean>
  wslEnabled?: MaybeVolatile<boolean>
  defaultAgentEnv?: MaybeVolatile<DefaultAgentEnv>
  wslDistro?: MaybeVolatile<string>
  pwsh7Path?: MaybeVolatile<string | undefined>
  requirePwsh7?: MaybeVolatile<boolean>
  minFreeMemMb?: MaybeVolatile<number>
  autoDispatchMode?: MaybeVolatile<AutoDispatchMode>
  autoDispatchThreshold?: MaybeVolatile<number>
  autoEscalationEnabled?: MaybeVolatile<boolean>
  autoEscalationContextTokens?: MaybeVolatile<number>
  autoEscalationTestFailures?: MaybeVolatile<number>
}

export const Config = z.object({
  workerModel: z.string().volatile(),
  workerProvider: z.string().volatile(),
  workerReasoningEffort: z.string().volatile(),
  boostModel: z.string().volatile(),
  boostProvider: z.string().volatile(),
  boostReasoningEffort: z.string().volatile(),
  fallbackChain: z.array(z.string()).volatile(),
  maxActiveWorkers: z.number().step(1).min(1).max(16).default(DEFAULT_SWARM_CONFIG.maxActiveWorkers).volatile(),
  defaultWorkspace: z.union(['tree', 'inherit']).default(DEFAULT_SWARM_CONFIG.defaultWorkspace).volatile(),
  watchdogIntervalMs: z.number().step(1).min(2_000).default(DEFAULT_SWARM_CONFIG.watchdogIntervalMs).volatile(),
  idleEvictMs: z.number().step(1).min(10_000).default(DEFAULT_SWARM_CONFIG.idleEvictMs).volatile(),
  stallTimeoutMs: z.number().step(1).min(5_000).default(DEFAULT_SWARM_CONFIG.stallTimeoutMs).volatile(),
  workerSilenceTimeoutMs: z.number().step(1).min(5_000).default(DEFAULT_SWARM_CONFIG.workerSilenceTimeoutMs).volatile(),
  workerSoftHeartbeatSteps: z.number().step(1).min(1).default(DEFAULT_SWARM_CONFIG.workerSoftHeartbeatSteps).volatile(),
  maxWorkerSteps: z.number().step(1).min(1).default(DEFAULT_SWARM_CONFIG.maxWorkerSteps).volatile(),
  maxSwarmTokens: z.number().step(1).min(0).default(DEFAULT_SWARM_CONFIG.maxSwarmTokens).volatile(),
  maxEstimatedCostUsd: z.number().min(0).default(DEFAULT_SWARM_CONFIG.maxEstimatedCostUsd).volatile(),
  verifyCommand: z.string().volatile(),
  shadowIntegration: z.boolean().default(DEFAULT_SWARM_CONFIG.shadowIntegration).volatile(),
  autoAdvanceDag: z.boolean().default(DEFAULT_SWARM_CONFIG.autoAdvanceDag).volatile(),
  approvalTimeoutMs: z.number().step(1).min(1_000).default(DEFAULT_SWARM_CONFIG.approvalTimeoutMs).volatile(),
  costPerMillionInputUsd: z.number().min(0).default(DEFAULT_SWARM_CONFIG.costPerMillionInputUsd).volatile(),
  costPerMillionCachedInputUsd: z.number().min(0).default(DEFAULT_SWARM_CONFIG.costPerMillionCachedInputUsd).volatile(),
  costPerMillionOutputUsd: z.number().min(0).default(DEFAULT_SWARM_CONFIG.costPerMillionOutputUsd).volatile(),
  boostCostMultiplier: z.number().min(0).default(DEFAULT_SWARM_CONFIG.boostCostMultiplier).volatile(),
  activePreset: z.string().volatile(),
  routingPresets: z.array(z.object({
    id: z.string().required(),
    name: z.string().required(),
    description: z.string(),
    builtin: z.boolean(),
    workerModel: z.string(),
    workerProvider: z.string(),
    workerReasoningEffort: z.string(),
    boostModel: z.string(),
    boostProvider: z.string(),
    boostReasoningEffort: z.string(),
    fallbackChain: z.array(z.string()),
    roleAgents: z.dict(z.string()),
    maxActiveWorkers: z.number().step(1).min(1).max(16),
    circuitBreakerThreshold: z.number().step(1).min(1),
    circuitBreakerCooldownMs: z.number().step(1).min(5_000),
  })).volatile(),
  modelAllowlist: z.array(z.string()).volatile(),
  circuitBreakerThreshold: z.number().step(1).min(1).default(DEFAULT_SWARM_CONFIG.circuitBreakerThreshold).volatile(),
  circuitBreakerCooldownMs: z.number().step(1).min(5_000).default(DEFAULT_SWARM_CONFIG.circuitBreakerCooldownMs).volatile(),
  providerPricing: z.dict(z.object({
    inputPerMillionUsd: z.number().min(0).required(),
    cachedInputPerMillionUsd: z.number().min(0).required(),
    outputPerMillionUsd: z.number().min(0).required(),
    reasoningPerMillionUsd: z.number().min(0),
  })).volatile(),
  externalAgentsEnabled: z.boolean().default(DEFAULT_SWARM_CONFIG.externalAgentsEnabled).volatile(),
  wslEnabled: z.boolean().default(DEFAULT_SWARM_CONFIG.wslEnabled).volatile(),
  defaultAgentEnv: z.union(['auto', 'wsl', 'host']).default(DEFAULT_SWARM_CONFIG.defaultAgentEnv).volatile(),
  wslDistro: z.string().default(DEFAULT_SWARM_CONFIG.wslDistro).volatile(),
  pwsh7Path: z.string().volatile(),
  requirePwsh7: z.boolean().default(DEFAULT_SWARM_CONFIG.requirePwsh7).volatile(),
  minFreeMemMb: z.number().step(1).min(128).default(DEFAULT_SWARM_CONFIG.minFreeMemMb).volatile(),
  autoDispatchMode: z.union(['off', 'suggest', 'auto']).default(DEFAULT_SWARM_CONFIG.autoDispatchMode).volatile(),
  autoDispatchThreshold: z.number().step(1).min(0).max(100).default(DEFAULT_SWARM_CONFIG.autoDispatchThreshold).volatile(),
  autoEscalationEnabled: z.boolean().default(DEFAULT_SWARM_CONFIG.autoEscalationEnabled).volatile(),
  autoEscalationContextTokens: z.number().step(1).min(0).default(DEFAULT_SWARM_CONFIG.autoEscalationContextTokens).volatile(),
  autoEscalationTestFailures: z.number().step(1).min(1).default(DEFAULT_SWARM_CONFIG.autoEscalationTestFailures).volatile(),
})

/** Reuse the native field validators and preserve all unspecified live legacy references. */
export function parseHandoffSettings(input: FeatureSettings): FeatureSettings {
  const fields = Config.dict
  return Object.fromEntries(Object.entries(input).map(([key, value]) => {
    if (!fields || !Object.hasOwn(fields, key)) {
      throw new Error('Unknown featureOptions.handoff key: ' + key)
    }
    try {
      return [key, fields[key](value)]
    } catch {
      // Schemastery's message may include a command, route or another private value.
      throw new Error('Invalid featureOptions.handoff.' + key)
    }
  }))
}

function readStr(val: MaybeVolatile<string | undefined> | undefined): string | undefined {
  const v = readVolatile(val)
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined
}

function readNum(val: MaybeVolatile<number> | undefined, fallback: number, minVal = 0): number {
  const v = readVolatile(val)
  return typeof v === 'number' && Number.isFinite(v) && v >= minVal ? v : fallback
}

function readBool(val: MaybeVolatile<boolean> | undefined, fallback: boolean): boolean {
  const v = readVolatile(val)
  return typeof v === 'boolean' ? v : fallback
}

/** Build a live `getConfig()` accessor safely reading `.volatile()` or plain test objects. */
export function createConfigReader(rawConfig: Partial<Config> | Partial<VolatileConfig> = {}): () => DshSwarmConfig {
  const cfgObj = rawConfig as Partial<VolatileConfig>
  return (): DshSwarmConfig => {
    const ws = readVolatile(cfgObj.defaultWorkspace)
    const fallbackChainRaw = readVolatile(cfgObj.fallbackChain)
    const fallbackChain = Array.isArray(fallbackChainRaw)
      ? fallbackChainRaw.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : undefined
    const routingPresetsRaw = readVolatile(cfgObj.routingPresets)
    const routingPresets = Array.isArray(routingPresetsRaw)
      ? routingPresetsRaw.filter((x): x is RoutingPreset => typeof x === 'object' && x !== null && typeof x.id === 'string' && typeof x.name === 'string')
      : undefined
    const modelAllowlistRaw = readVolatile(cfgObj.modelAllowlist)
    const modelAllowlist = Array.isArray(modelAllowlistRaw)
      ? modelAllowlistRaw.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : undefined
    const providerPricingRaw = readVolatile(cfgObj.providerPricing)
    const providerPricing = typeof providerPricingRaw === 'object' && providerPricingRaw !== null && !Array.isArray(providerPricingRaw)
      ? providerPricingRaw
      : undefined

    const workerModel = readStr(cfgObj.workerModel)
    const workerProvider = readStr(cfgObj.workerProvider)
    const workerReasoningEffort = readStr(cfgObj.workerReasoningEffort)
    const boostModel = readStr(cfgObj.boostModel)
    const boostProvider = readStr(cfgObj.boostProvider)
    const boostReasoningEffort = readStr(cfgObj.boostReasoningEffort)
    const verifyCommand = readStr(cfgObj.verifyCommand)
    const activePreset = readStr(cfgObj.activePreset)
    const envRaw = readVolatile(cfgObj.defaultAgentEnv)
    const defaultAgentEnv: DefaultAgentEnv = envRaw === 'auto' || envRaw === 'wsl' || envRaw === 'host'
      ? envRaw
      : DEFAULT_SWARM_CONFIG.defaultAgentEnv
    const wslDistro = readStr(cfgObj.wslDistro) ?? DEFAULT_SWARM_CONFIG.wslDistro
    const pwsh7Path = readStr(cfgObj.pwsh7Path)
    const autoDispatchModeRaw = readVolatile(cfgObj.autoDispatchMode)
    const autoDispatchMode: AutoDispatchMode =
      autoDispatchModeRaw === 'off' || autoDispatchModeRaw === 'suggest' || autoDispatchModeRaw === 'auto'
        ? autoDispatchModeRaw
        : DEFAULT_SWARM_CONFIG.autoDispatchMode
    const autoDispatchThreshold = Math.min(
      100,
      Math.trunc(readNum(cfgObj.autoDispatchThreshold, DEFAULT_SWARM_CONFIG.autoDispatchThreshold, 0)),
    )
    const autoEscalationEnabled = readBool(cfgObj.autoEscalationEnabled, DEFAULT_SWARM_CONFIG.autoEscalationEnabled)
    const autoEscalationContextTokens = Math.trunc(
      readNum(cfgObj.autoEscalationContextTokens, DEFAULT_SWARM_CONFIG.autoEscalationContextTokens, 0),
    )
    const autoEscalationTestFailures = Math.trunc(
      readNum(cfgObj.autoEscalationTestFailures, DEFAULT_SWARM_CONFIG.autoEscalationTestFailures, 1),
    )

    return {
      ...DEFAULT_SWARM_CONFIG,
      ...(workerModel !== undefined ? { workerModel } : {}),
      ...(workerProvider !== undefined ? { workerProvider } : {}),
      ...(workerReasoningEffort !== undefined ? { workerReasoningEffort } : {}),
      ...(boostModel !== undefined ? { boostModel } : {}),
      ...(boostProvider !== undefined ? { boostProvider } : {}),
      ...(boostReasoningEffort !== undefined ? { boostReasoningEffort } : {}),
      ...(fallbackChain !== undefined && fallbackChain.length > 0 ? { fallbackChain } : {}),
      maxActiveWorkers: Math.trunc(readNum(cfgObj.maxActiveWorkers, DEFAULT_SWARM_CONFIG.maxActiveWorkers, 1)),
      defaultWorkspace: ws === 'inherit' || ws === 'tree' ? ws : DEFAULT_SWARM_CONFIG.defaultWorkspace,
      watchdogIntervalMs: Math.trunc(readNum(cfgObj.watchdogIntervalMs, DEFAULT_SWARM_CONFIG.watchdogIntervalMs, 2_000)),
      idleEvictMs: Math.trunc(readNum(cfgObj.idleEvictMs, DEFAULT_SWARM_CONFIG.idleEvictMs, 10_000)),
      stallTimeoutMs: Math.trunc(readNum(cfgObj.stallTimeoutMs, DEFAULT_SWARM_CONFIG.stallTimeoutMs, 5_000)),
      workerSilenceTimeoutMs: Math.trunc(readNum(cfgObj.workerSilenceTimeoutMs, DEFAULT_SWARM_CONFIG.workerSilenceTimeoutMs, 5_000)),
      workerSoftHeartbeatSteps: Math.trunc(readNum(cfgObj.workerSoftHeartbeatSteps, DEFAULT_SWARM_CONFIG.workerSoftHeartbeatSteps, 1)),
      maxWorkerSteps: Math.trunc(readNum(cfgObj.maxWorkerSteps, DEFAULT_SWARM_CONFIG.maxWorkerSteps, 1)),
      maxSwarmTokens: Math.trunc(readNum(cfgObj.maxSwarmTokens, DEFAULT_SWARM_CONFIG.maxSwarmTokens, 0)),
      maxEstimatedCostUsd: readNum(cfgObj.maxEstimatedCostUsd, DEFAULT_SWARM_CONFIG.maxEstimatedCostUsd, 0),
      ...(verifyCommand !== undefined ? { verifyCommand } : {}),
      shadowIntegration: readBool(cfgObj.shadowIntegration, DEFAULT_SWARM_CONFIG.shadowIntegration),
      autoAdvanceDag: readBool(cfgObj.autoAdvanceDag, DEFAULT_SWARM_CONFIG.autoAdvanceDag),
      approvalTimeoutMs: Math.trunc(readNum(cfgObj.approvalTimeoutMs, DEFAULT_SWARM_CONFIG.approvalTimeoutMs, 1_000)),
      costPerMillionInputUsd: readNum(cfgObj.costPerMillionInputUsd, DEFAULT_SWARM_CONFIG.costPerMillionInputUsd, 0),
      costPerMillionCachedInputUsd: readNum(cfgObj.costPerMillionCachedInputUsd, DEFAULT_SWARM_CONFIG.costPerMillionCachedInputUsd, 0),
      costPerMillionOutputUsd: readNum(cfgObj.costPerMillionOutputUsd, DEFAULT_SWARM_CONFIG.costPerMillionOutputUsd, 0),
      boostCostMultiplier: readNum(cfgObj.boostCostMultiplier, DEFAULT_SWARM_CONFIG.boostCostMultiplier, 0),
      ...(activePreset !== undefined ? { activePreset } : {}),
      ...(routingPresets !== undefined && routingPresets.length > 0 ? { routingPresets } : {}),
      ...(modelAllowlist !== undefined && modelAllowlist.length > 0 ? { modelAllowlist } : {}),
      circuitBreakerThreshold: Math.trunc(readNum(cfgObj.circuitBreakerThreshold, DEFAULT_SWARM_CONFIG.circuitBreakerThreshold, 1)),
      circuitBreakerCooldownMs: Math.trunc(readNum(cfgObj.circuitBreakerCooldownMs, DEFAULT_SWARM_CONFIG.circuitBreakerCooldownMs, 5_000)),
      ...(providerPricing !== undefined ? { providerPricing } : {}),
      externalAgentsEnabled: readBool(cfgObj.externalAgentsEnabled, DEFAULT_SWARM_CONFIG.externalAgentsEnabled),
      wslEnabled: readBool(cfgObj.wslEnabled, DEFAULT_SWARM_CONFIG.wslEnabled),
      defaultAgentEnv,
      wslDistro,
      ...(pwsh7Path !== undefined ? { pwsh7Path } : {}),
      requirePwsh7: readBool(cfgObj.requirePwsh7, DEFAULT_SWARM_CONFIG.requirePwsh7),
      minFreeMemMb: Math.trunc(readNum(cfgObj.minFreeMemMb, DEFAULT_SWARM_CONFIG.minFreeMemMb, 128)),
      autoDispatchMode,
      autoDispatchThreshold,
      autoEscalationEnabled,
      autoEscalationContextTokens,
      autoEscalationTestFailures,
    }
  }
}
