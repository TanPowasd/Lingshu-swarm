import { afterEach, describe, it, expect } from 'vitest'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { openBrowser } from '../src/browser/index.js'
import { executable } from '../src/browser/pipe.js'
import type { Surface } from '../src/types.js'

let surface: Surface | undefined
afterEach(async () => { await surface?.close(); surface = undefined })
const enabled = process.env.SKYDIVE_BROWSER_TEST === '1' && !!executable()
describe.runIf(enabled)('Skydive product browser on an owned, disposable headless process', () => {
  it('executes real form changes, rejects stale state and exports script-free content', async () => {
    const signal = AbortSignal.timeout(12000)
    surface = await openBrowser({ kind: 'report' }, [], signal)
    const before = await surface.observe(signal)
    const result = await surface.write(before, { id: 2, value: '柱状图' }, signal)
    expect(result.fields[1].value).toBe('柱状图')
    expect((await surface.observe(signal)).fields).toEqual(result.fields)
    await expect(surface.write(before, { id: 2, value: '面积图' }, signal)).rejects.toThrow(/已变化/)
    const after = await surface.write(result, { id: 1, value: '</figcaption><script>untrusted()</script>' }, signal)
    expect(after.fields[0].value).toContain('untrusted')
    expect(await surface.preview!([1], signal)).toMatch(/^\/9j/)
    const exported = await surface.export!(signal)
    expect(exported.name).toMatch(/\.html$/)
    expect(exported.text).toContain('&lt;script&gt;')
    expect(exported.text).not.toContain('<script>')
  }, 15000)
  it('keeps imported HTML inert, ignores sensitive controls, and only reads the host-pinned URL', async () => {
    const hits: string[] = []
    const server = createServer((req, response) => {
      hits.push(req.url ?? '')
      response.setHeader('Content-Type', 'text/html')
      response.end(`<form><label for="test">地区</label><select id="test"><option>华东</option><option>华南</option></select>
      <script>fetch("http://" + location.host + "/leak")</script><img src="http://` + req.headers.host + `/track">
      <input type=password name=secret value=hidden><input type=hidden value=token><input name="API key" value="private">
      <input type=checkbox aria-label="显示标签"><input name="普通文本" value="hello"><button>提交</button></form>`)
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('test server failed')
      const url = 'http://127.0.0.1:' + address.port + '/form'
      const signal = AbortSignal.timeout(12000)
      surface = await openBrowser({ kind: 'page', index: 0 }, [{ title: '测试', url }], signal)
      const original = await surface.observe(signal)
      expect(original.fields.map(f => f.name)).toEqual(['地区', '显示标签', '普通文本'])
      expect(JSON.stringify(original.fields)).not.toContain('private')
      const next = await surface.write(original, { id: 1, value: '华南' }, signal)
      await surface.write(next, { id: 2, value: '是' }, signal)
      expect(JSON.parse((await surface.export!(signal)).text).map((f: { value: string }) => f.value)).toEqual(['华南', '是', 'hello'])
      expect(hits).toEqual(['/form'])
    } finally { server.close() }
  }, 15000)
  it('preserves Unicode across pipe frames, line breaks and text export', async () => {
    const signal = AbortSignal.timeout(12000)
    surface = await openBrowser({ kind: 'document', text: '草稿' }, [], signal)
    const next = '一行 🛠\n下一行\n' + '表格'.repeat(2200)
    const state = await surface.write(await surface.observe(signal), { id: 1, value: next }, signal)
    expect(state.fields[0].value).toEqual(next)
    expect(await surface.export!(signal)).toEqual({ name: 'skydive.txt', text: next })
  }, 15000)
})
