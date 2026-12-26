/** Historical dsh-swarm exports remain available at the package root. */
export * from '../../protocol.js'
export * from '../../modules/store-board/index.js'
export * from '../../modules/telemetry-sse/index.js'
export * from '../../modules/human-loop/index.js'
export * from '../../modules/auto-dispatch/index.js'
export * from '../../modules/shadow-verify/index.js'
export * from '../../modules/router/index.js'
export * from '../../modules/prompt/index.js'
export {
  SwarmSessionManager, createSwarmDispatchMessage, listAvailableModels, trimToBalancedTurnBoundary,
} from '../../modules/orchestrator/index.js'
export {
  SwarmWorktreeManager, installOwnedPathsGuard, canonicalizeTargetPath, extractApplyPatchPaths,
  resolveManagedWorktreeRoots, resolveWorktreesBaseDir, withRepoLock, listRollbackEntries, readRollbackEntry,
  buildTarArchive, extractTarArchiveToDir, createWslExt4Worktree, previewWslExt4Diff,
  getWslExt4FileDiff, exportWslExt4ChangesToStaging, removeWslExt4Worktree,
  type CreateTreeOptions, type CreateTreeResult, type GetFileDiffResult, type HasUnlandedChangesResult,
  type LandTreeOptions, type ManagedWorktreeRoots, type PreviewLandFileEntry, type PreviewLandOptions,
  type PreviewLandResult, type PruneOrphanedTreesOptions, type PruneOrphanedTreesResult,
  type WslExt4WorktreeHandle, type CreateWslExt4WorktreeParams, type CreateWslExt4WorktreeResult,
} from '../../modules/workspace/index.js'
export {
  ExternalCliWorkerRunner, probeAvailableAgents, scrubExternalEnv, buildCliCommand,
  parseCliStreamEvent, snapshotDirtyFiles, formatRuntimeEnvLabel,
  killProcessTree as killExternalCliProcessTree,
  type CliCommandPlan, type ParsedStreamEvent, type ExternalWorkerTurnInput,
  type ExternalWorkerTurnResult, type ProbeAgentsOptions,
} from '../../modules/runners/index.js'
export {
  SystemLoadMonitor, computeCpuPercent, probePwshEnvironment, findBundledPwsh7,
  buildPwsh7CommandArgs, normalizePwsh7QuotedCommand, smartPruneCommandOutput, execDualEngineCommand,
  probeWslEnvironment, isWslPlatform, windowsPathToWslPath, wslPathToWindowsPath,
  type SystemLoadMonitorOptions, type ShellEngine, type ProbePwshOptions, type BuildPwsh7ArgsOptions,
  type SmartPruneOptions, type SmartPruneResult, type ExecDualEngineOptions,
  type ExecDualEngineResult, type ProbeWslOptions,
} from '../../modules/proc/index.js'
export {
  Config, readVolatile, parseHandoffInput, renderChineseStatus, renderMarkdownExport,
  registerSwarmTools, compileArchitectureLessonsSection,
  type MaybeVolatile, type VolatileConfig, type ParsedHandoffInput,
} from '../../adapter/index.js'
