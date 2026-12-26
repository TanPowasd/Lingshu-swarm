import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import { resolveDshRuntime } from './scripts/runtime.mjs'

const dshRuntimeEntry = resolve(resolveDshRuntime(), 'package.json')
const fixtures = resolve(import.meta.dirname, '../../integration/prepare.ts')

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    dedupe: ['react', 'react-dom', 'zod', 'vitest', 'postcss'],
    alias: {
      'dsh-swarm/hooks': resolve(import.meta.dirname, 'src/kernel/hook-gateway.ts'),
      'dsh-swarm/platform': resolve(import.meta.dirname, 'src/platform/host.ts'),
      '@deepseek-ai/schemastery': resolve(import.meta.dirname, 'node_modules/@deepseek-ai/schemastery/lib/index.mjs'),
    },
  },
  plugins: [
    {
      name: 'resolve-dsh-runtime',
      enforce: 'pre',
      async resolveId(source) {
        if (source === '@deepseek-ai/cordis' || source.startsWith('@deepseek-ai/dsh-') || source.startsWith('@deepseek-ai/cordis-')) {
          return this.resolve(source, dshRuntimeEntry, { skipSelf: true })
        }
        return null
      },
    },
  ],
  test: {
    environment: 'node',
    globalSetup: process.env.npm_lifecycle_event !== 'test:core' && existsSync(fixtures) ? [fixtures] : [],
    // Concurrent worktree, pnpm and browser suites otherwise contend for Windows file handles.
    fileParallelism: process.platform !== 'win32',
    include: ['test/**/*.test.{ts,tsx}', '../lingshu-*/test/**/*.test.{ts,tsx}', '../../integration/test/**/*.test.ts'],
  },
})
