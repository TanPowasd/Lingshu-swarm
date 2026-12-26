// Exercise the owner's actual RPC surface, starting with an unprovisioned profile.
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ownerRpc } from './owner-rpc.mjs'

export async function testEmpty(ctx) {
  const api = await ownerRpc(ctx, 'lingshu')
  let catalog = await api('catalog', { management: true })
  const item = id => catalog.items.find(m => m.id === id)
  const change = async (op, args, failure) => {
    const result = await api('modules/change', { op, revision: catalog.revision, ...args }, failure)
    if (!failure) catalog = result
  }
  const cwd = process.cwd()
  const handle = await ctx.agents.create({
    sessionId: 'hot-core', meta: { cwd }, agentOptions: { provider: 'mock', model: 'ptc-test' },
    setup: async scope => { await ctx.agentPresets.mount(scope) },
  })
  const scope = handle.agent
  const command = async line => (await ctx.commands.execute(scope, line, [], AbortSignal.timeout(5000)))?.result
  const hasCommand = name => ctx.commands.list(scope).some(c => c.name === name)
  const skill = id => ctx.skills.get('lingshu-' + id, { cwd, scope })
  const hasPreset = async () => (await ctx.agentPresets.list()).some(p => p.id === 'lingshu-ptc')
  const assertEmpty = async () => {
    assert.deepEqual(catalog.items, [])
    assert.equal(hasCommand('lingshu'), true)
    assert.equal(hasCommand('handoff'), false)
    assert.equal(hasCommand('swarm'), false)
    assert.equal(await hasPreset(), false)
    assert.equal(ctx.get('lingshuMemory'), undefined)
    assert.equal(ctx.sessionProjections.snapshot(scope.session).values.dshSwarm, undefined)
    for (const id of ['handoff', 'memory', 'ptc']) {
      assert.equal(await skill(id), undefined)
      assert.equal(ctx.get('lingshu.feature.' + id), undefined)
      assert.equal((await command('/lingshu ' + id)).kind, 'error')
    }
  }
  await assertEmpty()
  const { inbox, modules } = await api('modules/available')
  assert.deepEqual(modules, [])
  const folder = join(process.env.DSH_HOME, 'profiles', 'web', 'lingshu')
  assert.equal(inbox, join(folder, 'inbox'))
  mkdirSync(inbox, { recursive: true })
  const stage = async (id, update = false) => {
    const file = id + '.lingshu.json'
    const source = join(cwd, file)
    const target = join(inbox, file)
    if (update) {
      const pkg = JSON.parse(readFileSync(source, 'utf8'))
      pkg.version = '2.0.0'
      pkg.server += '\n// hot replacement of ' + id
      if (pkg.skill) pkg.skill.content += '\nSecond edition'
      writeFileSync(target, JSON.stringify(pkg))
    } else copyFileSync(source, target)
    const staged = (await api('modules/available')).modules.find(m => m.id === id)
    const fields = { source: { local: staged.digest }, digest: staged.digest }
    const preview = await api('modules/preview', fields.source)
    assert.equal(preview.id, id)
    assert.equal(preview.digest, fields.digest)
    return fields
  }
  const install = async id => {
    const staged = await stage(id)
    await change('install', staged)
    assert.equal(item(id).status, 'disabled')
    assert.equal(await skill(id), undefined)
    await change('enable', { id }, 'TRUST_REQUIRED')
    await change('enable', { id, trust: staged.digest })
    assert.equal(item(id).status, 'ready')
    assert.equal((await command('/lingshu ' + id)).kind, 'success')
  }
  const upgrade = async id => {
    const directory = (await skill(id))?.resourceBase.path
    const previous = item(id).digest
    const fields = { id, previous, ...await stage(id, true) }
    await change('replace', { ...fields, trust: previous }, 'TRUST_REQUIRED')
    assert.equal(item(id).digest, previous)
    await change('replace', { ...fields, trust: fields.digest })
    assert.equal(item(id).status, 'ready')
    assert.equal(item(id).version, '2.0.0')
    if (directory) {
      assert.equal(existsSync(directory), false, 'Old skill files should be released')
      assert.match((await skill(id)).content, /Second edition/)
      await api('modules/client', { id, digest: previous }, 'NOT_FOUND')
      assert.ok((await api('modules/client', { id, digest: fields.digest })).code)
    }
  }
  await install('memory')
  assert.ok(ctx.get('lingshuMemory'))
  assert.equal(hasCommand('handoff'), false)
  await upgrade('memory')
  await change('uninstall', { id: 'memory' })
  await assertEmpty()

  await install('handoff')
  assert.equal(hasCommand('handoff'), true)
  assert.match((await command('/handoff memory')).text, /项目记忆已关闭/)
  await upgrade('handoff')
  const root = (await skill('handoff')).resourceBase.path
  assert.ok(existsSync(join(root, 'references', 'ptc.md')))
  await install('memory')
  assert.equal((await skill('handoff')).resourceBase.path, root, 'Enabling memory must not remount handoff')
  await upgrade('memory')
  assert.equal((await skill('handoff')).resourceBase.path, root)
  await change('disable', { id: 'memory' })
  assert.equal(ctx.get('lingshuMemory'), undefined)
  assert.ok(hasCommand('handoff'))
  await change('enable', { id: 'memory', trust: item('memory').digest })
  await install('ptc')
  assert.equal(await hasPreset(), true)
  const using = await ctx.agents.create({
    sessionId: 'hot-preset', meta: { cwd, agentPreset: 'lingshu-ptc' }, agentOptions: { provider: 'mock', model: 'ptc-test' },
    setup: async scope => { await ctx.agentPresets.mount(scope, 'lingshu-ptc') },
  })
  assert.equal(ctx.agentPresets.composedPreset(using.agent.ctx), 'lingshu-ptc')
  assert.ok(ctx.agents.list().some(agent => agent.session.id === using.agent.session.id))
  await change('disable', { id: 'ptc' }, 'IN_USE')
  await using.dispose()
  await upgrade('ptc')
  await change('uninstall', { id: 'ptc' })
  assert.equal(await hasPreset(), false)
  const memory = ctx.get('lingshuMemory')
  await change('uninstall', { id: 'handoff' })
  assert.equal(hasCommand('handoff'), false)
  assert.equal(existsSync(root), false)
  assert.equal(ctx.get('lingshuMemory'), memory)
  assert.equal((await command('/lingshu memory')).kind, 'success')
  await change('uninstall', { id: 'memory' })
  await assertEmpty()
  const registry = JSON.parse(readFileSync(join(folder, 'registry.json'), 'utf8'))
  assert.deepEqual(registry.packages, [])
  assert.deepEqual(registry.preferences, {})
  await handle.dispose()
}
