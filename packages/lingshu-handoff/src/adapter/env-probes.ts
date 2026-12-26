/**
 * Non-blocking cached runtime environment probes (`agents`, `wsl`, `pwsh7`).
 *
 * Avoids blocking Cordis plugin boot while exposing synchronous `getCachedAgents()`
 * (`undefined` until initial probe completes so `wsl:*` isn't falsely rejected early).
 *
 * @module dsh-swarm/adapter/env-probes
 */

import type { ProcShellService, ProcWslService } from '../modules/proc/index.js'
import { probeAvailableAgents } from '../modules/runners/index.js'
import {
  DEFAULT_SWARM_CONFIG,
  type AgentEnv,
  type AgentRuntimeInfo,
  type DshSwarmConfig,
  type PwshEnvironmentStatus,
  type WslEnvironmentStatus,
} from '../protocol/index.js'

/** Resolve the effective default execution base (`'wsl' | 'host'`) from config + WSL readiness. */
export function computeEffectiveDefaultEnv(
  cfg: Pick<DshSwarmConfig, 'wslEnabled' | 'defaultAgentEnv'>,
  wsl: Pick<WslEnvironmentStatus, 'available' | 'isolatedEnvReady'>,
): AgentEnv {
  if (process.platform !== 'win32') return 'host'
  const pref = cfg.defaultAgentEnv ?? DEFAULT_SWARM_CONFIG.defaultAgentEnv
  if (cfg.wslEnabled === false || pref === 'host') return 'host'
  return wsl.available && wsl.isolatedEnvReady ? 'wsl' : 'host'
}

/**
 * Determine whether the current root session satisfies the host safety gates for
 * automatic WSL2 default selection (excludes mock/test unit harnesses when `defaultAgentEnv === 'auto'`).
 */
export function isDefaultWslAllowedByHost(
  cfg: Pick<DshSwarmConfig, 'wslEnabled' | 'defaultAgentEnv'>,
  rootAgent: {
    readonly model: { current(): { provider: string } | undefined }
    readonly ctx: { get(name: string): unknown }
  },
): boolean {
  if (process.platform !== 'win32' || cfg.wslEnabled === false) return false
  const pref = cfg.defaultAgentEnv ?? DEFAULT_SWARM_CONFIG.defaultAgentEnv
  if (pref === 'host') return false
  if (pref === 'wsl') return true
  const rootProv = rootAgent.model.current()?.provider?.toLowerCase()
  const isMockRoot = rootProv === 'mock' || rootProv === 'test'
  const hasShell = (rootAgent.ctx as { get(name: string): unknown }).get('shell') !== undefined
  return !isMockRoot && hasShell
}

export interface EnvironmentSnapshot {
  readonly agents: readonly AgentRuntimeInfo[]
  readonly wsl: WslEnvironmentStatus
  readonly pwsh: PwshEnvironmentStatus
  readonly hasProbed: boolean
}

export class EnvironmentProbeCache {
  private cache: EnvironmentSnapshot
  private inFlight: Promise<EnvironmentSnapshot> | null = null
  private wslInFlight: Promise<WslEnvironmentStatus> | null = null
  private wslProbed = false
  private disposed = false

  constructor(
    private readonly getConfig: () => DshSwarmConfig,
    private readonly shell: ProcShellService,
    private readonly wsl: ProcWslService,
  ) {
    const initialCfg = getConfig()
    const now = Date.now()
    this.cache = {
      agents: [
        {
          id: 'dsh',
          kind: 'dsh',
          env: 'host',
          displayName: 'DSH 原生',
          available: true,
          supportsResume: true,
          supportsReadOnly: true,
          supportsStreaming: true,
          probedAt: now,
        },
      ],
      wsl: {
        platform: process.platform === 'win32' || process.platform === 'linux' || process.platform === 'darwin'
          ? process.platform
          : 'other',
        inWsl: false,
        enabled: initialCfg.wslEnabled,
        available: false,
        distro: initialCfg.wslDistro,
        isolatedEnvReady: false,
        checkedAt: now,
      },
      pwsh: {
        required: initialCfg.requirePwsh7 && process.platform === 'win32',
        available: false,
        bundled: false,
        utf8Locked: true,
        fallbackBlocked: initialCfg.requirePwsh7,
        shadowEngine: process.platform === 'win32' ? 'pwsh7' : 'posix-sh',
        checkedAt: now,
      },
      hasProbed: false,
    }
  }

