/**
 * Safe auto-detection of non-interactive shadow verification commands.
 *
 * @module dsh-swarm/modules/shadow-verify/detect
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Safely auto-detect a non-interactive verification command for `projectDir` when
 * `verifyCommand === 'auto'`. Returns `null` if no safe check command is found.
 */
export function detectShadowVerifyCommand(projectDir: string): string | null {
  const pkgPath = join(projectDir, 'package.json')
  const hasPnpmLock = existsSync(join(projectDir, 'pnpm-lock.yaml'))
  const runner = hasPnpmLock ? 'pnpm run' : 'npm run'

  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, unknown> }
      const scripts = pkg?.scripts
      if (scripts && typeof scripts === 'object') {
        if (typeof scripts.typecheck === 'string' && scripts.typecheck.trim().length > 0) {
          return `${runner} typecheck`
        }
        if (typeof scripts.check === 'string' && /\btsc\b/i.test(scripts.check)) {
          return `${runner} check`
        }
        if (
          typeof scripts.test === 'string'
          && scripts.test.trim().length > 0
          && !/\bwatch\b/i.test(scripts.test)
          && !/no test specified/i.test(scripts.test)
        ) {
          return hasPnpmLock ? 'pnpm test' : 'npm test'
        }
      }
    } catch {
      // malformed package.json: skip script detection
    }
  }

  const tsconfigPath = join(projectDir, 'tsconfig.json')
  const localTsc = join(projectDir, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc')
  if (existsSync(tsconfigPath) && existsSync(localTsc)) {
    return process.platform === 'win32' ? `& "${localTsc}" --noEmit` : `"${localTsc}" --noEmit`
  }

  return null
}
