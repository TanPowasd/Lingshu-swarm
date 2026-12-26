/**
 * Index-free 3-way merge planner shared by `previewLand`, `landTree`, and `shadow-verify`
 * for both local Git worktrees and mirrored WSL2 ext4 worktrees.
 *
 * @module dsh-swarm/modules/workspace/merge
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  inspectWorktreeChanges,
  parseNameStatusZ,
  runGit,
  runGitBinary,
  stageBrandNewInTempIndex,
  withTempGitIndex,
} from './git-local.js'
import { exportWslExt4ChangesToStaging } from './git-wsl.js'
import {
  buffersMatchContent,
  getFileMode,
  isBinaryBuffer,
  normalizeRepoRelativePath,
  sha256Buffer,
  toPosixRel,
} from './lock.js'
import { baseSnapshotFile, readUntrackedManifest } from './manifest.js'
import {
  SAFE_GIT_SHA_RE,
  SWARM_WORKTREE_DIR,
  type PlannedMergeResult,
  type PlannedWrite,
  type UntrackedManifest,
  type WslExt4WorktreeHandle,
} from './types.js'

export type MergePlanOutcome = PlannedMergeResult | { readonly ok: false; readonly summary: string; readonly conflict: string }

export function normalizeIncludeSet(
  rootCwd: string,
  includeFiles?: readonly string[],
): { ok: true; set: Set<string> | undefined } | { ok: false; error: string } {
  if (includeFiles === undefined) return { ok: true, set: undefined }
  const set = new Set<string>()
  for (const raw of includeFiles) {
    try {
      set.add(normalizeRepoRelativePath(rootCwd, raw))
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }
  return { ok: true, set }
}

export async function mergeTextThreeWay(
  tmpDir: string,
  counter: number,
  relPosix: string,
  curBuf: Buffer,
  baseBuf: Buffer,
  wtBuf: Buffer,
): Promise<{ ok: true; buf: Buffer } | { ok: false; conflict: string }> {
  const curLf = curBuf.toString('utf8').replace(/\r\n/g, '\n')
  const baseLf = baseBuf.toString('utf8').replace(/\r\n/g, '\n')
  const wtLf = wtBuf.toString('utf8').replace(/\r\n/g, '\n')

  if (curLf === baseLf) return { ok: true, buf: wtBuf }
  if (curLf === wtLf) return { ok: true, buf: curBuf }

  const curTmp = join(tmpDir, `cur-${counter}`)
  const baseTmp = join(tmpDir, `base-${counter}`)
  const wtTmp = join(tmpDir, `wt-${counter}`)
  writeFileSync(curTmp, curLf, 'utf8')
  writeFileSync(baseTmp, baseLf, 'utf8')
  writeFileSync(wtTmp, wtLf, 'utf8')

  const mergeRes = await runGitBinary(tmpDir, ['merge-file', '-p', curTmp, baseTmp, wtTmp])
  if (mergeRes.code !== 0) {
    const preview = mergeRes.stdout.toString('utf8').slice(0, 800)
    return {
      ok: false,
      conflict: `3-way 合并冲突 (${relPosix})：\n${preview || mergeRes.stderr.trim()}`,
    }
  }
  const mergedLf = mergeRes.stdout.toString('utf8')
  const useCrlf = curBuf.includes('\r\n') || (!curBuf.includes('\n') && wtBuf.includes('\r\n'))
  return { ok: true, buf: Buffer.from(useCrlf ? mergedLf.replace(/\r?\n/g, '\r\n') : mergedLf, 'utf8') }
}

export function findTruncatedFilesFromDiff(rawDiff: string, limit: number): Set<string> {
  const truncated = new Set<string>()
  if (rawDiff.length <= limit) return truncated
  const headerRe = /^diff --git a\/.+? b\/(.+)$/gm
  const seen: Array<{ path: string; index: number }> = []
  let match: RegExpExecArray | null
  while ((match = headerRe.exec(rawDiff)) !== null) {
    seen.push({ path: toPosixRel(match[1].trim()), index: match.index })
  }
  for (let i = 0; i < seen.length; i += 1) {
    const start = seen[i].index
    const end = i + 1 < seen.length ? seen[i + 1].index : rawDiff.length
    if (end > limit || start >= limit) truncated.add(seen[i].path)
  }
  return truncated
}

export function rewriteNoIndexDiffHeaders(rawDiff: string, relPosix: string): string {
  return rawDiff.split(/\r?\n/).map((line) => {
    if (line.startsWith('diff --git ')) return `diff --git a/${relPosix} b/${relPosix}`
    if (line.startsWith('--- ')) return `--- a/${relPosix}`
    if (line.startsWith('+++ ')) return `+++ b/${relPosix}`
    return line
  }).join('\n')
}

async function planDeleteOp(
  baseRepoCwd: string,
  baseSha: string,
  targetDir: string,
  oldPosix: string,
  relPosix: string,
): Promise<{ ok: true; shouldDelete: boolean } | { ok: false; summary: string; conflict: string }> {
  const dstPath = join(targetDir, relPosix)
  if (!existsSync(dstPath)) return { ok: true, shouldDelete: false }
  const baseShow = await runGitBinary(baseRepoCwd, ['show', `${baseSha}:${oldPosix}`])
  if (baseShow.code !== 0) {
    return { ok: false, summary: `删除冲突：${oldPosix}`, conflict: `删除冲突：无法读取基准文件 ${oldPosix}` }
  }
  let curBuf: Buffer
  try {
    curBuf = readFileSync(dstPath)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, summary: `删除冲突：${relPosix}`, conflict: `无法读取主工作树文件 ${relPosix}：${msg}` }
  }
  if (!buffersMatchContent(curBuf, baseShow.stdout)) {
    return { ok: false, summary: `删除冲突：${relPosix}`, conflict: `删除冲突：主工作树已修改 ${relPosix}` }
  }
  return { ok: true, shouldDelete: true }
}

async function planModifiedPreExisting(
  rootCwd: string,
  targetDir: string,
  workerName: string,
  relPosix: string,
  wtBuf: Buffer,
  wtMode: number | undefined,
  initialHash: string | undefined,
  tmpDir: string,
  nextCounter: () => number,
  writes: Map<string, PlannedWrite>,
  appliedSet: Set<string>,
  missingHashReject: boolean,
): Promise<{ ok: true } | { ok: false; summary: string; conflict: string }> {
  const dstPath = join(targetDir, relPosix)
  if (!existsSync(dstPath)) {
    if (initialHash !== undefined) {
      return { ok: false, summary: `未跟踪文件并发冲突：${relPosix}`, conflict: `3-way 合并冲突：主工作树已删除 ${relPosix}，而工作树修改了它` }
    }
    writes.set(relPosix, { buf: wtBuf, mode: wtMode })
    appliedSet.add(relPosix)
    return { ok: true }
  }
  let curBuf: Buffer
  try {
    if (!statSync(dstPath).isFile()) {
      return { ok: false, summary: `类型冲突：${relPosix}`, conflict: `主工作树路径 ${relPosix} 不是常规文件` }
    }
    curBuf = readFileSync(dstPath)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, summary: `读取主工作树未跟踪文件失败：${relPosix}`, conflict: `无法读取主工作树文件 ${relPosix}：${msg}` }
  }
  if (buffersMatchContent(curBuf, wtBuf)) return { ok: true }
  if (initialHash !== undefined && sha256Buffer(curBuf) === initialHash) {
    writes.set(relPosix, { buf: wtBuf, mode: wtMode })
    appliedSet.add(relPosix)
    return { ok: true }
  }
  if (missingHashReject && initialHash === undefined) {
    return { ok: false, summary: `未跟踪文件并发冲突：${relPosix}`, conflict: `并发修改冲突 (${relPosix})：缺少初始未跟踪基准哈希，拒绝盲目覆盖主工作树` }
  }
  const snapPath = initialHash ? baseSnapshotFile(rootCwd, workerName, initialHash) : ''
  if (!snapPath || !existsSync(snapPath)) {
    return { ok: false, summary: `未跟踪文件并发冲突：${relPosix}`, conflict: `并发修改冲突 (${relPosix})：主工作树与工作树均修改了该未跟踪文件，且缺少基准快照` }
  }
  const baseBuf = readFileSync(snapPath)
  if (isBinaryBuffer(curBuf) || isBinaryBuffer(baseBuf) || isBinaryBuffer(wtBuf)) {
    return { ok: false, summary: `二进制未跟踪文件并发冲突：${relPosix}`, conflict: `二进制文件 3-way 合并冲突 (${relPosix})` }
  }
  const merged = await mergeTextThreeWay(tmpDir, nextCounter(), relPosix, curBuf, baseBuf, wtBuf)
  if (!merged.ok) return { ok: false, summary: `未跟踪文件 3-way 合并冲突：${relPosix}`, conflict: merged.conflict }
  writes.set(relPosix, { buf: merged.buf, mode: getFileMode(dstPath) ?? wtMode })
  appliedSet.add(relPosix)
  return { ok: true }
}

async function planWriteOp(
  baseRepoCwd: string,
  baseSha: string,
  targetDir: string,
  workerName: string,
  opCode: string,
  oldPosix: string,
  relPosix: string,
  wtBuf: Buffer,
  wtMode: number | undefined,
  includeSet: Set<string> | undefined,
  tmpDir: string,
  nextCounter: () => number,
  writes: Map<string, PlannedWrite>,
  deletes: string[],
  appliedSet: Set<string>,
  onRenameDeleteOld?: (oldPosix: string) => void,
  labelPrefix = '',
): Promise<{ ok: true } | { ok: false; summary: string; conflict: string }> {
  const dstPath = join(targetDir, relPosix)
  if (opCode === 'A' && !existsSync(dstPath)) {
    writes.set(relPosix, { buf: wtBuf, mode: wtMode })
    appliedSet.add(relPosix)
    return { ok: true }
  }
  const oldDstPath = join(targetDir, oldPosix)
  const curSrcPath = existsSync(dstPath) ? dstPath : (opCode === 'R' && existsSync(oldDstPath) ? oldDstPath : dstPath)
  const curExists = existsSync(curSrcPath)
  if (opCode !== 'A' && !curExists) {
    return {
      ok: false,
      summary: `修改/删除冲突：${relPosix}`,
      conflict: `3-way 合并冲突：主工作树已删除 ${opCode === 'R' ? oldPosix : relPosix}，而${labelPrefix}工作树修改了它`,
    }
  }
  let curBuf: Buffer = Buffer.alloc(0)
  if (curExists) {
    try {
      if (!statSync(curSrcPath).isFile()) {
        return { ok: false, summary: `类型冲突：${relPosix}`, conflict: `主工作树路径 ${relPosix} 不是常规文件` }
      }
      curBuf = readFileSync(curSrcPath)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, summary: `读取主工作树文件失败：${relPosix}`, conflict: `无法读取主工作树文件 ${relPosix}：${msg}` }
    }
  }
  if (curExists && curBuf.equals(wtBuf)) {
    if (opCode === 'R' && oldPosix !== relPosix && (includeSet === undefined || includeSet.has(oldPosix)) && existsSync(oldDstPath)) {
      deletes.push(oldPosix)
      appliedSet.add(oldPosix)
      onRenameDeleteOld?.(oldPosix)
    }
    return { ok: true }
  }

  let baseBuf: Buffer = Buffer.alloc(0)
  if (opCode !== 'A') {
    const baseShow = await runGitBinary(baseRepoCwd, ['show', `${baseSha}:${oldPosix}`])
    if (baseShow.code === 0) baseBuf = baseShow.stdout
  }
  const isBinary = isBinaryBuffer(curBuf) || isBinaryBuffer(baseBuf) || isBinaryBuffer(wtBuf)
  if (!isBinary) {
    if (existsSync(dstPath) && buffersMatchContent(curBuf, baseBuf)) {
      writes.set(relPosix, { buf: wtBuf, mode: wtMode })
      appliedSet.add(relPosix)
    } else if (curExists && buffersMatchContent(curBuf, wtBuf)) {
      // identical after LF normalization
    } else {
      const merged = await mergeTextThreeWay(tmpDir, nextCounter(), relPosix, curBuf, baseBuf, wtBuf)
      if (!merged.ok) return { ok: false, summary: `合入 ${workerName} 时存在冲突：${relPosix}`, conflict: merged.conflict }
      writes.set(relPosix, { buf: merged.buf, mode: getFileMode(curSrcPath) ?? wtMode })
      appliedSet.add(relPosix)
    }
  } else if (existsSync(dstPath) && curBuf.equals(baseBuf)) {
    writes.set(relPosix, { buf: wtBuf, mode: wtMode })
    appliedSet.add(relPosix)
  } else {
    return { ok: false, summary: `二进制文件合并冲突：${relPosix}`, conflict: `二进制文件 3-way 合并冲突 (${relPosix})` }
  }

  if (opCode === 'R' && oldPosix !== relPosix && (includeSet === undefined || includeSet.has(oldPosix)) && existsSync(oldDstPath)) {
    deletes.push(oldPosix)
    appliedSet.add(oldPosix)
    onRenameDeleteOld?.(oldPosix)
  }
  return { ok: true }
}

/** Compute index-free 3-way merge plan for a mirrored WSL2 ext4 worktree. */
export async function computeWslMergePlan(
  rootCwd: string,
  targetDir: string,
  workerName: string,
  wslHandle: WslExt4WorktreeHandle,
  manifest: UntrackedManifest,
  explicitBaseSha?: string,
  includeFiles?: readonly string[],
): Promise<MergePlanOutcome> {
  const baseSha = explicitBaseSha ?? wslHandle.baseSha
  if (!SAFE_GIT_SHA_RE.test(baseSha)) {
    return { ok: false, summary: `非法的基准提交 SHA：${baseSha}`, conflict: 'Invalid baseSha format' }
  }
  const inc = normalizeIncludeSet(rootCwd, includeFiles)
  if (!inc.ok) return { ok: false, summary: `includeFiles 参数无效：${inc.error}`, conflict: inc.error }
  const includeSet = inc.set
  if (includeSet !== undefined && includeSet.size === 0) {
    return { ok: true, baseSha, writes: new Map(), deletes: [], appliedFiles: [], wtHashes: {} }
  }

  const stagingDir = mkdtempSync(join(tmpdir(), 'dsh-wsl-stage-'))
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-swarm-merge-'))
  const writes = new Map<string, PlannedWrite>()
  const deletes: string[] = []
  const appliedSet = new Set<string>()
  const wtHashes: Record<string, string> = {}
  let counter = 0
  const nextCounter = () => { counter += 1; return counter }

  try {
    const exported = await exportWslExt4ChangesToStaging({
      distro: wslHandle.distro,
      wslWorkspacePath: wslHandle.wslWorkspacePath,
      baseSha,
      stagingDir,
      includeFiles,
      copiedFiles: manifest.files,
    })
    if (!exported.ok) {
      return { ok: false, summary: `导出 WSL2 ext4 变更失败：${exported.error ?? '未知错误'}`, conflict: exported.error ?? 'export failed' }
    }
    const modifiedPreSet = new Set(exported.modifiedPreExisting)
    for (const op of exported.ops) {
      const relPosix = toPosixRel(op.newPath)
      const oldPosix = toPosixRel(op.oldPath)
      if (op.code === 'D') {
        wtHashes[relPosix] = 'DELETED'
        const del = await planDeleteOp(rootCwd, baseSha, targetDir, oldPosix, relPosix)
        if (!del.ok) return del
        if (del.shouldDelete) { deletes.push(relPosix); appliedSet.add(relPosix) }
        continue
      }
      const stagedFile = join(stagingDir, relPosix)
      let wtBuf: Buffer
      try { wtBuf = readFileSync(stagedFile) } catch {
        return { ok: false, summary: `读取 WSL2 暂存文件失败：${relPosix}`, conflict: `无法读取暂存文件 ${relPosix}` }
      }
      wtHashes[relPosix] = sha256Buffer(wtBuf)
      const wtMode = getFileMode(stagedFile)
      if (modifiedPreSet.has(relPosix)) {
        const res = await planModifiedPreExisting(rootCwd, targetDir, workerName, relPosix, wtBuf, wtMode, manifest.files[relPosix], tmpDir, nextCounter, writes, appliedSet, false)
        if (!res.ok) return res
        continue
      }
      const res = await planWriteOp(rootCwd, baseSha, targetDir, workerName, op.code, oldPosix, relPosix, wtBuf, wtMode, includeSet, tmpDir, nextCounter, writes, deletes, appliedSet, old => { wtHashes[old] = 'DELETED' }, 'WSL2 ')
      if (!res.ok) return res
    }
    return { ok: true, baseSha, writes, deletes, appliedFiles: [...appliedSet], wtHashes }
  } finally {
    try { rmSync(stagingDir, { recursive: true, force: true }) } catch { /* ignore */ }
    try { rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

/** Compute full index-free 3-way merge plan against `targetDir` (dispatches WSL2 transparently). */
export async function computeMergePlan(
  rootCwd: string,
  targetDir: string,
  workerName: string,
  workspacePath: string,
  explicitBaseSha?: string,
  includeFiles?: readonly string[],
): Promise<MergePlanOutcome> {
  const inc = normalizeIncludeSet(rootCwd, includeFiles)
  if (!inc.ok) return { ok: false, summary: `includeFiles 参数无效：${inc.error}`, conflict: inc.error }
  const includeSet = inc.set
  if (includeSet !== undefined && includeSet.size === 0) {
    const manifest = readUntrackedManifest(rootCwd, workerName)
    return { ok: true, baseSha: explicitBaseSha ?? manifest?.baseSha ?? '', writes: new Map(), deletes: [], appliedFiles: [] }
  }

  const manifestForWsl = readUntrackedManifest(rootCwd, workerName)
  if (manifestForWsl?.wsl !== undefined && process.platform === 'win32') {
    return computeWslMergePlan(rootCwd, targetDir, workerName, manifestForWsl.wsl, manifestForWsl, explicitBaseSha, includeFiles)
  }

  const prep = await inspectWorktreeChanges(rootCwd, workerName, workspacePath, explicitBaseSha)
  if (!prep.ok) return prep

  return withTempGitIndex(workspacePath, async (indexEnv) => {
    const staged = await stageBrandNewInTempIndex(workspacePath, indexEnv, prep.brandNewToStage)
    if (!staged.ok) return staged

    const nsRes = await runGit(workspacePath, ['diff', '--name-status', '-z', prep.baseSha], { env: indexEnv })
    if (nsRes.code !== 0) {
      const msg = nsRes.stderr.trim() || 'git diff --name-status failed'
      return { ok: false, summary: `读取工作树变更清单失败：${msg}`, conflict: msg }
    }

    const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-swarm-merge-'))
    const writes = new Map<string, PlannedWrite>()
    const deletes: string[] = []
    const appliedSet = new Set<string>()
    let counter = 0
    const nextCounter = () => { counter += 1; return counter }

    try {
      for (const op of parseNameStatusZ(nsRes.stdout)) {
        const relPosix = toPosixRel(op.newPath)
        const oldPosix = toPosixRel(op.oldPath)
        if (relPosix === SWARM_WORKTREE_DIR || relPosix.startsWith(`${SWARM_WORKTREE_DIR}/`)) continue
        if (relPosix === 'node_modules' || relPosix.startsWith('node_modules/') || relPosix.includes('/node_modules/')) continue
        if (includeSet !== undefined) {
          const keepNew = includeSet.has(relPosix)
          const keepOld = op.code === 'R' && includeSet.has(oldPosix)
          if (!keepNew && !keepOld) continue
          if (op.code === 'R' && !keepNew && keepOld) {
            const del = await planDeleteOp(workspacePath, prep.baseSha, targetDir, oldPosix, oldPosix)
            if (!del.ok) return del
            if (del.shouldDelete) { deletes.push(oldPosix); appliedSet.add(oldPosix) }
            continue
          }
        }
        if (op.code === 'D') {
          const del = await planDeleteOp(workspacePath, prep.baseSha, targetDir, oldPosix, relPosix)
          if (!del.ok) return del
          if (del.shouldDelete) { deletes.push(relPosix); appliedSet.add(relPosix) }
          continue
        }
        const wtFilePath = join(workspacePath, relPosix)
        let wtBuf: Buffer
        try { wtBuf = readFileSync(wtFilePath) } catch {
          return { ok: false, summary: `读取工作树文件失败：${relPosix}`, conflict: `无法读取工作树文件 ${relPosix}` }
        }
        const res = await planWriteOp(workspacePath, prep.baseSha, targetDir, workerName, op.code, oldPosix, relPosix, wtBuf, getFileMode(wtFilePath), includeSet, tmpDir, nextCounter, writes, deletes, appliedSet)
        if (!res.ok) return res
      }

      for (const relItem of prep.modifiedPreExisting) {
        const relPosix = toPosixRel(relItem)
        if (includeSet !== undefined && !includeSet.has(relPosix)) continue
        const wtFilePath = join(workspacePath, relItem)
        let wtBuf: Buffer
        try { wtBuf = readFileSync(wtFilePath) } catch {
          return { ok: false, summary: `读取工作树未跟踪文件失败：${relPosix}`, conflict: `无法读取工作树文件 ${relPosix}` }
        }
        const res = await planModifiedPreExisting(rootCwd, targetDir, workerName, relPosix, wtBuf, getFileMode(wtFilePath), prep.manifest?.files[relPosix], tmpDir, nextCounter, writes, appliedSet, true)
        if (!res.ok) return res
      }

      return { ok: true, baseSha: prep.baseSha, writes, deletes, appliedFiles: [...appliedSet] }
    } finally {
      try { rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  })
}
