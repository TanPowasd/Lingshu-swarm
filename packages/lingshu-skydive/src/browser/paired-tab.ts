import { randomBytes, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { z } from 'zod'
import { checkAction } from '../live.js'
import { checkStep } from '../plan.js'
import { changed, fieldTypes, Notice, NotSubmitted, requireThat, same } from '../types.js'
import type { Observation, Pairing, Step, Surface } from '../types.js'

const key = z.string().max(160).regex(/^[a-zA-Z0-9:._-]{12,}$/)
const field = z.strictObject({
  id: z.number().int().positive().max(48),
  name: z.string().min(1).max(120),
  type: z.enum(fieldTypes),
  value: z.string().max(2400),
  limit: z.number().int().positive().max(2400).optional(),
  choices: z.array(z.string().max(120)).max(48).optional(),
  rect: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
})
const snapshot = z.strictObject({
  key, fields: z.array(field).min(1).max(48).refine(list => list.every((f, i) => f.id === i + 1)),
  effect: z.enum(['verified', 'dispatched']).optional(),
})
const hello = z.strictObject({
  version: z.literal(1), origin: z.string().max(320).refine(raw => {
    try {
      const url = new URL(raw)
      return ['http:', 'https:'].includes(url.protocol) && url.origin === raw
    } catch { return false }
  }),
  title: z.string().max(96),
})
const claim = z.strictObject({ request: z.string().uuid() })
const answer = z.strictObject({
  request: z.string().uuid(),
  result: snapshot.optional(),
  error: z.enum(['active', 'changed', 'unsupported', 'blocked', 'unknown', 'gone']).optional(),
})
const reasons = {
  active: '目标标签页正在使用中。请切回灵枢并让目标保持在后台，再刷新控件。',
  changed,
  unsupported: '页面没有可用控件，或不支持在后台完成此动作。请在原页面操作。',
  blocked: '该操作需要前台交互或会离开授权范围，请在网页中自行完成。',
  gone: '标签页已关闭、跨站或授权失效，请重新连接。',
  unknown: '网页未返回可验证的结果。',
}
const unavailable = '浏览器连接已断开或过期。关闭工作区后可重新配对。'
const transient = '标签页没有及时响应，请确认扩展仍在线并刷新。'
const secret = () => randomBytes(24).toString('base64url')
type Command = { op: 'read' } | { op: 'write'; expected: string; id: number; value: string }
type Result = z.infer<typeof snapshot>
interface Pending {
  id: string
  command: Command
  offered: boolean
  claimed: boolean
  finish(error?: Error, result?: Result): void
}

function json(response: ServerResponse, code: number, value: unknown = {}) {
  if (response.destroyed || response.writableEnded) return
  response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  response.end(JSON.stringify(value))
}
async function receive(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const piece of request) {
    size += piece.length
    if (size > 144 * 1024) throw new Error('too large')
    chunks.push(piece)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}

/** One ephemeral loopback listener, one extension origin, one user-selected tab.
 * No endpoint accepts work from the browser. An authenticated poll receives only a request ID.
 * The extension claims that request once, after checking that the tab is still in the background. */
export class PairedTab implements Surface {
  readonly kind = 'tab' as const
  readonly token = randomUUID()
  readonly expires = Date.now() + 120_000
  private readonly server = createServer({ requestTimeout: 5000, headersTimeout: 4000, maxHeaderSize: 4096 })
  private pin = secret()
  private credential = ''
  private extension = ''
  private address = ''
  private listener?: ServerResponse
  private pending?: Pending
  private latest?: Observation
  private lastContact = Date.now()
  private timer?: ReturnType<typeof setInterval>
  private ended = false
  private attached = false
  private label = ''
  get title() { return this.label }
  get ready() { return !this.ended && !!this.credential && !!this.label }
  connected() { return this.ready && this.attached }

  async listen(stop: AbortSignal): Promise<Pairing> {
    stop.throwIfAborted()
    const server = this.server
    server.maxConnections = 10
    server.on('request', (req, res) => {
      void this.handle(req, res).catch(() => json(res, 400))
    })
    server.on('clientError', (_, socket) => socket.destroy())
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve() })
    })
    server.on('error', () => { void this.close() })
    const addr = server.address()
    requireThat(addr && typeof addr !== 'string' && addr.address === '127.0.0.1', unavailable)
    this.address = '127.0.0.1:' + addr.port
    this.timer = setInterval(() => {
      if ((!this.attached && Date.now() >= this.expires) ||
        (this.ready && Date.now() - this.lastContact > 30_000)) void this.close()
    }, 2000)
    this.timer.unref()
    stop.throwIfAborted()
    return { code: 'SKY1.' + addr.port + '.' + this.pin, token: this.token, expires: this.expires }
  }
  bind() {
    requireThat(this.ready && !this.attached && Date.now() < this.expires, unavailable)
    this.attached = true
    return this
  }
  private flush() {
    const job = this.pending
    const listener = this.listener
    if (!job || job.offered || !listener || listener.destroyed) return
    this.listener = undefined
    job.offered = true
    json(listener, 200, { request: job.id })
  }
  private async handle(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin ?? ''
    const link = req.url === '/skydive/link'
    const expected = link ? this.pin : this.credential
    if (this.ended || !this.address || req.method !== 'POST' || req.headers.host !== this.address ||
      !/^chrome-extension:\/\/[a-p]{32}$/.test(origin) || (this.extension && origin !== this.extension) ||
      !expected || req.headers.authorization !== 'Bearer ' + expected ||
      req.headers['content-type'] !== 'application/json' || req.headers.cookie) return json(res, 403)
    const data = await receive(req)
    if (this.ended || (link ? !this.pin || Date.now() >= this.expires : !this.credential)) return json(res, 410)
    if (link) {
      const { title, origin: website } = hello.parse(data)
      this.extension = origin
      this.label = website + (title ? ' · ' + title.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 80) : '')
      this.pin = ''
      this.credential = secret()
      this.lastContact = Date.now()
      return json(res, 200, { credential: this.credential })
    }
    this.lastContact = Date.now()
    if (req.url === '/skydive/leave') {
      json(res, 200)
      void this.close()
      return
    }
    if (req.url === '/skydive/poll') {
      if (this.listener) return json(res, 409)
      this.listener = res
      const timer = setTimeout(() => {
        if (this.listener === res) this.listener = undefined
        json(res, 200, {})
      }, 9000)
      res.once('close', () => {
        clearTimeout(timer)
        if (this.listener === res) this.listener = undefined
      })
      this.flush()
      return
    }
    const job = this.pending
    if (!job || !job.offered || !this.attached) return json(res, 409)
    if (req.url === '/skydive/claim') {
      if (job.claimed || claim.parse(data).request !== job.id) return json(res, 409)
      job.claimed = true
      return json(res, 200, { ...job.command, until: Date.now() + 1500 })
    }
    if (req.url !== '/skydive/reply') return json(res, 404)
    const reply = answer.parse(data)
    if (job.id !== reply.request) return json(res, 409)
    if (reply.error && !reply.result) {
      job.finish(reply.error === 'unknown' ? new Notice(reasons.unknown) : new NotSubmitted(reasons[reply.error]))
    } else if (reply.result && job.claimed && !reply.error) {
      job.finish(undefined, reply.result)
    } else return json(res, 400)
    json(res, 200)
  }

  private call(command: Command, signal: AbortSignal): Promise<Result> {
    signal.throwIfAborted()
    if (!this.ready || !this.attached) throw new NotSubmitted(unavailable)
    if (this.pending) throw new NotSubmitted('标签页正在处理上一个请求。')
    return new Promise<Result>((resolve, reject) => {
      const abort = () => job.finish(new Notice(transient))
      const timer = setTimeout(() => job.finish(job.claimed ? new Notice(transient) : new NotSubmitted(transient)), 6500)
      const job: Pending = {
        id: randomUUID(), command, offered: false, claimed: false,
        finish: (error, result) => {
          if (this.pending !== job) return
          this.pending = undefined
          clearTimeout(timer)
          signal.removeEventListener('abort', abort)
          if (error || !result) reject(error ?? new Notice(transient))
          else resolve(result)
        },
      }
      this.pending = job
      signal.addEventListener('abort', abort, { once: true })
      this.flush()
    })
  }
  async observe(signal: AbortSignal) {
    const current = await this.call({ op: 'read' }, signal)
    requireThat(!current.effect, changed)
    this.latest = current
    return current
  }
  async write(before: Observation, step: Step, signal: AbortSignal) {
    const field = checkStep(before.fields, step, 'edit')
    checkAction(field, step.value)
    if (!this.latest || !same(before, this.latest)) throw new NotSubmitted(changed)
    this.latest = undefined
    const result = await this.call({ op: 'write', expected: before.key, id: step.id, value: step.value }, signal)
    requireThat(result.effect === (field.type === 'button' ? 'dispatched' : 'verified'), changed)
    this.latest = result
    return result
  }
  async close() {
    if (this.ended) return
    this.ended = true
    clearInterval(this.timer)
    this.pin = this.credential = this.label = ''
    this.latest = undefined
    this.pending?.finish(this.pending.claimed ? new Notice(unavailable) : new NotSubmitted(unavailable))
    if (this.listener) json(this.listener, 410)
    this.listener = undefined
    if (!this.server.listening) return
    await new Promise<void>(resolve => {
      this.server.close(() => resolve())
      this.server.closeAllConnections()
    })
  }
}

