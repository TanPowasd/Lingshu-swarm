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
import type {
  AgentRuntimeInfo,
  DshSwarmConfig,
  PwshEnvironmentStatus,
  WslEnvironmentStatus,
} from '../protocol/index.js'

export interface EnvironmentSnapshot {
  readonly agents: readonly AgentRuntimeInfo[]
  readonly wsl: WslEnvironmentStatus
  readonly pwsh: PwshEnvironmentStatus
  readonly hasProbed: boolean
}

export class EnvironmentProbeCache {
  private cache: EnvironmentSnapshot
  private inFlight: Promise<EnvironmentSnapshot> | null = null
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

    const run = (async () => {
      const [agents, wsl, pwsh] = await Promise.all([
        probeAvailableAgents({ wslEnabled, wslDistro: cfg.wslDistro, forceRefresh }),
        this.wsl.probeWslEnvironment(cfg.wslDistro, { enabled: wslEnabled, forceRefresh }),
        this.shell.probePwshEnvironment(cfg.pwsh7Path, { requirePwsh7: cfg.requirePwsh7, forceRefresh }),
      ])
      if (!this.disposed) {
        this.cache = { agents, wsl, pwsh, hasProbed: true }
      }
      return this.cache
    })()

    if (options?.includeWsl === undefined) {
      this.inFlight = run.finally(() => {
        if (this.inFlight === run) this.inFlight = null
      })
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
