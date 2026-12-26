import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function buildInstaller(folder) {
  const root = resolve(import.meta.dirname, '..')
  const license = await readFile(join(root, 'node_modules/zod/LICENSE'), 'utf8')
  const outfile = join(folder, 'stage-modules.mjs')
  await build({
    entryPoints: [join(root, 'scripts/stage.mjs')], outfile, platform: 'node', target: 'node24',
    format: 'esm', bundle: true, minify: true, charset: 'utf8', tsconfigRaw: { compilerOptions: {} },
    banner: { js: '#!/usr/bin/env node\n/*! Zod license\n' + license.replaceAll('\r\n', '\n') + '\n*/' },
  })
  console.log(outfile)
}
if (pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await buildInstaller(resolve(process.argv[2] ?? 'tools'))
}
