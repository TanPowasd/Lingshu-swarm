// Integration-only fixture. The test host owns this temporary profile and all its synthetic sources.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { ownerRpc } from './owner-rpc.mjs'

export async function testRecall(ctx, root, run, state) {
  const call = await ownerRpc(ctx, 'llmnotbook', root.id)
  const recall = async query => JSON.parse((await run(root, { query })).text)
  assert.equal((await call('status')).enabled, false)
  assert.equal((await recall('orderpilot')).status, 'unavailable')
  assert.equal(state().lastNotebookCheck?.check.status, 'unavailable')
  assert.match((await run(root, 'inspect(typeof tools.notebook_recall)')).output, /undefined/)
  const marker = 'private-grant-' + randomUUID()
  const { view, id } = await call('addText', { title: 'Order pilot', text: 'orderpilot cursor pagination ' + marker })
  const route = (await call('model')).route
  assert.equal(route.provider, 'mock')
  await call('share', {
    enabled: true, confirm: '授权主代理', route, selected: [id],
    versions: [view.sources.find(s => s.id === id).version],
  })
  const hit = await recall('orderpilot')
  assert.equal(hit.status, 'evidence', JSON.stringify(hit))
  assert.equal(state().lastNotebookCheck.check.status, 'evidence')
  assert.equal(state().lastNotebookCheck.check.count, hit.evidence.length)
  const citation = hit.evidence[0].citation
  assert.ok(hit.evidence[0].text.includes(marker))
  assert.equal((await recall(citation)).evidence[0].citation, citation)
  assert.ok(!JSON.stringify(state()).includes(marker))
  assert.ok(!JSON.stringify(state()).includes(citation))
  assert.ok(!JSON.stringify(state()).includes('orderpilot'))
  const missing = await recall('[000000000000000000000000#1 · 000000000000000000000000:L1]')
  assert.equal(missing.status, 'insufficient')
  assert.equal(state().lastNotebookCheck.check.status, 'insufficient')
  await call('share', { enabled: false })
  assert.equal((await recall(citation)).status, 'unavailable')
  assert.equal(state().lastNotebookCheck.check.status, 'unavailable')
  const brief = await run(root, 'inspect(await tools.swarm({action:"brief"}))')
  assert.match(brief.output, /上次无法查证/)
  assert.ok(!brief.output.includes(marker))
  await ctx.sessions.flush(root.session)
  const fork = await run(root, `inspect(await tools.swarm({
    action: "add", name: "privacy", agent:"host:dsh", workspace: "inherit", fork: "coordinator",
    brief: "Confirm scope", ownedPaths: ["README.md"]
  }))`)
  assert.match(fork.output, /contextNotice/)
  const member = state().members.find(m => m.name === 'privacy')
  assert.equal(member.contextMode, 'fresh')
  const child = ctx.agents.get(member.sessionId)
  await child.whenIdle()
  assert.equal(child.session.inheritedEventCount, 0)
  assert.equal(ctx.tools.get('notebook_recall', child), undefined)
  assert.ok(!JSON.stringify(await child.session.readEvents()).includes(marker))
  const scoped = await run(child, 'inspect(await tools.swarm({action:"brief"}))')
  assert.ok(!scoped.output.includes('上次无法查证'))
  await run(child, 'inspect(await tools.post_message({text:"@coordinator [done] scope checked"})); await tools.swarm_wait({})')
}
