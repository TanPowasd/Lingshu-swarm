// Independent module authoring. Never scans the host source or rewrites a host bundle.
import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { copyFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { filenameFor, getInbox, saveCopy } from './inbox.mjs'
import { parseArgs } from 'node:util'
import { decodePackage, fingerprint, moduleId } from '../lib/platform.js'

const usage = 'npm run module:new -- <id> "<title>" [--native] [--web] [--tool] [--skill] [--dir <parent>]\n' +
  'npm run module:pack -- <source-directory> [--out <directory>] [--stage <profile>]'

async function create(args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: {
      native: { type: 'boolean' }, web: { type: 'boolean' }, tool: { type: 'boolean' },
      skill: { type: 'boolean' }, dir: { type: 'string' },
    },
  })
  const [id, title] = positionals
  if (positionals.length !== 2 || !moduleId.safeParse(id).success || !title?.trim()
    || title.length > 64 || /[\r\n]/.test(title)) throw new Error(usage)
  const dir = resolve(values.dir ?? 'extensions', id)
  const manifest = {
    format: 'lingshu-module/v1', id, title, version: '1.0.0',
    description: title + ' · 处理输入文本并返回结果。',
    kind: values.native ? 'native' : 'portable',
  }
  if (!values.native) {
    manifest.form = {
      fields: [{ name: 'input', type: 'textarea', label: '输入内容', required: true }],
      action: '处理文本',
    }
    if (values.tool) manifest.tool = true
  } else if (values.tool) manifest.inject = ['tools']
  if (values.skill) manifest.skill = {
    description: '用户需要用「' + title + '」整理文本时使用。',
    content: '根据用户提供的文本工作，避免输入敏感内容。' +
      (values.tool ? '在本轮声明 lingshu_' + id.replaceAll('-', '_') + ' 时用它处理输入。在 PTC 中通过 run_code 调用并检查实际输出。' : '') +
      '用户也可在命令栏输入 /lingshu ' + id + ' 加上要处理的文本。',
  }
  await mkdir(resolve(dir, '..'), { recursive: true })
  await mkdir(dir) // An existing source directory is never overwritten.
  await writeFile(join(dir, 'module.json'), JSON.stringify(manifest, null, 2) + '\n')
  await copyFile(join(import.meta.dirname, 'pack-module.mjs'), join(dir, 'pack.mjs'))
  await writeFile(join(dir, 'package.json'), JSON.stringify({
    name: 'lingshu-' + id, private: true, type: 'module', scripts: { build: 'node pack.mjs' },
  }, null, 2) + '\n')
  if (!values.native) {
    await writeFile(join(dir, 'main.ts'), `/** Portable modules receive only the strings declared in module.json. */
export default function transform({ input }: { input: string }): string {
  return input.split(/\\r?\\n/).map(line => line.trim()).filter(Boolean).join('\\n')
}
`)
  } else {
    const registerTool = values.tool ? `
  ctx.host.tools.register(defineTool({
    name: 'lingshu_${id.replaceAll('-', '_')}', host: 'independent',
    description: ${JSON.stringify(manifest.description)},
    parameters: { input: { type: 'string', required: true } },
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    isConcurrencySafe: () => true,
    execute: async ({ input }) => transform(input),
  }))` : ''
    await writeFile(join(dir, 'server.ts'), `import type { NativeModuleSetup } from 'dsh-swarm/platform'

const transform = (text: string) => text.trim().toUpperCase()

const setup: NativeModuleSetup = (ctx${values.tool ? ', { defineTool }' : ''}) => {
  ctx.command(({ rawInput }) => ({ kind: 'success', text: transform(rawInput) }))
  ctx.rpc('run', body => {
    const input = (body as { input?: unknown } | null)?.input
    if (typeof input !== 'string' || input.length > 8192) throw new Error('Invalid input')
    return { text: transform(input) }
  })${registerTool}
}

export default setup
`)
    if (values.web) {
      await writeFile(join(dir, 'client.tsx'), `import { useState } from 'react'
import type { FeaturePanelProps } from 'dsh-swarm/platform'

export default function Panel({ request }: FeaturePanelProps) {
  const [text, setText] = useState('')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  async function run() {
    setBusy(true)
    try { setResult((await request<{ text: string }>('run', { input: text })).text) }
    catch { setResult('暂时无法处理，请重试。') }
    finally { setBusy(false) }
  }
  return <div className="ls-${id}">
    <label>输入内容<input maxLength={8192} value={text} onChange={e => setText(e.currentTarget.value)} /></label>
    <button disabled={busy} type="button" className="sw-center-action" onClick={() => void run()}>处理文本</button>
    <output>{result}</output>
  </div>
}
`)
      await writeFile(join(dir, 'style.css'), `.ls-${id}, .ls-${id} label { display: grid; gap: 10px; }
.ls-${id} input { background: var(--sw-field); color: inherit; font: inherit; padding: 8px; border-radius: 6px; }
.ls-${id} output { white-space: pre-wrap; overflow-wrap: anywhere; }
`)
    }
  }
  console.log('Created ' + dir + '\nPack with npm run module:pack -- "' + dir + '"')
}

