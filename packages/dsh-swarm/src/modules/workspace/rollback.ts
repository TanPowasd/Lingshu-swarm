/**
 * Atomic transactional landing (Phase 1 backup bundle + Phase 2 atomic writes with automatic
 * rollback on error) and precise single-land rollback (`rollbackLand`).
 *
 * @module dsh-swarm/modules/workspace/rollback
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LandResult, RollbackLandResult } from '../../protocol/index.js'
import {
  assertSafeLandId,
  generateLandId,
  getFileMode,
  lstatExists,
  normalizeRepoRelativePath,
  removeEmptyParentDirs,
  sha256Buffer,
  sha256File,
  writeFileAtomic,
} from './lock.js'
import {
  readRollbackManifest,
  readUntrackedManifest,
  rollbackBundleDir,
  writeRollbackManifest,
  writeUntrackedManifest,
} from './manifest.js'
import {
  SAFE_BACKUP_FILE_RE,
  SAFE_LAND_ID_RE,
  type LandTreeOptions,
  type PlannedMergeResult,
  type RollbackBundleFile,
  type RollbackBundleManifest,
} from './types.js'

export function restoreBundleEntries(
  rootCwd: string,
  bundleDir: string,
  entries: readonly RollbackBundleFile[],
): void {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]
    const dstPath = join(rootCwd, entry.relPath)
    try {
      if (!entry.existed) {
        if (lstatExists(dstPath)) {
          rmSync(dstPath, { force: true })
          removeEmptyParentDirs(rootCwd, dstPath)
        }
      } else if (entry.backupFile) {
        const bakPath = join(bundleDir, entry.backupFile)
        if (existsSync(bakPath)) {
          writeFileAtomic(dstPath, readFileSync(bakPath), entry.mode)
        }
      }
    } catch {
      // Best-effort continue restoring remaining paths
    }
  }
}

export function commitTransactionalLand(
  rootCwd: string,
  workerName: string,
  workspacePath: string,
  isWslRemote: boolean,
  plan: PlannedMergeResult,
  options?: LandTreeOptions,
): LandResult {
  const landId = options?.landId ?? generateLandId()
  assertSafeLandId(landId)
  const bundleDir = rollbackBundleDir(rootCwd, landId)
  mkdirSync(bundleDir, { recursive: true })

  // Phase 1: persist complete rollback backup bundle BEFORE mutating a single byte of rootCwd
  const bundleEntries: RollbackBundleFile[] = []
  const plannedWriteList = [...plan.writes.entries()]
  const deleteSet = new Set(plan.deletes)
  const wtHashes: Record<string, string> = {}
  for (const [relPosix] of plannedWriteList) {
    const wtHash = plan.wtHashes?.[relPosix] ?? (isWslRemote ? undefined : sha256File(join(workspacePath, relPosix)))
    if (wtHash !== undefined) wtHashes[relPosix] = wtHash
  }
  for (const relPosix of deleteSet) {
    if (!plan.writes.has(relPosix)) wtHashes[relPosix] = 'DELETED'
  }

  try {
    let backupIdx = 0
    const recordOriginal = (relPosix: string, deletedByLand: boolean, landedBuf?: Buffer): void => {
      const safeRel = normalizeRepoRelativePath(rootCwd, relPosix)
      const dstPath = join(rootCwd, safeRel)
      if (existsSync(dstPath)) {
        const origBuf = readFileSync(dstPath)
        const backupFile = `${backupIdx}.bak`
        backupIdx += 1
        writeFileSync(join(bundleDir, backupFile), origBuf)
        bundleEntries.push({
          relPath: safeRel,
          existed: true,
          backupFile,
          originalSha256: sha256Buffer(origBuf),
          ...(landedBuf !== undefined ? { landedSha256: sha256Buffer(landedBuf) } : {}),
          deletedByLand,
          mode: getFileMode(dstPath),
        })
      } else {
        bundleEntries.push({
          relPath: safeRel,
          existed: false,
          ...(landedBuf !== undefined ? { landedSha256: sha256Buffer(landedBuf) } : {}),
          deletedByLand,
        })
      }
    }

    for (const [relPosix, write] of plannedWriteList) recordOriginal(relPosix, false, write.buf)
    for (const relPosix of deleteSet) {
      if (!plan.writes.has(relPosix)) recordOriginal(relPosix, true)
    }

    const manifest: RollbackBundleManifest = {
      v: 1,
      landId,
      member: workerName,
      landedAt: Date.now(),
      files: plan.appliedFiles,
      entries: bundleEntries,
      rolledBack: false,
      wtHashes,
    }
    writeRollbackManifest(rootCwd, manifest)
  } catch (err) {
    try { rmSync(bundleDir, { recursive: true, force: true }) } catch { /* ignore */ }
    const msg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      workerName,
      appliedFiles: [],
      summary: `合入前创建回滚快照失败，主工作树未作任何修改：${msg}`,
      conflict: msg,
    }
  }

  // Phase 2: apply all writes & deletes atomically; auto-rollback every touched file on ANY error
  const touched: RollbackBundleFile[] = []
  const entryByPath = new Map(bundleEntries.map(e => [e.relPath, e]))
  try {
    for (const [relPosix, write] of plannedWriteList) {
      const rec = entryByPath.get(relPosix)
      if (rec) touched.push(rec)
      writeFileAtomic(join(rootCwd, relPosix), write.buf, write.mode)
    }
    for (const relPosix of deleteSet) {
      if (plan.writes.has(relPosix)) continue
      const dstPath = join(rootCwd, relPosix)
      const rec = entryByPath.get(relPosix)
      if (rec) touched.push(rec)
      if (existsSync(dstPath)) {
        rmSync(dstPath, { force: true })
        removeEmptyParentDirs(rootCwd, dstPath)
      }
    }
  } catch (err) {
    restoreBundleEntries(rootCwd, bundleDir, touched)
    const aborted = readRollbackManifest(rootCwd, landId)
    if (aborted) {
      try {
        writeRollbackManifest(rootCwd, { ...aborted, rolledBack: true, rolledBackAt: Date.now() })
      } catch { /* ignore */ }
    }
    const msg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      workerName,
      appliedFiles: [],
      summary: `合入 ${workerName} 写入时发生异常，已自动完整回滚主工作树：${msg}`,
      conflict: msg,
    }
  }

  // Record landed worktree file hashes so 3-way-merged files are no longer flagged unlanded
  const workerManifest = readUntrackedManifest(rootCwd, workerName)
  if (workerManifest !== undefined && Object.keys(wtHashes).length > 0) {
    writeUntrackedManifest(rootCwd, workerName, {
      ...workerManifest,
      landedWtHashes: { ...(workerManifest.landedWtHashes ?? {}), ...wtHashes },
    })
  }

  return {
    ok: true,
    workerName,
    appliedFiles: plan.appliedFiles,
    landId,
    summary: `已将 ${workerName} 的 ${plan.appliedFiles.length} 个文件改动合入主工作树 (${landId})：${plan.appliedFiles.join(', ')}`,
    ...(options?.shadowVerify !== undefined ? { shadowVerify: options.shadowVerify } : {}),
    ...(options?.skippedVerify !== undefined ? { skippedVerify: options.skippedVerify } : {}),
  }
}

