import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(await readFile(resolve(rootDir, 'package.json'), 'utf8'))
const outDir = resolve(rootDir, 'lib')
await mkdir(outDir, { recursive: true })

const hostExternal = [
  '@deepseek-ai/*',
  'zod',
  'node:*',
]

// 1. Always build shared protocol module
await build({
  entryPoints: [resolve(rootDir, 'src/protocol.ts')],
  outfile: resolve(outDir, 'protocol.js'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  charset: 'utf8',
  sourcemap: true,
  external: hostExternal,
})

// 2. Build Host Cordis plugin entry when present
const hostEntry = resolve(rootDir, 'src/index.ts')
if (existsSync(hostEntry)) {
  await build({
    entryPoints: [hostEntry],
    outfile: resolve(outDir, 'index.js'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    charset: 'utf8',
    sourcemap: true,
    external: hostExternal,
  })
}

// 3. Build Browser lazy-CJS client bundle wrapped for window.__ModuleLoader__.load
const clientEntry = resolve(rootDir, 'src/client.tsx')
if (existsSync(clientEntry)) {
  // Deterministic modular CSS concatenation (`#70`): tokens -> base -> hive -> surfaces
  const cssFiles = [
    'src/ui/tokens.css',
    'src/style.css',
    'src/ui/hive.css',
    'src/ui/surfaces.css',
  ]
  const cssParts = []
  for (const rel of cssFiles) {
    const abs = resolve(rootDir, rel)
    if (existsSync(abs)) {
      const text = await readFile(abs, 'utf8')
      if (text.trim().length > 0) cssParts.push(`/* ${rel} */\n${text}`)
    }
  }
  const cssText = cssParts.join('\n\n')
  const metaFooter = cssText.length > 0
    ? `return module.exports; }, meta: () => ({ stylesheets: { 'dsh-swarm.css': { text: () => ${JSON.stringify(cssText)} } } }) });`
    : 'return module.exports; } });'

  await build({
    entryPoints: [clientEntry],
    outfile: resolve(outDir, 'client.js'),
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    charset: 'utf8',
    sourcemap: true,
    loader: { '.css': 'text' },
    external: [
      'react',
      'react-dom',
      'react/jsx-runtime',
      '@deepseek-ai/cordis',
      '@deepseek-ai/dsh-client-store',
      '@deepseek-ai/dsh-client-ui-slots/client',
      '@deepseek-ai/dsh-client-ui-primitives/client',
      '@deepseek-ai/dsh-client-ui-dockkit/client',
    ],
    banner: {
      js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => { const module = { exports: {} }; const exports = module.exports;`,
    },
    footer: {
      js: metaFooter,
    },
  })
}
