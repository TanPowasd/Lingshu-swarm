/**
 * Built-in isolated WSL2 ext4 bidirectional worktree mirror protocol.
 * Delegates all WSL2 invocations, distro validation, and clean-root/worktree guards to `modules/proc`.
 *
 * @module dsh-swarm/modules/workspace/git-wsl
 */

import { createHash, randomBytes } from 'node:crypto'
import { lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_WSL_DISTRO,
  isBuildArtifactPath,
  isPathOutsideOwnedPaths,
} from '../../protocol/index.js'
import {
  WSL_CLEAN_ROOT_GUARD,
  WSL_WORKTREE_SCOPE_GUARD,
  assertSafeWslDistro,
  assertSafeWslWorktreePath,
  runWslBash,
  windowsPathToWslPath,
} from '../proc/index.js'
import { parseNameStatusZ, runGitBinary } from './git-local.js'
import type {
  CreateWslExt4WorktreeParams,
  CreateWslExt4WorktreeResult,
  RemoveWslExt4WorktreeParams,
  WslDiffFileEntry,
  WslExportChangesParams,
  WslExportChangesResult,
  WslExportOp,
  WslGetFileDiffParams,
  WslGetFileDiffResult,
  WslPreviewDiffParams,
  WslPreviewDiffResult,
} from './git-wsl-types.js'
import { assertSafeWorktreeName, sha256Buffer } from './lock.js'
import { buildTarArchive, extractTarArchiveToDir, validateSafeArchiveRelPosix } from './tar.js'
import {
  MAX_PREVIEW_DIFF_CHARS,
  MAX_UNTRACKED_COPY_BYTES,
  SAFE_GIT_SHA_RE,
  SAFE_REPO_HASH_RE,
  SWARM_WORKTREE_DIR,
} from './types.js'

export * from './git-wsl-types.js'

function assertSafeSha(sha: string): void {
  if (!SAFE_GIT_SHA_RE.test(sha)) {
    throw new Error(`dsh-swarm: 非法 Git SHA "${sha}"`)
  }
}

function assertSafeRepoHash(repoHash: string): void {
  if (!SAFE_REPO_HASH_RE.test(repoHash)) {
    throw new Error(`dsh-swarm: 非法仓库哈希 "${repoHash}"`)
  }
}

function computeRepoHash(rootCwd: string): string {
  return createHash('sha256').update(resolve(rootCwd)).digest('hex').slice(0, 16)
}

function parseWslOps(stdout: string): WslExportOp[] {
  return parseNameStatusZ(stdout).map(op => ({
    code: op.code === 'R' ? 'R' : op.code === 'C' ? 'C' : op.code === 'A' ? 'A' : op.code === 'D' ? 'D' : 'M',
    oldPath: op.oldPath,
    newPath: op.newPath,
  }))
}

async function resolveWslSafeBaseSha(rootCwd: string, explicitBaseSha?: string): Promise<string> {
  if (explicitBaseSha && SAFE_GIT_SHA_RE.test(explicitBaseSha)) return explicitBaseSha
  const headRes = await runGitBinary(rootCwd, ['rev-parse', '--verify', 'HEAD'])
  if (headRes.code !== 0) {
    throw new Error(`dsh-swarm: 无法解析主仓 HEAD：${headRes.stderr.trim()}`)
  }
  const headSha = headRes.stdout.toString('utf8').trim()
  const dirtyRes = await runGitBinary(rootCwd, ['status', '--porcelain', '--untracked-files=no'])
  const hasDirty = dirtyRes.code === 0 && dirtyRes.stdout.toString('utf8').trim().length > 0
  const stashRes = await runGitBinary(rootCwd, [
    '-c', 'user.name=dsh-swarm',
    '-c', 'user.email=dsh-swarm@local',
    'stash', 'create',
  ])
  if (hasDirty && stashRes.code !== 0) {
    throw new Error(`dsh-swarm: git stash create 失败：${stashRes.stderr.trim()}`)
  }
  const stashSha = stashRes.stdout.toString('utf8').trim()
  return stashSha && SAFE_GIT_SHA_RE.test(stashSha) ? stashSha : headSha
}

