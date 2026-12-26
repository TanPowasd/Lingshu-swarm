/**
 * `workspace` microkernel module — Git worktree isolation, WSL2 ext4 mirror protocol,
 * Windows reusable slot pools, platform-compatible `node_modules` linking, transactional
 * landing with atomic rollback bundles, and non-Git `ownedPaths` write-scope guard.
 *
 * @module dsh-swarm/modules/workspace
 */

import { createServiceToken, type SwarmModule } from '../../kernel/index.js'
import { SwarmWorktreeManager } from './manager.js'
import type { SwarmWorktreeManagerOptions } from './types.js'

export type {
  ManagedWorktreeRoots,
  SwarmWorktreeManagerOptions,
  CreateTreeOptions,
  CreateTreeResult,
  PreviewLandFileEntry,
  PreviewLandOptions,
  PreviewLandResult,
  GetFileDiffResult,
  LandTreeOptions,
  HasUnlandedChangesResult,
  PruneOrphanedTreesResult,
  PruneOrphanedTreesOptions,
  WorktreeLinkRecord,
  RollbackBundleFile,
  RollbackBundleManifest,
  PlannedWrite,
  PlannedMergeResult,
  WslExt4WorktreeHandle,
} from './types.js'
export {
  resolveManagedWorktreeRoots,
  resolveWorktreesBaseDir,
  withRepoLock,
  normalizeRepoRelativePath,
} from './lock.js'
export { listRollbackEntries, readRollbackEntry } from './manifest.js'
export { isNodeModulesPlatformCompatible, linkCompatibleNodeModules, unlinkAllWorktreeLinks } from './node-modules.js'
export { runGit, ensureGitExclude, snapshotTrackedWorkingTree, copySmallUntrackedFiles } from './git-local.js'
export { buildTarArchive, extractTarArchiveToDir } from './tar.js'
export {
  createWslExt4Worktree,
  previewWslExt4Diff,
  getWslExt4FileDiff,
  exportWslExt4ChangesToStaging,
  removeWslExt4Worktree,
  type CreateWslExt4WorktreeParams,
  type CreateWslExt4WorktreeResult,
  type WslDiffFileEntry,
  type WslPreviewDiffParams,
  type WslPreviewDiffResult,
  type WslGetFileDiffParams,
  type WslGetFileDiffResult,
  type WslExportChangesParams,
  type WslExportOp,
  type WslExportChangesResult,
  type RemoveWslExt4WorktreeParams,
} from './git-wsl.js'
export { canonicalizeTargetPath, extractApplyPatchPaths, installOwnedPathsGuard } from './guard.js'
export { SwarmWorktreeManager, type WorkspaceManagerConfig, type LandEventMeta } from './manager.js'

export const WORKSPACE_TOKEN = createServiceToken<SwarmWorktreeManager>('swarm.workspace')

/** Create the L1 `workspace` microkernel module (`dependsOn: ['proc']`). */
export function createWorkspaceModule(options: SwarmWorktreeManagerOptions = {}): SwarmModule {
  return {
    id: 'workspace',
    dependsOn: ['proc'],
    description: 'Git worktree lifecycle, WSL2 ext4 mirror, 3-way merge, transactional rollback & ownedPaths guard',
    setup(kctx) {
      const manager = new SwarmWorktreeManager({ ...options, events: kctx.events })
      kctx.provide(WORKSPACE_TOKEN, manager)
    },
  }
}
