/**
 * Local Git execution helpers, throwaway `GIT_INDEX_FILE` isolation (preserving racy-git
 * `mtime` via `utimesSync`), untracked file copying, and worktree change inspection.
 *
 * @module dsh-swarm/modules/workspace/git-local
 */

import { execFile } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { sha256File, toPosixRel } from './lock.js'
import { readUntrackedManifest } from './manifest.js'
import {
  MAX_UNTRACKED_COPY_BYTES,
  SAFE_GIT_SHA_RE,
  SWARM_WORKTREE_DIR,
  type DiffOp,
  type GitExecOptions,
  type GitExecResult,
  type UntrackedManifest,
} from './types.js'

/** Run `git` with `-c core.quotepath=false` and UTF-8 output (for safe CJK/Unicode paths). */
export async function runGit(
  cwd: string,
  args: readonly string[],
  inputOrOpts?: string | Buffer | GitExecOptions,
): Promise<GitExecResult> {
  const opts: GitExecOptions = typeof inputOrOpts === 'string' || Buffer.isBuffer(inputOrOpts)
    ? { input: inputOrOpts }
    : (inputOrOpts ?? {})
  return new Promise((resolvePromise) => {
    const child = execFile(
      'git',
      ['-c', 'core.quotepath=false', ...args],
      {
        cwd,
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
        encoding: 'utf8',
        ...(opts.env ? { env: opts.env } : {}),
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolvePromise({ code: 0, stdout: stdout ?? '', stderr: stderr ?? '' })
          return
        }
        const err = error as NodeJS.ErrnoException & { code?: number | string }
        resolvePromise({
          code: typeof err.code === 'number' ? err.code : 1,
          stdout: stdout ?? '',
          stderr: stderr || err.message,
        })
      },
    )
    if (opts.input !== undefined && child.stdin) {
      child.stdin.end(opts.input)
    }
  })
}

/** Run `git` with `-c core.quotepath=false` returning raw stdout `Buffer`. */
export async function runGitBinary(
  cwd: string,
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return new Promise((resolvePromise) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=false', ...args],
      {
        cwd,
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
        encoding: 'buffer',
        ...(env ? { env } : {}),
      },
      (error, stdout, stderr) => {
        const outBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? '')
        const errStr = Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr ?? '')
        if (!error) {
          resolvePromise({ code: 0, stdout: outBuf, stderr: errStr })
          return
        }
        const err = error as NodeJS.ErrnoException & { code?: number | string }
        resolvePromise({
          code: typeof err.code === 'number' ? err.code : 1,
          stdout: outBuf,
          stderr: errStr || err.message,
        })
      },
    )
  })
}

/**
 * Run `fn` with a throwaway copy of `workspacePath`'s Git index (`GIT_INDEX_FILE`),
 * ensuring read-only commands and `landTree` NEVER mutate the worker's real index.
 */
export async function withTempGitIndex<T>(
  workspacePath: string,
  fn: (indexEnv: NodeJS.ProcessEnv) => Promise<T>,
): Promise<T> {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-swarm-idx-'))
  const tmpIndex = join(tmpDir, 'index')
  try {
    const idxRes = await runGit(workspacePath, ['rev-parse', '--git-path', 'index'])
    if (idxRes.code === 0 && idxRes.stdout.trim().length > 0) {
      const realIndexPath = resolve(workspacePath, idxRes.stdout.trim())
      if (existsSync(realIndexPath)) {
        const realSt = statSync(realIndexPath)
        copyFileSync(realIndexPath, tmpIndex)
        // Preserve exact index mtime so Git's racy-git check catches same-size, same-tick edits.
        utimesSync(tmpIndex, realSt.atime, realSt.mtime)
      }
    }
    const indexEnv: NodeJS.ProcessEnv = { ...process.env, GIT_INDEX_FILE: tmpIndex }
    return await fn(indexEnv)
  } finally {
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore temp cleanup error
    }
  }
}