async function collectSmallUntrackedEntries(
  rootCwd: string,
): Promise<{ entries: Array<{ relPosix: string; buf: Buffer; mode?: number }>; hashes: Record<string, string> }> {
  const entries: Array<{ relPosix: string; buf: Buffer; mode?: number }> = []
  const hashes: Record<string, string> = {}
  const listRes = await runGitBinary(rootCwd, ['ls-files', '--others', '--exclude-standard', '-z'])
  if (listRes.code !== 0 || listRes.stdout.byteLength === 0) return { entries, hashes }

  for (const raw of listRes.stdout.toString('utf8').split('\0').filter(Boolean)) {
    const safeRel = validateSafeArchiveRelPosix(raw)
    if (!safeRel) continue
    const abs = join(rootCwd, safeRel)
    try {
      const st = lstatSync(abs)
      if (!st.isFile() || st.size > MAX_UNTRACKED_COPY_BYTES) continue
      const buf = readFileSync(abs)
      entries.push({ relPosix: safeRel, buf, mode: 0o644 })
      hashes[safeRel] = sha256Buffer(buf)
    } catch {
      // skip unreadable file
    }
  }
  return { entries, hashes }
}

/**
 * Mirror `rootCwd`'s snapshot (`baseSha`) into an isolated WSL2 ext4 bare repo and create
 * a fast native Linux `git worktree` under `$CLEAN_ROOT/wt/<repoHash>/<workerName>`.
 */