  /** Return `undefined` until the first startup probe finishes so early spawns are never false-rejected. */
  getCachedAgents(): readonly AgentRuntimeInfo[] | undefined {
    return this.cache.hasProbed ? this.cache.agents : undefined
  }

  /** Return the effective default execution environment (`'wsl'` when probed ready on Windows, else `'host'`). */
  getEffectiveDefaultEnv(): AgentEnv {
    if (!this.wslProbed && !this.cache.hasProbed) return 'host'
    return computeEffectiveDefaultEnv(this.getConfig(), this.cache.wsl)
  }

  /** Return the cached WSL environment status (undefined before first probe finishes). */
  getCachedWslStatus(): WslEnvironmentStatus | undefined {
    return this.wslProbed || this.cache.hasProbed ? this.cache.wsl : undefined
  }

  private probeWslSingleFlight(
    wslDistro: string,
    wslEnabled: boolean,
    forceRefresh: boolean,
  ): Promise<WslEnvironmentStatus> {
    if (!forceRefresh && this.wslInFlight !== null) {
      return this.wslInFlight
    }
    const p = this.wsl.probeWslEnvironment(wslDistro, { enabled: wslEnabled, forceRefresh })
      .then((wsl) => {
        if (!this.disposed) {
          this.cache = { ...this.cache, wsl }
          this.wslProbed = true
        }
        return wsl
      })
      .finally(() => {
        if (this.wslInFlight === p) this.wslInFlight = null
      })
    this.wslInFlight = p
    return p
  }

  /**
   * Single-flight await for the initial WSL2 environment probe (`wslProbed === true`)
   * decoupled from slow heterogeneous CLI agent probing, with 12s cold-start ceiling.
   * Clears `wslInFlight` on failure so subsequent callers can retry cleanly.
   */
  async waitForInitialWslProbe(timeoutMs = 12_000): Promise<WslEnvironmentStatus> {
    if (this.wslProbed || this.cache.hasProbed) return this.cache.wsl
    const cfg = this.getConfig()
    const pending = this.probeWslSingleFlight(cfg.wslDistro, cfg.wslEnabled, false)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const outcome = await Promise.race([
        pending.then(
          wsl => ({ kind: 'ok' as const, wsl }),
          err => ({ kind: 'err' as const, err }),
        ),
        new Promise<{ kind: 'timeout' }>((resolve) => {
          timer = setTimeout(() => resolve({ kind: 'timeout' }), Math.max(100, timeoutMs))
          timer.unref?.()
        }),
      ])
      if (outcome.kind === 'ok') return outcome.wsl
      if (outcome.kind === 'err') {
        const msg = outcome.err instanceof Error ? outcome.err.message : String(outcome.err)
        return { ...this.cache.wsl, error: msg }
      }
      if (this.wslProbed || this.cache.hasProbed) return this.cache.wsl
      return {
        ...this.cache.wsl,
        error: this.cache.wsl.error ?? `WSL2 初始化探测超时 (${timeoutMs}ms)`,
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  async refresh(options?: { readonly forceRefresh?: boolean; readonly includeWsl?: boolean }): Promise<EnvironmentSnapshot> {
    const forceRefresh = options?.forceRefresh === true
    if (!forceRefresh && this.cache.hasProbed && options?.includeWsl === undefined) {
      return this.cache
    }
    if (!forceRefresh && this.inFlight !== null && options?.includeWsl === undefined) {
      return this.inFlight
    }
    const cfg = this.getConfig()
    const wslEnabled = options?.includeWsl !== undefined
      ? (options.includeWsl && cfg.wslEnabled)
      : cfg.wslEnabled

    const wslPromise = this.probeWslSingleFlight(cfg.wslDistro, wslEnabled, forceRefresh)

    const run = (async () => {
      const [agents, wsl, pwsh] = await Promise.all([
        probeAvailableAgents({ wslEnabled, wslDistro: cfg.wslDistro, forceRefresh }),
        wslPromise,
        this.shell.probePwshEnvironment(cfg.pwsh7Path, { requirePwsh7: cfg.requirePwsh7, forceRefresh }),
      ])
      if (!this.disposed) {
        this.cache = { agents, wsl, pwsh, hasProbed: true }
        this.wslProbed = true
      }
      return this.cache
    })()

    if (options?.includeWsl === undefined) {
      const tracked = run.finally(() => {
        if (this.inFlight === tracked) this.inFlight = null
      })
      this.inFlight = tracked
      return tracked
    }
    return run
  }

  warmUp(): void {
    void this.refresh().catch(() => {})
  }

  dispose(): void {
    this.disposed = true
  }
}
