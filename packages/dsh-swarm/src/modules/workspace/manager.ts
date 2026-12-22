/**
 * `SwarmWorktreeManager` lifecycle facade coordinating local Git worktrees, WSL2 ext4
 * mirrors, Windows reusable slot pools, transactional landing, and orphan cleanup.
 *
 * @module dsh-swarm/modules/workspace/manager
 */

import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve, win32 } from 'node:path'
import type { SwarmEventBus } from '../../kernel/index.js'
import { DEFAULT_WSL_DISTRO, type LandResult, type RollbackLandResult } from '../../protocol/index.js'
import { copySmallUntrackedFiles, ensureGitExclude, runGit, snapshotTrackedWorkingTree } from './git-local.js'
import { createWslExt4Worktree, removeWslExt4Worktree } from './git-wsl.js'
import {
  assertSafeWorktreeName,
  cmpPath,
  isInsideRoot,
  lstatExists,
  resolveManagedWorktreeRoots,
  resolveWorktreesBaseDir,
  withRepoLock,
} from './lock.js'
import {
  allocateSlot,
  baseSnapshotDir,
  baseSnapshotFile,
  deleteSlotEntry,
  findWorkerForSlot,
  manifestPath,
  readSlotRegistry,
  readUntrackedManifest,
  releaseSlot,
  removeUntrackedManifest,
  writeUntrackedManifest,
} from './manifest.js'
import { computeMergePlan, type MergePlanOutcome } from './merge.js'
import { linkCompatibleNodeModules, unlinkAllWorktreeLinks } from './node-modules.js'
import { executeGetFileDiff, executeHasUnlandedChanges, executePreviewLand } from './preview.js'
import { commitTransactionalLand, executeRollbackLand } from './rollback.js'
import {
  DEFAULT_MAX_SLOTS,
  SAFE_SLOT_NAME_RE,
  SAFE_WORKTREE_NAME_RE,
  SWARM_WORKTREE_DIR,
  UNTRACKED_BASE_PREFIX,
  UNTRACKED_MANIFEST_PREFIX,
  WORKTREES_SUBDIR,
  type CreateTreeOptions,
  type CreateTreeResult,
  type GetFileDiffResult,
  type HasUnlandedChangesResult,
  type LandTreeOptions,
  type PreviewLandOptions,
  type PreviewLandResult,
  type PruneOrphanedTreesOptions,
  type PruneOrphanedTreesResult,
  type SwarmWorktreeManagerOptions,
  type WslExt4WorktreeHandle,
} from './types.js'

export interface WorkspaceManagerConfig extends SwarmWorktreeManagerOptions {
  readonly events?: SwarmEventBus
}

export interface LandEventMeta {
  readonly sessionId?: string
  readonly handoffId?: string
}

/**
 * Git Tree manager for isolated worker worktrees with graceful fallback to `inherit`,
 * transactional landing & rollback bundles, Windows slot pooling, and WSL2 ext4 roots.
 */
export class SwarmWorktreeManager {
  private readonly defaultUseSlotPool: boolean
  private readonly maxSlots: number
  private readonly events?: SwarmEventBus

  constructor(options: WorkspaceManagerConfig = {}) {
    this.defaultUseSlotPool = options.useSlotPool ?? false
    this.maxSlots = Math.max(1, Math.trunc(options.maxSlots ?? DEFAULT_MAX_SLOTS))
    this.events = options.events
  }

  /** Check whether `rootCwd` is inside a Git repository with at least one commit (`HEAD`). */
  async isGitRepoReady(rootCwd: string): Promise<{ ready: boolean; headSha?: string; reason?: string }> {
    const ver = await runGit(rootCwd, ['--version'])
    if (ver.code !== 0) return { ready: false, reason: 'git 不可用' }

    const inside = await runGit(rootCwd, ['rev-parse', '--is-inside-work-tree'])
    if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
      return { ready: false, reason: '当前目录不是 Git 仓库' }
    }

