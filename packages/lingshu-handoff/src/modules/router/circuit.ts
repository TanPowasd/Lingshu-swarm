/**
 * Built-in provider tariffs, allowlist matching, and 3-state circuit breaker
 * (`closed` / `open` / `half_open` with single-probe lock and timeout self-healing).
 *
 * @module dsh-swarm/modules/router/circuit
 */

import {
  DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
  type CircuitBreakerState,
  type ModelRoute,
  type ProviderTariff,
  type RouteHealthSnapshot,
} from '../../protocol/index.js'

/** Illustrative default USD tariffs per 1M tokens (overridden by `config.providerPricing`). */
export const DEFAULT_MODEL_TARIFFS: ReadonlyArray<{ readonly pattern: RegExp; readonly tariff: ProviderTariff }> = [
  {
    pattern: /deepseek.*(?:reasoner|r1)/i,
    tariff: { inputPerMillionUsd: 0.55, cachedInputPerMillionUsd: 0.14, outputPerMillionUsd: 2.19 },
  },
  {
    pattern: /deepseek-v4(?:\.\d+)?-flash/i,
    tariff: { inputPerMillionUsd: 0.15, cachedInputPerMillionUsd: 0.003, outputPerMillionUsd: 0.6 },
  },
  {
    pattern: /deepseek/i,
    tariff: { inputPerMillionUsd: 0.28, cachedInputPerMillionUsd: 0.028, outputPerMillionUsd: 0.42 },
  },
  {
    pattern: /claude.*opus/i,
    tariff: { inputPerMillionUsd: 15.0, cachedInputPerMillionUsd: 1.5, outputPerMillionUsd: 75.0 },
  },
  {
    pattern: /claude.*haiku/i,
    tariff: { inputPerMillionUsd: 0.8, cachedInputPerMillionUsd: 0.08, outputPerMillionUsd: 4.0 },
  },
  {
    pattern: /claude/i,
    tariff: { inputPerMillionUsd: 3.0, cachedInputPerMillionUsd: 0.3, outputPerMillionUsd: 15.0 },
  },
  {
    pattern: /(?:o1|o3)/i,
    tariff: { inputPerMillionUsd: 10.0, cachedInputPerMillionUsd: 2.5, outputPerMillionUsd: 40.0 },
  },
  {
    pattern: /gpt-4o-mini|codex-mini/i,
    tariff: { inputPerMillionUsd: 0.15, cachedInputPerMillionUsd: 0.075, outputPerMillionUsd: 0.6 },
  },
  {
    pattern: /gpt|openai|codex/i,
    tariff: { inputPerMillionUsd: 2.5, cachedInputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0 },
  },
  {
    pattern: /gemini.*flash/i,
    tariff: { inputPerMillionUsd: 0.15, cachedInputPerMillionUsd: 0.0375, outputPerMillionUsd: 0.6 },
  },
  {
    pattern: /gemini/i,
    tariff: { inputPerMillionUsd: 1.25, cachedInputPerMillionUsd: 0.31, outputPerMillionUsd: 10.0 },
  },
  {
    pattern: /kimi|moonshot/i,
    tariff: { inputPerMillionUsd: 0.6, cachedInputPerMillionUsd: 0.15, outputPerMillionUsd: 2.5 },
  },
  {
    pattern: /glm|zhipu/i,
    tariff: { inputPerMillionUsd: 0.5, cachedInputPerMillionUsd: 0.1, outputPerMillionUsd: 2.0 },
  },
]

/** Resolve custom or built-in tariff for `(provider, model)`. */
export function resolveRouteTariff(
  provider: string,
  model: string,
  customPricing?: Readonly<Record<string, ProviderTariff>>,
): ProviderTariff | undefined {
  const fullKey = `${provider}/${model}`
  if (customPricing !== undefined) {
    if (customPricing[fullKey] !== undefined) return customPricing[fullKey]
    if (customPricing[model] !== undefined) return customPricing[model]
    if (customPricing[provider] !== undefined) return customPricing[provider]
  }
  const needle = `${provider} ${model}`
  for (const entry of DEFAULT_MODEL_TARIFFS) {
    if (entry.pattern.test(needle)) return entry.tariff
  }
  return undefined
}

/** Mask an API key for read-only UI previews without exposing raw secret bytes. */
export function maskApiKey(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return ''
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}***`
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`
}

export function routeKeyOf(provider: string, model: string): string {
  return `${provider}/${model}`
}

export function parseRouteSpec(spec: string, fallbackProvider: string): ModelRoute {
  const trimmed = spec.trim()
  const slash = trimmed.indexOf('/')
  if (slash > 0 && slash < trimmed.length - 1) {
    return { provider: trimmed.slice(0, slash), model: trimmed.slice(slash + 1) }
  }
  return { provider: fallbackProvider, model: trimmed }
}

