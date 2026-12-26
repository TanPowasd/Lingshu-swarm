// The portable copy carries its own recovery CLI. The core has no CLI or skills.
import { copyFile, cp, mkdir, readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const [output, ...extra] = process.argv.slice(2)
if (!output || extra.length) throw new Error('Usage: npm run export:skill -- <parent-directory>')
const name = 'lingshu-handoff'
const source = join(root, 'skills', name)
const cli = join(root, 'lib', 'brief.js')
const parent = resolve(output)
const dest = join(parent, name)
const entries = await readdir(source)
if (!entries.includes('SKILL.md')) throw new Error('Missing SKILL.md for ' + name)
if (!(await stat(cli)).isFile()) throw new Error('Build lib/brief.js first with npm run build:cli.')
await mkdir(parent, { recursive: true })
// Create exclusively so an existing personal installation is never overwritten.
await mkdir(dest)
for (const entry of entries) {
  await cp(join(source, entry), join(dest, entry), { recursive: true })
}
await mkdir(join(dest, 'scripts'), { recursive: true })
await copyFile(cli, join(dest, 'scripts', 'brief.mjs'))
console.log(dest)
