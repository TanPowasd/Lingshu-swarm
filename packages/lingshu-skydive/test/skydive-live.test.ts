import { setTimeout as wait } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { localBinding, models } from '../src/model.js'
import { openBrowser } from '../src/browser/index.js'
import { Workbench } from '../src/workbench.js'
import { creating } from '../src/types.js'

const model = process.env.SKYDIVE_TEST_MODEL
const via = process.env.SKYDIVE_TEST_PROVIDER === 'ollama' ? 'ollama' : 'studio'
it.runIf(!!model)('uses a selected real local model and isolated browser, with verified task latencies', async () => {
  const stop = AbortSignal.timeout(120000)
  expect(await models(via, stop)).toContain(model)
  const binding = localBinding({ via, model: model! })
  const desk = new Workbench()
  const owner = {}
  const client = 'performance-fixture'
  const get = () => desk.status(owner, client)
  async function finish() {
    while (creating(get().phase)) await wait(12, undefined, { signal: stop })
    return get()
  }
  const cases = [
    ['把图表类型改成柱状图，开启数据标签。', '柱状图', '是'],
    ['换成面积图，关闭数据标签。', '面积图', '否'],
    ['请显示数据标签，并把图表类型调整为折线图。', '折线图', '是'],
    ['改用柱状图，不显示数据标签。', '柱状图', '否'],
    ['切换为面积图，并启用数据标签。', '面积图', '是'],
    ['把图表类型改成折线图，数据标签设为否。', '折线图', '否'],
  ] as const
  try {
    desk.open(owner, () => true, client, 0, { kind: 'report' }, s => openBrowser({ kind: 'report' }, [], s))
    const ready = await finish()
    expect(ready.phase).toBe('ready')
    desk.start(owner, client, desk.revision, { task: '指给我看在哪里修改图表类型。', mode: 'guide', pace: 0, auto: false }, binding)
    const guide = await finish()
    expect(guide.selected).toEqual([2])
    const results: number[][] = []
    let good = 0
    for (let i = 0; i < 24; i++) {
      const [task, chart, flag] = cases[i % cases.length]
      desk.start(owner, client, desk.revision, { task, mode: 'edit', pace: 0, auto: true }, binding)
      const state = await finish()
      const ok = state.phase === 'done' && state.fields.map(f => f.value).join('|') === ['本周交付进度', chart, flag, '青绿'].join('|')
      if (!ok) { console.log('mismatch in synthetic case', i, state.phase); continue }
      good++
      const { model, action, preview, total } = state.time
      results.push([model!, action!, preview!, total!])
    }
    function stats(i: number) {
      const sorted = results.map(row => row[i]).sort((a, b) => a - b)
      return { p50: sorted[Math.ceil(sorted.length * .5) - 1], p95: sorted[Math.ceil(sorted.length * .95) - 1] }
    }
    console.log('skydive-live', JSON.stringify({ good, open: ready.time.open, guide: guide.time,
      model: stats(0), verifiedWrites: stats(1), preview: stats(2), total: stats(3) }))
    expect(good).toBe(24)
  } finally { await desk.close() }
}, 130000)
