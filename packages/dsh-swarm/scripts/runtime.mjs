import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const packageDir = fileURLToPath(new URL('../', import.meta.url))

/** Tests and declaration builds must use the same DSH host on native Windows and Linux. */
export function resolveDshRuntime() {
  const win = resolve(packageDir, '../../env/win')
  const candidates = [
    process.env.LINGSHU_DSH_RUNTIME_DIR,
    process.platform === 'win32' && win,
    resolve(packageDir, '../../env/wsl'),
    process.env.LINGSHU_WSL_CLEAN_ROOT && resolve(process.env.LINGSHU_WSL_CLEAN_ROOT, 'runtime'),
    resolve(homedir(), '.lingshu-swarm-clean/runtime'),
    win,
    packageDir,
  ]
  const runtime = candidates.find(dir => dir && existsSync(resolve(dir, 'node_modules/@deepseek-ai/cordis')))
  return resolve(runtime || win)
}