export class TabPicker {
  private pending?: { owner: object; client: string; tab: PairedTab }
  private generation = 0
  async pair(owner: object, client: string, stop: AbortSignal) {
    await this.clear()
    const generation = ++this.generation
    const tab = new PairedTab()
    try {
      const pairing = await tab.listen(stop)
      requireThat(generation === this.generation && !stop.aborted, unavailable)
      this.pending = { owner, client, tab }
      return pairing
    } catch (error) { await tab.close(); throw error }
  }
  private check(owner: object, client: string, token: string) {
    const entry = this.pending
    requireThat(entry && entry.owner === owner && entry.client === client && token === entry.tab.token, unavailable)
    return entry.tab
  }
  status(owner: object, client: string, token: string) {
    const tab = this.check(owner, client, token)
    requireThat(Date.now() < tab.expires, unavailable)
    return { ready: tab.ready, label: tab.title }
  }
  take(owner: object, client: string, token: string) {
    const tab = this.check(owner, client, token).bind()
    this.pending = undefined
    this.generation++
    return tab
  }
  async cancel(owner: object, client: string, token: string) {
    if (this.pending?.tab.token === token) { this.check(owner, client, token); await this.clear() }
    return true
  }
  async clear() {
    this.generation++
    const entry = this.pending
    this.pending = undefined
    await entry?.tab.close()
  }
}
