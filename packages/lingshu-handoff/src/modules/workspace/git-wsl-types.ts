/**
 * Public parameter and result interfaces for the WSL2 ext4 worktree mirror protocol.
 *
 * @module dsh-swarm/modules/workspace/git-wsl-types
 */

import type { WslExt4WorktreeHandle } from './types.js'

export type { WslExt4WorktreeHandle }

export interface CreateWslExt4WorktreeParams {
  readonly rootCwd: string
  readonly workerName: string
  readonly distro?: string
  readonly baseSha?: string
  readonly untrackedFiles?: readonly { readonly relPosix: string; readonly buf: Buffer; readonly mode?: number }[]
}

export interface CreateWslExt4WorktreeResult {
  readonly handle: WslExt4WorktreeHandle
  readonly copiedFiles: Record<string, string>
}

export interface WslDiffFileEntry {
  readonly status: 'A' | 'M' | 'D' | 'R'
  readonly path: string
  readonly ownedPathWarning?: boolean
  readonly buildArtifactWarning?: boolean
  readonly truncated?: boolean
}

export interface WslPreviewDiffParams {
  readonly distro?: string
  readonly wslWorkspacePath: string
  readonly workerName: string
  readonly baseSha: string
  readonly ownedPaths?: readonly string[]
  readonly includeFiles?: readonly string[]
  readonly copiedFiles?: Readonly<Record<string, string>>
}

export interface WslPreviewDiffResult {
  readonly ok: boolean
  readonly workerName: string
  readonly baseSha?: string
  readonly added: string[]
  readonly modified: string[]
  readonly deleted: string[]
  readonly files: string[]
  readonly fileEntries: WslDiffFileEntry[]
  readonly stat: string
  readonly diff: string
  readonly truncated: boolean
  readonly hasConflict: boolean
  readonly summary: string
  readonly conflict?: string
}

export interface WslGetFileDiffParams {
  readonly distro?: string
  readonly wslWorkspacePath: string
  readonly workerName: string
  readonly baseSha: string
  readonly filePath: string
}

export interface WslGetFileDiffResult {
  readonly ok: boolean
  readonly workerName: string
  readonly filePath: string
  readonly diff: string
  readonly truncated: boolean
  readonly error?: string
}

export interface WslExportChangesParams {
  readonly distro?: string
  readonly wslWorkspacePath: string
  readonly baseSha: string
  readonly stagingDir: string
  readonly includeFiles?: readonly string[]
  readonly copiedFiles?: Readonly<Record<string, string>>
}

export interface WslExportOp {
  readonly code: 'A' | 'M' | 'D' | 'R' | 'C'
  readonly oldPath: string
  readonly newPath: string
}

export interface WslExportChangesResult {
  readonly ok: boolean
  readonly ops: WslExportOp[]
  readonly files: string[]
  readonly deleted: string[]
  readonly modifiedPreExisting: string[]
  readonly error?: string
}

export interface RemoveWslExt4WorktreeParams {
  readonly distro?: string
  readonly wslWorkspacePath: string
  readonly repoHash: string
  readonly cleanRoot?: string
}
