import { randomUUID } from 'node:crypto'
import { Notice, changed, requireThat } from '../types.js'
import type { Observation, Surface, Target } from '../types.js'
import { checkStep, maxDocument, maxFields } from '../plan.js'
import { createPage, type PageSource } from './page.js'
import { executable, openPipe } from './pipe.js'

export interface PageConfig { title: string; url: string }
export const maxHtml = 256 * 1024
interface Value { result: { objectId?: string; value?: unknown }; exceptionDetails?: unknown }

// Optional host-pinned static HTML. Only this exact GET leaves the server. No redirects, cookies, page scripts or model URLs.
async function loadPage(page: PageConfig, signal: AbortSignal) {
  requireThat(page, '此页面未获宿主授权。')
  const response = await fetch(page.url, {
    method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), headers: { Accept: 'text/html' },
  })
  const reader = response.body?.getReader()
  requireThat(reader, '没有读取到 HTML。')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    requireThat(response.ok && /^text\/html\b/i.test(response.headers.get('content-type') ?? ''), '仅支持 UTF-8 HTML 页面。')
    for (;;) {
      const piece = await reader.read()
      if (piece.done) break
      size += piece.value.byteLength
      requireThat(size <= maxHtml, '页面超过 256 KiB。')
      chunks.push(piece.value)
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } finally { await reader.cancel().catch(() => {}) }
}

export async function openBrowser(target: Exclude<Target, { kind: 'window' | 'tab' }>, pages: PageConfig[], signal: AbortSignal): Promise<Surface> {
  const file = executable()
  requireThat(file, '未找到 Edge 或 Chrome。请在运行 DSH 的电脑上安装浏览器。')
  const source: PageSource = target.kind === 'page' ? { kind: 'form', html: await loadPage(pages[target.index], signal) } : target
  const title = target.kind === 'page' ? pages[target.index].title : target.kind === 'report' ? '项目周报' :
    target.kind === 'document' ? '文稿' : '表单副本'
  const { page, close } = await openPipe(file, signal)
  try {
    const root = await page<Value>('Runtime.evaluate', { expression: 'globalThis' }, signal)
    const loaded = await page<Value>('Runtime.callFunctionOn', {
      objectId: root.result.objectId, functionDeclaration: createPage.toString(),
      arguments: [source, randomUUID(), maxFields, maxDocument].map(value => ({ value })),
    }, signal)
    const objectId = loaded.result.objectId
    requireThat(!loaded.exceptionDetails && objectId, '无法创建隔离草稿。')
    async function call<T>(method: 'read' | 'write' | 'mark' | 'download', input: unknown, stop: AbortSignal): Promise<T> {
      const packet = await page<Value>('Runtime.callFunctionOn', {
        objectId, functionDeclaration: 'function(method, input) { return this[method](input) }',
        arguments: [{ value: method }, { value: input }], returnByValue: true,
      }, stop)
      if (packet.exceptionDetails) throw new Notice('隔离页面未能执行这项操作。')
      return packet.result.value as T
    }
    return {
      title, kind: target.kind, close,
      async observe(stop) {
        const result = await call<Observation>('read', null, stop)
        requireThat(result?.fields?.length, '没有可用的普通输入框、复选框或下拉菜单。动态网页可另存为静态表单后再导入。')
        return result
      },
      async write(before, step, stop) {
        checkStep(before.fields, step, 'edit')
        const result = await call<Observation | null>('write', { before, step }, stop)
        requireThat(result, changed)
        return result
      },
      async preview(ids, stop) {
        await call('mark', ids, stop)
        const { data } = await page<{ data: string }>('Page.captureScreenshot', {
          format: 'jpeg', quality: 84, optimizeForSpeed: true,
        }, stop)
        requireThat(data && data.length < 1024 * 1024, '预览图生成失败。')
        return data
      },
      export: stop => call('download', null, stop),
    }
  } catch (error) { await close(); throw error }
}
