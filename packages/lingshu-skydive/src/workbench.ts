import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { checkStep, parsePlan } from './plan.js'
import { changes, checkAction, formatOperation, textField } from './live.js'
import { isLive } from './types.js'
import type { Binding } from './model.js'
import type { Mode, Observation, Receipt, Step, Surface, Target, View } from './types.js'
import { active, asMessage, changed, creating, milliseconds, Notice, NotSubmitted, requireThat, same } from './types.js'

interface Ticket {
  before: Observation
  steps: Step[]
  token: string
  expires: number
  binding: Binding
  pace: number
}
interface Action { running?: Receipt; start: number; signal: AbortSignal }
export interface Instruction { task: string; mode: Mode; auto: boolean; pace: number }

const expired = '指令或授权已过期，请重新查看当前状态。'
const offline = '面板已断开，待执行的操作已取消。'
const checkModel = (binding: Binding) => requireThat(binding.valid(), '会话模型已切换，请重新下达指令。')
const idle = (): View => ({
  seq: 0, revision: 0, phase: 'idle', message: '打开一个工作区，先检查哪些控件可用。',
  fields: [], selected: [], receipts: [], time: {}, imageVersion: 0, canUndo: false,
})

/** A single writer per host. The generation is advanced synchronously, even while the provider is still returning bytes. */
export class Workbench {
  private current?: Action
  private cancel?: AbortController
  private pending?: Ticket
  private undo?: { before: Observation; after: Observation }
  private surface?: Surface
  private opening?: Promise<void>
  private observed?: Observation
  private frame?: string
  private state = idle()
  private lastContact = 0
  private counter = 0
  private lease = ''
  private owner?: object
  private live?: () => boolean
  private clock?: ReturnType<typeof setInterval>
  private readonly listeners = new Set<() => void>()

  constructor(private readonly now = Date.now, private readonly heartbeat = 15_000,
    private readonly approvalTime = 60_000, private readonly retention = 10 * 60_000) {}

  private patch(change: Partial<View>) {
    this.state = { ...this.state, ...change, seq: ++this.counter, canUndo: !!this.undo && !active(change.phase ?? this.state.phase) }
    for (const wake of this.listeners) wake()
    return this.state
  }
  private rotate(): number {
    const old = this.cancel
    this.current = undefined
    this.cancel = undefined
    this.pending = undefined
    this.patch({ revision: this.state.revision + 1, approval: undefined })
    old?.abort()
    return this.state.revision
  }
  private attached() {
    return this.live?.() === true && this.surface?.connected?.() !== false && this.now() - this.lastContact < this.heartbeat
  }
  private ensure(action: Action) {
    action.signal.throwIfAborted()
    requireThat(this.current === action, expired)
    requireThat(this.attached(), offline)
  }
  private run(work: (action: Action) => Promise<void>) {
    const controller = new AbortController()
    this.cancel = controller
    const action = { signal: controller.signal, start: performance.now() } as Action
    this.current = action
    void work(action).catch(error => {
      if (this.current !== action) return
      this.pending = undefined
      const uncertain = error instanceof NotSubmitted ? undefined : action.running
      if (uncertain) this.undo = undefined
      this.patch({
        phase: 'error', approval: undefined,
        message: uncertain ? '动作已提交，结果待核对。请刷新当前状态，系统不会自动重试。' :
          asMessage(error, '操作中断，请检查模型连接或工作区状态。'),
        receipts: uncertain ? [...this.state.receipts, uncertain] : this.state.receipts,
      })
    }).finally(() => {
      if (this.current !== action) return
      this.current = undefined
      this.cancel = undefined
    })
  }

  private async render(surface: Surface, ids: number[], action: Action) {
    this.ensure(action)
    if (!surface.preview) { this.patch({ selected: ids }); return }
    const start = performance.now()
    const frame = await surface.preview(ids, action.signal)
    this.ensure(action)
    this.frame = frame
    this.patch({ imageVersion: this.counter + 1, selected: ids, time: { ...this.state.time, preview: milliseconds(start) } })
  }

  status(owner?: object, client?: string): View {
    this.tick()
    if (!this.owner) return this.state
    if (this.owner !== owner) return { ...idle(), seq: this.counter, busyElsewhere: true, message: '另一个主会话正在使用工作区，请先在原会话结束。' }
    if (client && client === this.lease) this.lastContact = this.now()
    return this.state
  }
  get opened() { return !!this.owner }
  get revision() { return this.state.revision }