export function matchesAllowlist(provider: string, model: string, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0) return true
  const full = `${provider}/${model}`.toLowerCase()
  const prov = provider.toLowerCase()
  const mod = model.toLowerCase()
  for (const raw of allowlist) {
    const entry = raw.trim().toLowerCase()
    if (!entry) continue
    if (entry === '*' || entry === full || entry === mod || entry === prov || entry === `${prov}/*`) {
      return true
    }
  }
  return false
}

export interface InternalRouteStats {
  readonly routeKey: string
  readonly provider: string
  readonly model: string
  state: CircuitBreakerState
  consecutiveFailures: number
  totalRequests: number
  totalSuccesses: number
  totalFailures: number
  ttftSumMs: number
  ttftSamples: number
  tpsSum: number
  tpsSamples: number
  lastLatencyMs: number | null
  lastError?: string
  lastFailureAt?: number
  lastSuccessAt?: number
  cooldownUntil?: number
  openedAt?: number
  halfOpenProbeInFlight: boolean
  halfOpenProbeStartedAt?: number
  priority: number
}

export interface RouteCircuitBreakerOptions {
  readonly now: () => number
  readonly getThreshold: () => number | undefined
  readonly getCooldownMs: () => number | undefined
  readonly getAllowlist: () => readonly string[]
  readonly onTransition?: (snapshot: RouteHealthSnapshot, state: CircuitBreakerState, error?: string) => void
  readonly onChanged?: (snapshots: RouteHealthSnapshot[]) => void
}

export class RouteCircuitBreaker {
  private readonly routes = new Map<string, InternalRouteStats>()

  constructor(private readonly options: RouteCircuitBreakerOptions) {}

  threshold(): number {
    return Math.max(1, Math.trunc(this.options.getThreshold() ?? DEFAULT_CIRCUIT_BREAKER_THRESHOLD))
  }

  cooldownMs(): number {
    return Math.max(5_000, Math.trunc(this.options.getCooldownMs() ?? DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS))
  }

  getOrCreateStats(provider: string, model: string, priority = 100): InternalRouteStats {
    const key = routeKeyOf(provider, model)
    let st = this.routes.get(key)
    if (st === undefined) {
      st = {
        routeKey: key,
        provider,
        model,
        state: 'closed',
        consecutiveFailures: 0,
        totalRequests: 0,
        totalSuccesses: 0,
        totalFailures: 0,
        ttftSumMs: 0,
        ttftSamples: 0,
        tpsSum: 0,
        tpsSamples: 0,
        lastLatencyMs: null,
        halfOpenProbeInFlight: false,
        priority,
      }
      this.routes.set(key, st)
    }
    return st
  }

  isAllowed(provider: string, model: string): boolean {
    return matchesAllowlist(provider, model, this.options.getAllowlist())
  }

  recordSuccess(
    provider: string,
    model: string,
    metrics?: { readonly ttftMs?: number; readonly tokensPerSec?: number; readonly latencyMs?: number },
  ): RouteHealthSnapshot {
    const st = this.getOrCreateStats(provider, model)
    const now = this.options.now()
    const prevState = st.state
    st.state = 'closed'
    st.consecutiveFailures = 0
    st.halfOpenProbeInFlight = false
    st.halfOpenProbeStartedAt = undefined
    st.cooldownUntil = undefined
    st.openedAt = undefined
    st.totalRequests += 1
    st.totalSuccesses += 1
    st.lastSuccessAt = now
    if (metrics?.latencyMs !== undefined && Number.isFinite(metrics.latencyMs)) {
      st.lastLatencyMs = Math.max(0, Math.round(metrics.latencyMs))
    }
    if (metrics?.ttftMs !== undefined && Number.isFinite(metrics.ttftMs) && metrics.ttftMs >= 0) {
      st.ttftSumMs += metrics.ttftMs
      st.ttftSamples += 1
    }
    if (metrics?.tokensPerSec !== undefined && Number.isFinite(metrics.tokensPerSec) && metrics.tokensPerSec > 0) {
      st.tpsSum += metrics.tokensPerSec
      st.tpsSamples += 1
    }
    const snap = this.toSnapshot(st)
    if (prevState !== 'closed') {
      this.options.onTransition?.(snap, 'closed')
    }
    this.options.onChanged?.(this.getSnapshots())
    return snap
  }

