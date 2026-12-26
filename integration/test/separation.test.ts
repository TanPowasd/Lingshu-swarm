import { existsSync, readFileSync, readdirSync, mkdtempSync, rmSync, cpSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { decodePackage, fingerprint } from '../../packages/dsh-swarm/src/platform/packages.js'

const packages = resolve(import.meta.dirname, '../../packages')
const core = join(packages, 'dsh-swarm')
const read = (file: string) => readFileSync(file, 'utf8')
const entries = ['index', 'client', 'platform', 'module-worker', 'entry', 'hooks']
const apps = ['handoff', 'memory', 'ptc', 'skydive']

describe('independent releases', () => {
  it('keeps all application code, preset declarations, skills and generated registries out of the host', () => {
    for (const name of entries) {
      const file = join(core, 'lib', name + '.js')
      const map = JSON.parse(read(file + '.map'))
      expect(read(file)).not.toMatch(/\/handoff|lingshuMemory|notebook_recall|lingshu-ptc|swarm_wait|蜂群协作|项目记忆|skydive|AutoSetFocus/i)
      for (const source of map.sources) expect(source).not.toMatch(/lingshu-(?:memory|handoff|ptc|skydive)\/|features\/|presets\//)
    }
    const patch = read(join(core, 'cordis.patch.yml'))
    expect(patch).not.toMatch(/skill|preset|handoff|memory|ptc|skydive/i)
    for (const name of ['src/features', 'presets', 'skills', 'modules']) {
      const dir = join(core, name)
      if (existsSync(dir)) expect(readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()), name).toEqual([])
    }
  })

  it.each(apps)('packs %s outside the repository using just the SDK, without modifying the core', id => {
    const source = join(packages, 'lingshu-' + id)
    const output = join(source, 'dist')
    const original = read(join(output, read(join(output, 'current.txt')).trim()))
    const pkg = decodePackage(original)
    expect(pkg.id).toBe(id)
    expect(pkg.kind).toBe('native')
    expect(pkg.requires ?? []).toEqual([])
    expect(pkg.skill !== undefined).toBe(id !== 'ptc')
    const buildId = () => entries.map(entry => read(join(core, 'lib', entry + '.js')))
    const before = buildId()
    const temp = mkdtempSync(join(tmpdir(), 'lingshu-standalone-'))
    try {
      for (const name of readdirSync(source)) {
        if (['dist', 'lib', 'node_modules', 'test'].includes(name)) continue
        cpSync(join(source, name), join(temp, name), { recursive: true })
      }
      const result = spawnSync(process.execPath, ['pack.mjs'], {
        cwd: temp, encoding: 'utf8', windowsHide: true, timeout: 30_000,
        env: { ...process.env, NODE_PATH: '', LINGSHU_MODULE_KIT: core },
      })
      expect(result.status, result.stderr).toBe(0)
      const filename = read(join(temp, 'dist/current.txt')).trim()
      expect(filename).toContain(fingerprint(pkg).slice(0, 12))
      expect(read(join(temp, 'dist', filename))).toBe(original)
      expect(buildId()).toEqual(before)
    } finally { rmSync(temp, { recursive: true, force: true, maxRetries: 5 }) }
  }, 40_000)
})
