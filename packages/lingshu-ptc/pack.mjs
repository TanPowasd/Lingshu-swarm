// Portable build entry. Point LINGSHU_MODULE_KIT at an extracted kit to build outside this repository.
import { existsSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'

const here = import.meta.dirname
const candidates = process.env.LINGSHU_MODULE_KIT
  ? [resolve(process.env.LINGSHU_MODULE_KIT)]
  : ['../lingshu-module-kit', '../dsh-swarm', '../..'].map(path => resolve(here, path))
const kit = candidates.find(dir => {
  const file = join(dir, 'package.json')
  return existsSync(file) && existsSync(join(dir, 'scripts/modules.mjs'))
    && JSON.parse(readFileSync(file, 'utf8')).name === 'dsh-swarm'
})
if (!kit) throw new Error('Set LINGSHU_MODULE_KIT to the extracted lingshu-module-kit directory.')
const result = spawnSync(process.execPath, [join(kit, 'scripts/modules.mjs'), 'pack', here, ...process.argv.slice(2)],
  { stdio: 'inherit', windowsHide: true })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
