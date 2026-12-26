/** Repository convenience only. Module builds never trigger a core rebuild. */
import { readdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'

const packages = resolve(import.meta.dirname, '../packages')
const pack = resolve(packages, 'dsh-swarm/scripts/modules.mjs')
const run = (file, ...args) => execFileSync(process.execPath, [file, ...args], { stdio: 'inherit', windowsHide: true })
for (const name of readdirSync(packages).sort()) {
  const dir = resolve(packages, name)
  if (!existsSync(resolve(dir, 'module.json'))) continue
  run(pack, 'pack', dir)
  const cli = resolve(dir, 'scripts/build-cli.mjs')
  if (existsSync(cli)) run(cli)
}