  recordFailure(
    provider: string,
    model: string,
    errorMessage: string,
    latencyMs?: number,
  ): RouteHealthSnapshot {
    const st = this.getOrCreateStats(provider, model)
    const now = this.options.now()
    const prevState = st.state
    st.totalRequests += 1
    st.totalFailures += 1
    st.consecutiveFailures += 1
    st.lastFailureAt = now
    st.lastError = errorMessage.slice(0, 240)
    if (latencyMs !== undefined && Number.isFinite(latencyMs)) {
      st.lastLatencyMs = Math.max(0, Math.round(latencyMs))
    }
    if (st.state === 'half_open' || st.consecutiveFailures >= this.threshold()) {
      st.state = 'open'
      st.openedAt = now
      st.cooldownUntil = now + this.cooldownMs()
      st.halfOpenProbeInFlight = false
      st.halfOpenProbeStartedAt = undefined
      const snap = this.toSnapshot(st)
      if (prevState !== 'open') {
        this.options.onTransition?.(snap, 'open', st.lastError)
      }
      this.options.onChanged?.(this.getSnapshots())
      return snap
    }
    const snap = this.toSnapshot(st)
    this.options.onChanged?.(this.getSnapshots())
    return snap
  }

  canAttempt(provider: string, model: string, now = this.options.now()): boolean {
    if (!this.isAllowed(provider, model)) return false
    const st = this.routes.get(routeKeyOf(provider, model))
    if (st === undefined || st.state === 'closed') return true
    if (st.state === 'open') {
      if (st.cooldownUntil !== undefined && now >= st.cooldownUntil) {
        st.state = 'half_open'
        st.halfOpenProbeInFlight = true
        st.halfOpenProbeStartedAt = now
        const snap = this.toSnapshot(st)
        this.options.onTransition?.(snap, 'half_open')
        this.options.onChanged?.(this.getSnapshots())
        return true
      }
      return false
    }
    const probeTimeoutMs = Math.min(this.cooldownMs(), 30_000)
    const probeTimedOut = st.halfOpenProbeInFlight
      && st.halfOpenProbeStartedAt !== undefined
      && (now - st.halfOpenProbeStartedAt) >= probeTimeoutMs
    if (!st.halfOpenProbeInFlight || probeTimedOut) {
      st.halfOpenProbeInFlight = true
      st.halfOpenProbeStartedAt = now
      return true
    }
    return false
  }

  releaseHalfOpenProbe(provider: string, model: string): void {
    const st = this.routes.get(routeKeyOf(provider, model))
    if (st === undefined || st.state !== 'half_open') return
    st.halfOpenProbeInFlight = false
    st.halfOpenProbeStartedAt = undefined
  }

  selectNextHealthy(
    candidates: readonly ModelRoute[],
    options?: { readonly failedKey?: string; readonly stickyKey?: string; readonly now?: number },
  ): ModelRoute | undefined {
    const now = options?.now ?? this.options.now()
    if (options?.stickyKey && options.stickyKey !== options.failedKey) {
      const sticky = candidates.find(c => routeKeyOf(c.provider, c.model) === options.stickyKey)
      if (sticky !== undefined && this.canAttempt(sticky.provider, sticky.model, now)) {
        return sticky
      }
    }
    for (const candidate of candidates) {
      const k = routeKeyOf(candidate.provider, candidate.model)
      if (options?.failedKey && k === options.failedKey) continue
      if (this.canAttempt(candidate.provider, candidate.model, now)) {
        return candidate
      }
    }
    return undefined
  }

  getSnapshots(): RouteHealthSnapshot[] {
    return [...this.routes.values()]
      .sort((a, b) => a.priority - b.priority || a.routeKey.localeCompare(b.routeKey))
      .map(s => this.toSnapshot(s))
  }

  private toSnapshot(st: InternalRouteStats): RouteHealthSnapshot {
    const successRate = st.totalRequests > 0
      ? Math.round((st.totalSuccesses / st.totalRequests) * 10_000) / 10_000
      : 1
    return {
      routeKey: st.routeKey,
      provider: st.provider,
      model: st.model,
      state: st.state,
      consecutiveFailures: st.consecutiveFailures,
      totalRequests: st.totalRequests,
      totalSuccesses: st.totalSuccesses,
      totalFailures: st.totalFailures,
      successRate,
      avgTtftMs: st.ttftSamples > 0 ? Math.round((st.ttftSumMs / st.ttftSamples) * 10) / 10 : null,
      avgTokensPerSec: st.tpsSamples > 0 ? Math.round((st.tpsSum / st.tpsSamples) * 100) / 100 : null,
      lastLatencyMs: st.lastLatencyMs,
      ...(st.lastError !== undefined ? { lastError: st.lastError } : {}),
      ...(st.lastFailureAt !== undefined ? { lastFailureAt: st.lastFailureAt } : {}),
      ...(st.lastSuccessAt !== undefined ? { lastSuccessAt: st.lastSuccessAt } : {}),
      ...(st.cooldownUntil !== undefined ? { cooldownUntil: st.cooldownUntil } : {}),
      ...(st.openedAt !== undefined ? { openedAt: st.openedAt } : {}),
      priority: st.priority,
    }
  }
}
