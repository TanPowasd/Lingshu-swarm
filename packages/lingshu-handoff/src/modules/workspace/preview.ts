/**
 * Read-only worktree diff preview (`previewLand`), untruncated single-file diff (`getFileDiff`),
 * and unlanded-change check (`hasUnlandedChanges`) using throwaway `GIT_INDEX_FILE` copies.
 *
 * @module dsh-swarm/modules/workspace/preview
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isBuildArtifactPath, isPathOutsideOwnedPaths } from '../../protocol/index.js'
import {
  inspectWorktreeChanges,
  parseNameStatusZ,
  runGit,
  stageBrandNewInTempIndex,
  withTempGitIndex,
} from './git-local.js'
import { getWslExt4FileDiff, previewWslExt4Diff } from './git-wsl.js'
import {
  buffersMatchContent,
  cmpPath,
  normalizeRepoRelativePath,
  resolveWorktreesBaseDir,
  sha256File,
  toPosixRel,
} from './lock.js'
import { baseSnapshotFile, findSlotForWorker, readUntrackedManifest } from './manifest.js'
import {
  computeMergePlan,
  computeWslMergePlan,
  findTruncatedFilesFromDiff,
  normalizeIncludeSet,
  rewriteNoIndexDiffHeaders,
} from './merge.js'
import {
  MAX_PREVIEW_DIFF_CHARS,
  SAFE_WORKTREE_NAME_RE,
  SWARM_WORKTREE_DIR,
  type GetFileDiffResult,
  type HasUnlandedChangesResult,
  type PreviewLandFileEntry,
  type PreviewLandOptions,
  type PreviewLandResult,
} from './types.js'

function emptyPreviewFailure(workerName: string, baseSha: string | undefined, summary: string, conflict: string): PreviewLandResult {
  return {
    ok: false,
    workerName,
    ...(baseSha !== undefined ? { baseSha } : {}),
    added: [],
    modified: [],
    deleted: [],
    files: [],
    fileEntries: [],
    stat: '',
    diff: '',
    truncated: false,
    hasConflict: true,
    summary,
    conflict,
  }
}

export async function executePreviewLand(
  rootCwd: string,
  workerName: string,
  workspacePath: string,
  explicitBaseSha?: string,
  options?: PreviewLandOptions,
): Promise<PreviewLandResult> {
  const wslManifest = readUntrackedManifest(rootCwd, workerName)
  if (wslManifest?.wsl !== undefined && process.platform === 'win32') {
    const wslPreview = await previewWslExt4Diff({
      distro: wslManifest.wsl.distro,
      wslWorkspacePath: wslManifest.wsl.wslWorkspacePath,
      workerName,
      baseSha: explicitBaseSha ?? wslManifest.wsl.baseSha,
      ownedPaths: options?.ownedPaths,
      includeFiles: options?.includeFiles,
      copiedFiles: wslManifest.files,
    })
    if (wslPreview.ok && wslPreview.files.length > 0) {
      const checkPlan = await computeWslMergePlan(
        rootCwd,
        rootCwd,
        workerName,
        wslManifest.wsl,
        wslManifest,
        explicitBaseSha,
        options?.includeFiles,
      )
      if (!checkPlan.ok) {
        return {
          ...wslPreview,
          hasConflict: true,
          conflict: checkPlan.conflict,
          summary: `${wslPreview.summary} [存在潜在冲突]`,
        }
      }
    }
    return wslPreview
  }

  if (cmpPath(resolve(rootCwd)) === cmpPath(resolve(workspacePath)) || !existsSync(workspacePath)) {
    return {
      ok: true,
      workerName,
      added: [],
      modified: [],
      deleted: [],
      files: [],
      fileEntries: [],
      stat: '',
      diff: '',
      truncated: false,
      hasConflict: false,
      summary: `成员 ${workerName} 运行于共享目录 (inherit) 或工作树不存在，无可预览差异。`,
    }
  }

  const prep = await inspectWorktreeChanges(rootCwd, workerName, workspacePath, explicitBaseSha)
  if (!prep.ok) return emptyPreviewFailure(workerName, undefined, prep.summary, prep.conflict)

  const inc = normalizeIncludeSet(rootCwd, options?.includeFiles)
  if (!inc.ok) return emptyPreviewFailure(workerName, prep.baseSha, `includeFiles 参数无效：${inc.error}`, inc.error)
  const includeSet = inc.set

  return withTempGitIndex(workspacePath, async (indexEnv) => {
    const staged = await stageBrandNewInTempIndex(workspacePath, indexEnv, prep.brandNewToStage)
    if (!staged.ok) return emptyPreviewFailure(workerName, prep.baseSha, staged.summary, staged.conflict)

    const [statusRes, statRes, textDiffRes] = await Promise.all([
      runGit(workspacePath, ['diff', '--name-status', '-z', prep.baseSha], { env: indexEnv }),
      runGit(workspacePath, ['diff', '--stat', prep.baseSha], { env: indexEnv }),
      runGit(workspacePath, ['diff', prep.baseSha], { env: indexEnv }),
    ])
    if (statusRes.code !== 0 || textDiffRes.code !== 0) {
      const errMsg = (statusRes.stderr || textDiffRes.stderr).trim()
      return emptyPreviewFailure(workerName, prep.baseSha, `预览工作树 ${workerName} 差异失败：${errMsg}`, errMsg)
    }

    const rawDiff = textDiffRes.code === 0 ? textDiffRes.stdout : ''
    const truncated = rawDiff.length > MAX_PREVIEW_DIFF_CHARS
    const diff = truncated ? rawDiff.slice(0, MAX_PREVIEW_DIFF_CHARS) : rawDiff
    const truncatedPaths = truncated ? findTruncatedFilesFromDiff(rawDiff, MAX_PREVIEW_DIFF_CHARS) : new Set<string>()

    const addedSet = new Set<string>()
    const modifiedSet = new Set<string>()
    const deletedSet = new Set<string>()
    const fileEntries: PreviewLandFileEntry[] = []
    const seenEntryPaths = new Set<string>()

    const pushEntry = (status: PreviewLandFileEntry['status'], filePath: string): void => {
      if (seenEntryPaths.has(filePath)) return
      seenEntryPaths.add(filePath)
      const ownedPathWarning = isPathOutsideOwnedPaths(filePath, options?.ownedPaths)
      const buildArtifactWarning = isBuildArtifactPath(filePath)
      const fileTruncated = truncatedPaths.has(filePath)
      fileEntries.push({
        status,
        path: filePath,
        ...(ownedPathWarning ? { ownedPathWarning: true } : {}),
        ...(buildArtifactWarning ? { buildArtifactWarning: true } : {}),
        ...(fileTruncated ? { truncated: true } : {}),
      })
    }

    for (const op of parseNameStatusZ(statusRes.stdout)) {
      const filePath = toPosixRel(op.newPath.trim())
      if (!filePath) continue
      if (filePath === SWARM_WORKTREE_DIR || filePath.startsWith(`${SWARM_WORKTREE_DIR}/`)) continue
      if (filePath === 'node_modules' || filePath.startsWith('node_modules/') || filePath.includes('/node_modules/')) continue
      if (includeSet !== undefined && !includeSet.has(filePath)) continue
      if (op.code === 'A') { addedSet.add(filePath); pushEntry('A', filePath) }
      else if (op.code === 'D') { deletedSet.add(filePath); pushEntry('D', filePath) }
      else if (op.code === 'R') { modifiedSet.add(filePath); pushEntry('R', filePath) }
      else { modifiedSet.add(filePath); pushEntry('M', filePath) }
    }

    for (const relItem of prep.modifiedPreExisting) {
      const posix = toPosixRel(relItem)
      if (includeSet !== undefined && !includeSet.has(posix)) continue
      const isMod = existsSync(join(rootCwd, relItem))
      if (isMod) modifiedSet.add(posix)
      else addedSet.add(posix)
      pushEntry(isMod ? 'M' : 'A', posix)
    }

    const added = [...addedSet]
    const modified = [...modifiedSet]
    const deleted = [...deletedSet]
    const files = [...new Set([...added, ...modified, ...deleted])]

    let statText = statRes.code === 0 ? statRes.stdout.trim() : ''
    const filteredPreExisting = prep.modifiedPreExisting.map(toPosixRel).filter(p => includeSet === undefined || includeSet.has(p))
    if (filteredPreExisting.length > 0) {
      const extraLines = filteredPreExisting.map(p => ` ${p} | (untracked copy modified)`)
      statText = statText ? `${statText}\n${extraLines.join('\n')}` : extraLines.join('\n')
    }

    let hasConflict = false
    let conflict: string | undefined
    if (files.length > 0) {
      const mergeCheck = await computeMergePlan(rootCwd, rootCwd, workerName, workspacePath, prep.baseSha, options?.includeFiles)
      if (!mergeCheck.ok) { hasConflict = true; conflict = mergeCheck.conflict }
    }

    const summary = files.length === 0
      ? `成员 ${workerName} 的工作树暂无待合入改动。`
      : `成员 ${workerName} 待合入 ${files.length} 个文件（新增 ${added.length} / 修改 ${modified.length} / 删除 ${deleted.length}）${hasConflict ? ' [存在潜在冲突]' : ''}`

    return {
      ok: true,
      workerName,
      baseSha: prep.baseSha,
      added,
      modified,
      deleted,
      files,
      fileEntries,
      stat: statText,
      diff,
      truncated,
      hasConflict,
      summary,
      ...(conflict !== undefined ? { conflict } : {}),
    }
  })
}

export async function executeGetFileDiff(
  rootCwd: string,
  workerName: string,
  workspacePath: string,
  filePath: string,
  explicitBaseSha?: string,
): Promise<GetFileDiffResult> {
  let relPosix: string
  try {
    relPosix = normalizeRepoRelativePath(rootCwd, filePath)
  } catch (err) {
    return { ok: false, workerName, filePath, diff: '', truncated: false, error: err instanceof Error ? err.message : String(err) }
  }

  const wslManifest = readUntrackedManifest(rootCwd, workerName)
  if (wslManifest?.wsl !== undefined && process.platform === 'win32') {
    return getWslExt4FileDiff({
      distro: wslManifest.wsl.distro,
      wslWorkspacePath: wslManifest.wsl.wslWorkspacePath,
      workerName,
      baseSha: explicitBaseSha ?? wslManifest.wsl.baseSha,
      filePath: relPosix,
    })
  }

  if (cmpPath(resolve(rootCwd)) === cmpPath(resolve(workspacePath)) || !existsSync(workspacePath)) {
    return { ok: false, workerName, filePath: relPosix, diff: '', truncated: false, error: `工作树 ${workerName} 不存在或运行于 inherit 共享目录` }
  }

  const prep = await inspectWorktreeChanges(rootCwd, workerName, workspacePath, explicitBaseSha)
  if (!prep.ok) return { ok: false, workerName, filePath: relPosix, diff: '', truncated: false, error: prep.conflict }

  if (prep.modifiedPreExisting.some(p => toPosixRel(p) === relPosix)) {
    const wtFile = join(workspacePath, relPosix)
    const initialHash = prep.manifest?.files[relPosix]
    const snapPath = initialHash !== undefined ? baseSnapshotFile(rootCwd, workerName, initialHash) : ''
    const basePath = snapPath && existsSync(snapPath)
      ? snapPath
      : (existsSync(join(rootCwd, relPosix)) ? join(rootCwd, relPosix) : '')
    if (!basePath) {
      return { ok: false, workerName, filePath: relPosix, diff: '', truncated: false, error: `缺少基准快照，无法计算未跟踪文件 ${relPosix} 的差异` }
    }
    const diffRes = await runGit(workspacePath, ['diff', '--no-index', '--', basePath, wtFile])
    if (diffRes.code !== 0 && diffRes.code !== 1) {
      return { ok: false, workerName, filePath: relPosix, diff: '', truncated: false, error: diffRes.stderr.trim() }
    }
    return { ok: true, workerName, filePath: relPosix, diff: rewriteNoIndexDiffHeaders(diffRes.stdout, relPosix), truncated: false }
  }

  return withTempGitIndex(workspacePath, async (indexEnv) => {
    if (prep.brandNewToStage.some(p => toPosixRel(p) === relPosix)) {
      const staged = await stageBrandNewInTempIndex(workspacePath, indexEnv, [relPosix])
      if (!staged.ok) return { ok: false, workerName, filePath: relPosix, diff: '', truncated: false, error: staged.conflict }
    }
    const diffRes = await runGit(workspacePath, ['diff', prep.baseSha, '--', relPosix], { env: indexEnv })
    if (diffRes.code !== 0) {
      return { ok: false, workerName, filePath: relPosix, diff: '', truncated: false, error: diffRes.stderr.trim() }
    }
    return { ok: true, workerName, filePath: relPosix, diff: diffRes.stdout, truncated: false }
  })
}

export async function executeHasUnlandedChanges(
  rootCwd: string,
  workerName: string,
  workspacePath?: string,
  explicitBaseSha?: string,
): Promise<HasUnlandedChangesResult> {
  if (!SAFE_WORKTREE_NAME_RE.test(workerName)) {
    return { hasChanges: false, files: [], error: `非法工作树成员名称 "${workerName}"` }
  }
  const resolvedRoot = resolve(rootCwd)
  const manifest = readUntrackedManifest(rootCwd, workerName)
  if (manifest?.wsl !== undefined && process.platform === 'win32') {
    const wslCheck = await previewWslExt4Diff({
      distro: manifest.wsl.distro,
      wslWorkspacePath: manifest.wsl.wslWorkspacePath,
      workerName,
      baseSha: explicitBaseSha ?? manifest.wsl.baseSha,
      copiedFiles: manifest.files,
    })
    if (!wslCheck.ok) return { hasChanges: false, files: [], error: wslCheck.conflict ?? wslCheck.summary }
    if (wslCheck.files.length === 0) return { hasChanges: false, files: [] }
    const landedWtHashes = manifest.landedWtHashes ?? {}
    if (Object.keys(landedWtHashes).length === 0) return { hasChanges: true, files: wslCheck.files }
    const planCheck = await computeWslMergePlan(rootCwd, rootCwd, workerName, manifest.wsl, manifest, explicitBaseSha)
    if (!planCheck.ok) return { hasChanges: true, files: wslCheck.files }
    const unlanded: string[] = []
    for (const rel of wslCheck.files) {
      const sig = planCheck.wtHashes?.[rel]
      if (sig !== undefined && landedWtHashes[rel] === sig) continue
      unlanded.push(rel)
    }
    return { hasChanges: unlanded.length > 0, files: unlanded }
  }

  const slotName = manifest?.slotName ?? findSlotForWorker(rootCwd, workerName)
  const resolvedWt = workspacePath
    ? resolve(workspacePath)
    : manifest?.workspacePath
      ? resolve(manifest.workspacePath)
      : resolve(resolveWorktreesBaseDir(rootCwd), slotName ?? workerName)

  if (cmpPath(resolvedRoot) === cmpPath(resolvedWt) || !existsSync(resolvedWt)) {
    return { hasChanges: false, files: [] }
  }

  const prep = await inspectWorktreeChanges(rootCwd, workerName, resolvedWt, explicitBaseSha)
  if (!prep.ok) return { hasChanges: false, files: [], error: prep.conflict }

  return withTempGitIndex(resolvedWt, async (indexEnv) => {
    const staged = await stageBrandNewInTempIndex(resolvedWt, indexEnv, prep.brandNewToStage)
    if (!staged.ok) return { hasChanges: false, files: [], error: staged.conflict }
    const nsRes = await runGit(resolvedWt, ['diff', '--name-status', '-z', prep.baseSha], { env: indexEnv })
    if (nsRes.code !== 0) return { hasChanges: false, files: [], error: nsRes.stderr.trim() }

    const unlanded = new Set<string>()
    const landedWtHashes = manifest?.landedWtHashes ?? {}
    for (const op of parseNameStatusZ(nsRes.stdout)) {
      const relPosix = toPosixRel(op.newPath)
      const oldPosix = toPosixRel(op.oldPath)
      if (relPosix === SWARM_WORKTREE_DIR || relPosix.startsWith(`${SWARM_WORKTREE_DIR}/`)) continue
      if (relPosix === 'node_modules' || relPosix.startsWith('node_modules/') || relPosix.includes('/node_modules/')) continue

      const rootDst = join(resolvedRoot, relPosix)
      const wtFile = join(resolvedWt, relPosix)
      if (op.code === 'D') {
        if (landedWtHashes[relPosix] === 'DELETED') continue
        if (existsSync(rootDst)) unlanded.add(relPosix)
        continue
      }
      const wtSig = sha256File(wtFile)
      if (wtSig !== undefined && landedWtHashes[relPosix] === wtSig) continue
      if (!existsSync(rootDst)) { unlanded.add(relPosix); continue }
      try {
        if (!buffersMatchContent(readFileSync(wtFile), readFileSync(rootDst))) unlanded.add(relPosix)
      } catch {
        unlanded.add(relPosix)
      }
      if (op.code === 'R' && oldPosix !== relPosix && landedWtHashes[oldPosix] !== 'DELETED' && existsSync(join(resolvedRoot, oldPosix))) {
        unlanded.add(oldPosix)
      }
    }

    for (const relItem of prep.modifiedPreExisting) {
      const relPosix = toPosixRel(relItem)
      const rootDst = join(resolvedRoot, relItem)
      const wtFile = join(resolvedWt, relItem)
      const wtSig = sha256File(wtFile)
      if (wtSig !== undefined && landedWtHashes[relPosix] === wtSig) continue
      if (!existsSync(rootDst)) { unlanded.add(relPosix); continue }
      try {
        if (!buffersMatchContent(readFileSync(wtFile), readFileSync(rootDst))) unlanded.add(relPosix)
      } catch {
        unlanded.add(relPosix)
      }
    }

    const files = [...unlanded]
    return { hasChanges: files.length > 0, files }
  })
}
