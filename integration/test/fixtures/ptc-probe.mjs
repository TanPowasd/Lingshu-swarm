// Loaded only by the ephemeral Web host, using that host's own Cordis services.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ownerRpc } from './owner-rpc.mjs'

export const name = 'swarm-ptc-probe'
export const inject = ['agentPresets', 'agents', 'commands', 'skills', 'tools', 'llm', 'sessionProjections', 'sessions']
const withNotebook = process.env.SWARM_PTC_BOOK === '1'
const standalone = process.env.SWARM_NO_HANDOFF === '1'
const handoffOnly = process.env.SWARM_NO_MEMORY === '1'
if (!process.env.SWARM_PTC_HEADLESS) inject.push('webServer', 'lingshu.platform')

export async function apply(ctx) {
  assert.equal(process.env.SWARM_PTC_TEST, process.cwd())
  const model = await installMock(ctx)
  if (process.env.SWARM_PTC_HEADLESS) {
    model.programs.set('headless', `{
      const skill = await tools.skill({name: "lingshu-handoff"})
      const brief = await tools.swarm({action:"brief"})
      if (skill.name !== "lingshu-handoff" || !brief.includes("Check CLI")) throw Error("Unexpected skill or task")
      const done = await tools.post_message({text:"[done] Checked CLI"})
      inspect(done.tag + ":" + skill.name)
    }`)
    return
  }
  const timer = setTimeout(() => verify(ctx, model).then(
    () => finish(0, 'PTC probe passed'),
    error => finish(1, error.stack ?? String(error)),
  ), 350)
  ctx.effect(() => () => clearTimeout(timer))
}

function finish(code, message) {
  writeFileSync('probe-result.txt', message)
  process.exit(code)
}