export async function createWslExt4Worktree(
  params: CreateWslExt4WorktreeParams,
): Promise<CreateWslExt4WorktreeResult> {
  assertSafeWorktreeName(params.workerName)
  const distro = assertSafeWslDistro(params.distro ?? DEFAULT_WSL_DISTRO)
  const repoHash = computeRepoHash(params.rootCwd)
  const baseSha = await resolveWslSafeBaseSha(params.rootCwd, params.baseSha)
  assertSafeSha(baseSha)

  const initScript = [
    'set -euo pipefail',
    WSL_CLEAN_ROOT_GUARD,
    'REPO_HASH="$1"; BASE_SHA="$2"',
    'BARE="$CLEAN_ROOT/wt-repos/$REPO_HASH.git"',
    'mkdir -p "$CLEAN_ROOT/wt-repos" "$CLEAN_ROOT/wt/$REPO_HASH"',
    'if [ ! -d "$BARE" ]; then git init --bare -q "$BARE"; fi',
    'HAS_BASE=0',
    'if git -C "$BARE" cat-file -e "${BASE_SHA}^{commit}" 2>/dev/null; then HAS_BASE=1; fi',
    'LATEST="$(git -C "$BARE" rev-parse --verify -q refs/dsh-swarm/latest 2>/dev/null || true)"',
    'printf "CLEAN_ROOT=%s\\nBARE=%s\\nHAS_BASE=%s\\nLATEST=%s\\n" "$CLEAN_ROOT" "$BARE" "$HAS_BASE" "$LATEST"',
  ].join('\n')

  const initRes = await runWslBash(distro, initScript, [repoHash, baseSha], { timeoutMs: 20_000 })
  if (initRes.code !== 0) {
    throw new Error(`dsh-swarm: 初始化 WSL2 ext4 裸仓失败：${initRes.stderr.trim()}`)
  }

  const kv: Record<string, string> = {}
  for (const line of initRes.stdout.toString('utf8').split(/\r?\n/)) {
    const eq = line.indexOf('=')
    if (eq > 0) kv[line.slice(0, eq)] = line.slice(eq + 1).trim()
  }
  const cleanRoot = kv.CLEAN_ROOT
  const bareRepoPath = kv.BARE
  const hasBase = kv.HAS_BASE === '1'
  const prevLatest = kv.LATEST && SAFE_GIT_SHA_RE.test(kv.LATEST) ? kv.LATEST : undefined
  if (!cleanRoot || !bareRepoPath) {
    throw new Error('dsh-swarm: WSL2 裸仓探针返回缺少 CLEAN_ROOT 或 BARE')
  }

  if (!hasBase) {
    const tmpRef = `refs/dsh-swarm/tmp-bundle-${randomBytes(4).toString('hex')}`
    const bundleDir = mkdtempSync(join(tmpdir(), 'dsh-wsl-bundle-'))
    const bundleWinPath = join(bundleDir, 'sync.bundle')
    try {
      const upd = await runGitBinary(params.rootCwd, ['update-ref', tmpRef, baseSha])
      if (upd.code !== 0) {
        throw new Error(`dsh-swarm: 创建临时 bundle ref 失败：${upd.stderr.trim()}`)
      }
      let useIncremental = false
      if (prevLatest && prevLatest !== baseSha) {
        const anc = await runGitBinary(params.rootCwd, ['merge-base', '--is-ancestor', prevLatest, baseSha])
        if (anc.code === 0) useIncremental = true
      }
      let bundleRes = useIncremental
        ? await runGitBinary(params.rootCwd, ['bundle', 'create', bundleWinPath, `^${prevLatest}`, tmpRef])
        : await runGitBinary(params.rootCwd, ['bundle', 'create', bundleWinPath, tmpRef])
      if (bundleRes.code !== 0 && useIncremental) {
        bundleRes = await runGitBinary(params.rootCwd, ['bundle', 'create', bundleWinPath, tmpRef])
      }
      if (bundleRes.code !== 0) {
        throw new Error(`dsh-swarm: git bundle create 失败：${bundleRes.stderr.trim()}`)
      }

      const bundleWslPath = windowsPathToWslPath(bundleWinPath)
      const fetchScript = [
        'set -euo pipefail',
        'BARE="$1"; BUNDLE="$2"; TMP_REF="$3"; BASE_SHA="$4"',
        'git -C "$BARE" fetch --quiet --force "$BUNDLE" "$TMP_REF:refs/dsh-swarm/bases/$BASE_SHA"',
        'git -C "$BARE" update-ref refs/dsh-swarm/latest "$BASE_SHA"',
      ].join('\n')
      let fetchRes = await runWslBash(distro, fetchScript, [bareRepoPath, bundleWslPath, tmpRef, baseSha], { timeoutMs: 60_000 })
      if (fetchRes.code !== 0 && useIncremental) {
        const fullRes = await runGitBinary(params.rootCwd, ['bundle', 'create', bundleWinPath, tmpRef])
        if (fullRes.code === 0) {
          fetchRes = await runWslBash(distro, fetchScript, [bareRepoPath, bundleWslPath, tmpRef, baseSha], { timeoutMs: 60_000 })
        }
      }
      if (fetchRes.code !== 0) {
        throw new Error(`dsh-swarm: WSL2 fetch git bundle 失败：${fetchRes.stderr.trim()}`)
      }
    } finally {
      await runGitBinary(params.rootCwd, ['update-ref', '-d', tmpRef]).catch(() => {})
      try { rmSync(bundleDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }

  const wslWorkspacePath = `${cleanRoot}/wt/${repoHash}/${params.workerName}`
  const wtScript = [
    'set -euo pipefail',
    'BARE="$1"; WT="$2"; BASE_SHA="$3"',
    'if [ -e "$WT" ] || [ -L "$WT" ]; then',
    '  find "$WT" -maxdepth 3 -type l -name node_modules -delete 2>/dev/null || true',
    '  git -C "$BARE" worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"',
    'fi',
    'git -C "$BARE" worktree prune',
    'git -C "$BARE" worktree add --quiet --detach "$WT" "$BASE_SHA"',
  ].join('\n')
  const wtRes = await runWslBash(distro, wtScript, [bareRepoPath, wslWorkspacePath, baseSha], { timeoutMs: 30_000 })
  if (wtRes.code !== 0) {
    throw new Error(`dsh-swarm: 创建 WSL2 ext4 worktree 失败：${wtRes.stderr.trim()}`)
  }

  let copiedFiles: Record<string, string> = {}
  const collected = params.untrackedFiles
    ? {
        entries: params.untrackedFiles.filter(e => e.buf.byteLength <= MAX_UNTRACKED_COPY_BYTES),
        hashes: Object.fromEntries(
          params.untrackedFiles.filter(e => e.buf.byteLength <= MAX_UNTRACKED_COPY_BYTES).map(e => [e.relPosix, sha256Buffer(e.buf)]),
        ),
      }
    : await collectSmallUntrackedEntries(params.rootCwd)

  if (collected.entries.length > 0) {
    const tarBuf = buildTarArchive(collected.entries)
    const extractRes = await runWslBash(
      distro,
      'set -euo pipefail; mkdir -p "$1"; tar -xf - -C "$1"',
      [wslWorkspacePath],
      { input: tarBuf, timeoutMs: 30_000 },
    )
    if (extractRes.code === 0) copiedFiles = collected.hashes
  }

  return {
    handle: {
      wslWorkspacePath,
      baseSha,
      repoHash,
      distro,
      cleanRoot,
      bareRepoPath,
      createdAt: Date.now(),
    },
    copiedFiles,
  }
}

const WSL_TEMP_INDEX_SETUP = [
  'TMP_DIR="$(mktemp -d)"',
  'trap \'rm -rf "$TMP_DIR"\' EXIT',
  'IDX_PATH="$(git -C "$WT" rev-parse --git-path index)"',
  'case "$IDX_PATH" in /*) ;; *) IDX_PATH="$WT/$IDX_PATH" ;; esac',
  'if [ -f "$IDX_PATH" ]; then cp -p "$IDX_PATH" "$TMP_DIR/index"; fi',
  'export GIT_INDEX_FILE="$TMP_DIR/index"',
  'git -C "$WT" -c core.quotepath=false ls-files --others --exclude-standard -z > "$TMP_DIR/untracked.z"',
  'if [ -s "$TMP_DIR/untracked.z" ]; then',
  '  tr "\\0" "\\n" < "$TMP_DIR/untracked.z" | grep -vE "^(node_modules(/|$)|\\.dsh-swarm(/|$)|.*/node_modules(/|$))" | tr "\\n" "\\0" > "$TMP_DIR/stage.z" || true',
  '  if [ -s "$TMP_DIR/stage.z" ]; then git -C "$WT" -c core.quotepath=false add -N --pathspec-from-file="$TMP_DIR/stage.z" --pathspec-file-nul; fi',
  'fi',
].join('\n')

function emptyWslPreviewFailure(workerName: string, baseSha: string, err: string): WslPreviewDiffResult {
  return {
    ok: false,
    workerName,
    baseSha,
    added: [],
    modified: [],
    deleted: [],
    files: [],
    fileEntries: [],
    stat: '',
    diff: '',
    truncated: false,
    hasConflict: true,
    summary: err,
    conflict: err,
  }
}

async function computeWslUnchangedHashes(
  distro: string,
  wslWorkspacePath: string,
  paths: readonly string[],
  copiedFiles: Readonly<Record<string, string>>,
): Promise<{ unchanged: Set<string>; modified: string[] }> {
  const unchanged = new Set<string>()
  const modified: string[] = []
  if (paths.length === 0) return { unchanged, modified }
  const hashRes = await runWslBash(
    distro,
    'WT="$1"; shift; for p in "$@"; do if [ -f "$WT/$p" ]; then sha256sum -- "$WT/$p"; fi; done',
    [wslWorkspacePath, ...paths],
    { timeoutMs: 15_000 },
  )
  if (hashRes.code === 0) {
    for (const line of hashRes.stdout.toString('utf8').split(/\r?\n/)) {
      const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim())
      if (!m) continue
      const full = m[2]
      const rel = full.startsWith(`${wslWorkspacePath}/`) ? full.slice(wslWorkspacePath.length + 1) : full
      if (copiedFiles[rel]?.toLowerCase() === m[1].toLowerCase()) unchanged.add(rel)
      else modified.push(rel)
    }
  }
  return { unchanged, modified }
}

/** Compute read-only diff preview inside WSL2 using a throwaway `GIT_INDEX_FILE`. */
export async function previewWslExt4Diff(params: WslPreviewDiffParams): Promise<WslPreviewDiffResult> {
  const distro = assertSafeWslDistro(params.distro ?? DEFAULT_WSL_DISTRO)
  assertSafeSha(params.baseSha)
  assertSafeWslWorktreePath(params.wslWorkspacePath)

  const includeSet = params.includeFiles !== undefined
    ? new Set(params.includeFiles.map(p => p.replace(/\\/g, '/').replace(/^\.\//, '').trim()).filter(Boolean))
    : undefined

  const previewScript = [
    'set -euo pipefail',
    'WT="$1"; BASE_SHA="$2"',
    WSL_WORKTREE_SCOPE_GUARD,
    'if [ ! -d "$WT" ]; then printf "MISSING_WT=1\\n"; exit 0; fi',
    WSL_TEMP_INDEX_SETUP,
    'printf "__DSH_NS__\\n"',
    'git -C "$WT" -c core.quotepath=false diff --name-status -z "$BASE_SHA" | base64 -w0',
    'printf "\\n__DSH_STAT__\\n"',
    'git -C "$WT" -c core.quotepath=false diff --stat "$BASE_SHA"',
    'printf "\\n__DSH_DIFF__\\n"',
    'git -C "$WT" -c core.quotepath=false diff "$BASE_SHA"',
  ].join('\n')

  const res = await runWslBash(distro, previewScript, [params.wslWorkspacePath, params.baseSha], { timeoutMs: 30_000 })
  if (res.code !== 0) {
    const err = res.stderr.trim() || 'WSL2 差异预览失败'
    return { ...emptyWslPreviewFailure(params.workerName, params.baseSha, err), summary: `预览 WSL2 工作树 ${params.workerName} 失败：${err}` }
  }

  const out = res.stdout.toString('utf8')
  if (out.startsWith('MISSING_WT=1')) {
    return {
      ok: true,
      workerName: params.workerName,
      baseSha: params.baseSha,
      added: [],
      modified: [],
      deleted: [],
      files: [],
      fileEntries: [],
      stat: '',
      diff: '',
      truncated: false,
      hasConflict: false,
      summary: `WSL2 工作树 ${params.workerName} 不存在，无可预览差异。`,
    }
  }

  const nsIdx = out.indexOf('__DSH_NS__\n')
  const statIdx = out.indexOf('\n__DSH_STAT__\n')
  const diffIdx = out.indexOf('\n__DSH_DIFF__\n')
  if (nsIdx < 0 || statIdx < 0 || diffIdx < 0) {
    return emptyWslPreviewFailure(params.workerName, params.baseSha, 'WSL2 差异输出格式异常')
  }

  const nsB64 = out.slice(nsIdx + '__DSH_NS__\n'.length, statIdx).trim()
  const nsStdout = nsB64 ? Buffer.from(nsB64, 'base64').toString('utf8') : ''
  const statText = out.slice(statIdx + '\n__DSH_STAT__\n'.length, diffIdx).trim()
  const rawDiff = out.slice(diffIdx + '\n__DSH_DIFF__\n'.length)
  const truncated = rawDiff.length > MAX_PREVIEW_DIFF_CHARS
  const diff = truncated ? rawDiff.slice(0, MAX_PREVIEW_DIFF_CHARS) : rawDiff

  const copiedFiles = params.copiedFiles ?? {}
  const { unchanged: unchangedPre } = await computeWslUnchangedHashes(distro, params.wslWorkspacePath, Object.keys(copiedFiles), copiedFiles)

  const added: string[] = []
  const modified: string[] = []
  const deleted: string[] = []
  const fileEntries: WslDiffFileEntry[] = []
  const seen = new Set<string>()

  for (const op of parseWslOps(nsStdout)) {
    const rel = op.newPath.replace(/\\/g, '/').trim()
    if (!rel || unchangedPre.has(rel)) continue
    if (rel === SWARM_WORKTREE_DIR || rel.startsWith(`${SWARM_WORKTREE_DIR}/`)) continue
    if (rel === 'node_modules' || rel.startsWith('node_modules/') || rel.includes('/node_modules/')) continue
    if (includeSet !== undefined && !includeSet.has(rel)) continue
    if (seen.has(rel)) continue
    seen.add(rel)
    const status: WslDiffFileEntry['status'] = op.code === 'A' ? 'A' : op.code === 'D' ? 'D' : op.code === 'R' ? 'R' : 'M'
    if (status === 'A') added.push(rel)
    else if (status === 'D') deleted.push(rel)
    else modified.push(rel)
    const ownedPathWarning = isPathOutsideOwnedPaths(rel, params.ownedPaths)
    const buildArtifactWarning = isBuildArtifactPath(rel)
    fileEntries.push({
      status,
      path: rel,
      ...(ownedPathWarning ? { ownedPathWarning: true } : {}),
      ...(buildArtifactWarning ? { buildArtifactWarning: true } : {}),
      ...(truncated ? { truncated: true } : {}),
    })
  }

  const files = [...seen]
  const summary = files.length === 0
    ? `WSL2 工作树 ${params.workerName} 暂无待合入改动。`
    : `WSL2 工作树 ${params.workerName} 待合入 ${files.length} 个文件（新增 ${added.length} / 修改 ${modified.length} / 删除 ${deleted.length}）`

  return { ok: true, workerName: params.workerName, baseSha: params.baseSha, added, modified, deleted, files, fileEntries, stat: statText, diff, truncated, hasConflict: false, summary }
}

/** Fetch full untruncated unified diff for one file from a WSL2 ext4 worktree. */
export async function getWslExt4FileDiff(params: WslGetFileDiffParams): Promise<WslGetFileDiffResult> {
  const distro = assertSafeWslDistro(params.distro ?? DEFAULT_WSL_DISTRO)
  assertSafeSha(params.baseSha)
  assertSafeWslWorktreePath(params.wslWorkspacePath)
  const safeRel = validateSafeArchiveRelPosix(params.filePath)
  if (!safeRel) {
    return { ok: false, workerName: params.workerName, filePath: params.filePath, diff: '', truncated: false, error: `非法文件路径 "${params.filePath}"` }
  }

  const script = [
    'set -euo pipefail',
    'WT="$1"; BASE_SHA="$2"; TARGET="$3"',
    WSL_WORKTREE_SCOPE_GUARD,
    'TMP_DIR="$(mktemp -d)"',
    'trap \'rm -rf "$TMP_DIR"\' EXIT',
    'IDX_PATH="$(git -C "$WT" rev-parse --git-path index)"',
    'case "$IDX_PATH" in /*) ;; *) IDX_PATH="$WT/$IDX_PATH" ;; esac',
    'if [ -f "$IDX_PATH" ]; then cp -p "$IDX_PATH" "$TMP_DIR/index"; fi',
    'export GIT_INDEX_FILE="$TMP_DIR/index"',
    'if [ -e "$WT/$TARGET" ] && ! git -C "$WT" ls-files --error-unmatch -- "$TARGET" >/dev/null 2>&1; then',
    '  git -C "$WT" -c core.quotepath=false add -N -- "$TARGET"',
    'fi',
    'git -C "$WT" -c core.quotepath=false diff "$BASE_SHA" -- "$TARGET"',
  ].join('\n')

  const res = await runWslBash(distro, script, [params.wslWorkspacePath, params.baseSha, safeRel], { timeoutMs: 25_000 })
  if (res.code !== 0) {
    return { ok: false, workerName: params.workerName, filePath: safeRel, diff: '', truncated: false, error: res.stderr.trim() || '读取 WSL2 单文件差异失败' }
  }
  return { ok: true, workerName: params.workerName, filePath: safeRel, diff: res.stdout.toString('utf8'), truncated: false }
}

/**
 * Stream WSL2 ext4 candidate changes into a Windows staging directory using `--verbatim-files-from`
 * and pure-TS Tar-Slip-safe archive extraction so callers reuse 3-way merge & atomic rollbacks.
 */
export async function exportWslExt4ChangesToStaging(params: WslExportChangesParams): Promise<WslExportChangesResult> {
  const distro = assertSafeWslDistro(params.distro ?? DEFAULT_WSL_DISTRO)
  assertSafeSha(params.baseSha)
  assertSafeWslWorktreePath(params.wslWorkspacePath)

  const includeSet = params.includeFiles !== undefined
    ? new Set(params.includeFiles.map(p => p.replace(/\\/g, '/').replace(/^\.\//, '').trim()).filter(Boolean))
    : undefined

  const listScript = [
    'set -euo pipefail',
    'WT="$1"; BASE_SHA="$2"',
    WSL_WORKTREE_SCOPE_GUARD,
    'if [ ! -d "$WT" ]; then exit 44; fi',
    WSL_TEMP_INDEX_SETUP,
    'git -C "$WT" -c core.quotepath=false diff --name-status -z "$BASE_SHA"',
  ].join('\n')

  const listRes = await runWslBash(distro, listScript, [params.wslWorkspacePath, params.baseSha], { timeoutMs: 30_000 })
  if (listRes.code === 44) return { ok: true, ops: [], files: [], deleted: [], modifiedPreExisting: [] }
  if (listRes.code !== 0) {
    return { ok: false, ops: [], files: [], deleted: [], modifiedPreExisting: [], error: listRes.stderr.trim() || '列举 WSL2 变更失败' }
  }

  const copiedFiles = params.copiedFiles ?? {}
  const allOps = parseWslOps(listRes.stdout.toString('utf8'))
  const copiedToCheck = allOps
    .filter(op => op.code === 'A' && Object.hasOwn(copiedFiles, op.newPath.replace(/\\/g, '/')))
    .map(op => op.newPath.replace(/\\/g, '/'))
  const { unchanged: unchangedPre, modified: modifiedPreExisting } = await computeWslUnchangedHashes(distro, params.wslWorkspacePath, copiedToCheck, copiedFiles)

  const filteredOps: WslExportOp[] = []
  const toExport: string[] = []
  const deleted: string[] = []

  for (const op of allOps) {
    const newRel = validateSafeArchiveRelPosix(op.newPath)
    if (!newRel || unchangedPre.has(newRel)) continue
    const oldRel = validateSafeArchiveRelPosix(op.oldPath) ?? newRel
    const keepNew = includeSet === undefined || includeSet.has(newRel)
    const keepOld = op.code === 'R' && (includeSet === undefined || includeSet.has(oldRel))
    if (!keepNew && !keepOld) continue
    if (op.code === 'R' && !keepNew && keepOld) {
      filteredOps.push({ code: 'D', oldPath: oldRel, newPath: oldRel })
      deleted.push(oldRel)
      continue
    }
    filteredOps.push({ code: op.code, oldPath: oldRel, newPath: newRel })
    if (op.code === 'D') deleted.push(newRel)
    else {
      toExport.push(newRel)
      if (op.code === 'R' && oldRel !== newRel && keepOld) deleted.push(oldRel)
    }
  }

  if (toExport.length > 0) {
    const tarScript = [
      'set -euo pipefail',
      'WT="$1"; shift',
      WSL_WORKTREE_SCOPE_GUARD,
      'TMP_LIST="$(mktemp)"',
      'trap \'rm -f "$TMP_LIST"\' EXIT',
      'printf "%s\\0" "$@" > "$TMP_LIST"',
      'tar -C "$WT" --verbatim-files-from --null -T "$TMP_LIST" -cf -',
    ].join('\n')
    const tarRes = await runWslBash(distro, tarScript, [params.wslWorkspacePath, ...toExport], { timeoutMs: 45_000 })
    if (tarRes.code !== 0) {
      return { ok: false, ops: [], files: [], deleted: [], modifiedPreExisting: [], error: tarRes.stderr.trim() || '导出 WSL2 变更流失败' }
    }
    extractTarArchiveToDir(tarRes.stdout, params.stagingDir)
  }

  return {
    ok: true,
    ops: filteredOps,
    files: [...new Set([...toExport, ...deleted])],
    deleted: [...new Set(deleted)],
    modifiedPreExisting: [...new Set(modifiedPreExisting)],
  }
}

/** Safely remove an isolated WSL2 ext4 worktree under `$CLEAN_ROOT/wt/<repoHash>/`. */
export async function removeWslExt4Worktree(params: RemoveWslExt4WorktreeParams): Promise<void> {
  const distro = assertSafeWslDistro(params.distro ?? DEFAULT_WSL_DISTRO)
  assertSafeRepoHash(params.repoHash)

  const script = [
    'set -euo pipefail',
    WSL_CLEAN_ROOT_GUARD,
    'REPO_HASH="$1"; WT="$2"',
    'ALLOWED_PREFIX="$CLEAN_ROOT/wt/$REPO_HASH/"',
    'case "$WT" in "$ALLOWED_PREFIX"*) ;; *) printf "ERROR: refusing path outside %s: %s\\n" "$ALLOWED_PREFIX" "$WT" >&2; exit 2 ;; esac',
    'BARE="$CLEAN_ROOT/wt-repos/$REPO_HASH.git"',
    'if [ -e "$WT" ] || [ -L "$WT" ]; then',
    '  if [ -L "$WT" ]; then rm -f "$WT"; else',
    '    find "$WT" -maxdepth 3 -type l -name node_modules -delete 2>/dev/null || true',
    '    if [ -d "$BARE" ]; then git -C "$BARE" worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"; else rm -rf "$WT"; fi',
    '  fi',
    'fi',
    'if [ -d "$BARE" ]; then git -C "$BARE" worktree prune; fi',
  ].join('\n')

  await runWslBash(distro, script, [params.repoHash, params.wslWorkspacePath], { timeoutMs: 20_000 })
}
