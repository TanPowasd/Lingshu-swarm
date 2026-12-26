// Run the exact state transitions embedded in the offline preview. No desktop or model required.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
const source = html.match(/<script id="rehearsal">([\s\S]+?)<\/script>/)[1]
const create = runInNewContext(source + '\ncreateRehearsal', {}, { timeout: 1000 })
const step = (m, op) => assert.equal(m.act(op, m.token()), true, op)
function run(...ops) {
  const m = create()
  for (const op of ops) step(m, op)
  return m
}

test('guidance changes no data even if a confirm command is attempted', () => {
  const m = run('guide')
  assert.equal(m.act('confirm', m.token()), false)
  step(m, 'next')
  assert.equal(m.read().phase, 'done')
  assert.equal(m.read().chart, 'line')
  assert.equal(m.read().dispatched, false)
})

test('a correction before the edit cancels delivery and keeps the chart edit', () => {
  const m = run('start', 'redirect', 'next', 'next')
  assert.equal(m.read().phase, 'done')
  assert.equal(m.read().chart, 'bar')
  assert.equal(m.read().dispatched, false)
})

test('late approval cannot revive an old plan after a correction', () => {
  const m = run('start', 'next', 'review')
  const old = m.token()
  step(m, 'redirect')
  assert.equal(m.act('confirm', old), false)
  assert.equal(m.act('confirm', m.token()), false)
  step(m, 'next')
  assert.equal(m.read().draftOnly, true)
  assert.equal(m.read().dispatched, false)
})

for (const interrupt of ['takeover', 'window']) {
  test(interrupt + ' requires explicit resume, fresh observation and new approval', () => {
    const m = run('start', 'next', 'review')
    const { snapshot } = m.read()
    const old = m.token()
    step(m, interrupt)
    assert.equal(m.read().phase, 'paused')
    for (const op of ['next', 'confirm', 'review']) assert.equal(m.act(op, m.token()), false)
    step(m, 'resume')
    assert.ok(m.read().snapshot > snapshot)
    step(m, 'review')
    assert.equal(m.act('confirm', old), false)
    assert.equal(m.read().dispatched, false)
    step(m, 'confirm')
    assert.equal(m.read().dispatched, true)
  })
}

test('a review token can be redeemed once and success requires readback', () => {
  const m = run('start', 'next')
  assert.equal(m.act('confirm', m.token()), false)
  step(m, 'review')
  const approval = m.token()
  step(m, 'confirm')
  assert.equal(m.read().verified, false)
  assert.equal(m.act('confirm', approval), false)
  assert.equal(m.act('confirm', m.token()), false)
  step(m, 'next')
  assert.equal(m.read().verified, true)
  assert.equal(m.read().phase, 'done')
})

test('stop invalidates queued work without undoing an already applied edit', () => {
  const m = run('start', 'next', 'review')
  const old = m.token()
  step(m, 'stop')
  assert.equal(m.read().phase, 'stopped')
  assert.equal(m.read().chart, 'bar')
  assert.equal(m.act('confirm', old), false)
  assert.equal(m.read().dispatched, false)
  for (const op of ['reset', 'start', 'next', 'review']) step(m, op)
  assert.equal(m.act('confirm', old), false)
})

test('interruption after submission leaves an unknown outcome with no automatic retry', () => {
  for (const trigger of ['stop', 'window', 'takeover']) {
    const m = run('start', 'next', 'review', 'confirm')
    const old = m.token()
    step(m, trigger)
    assert.equal(m.read().phase, 'uncertain')
    assert.equal(m.read().verified, false)
    assert.equal(m.act('next', old), false)
    for (const op of ['resume', 'confirm', 'next', 'start']) assert.equal(m.act(op, m.token()), false)
  }
})

test('mixed events never dispatch without live approval or after an invalidation', () => {
  const events = ['start','guide','takeover','window','redirect','resume','review','next','confirm','stop','reset']
  let seed = 81
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
  for (let round = 0; round < 250; round++) {
    const m = create()
    let previous = m.token()
    for (let n = 0; n < 80; n++) {
      const op = events[random() % events.length]
      const token = m.token()
      const supplied = random() % 5 === 0 ? previous : token
      const before = m.read()
      m.act(op, supplied)
      const after = m.read()
      if (!before.dispatched && after.dispatched) {
        assert.equal(op, 'confirm')
        assert.equal(before.phase, 'review')
        assert.equal(supplied, token)
      }
      if (after.verified) assert.ok(after.dispatched)
      if (after.draftOnly || after.mode === 'guide') assert.equal(after.dispatched, false)
      previous = token
    }
  }
})
