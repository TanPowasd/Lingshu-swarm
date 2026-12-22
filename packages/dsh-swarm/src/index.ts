/**
 * `dsh-swarm` Cordis Host plugin entry (`name = 'dsh-swarm'`).
 *
 * Pure microkernel assembly: composes all 11 modular `SwarmModule` units on `SwarmKernel`,
 * boots them in topological dependency order, and binds plugin disposal.
 *
 * @module dsh-swarm
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-goal'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-questions'
import {
  createApiAdaptersModule,
  createConfigReader,
  type Config,
  type VolatileConfig,
} from './adapter/index.js'
import { SwarmKernel } from './kernel/index.js'
import { createAutoDispatchModule } from './modules/auto-dispatch/index.js'
import { createHumanLoopModule } from './modules/human-loop/index.js'
import {
  ORCHESTRATOR_TOKEN,
  createOrchestratorModule,
  type WorkerHooks,
} from './modules/orchestrator/index.js'
import { createProcModule } from './modules/proc/index.js'
import { createPromptModule } from './modules/prompt/index.js'
import { createRouterModule } from './modules/router/index.js'
import { createRunnersModule } from './modules/runners/index.js'
import { createShadowVerifyModule } from './modules/shadow-verify/index.js'
import { createStoreBoardModule } from './modules/store-board/index.js'
import { createTelemetrySseModule } from './modules/telemetry-sse/index.js'
import { createWorkspaceModule } from './modules/workspace/index.js'
import { PLUGIN_NAME } from './protocol.js'

export * from './protocol.js'
export * from './modules/store-board/index.js'
export * from './modules/telemetry-sse/index.js'
export * from './modules/human-loop/index.js'
export * from './modules/auto-dispatch/index.js'
export * from './modules/shadow-verify/index.js'
export * from './modules/router/index.js'
export * from './modules/prompt/index.js'
export {
  SwarmSessionManager, createSwarmDispatchMessage, listAvailableModels, trimToBalancedTurnBoundary,
} from './modules/orchestrator/index.js'
export {
  SwarmWorktreeManager, installOwnedPathsGuard, canonicalizeTargetPath, extractApplyPatchPaths,
  resolveManagedWorktreeRoots, resolveWorktreesBaseDir, withRepoLock, listRollbackEntries, readRollbackEntry,
  buildTarArchive, extractTarArchiveToDir, createWslExt4Worktree, previewWslExt4Diff,
  getWslExt4FileDiff, exportWslExt4ChangesToStaging, removeWslExt4Worktree,
  type CreateTreeOptions, type CreateTreeResult, type GetFileDiffResult, type HasUnlandedChangesResult,
  type LandTreeOptions, type ManagedWorktreeRoots, type PreviewLandFileEntry, type PreviewLandOptions,
  type PreviewLandResult, type PruneOrphanedTreesOptions, type PruneOrphanedTreesResult,
  type WslExt4WorktreeHandle, type CreateWslExt4WorktreeParams, type CreateWslExt4WorktreeResult,
} from './modules/workspace/index.js'
export {
  ExternalCliWorkerRunner, probeAvailableAgents, scrubExternalEnv, buildCliCommand,
  parseCliStreamEvent, snapshotDirtyFiles, formatRuntimeEnvLabel,
  killProcessTree as killExternalCliProcessTree,
  type CliCommandPlan, type ParsedStreamEvent, type ExternalWorkerTurnInput,
  type ExternalWorkerTurnResult, type ProbeAgentsOptions,
} from './modules/runners/index.js'
export {
  SystemLoadMonitor, computeCpuPercent, probePwshEnvironment, findBundledPwsh7,
  buildPwsh7CommandArgs, normalizePwsh7QuotedCommand, smartPruneCommandOutput, execDualEngineCommand,
  probeWslEnvironment, isWslPlatform, windowsPathToWslPath, wslPathToWindowsPath,
  type SystemLoadMonitorOptions, type ShellEngine, type ProbePwshOptions, type BuildPwsh7ArgsOptions,
  type SmartPruneOptions, type SmartPruneResult, type ExecDualEngineOptions,
  type ExecDualEngineResult, type ProbeWslOptions,
} from './modules/proc/index.js'
export {
  Config, readVolatile, parseHandoffInput, renderChineseStatus, renderMarkdownExport,
  registerSwarmTools, compileArchitectureLessonsSection,
  type MaybeVolatile, type VolatileConfig, type ParsedHandoffInput,
} from './adapter/index.js'

export const name = PLUGIN_NAME

export const inject = [
  'agents',
  'commands',
  'llm',
  'sessions',
  'sessionProjections',
  'systemPrompt',
  'tools',
] as const

export async function apply(ctx: Context, rawConfig: Partial<Config> | Partial<VolatileConfig> = {}): Promise<void> {
  const getConfig = createConfigReader(rawConfig)
  const kernel = new SwarmKernel({ ctx, getConfig })

  let liveWorkerHooks: WorkerHooks | undefined
  let resolveActiveWorkers = (): number => 0
  const workerHooksBridge: WorkerHooks = {
    setupWorker: (wCtx, wAgent, info) => liveWorkerHooks?.setupWorker?.(wCtx, wAgent, info),
    onWorkerIdle: (sid, member, agent) => { liveWorkerHooks?.onWorkerIdle?.(sid, member, agent) },
    onWorkerError: (sid, member, err) => { liveWorkerHooks?.onWorkerError?.(sid, member, err) },
    onInitialBriefDelivered: (sid, seq) => { liveWorkerHooks?.onInitialBriefDelivered?.(sid, seq) },
    onBudgetAlert: (root, kind, pct) => liveWorkerHooks?.onBudgetAlert?.(root, kind, pct),
    onExternalTurnComplete: (root, member, res) => liveWorkerHooks?.onExternalTurnComplete?.(root, member, res),
  }

  kernel
    .use(createProcModule({ getActiveWorkers: () => resolveActiveWorkers() }))
    .use(createPromptModule())
    .use(createStoreBoardModule())
    .use(createRouterModule())
    .use(createWorkspaceModule())
    .use(createRunnersModule())
    .use(createTelemetrySseModule())
    .use(createShadowVerifyModule())
    .use(createHumanLoopModule())
    .use(createAutoDispatchModule())
    .use(createOrchestratorModule({ hooks: workerHooksBridge }))
    .use(createApiAdaptersModule({ bindWorkerHooks: (h) => { liveWorkerHooks = h } }))

  await kernel.boot()
  const orchestrator = kernel.require(ORCHESTRATOR_TOKEN)
  resolveActiveWorkers = () => orchestrator.getActiveWorkerCount()

  ctx.effect(() => async () => {
    await kernel.dispose()
  })
}
