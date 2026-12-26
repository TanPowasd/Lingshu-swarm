/**
 * Mira Space Load Monitor (`modules/proc/sysload`):
 * Cross-platform CPU delta (`os.cpus()`), free/total memory, process RSS, and adaptive
 * concurrency backpressure. Emits `sysload:sampled` via `SwarmEventBus` when booted in kernel.
 *
 * @module dsh-swarm/modules/proc/sysload
 */

import { cpus, freemem, totalmem, type CpuInfo } from 'node:os'
import type { SwarmEventBus } from '../../kernel/index.js'
import type { SystemLoadPressure, SystemLoadSnapshot } from '../../protocol/index.js'

/** Minimal sink interface so `SystemLoadMonitor` stays decoupled from `telemetry-sse`. */
export interface SystemLoadSink {
  updateSystemLoad(snapshot: SystemLoadSnapshot): void
}

export interface SystemLoadMonitorOptions {
  readonly telemetry?: SystemLoadSink
  readonly events?: SwarmEventBus
  readonly getMinFreeMemMb: () => number
  readonly getConfiguredMaxWorkers: () => number
  readonly getActiveWorkers: () => number
  readonly sampleIntervalMs?: number
  readonly now?: () => number
  readonly readCpus?: () => readonly CpuInfo[]
  readonly readMemory?: () => { readonly freeBytes: number; readonly totalBytes: number; readonly rssBytes: number }
}

/** Pure cross-platform CPU utilization percentage (`0..100`) between two `os.cpus()` snapshots. */
export function computeCpuPercent(prev: readonly CpuInfo[], next: readonly CpuInfo[]): number {
  const len = Math.min(prev.length, next.length)
  if (len === 0) return 0
  let idleDelta = 0
  let totalDelta = 0
  for (let i = 0; i < len; i += 1) {
    const a = prev[i].times
    const b = next[i].times
    const aTotal = a.user + a.nice + a.sys + a.idle + a.irq
    const bTotal = b.user + b.nice + b.sys + b.idle + b.irq
    const diffTotal = bTotal - aTotal
    const diffIdle = b.idle - a.idle
    if (diffTotal > 0) {
      totalDelta += diffTotal
      idleDelta += Math.max(0, diffIdle)
    }
  }
  if (totalDelta <= 0) return 0
  const busy = Math.max(0, Math.min(1, 1 - idleDelta / totalDelta))
  return Math.round(busy * 1000) / 10
}

const DEFAULT_SAMPLE_INTERVAL_MS = 5_000
const ELEVATED_CPU_PCT = 80
const CRITICAL_CPU_PCT = 95

export class SystemLoadMonitor {
  private readonly sampleIntervalMs: number
  private readonly now: () => number
  private readonly readCpus: () => readonly CpuInfo[]
  private readonly readMemory: () => { readonly freeBytes: number; readonly totalBytes: number; readonly rssBytes: number }
  private telemetry?: SystemLoadSink
  private events?: SwarmEventBus
  private timer: ReturnType<typeof setInterval> | null = null
  private prevCpus: readonly CpuInfo[] | null = null
  private latest: SystemLoadSnapshot | null = null
  private activeSwarms = 0

  constructor(private readonly options: SystemLoadMonitorOptions) {
    this.telemetry = options.telemetry
    this.events = options.events
    this.sampleIntervalMs = Math.max(1_000, Math.trunc(options.sampleIntervalMs ?? DEFAULT_SAMPLE_INTERVAL_MS))
    this.now = options.now ?? (() => Date.now())
    this.readCpus = options.readCpus ?? (() => cpus())
    this.readMemory = options.readMemory ?? (() => ({
      freeBytes: freemem(),
      totalBytes: totalmem(),
      rssBytes: process.memoryUsage().rss,
    }))
  }

  /** Legacy late-bind helper kept for standalone callers outside `SwarmKernel`. */
  attachTelemetry(telemetry: SystemLoadSink): void {
    this.telemetry = telemetry
    if (this.latest !== null) {
      telemetry.updateSystemLoad(this.latest)
    }
  }

  /** Acquire one active-swarm sampling lease (starts timer on `0 -> 1`). */
  acquire(): void {
    this.activeSwarms += 1
    if (this.activeSwarms === 1) this.start()
  }

  /** Release one active-swarm sampling lease (stops timer on `1 -> 0`). */
  release(): void {
    this.activeSwarms = Math.max(0, this.activeSwarms - 1)
    if (this.activeSwarms === 0) this.stop()
  }

  /** Start periodic sampling (idempotent). */
  start(): void {
    if (this.timer !== null) return
    this.prevCpus = this.readCpus()
    this.sampleNow()
    this.timer = setInterval(() => { this.sampleNow() }, this.sampleIntervalMs)
    this.timer.unref?.()
  }

  /** Stop periodic sampling cleanly. */
  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.prevCpus = null
  }

  /** Take one immediate cross-platform sample and publish via EventBus + optional sink. */
  sampleNow(): SystemLoadSnapshot {
    const nextCpus = this.readCpus()
    const cpuPercent = this.prevCpus !== null ? computeCpuPercent(this.prevCpus, nextCpus) : 0
    this.prevCpus = nextCpus

    const mem = this.readMemory()
    const totalMemMb = Math.max(1, Math.round(mem.totalBytes / (1024 * 1024)))
    const freeMemMb = Math.max(0, Math.round(mem.freeBytes / (1024 * 1024)))
    const rssMb = Math.max(0, Math.round(mem.rssBytes / (1024 * 1024)))
    const memUsedPercent = Math.max(0, Math.min(100, Math.round(((totalMemMb - freeMemMb) / totalMemMb) * 1000) / 10))

    const minFreeMemMb = Math.max(0, this.options.getMinFreeMemMb())
    const configuredMaxWorkers = Math.max(1, Math.trunc(this.options.getConfiguredMaxWorkers()))
    const activeWorkers = Math.max(0, Math.trunc(this.options.getActiveWorkers()))

    let pressure: SystemLoadPressure = 'normal'
    if (freeMemMb < minFreeMemMb || cpuPercent >= CRITICAL_CPU_PCT) pressure = 'critical'
    else if (freeMemMb < Math.round(minFreeMemMb * 1.5) || cpuPercent >= ELEVATED_CPU_PCT) pressure = 'elevated'

    const throttled = freeMemMb < minFreeMemMb || pressure === 'critical'
    const recommendedMaxWorkers = pressure === 'critical'
      ? 1
      : (pressure === 'elevated' ? Math.max(1, Math.floor(configuredMaxWorkers / 2)) : configuredMaxWorkers)

    const snapshot: SystemLoadSnapshot = {
      cpuPercent, freeMemMb, totalMemMb, memUsedPercent, rssMb,
      activeWorkers, configuredMaxWorkers, recommendedMaxWorkers,
      throttled, pressure, sampledAt: this.now(),
    }

    this.latest = snapshot
    this.telemetry?.updateSystemLoad(snapshot)
    this.events?.emit('sysload:sampled', { snapshot, ts: snapshot.sampledAt })
    return snapshot
  }

  /** Return `true` when free memory is below threshold or system pressure is `'critical'`. */
  shouldBackpressure(): boolean {
    return (this.latest ?? this.sampleNow()).throttled
  }

  /** Read the most recent snapshot (`null` before first sample). */
  getLatest(): SystemLoadSnapshot | null {
    return this.latest ? { ...this.latest } : null
  }

  /** Dispose sampling timer and release references cleanly. */
  dispose(): void {
    this.stop()
    this.activeSwarms = 0
  }
}
