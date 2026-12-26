/**
 * Shared types and constants for the `workspace` microkernel module.
 *
 * @module dsh-swarm/modules/workspace/types
 */

import type {
  AgentEnv,
  ShadowVerifyStatus,
  WorkspaceMode,
} from '../../protocol/index.js'

export const SWARM_WORKTREE_DIR = '.dsh-swarm'
export const WORKTREES_SUBDIR = 'worktrees'
export const ROLLBACKS_SUBDIR = 'rollbacks'
export const SLOT_REGISTRY_FILE = '.wt-slots.json'
export const UNTRACKED_MANIFEST_PREFIX = '.wt-untracked-'
export const UNTRACKED_BASE_PREFIX = '.wt-base-'
export const MAX_UNTRACKED_COPY_BYTES = 2 * 1024 * 1024 // 2 MiB
export const MAX_PREVIEW_DIFF_CHARS = 64 * 1024 // 64 KiB
export const DEFAULT_MAX_SLOTS = 16
export const MAX_NODE_MODULES_DEPTH = 2
export const MAX_SYMLINK_DEPTH = 16
export const SAFE_WORKTREE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
export const SAFE_LAND_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
export const SAFE_BACKUP_FILE_RE = /^[0-9]+\.bak$/
export const SAFE_SLOT_NAME_RE = /^slot-[1-9][0-9]{0,3}$/
export const SAFE_GIT_SHA_RE = /^[0-9a-f]{40,64}$/i
export const SAFE_REPO_HASH_RE = /^[0-9a-f]{8,32}$/i

export interface ManagedWorktreeRoots {
  readonly rootCwd: string
  readonly nativeWtRoot: string | null
}

export interface SwarmWorktreeManagerOptions {
  /** Reuse fixed `slot-1..slot-N` directories on Windows to avoid rewriting `windows-acl` DACLs. */
  readonly useSlotPool?: boolean
  /** Maximum slots in the Windows slot pool (default `16`). */
  readonly maxSlots?: number
}

export interface CreateTreeOptions {
  /** Override manager-level Windows slot pool setting for this worktree. */
  readonly useSlotPool?: boolean
  /** Execution environment (`'wsl'` creates a native ext4 mirror worktree inside WSL2). */
  readonly agentEnv?: AgentEnv
  /** WSL2 distro name when `agentEnv === 'wsl'` (default `'Ubuntu-24.04'`). */
  readonly wslDistro?: string
}

export interface CreateTreeResult {
  readonly workspaceMode: WorkspaceMode
  readonly workspacePath: string
  readonly baseSha?: string
  readonly slotName?: string
  readonly agentEnv?: AgentEnv
  readonly fallbackReason?: string
}

export interface PreviewLandFileEntry {
  readonly status: 'A' | 'M' | 'D' | 'R'
  readonly path: string
  readonly ownedPathWarning?: boolean
  readonly buildArtifactWarning?: boolean
  readonly truncated?: boolean
}

export interface PreviewLandOptions {
  readonly ownedPaths?: readonly string[]
  readonly includeFiles?: readonly string[]
}

export interface PreviewLandResult {
  readonly ok: boolean
  readonly workerName: string
  readonly baseSha?: string
  readonly added: string[]
  readonly modified: string[]
  readonly deleted: string[]
  readonly files: string[]
  readonly fileEntries: PreviewLandFileEntry[]
  readonly stat: string
  readonly diff: string
  readonly truncated: boolean
  readonly hasConflict: boolean
  readonly summary: string
  readonly conflict?: string
}

export interface GetFileDiffResult {
  readonly ok: boolean
  readonly workerName: string
  readonly filePath: string
  readonly diff: string
  readonly truncated: boolean
  readonly error?: string
}

export interface LandTreeOptions {
  readonly includeFiles?: readonly string[]
  readonly landId?: string
  readonly skippedVerify?: boolean
  readonly shadowVerify?: ShadowVerifyStatus
}

export interface HasUnlandedChangesResult {
  readonly hasChanges: boolean
  readonly files: string[]
  readonly error?: string
}

export interface PruneOrphanedTreesResult {
  readonly removed: string[]
}

export interface PruneOrphanedTreesOptions {
  /** Also remove unused empty/released Windows slot-pool directories. */
  readonly destroyUnusedSlots?: boolean
}

export interface WorktreeLinkRecord {
  readonly relPath: string
  readonly target: string
  readonly type: 'junction' | 'dir'
}

export interface RollbackBundleFile {
  readonly relPath: string
  readonly existed: boolean
  readonly backupFile?: string
  readonly originalSha256?: string
  readonly landedSha256?: string
  readonly deletedByLand: boolean
  readonly mode?: number
}

export interface RollbackBundleManifest {
  readonly v: 1
  readonly landId: string
  readonly member: string
  readonly landedAt: number
  readonly files: readonly string[]
  readonly entries: readonly RollbackBundleFile[]
  readonly rolledBack: boolean
  readonly rolledBackAt?: number
  readonly wtHashes?: Readonly<Record<string, string>>
}

export interface PlannedWrite {
  readonly buf: Buffer
  readonly mode?: number
}

export interface PlannedMergeResult {
  readonly ok: true
  readonly baseSha: string
  readonly writes: Map<string, PlannedWrite>
  readonly deletes: string[]
  readonly appliedFiles: string[]
  readonly wtHashes?: Readonly<Record<string, string>>
}

export interface WslExt4WorktreeHandle {
  readonly wslWorkspacePath: string
  readonly baseSha: string
  readonly repoHash: string
  readonly distro: string
  readonly cleanRoot: string
  readonly bareRepoPath: string
  readonly createdAt: number
}

export interface UntrackedManifest {
  readonly baseSha: string
  readonly files: Record<string, string> // relPosixPath -> sha256
  readonly links?: readonly WorktreeLinkRecord[]
  readonly slotName?: string
  readonly workspacePath?: string
  readonly landedWtHashes?: Record<string, string> // relPosixPath -> wtFile sha256 (or 'DELETED') at last land
  readonly wsl?: WslExt4WorktreeHandle
}

export interface SlotRegistry {
  readonly slots: Record<string, string | null>
}

export interface GitExecResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export interface GitExecOptions {
  readonly input?: string | Buffer
  readonly env?: NodeJS.ProcessEnv
}

export interface DiffOp {
  readonly code: string
  readonly oldPath: string
  readonly newPath: string
}
