import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { it, expect } from 'vitest'
import { edge } from './edge.js'
import { executable } from '../src/browser/pipe.js'
import { TabPicker } from '../src/browser/paired-tab.js'
import type { Observation } from '../src/types.js'

const site = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>我的应用</title></head>
<body style="min-height:2300px">
<label>关键词<input name="search" value="原稿" oninput="document.querySelector('output').textContent=this.value"></label>
<button id="plus" onclick="document.getElementById('count').textContent++">计数</button><b id="count">0</b>
<input type=password aria-label="密码" value="private"><input name="token" value="private"><input type=hidden value="private">
<output></output>
<label>选项<select><option>红色</option><option>绿色</option></select></label>
<label>显示详情<input type=checkbox></label>
<div style="height:160px;overflow:auto;width:300px" aria-label="内容区"><div style="height:900px">长内容</div></div>
<button style="display:none">隐藏按钮</button>
<a href="https://example.invalid/">离开本站</a><a href="/new" target="_blank">新窗口</a>
<button id="replace">可替换</button>
<div role="textbox" contenteditable="true" aria-label="正文">段落</div>
<input aria-label="受控输入" value="原值" oninput="queueMicrotask(()=>this.value='原值')">
<button onclick="window.blocked=1">删除订单</button>
</body></html>`

it.runIf(!!executable() && process.env.SKYDIVE_BROWSER_TEST === '1')(
  'real MV3 tab manipulates a dynamic page without activating it or interrupting the front tab', async () => {
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.end(req.url === '/guard' ? '<input value="正在输入" id="guard">' : site)
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error()
    const origin = 'http://127.0.0.1:' + address.port
    const tabs = new TabPicker()
    const stop = AbortSignal.timeout(55000)
    const owner = {}
    const browser = await edge()
    try {
      const pair = await tabs.pair(owner, 'test', stop)
      const popup = await browser.popup()
      const target = await browser.page(origin + '/controls')
      await target.show()
      await popup.evaluate('document.querySelector("#code").value=' + JSON.stringify(pair.code) +
        ';document.querySelector("#pair").requestSubmit();true')
      for (let i = 0; i < 30; i++) {
        if (await popup.evaluate('!!document.querySelector("#site").textContent')) break
        await wait(70)
      }
      expect(await popup.evaluate('document.querySelector("#site").textContent')).toBe(origin)
      const ready = tabs.status(owner, 'test', pair.token)
      expect(ready.ready).toBe(true)
      expect(() => tabs.take({}, 'test', pair.token)).toThrow()
      const tab = tabs.take(owner, 'test', pair.token)
      try {
        await expect(tab.observe(stop)).rejects.toThrow(/使用中/)
        const front = await browser.page(origin + '/guard')
        const guard = () => front.evaluate('[document.hasFocus(), document.activeElement.id, guard.value, guard.selectionStart, guard.selectionEnd, window.blurs]')
        await front.evaluate('window.blurs=0;guard.focus();guard.setSelectionRange(1,3);guard.onblur=()=>window.blurs++;true')
        const intact = [true, 'guard', '正在输入', 1, 3, 0]
        expect(await guard()).toEqual(intact)
        expect(await target.evaluate('[document.hidden,document.hasFocus()]')).toEqual([true,false])
        let state: Observation = await tab.observe(stop)
        expect(JSON.stringify(state)).not.toMatch(/private|密码|隐藏按钮|离开本站|新窗口/)
        const set = async (name: string, value: string) => {
          const field = state.fields.find(f => f.name.startsWith(name))
          expect(field, JSON.stringify(state.fields.map(f => f.name))).toBeDefined()
          const result = await tab.write(state, { id: field!.id, value }, stop)
          state = result
          expect(await guard()).toEqual(intact)
          return result
        }
        expect((await set('关键词', '实际操作')).effect).toBe('verified')
        expect(await target.evaluate('document.querySelector("output").textContent')).toBe('实际操作')
        expect((await set('计数', '点击')).effect).toBe('dispatched')
        expect(await target.evaluate('document.querySelector("#count").textContent')).toBe('1')
        const latency: number[] = []
        for (let i = 0; i < 24; i++) {
          const start = performance.now()
          await set('计数', '点击')
          latency.push(performance.now() - start)
          expect(await target.evaluate('document.querySelector("#count").textContent')).toBe(String(i + 2))
        }
        latency.sort((a, b) => a - b)
        console.log('Edge click with focus check', { n: 24, p50: latency[11].toFixed(1), p95: latency[22].toFixed(1) })
        await set('选项', '绿色')
        await set('显示详情', '是')
        await set('正文', '新的段落')
        await expect(set('删除订单', '点击')).rejects.toThrow(/自行操作/)
        expect(await target.evaluate('window.blocked || 0')).toBe(0)
        await expect(set('受控输入', '被撤回')).rejects.toThrow(/结果/)
        state = await tab.observe(stop)
        expect(state.fields.find(f => f.name === '受控输入')?.value).toBe('原值')
        expect(await target.evaluate('[document.querySelector("select").selectedIndex,document.querySelector("[type=checkbox]").checked]')).toEqual([1,true])
        await set('内容区', '向下')
        expect(await target.evaluate('document.querySelector("[aria-label=内容区]").scrollTop')).toBeGreaterThan(0)
        await set('整个网页', '向下')
        expect(await target.evaluate('scrollY')).toBeGreaterThan(0)
        await set('整个网页', '到顶部')
        expect(await target.evaluate('scrollY')).toBe(0)
        await target.evaluate('const node = document.getElementById("replace");node.replaceWith(node.cloneNode(true));true')
        await expect(set('可替换', '点击')).rejects.toThrow(/变化/)
        state = await tab.observe(stop)
        await target.show()
        await expect(set('计数', '点击')).rejects.toThrow(/使用中/)
        expect(await target.evaluate('document.querySelector("#count").textContent')).toBe('25')
        await front.show()
        await wait(60)
      } finally { await tab.close() }
      await wait(200)
      expect(await popup.evaluate('chrome.runtime.sendMessage({op:"status"}).then(r=>!!r.site)')).toBe(false)
    } finally { await tabs.clear(); await browser.close(); server.close() }
  }, 60000)