export function parseNameStatusZ(stdout: string): DiffOp[] {
  const tokens = stdout.split('\0')
  if (tokens.length > 0 && tokens[tokens.length - 1] === '') tokens.pop()
  const ops: DiffOp[] = []
  for (let i = 0; i < tokens.length; i += 1) {
    const statusTok = tokens[i]
    if (!statusTok) continue
    const code = statusTok[0]
    if (code === 'R' || code === 'C') {
      const oldPath = tokens[i + 1] ?? ''
      const newPath = tokens[i + 2] ?? ''
      i += 2
      if (newPath) ops.push({ code, oldPath, newPath })
    } else {
      const filePath = tokens[i + 1] ?? ''
      i += 1
      if (filePath) ops.push({ code, oldPath: filePath, newPath: filePath })
    }
  }
  return ops
}

/** Ensure `.dsh-swarm/` is listed idempotently in `.git/info/exclude`. */
export async function ensureGitExclude(rootCwd: string): Promise<void> {
  const res = await runGit(rootCwd, ['rev-parse', '--git-common-dir'])
  if (res.code !== 0) return
  const gitCommonDir = resolve(rootCwd, res.stdout.trim())
  const infoDir = join(gitCommonDir, 'info')
  const excludePath = join(infoDir, 'exclude')
  mkdirSync(infoDir, { recursive: true })
  const existing = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : ''
  const lines = existing.split(/\r?\n/).map(l => l.trim())
  if (lines.includes(`${SWARM_WORKTREE_DIR}/`) || lines.includes(SWARM_WORKTREE_DIR)) return
  const suffix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
  writeFileSync(excludePath, `${existing}${suffix}${SWARM_WORKTREE_DIR}/\n`, 'utf8')
}

/**
 * Create a detached commit snapshot of `rootCwd`'s tracked working tree without modifying
 * user branch, index, or stash stack.
 */
export async function snapshotTrackedWorkingTree(
  rootCwd: string,
  headSha: string,
): Promise<{ ok: true; baseSha: string } | { ok: false; reason: string }> {
  const dirtyStatus = await runGit(rootCwd, ['status', '--porcelain', '--untracked-files=no'])
  const hasDirtyTracked = dirtyStatus.code === 0 && dirtyStatus.stdout.trim().length > 0
  let stash = await runGit(rootCwd, [
    '-c', 'user.name=dsh-swarm',
    '-c', 'user.email=dsh-swarm@local',
    'stash', 'create',
  ])
  for (let attempt = 0; attempt < 3 && stash.code !== 0; attempt += 1) {
    await new Promise(r => setTimeout(r, 50 * (attempt + 1)))
    stash = await runGit(rootCwd, [
      '-c', 'user.name=dsh-swarm',
      '-c', 'user.email=dsh-swarm@local',
      'stash', 'create',
    ])
  }
  if (hasDirtyTracked && stash.code !== 0) {
    return {
      ok: false,
      reason: `git stash create 失败（未静默丢弃未提交改动）：${stash.stderr.trim()}`,
    }
  }
  const baseSha = stash.code === 0 && stash.stdout.trim().length > 0
    ? stash.stdout.trim()
    : headSha
  return { ok: true, baseSha }
}

/** Copy small non-ignored untracked files (`<= 2 MiB`) from `rootCwd` to `targetDir`. */
export async function copySmallUntrackedFiles(
  rootCwd: string,
  targetDir: string,
  onCopied?: (relPosix: string, dstFile: string, hash: string) => void,
): Promise<Record<string, string>> {
  const copiedFiles: Record<string, string> = {}
  const untracked = await runGit(rootCwd, ['ls-files', '--others', '--exclude-standard', '-z'])
  if (untracked.code !== 0 || untracked.stdout.length === 0) return copiedFiles

  const items = untracked.stdout.split('\0').filter(Boolean)
  for (const item of items) {
    const relPosix = toPosixRel(item)
    if (relPosix.startsWith(`${SWARM_WORKTREE_DIR}/`) || relPosix === SWARM_WORKTREE_DIR) continue
    if (relPosix === 'node_modules' || relPosix.startsWith('node_modules/') || relPosix.includes('/node_modules/')) continue
    const srcFile = join(rootCwd, item)
    const dstFile = join(targetDir, item)
    try {
      const st = lstatSync(srcFile)
      if (!st.isFile() || st.size > MAX_UNTRACKED_COPY_BYTES) continue
      mkdirSync(dirname(dstFile), { recursive: true })
      copyFileSync(srcFile, dstFile)
      const hash = sha256File(dstFile)
      if (hash !== undefined) {
        copiedFiles[relPosix] = hash
        onCopied?.(relPosix, dstFile, hash)
      }
    } catch {
      // Skip unreadable untracked file rather than failing worktree creation
    }
  }
  return copiedFiles
}

