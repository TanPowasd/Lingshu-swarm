// A second, disposable Edge instance hosts the real unmodified extension, a dynamic
// local page and an editing guard. Its control channel never attaches to user tabs.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'
import { edge } from '../edge.js'
import assert from 'node:assert/strict'
import { isAbsolute } from 'node:path'

const extension = process.argv[2]
assert.ok(extension && isAbsolute(extension))
const page = `<!DOCTYPE html>
<html lang="zh-CN"><head><title>订单筛选 · 示例工作台</title><meta charset="utf-8"></head>
<style>body{margin:40px;font:18px/1.6 sans-serif;min-height:2100px}
button,select,input{font:inherit;padding:7px;margin:12px}
#area{margin:20px 0;padding:25px;border:1px solid #ccc;overflow:auto;height:190px;width:420px}</style>
<h1>订单筛选</h1>
<label>搜索词<input id="query" value="原始草稿" oninput="document.getElementById('mirror').textContent=this.value"></label>
<button id="search" onclick="document.getElementById('count').textContent++">查询订单</button>
<br><label>地区<select id="region"><option>华东</option><option>华南</option></select></label>
<label>只看未结清<input id="check" type="checkbox"></label>
<div aria-label="订单列表" id="area"><div style="height:1000px">记录</div></div>
<output id="mirror"></output> · 已刷新<span id="count">0</span>次</html>`
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(req.url === '/orders' ? page : '<input id="editor" value="我还在输入">')
}).listen(0, '127.0.0.1')
await once(server, 'listening')
const address = server.address()
assert.ok(address && typeof address !== 'string')
const origin = 'http://127.0.0.1:' + address.port
const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
const write = (data: unknown) => process.stdout.write(JSON.stringify(data) + '\n')
const browser = await edge(extension)
try {
  const popup = await browser.popup()
  const target = await browser.page(origin + '/orders')
  await target.show()
  write({ ready: true })
  let guard: Awaited<ReturnType<typeof browser.page>> | undefined
  for await (const line of input) {
    const msg = JSON.parse(line)
    if (msg.action === 'end') break
    if (msg.action === 'connect') {
      const reply = await popup.evaluate<{ site?: string }>('chrome.runtime.sendMessage({op:"connect",code:' +
        JSON.stringify(msg.code) + '})')
      assert.equal(reply.site, origin)
      guard = await browser.page(origin + '/guard')
      await guard.evaluate('window.blurs=0;editor.focus();editor.setSelectionRange(1,4);editor.onblur=()=>window.blurs++;true')
      write({ paired: true })
    } else if (msg.action === 'check') {
      assert.ok(guard)
      assert.deepEqual(await guard.evaluate('[document.hasFocus(),editor.value,editor.selectionStart,editor.selectionEnd,window.blurs]'),
        [true, '我还在输入', 1, 4, 0])
      assert.deepEqual(await target.evaluate('[document.hidden,document.hasFocus()]'), [true, false])
      write(await target.evaluate('({count:count.textContent, text:mirror.textContent, region:region.value, checked:check.checked, top:area.scrollTop})'))
    } else if (msg.action === 'detached') {
      await wait(260)
      write({ detached: await popup.evaluate('chrome.runtime.sendMessage({op:"status"}).then(r=>!r.site)') })
    } else throw new Error('Unexpected fixture operation')
  }
} finally {
  input.close()
  await browser.close()
  server.close()
}