  // During inference the display can wait for the next state transition instead of sampling
  // on a fixed interval. Bound the wait so an idle provider cannot keep its lease alive.
  async watch(owner: object, client: string, since: number | undefined, stop: AbortSignal) {
    const view = this.status(owner, client)
    if (view.seq !== since || !active(view.phase) || this.listeners.size >= 8 || this.lease !== client) return view
    stop.throwIfAborted()
    await new Promise<void>(resolve => {
      const wake = () => {
        clearTimeout(timer)
        this.listeners.delete(wake)
        stop.removeEventListener('abort', wake)
        resolve()
      }
      const timer = setTimeout(wake, 2000)
      this.listeners.add(wake)
      stop.addEventListener('abort', wake, { once: true })
    })
    stop.throwIfAborted()
    return this.status(owner)
  }

  private guard(owner: object, revision: number) {
    this.tick()
    requireThat(this.owner === owner && revision === this.state.revision && this.live?.(), expired)
    this.lastContact = this.now()
  }

  tick() {
    if (!this.owner) return
    if (!this.live?.() || this.surface?.connected?.() === false || this.now() - this.lastContact >= this.retention) {
      const dispatched = this.current?.running
      this.close()
      this.patch({ message: dispatched ? '目标已断开。之前的操作可能已提交，请自行核对。' : '原工作区已断开，请重新选择。' })
      return
    }
    if (active(this.state.phase) && !this.attached()) this.halt('paused', offline)
    else if (this.pending && this.pending.expires <= this.now()) this.halt('paused', expired)
  }

  open(owner: object, live: () => boolean, client: string, revision: number, target: Target,
    factory: (signal: AbortSignal) => Promise<Surface>) {
    this.tick()
    requireThat(!this.owner && revision === this.state.revision && live(), '请先关闭现有工作区并刷新状态。')
    this.owner = owner
    this.live = live
    this.lease = client
    this.lastContact = this.now()
    this.clock = setInterval(() => this.tick(), 1000)
    this.clock.unref()
    this.rotate()
    this.patch({ phase: 'opening', target: target.kind, message: '正在连接工作区…' })
    this.run(async action => {
      const opening = this.opening = factory(action.signal).then(async created => {
        if (this.current !== action) await created.close()
        else this.surface = created
      })
      try { await opening }
      finally { if (this.opening === opening) this.opening = undefined }
      this.ensure(action)
      const created = this.surface!
      const snapshot = await created.observe(action.signal)
      this.ensure(action)
      await this.render(created, [], action)
      this.ensure(action)
      this.observed = snapshot
      this.patch({ phase: 'ready', title: created.title, fields: snapshot.fields,
        message: '已连接，尚未向模型发送数据。', time: { ...this.state.time, open: milliseconds(action.start) } })
    })
    return this.state
  }

  private available(owner: object, revision: number) {
    this.guard(owner, revision)
    requireThat(this.surface && !creating(this.state.phase), '工作区尚未就绪，请先停止当前操作。')
    return this.surface
  }

  start(owner: object, client: string, revision: number, input: Instruction, binding: Binding) {
    const surface = this.available(owner, revision)
    requireThat(this.state.fields.length, '请先打开工作区。')
    requireThat(input.mode === 'edit' || !input.auto, '只标注模式不允许自动编辑。')
    requireThat(!isLive(surface.kind) || !input.auto, '真实目标每个模型动作均需单独确认。')
    checkModel(binding)
    this.lease = client
    this.rotate()
    this.patch({ phase: 'planning', mode: input.mode, model: binding.name, message: '正在读取控件并规划…',
      selected: [], receipts: [], time: {} })
    this.run(async action => {
      const before = await surface.observe(action.signal)
      this.ensure(action)
      requireThat(this.observed && same(before, this.observed), changed)
      const signal = AbortSignal.any([action.signal, AbortSignal.timeout(binding.timeout ?? 45_000)])
      const start = performance.now()
      const raw = await Promise.race([
        binding.plan({ task: input.task, mode: input.mode, fields: before.fields, live: isLive(surface.kind) }, signal),
        new Promise<never>((_, reject) => signal.addEventListener('abort', () =>
          reject(new Notice('模型响应超时，没有执行。')), { once: true })),
      ])
      this.ensure(action)
      checkModel(binding)
      this.patch({ time: { model: milliseconds(start) } })
      const plan = parsePlan(raw, before.fields, input.mode)
      requireThat(plan.steps.length, plan.note ? '模型没有提出操作。' + plan.note : '模型没有找到符合要求的操作。')
      const ids = plan.steps.map(step => step.id)
      const fresh = await surface.observe(action.signal)
      this.ensure(action)
      requireThat(same(before, fresh), changed)
      if (input.mode === 'guide') {
        await this.render(surface, ids, action)
        this.ensure(action)
        this.patch({ phase: 'done', message: plan.note || '已在预览中标出目标，未修改任何内容。',
          receipts: plan.steps.map(s => ({ name: checkStep(before.fields, s, 'guide').name, state: 'marked', ms: 0 })),
          time: { ...this.state.time, total: milliseconds(action.start) } })
        return
      }
      if (isLive(surface.kind)) {
        requireThat(plan.steps.length === 1, '真实目标一次只操作一个控件，请先指定下一步。')
        for (const step of plan.steps) checkAction(checkStep(before.fields, step, 'edit'), step.value)
      }
      const steps = plan.steps.filter(s => changes(checkStep(before.fields, s, 'edit'), s.value))
      if (!steps.length) {
        this.patch({ phase: 'done', message: '目标值已经一致，未重复修改。', time: { ...this.state.time, total: milliseconds(action.start) },
          receipts: plan.steps.map(s => ({ name: checkStep(before.fields, s, 'edit').name, state: 'unchanged', ms: 0 })) })
        return
      }
      const ticket: Ticket = { steps, before, binding, token: randomUUID(), expires: this.now() + this.approvalTime, pace: input.pace }
      if (input.auto) { await this.apply(surface, ticket, action); return }
      await this.render(surface, steps.map(s => s.id), action)
      this.ensure(action)
      this.review(ticket, '请核对模型建议。确认前不会执行。', milliseconds(action.start))
    })
    return this.state
  }