export interface CollectedChanges {
  readonly ok: true
  readonly baseSha: string
  readonly brandNewToStage: string[]
  readonly modifiedPreExisting: string[]
  readonly manifest: UntrackedManifest | undefined
}

export async function inspectWorktreeChanges(
  rootCwd: string,
  workerName: string,
  workspacePath: string,
  explicitBaseSha?: string,
): Promise<CollectedChanges | { readonly ok: false; readonly summary: string; readonly conflict: string }> {
  const manifest = readUntrackedManifest(rootCwd, workerName)
  let baseSha = explicitBaseSha ?? manifest?.baseSha
  if (!baseSha) {
    const headRes = await runGit(workspacePath, ['rev-parse', '--verify', 'HEAD'])
    if (headRes.code !== 0) {
      return {
        ok: false,
        summary: `无法解析工作树 ${workerName} 的基准提交`,
        conflict: headRes.stderr.trim(),
      }
    }
    baseSha = headRes.stdout.trim()
  }
  if (!SAFE_GIT_SHA_RE.test(baseSha)) {
    return {
      ok: false,
      summary: `非法的基准提交 SHA：${baseSha}`,
      conflict: 'Invalid baseSha format',
    }
  }

  const untracked = await runGit(workspacePath, ['ls-files', '--others', '--exclude-standard', '-z'])
  const copiedHashes = manifest?.files ?? {}
  const brandNewToStage: string[] = []
  const modifiedPreExisting: string[] = []

  if (untracked.code === 0 && untracked.stdout.length > 0) {
    const items = untracked.stdout.split('\0').filter(Boolean)
    for (const item of items) {
      const relPosix = toPosixRel(item)
      if (relPosix === 'node_modules' || relPosix.startsWith('node_modules/') || relPosix.includes('/node_modules/')) continue
      if (relPosix === SWARM_WORKTREE_DIR || relPosix.startsWith(`${SWARM_WORKTREE_DIR}/`)) continue

      const initialHash = copiedHashes[relPosix]
      if (initialHash === undefined) {
        if (manifest === undefined && existsSync(join(rootCwd, item))) {
          modifiedPreExisting.push(item)
        } else {
          brandNewToStage.push(item)
        }
      } else {
        const currentWtHash = sha256File(join(workspacePath, item))
        if (currentWtHash !== undefined && currentWtHash !== initialHash) {
          modifiedPreExisting.push(item)
        }
      }
    }
  }

  return { ok: true, baseSha, brandNewToStage, modifiedPreExisting, manifest }
}

export async function stageBrandNewInTempIndex(
  workspacePath: string,
  indexEnv: NodeJS.ProcessEnv,
  brandNewToStage: readonly string[],
): Promise<{ ok: true } | { ok: false; summary: string; conflict: string }> {
  if (brandNewToStage.length === 0) return { ok: true }
  const addRes = await runGit(workspacePath, ['add', '-N', '--', ...brandNewToStage], { env: indexEnv })
  if (addRes.code !== 0) {
    return {
      ok: false,
      summary: `git add -N（临时索引）失败：${addRes.stderr.trim()}`,
      conflict: addRes.stderr.trim(),
    }
  }
  return { ok: true }
}
