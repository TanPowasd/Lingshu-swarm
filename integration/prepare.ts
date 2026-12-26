/** A fresh checkout intentionally omits dist/. Only repository integration tests need these fixtures. */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export default function prepare() {
  const root = resolve(import.meta.dirname, '..')
  const modules = ['handoff', 'memory', 'ptc', 'skydive']
  const missing = modules.some(id => {
    const dist = resolve(root, 'packages/lingshu-' + id, 'dist')
    const current = resolve(dist, 'current.txt')
    return !existsSync(current) || !existsSync(resolve(dist, readFileSync(current, 'utf8').trim()))
  })
  if (missing) execFileSync(process.execPath, [resolve(root, 'scripts/build-modules.mjs')], {
    cwd: root, stdio: 'inherit', windowsHide: true,
  })
}