    const head = await runGit(rootCwd, ['rev-parse', '--verify', 'HEAD'])
    if (head.code !== 0) return { ready: false, reason: 'Git 仓库尚无任何提交 (HEAD)' }
    return { ready: true, headSha: head.stdout.trim() }
  }

  /** Return true when `workerName` is backed by a WSL2 native ext4 mirrored worktree handle. */
  isWslWorktree(rootCwd: string, workerName: string): boolean {
    return readUntrackedManifest(rootCwd, workerName)?.wsl !== undefined
  }

  /** Register an externally created WSL2 ext4 worktree handle into the workspace manifest. */
  registerWslTree(
    rootCwd: string,
    workerName: string,
    handle: WslExt4WorktreeHandle,
    copiedFiles: Record<string, string> = {},
  ): void {
    assertSafeWorktreeName(workerName)
    writeUntrackedManifest(rootCwd, workerName, {
      baseSha: handle.baseSha,
      files: copiedFiles,
      workspacePath: handle.wslWorkspacePath,
      wsl: handle,
    })
  }

  /** Create an isolated detached Git worktree (or WSL2 ext4 mirror) with `inherit` fallback. */
  async createTree(rootCwd: string, workerName: string, options: CreateTreeOptions = {}): Promise<CreateTreeResult> {
    assertSafeWorktreeName(workerName)
    return withRepoLock(rootCwd, async () => {
      const check = await this.isGitRepoReady(rootCwd)
      if (!check.ready || !check.headSha) {
        return {
          workspaceMode: 'inherit',
          workspacePath: rootCwd,
          fallbackReason: check.reason ?? 'Git 工作树不可用，已降级为 inherit 共享目录',
        }
      }

      if (options.agentEnv === 'wsl' && process.platform === 'win32') {
        const wslRes = await this.createWslMirrorUnlocked(rootCwd, workerName, check.headSha, options)
        if (wslRes.workspaceMode === 'tree') return wslRes
        const hostRes = await this.createLocalTreeUnlocked(rootCwd, workerName, check.headSha, options)
        const wslReason = wslRes.fallbackReason ?? 'WSL2 ext4 worktree 创建失败'
        return {
          ...hostRes,
          ...(hostRes.workspaceMode === 'tree' ? { agentEnv: 'host' as const } : {}),
          fallbackReason: hostRes.fallbackReason
            ? `${wslReason}；宿主隔离工作树回退亦失败：${hostRes.fallbackReason}`
            : `${wslReason}，已自动回退至宿主机隔离工作树`,
        }
      }

      return this.createLocalTreeUnlocked(rootCwd, workerName, check.headSha, options)
    })
  }

  private async createLocalTreeUnlocked(
    rootCwd: string,
    workerName: string,
    headSha: string,
    options: CreateTreeOptions,
  ): Promise<CreateTreeResult> {
    const worktreesDir = resolveWorktreesBaseDir(rootCwd)
    const useSlotPool = (options.useSlotPool ?? this.defaultUseSlotPool) && process.platform === 'win32'
    let slotName: string | undefined
    let dirName = workerName

    if (useSlotPool) {
      const allocated = allocateSlot(rootCwd, workerName, this.maxSlots)
      if (allocated === null) {
        return {
          workspaceMode: 'inherit',
          workspacePath: rootCwd,
          fallbackReason: `Windows worktree 槽位池已满（maxSlots=${this.maxSlots}），已降级为 inherit`,
        }
      }
      slotName = allocated
      dirName = allocated
    }

    const wtPath = resolve(worktreesDir, dirName)
    if (!isInsideRoot(wtPath, worktreesDir) || cmpPath(wtPath) === cmpPath(worktreesDir)) {
      if (slotName) releaseSlot(rootCwd, slotName, workerName)
      throw new Error(`dsh-swarm: 工作树路径越界 "${dirName}"`)
    }

    let worktreeAdded = false
    let reusedExistingSlot = false
    try {
      await ensureGitExclude(rootCwd)
      const snap = await snapshotTrackedWorkingTree(rootCwd, headSha)
      if (!snap.ok) {
        if (slotName) releaseSlot(rootCwd, slotName, workerName)
        return { workspaceMode: 'inherit', workspacePath: rootCwd, fallbackReason: `${snap.reason}，已降级为 inherit` }
      }
      const baseSha = snap.baseSha
      mkdirSync(dirname(wtPath), { recursive: true })

      if (slotName && lstatExists(wtPath) && existsSync(join(wtPath, '.git'))) {
        unlinkAllWorktreeLinks(wtPath)
        const resetRes = await runGit(wtPath, ['checkout', '--detach', '--force', baseSha])
        const cleanRes = resetRes.code === 0 ? await runGit(wtPath, ['clean', '-fd']) : resetRes
        if (resetRes.code === 0 && cleanRes.code === 0) {
          worktreeAdded = true
          reusedExistingSlot = true
        }
      }

      if (!reusedExistingSlot) {
        if (lstatExists(wtPath)) {
          await this.removeTreeUnlocked(rootCwd, wtPath, workerName, { forceDeleteSlotDir: true })
        }
        await runGit(rootCwd, ['worktree', 'prune'])
        const add = await runGit(rootCwd, ['worktree', 'add', '--detach', wtPath, baseSha])
        if (add.code !== 0) {
          if (slotName) releaseSlot(rootCwd, slotName, workerName)
          return {
            workspaceMode: 'inherit',
            workspacePath: rootCwd,
            fallbackReason: `git worktree add 失败，已降级为 inherit：${add.stderr.trim()}`,
          }
        }
        worktreeAdded = true
      }

      const snapDir = baseSnapshotDir(rootCwd, workerName)
      if (lstatExists(snapDir)) rmSync(snapDir, { recursive: true, force: true })

      const copiedFiles = await copySmallUntrackedFiles(rootCwd, wtPath, (_relPosix, dstFile, hash) => {
        try {
          const snapFile = baseSnapshotFile(rootCwd, workerName, hash)
          if (!existsSync(snapFile)) {
            mkdirSync(snapDir, { recursive: true })
            copyFileSync(dstFile, snapFile)
          }
        } catch {
          // Non-fatal: 3-way check conservatively flags conflict if snapshot is missing
        }
      })

      const links = linkCompatibleNodeModules(rootCwd, wtPath)
      writeUntrackedManifest(rootCwd, workerName, {
        baseSha,
        files: copiedFiles,
        links,
        ...(slotName ? { slotName } : {}),
        workspacePath: wtPath,
      })

      return { workspaceMode: 'tree', workspacePath: wtPath, baseSha, ...(slotName ? { slotName } : {}) }
    } catch (error) {
      if (worktreeAdded || lstatExists(wtPath)) {
        await this.removeTreeUnlocked(rootCwd, wtPath, workerName).catch(() => {})
      }
      if (slotName) releaseSlot(rootCwd, slotName, workerName)
      return {
        workspaceMode: 'inherit',
        workspacePath: rootCwd,
        fallbackReason: `创建 Git worktree 异常，已降级为 inherit：${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }

  private async createWslMirrorUnlocked(
    rootCwd: string,
    workerName: string,
    headSha: string,
    options: CreateTreeOptions,
  ): Promise<CreateTreeResult> {
    try {
      await ensureGitExclude(rootCwd)
      const snap = await snapshotTrackedWorkingTree(rootCwd, headSha)
      if (!snap.ok) {
        return { workspaceMode: 'inherit', workspacePath: rootCwd, fallbackReason: snap.reason }
      }
      const created = await createWslExt4Worktree({
        rootCwd,
        workerName,
        distro: options.wslDistro ?? DEFAULT_WSL_DISTRO,
        baseSha: snap.baseSha,
      })
      const snapDir = baseSnapshotDir(rootCwd, workerName)
      if (lstatExists(snapDir)) rmSync(snapDir, { recursive: true, force: true })
      for (const [relPosix, hash] of Object.entries(created.copiedFiles)) {
        try {
          const src = join(rootCwd, relPosix)
          const dst = baseSnapshotFile(rootCwd, workerName, hash)
          if (existsSync(src) && !existsSync(dst)) {
            mkdirSync(snapDir, { recursive: true })
            copyFileSync(src, dst)
          }
        } catch {
          // non-fatal
        }
      }
      writeUntrackedManifest(rootCwd, workerName, {
        baseSha: created.handle.baseSha,
        files: created.copiedFiles,
        workspacePath: created.handle.wslWorkspacePath,
        wsl: created.handle,
      })
      return {
        workspaceMode: 'tree',
        workspacePath: created.handle.wslWorkspacePath,
        baseSha: created.handle.baseSha,
        agentEnv: 'wsl',
      }
    } catch (err) {
      return {
        workspaceMode: 'inherit',
        workspacePath: rootCwd,
        fallbackReason: `创建 WSL2 ext4 worktree 失败：${err instanceof Error ? err.message : String(err)}`,
      }
    }
  }

  /** Compute full index-free 3-way merge plan against `targetDir` (local or WSL2). */
  async computeMergePlan(
    rootCwd: string,
    targetDir: string,
    workerName: string,
    workspacePath: string,
    explicitBaseSha?: string,
    includeFiles?: readonly string[],
  ): Promise<MergePlanOutcome> {
    return computeMergePlan(rootCwd, targetDir, workerName, workspacePath, explicitBaseSha, includeFiles)
  }

  /** Truly read-only preview of pending changes from a worker's isolated Git worktree. */
  async previewLand(
    rootCwd: string,
    workerName: string,
    workspacePath: string,
    explicitBaseSha?: string,
    options?: PreviewLandOptions,
  ): Promise<PreviewLandResult> {
    return withRepoLock(rootCwd, () => executePreviewLand(rootCwd, workerName, workspacePath, explicitBaseSha, options))
  }

  /** Fetch the full untruncated unified diff for a single file on demand. */
  async getFileDiff(
    rootCwd: string,
    workerName: string,
    workspacePath: string,
    filePath: string,
    explicitBaseSha?: string,
  ): Promise<GetFileDiffResult> {
    return withRepoLock(rootCwd, () => executeGetFileDiff(rootCwd, workerName, workspacePath, filePath, explicitBaseSha))
  }

  /** Check whether a worker's isolated tree still holds unlanded changes. */
  async hasUnlandedChanges(
    rootCwd: string,
    workerName: string,
    workspacePath?: string,
    explicitBaseSha?: string,
  ): Promise<HasUnlandedChangesResult> {
    return withRepoLock(rootCwd, () => executeHasUnlandedChanges(rootCwd, workerName, workspacePath, explicitBaseSha))
  }

  /** Transactionally land verified changes from `workspacePath` back into `rootCwd`. */
  async landTree(
    rootCwd: string,
    workerName: string,
    workspacePath: string,
    explicitBaseSha?: string,
    options?: LandTreeOptions & LandEventMeta,
  ): Promise<LandResult> {
    return withRepoLock(rootCwd, async () => {
      const wslManifest = readUntrackedManifest(rootCwd, workerName)
      const isWslRemote = wslManifest?.wsl !== undefined && process.platform === 'win32'
      if (!isWslRemote && (cmpPath(resolve(rootCwd)) === cmpPath(resolve(workspacePath)) || !existsSync(workspacePath))) {
        return {
          ok: true,
          workerName,
          appliedFiles: [],
          summary: `成员 ${workerName} 运行于共享目录 (inherit)，无需合入工作树。`,
        }
      }

      const plan = await computeMergePlan(rootCwd, rootCwd, workerName, workspacePath, explicitBaseSha, options?.includeFiles)
      if (!plan.ok) {
        return { ok: false, workerName, appliedFiles: [], summary: plan.summary, conflict: plan.conflict }
      }
      if (plan.writes.size === 0 && plan.deletes.length === 0) {
        return {
          ok: true,
          workerName,
          appliedFiles: [],
          summary: options?.includeFiles !== undefined
            ? `成员 ${workerName} 所选文件没有需要合入的改动。`
            : `成员 ${workerName} 的工作树没有需要合入的改动。`,
        }
      }

      const result = commitTransactionalLand(rootCwd, workerName, workspacePath, isWslRemote, plan, options)
      if (this.events && options?.sessionId) {
        this.events.emit('land:completed', {
          sessionId: options.sessionId,
          handoffId: options.handoffId ?? '',
          result,
          ts: Date.now(),
        })
      }
      return result
    })
  }

  /** Precisely reverse a single transactional `landId` without clobbering unrelated changes. */
  async rollbackLand(rootCwd: string, landId: string, meta?: LandEventMeta): Promise<RollbackLandResult> {
    return withRepoLock(rootCwd, async () => {
      const result = executeRollbackLand(rootCwd, landId)
      if (this.events && meta?.sessionId) {
        this.events.emit('land:rolledback', {
          sessionId: meta.sessionId,
          handoffId: meta.handoffId ?? '',
          result,
          ts: Date.now(),
        })
      }
      return result
    })
  }

  /** Remove a worker's Git worktree safely after unlinking all `node_modules` links first. */
  async removeTree(rootCwd: string, workspacePath: string, workerName?: string): Promise<void> {
    return withRepoLock(rootCwd, () => this.removeTreeUnlocked(rootCwd, workspacePath, workerName))
  }

  private async removeTreeUnlocked(
    rootCwd: string,
    workspacePath: string,
    workerName?: string,
    opts?: { readonly forceDeleteSlotDir?: boolean },
  ): Promise<void> {
    const manifest = workerName ? readUntrackedManifest(rootCwd, workerName) : undefined
    if (manifest?.wsl !== undefined && process.platform === 'win32') {
      try {
        await removeWslExt4Worktree({
          distro: manifest.wsl.distro,
          wslWorkspacePath: manifest.wsl.wslWorkspacePath,
          repoHash: manifest.wsl.repoHash,
          cleanRoot: manifest.wsl.cleanRoot,
        })
      } finally {
        if (workerName) removeUntrackedManifest(rootCwd, workerName)
      }
      return
    }
    const recordedLinks = manifest?.links
    const resolvedRoot = resolve(rootCwd)
    const resolvedWt = workspacePath ? resolve(workspacePath) : ''
    if (!resolvedWt || cmpPath(resolvedRoot) === cmpPath(resolvedWt)) {
      if (workerName) removeUntrackedManifest(rootCwd, workerName)
      return
    }

    const roots = resolveManagedWorktreeRoots(rootCwd)
    const allowedBases = [resolve(roots.rootCwd, SWARM_WORKTREE_DIR, WORKTREES_SUBDIR)]
    if (roots.nativeWtRoot !== null) allowedBases.push(resolve(roots.nativeWtRoot, WORKTREES_SUBDIR))
    const insideAllowed = allowedBases.some(base => isInsideRoot(resolvedWt, base) && cmpPath(resolvedWt) !== cmpPath(base))
    if (!insideAllowed) throw new Error(`dsh-swarm: 拒绝删除 worktrees 沙盒外路径 "${workspacePath}"`)

    const dirName = process.platform === 'win32' ? win32.basename(resolvedWt) : resolvedWt.slice(dirname(resolvedWt).length).replace(/^[/\\]+/, '')
    const isPooledSlot = SAFE_SLOT_NAME_RE.test(dirName) && (manifest?.slotName === dirName || Object.hasOwn(readSlotRegistry(rootCwd).slots, dirName))

    if (lstatExists(resolvedWt)) {
      if (lstatSync(resolvedWt).isSymbolicLink()) {
        unlinkSync(resolvedWt)
      } else {
        unlinkAllWorktreeLinks(resolvedWt, recordedLinks)
        if (isPooledSlot && !opts?.forceDeleteSlotDir && existsSync(join(resolvedWt, '.git'))) {
          await runGit(resolvedWt, ['checkout', '--detach', '--force', 'HEAD'])
          await runGit(resolvedWt, ['clean', '-fd'])
          releaseSlot(rootCwd, dirName, workerName)
          if (workerName) removeUntrackedManifest(rootCwd, workerName)
          return
        }
        const rmRes = await runGit(rootCwd, ['worktree', 'remove', '--force', resolvedWt])
        if (rmRes.code !== 0 && lstatExists(resolvedWt)) {
          unlinkAllWorktreeLinks(resolvedWt, recordedLinks)
          rmSync(resolvedWt, { recursive: true, force: true })
        }
      }
    }

    if (isPooledSlot) deleteSlotEntry(rootCwd, dirName)
    if (workerName) removeUntrackedManifest(rootCwd, workerName)
    await runGit(rootCwd, ['worktree', 'prune'])
  }

  /** Remove stale worktrees, WSL2 ext4 mirrors, and orphaned manifests/snapshots. */
  async pruneOrphanedTrees(
    rootCwd: string,
    activeWorkspacePaths: ReadonlySet<string> = new Set(),
    options?: PruneOrphanedTreesOptions,
  ): Promise<PruneOrphanedTreesResult> {
    return withRepoLock(rootCwd, async () => {
      const swarmDir = join(rootCwd, SWARM_WORKTREE_DIR)
      const roots = resolveManagedWorktreeRoots(rootCwd)
      const hasGit = existsSync(join(rootCwd, '.git'))
      const hasSwarmDir = existsSync(swarmDir)
      const hasNativeWt = roots.nativeWtRoot !== null && existsSync(resolve(roots.nativeWtRoot, WORKTREES_SUBDIR))
      if (!hasGit && !hasSwarmDir && !hasNativeWt) {
        return { removed: [] }
      }
      const wtDirs = [resolve(roots.rootCwd, SWARM_WORKTREE_DIR, WORKTREES_SUBDIR)]
      if (roots.nativeWtRoot !== null) wtDirs.push(resolve(roots.nativeWtRoot, WORKTREES_SUBDIR))

      const activeCmp = new Set<string>()
      const activeWslPosix = new Set<string>()
      for (const p of activeWorkspacePaths) {
        if (!p) continue
        if (p.startsWith('/')) activeWslPosix.add(p.replace(/\/+$/, ''))
        activeCmp.add(cmpPath(resolve(p)))
      }

      const removed: string[] = []
      const survivingTreePaths = new Set<string>()

      for (const worktreesDir of wtDirs) {
        if (!existsSync(worktreesDir)) continue
        for (const entry of readdirSync(worktreesDir, { withFileTypes: true })) {
          if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
          const childPath = resolve(worktreesDir, entry.name)
          if (activeCmp.has(cmpPath(childPath))) { survivingTreePaths.add(cmpPath(childPath)); continue }
          const isSlot = SAFE_SLOT_NAME_RE.test(entry.name)
          const slotOwner = isSlot ? findWorkerForSlot(rootCwd, entry.name) : undefined
          if (isSlot && slotOwner === undefined && !options?.destroyUnusedSlots) {
            survivingTreePaths.add(cmpPath(childPath))
            continue
          }
          const logicalName = slotOwner ?? entry.name
          await this.removeTreeUnlocked(rootCwd, childPath, logicalName, { forceDeleteSlotDir: Boolean(options?.destroyUnusedSlots) })
          removed.push(logicalName)
        }
      }

      if (existsSync(swarmDir)) {
        for (const entry of readdirSync(swarmDir, { withFileTypes: true })) {
          if (entry.isFile() && entry.name.startsWith(UNTRACKED_MANIFEST_PREFIX) && entry.name.endsWith('.json')) {
            const workerName = entry.name.slice(UNTRACKED_MANIFEST_PREFIX.length, -'.json'.length)
            if (!SAFE_WORKTREE_NAME_RE.test(workerName)) continue
            const m = readUntrackedManifest(rootCwd, workerName)
            if (m?.wsl !== undefined && process.platform === 'win32') {
              if (activeWslPosix.has(m.wsl.wslWorkspacePath.replace(/\/+$/, ''))) continue
              await removeWslExt4Worktree({
                distro: m.wsl.distro,
                wslWorkspacePath: m.wsl.wslWorkspacePath,
                repoHash: m.wsl.repoHash,
                cleanRoot: m.wsl.cleanRoot,
              }).catch(() => {})
              removeUntrackedManifest(rootCwd, workerName)
              removed.push(workerName)
              continue
            }
            const expectedPath = m?.workspacePath
              ? resolve(m.workspacePath)
              : resolve(resolveWorktreesBaseDir(rootCwd), m?.slotName ?? workerName)
            if (activeCmp.has(cmpPath(expectedPath)) || survivingTreePaths.has(cmpPath(expectedPath)) || lstatExists(expectedPath)) continue
            removeUntrackedManifest(rootCwd, workerName)
          } else if (entry.isDirectory() && entry.name.startsWith(UNTRACKED_BASE_PREFIX)) {
            const workerName = entry.name.slice(UNTRACKED_BASE_PREFIX.length)
            if (!SAFE_WORKTREE_NAME_RE.test(workerName)) continue
            const defaultTree = resolve(resolveWorktreesBaseDir(rootCwd), workerName)
            if (!existsSync(manifestPath(rootCwd, workerName)) && !activeCmp.has(cmpPath(defaultTree)) && !lstatExists(defaultTree)) {
              try { rmSync(join(swarmDir, entry.name), { recursive: true, force: true }) } catch { /* ignore */ }
            }
          }
        }
      }

      if (hasGit) {
        await runGit(rootCwd, ['worktree', 'prune'])
      }
      return { removed }
    })
  }
}
