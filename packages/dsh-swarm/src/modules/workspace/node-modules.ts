/**
 * Platform-compatible monorepo `node_modules` discovery, junction/symlink linking
 * (depth <= 2), and guaranteed deepest-first safe unlinking before deletion.
 *
 * @module dsh-swarm/modules/workspace/node-modules
 */

import {
  existsSync,
  lstatSync,
  readdirSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { cmpPath, isInsideRoot, lstatExists, toPosixRel } from './lock.js'
import { MAX_NODE_MODULES_DEPTH, SWARM_WORKTREE_DIR, type WorktreeLinkRecord } from './types.js'

const PLATFORM_BINARY_PKG_RE = /^(win32|linux|darwin|freebsd|android|sunos|openbsd|netbsd)-(x64|arm64|ia32|arm|ppc64|s390x|loong64|riscv64)/i
const SKIP_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  SWARM_WORKTREE_DIR,
  'dist',
  'build',
  'out',
  'coverage',
  '.turbo',
  '.next',
  '.nuxt',
  '.cache',
])

/**
 * Probe whether a `node_modules` directory is compatible with the current OS/arch.
 * Prevents linking Windows-only native binaries (e.g. `@esbuild/win32-x64`) into Linux/WSL
 * worktrees or vice versa.
 */
export function isNodeModulesPlatformCompatible(nmDir: string): boolean {
  const targetTriple = `${process.platform}-${process.arch}`.toLowerCase()
  const nativeScopes = ['@esbuild', '@swc', '@rollup']
  for (const scope of nativeScopes) {
    const scopeDir = join(nmDir, scope)
    if (!existsSync(scopeDir)) continue
    let entries: string[]
    try {
      entries = readdirSync(scopeDir)
    } catch {
      continue
    }
    const platformEntries = entries.filter(e => PLATFORM_BINARY_PKG_RE.test(e))
    if (platformEntries.length > 0 && !platformEntries.some(e => e.toLowerCase().startsWith(targetTriple))) {
      return false
    }
  }
  return true
}

function discoverNodeModulesDirs(rootCwd: string, maxDepth = MAX_NODE_MODULES_DEPTH): string[] {
  const found: string[] = []
  const walk = (dir: string, relPrefix: string, depth: number): void => {
    if (existsSync(join(dir, 'node_modules'))) {
      found.push(relPrefix ? `${relPrefix}/node_modules` : 'node_modules')
    }
    if (depth >= maxDepth) return
    let entries: string[]
    try {
      entries = readdirSync(dir, { encoding: 'utf8' })
    } catch {
      return
    }
    for (const entryName of entries) {
      if (SKIP_SCAN_DIRS.has(entryName)) continue
      const fullPath = join(dir, entryName)
      let st: ReturnType<typeof lstatSync>
      try {
        st = lstatSync(fullPath)
      } catch {
        continue
      }
      if (!st.isDirectory() || st.isSymbolicLink()) continue
      walk(fullPath, relPrefix ? `${relPrefix}/${entryName}` : entryName, depth + 1)
    }
  }
  walk(rootCwd, '', 0)
  return found
}

/**
 * Link root and monorepo subpackage `node_modules` (depth <= 2) into `targetDir`
 * via NTFS directory junctions on Windows or `'dir'` symlinks on POSIX.
 */
export function linkCompatibleNodeModules(rootCwd: string, targetDir: string): WorktreeLinkRecord[] {
  const links: WorktreeLinkRecord[] = []
  const linkType: 'junction' | 'dir' = process.platform === 'win32' ? 'junction' : 'dir'
  const nmDirs = discoverNodeModulesDirs(rootCwd, MAX_NODE_MODULES_DEPTH)
  for (const relNm of nmDirs) {
    const srcNm = join(rootCwd, relNm)
    if (!isNodeModulesPlatformCompatible(srcNm)) continue
    const dstNm = join(targetDir, relNm)
    if (!existsSync(dirname(dstNm)) || lstatExists(dstNm)) continue
    try {
      symlinkSync(srcNm, dstNm, linkType)
      links.push({ relPath: toPosixRel(relNm), target: srcNm, type: linkType })
    } catch {
      // Non-fatal: worker still runs without this symlinked node_modules
    }
  }
  return links
}

function unlinkSingleLinkOrThrow(linkPath: string): void {
  let st: ReturnType<typeof lstatSync>
  try {
    st = lstatSync(linkPath)
  } catch {
    return
  }
  if (!st.isSymbolicLink()) return
  try {
    unlinkSync(linkPath)
  } catch {
    try { rmdirSync(linkPath) } catch { /* verified below */ }
  }
  if (lstatExists(linkPath)) {
    throw new Error(`dsh-swarm: 无法安全解除 worktree node_modules 联接 "${linkPath}"，已中止递归删除以防误删主仓依赖`)
  }
}

function findShallowNodeModulesLinks(targetDir: string, maxDepth = MAX_NODE_MODULES_DEPTH): string[] {
  const found: string[] = []
  const walk = (dir: string, relPrefix: string, depth: number): void => {
    try {
      if (lstatSync(join(dir, 'node_modules')).isSymbolicLink()) {
        found.push(relPrefix ? `${relPrefix}/node_modules` : 'node_modules')
      }
    } catch {
      // missing
    }
    if (depth >= maxDepth) return
    let entries: string[]
    try {
      entries = readdirSync(dir, { encoding: 'utf8' })
    } catch {
      return
    }
    for (const entryName of entries) {
      if (entryName === 'node_modules' || entryName === '.git' || entryName === SWARM_WORKTREE_DIR) continue
      const fullPath = join(dir, entryName)
      let st: ReturnType<typeof lstatSync>
      try {
        st = lstatSync(fullPath)
      } catch {
        continue
      }
      if (!st.isDirectory() || st.isSymbolicLink()) continue
      walk(fullPath, relPrefix ? `${relPrefix}/${entryName}` : entryName, depth + 1)
    }
  }
  walk(targetDir, '', 0)
  return found
}

/**
 * Unlink every recorded and discovered `node_modules` junction/symlink inside `targetDir`
 * (deepest-first) before deleting or cleaning the directory. Throws if any link survives.
 */
export function unlinkAllWorktreeLinks(
  targetDir: string,
  recordedLinks?: readonly WorktreeLinkRecord[],
): void {
  const resolvedTarget = resolve(targetDir)
  const relSet = new Set<string>(['node_modules'])
  if (recordedLinks) {
    for (const rec of recordedLinks) {
      if (rec.relPath) relSet.add(toPosixRel(rec.relPath))
    }
  }
  for (const discovered of findShallowNodeModulesLinks(resolvedTarget, MAX_NODE_MODULES_DEPTH)) {
    relSet.add(discovered)
  }
  const ordered = [...relSet].sort((a, b) => b.length - a.length)
  for (const rel of ordered) {
    const candidate = resolve(resolvedTarget, rel)
    if (!isInsideRoot(candidate, resolvedTarget) || cmpPath(candidate) === cmpPath(resolvedTarget)) {
      continue
    }
    unlinkSingleLinkOrThrow(candidate)
  }
}
