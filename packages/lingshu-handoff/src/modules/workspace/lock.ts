/**
 * Managed worktree root resolution, per-repo async mutex, path validation, hashing,
 * and atomic file write helpers shared across the `workspace` and `shadow-verify` modules.
 *
 * @module dsh-swarm/modules/workspace/lock
 */

import { createHash, randomBytes } from 'node:crypto'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import {
  SAFE_LAND_ID_RE,
  SAFE_WORKTREE_NAME_RE,
  SWARM_WORKTREE_DIR,
  WORKTREES_SUBDIR,
  type ManagedWorktreeRoots,
} from './types.js'

/** Shared per-repo in-process Promise mutex map serializing Git worktree operations on `rootCwd`. */
const repoLocks = new Map<string, Promise<void>>()

/**
 * Resolve managed roots for `SEC-4` artifact whitelist and WSL2 native-ext4 worktrees.
 * On WSL/Linux when `rootCwd` resides under `/mnt/<drive>/`, worktrees & shadow tree are
 * placed under `<XDG_CACHE_HOME|tmpdir>/dsh-swarm/wt/<sha256(resolvedRootCwd).slice(0, 16)>`.
 */
export function resolveManagedWorktreeRoots(rootCwd: string): ManagedWorktreeRoots {
  const resolvedRootCwd = resolve(rootCwd)
  const isWslMount = process.platform === 'linux' && /^\/mnt\/[a-z](?:\/|$)/i.test(resolvedRootCwd)
  if (!isWslMount) {
    return { rootCwd: resolvedRootCwd, nativeWtRoot: null }
  }
  const cacheBase = process.env.XDG_CACHE_HOME && isAbsolute(process.env.XDG_CACHE_HOME)
    ? process.env.XDG_CACHE_HOME
    : tmpdir()
  const hash = createHash('sha256').update(resolvedRootCwd).digest('hex').slice(0, 16)
  return {
    rootCwd: resolvedRootCwd,
    nativeWtRoot: join(cacheBase, 'dsh-swarm', 'wt', hash),
  }
}

/** Resolve the directory holding active worker worktrees (native ext4 on WSL `/mnt/*`). */
export function resolveWorktreesBaseDir(rootCwd: string): string {
  const roots = resolveManagedWorktreeRoots(rootCwd)
  return roots.nativeWtRoot !== null
    ? join(roots.nativeWtRoot, WORKTREES_SUBDIR)
    : join(roots.rootCwd, SWARM_WORKTREE_DIR, WORKTREES_SUBDIR)
}

/** Serialize Git/filesystem mutations targeting `rootCwd` across all managers in this process. */
export async function withRepoLock<T>(rootCwd: string, fn: () => Promise<T>): Promise<T> {
  const key = cmpPath(resolve(rootCwd))
  const prev = repoLocks.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((r) => { release = r })
  const chain = prev.then(() => gate, () => gate)
  repoLocks.set(key, chain)
  await prev
  try {
    return await fn()
  } finally {
    release()
    if (repoLocks.get(key) === chain) {
      repoLocks.delete(key)
    }
  }
}

export function sha256Buffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

export function sha256File(filePath: string): string | undefined {
  try {
    return sha256Buffer(readFileSync(filePath))
  } catch {
    return undefined
  }
}

export function toPosixRel(relPath: string): string {
  return relPath.replace(/\\/g, '/')
}

export function normalizeSlashes(p: string): string {
  return p.replace(/^\\\\\?\\/, '').replace(/\\/g, '/')
}

export function cmpPath(p: string): string {
  const stripped = normalizeSlashes(p).replace(/\/+$/, '')
  return process.platform === 'win32' ? stripped.toLowerCase() : stripped
}

export function isInsideRoot(candidate: string, root: string): boolean {
  const c = cmpPath(candidate)
  const r = cmpPath(root)
  return c === r || c.startsWith(`${r}/`)
}

export function isForbiddenWinPath(rawPath: string): boolean {
  if (rawPath.includes('\0')) return true
  const stripped = rawPath.replace(/^(?:\\\\\?\\|\/\/\?\/)(?=[A-Za-z]:[\\/])/, '')
  if (stripped.startsWith('\\\\') || stripped.startsWith('//')) return true
  const afterDrive = /^[A-Za-z]:/.test(stripped) ? stripped.slice(2) : stripped
  return afterDrive.includes(':')
}

