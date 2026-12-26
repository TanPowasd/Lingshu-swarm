import type {} from '@deepseek-ai/dsh-skill'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FeatureContext } from './contracts.js'
import type { ModulePackage } from './packages.js'

/** A fresh runtime location prevents stale references after a hot update. No paths come from the client. */
export async function mountSkill(ctx: FeatureContext, pkg: ModulePackage) {
  if (!pkg.skill) return
  const { description, content, references } = pkg.skill
  const name = 'lingshu-' + pkg.id
  if (pkg.kind === 'portable') {
    ctx.host.skills.register({
      name, source: 'runtime', description, content,
      resourceBase: { kind: 'opaque', description: '灵枢 · ' + pkg.title },
    })
    return
  }
  const root = await mkdtemp(join(tmpdir(), name + '-'))
  ctx.onDispose(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const file = join(root, 'SKILL.md')
  await writeFile(file, ['---', 'name: ' + name, 'description: ' + JSON.stringify(description), '---', '', content, ''].join('\n'),
    { mode: 0o600, flag: 'wx' })
  if (references && Object.keys(references).length) {
    const folder = join(root, 'references')
    await mkdir(folder, { mode: 0o700 })
    for (const [key, markdown] of Object.entries(references)) {
      // File names are validated by the module schema before any installation or activation.
      await writeFile(join(folder, key), markdown, { mode: 0o600, flag: 'wx' })
    }
  }
  ctx.signal.throwIfAborted()
  ctx.host.skills.register({
    name, description, content, source: 'runtime', path: file,
    resourceBase: { kind: 'directory', path: root },
  })
}
