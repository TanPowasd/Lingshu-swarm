import { cp, mkdir, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const [output, ...extra] = process.argv.slice(2)
if (!output || extra.length) throw new Error('Usage: npm run export:skill -- <parent-directory>')
const dest = resolve(output, 'lingshu-memory')
const source = join(import.meta.dirname, '../skills/lingshu-memory')
const entries = await readdir(source)
if (!entries.includes('SKILL.md')) throw new Error('Missing SKILL.md for lingshu-memory')
await mkdir(resolve(output), { recursive: true })
await mkdir(dest)
for (const entry of entries) {
  await cp(join(source, entry), join(dest, entry), { recursive: true, force: false, errorOnExist: true })
}
console.log(dest)
