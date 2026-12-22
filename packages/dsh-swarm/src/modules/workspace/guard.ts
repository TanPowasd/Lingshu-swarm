/**
 * Non-Git `inherit` fallback: symlink/junction-safe canonical path resolver,
 * `apply_patch` target extractor, and monotonic `ownedPaths` write-scope guard.
 *
 * @module dsh-swarm/modules/workspace/guard
 */

import { lstatSync, readlinkSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, win32 } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { isForbiddenWinPath, isInsideRoot, normalizeSlashes, toPosixRel } from './lock.js'
import { MAX_SYMLINK_DEPTH } from './types.js'

/**
 * Canonicalize `rawPath` relative to `workspaceRoot` by walking upward to the deepest existing
 * entry (`lstatSync` so dangling symlinks are ALSO resolved via `readlinkSync`!) and calling
 * `fs.realpathSync.native()`, preventing symlink/junction/dangling-symlink escapes.
 */
export function canonicalizeTargetPath(workspaceRoot: string, rawPath: string, depth = 0): string {
  if (depth > MAX_SYMLINK_DEPTH) {
    throw new Error('dsh-swarm: symlink resolution depth exceeded')
  }
  const cleanRaw = rawPath.replace(/^(?:\\\\\?\\|\/\/\?\/)(?=[A-Za-z]:[\\/])/, '')
  const resolved = isAbsolute(cleanRaw) ? resolve(cleanRaw) : resolve(workspaceRoot, cleanRaw)
  const missing: string[] = []
  let cursor = resolved

  while (true) {
    let st: ReturnType<typeof lstatSync> | undefined
    try {
      st = lstatSync(cursor)
    } catch {
      st = undefined
    }
    if (st !== undefined) {
      try {
        const real = realpathSync.native(cursor)
        return normalizeSlashes(missing.length > 0 ? join(real, ...missing.reverse()) : real)
      } catch {
        if (st.isSymbolicLink()) {
          const linkTarget = readlinkSync(cursor)
          const resolvedLink = isAbsolute(linkTarget) ? linkTarget : resolve(dirname(cursor), linkTarget)
          const canonicalLink = canonicalizeTargetPath(dirname(cursor), resolvedLink, depth + 1)
          return normalizeSlashes(missing.length > 0 ? join(canonicalLink, ...missing.reverse()) : canonicalLink)
        }
      }
    }
    const parent = dirname(cursor)
    if (parent === cursor) return normalizeSlashes(resolved)
    const base = process.platform === 'win32' ? win32.basename(cursor) : cursor.slice(parent.length).replace(/^[/\\]+/, '')
    missing.push(base)
    cursor = parent
  }
}

/** Extract all mutated file paths from `apply_patch` input headers (including leading whitespace). */
export function extractApplyPatchPaths(patchText: string): string[] {
  const paths: string[] = []
  const re = /^\s*\*\*\*\s+(?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/gmu
  let match: RegExpExecArray | null
  while ((match = re.exec(patchText)) !== null) {
    const p = match[1].trim()
    if (p.length > 0) paths.push(p)
  }
  return paths
}

/**
 * Install a monotonic `agent.ctx.tools.guard()` restricting `write`, `edit`, `apply_patch`,
 * and mutating `str_replace_editor` calls to `ownedPaths` inside `workspaceRoot`.
 */
export function installOwnedPathsGuard(
  agentCtx: Context,
  workspaceRoot: string,
  ownedPaths: readonly string[],
): () => void {
  const canonicalRoot = canonicalizeTargetPath(workspaceRoot, '.')
  const canonicalOwned = ownedPaths
    .map(p => p.trim())
    .filter(Boolean)
    .filter(p => !isForbiddenWinPath(p))
    .map(p => canonicalizeTargetPath(canonicalRoot, p))

  return agentCtx.tools.guard((exec) => {
    const name = exec.name
    if (name !== 'write' && name !== 'edit' && name !== 'apply_patch' && name !== 'str_replace_editor') {
      return undefined
    }
    const args = (typeof exec.arguments === 'object' && exec.arguments !== null ? exec.arguments : {}) as Record<string, unknown>
    if (name === 'str_replace_editor' && args.command === 'view') {
      return undefined
    }

    let targets: string[] = []
    if (name === 'write' || name === 'edit') {
      if (typeof args.file_path === 'string' && args.file_path.trim().length > 0) targets = [args.file_path.trim()]
    } else if (name === 'str_replace_editor') {
      const p = typeof args.path === 'string' ? args.path : (typeof args.file_path === 'string' ? args.file_path : '')
      if (p.trim().length > 0) targets = [p.trim()]
    } else if (name === 'apply_patch') {
      if (typeof args.input === 'string') targets = extractApplyPatchPaths(args.input)
    }

    if (targets.length === 0) {
      return {
        code: 'DSH_SWARM_WRITE_SCOPE_DENIED',
        reason: `无法解析工具 "${name}" 的写入目标路径，已按最小权限原则拒绝。`,
      }
    }
    if (canonicalOwned.length === 0) {
      return {
        code: 'DSH_SWARM_WRITE_SCOPE_DENIED',
        reason: `当前成员处于 inherit 共享目录模式且未分配 ownedPaths，禁止修改文件 (${targets.join(', ')})。`,
      }
    }

    for (const rawTarget of targets) {
      if (isForbiddenWinPath(rawTarget)) {
        return {
          code: 'DSH_SWARM_WRITE_SCOPE_DENIED',
          reason: `写入路径 "${rawTarget}" 包含非法设备/UNC/ADS/NUL 语法，已拒绝。`,
        }
      }
      let canonicalTarget: string
      try {
        canonicalTarget = canonicalizeTargetPath(canonicalRoot, rawTarget)
      } catch {
        return {
          code: 'DSH_SWARM_WRITE_SCOPE_DENIED',
          reason: `写入路径 "${rawTarget}" 解析符号链接失败或存在循环，已拒绝。`,
        }
      }
      const inWorkspace = isInsideRoot(canonicalTarget, canonicalRoot)
      const inOwned = canonicalOwned.some(owner => isInsideRoot(canonicalTarget, owner))
      if (!inWorkspace || !inOwned) {
        const relDisplay = toPosixRel(relative(canonicalRoot, canonicalTarget))
        return {
          code: 'DSH_SWARM_WRITE_SCOPE_DENIED',
          reason: `写入路径 "${relDisplay || rawTarget}" 超出你的 ownedPaths 范围 [${ownedPaths.join(', ')}]。请仅修改你负责的文件，或通过 post_message @coordinator 申请调整。`,
        }
      }
    }
    return undefined
  })
}