async function compile(entry, target) {
  const web = target === 'client'
  const portable = target === 'portable'
  const peers = {
    name: 'host-sdk',
    setup(builder) {
      builder.onResolve({ filter: /^(@deepseek-ai\/|zod$|dsh-swarm\/(hooks|platform)$)/ }, ({ path }) => (
        { path: 'lingshu-peer:' + path, external: true }
      ))
    },
  }
  const { outputFiles } = await build({
    absWorkingDir: dirname(entry), entryPoints: [basename(entry)], write: false, bundle: true,
    platform: web || portable ? 'neutral' : 'node', minifyWhitespace: true, legalComments: 'inline',
    format: web ? 'cjs' : portable ? 'iife' : 'esm', target: 'es2022',
    ...(portable ? { globalName: 'exportsForModule' } : {}),
    ...(web ? { jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'react-dom'], minifyIdentifiers: true } : {}),
    ...(target === 'server' ? { plugins: [peers], minifyIdentifiers: true } : {}),
    charset: 'utf8', tsconfigRaw: { compilerOptions: {} }, logLevel: 'silent',
  })
  const code = outputFiles[0].text
  if (portable) return '(() => {\n' + code + '\nreturn exportsForModule.default\n})()'
  if (!web) return code
  return `export default function load(react, jsx, reactDOM) {
    const module = { exports: {} }
    const exports = module.exports
    const require = id => {
      if (id === 'react') return react
      if (id === 'react/jsx-runtime') return jsx
      if (id === 'react-dom') return reactDOM
      throw new Error('Unknown browser dependency ' + id)
    }
    ${code}
    return module.exports
  }`
}

async function readSkill(dir, id) {
  const folder = join(dir, 'skills', 'lingshu-' + id)
  const doc = join(folder, 'SKILL.md')
  if (!existsSync(doc)) return
  const source = (await readFile(doc, 'utf8')).replaceAll('\r\n', '\n')
  const match = source.match(/^---\n([\s\S]+?)\n---\n([\s\S]+)$/)
  const name = match?.[1].match(/^name:\s*(.+)$/m)?.[1]?.trim()
  const description = match?.[1].match(/^description:\s*(.+)$/m)?.[1]?.trim()
  if (name !== 'lingshu-' + id || !description) throw new Error('Invalid skill frontmatter at ' + doc)
  const skill = { description, content: match[2].trim() }
  const refs = join(folder, 'references')
  if (existsSync(refs)) {
    skill.references = {}
    for (const name of (await readdir(refs)).sort()) {
      if (!/^[a-z0-9][a-z0-9_-]*\.md$/.test(name) || !(await lstat(join(refs, name))).isFile()) {
        throw new Error('Expected regular Markdown reference files in ' + refs)
      }
      skill.references[name] = (await readFile(join(refs, name), 'utf8')).replaceAll('\r\n', '\n')
    }
  }
  return skill
}

async function pack(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true,
    options: { out: { type: 'string' }, stage: { type: 'string' } },
  })
  if (positionals.length !== 1 || (values.stage && !/^[A-Za-z0-9_-]+$/.test(values.stage))) throw new Error(usage)
  const dir = resolve(positionals[0])
  const manifest = JSON.parse(await readFile(join(dir, 'module.json'), 'utf8'))
  moduleId.parse(manifest.id)
  if (manifest.kind === 'portable') manifest.program = await compile(join(dir, 'main.ts'), 'portable')
  else if (manifest.kind === 'native') {
    manifest.server = await compile(join(dir, 'server.ts'), 'server')
    if (existsSync(join(dir, 'client.tsx'))) manifest.client = await compile(join(dir, 'client.tsx'), 'client')
    if (existsSync(join(dir, 'style.css'))) {
      const css = await build({ absWorkingDir: dir, entryPoints: ['style.css'], write: false, bundle: true,
        minifyWhitespace: true, legalComments: 'inline', charset: 'utf8', logLevel: 'silent' })
      manifest.style = css.outputFiles[0].text
    }
    const skill = await readSkill(dir, manifest.id)
    if (skill && manifest.skill) throw new Error('Choose either an inline skill or a skills directory.')
    if (skill) manifest.skill = skill
  }
  const pkg = decodePackage(JSON.stringify(manifest))
  const hash = fingerprint(pkg)
  const filename = filenameFor(pkg, hash)
  const text = JSON.stringify(pkg) + '\n'
  decodePackage(text)
  const out = resolve(values.out ?? join(dir, 'dist'))
  await mkdir(out, { recursive: true })
  console.log(await saveCopy(out, filename, text))
  if (!values.out) await writeFile(join(out, 'current.txt'), filename + '\n')
  if (values.stage) {
    const { inbox } = await getInbox(values.stage)
    console.log(await saveCopy(inbox, filename, text))
  }
  console.log('SHA-256 (normalized) ' + hash)
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , action, ...args] = process.argv
    if (action === 'new') await create(args)
    else if (action === 'pack') await pack(args)
    else throw new Error(usage)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