export function lstatExists(targetPath: string): boolean {
  try {
    lstatSync(targetPath)
    return true
  } catch {
    return false
  }
}

export function assertSafeWorktreeName(workerName: string): void {
  if (!SAFE_WORKTREE_NAME_RE.test(workerName)) {
    throw new Error(`dsh-swarm: 非法工作树成员名称 "${workerName}"`)
  }
}

export function assertSafeLandId(landId: string): void {
  if (!SAFE_LAND_ID_RE.test(landId)) {
    throw new Error(`dsh-swarm: 非法合入记录编号 "${landId}"`)
  }
}

export function generateLandId(): string {
  return `land-${Date.now()}-${randomBytes(4).toString('hex')}`
}

/**
 * Validate and normalize a repo-relative path for selective `includeFiles`, `getFileDiff`,
 * and rollback manifest entries. Rejects traversal, absolute/drive/UNC/ADS paths, and internal dirs.
 */
export function normalizeRepoRelativePath(rootCwd: string, rawPath: string): string {
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error(`dsh-swarm: 非法相对路径 "${rawPath}"`)
  }
  if (isForbiddenWinPath(trimmed) || isAbsolute(trimmed) || /^[A-Za-z]:/.test(trimmed)) {
    throw new Error(`dsh-swarm: 禁止绝对或设备路径 "${rawPath}"`)
  }
  const posix = toPosixRel(trimmed).replace(/^\.\//, '').replace(/\/+$/, '')
  if (!posix || posix === '.') {
    throw new Error(`dsh-swarm: 非法相对路径 "${rawPath}"`)
  }
  const segments = posix.split('/')
  if (segments.some(seg => seg === '' || seg === '.' || seg === '..')) {
    throw new Error(`dsh-swarm: 路径包含越界或非法段 "${rawPath}"`)
  }
  if (segments[0] === '.git' || segments[0] === SWARM_WORKTREE_DIR || segments[0] === 'node_modules') {
    throw new Error(`dsh-swarm: 禁止操作内部受保护目录 "${rawPath}"`)
  }
  const resolvedRoot = resolve(rootCwd)
  const resolvedTarget = resolve(resolvedRoot, posix)
  if (!isInsideRoot(resolvedTarget, resolvedRoot) || cmpPath(resolvedTarget) === cmpPath(resolvedRoot)) {
    throw new Error(`dsh-swarm: 路径越界仓库根目录 "${rawPath}"`)
  }
  return posix
}

export function isBinaryBuffer(buf: Buffer): boolean {
  return buf.subarray(0, 8192).includes(0)
}

export function buffersMatchContent(a: Buffer, b: Buffer): boolean {
  if (a.equals(b)) return true
  if (isBinaryBuffer(a) || isBinaryBuffer(b)) return false
  return a.toString('utf8').replace(/\r\n/g, '\n') === b.toString('utf8').replace(/\r\n/g, '\n')
}

export function getFileMode(filePath: string): number | undefined {
  try {
    return statSync(filePath).mode & 0o777
  } catch {
    return undefined
  }
}

export function writeFileAtomic(dstPath: string, buf: Buffer, mode?: number): void {
  mkdirSync(dirname(dstPath), { recursive: true })
  const tmpName = `${dstPath}.dsh-tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  let renamed = false
  try {
    writeFileSync(tmpName, buf)
    if (mode !== undefined && process.platform !== 'win32') {
      try { chmodSync(tmpName, mode) } catch { /* non-fatal */ }
    }
    renameSync(tmpName, dstPath)
    renamed = true
  } catch (err) {
    if (lstatExists(tmpName)) {
      try { rmSync(tmpName, { force: true }) } catch { /* ignore */ }
    }
    if (!renamed) throw err
  }
}

export function removeEmptyParentDirs(rootCwd: string, filePath: string): void {
  const resolvedRoot = resolve(rootCwd)
  let dir = dirname(resolve(filePath))
  while (isInsideRoot(dir, resolvedRoot) && cmpPath(dir) !== cmpPath(resolvedRoot)) {
    const rel = toPosixRel(relative(resolvedRoot, dir))
    if (!rel || rel === '.git' || rel.startsWith('.git/') || rel === SWARM_WORKTREE_DIR || rel.startsWith(`${SWARM_WORKTREE_DIR}/`)) {
      break
    }
    try {
      if (readdirSync(dir).length > 0) break
      rmdirSync(dir)
    } catch {
      break
    }
    dir = dirname(dir)
  }
}
