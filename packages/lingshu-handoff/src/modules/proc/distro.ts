/**
 * Single canonical WSL2 distro validation, platform detection, and Windows/WSL path helpers.
 *
 * @module dsh-swarm/modules/proc/distro
 */

import { existsSync, readFileSync } from 'node:fs'
import { DEFAULT_WSL_DISTRO } from '../../protocol/index.js'

/** Single canonical regex rejecting leading `-` to prevent `wsl.exe` option injection. */
export const SAFE_WSL_DISTRO_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/

/** Validate `distro` strictly, throwing on illegal/option-like names. */
export function assertSafeWslDistro(distro: string): string {
  const d = distro.trim() || DEFAULT_WSL_DISTRO
  if (!SAFE_WSL_DISTRO_RE.test(d)) {
    throw new Error(`dsh-swarm: 非法 WSL 发行版名称 "${distro}"`)
  }
  return d
}

/** Return validated WSL distro name or fall back to `DEFAULT_WSL_DISTRO`. */
export function safeWslDistro(raw?: string): string {
  const candidate = raw?.trim() || DEFAULT_WSL_DISTRO
  return SAFE_WSL_DISTRO_RE.test(candidate) ? candidate : DEFAULT_WSL_DISTRO
}

/** Reject NUL bytes, non-absolute paths, and `.`/`..` traversal segments on WSL worktree paths. */
export function assertSafeWslWorktreePath(wslPath: string): void {
  if (!wslPath || wslPath.includes('\0') || !wslPath.startsWith('/')) {
    throw new Error(`dsh-swarm: 非法 WSL 工作树路径 "${wslPath}"`)
  }
  const parts = wslPath.split('/')
  if (parts.some(p => p === '..' || p === '.')) {
    throw new Error(`dsh-swarm: 拒绝含越界段的 WSL 工作树路径 "${wslPath}"`)
  }
}

/** Detect whether the current Node process is executing directly inside WSL2 Linux. */
export function isWslPlatform(): boolean {
  if (process.platform !== 'linux') return false
  if (process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP) return true
  try {
    if (!existsSync('/proc/version')) return false
    return /microsoft|wsl/i.test(readFileSync('/proc/version', 'utf8'))
  } catch {
    return false
  }
}

/** Convert a Windows path (including `\\?\` prefix, spaces, CJK) into a WSL `/mnt/<drive>/...` path. */
export function windowsPathToWslPath(winPath: string): string {
  const cleaned = winPath.trim().replace(/^(?:\\\\\?\\|\/\/\?\/)(?=[A-Za-z]:[\\/])/, '').replace(/\\/g, '/')
  if (cleaned.startsWith('/')) return cleaned
  const driveWithRest = /^([A-Za-z]):\/(.*)$/.exec(cleaned)
  if (driveWithRest) {
    const drive = driveWithRest[1].toLowerCase()
    const rest = driveWithRest[2].replace(/\/+$/, '')
    return rest ? `/mnt/${drive}/${rest}` : `/mnt/${drive}`
  }
  const driveOnly = /^([A-Za-z]):$/.exec(cleaned)
  if (driveOnly) return `/mnt/${driveOnly[1].toLowerCase()}`
  return cleaned
}

/** Convert a WSL path (`/mnt/<drive>/...` or ext4 `/home/...`) into a Windows path. */
export function wslPathToWindowsPath(wslPath: string, distro: string = DEFAULT_WSL_DISTRO): string {
  const cleaned = wslPath.trim().replace(/\\/g, '/')
  const mntMatch = /^\/mnt\/([a-zA-Z])(?:\/(.*))?$/.exec(cleaned)
  if (mntMatch) {
    const drive = mntMatch[1].toUpperCase()
    const rest = (mntMatch[2] ?? '').replace(/\//g, '\\')
    return rest ? `${drive}:\\${rest}` : `${drive}:\\`
  }
  if (cleaned.startsWith('/')) {
    const safeDistro = safeWslDistro(distro)
    return `\\\\wsl.localhost\\${safeDistro}${cleaned.replace(/\//g, '\\')}`
  }
  return wslPath
}
