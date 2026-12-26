import { z } from 'zod'
import type { RegisteredFeature, PlatformConfig } from './contracts.js'
import { externalFeature, ModuleRunner } from './external.js'
import { orderFeatures, type Change, type Directory, type ModuleSummary, type PackageSource } from './feature.js'
import { emptyRegistry, ModuleStore, type Registry } from './module-store.js'
import { changeSchema, describePackage, fingerprint, ModuleError, moduleId, packageSource, type ModulePackage } from './packages.js'
import type { FeatureRuntime, PlanEntry } from './runtime.js'

const clientQuery = z.strictObject({ id: moduleId, digest: z.string().regex(/^[a-f0-9]{64}$/) })
const invalid = () => new ModuleError('BAD_REQUEST', '模块请求格式有误。')
const missing = () => new ModuleError('NOT_FOUND', '该模块不存在，请刷新功能目录。')

function builtIn(feature: RegisteredFeature): ModuleSummary {
  const { id, title, description, requires = [], skill } = feature
  return { id, title, description, requires, origin: 'builtin', ...(skill ? { skill } : {}) }
}

/** Serializes owner changes. Merely listing, reading or installing a module never executes its code. */
export class ModuleManager {
  private readonly builtins: readonly RegisteredFeature[]
  private registry = emptyRegistry()
  private warning?: string
  private queue: Promise<void> = Promise.resolve()
  private closed = false

  constructor(
    private runtime: FeatureRuntime, entries: readonly RegisteredFeature[],
    private config: PlatformConfig, private store: ModuleStore,
    private readonly runner = new ModuleRunner(),
  ) {
    this.builtins = orderFeatures(entries)
  }

  async start() {
    try {
      this.registry = await this.store.load()
      this.plan(this.registry)
    } catch {
      this.warning = '模块配置损坏或无法读取。已暂停写入以保护原文件。请检查 lingshu/registry.json。'
      this.registry = emptyRegistry()
    }
    const ids = new Set([...this.builtins.map(f => f.id), ...this.registry.packages.map(p => p.data.id)])
    // Feature options may be staged before an external package or remain after it is uninstalled.
    for (const key of Object.keys(this.config.features ?? {})) {
      if (this.builtins.length && !ids.has(key) && !this.warning) throw new Error('Unknown Lingshu feature: ' + key)
    }
    await this.runtime.reconcile(this.plan(this.registry))
  }

  async close() { this.closed = true; await this.queue }

  private plan(state: Registry): PlanEntry[] {
    const external = new Map(state.packages.map(row => [row.data.id, row.data]))
    const defs = [...this.builtins, ...state.packages.map(row => externalFeature(row.data, this.runner))]
    // A dependency may have shipped in a previous version of the core. Keep
    // dependent packages visible and blocked until their provider is installed.
    const ordered = orderFeatures(defs, true)
    const plan: PlanEntry[] = []
    for (const feature of ordered) {
      const pkg = external.get(feature.id)
      const preference = state.preferences[feature.id]
      if (preference === 'removed' && !pkg) continue
      const summary = pkg ? describePackage(pkg) : builtIn(feature)
      const enabled = preference === 'on' || (!preference && !pkg && (this.config.features?.[feature.id] ?? feature.defaultEnabled ?? false))
      plan.push({ feature, summary, enabled })
    }
    return plan
  }

  private snapshot(): Directory {
    return {
      items: this.runtime.list(), revision: this.registry.revision, profile: this.store.profile,
      ...(this.warning ? { warning: this.warning } : {}),
    }
  }

  private async inspect(source: PackageSource, allowReplace = false) {
    const pkg = await this.store.resolve(source)
    const existing = this.registry.packages.find(row => row.data.id === pkg.id)
    if (this.builtins.some(f => f.id === pkg.id) || (existing && (!allowReplace || existing.digest === fingerprint(pkg)))) {
      throw new ModuleError('DUPLICATE', '已有同名模块 ' + pkg.id + '，不会覆盖现有版本。')
    }
    if (existing && existing.data.kind !== pkg.kind) throw new ModuleError('KIND_CHANGED', '无法用不同权限类型的包替换已安装模块。')
    if (!existing && this.registry.packages.length >= 128) throw new ModuleError('CAPACITY', '已安装 128 个外部模块，请先卸载不用的模块。')
    const ids = new Set(this.runtime.list().map(f => f.id))
    const needs = pkg.requires?.filter(id => !ids.has(id))
    if (needs?.length) throw new ModuleError('DEPENDENCY', '请先安装依赖 ' + needs.join('、'))
    return pkg
  }

