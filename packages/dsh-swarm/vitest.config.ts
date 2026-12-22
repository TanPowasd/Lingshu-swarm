import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const rootDir = fileURLToPath(new URL('.', import.meta.url))

function resolveDshRuntimeEntry(): string {
  const candidates = [
    process.env.LINGSHU_DSH_RUNTIME_DIR ? resolve(process.env.LINGSHU_DSH_RUNTIME_DIR, 'package.json') : '',
    process.platform === 'win32' ? resolve(rootDir, '../../env/win/package.json') : '',
    resolve(rootDir, '../../env/wsl/package.json'),
    process.env.LINGSHU_WSL_CLEAN_ROOT ? resolve(process.env.LINGSHU_WSL_CLEAN_ROOT, 'runtime/package.json') : '',
    resolve(homedir(), '.lingshu-swarm-clean/runtime/package.json'),
    resolve(rootDir, '../../env/win/package.json'),
  ].filter(Boolean)
  for (const pkgJson of candidates) {
    if (existsSync(resolve(pkgJson, '../node_modules/@deepseek-ai/cordis'))) {
      return pkgJson
    }
  }
  return resolve(rootDir, '../../env/win/package.json')
}

const dshRuntimeEntry = resolveDshRuntimeEntry()

export default defineConfig({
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
    include: ['test/**/*.test.{ts,tsx}'],
  },
})
