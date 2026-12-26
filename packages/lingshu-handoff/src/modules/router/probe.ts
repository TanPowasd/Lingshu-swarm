/**
 * Passive zero-mutation `llm/stream` probe (routed exclusively through `DshHookGateway`)
 * and non-destructive catalog connectivity probe (`probeRoutes`).
 *
 * @module dsh-swarm/modules/router/probe
 */

import type { Context } from '@deepseek-ai/cordis'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { moduleScopeId, type DshHookGateway } from '../../kernel/index.js'
import type { DshSwarmConfig, RouteProbeResult } from '../../protocol/index.js'
import { parseRouteSpec, routeKeyOf, type RouteCircuitBreaker } from './circuit.js'

/**
 * Install passive zero-mutation `llm/stream` telemetry probe via `DshHookGateway`.
 * Strictly preserves `dsh-llm` `deepFreeze`: reads `options.provider` / `options.model`
 * and yields every chunk untouched while recording TTFT, tok/s, and circuit health.
 */
export function attachStreamProbe(
  hooks: DshHookGateway,
  circuit: RouteCircuitBreaker,
  now: () => number,
): () => void {
  const dispose = hooks.on('llm/stream', (options, next) => {
    const provider = options.provider
    const model = options.model
    const startedAt = now()
    let ttftMs: number | undefined
    let outputTokens = 0
    let deltaChars = 0
    let finishedWithError: string | undefined

    async function* observed(): AsyncIterable<StreamChunk> {
      let settled = false
      let stream: AsyncIterable<StreamChunk>
      try {
        stream = next()
      } catch (err) {
        settled = true
        circuit.recordFailure(
          provider,
          model,
          err instanceof Error ? err.message : String(err),
          Math.max(0, now() - startedAt),
        )
        throw err
      }

      try {
        for await (const chunk of stream) {
          if (
            ttftMs === undefined
            && (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta' || chunk.type === 'tool-call-delta')
          ) {
            ttftMs = Math.max(0, now() - startedAt)
          }
          if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
            deltaChars += chunk.text.length
          } else if (chunk.type === 'usage') {
            outputTokens = Math.max(outputTokens, chunk.usage.outputTokens)
          } else if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
            finishedWithError = `${chunk.reason.failure.code}: ${chunk.reason.failure.message}`
          }
          yield chunk
        }
        const latencyMs = Math.max(0, now() - startedAt)
        settled = true
        if (finishedWithError !== undefined) {
          circuit.recordFailure(provider, model, finishedWithError, latencyMs)
        } else {
          const effectiveOut = outputTokens > 0 ? outputTokens : Math.round(deltaChars / 4)
          const tps = latencyMs > 0 && effectiveOut > 0
            ? Math.round((effectiveOut / (latencyMs / 1000)) * 100) / 100
            : undefined
          circuit.recordSuccess(provider, model, {
            ...(ttftMs !== undefined ? { ttftMs } : {}),
            ...(tps !== undefined ? { tokensPerSec: tps } : {}),
            latencyMs,
          })
        }
      } catch (err) {
        settled = true
        circuit.recordFailure(
          provider,
          model,
          err instanceof Error ? err.message : String(err),
          Math.max(0, now() - startedAt),
        )
        throw err
      } finally {
        if (!settled) {
          circuit.releaseHalfOpenProbe(provider, model)
        }
      }
    }

    return observed()
  }, {
    phase: 'telemetry',
    scope: moduleScopeId('router'),
    label: 'router:llm-stream-probe',
  })

  return () => {
    dispose()
  }
}

export async function runRouteProbes(
  ctx: Context,
  getConfig: () => DshSwarmConfig,
  circuit: RouteCircuitBreaker,
  now: () => number,
  options?: {
    readonly routeKeys?: readonly string[]
    readonly timeoutMs?: number
  },
): Promise<RouteProbeResult[]> {
  const targets: Array<{ provider: string; model: string; priority: number }> = []
  const seen = new Set<string>()
  const addTarget = (provider: string, model: string, priority: number): void => {
    if (!provider || !model) return
    const key = routeKeyOf(provider, model)
    if (seen.has(key)) return
    seen.add(key)
    targets.push({ provider, model, priority })
  }

  const providers = ctx.llm.listProviders()
  const defaultProvider = providers[0]?.id ?? 'default'

  if (options?.routeKeys && options.routeKeys.length > 0) {
    options.routeKeys.forEach((spec, idx) => {
      const parsed = parseRouteSpec(spec, defaultProvider)
      addTarget(parsed.provider, parsed.model, idx)
    })
  } else {
    const cfg = getConfig()
    if (cfg.workerModel) {
      const r = parseRouteSpec(cfg.workerModel, cfg.workerProvider ?? defaultProvider)
      addTarget(r.provider, r.model, 10)
    }
    if (cfg.boostModel) {
      const r = parseRouteSpec(cfg.boostModel, cfg.boostProvider ?? defaultProvider)
      addTarget(r.provider, r.model, 20)
    }
    for (const [i, spec] of (cfg.fallbackChain ?? []).entries()) {
      const r = parseRouteSpec(spec, defaultProvider)
      addTarget(r.provider, r.model, 30 + i)
    }
    for (const p of providers) {
      try {
        const models = await ctx.llm.listModels(p.id)
        for (const m of models.slice(0, 4)) {
          addTarget(p.id, m.id, 50)
        }
      } catch {
        // Skip failing catalog listing gracefully
      }
    }
  }

  const timeoutMs = Math.max(500, Math.min(options?.timeoutMs ?? 5_000, 30_000))
  const results: RouteProbeResult[] = []

  for (const t of targets) {
    const st = circuit.getOrCreateStats(t.provider, t.model, t.priority)
    const started = now()
    const registered = providers.some(p => p.id === t.provider)
    if (!registered) {
      const snap = circuit.recordFailure(t.provider, t.model, `Provider "${t.provider}" is not registered`, 0)
      results.push({
        routeKey: st.routeKey,
        provider: t.provider,
        model: t.model,
        ok: false,
        latencyMs: null,
        circuitState: snap.state,
        error: `Provider "${t.provider}" is not registered`,
        probedAt: now(),
      })
      continue
    }

    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        ctx.llm.resolveModelInfo(t.provider, t.model),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Probe timeout after ${timeoutMs}ms`)), timeoutMs)
          timer.unref?.()
        }),
      ])
      const latencyMs = Math.max(0, now() - started)
      const snap = circuit.recordSuccess(t.provider, t.model, { latencyMs })
      results.push({
        routeKey: st.routeKey,
        provider: t.provider,
        model: t.model,
        ok: true,
        latencyMs,
        ttftMs: snap.avgTtftMs,
        circuitState: snap.state,
        probedAt: now(),
      })
    } catch (err) {
      const latencyMs = Math.max(0, now() - started)
      const msg = err instanceof Error ? err.message : String(err)
      const snap = circuit.recordFailure(t.provider, t.model, msg, latencyMs)
      results.push({
        routeKey: st.routeKey,
        provider: t.provider,
        model: t.model,
        ok: false,
        latencyMs,
        circuitState: snap.state,
        error: msg.slice(0, 240),
        probedAt: now(),
      })
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  return results
}