  private review(ticket: Ticket, message: string, total: number) {
    this.pending = ticket
    this.patch({ phase: 'review', message, selected: ticket.steps.map(step => step.id), approval: {
      token: ticket.token, expires: ticket.expires, items: ticket.steps.map(step => {
        const field = checkStep(ticket.before.fields, step, 'edit')
        return isLive(this.surface?.kind) ? formatOperation(field, step) :
          { name: field.name, from: field.value, to: step.value }
      }),
    }, time: { ...this.state.time, total } })
  }

  /** The owner can address a bound control without routing any data through a model. */
  direct(owner: object, client: string, revision: number, id: number, value: string, append: boolean) {
    const surface = this.available(owner, revision)
    const before = this.observed
    requireThat(!active(this.state.phase) && before && isLive(surface.kind), '请先连接并刷新真实目标。')
    requireThat(this.lease === client, '请在此面板刷新控件后再操作。')
    const field = before.fields.find(row => row.id === id)
    requireThat(field && (!append || textField(field)), '控件已失效或无法追加文字。')
    const step = { id, value: (append ? field.value : '') + value.replaceAll('\r\n', '\n') }
    checkStep(before.fields, step, 'edit')
    checkAction(field, step.value)
    requireThat(changes(field, step.value), '目标已经是该值。')
    this.rotate()
    this.patch({ mode: 'edit', model: undefined, time: {}, receipts: [], selected: [id] })
    const ticket: Ticket = {
      before, steps: [step], expires: this.now() + this.approvalTime, token: randomUUID(), pace: 0,
      binding: { name: '', valid: () => true, plan: async () => '' },
    }
    // A pressed direction button is itself a manual, single viewport operation.
    if (field.type === 'scroll') this.run(action => this.apply(surface, ticket, action))
    else this.review(ticket, '手动操作，不调用模型。请核对目标和动作。', 0)
    return this.state
  }

  confirm(owner: object, client: string, revision: number, token: string) {
    const surface = this.available(owner, revision)
    const ticket = this.pending
    requireThat(ticket && this.state.phase === 'review' && ticket.token === token && ticket.expires > this.now() && this.lease === client, expired)
    checkModel(ticket.binding)
    this.rotate()
    this.patch({ phase: 'applying', message: '正在重新核对目标…' })
    this.run(action => this.apply(surface, ticket, action))
    return this.state
  }

  private async apply(surface: Surface, ticket: Ticket, action: Action) {
    let before = ticket.before
    let actionTime = 0
    const prior = this.state.time.total ?? 0
    this.patch({ phase: 'applying', message: '正在修改并核对结果…' })
    for (const step of ticket.steps) {
      this.ensure(action)
      if (ticket.pace) {
        await this.render(surface, [step.id], action)
        await delay(ticket.pace, undefined, { signal: action.signal })
      }
      this.ensure(action)
      const field = checkStep(before.fields, step, 'edit')
      const start = performance.now()
      // Native write rechecks the bound element inside its worker. A second whole-window scan
      // here would discard that binding and introduce another race before dispatch.
      if (!isLive(surface.kind)) {
        const actual = await surface.observe(action.signal)
        this.ensure(action)
        requireThat(same(before, actual), changed)
      }
      requireThat(ticket.expires > this.now(), expired)
      checkModel(ticket.binding)
      const expected = { key: before.key, fields: before.fields.map(f => f.id === step.id ? { ...f, value: step.value } : f) }
      action.running = { name: field.name, state: 'unknown', ms: 0 }
      this.undo = undefined
      const after = await surface.write(before, step, action.signal)
      this.ensure(action)
      const dispatched = after.effect === 'dispatched'
      if (!isLive(surface.kind) || !after.effect) requireThat(same(after, expected), changed)
      else requireThat(dispatched ? field.type === 'button' : after.effect === 'verified', changed)
      action.running = undefined
      const ms = milliseconds(start)
      actionTime += ms
      before = after
      this.observed = after
      if (!isLive(surface.kind)) this.undo = { before: ticket.before, after }
      this.patch({ fields: after.fields, receipts: [...this.state.receipts, { name: field.name, state: dispatched ? 'dispatched' : 'verified', ms }],
        time: { ...this.state.time, action: Math.round(actionTime * 10) / 10 } })
    }
    await this.render(surface, isLive(surface.kind) && before.key !== ticket.before.key ? [] : ticket.steps.map(s => s.id), action)
    this.ensure(action)
    this.patch({ phase: 'done', message: isLive(surface.kind) ?
      (this.state.receipts.some(r => r.state === 'dispatched') ? '点击已派发。请核对实际效果，页面或窗口变化时请刷新。' :
        '已回读真实控件的状态。继续前请核对结果。') :
      '已回读草稿变更，未提交或发送。', time: { ...this.state.time, total: prior + milliseconds(action.start) } })
  }

