/**
 * Atomic cross-session multi-provider token & cost ledger persistence.
 *
 * @module dsh-swarm/modules/router/ledger
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ProviderLedgerEntry } from '../../protocol/index.js'

export class ProviderLedgerStore {
  private readonly ledger = new Map<string, ProviderLedgerEntry>()

  constructor(private readonly ledgerPath?: string) {
    this.load()
  }

  record(entry: ProviderLedgerEntry): void {
    const prev = this.ledger.get(entry.routeKey)
    if (prev === undefined) {
      this.ledger.set(entry.routeKey, { ...entry })
    } else {
      this.ledger.set(entry.routeKey, {
        ...prev,
        requests: prev.requests + entry.requests,
        inputTokens: prev.inputTokens + entry.inputTokens,
        cachedInputTokens: prev.cachedInputTokens + entry.cachedInputTokens,
        outputTokens: prev.outputTokens + entry.outputTokens,
        reasoningTokens: prev.reasoningTokens + entry.reasoningTokens,
        estimatedCostUsd: prev.estimatedCostUsd + entry.estimatedCostUsd,
        ...(entry.agentRuntime ? { agentRuntime: entry.agentRuntime } : {}),
      })
    }
    this.persist()
  }

  summarize(liveEntries: readonly ProviderLedgerEntry[] = []): ProviderLedgerEntry[] {
    const merged = new Map<string, ProviderLedgerEntry>()
    for (const [k, v] of this.ledger.entries()) merged.set(k, { ...v })
    for (const live of liveEntries) {
      const prev = merged.get(live.routeKey)
      if (prev === undefined) {
        merged.set(live.routeKey, { ...live })
      } else {
        merged.set(live.routeKey, {
          ...prev,
          requests: Math.max(prev.requests, live.requests),
          inputTokens: Math.max(prev.inputTokens, live.inputTokens),
          cachedInputTokens: Math.max(prev.cachedInputTokens, live.cachedInputTokens),
          outputTokens: Math.max(prev.outputTokens, live.outputTokens),
          reasoningTokens: Math.max(prev.reasoningTokens, live.reasoningTokens),
          estimatedCostUsd: Math.max(prev.estimatedCostUsd, live.estimatedCostUsd),
        })
      }
    }
    return [...merged.values()].sort(
      (a, b) => b.estimatedCostUsd - a.estimatedCostUsd || a.routeKey.localeCompare(b.routeKey),
    )
  }

  private load(): void {
    if (!this.ledgerPath || !existsSync(this.ledgerPath)) return
    try {
      const raw = readFileSync(this.ledgerPath, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return
      for (const item of parsed) {
        if (typeof item !== 'object' || item === null) continue
        const obj = item as Partial<ProviderLedgerEntry>
        if (typeof obj.routeKey === 'string' && typeof obj.provider === 'string' && typeof obj.model === 'string') {
          this.ledger.set(obj.routeKey, {
            routeKey: obj.routeKey,
            provider: obj.provider,
            model: obj.model,
            requests: Math.max(0, Math.trunc(obj.requests ?? 0)),
            inputTokens: Math.max(0, Math.trunc(obj.inputTokens ?? 0)),
            cachedInputTokens: Math.max(0, Math.trunc(obj.cachedInputTokens ?? 0)),
            outputTokens: Math.max(0, Math.trunc(obj.outputTokens ?? 0)),
            reasoningTokens: Math.max(0, Math.trunc(obj.reasoningTokens ?? 0)),
            estimatedCostUsd: Math.max(0, Number(obj.estimatedCostUsd ?? 0)),
            ...(typeof obj.agentRuntime === 'string' ? { agentRuntime: obj.agentRuntime } : {}),
          })
        }
      }
    } catch {
      // Ignore corrupt optional ledger cache gracefully
    }
  }

  private persist(): void {
    if (!this.ledgerPath) return
    try {
      mkdirSync(dirname(this.ledgerPath), { recursive: true })
      const tmp = `${this.ledgerPath}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify([...this.ledger.values()], null, 2), 'utf8')
      renameSync(tmp, this.ledgerPath)
    } catch {
      // Non-fatal optional ledger write
    }
  }
}
