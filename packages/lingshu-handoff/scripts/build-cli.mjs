import { mkdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const local = existsSync(join(root, 'node_modules/esbuild/package.json')) || !existsSync(join(root, '../dsh-swarm'))
const requireBuild = createRequire(resolve(process.env.LINGSHU_BUILD_HOME || (local ? root : join(root, '../dsh-swarm')), 'package.json'))
const { build } = await import(pathToFileURL(requireBuild.resolve('esbuild')).href)
const license = await readFile(resolve(requireBuild.resolve('zod/package.json'), '../LICENSE'), 'utf8')
await mkdir(join(root, 'lib'), { recursive: true })
const shared = {
  bundle: true, format: 'esm', platform: 'node', target: 'node24',
  nodePaths: [resolve(requireBuild.resolve('zod/package.json'), '../..')],
  charset: 'utf8', tsconfigRaw: { compilerOptions: {} },
}
await build({ ...shared, entryPoints: [join(root, 'src/brief-cli.ts')], outfile: join(root, 'lib/brief.js'), minify: true,
  banner: { js: '#!/usr/bin/env node\n/*! Bundled Zod license\n' + license.replace(/\r\n/g, '\n') + '\n*/' } })
await build({ ...shared, entryPoints: [join(root, 'src/protocol.ts')], outfile: join(root, 'lib/protocol.js'),
  minify: true, banner: { js: '/*! Bundled Zod license\n' + license + '\n*/' } })