  private async prepare(change: Change) {
    if (this.warning) throw new ModuleError('READ_ONLY', this.warning)
    if (change.revision !== this.registry.revision) throw new ModuleError('STALE', '模块列表已变化，请刷新后再试。')
    const next = structuredClone(this.registry)
    next.revision++
    if (change.op === 'install') {
      const data = await this.inspect(change.source)
      const digest = fingerprint(data)
      if (digest !== change.digest) throw new ModuleError('CHANGED', '模块预览已过期，请重新选择文件。')
      next.packages.push({ data, digest })
      next.preferences[data.id] = 'off'
      try { this.plan(next) } catch { throw new ModuleError('DEPENDENCY', '安装该模块会产生循环依赖。') }
      return next
    }
    const { id, op } = change
    const items = this.runtime.list()
    const item = items.find(f => f.id === id)
    const builtin = this.builtins.some(f => f.id === id)
    if (op === 'restore') {
      if (item || !builtin || this.registry.preferences[id] !== 'removed') throw missing()
      next.preferences[id] = 'off'
      return next
    }
    if (!item) throw missing()
    if (op === 'replace') {
      const index = next.packages.findIndex(row => row.data.id === id && row.digest === change.previous)
      if (index < 0 || builtin) throw missing()
      const data = await this.inspect(change.source, true)
      const digest = fingerprint(data)
      if (data.id !== id || digest !== change.digest) throw new ModuleError('CHANGED', '目标模块已改变，请重新预览。')
      if (item.enabled && data.kind === 'native' && change.trust !== digest) {
        throw new ModuleError('TRUST_REQUIRED', '新版原生代码需要重新确认信任。')
      }
      if (item.enabled && items.some(other => other.enabled && other.requires.includes(id))) {
        throw new ModuleError('DEPENDENTS', '请先禁用依赖此模块的功能。')
      }
      next.packages[index] = { data, digest }
      try { this.plan(next) } catch { throw new ModuleError('DEPENDENCY', '新版模块会产生循环依赖，安装已取消。') }
      return next
    }
    if (op === 'enable') {
      if (item.origin === 'native' && (!item.digest || change.trust !== item.digest)) {
        throw new ModuleError('TRUST_REQUIRED', '请核对原生模块的来源和指纹，确认信任后再启用。')
      }
      const needs = item.requires.filter(dep => !this.runtime.active(dep))
      if (needs.length) throw new ModuleError('DEPENDENCY', '请先启用依赖 ' + needs.join('、'))
      next.preferences[id] = 'on'
    } else {
      const users = items.filter(other => other.requires.includes(id) && (op === 'uninstall' || other.enabled))
      if (users.length) throw new ModuleError('DEPENDENTS', '请先' + (op === 'uninstall' ? '卸载' : '禁用') + '依赖此模块的 ' + users.map(f => f.title).join('、'))
      if (op === 'disable') next.preferences[id] = 'off'
      else if (builtin) next.preferences[id] = 'removed'
      else {
        next.packages = next.packages.filter(row => row.data.id !== id)
        delete next.preferences[id]
      }
    }
    return next
  }

  private async apply(change: Change, signal: AbortSignal) {
    const next = await this.prepare(change)
    signal.throwIfAborted()
    if (this.closed) throw new ModuleError('CLOSED', '插件已关闭。')
    const target = change.op === 'enable' || (change.op === 'replace' && next.preferences[change.id] === 'on')
      ? change.id : undefined
    let touched = false
    try {
      await this.store.save(next, async () => {
        signal.throwIfAborted()
        touched = true
        await this.runtime.reconcile(this.plan(next), target)
        if (target && !this.runtime.active(target)) {
          const item = this.runtime.list().find(f => f.id === target)
          throw new ModuleError('START_FAILED', item?.reason || '模块未能就绪，已撤销本次启用。')
        }
        signal.throwIfAborted()
      })
      this.registry = next
    } catch (error) {
      if (touched && !this.closed) {
        await this.runtime.reconcile(this.plan(this.registry), change.op === 'replace' ? change.id : undefined, true)
      }
      throw error
    }
    return this.snapshot()
  }

  async request(endpoint: string, payload: unknown, signal: AbortSignal): Promise<unknown> {
    if (endpoint === 'modules/change') {
      const parsed = changeSchema.safeParse(payload)
      if (!parsed.success) throw invalid()
      const task = this.queue.then(() => this.apply(parsed.data, signal))
      this.queue = task.then(() => {}, () => {})
      return task
    }
    await this.queue
    signal.throwIfAborted()
    if (endpoint === 'catalog') {
      if ((payload as { management?: boolean } | null)?.management) return this.snapshot()
      return this.runtime.list()
    }
    if (endpoint === 'modules/available') {
      const { modules, rejected } = await this.store.available()
      const installed = new Map(this.runtime.list().map(f => [f.id, f]))
      const available = [
        ...this.builtins.filter(f => !installed.has(f.id)).map(builtIn),
        ...[...modules.values()].filter(pkg => {
          const current = installed.get(pkg.id)
          return !current || (pkg.kind === current.origin && fingerprint(pkg) !== current.digest)
        }).map(describePackage),
      ]
      return { modules: available, rejected, inbox: this.store.inbox }
    }
    if (endpoint === 'modules/preview') {
      const input = packageSource.safeParse(payload)
      if (!input.success) throw invalid()
      const data = await this.inspect(input.data, true)
      return { ...describePackage(data), skillDescription: data.skill?.description, instructions: data.skill?.content }
    }
    if (endpoint === 'modules/client') {
      const input = clientQuery.safeParse(payload)
      if (!input.success) throw invalid()
      const { id, digest } = input.data
      const pkg: ModulePackage | undefined = this.registry.packages.find(row => row.data.id === id && row.digest === digest)?.data
      if (!this.runtime.active(id) || pkg?.kind !== 'native' || !pkg.client) throw missing()
      return { code: pkg.client, style: pkg.style, digest }
    }
    return this.runtime.request(endpoint, payload, signal)
  }
}
