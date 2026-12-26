/** Assemble previously built, independent packages. Never modify the host, modules or a profile. */
import { createHash } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { decodePackage, fingerprint } from '../packages/dsh-swarm/lib/platform.js'
import { buildInstaller } from '../packages/dsh-swarm/scripts/build-installer.mjs'

const root = resolve(import.meta.dirname, '..')
const packages = join(root, 'packages')
const metadata = path => readFile(path, 'utf8').then(JSON.parse)
const { name, version } = await metadata(join(packages, 'dsh-swarm/package.json'))
const [tgz, destination, ...extra] = process.argv.slice(2)
if (!tgz || !destination || extra.length || basename(tgz) !== name + '-' + version + '.tgz') {
  throw new Error('Usage: node scripts/assemble-release.mjs <dsh-swarm-' + version + '.tgz> <new-folder>')
}
const dir = resolve(destination)
const out = file => join(dir, file)
const files = []
async function copy(path, relative) {
  await mkdir(dirname(out(relative)), { recursive: true })
  await copyFile(path, out(relative), constants.COPYFILE_EXCL)
  files.push(relative)
}
async function emit(relative, contents) {
  await writeFile(out(relative), contents, { flag: 'wx' })
  files.push(relative)
}
const modules = new Map()
async function collect(path, expected) {
  const data = decodePackage(await readFile(path, 'utf8'))
  if (expected && (data.id !== expected.id || data.version !== expected.version || data.kind !== expected.kind)) {
    throw new Error('Build the current package before assembling the release: ' + expected.id)
  }
  if (modules.has(data.id)) throw new Error('Duplicate module: ' + data.id)
  modules.set(data.id, { data, path })
}

const extras = new Map()
for (const folder of (await readdir(packages)).sort()) {
  const pkg = join(packages, folder)
  if (!existsSync(join(pkg, 'module.json'))) continue
  const manifest = await metadata(join(pkg, 'module.json'))
  const current = (await readFile(join(pkg, 'dist/current.txt'), 'utf8')).trim()
  if (basename(current) !== current || !current.endsWith('.lingshu.json')) throw new Error('Invalid package file name')
  await collect(join(pkg, 'dist', current), manifest)
  if (!existsSync(join(pkg, 'package.json'))) continue
  const info = await metadata(join(pkg, 'package.json'))
  for (const [file, source] of Object.entries(info.lingshu?.releaseFiles ?? {})) {
    const safe = value => typeof value === 'string' && value.split('/').every(part => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(part))
    if (!safe(file) || !safe(source) || extras.has(file)) throw new Error('Invalid release attachment: ' + file)
    extras.set(file, join(pkg, source))
  }
}
await collect(join(root, 'examples/hot-modules/task-list.lingshu.json'))

// Refuse to merge versions into an existing release directory.
await mkdir(dir)
await mkdir(out('modules'))
await copy(resolve(tgz), basename(tgz))
await buildInstaller(dir)
files.push('stage-modules.mjs')
for (const [file, path] of extras) await copy(path, file)
const hashes = []
for (const [id, { data, path }] of modules) {
  await copy(path, 'modules/' + id + '.lingshu.json')
  hashes.push([id, data.version, data.kind, fingerprint(data)].join('  '))
}
await emit('MODULE-FINGERPRINTS.txt', hashes.join('\n') + '\n')
for (const suffix of ['.zh.md', '.md']) {
  const text = await readFile(join(root, 'docs', 'features' + suffix), 'utf8')
  const guide = text.replace(/^\[.+$/m, '').replace(/\n{3,}/g, '\n\n')
    .replaceAll(/dsh-swarm-\d+\.\d+\.\d+\.tgz/g, basename(tgz))
  const note = suffix === '.md'
    ? 'Use MODULE-FINGERPRINTS.txt for the content digests shown in the module center. SHA256SUMS lists exact file hashes. For offline recovery run `node offline/handoff-brief.mjs --json <root-session-log>`.'
    : '功能中心显示的规范化内容指纹见 MODULE-FINGERPRINTS.txt，发行文件本身的哈希见 SHA256SUMS。离线恢复可运行 `node offline/handoff-brief.mjs --json <根会话日志>`。'
  await emit('README' + suffix, guide.trimEnd() + '\n\n' + note + '\n')
}
const sums = []
for (const file of files.sort()) {
  sums.push(createHash('sha256').update(await readFile(out(file))).digest('hex') + '  ' + file)
}
await emit('SHA256SUMS', sums.join('\n') + '\n')
console.log('Assembled ' + dir)