export function executeRollbackLand(rootCwd: string, landId: string): RollbackLandResult {
  if (!SAFE_LAND_ID_RE.test(landId)) {
    return { ok: false, landId, restoredFiles: [], removedFiles: [], summary: `非法合入记录编号 "${landId}"`, error: 'INVALID_LAND_ID' }
  }
  const manifest = readRollbackManifest(rootCwd, landId)
  if (manifest === undefined) {
    return { ok: false, landId, restoredFiles: [], removedFiles: [], summary: `未找到合入记录 ${landId} 的回滚包。`, error: 'ROLLBACK_BUNDLE_NOT_FOUND' }
  }
  if (manifest.rolledBack) {
    return { ok: false, landId, workerName: manifest.member, restoredFiles: [], removedFiles: [], summary: `合入记录 ${landId} 此前已撤销，跳过重复回滚。`, error: 'ALREADY_ROLLED_BACK' }
  }

  const bundleDir = rollbackBundleDir(rootCwd, landId)
  const fail = (msg: string, summaryPrefix = `撤销合入 ${landId} 失败：`): RollbackLandResult => ({
    ok: false, landId, workerName: manifest.member, restoredFiles: [], removedFiles: [], summary: `${summaryPrefix}${msg}`, error: msg,
  })

  for (const entry of manifest.entries) {
    let safeRel: string
    try {
      safeRel = normalizeRepoRelativePath(rootCwd, entry.relPath)
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err), '回滚包路径校验失败：')
    }
    const dstPath = join(rootCwd, safeRel)
    if (!entry.existed) {
      if (existsSync(dstPath) && entry.landedSha256 !== undefined && sha256File(dstPath) !== entry.landedSha256) {
        return fail(`文件 ${safeRel} 在合入后已被修改，拒绝覆盖/删除以防破坏其他变更`)
      }
    } else {
      if (!entry.backupFile || !SAFE_BACKUP_FILE_RE.test(entry.backupFile) || !existsSync(join(bundleDir, entry.backupFile))) {
        return fail(`回滚备份文件缺失或非法：${safeRel}`)
      }
      if (entry.deletedByLand) {
        if (existsSync(dstPath) && sha256File(dstPath) !== entry.originalSha256) {
          return fail(`文件 ${safeRel} 在删除后已被重新创建并修改，拒绝覆盖`)
        }
      } else if (!existsSync(dstPath)) {
        return fail(`文件 ${safeRel} 在合入后已被删除，拒绝盲目恢复`)
      } else if (entry.landedSha256 !== undefined) {
        const curHash = sha256File(dstPath)
        if (curHash !== entry.landedSha256 && curHash !== entry.originalSha256) {
          return fail(`文件 ${safeRel} 在合入后已被再次修改，拒绝盲目回滚覆盖`)
        }
      }
    }
  }

  const restoredFiles: string[] = []
  const removedFiles: string[] = []
  try {
    for (let i = manifest.entries.length - 1; i >= 0; i -= 1) {
      const entry = manifest.entries[i]
      const dstPath = join(rootCwd, entry.relPath)
      if (!entry.existed) {
        if (existsSync(dstPath)) {
          rmSync(dstPath, { force: true })
          removeEmptyParentDirs(rootCwd, dstPath)
          removedFiles.push(entry.relPath)
        }
      } else if (entry.backupFile) {
        writeFileAtomic(dstPath, readFileSync(join(bundleDir, entry.backupFile)), entry.mode)
        restoredFiles.push(entry.relPath)
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      landId,
      workerName: manifest.member,
      restoredFiles,
      removedFiles,
      summary: `撤销合入 ${landId} 写入失败，未标记为已撤销：${msg}`,
      error: msg,
    }
  }

  writeRollbackManifest(rootCwd, { ...manifest, rolledBack: true, rolledBackAt: Date.now() })

  const workerManifest = readUntrackedManifest(rootCwd, manifest.member)
  if (workerManifest?.landedWtHashes && manifest.wtHashes) {
    const nextLanded = { ...workerManifest.landedWtHashes }
    let changed = false
    for (const [relPosix, sig] of Object.entries(manifest.wtHashes)) {
      if (nextLanded[relPosix] === sig) {
        delete nextLanded[relPosix]
        changed = true
      }
    }
    if (changed) {
      writeUntrackedManifest(rootCwd, manifest.member, { ...workerManifest, landedWtHashes: nextLanded })
    }
  }

  return {
    ok: true,
    landId,
    workerName: manifest.member,
    restoredFiles,
    removedFiles,
    summary: `已撤销合入 ${landId}（恢复 ${restoredFiles.length} 个文件，移除 ${removedFiles.length} 个新增文件）。`,
  }
}
