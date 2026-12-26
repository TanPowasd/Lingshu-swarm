/**
 * Post-turn dirty-tree snapshot and read-only clean-tree enforcement across host & WSL2 ext4.
 * Reuses `buildWslInvocation` and `safeWslDistro` exclusively from `src/modules/proc`.
 *
 * @module dsh-swarm/modules/runners/clean-tree
 */

import { execFile } from 'node:child_process'
import { rmSync } from 'node:fs'
import { isAbsolute, resolve, sep } from 'node:path'
import { buildWslInvocation, safeWslDistro } from '../proc/index.js'
import type { WslGitTarget } from './types.js'

export function isSafeRepoRelPath(relPath: string): boolean {
  if (!relPath || relPath.includes('\0') || isAbsolute(relPath) || relPath.startsWith('/') || relPath.startsWith('\\')) {
    return false
  }
  const segments = relPath.split(/[/\\]/)
  if (segments.some(s => s === '' || s === '.' || s === '..')) return false
  const first = segments[0].toLowerCase()
  if (first === '.git' || first === 'node_modules') return false
  return true
}

export function execGitText(
  cwd: string,
  args: readonly string[],
  wsl?: WslGitTarget,
): Promise<{ code: number; stdout: string }> {
  return new Promise((resolvePromise) => {
    const inv = wsl
      ? buildWslInvocation(safeWslDistro(wsl.distro), ['git', '-c', 'core.quotepath=false', ...args], { cwd: wsl.workspacePath })
      : { executable: 'git', args: ['-c', 'core.quotepath=false', ...args] }
    execFile(
      inv.executable,
      inv.args,
      { cwd: wsl ? undefined : cwd, windowsHide: true, timeout: 10_000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout) => {
        if (err) {
          const code = typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
            ? Number((err as NodeJS.ErrnoException & { code?: unknown }).code)
            : 1
          resolvePromise({ code, stdout: stdout ?? '' })
          return
        }
        resolvePromise({ code: 0, stdout: stdout ?? '' })
      },
    )
  })
}

export async function snapshotDirtyFiles(
  cwd: string,
  wsl?: WslGitTarget,
): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  const res = await execGitText(cwd, ['status', '--porcelain', '-z'], wsl)
  if (res.code !== 0) return map
  const parts = res.stdout.split('\0').filter(Boolean)
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i]
    if (entry.length < 4) continue
    const code = entry.slice(0, 2)
    const relPath = entry.slice(3)
    if (code.startsWith('R') || code.startsWith('C')) i += 1
    map.set(relPath, code)
  }
  return map
}

async function removeUntrackedSafe(cwd: string, relPath: string, wsl?: WslGitTarget): Promise<void> {
  if (!isSafeRepoRelPath(relPath)) return
  if (wsl) {
    const inv = buildWslInvocation(safeWslDistro(wsl.distro), ['rm', '-rf', '--', relPath], { cwd: wsl.workspacePath })
    await new Promise<void>((resolvePromise) => {
      execFile(inv.executable, inv.args, { windowsHide: true, timeout: 10_000 }, () => resolvePromise())
    })
    return
  }
  const absRoot = resolve(cwd)
  const target = resolve(absRoot, relPath)
  if (!target.startsWith(`${absRoot}${sep}`)) return
  try {
    rmSync(target, { recursive: true, force: true })
  } catch {
    // Best-effort cleanup
  }
}

export async function enforceReadOnlyCleanTree(
  cwd: string,
  before: Map<string, string>,
  wsl?: WslGitTarget,
): Promise<{ violation: boolean; unexpectedFiles: string[] }> {
  const after = await snapshotDirtyFiles(cwd, wsl)
  const unexpectedFiles: string[] = []
  for (const [relPath, code] of after.entries()) {
    if (before.get(relPath) !== code) {
      unexpectedFiles.push(relPath)
      if (!isSafeRepoRelPath(relPath)) continue
      if (code[0] !== ' ' && code[0] !== '?') {
        await execGitText(cwd, ['reset', '-q', 'HEAD', '--', relPath], wsl)
      }
      if (code === '??' || code.startsWith('A')) {
        await removeUntrackedSafe(cwd, relPath, wsl)
      } else {
        await execGitText(cwd, ['checkout', '--', relPath], wsl)
      }
    }
  }
  return { violation: unexpectedFiles.length > 0, unexpectedFiles }
}

export async function collectChangedFilesAfterTurn(
  cwd: string,
  beforeDirty: Map<string, string>,
  readOnly: boolean,
  wsl?: WslGitTarget,
): Promise<{ changedFiles: string[]; readOnlyViolation: boolean }> {
  if (readOnly) {
    const check = await enforceReadOnlyCleanTree(cwd, beforeDirty, wsl)
    return { changedFiles: check.unexpectedFiles, readOnlyViolation: check.violation }
  }
  const after = await snapshotDirtyFiles(cwd, wsl)
  const changedFiles: string[] = []
  for (const [p, code] of after.entries()) {
    if (beforeDirty.get(p) !== code) changedFiles.push(p)
  }
  return { changedFiles, readOnlyViolation: false }
}
