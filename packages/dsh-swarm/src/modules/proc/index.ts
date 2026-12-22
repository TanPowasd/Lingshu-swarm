/**
 * `proc` microkernel module — single canonical exit for OS subprocess primitives:
 * `pwsh 7`, `wsl.exe`, `taskkill`, `SAFE_WSL_DISTRO_RE`, `scrubVerifyEnv`/`scrubExternalEnv`,
 * shell-free `.cmd` unwrapping, bounded line streaming, output pruning, and `SystemLoadMonitor`.
 *
 * @module dsh-swarm/modules/proc
 */

import { createServiceToken, type SwarmModule } from '../../kernel/index.js'
import { execDualEngineCommand, killChildProcessTree, killProcessTree, resolveWin32Command } from './exec.js'
import { smartPruneCommandOutput } from './prune.js'
import { buildPwsh7CommandArgs, findBundledPwsh7, probePwshEnvironment } from './pwsh.js'
import { SystemLoadMonitor } from './sysload.js'
import { buildWslInvocation, probeWslEnvironment, runWslBash } from './wsl.js'

export * from './distro.js'
export * from './env.js'
export * from './prune.js'
export * from './pwsh.js'
export * from './wsl.js'
export * from './exec.js'
export * from './sysload.js'

export interface ProcShellService {
  readonly probePwshEnvironment: typeof probePwshEnvironment
  readonly findBundledPwsh7: typeof findBundledPwsh7
  readonly buildPwsh7CommandArgs: typeof buildPwsh7CommandArgs
  readonly execDualEngineCommand: typeof execDualEngineCommand
  readonly smartPruneCommandOutput: typeof smartPruneCommandOutput
  readonly resolveWin32Command: typeof resolveWin32Command
  readonly killProcessTree: typeof killProcessTree
  readonly killChildProcessTree: typeof killChildProcessTree
}

export interface ProcWslService {
  readonly probeWslEnvironment: typeof probeWslEnvironment
  readonly buildWslInvocation: typeof buildWslInvocation
  readonly runWslBash: typeof runWslBash
}

export const PROC_SHELL_TOKEN = createServiceToken<ProcShellService>('swarm.proc.shell')
export const PROC_WSL_TOKEN = createServiceToken<ProcWslService>('swarm.proc.wsl')
export const PROC_SYSLOAD_TOKEN = createServiceToken<SystemLoadMonitor>('swarm.proc.sysload')

export interface CreateProcModuleOptions {
  readonly getActiveWorkers?: () => number
}

/** Create the L0 `proc` microkernel module (`dependsOn: []`). */
export function createProcModule(options: CreateProcModuleOptions = {}): SwarmModule {
  return {
    id: 'proc',
    description: 'Single-exit OS primitives (pwsh7, wsl.exe, taskkill, env scrub, output pruner, sysload)',
    setup(kctx) {
      kctx.provide(PROC_SHELL_TOKEN, {
        probePwshEnvironment,
        findBundledPwsh7,
        buildPwsh7CommandArgs,
        execDualEngineCommand,
        smartPruneCommandOutput,
        resolveWin32Command,
        killProcessTree,
        killChildProcessTree,
      })
      kctx.provide(PROC_WSL_TOKEN, {
        probeWslEnvironment,
        buildWslInvocation,
        runWslBash,
      })
      const loadMonitor = new SystemLoadMonitor({
        events: kctx.events,
        getMinFreeMemMb: () => kctx.getConfig().minFreeMemMb,
        getConfiguredMaxWorkers: () => kctx.getConfig().maxActiveWorkers,
        getActiveWorkers: options.getActiveWorkers ?? (() => 0),
      })
      kctx.provide(PROC_SYSLOAD_TOKEN, loadMonitor)
      kctx.onDispose(() => loadMonitor.dispose())
    },
  }
}
