/** Standalone, offline authoring kit. The WASM compiler never ships in the runtime plugin. */
import { copyFile, cp, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { build } from 'esbuild'
import { buildInstaller } from './build-installer.mjs'
import { moduleId } from '../lib/platform.js'

const root = resolve(import.meta.dirname, '..')
const [output, ...sources] = process.argv.slice(2)
if (!output) throw new Error('Usage: npm run export:modules -- <parent-directory> [module-source-directory ...]')
const parent = resolve(output)
const kit = join(parent, 'lingshu-module-kit')
const vendor = join(kit, 'vendor', 'esbuild')
const from = (...pieces) => join(root, ...pieces)
await mkdir(parent, { recursive: true })
await mkdir(kit)
await mkdir(join(kit, 'scripts'))
await mkdir(vendor, { recursive: true })
await writeFile(join(kit, 'package.json'), JSON.stringify({
  name: 'dsh-swarm', private: true, type: 'module',
  engines: { node: '^24.22.3 || >=26.13.1' },
  exports: {
    './platform': { types: './lib/types/platform/host.d.ts', default: './lib/platform.js' },
    './hooks': { types: './lib/types/kernel/hook-gateway.d.ts' },
  },
  scripts: { 'module:new': 'node scripts/modules.mjs new', 'module:pack': 'node scripts/modules.mjs pack' },
}, null, 2) + '\n')
await writeFile(join(kit, 'tsconfig.json'), JSON.stringify({
  compilerOptions: {
    target: 'ES2023', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx',
    strict: true, skipLibCheck: true, noEmit: true,
    paths: {
      'dsh-swarm/platform': ['./lib/types/platform/host.d.ts'],
      'dsh-swarm/hooks': ['./lib/types/kernel/hook-gateway.d.ts'],
    },
  },
  include: ['extensions/**/*.ts', 'extensions/**/*.tsx', 'examples/**/*.ts', 'examples/**/*.tsx'],
}, null, 2) + '\n')

const script = await readFile(from('scripts', 'modules.mjs'), 'utf8')
const standalone = script.replace("from 'esbuild'", "from '../vendor/esbuild/lib/main.js'")
if (standalone === script) throw new Error('Missing compiler import')
await writeFile(join(kit, 'scripts', 'modules.mjs'), standalone)
await copyFile(from('scripts', 'inbox.mjs'), join(kit, 'scripts', 'inbox.mjs'))
await copyFile(from('scripts', 'pack-module.mjs'), join(kit, 'scripts', 'pack-module.mjs'))
await buildInstaller(kit)
await build({
  entryPoints: [from('src', 'platform', 'packages.ts')], outfile: join(kit, 'lib', 'platform.js'),
  bundle: true, platform: 'node', format: 'esm', target: 'node24', minify: true,
  charset: 'utf8', tsconfigRaw: { compilerOptions: {} },
})
for (const item of ['bin', 'esbuild.wasm', 'wasm_exec.js', 'wasm_exec_node.js', 'package.json', 'LICENSE.md', 'lib/main.js']) {
  await cp(from('node_modules', 'esbuild-wasm', item), join(vendor, item), { recursive: true })
}
await copyFile(from('node_modules', 'zod', 'LICENSE'), join(kit, 'vendor', 'ZOD-LICENSE'))
await copyFile(from('scripts', 'licenses', 'Go-LICENSE'), join(vendor, 'Go-LICENSE'))
await cp(from('lib', 'types'), join(kit, 'lib', 'types'), { recursive: true })
const examples = from('..', '..', 'examples', 'hot-modules')
await cp(examples, join(kit, 'examples'), {
  recursive: true,
  filter: path => path === examples || path.endsWith('.lingshu.json'),
})
// Include only explicitly selected sources. No VCS metadata, secrets, dependency trees,
// local profiles, generated output or cross-package tests belong in a reference project.
const included = []
const folders = ['src', 'scripts', 'locale', 'skills']
const entries = ['module.json', 'package.json', 'pack.mjs', 'server.ts', 'client.tsx', 'style.css', 'main.ts']
async function copySource(source, dest, top = true) {
  await mkdir(dest)
  for (const item of await readdir(source, { withFileTypes: true })) {
    if (item.name.startsWith('.') || ['node_modules', 'dist'].includes(item.name)) continue
    if (top && !folders.includes(item.name) && !entries.includes(item.name) && !item.name.endsWith('.patch.yml')) continue
    const file = join(source, item.name)
    const out = join(dest, item.name)
    if (item.isDirectory()) await copySource(file, out, false)
    else if (item.isFile() && /\.(?:tsx?|jsx?|mjs|css|md|json|ya?ml)$/.test(item.name)) await copyFile(file, out)
  }
}
for (const input of sources) {
  const source = resolve(input)
  const { id } = JSON.parse(await readFile(join(source, 'module.json'), 'utf8'))
  moduleId.parse(id)
  const example = join(kit, 'examples', id)
  await copySource(source, example)
  // A companion UI may live outside src/. Only include individually declared, public source
  // files from the module's release manifest. Do not traverse links or copy generated output.
  const info = await readFile(join(source, 'package.json'), 'utf8').then(JSON.parse).catch(err => {
    if (err.code === 'ENOENT') return {}
    throw err
  })
  for (const relative of new Set(Object.values(info.lingshu?.releaseFiles ?? {}))) {
    if (typeof relative !== 'string' || !/\.(?:js|mjs|css|html|md|json|ya?ml)$/.test(relative)) continue
    const parts = relative.split('/')
    if (parts.some(p => !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(p) || ['lib','dist','node_modules'].includes(p))) continue
    let file = source
    for (const part of parts) {
      file = join(file, part)
      if ((await lstat(file)).isSymbolicLink()) throw new Error('Linked release source is not supported')
    }
    if (!(await lstat(file)).isFile()) throw new Error('Expected a release source file')
    const dest = join(example, relative)
    await mkdir(dirname(dest), { recursive: true })
    await copyFile(file, dest)
  }
  included.push('examples/' + id)
}
for (const suffix of ['.zh.md', '.md']) {
  const guide = await readFile(from('..', '..', 'docs', 'hot-modules' + suffix), 'utf8')
  const note = suffix === '.zh.md'
    ? '示例源码位于 ' + included.join('、') + '。进入任一示例目录执行 `npm run build`，生成的包名记录在 `dist/current.txt`。新功能应另取模块 ID。独立 CLI 的构建和完整类型检查需要相应的开发依赖。'
    : 'Source examples are in ' + included.join(', ') + '. Run `npm run build` inside one of them. Read `dist/current.txt` for the output name. Pick a new ID for a different feature. Separate CLI builds and full type checks need their development dependencies.'
  await writeFile(join(kit, 'README' + suffix), guide.replace('](hot-modules.', '](README.')
    .replace(/\r?\n## /, included.length ? '\n' + note + '\n\n## ' : '\n## '))
  if (suffix === '.zh.md') {
    const sample = guide.match(/`{3}json\r?\n([\s\S]*?)\r?\n`{3}/)?.[1]
    if (!sample) throw new Error('Missing portable module example')
    await writeFile(join(kit, 'examples', 'line-count.lingshu.json'), sample + '\n')
  }
}
console.log(kit)