async function installMock(ctx) {
  const host = createRequire(process.env.SWARM_TEST_DSH_BIN)
  const { LlmAdapter, createUserMessage } = await import(pathToFileURL(host.resolve('@deepseek-ai/dsh-llm')).href)
  const calls = []
  const programs = new Map()
  ctx.llm.registerAdapter(['mock'], new class extends LlmAdapter {
    async listModels(provider) { return [{ provider, id: 'ptc-test', name: 'PTC test' }] }
    async resolveModel(provider, id) { return { provider, id, name: id } }
    async *stream(options) {
      if (options.tools) {
        const messages = JSON.stringify(options.messages)
        calls.push({ names: options.tools.map(t => t.name), messages })
        for (const [id, code] of programs) {
          if (!messages.includes('[' + id + ']')) continue
          programs.delete(id)
          const name = typeof code === 'string' ? 'run_code' : 'notebook_recall'
          const args = JSON.stringify(typeof code === 'string' ? { description: 'Check the handoff', code } : code)
          yield { type: 'block-start', index: 0, blockType: 'tool-call' }
          yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
          yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
      }
      const receipt = options.messages.find(m => m.role === 'tool' && m.toolCallId === 'headless')
      const text = receipt ? JSON.stringify(receipt.content) : 'Test'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 1, totalTokens: 9 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }())
  return { calls, programs, createUserMessage }
}

async function verify(ctx, { calls, programs, createUserMessage }) {
  if (process.env.SWARM_EMPTY_CORE === '1') return (await import('./empty-probe.mjs')).testEmpty(ctx)
  const list = await ctx.agentPresets.list()
  const preset = list.find(p => p.id === 'lingshu-ptc')
  assert.ok(preset, JSON.stringify(ctx.get('lingshu.platform').list()))
  assert.equal(preset.broken, undefined, JSON.stringify(preset))
  assert.equal(ctx.agentPresets.defaultId, 'standard')
  const cwd = process.cwd()
  if (process.env.SWARM_REOPEN === '1') {
    const api = await ownerRpc(ctx, 'lingshu')
    const current = await api('catalog', { management: true })
    for (const [id, status] of Object.entries({ memory: 'disabled', handoff: 'disabled', 'task-list': 'ready', 'native-probe': 'ready' })) {
      assert.equal(current.items.find(m => m.id === id)?.status, status, JSON.stringify(current))
    }
    const restored = await ctx.agents.create({
      sessionId: 'probe-after-restart', meta: { cwd, agentPreset: preset.id },
      agentOptions: { provider: 'mock', model: 'ptc-test' },
      setup: async scope => { await ctx.agentPresets.mount(scope, preset.id) },
    })
    const scope = restored.agent
    const command = async line => (await ctx.commands.execute(scope, line, [], AbortSignal.timeout(5000)))?.result
    assert.match((await command('/lingshu task-list remember')).text, /- \[ \] remember/)
    assert.equal((await command('/lingshu native-probe startup')).text, 'STARTUP')
    assert.ok(await ctx.skills.get('lingshu-task-list', { cwd, scope }))
    assert.ok(await ctx.skills.get('lingshu-native-probe', { cwd, scope }))
    assert.equal(await ctx.skills.get('lingshu-memory', { cwd, scope }), undefined)
    await restored.dispose()
    return
  }
  const normal = await ctx.agents.create({
    sessionId: 'probe-standard', meta: { cwd },
    agentOptions: { provider: 'mock', model: 'ptc-test' },
    setup: async scope => { await ctx.agentPresets.mount(scope) },
  })
  const native = ctx.tools.getAll(normal.agent).map(t => t.name)
  assert.ok(native.includes('read') && native.includes('skill'))
  assert.ok(!native.includes('run_code') && !native.includes('swarm'))
  assert.equal(!!await ctx.skills.get('lingshu-handoff', { cwd, scope: normal.agent }), !standalone)
  assert.equal(!!await ctx.skills.get('lingshu-memory', { cwd, scope: normal.agent }), !handoffOnly)
  if (withNotebook) assert.ok(native.includes('notebook_recall'), 'Native provider must remain independent')
  await normal.dispose()
  const mount = async scope => { await ctx.agentPresets.mount(scope, preset.id) }
  const handle = await ctx.agents.create({
    sessionId: 'probe-lingshu-ptc',
    meta: { cwd, agentPreset: preset.id },
    agentOptions: { provider: 'mock', model: 'ptc-test' },
    setup: mount,
  })
  const root = handle.agent
  const permissions = 'inspect([typeof tools.read, typeof tools.write, typeof tools.edit, typeof tools.ask_user_question].join("/"))'
  const state = () => ctx.sessionProjections.snapshot(root.session).values.dshSwarm
  const checkPreset = agent => {
    assert.equal(ctx.agentPresets.composedPreset(agent.ctx), preset.id)
    const names = ['run_code']
    if (withNotebook && !handoffOnly && !agent.session.header.origin) names.push('notebook_recall')
    assert.deepEqual(ctx.tools.getAll(agent).map(t => t.name), names)
  }
  let seq = 0
  const run = async (agent, code) => {
    // Nested PTC dispatch records must be emitted during a real, replayable turn.
    const id = 'program-' + ++seq
    programs.set(id, code)
    agent.followup(createUserMessage({
      content: [{ type: 'text', text: '[' + id + ']' }], source: { kind: 'user' },
    }))
    await agent.whenIdle()
    const events = await agent.session.readEvents()
    const result = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === id)?.data
    assert.ok(result, id + ' did not run: ' + events.slice(-6).map(e => e.type).join(','))
    const output = JSON.stringify(result.message.content)
    assert.equal(result.message.isError, false, code + '\n' + output)
    const concluded = !events.some(e => e.type === 'assistant/message' && e.data.turn === result.turn && e.data.step > result.step)
    return { output, concluded, text: result.message.content[0].text }
  }
  checkPreset(root)
  if (handoffOnly) {
    const command = async line => (await ctx.commands.execute(root, line, [], AbortSignal.timeout(5000)))?.result
    assert.equal((await command('/lingshu memory')).kind, 'error')
    assert.equal((await command('/lingshu handoff')).kind, 'success')
    assert.match((await command('/handoff memory')).text, /项目记忆已关闭/)
    assert.equal(await ctx.skills.get('lingshu-memory', { cwd, scope: root }), undefined)
    assert.match((await run(root, 'inspect((await tools.skill({ name: "lingshu-handoff" })).name)')).output, /lingshu-handoff/)
    assert.match((await run(root, 'inspect(typeof tools.notebook_recall)')).output, /undefined/)
    await handle.dispose()
    return
  }
  const memorySkill = await ctx.skills.get('lingshu-memory', { cwd, scope: root })
  assert.ok(memorySkill, 'Project memory should have its own skill provider')
  assert.equal(memorySkill.resourceBase.kind, 'directory')
  assert.match((await run(root, 'inspect((await tools.skill({ name: "lingshu-memory" })).name)')).output, /lingshu-memory/)
  if (standalone) {
    const commands = ctx.commands.list(root).map(cmd => cmd.name)
    assert.ok(commands.includes('lingshu'))
    assert.ok(!commands.includes('handoff') && !commands.includes('swarm'))
    assert.equal(await ctx.skills.get('lingshu-handoff', { cwd, scope: root }), undefined)
    assert.equal(ctx.get('lingshu.feature.handoff'), undefined)
    assert.equal(ctx.sessionProjections.snapshot(root.session).values.dshSwarm, undefined)
    const command = async line => (await ctx.commands.execute(root, line, [], AbortSignal.timeout(5000)))?.result
    assert.equal((await command('/lingshu memory')).kind, 'success')
    assert.equal((await command('/lingshu handoff')).kind, 'error')
    assert.match((await run(root, 'inspect(typeof tools.swarm)')).output, /undefined/)
    const api = await ownerRpc(ctx, 'lingshu')
    const list = await api('modules/available')
    const sample = list.modules.find(m => m.id === 'task-list')
    assert.ok(sample, 'Missing installable module in package')
    let directory = await api('catalog', { management: true })
    const change = async (op, args) => {
      directory = await api('modules/change', { op, revision: directory.revision, ...args })
    }
    const query = { name: 'lingshu-task-list' }
    const lookup = () => ctx.skills.get(query.name, { cwd, scope: root })
    await change('install', { source: { local: sample.digest }, digest: sample.digest })
    assert.equal(await lookup(), undefined)
    assert.equal((await command('/lingshu task-list hello')).kind, 'error')
    await change('enable', { id: sample.id })
    assert.ok(await lookup())
    assert.match((await command('/lingshu task-list hello')).text, /- \[ \] hello/)
    assert.match((await run(root, 'inspect(await tools.lingshu_task_list({input:"hello"}))')).output, /hello/)
    assert.match((await run(root, 'inspect((await tools.skill({name:"lingshu-task-list"})).name)')).output, /lingshu-task-list/)
    await change('disable', { id: sample.id })
    assert.equal(await lookup(), undefined)
    assert.match((await run(root, 'inspect(typeof tools.lingshu_task_list)')).output, /undefined/)
    await change('enable', { id: sample.id })
    await change('uninstall', { id: sample.id })
    assert.equal(await lookup(), undefined)
    assert.match((await run(root, 'inspect(typeof tools.lingshu_task_list)')).output, /undefined/)
    assert.equal(directory.items.find(m => m.id === sample.id), undefined)
    const local = list.modules.find(m => m.id === 'native-probe')
    assert.ok(local, 'Native test package was not staged')
    await change('install', { source: { local: local.digest }, digest: local.digest })
    await change('enable', { id: local.id, trust: local.digest })
    assert.equal((await command('/lingshu native-probe hello')).text, 'HELLO')
    assert.match((await run(root, 'inspect(await tools.lingshu_native_probe({ input: "probe" }))')).output, /PROBE/)
    assert.ok(await ctx.skills.get('lingshu-native-probe', { cwd, scope: root }))
    await change('uninstall', { id: local.id })
    assert.equal(await ctx.skills.get('lingshu-native-probe', { cwd, scope: root }), undefined)
    assert.match((await run(root, 'inspect(typeof tools.lingshu_native_probe)')).output, /undefined/)
    if (withNotebook) {
      assert.equal(JSON.parse((await run(root, { query: '@recent' })).text).status, 'unavailable')
      assert.match((await command('/lingshu memory')).text, /上次无法查证/)
    }
    if (process.env.SWARM_PTC_DEMO === '1') {
      assert.ok(await ctx.skills.get('lingshu-release-notes', { cwd, scope: root }))
      assert.match((await command('/lingshu')).text, /技能 \/lingshu-release-notes/)
      assert.match((await command('/lingshu release-notes')).text, /发布说明已启用/)
      assert.match((await run(root, 'inspect(await tools.release_notes_status({}))')).output, /发布说明已启用/)
    }
    await change('install', { source: { local: sample.digest }, digest: sample.digest })
    await change('enable', { id: sample.id })
    await change('install', { source: { local: local.digest }, digest: local.digest })
    await change('enable', { id: local.id, trust: local.digest })
    await change('disable', { id: 'memory' })
    assert.equal(await ctx.skills.get('lingshu-memory', { cwd, scope: root }), undefined)
    assert.deepEqual(ctx.tools.getAll(root).map(t => t.name), ['run_code'])
    await handle.dispose()
    return
  }
  root.followup(createUserMessage({
    content: [{ type: 'text', text: '/lingshu-handoff Review this project.' }], source: { kind: 'user' },
  }))
  await root.whenIdle()
  assert.ok(calls.some(c => c.messages.includes('references/recovery.md')), 'Skill gesture did not load instructions')
  assert.equal(state() ?? null, null, 'Loading a skill should leave the session idle')
  const skill = await ctx.skills.get('lingshu-handoff', { cwd, scope: root })
  assert.ok(skill, 'Module skill did not reach the preset')
  assert.equal(skill.resourceBase.kind, 'directory')
  const docs = readFileSync(join(skill.resourceBase.path, 'references', 'ptc.md'), 'utf8')
  const examples = [...docs.matchAll(/\x60{3}ts\r?\n([\s\S]+?)\r?\n\x60{3}/g)].map(m => m[1])
  assert.equal(examples.length, 9)
  const skillResult = await run(root, 'inspect((await tools.skill({name:"lingshu-handoff"})).resourceBase)')
  assert.match(skillResult.output, /lingshu-handoff/)
  const ref = await run(root, `{
    const skill = await tools.skill({ name: 'lingshu-handoff' })
    const doc = await tools.read({ file_path: skill.resourceBase.path + '/references/ptc.md' })
    inspect(JSON.stringify(doc).slice(0, 480))
  }`)
  assert.match(ref.output, /run_code/)
  const reads = await run(root, examples[2])
  assert.match(reads.output, /read-fixture/)
  assert.match((await run(root, permissions)).output, /function\/function\/function\/function/)
  const command = await ctx.commands.execute(root, '/handoff --team Verify PTC', [], AbortSignal.timeout(8_000))
  assert.ok(command, 'No handoff command')
  await root.whenIdle()
  assert.equal(state()?.status, 'active', JSON.stringify(command.result))
  const management = await ownerRpc(ctx, 'lingshu')
  const initial = await management('catalog', { management: true })
  await management('modules/change', { op: 'disable', id: 'handoff', revision: initial.revision }, 'IN_USE')
  assert.equal(state().status, 'active')
  if (withNotebook) await (await import('./notebook-probe.mjs')).testRecall(ctx, root, run, state)
  const brief = await run(root, examples[0])
  assert.match(brief.output, /Verify PTC/)
  const plan = await run(root, examples[3])
  assert.equal(state().plan.length, 2, plan.output)
  const add = await run(root, examples[4])
  const member = state().members.find(m => m.name === 'api')
  assert.ok(member?.sessionId, add.output)
  const worker = ctx.agents.get(member.sessionId)
  assert.ok(worker, add.output)
  checkPreset(worker)
  await worker.whenIdle()
  assert.match((await run(worker, permissions)).output, /function\/function\/function\/undefined/)
  assert.match((await run(worker, examples[0])).output, /orders/)
  assert.equal(member.workspaceMode, 'tree')
  writeFileSync(join(member.workspacePath, 'src', 'orders.ts'), 'export const items = [], nextCursor = null\n')
  const receipt = await run(worker, 'inspect(await tools.post_message({text:"@coordinator [done] src/orders.ts ready",meta:{taskId:"api"}}))')
  assert.equal(state().board.at(-1)?.tag, 'done', receipt.output)
  const landed = await run(root, examples[6])
  assert.match(landed.output, /fullyLanded/)
  assert.match(landed.output, /passed/)
  assert.equal(state().landHistory.at(-1).verifyCommand, 'node verify.mjs')
  assert.match(readFileSync('src/orders.ts', 'utf8'), /nextCursor/)
  const updated = await run(root, examples[7])
  assert.equal(state().plan[0].status, 'done', updated.output)
  await run(root, 'inspect(await tools.swarm({action:"add",name:"web"}))')
  const web = ctx.agents.get(state().members.find(m => m.name === 'web')?.sessionId)
  checkPreset(web)
  await web.whenIdle()
  const report = await run(web, examples[5])
  assert.equal(report.concluded, true, report.output)
  const page = await run(root, examples[1])
  assert.match(page.output, /author/)
  assert.equal(state().plan.find(p => p.id === 'web').status, 'blocked')
  assert.ok(calls.length >= 4, 'Both agents should use the mock adapter')
  for (const call of calls) {
    const workerCall = call.messages.includes('成员协议')
    assert.deepEqual(call.names.toSorted(), withNotebook && !workerCall ? ['notebook_recall', 'run_code'] : ['run_code'])
  }
  assert.equal(programs.size, 0)
  assert.ok(calls.some(c => c.messages.includes('PTC：') && c.messages.includes('协调者协议')))
  assert.ok(calls.some(c => c.messages.includes('PTC：') && c.messages.includes('成员协议')))
  await ctx.commands.execute(root, '/handoff pause', [], AbortSignal.timeout(8000))
  await root.whenIdle()
  assert.equal(state().status, 'paused')
  const pausedId = state().handoffId
  const stopped = await management('modules/change', { op: 'disable', id: 'handoff', revision: initial.revision })
  assert.equal(ctx.commands.list(root).some(c => c.name === 'handoff'), false)
  assert.equal(await ctx.skills.get('lingshu-handoff', { cwd, scope: root }), undefined)
  await management('modules/change', { op: 'enable', id: 'handoff', revision: stopped.revision,
    trust: stopped.items.find(f => f.id === 'handoff').digest })
  assert.equal(ctx.commands.list(root).filter(c => c.name === 'handoff').length, 1)
  assert.ok(await ctx.skills.get('lingshu-handoff', { cwd, scope: root }))
  assert.equal(state().handoffId, pausedId)
  assert.equal(state().status, 'paused')
  const webId = web.id
  const webPath = web.session.header.cwd
  await ctx.sessions.flush(root.session)
  await handle.dispose()
  const recovered = await ctx.agents.resume({ resumeSessionId: root.id, setup: mount })
  checkPreset(recovered.agent)
  await ctx.commands.execute(recovered.agent, '/handoff resume continue', [], AbortSignal.timeout(8000))
  await recovered.agent.whenIdle()
  await run(recovered.agent, 'inspect(await tools.post_message({ text: "@web continue" }))')
  const restored = ctx.agents.get(webId)
  assert.ok(restored && restored !== web, 'The previous web member should restart')
  checkPreset(restored)
  assert.equal(restored.session.header.cwd, webPath)
  assert.match((await run(restored, examples[0])).output, /list\.tsx/)
  const resumedState = () => ctx.sessionProjections.snapshot(recovered.agent.session).values.dshSwarm
  const pending = join(webPath, 'src', 'list.tsx')
  writeFileSync(pending, 'export const disabled = (loading: boolean) => loading\n')
  // A premature close must preserve both the working copy and the live handoff.
  const blocked = await run(recovered.agent, examples[8])
  assert.equal(resumedState().status, 'active', blocked.output)
  assert.match(blocked.output, /web/)
  assert.equal(resumedState().board.at(-1).tag, 'blocked')
  assert.match(readFileSync(pending, 'utf8'), /disabled/)
  await run(restored, 'inspect(await tools.post_message({text:"@coordinator [done] src/list.tsx ready",meta:{taskId:"web"}}))')
  await run(recovered.agent, 'inspect(await tools.swarm({action:"land",name:"web"}))')
  assert.match(readFileSync('src/list.tsx', 'utf8'), /disabled/)
  execFileSync(process.execPath, ['verify.mjs'], { cwd, windowsHide: true })
  if (resumedState().plan.some(t => t.id === 'web' && t.status !== 'done')) {
    await run(recovered.agent, 'inspect(await tools.swarm({action:"plan",planItems:[{id:"web",status:"done"}]}))')
  }
  await run(recovered.agent, `inspect(await tools.swarm({
    action: "add", name: "verify", role: "verifier", workspace: "inherit", brief: "Check both contracts."
  }))`)
  const verifier = ctx.agents.get(resumedState().members.find(m => m.name === 'verify')?.sessionId)
  checkPreset(verifier)
  await verifier.whenIdle()
  assert.match((await run(verifier, permissions)).output, /function\/undefined\/undefined\/undefined/)
  await run(verifier, 'inspect(await tools.post_message({ text: "@coordinator [done] PASS node verify.mjs" })); await tools.swarm_wait({})')
  const finish = await run(recovered.agent, examples[8])
  assert.equal(resumedState().status, 'done', finish.output)
  const boardHead = resumedState().boardHeadSeq
  const draft = await ctx.commands.execute(recovered.agent, '/handoff memory', [], AbortSignal.timeout(5000))
  assert.equal(draft.result.kind, 'success')
  assert.match(draft.result.text, /影子验证通过/)
  assert.match(draft.result.text, /node verify\.mjs/)
  assert.doesNotMatch(draft.result.text, /private-grant-|unused-legacy-command/)
  assert.equal(resumedState().boardHeadSeq, boardHead)
  checkPreset(recovered.agent)
  await recovered.dispose()
}