  revert(owner: object, client: string, revision: number) {
    const surface = this.available(owner, revision)
    const undo = this.undo
    requireThat(undo && !isLive(surface.kind) && this.state.canUndo, '没有可撤销的隔离草稿修改。')
    this.lease = client
    this.rotate()
    const steps = undo.before.fields.filter((f, i) => f.value !== undo.after.fields[i].value).map(f => ({ id: f.id, value: f.value }))
    this.undo = undefined
    this.patch({ phase: 'applying', time: {}, message: '正在撤销…', receipts: [] })
    this.run(async action => {
      await this.apply(surface, { before: undo.after, steps, expires: this.now() + 10_000, token: '', pace: 0,
        binding: { name: '', valid: () => true, plan: async () => '' } }, action)
      this.ensure(action)
      this.undo = undefined
      this.patch({ message: '已撤销上次草稿修改并回读。' })
    })
    return this.state
  }

  refresh(owner: object, client: string, revision: number) {
    const surface = this.available(owner, revision)
    this.lease = client
    this.rotate()
    this.patch({ phase: 'opening', message: '正在重新观察…', selected: [] })
    this.run(async action => {
      const after = await surface.observe(action.signal)
      this.ensure(action)
      if (this.undo && !same(this.undo.after, after)) this.undo = undefined
      await this.render(surface, [], action)
      this.ensure(action)
      this.observed = after
      this.patch({ phase: 'ready', fields: after.fields, message: '已更新控件，旧指令已失效。' })
    })
    return this.state
  }

  image(owner: object, version: number) {
    requireThat(owner === this.owner && version === this.state.imageVersion, expired)
    return this.frame
  }
  async download(owner: object, revision: number, signal: AbortSignal) {
    const surface = this.available(owner, revision)
    requireThat(surface.export && !active(this.state.phase), '请先结束当前操作。')
    const data = await surface.export(signal)
    this.guard(owner, revision)
    return data
  }

  private halt(phase: 'paused' | 'stopped', message: string) {
    const pending = this.current?.running
    const revision = this.rotate()
    if (pending) this.undo = undefined
    this.patch({ phase, selected: [], message: pending ? message + ' 已提交的动作待核对。' : message,
      receipts: pending ? [...this.state.receipts, pending] : this.state.receipts })
    // Remove the old annotation without waiting for a new model call. A newer intent owns its own frame.
    const surface = this.surface
    if (surface?.preview && this.frame) {
      const cancel = this.cancel = new AbortController()
      void surface.preview([], cancel.signal).then(frame => {
        if (cancel.signal.aborted || revision !== this.revision || this.surface !== surface) return
        this.frame = frame
        this.patch({ imageVersion: this.counter + 1 })
      }).catch(() => {})
    }
  }
  stop(owner: object, pause: boolean, leaving?: string) {
    requireThat(this.owner === owner, expired)
    if (leaving && (this.lease !== leaving || !active(this.state.phase))) return this.state
    this.halt(pause ? 'paused' : 'stopped', pause ? '已暂停。可改写指令后重新规划。' : '已停止，之前的确认已失效。')
    return this.state
  }
  async release(owner: object, revision: number) {
    this.guard(owner, revision)
    await this.close()
    return this.state
  }
  async close() {
    if (this.clock) clearInterval(this.clock)
    const revision = this.rotate()
    const surface = this.surface
    const opening = this.opening
    this.opening = undefined
    this.observed = this.surface = this.frame = this.undo = this.owner = this.live = undefined
    this.lease = ''
    this.patch({ ...idle(), revision })
    await surface?.close()
    // A launch may already own a process before the surface is published.
    if (opening) await opening.catch(() => {})
  }
}
