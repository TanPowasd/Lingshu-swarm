import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { DshHookGateway } from '../kernel/hook-gateway.js'
import { FEATURE_ID, type FeatureInfo, type FeatureStatus, type ModuleSummary } from './feature.js'
import { ModuleError } from './packages.js'
import type { CommandHandler, FeatureSettings, PlatformConfig, RegisteredFeature, RpcHandler } from './contracts.js'

export interface PlanEntry {
  readonly feature: RegisteredFeature
  readonly summary: ModuleSummary
  readonly enabled: boolean
}

const readyService = (id: string) => 'lingshu.feature.' + id
const statusText = { ready: '已启用', disabled: '已关闭', blocked: '缺少依赖', failed: '启动失败', pending: '等待服务' }

type Activation = {
  dispose(): Promise<void>
  guard?: () => string | undefined
  signal?: AbortSignal
  command?: CommandHandler
  methods: Map<string, RpcHandler>
}

export class FeatureRuntime {
  private children = new Map<string, Activation>()
  private catalog = new Map<string, FeatureInfo>()
  private order: string[] = []

  constructor(
    private host: Context,
    private config: PlatformConfig,
    private defaults: Readonly<Record<string, FeatureSettings>>,
  ) {}

  active = (id: string) => this.catalog.get(id)?.status === 'ready'

  list = (): FeatureInfo[] => {
    const unavailable = new Set<string>()
    const result: FeatureInfo[] = []
    for (const id of this.order) {
      const item = this.catalog.get(id)
      if (!item) continue
      const missing = item.requires.filter(dep => unavailable.has(dep))
      if (['disabled', 'failed', 'blocked'].includes(item.status)) unavailable.add(item.id)
      if (item.status === 'pending' && missing.length) {
        unavailable.add(item.id)
        result.push({ ...item, requires: [...item.requires], status: 'blocked', reason: '依赖未就绪 ' + missing.join('、') })
      } else result.push({ ...item, requires: [...item.requires] })
    }
    return result
  }

  async dispatch(invocation: CommandInvocation): Promise<CommandResult> {
    const input = invocation.rawInput.trim()
    const id = input.split(/\s+/, 1)[0]
    if (!id || ['list', 'features', 'help'].includes(id)) {
      const lines = this.list().map(f => [
        `- ${f.title} · ${statusText[f.status]} · ${f.command}` + (f.skill ? ' · 技能 /' + f.skill : ''), f.reason ?? f.description,
      ].join('  '))
      return { kind: 'success', text: ['灵枢 · 功能目录', ...lines].join('\n') }
    }
    const item = this.list().find(f => f.id === id)
    if (!item) return { kind: 'error', text: '未找到此功能。使用 /lingshu list 查看目录。' }
    if (item.status !== 'ready') return { kind: 'error', text: item.title + ' · ' + (item.reason ?? statusText[item.status]) }
    const child = this.children.get(id)
    if (!child?.command) return { kind: 'success', text: item.description }
    const signal = child.signal ? AbortSignal.any([invocation.signal, child.signal]) : invocation.signal
    try {
      return await child.command({ ...invocation, signal, rawInput: input.slice(id.length).trimStart() })
    } catch (error) {
      if (!signal.aborted) this.host.logger.warn('Lingshu command failed: ' + id, error)
      return { kind: 'error', text: signal.aborted ? '操作已取消。' : '模块命令执行失败，请检查输入和宿主日志。' }
    }
  }

  async request(endpoint: string, payload: unknown, signal: AbortSignal) {
    const [id, name, ...extra] = endpoint.split('/')
    const child = this.children.get(id)
    const method = child?.methods.get(name)
    if (extra.length || !method || !this.active(id)) throw new ModuleError('NOT_FOUND', '功能或方法不可用。')
    const scope = child?.signal ? AbortSignal.any([signal, child.signal]) : signal
    scope.throwIfAborted()
    const value = await method(payload, scope)
    scope.throwIfAborted()
    return value
  }

  private assertIdle(id: string) {
    const reason = this.children.get(id)?.guard?.()
    if (reason) throw new ModuleError('IN_USE', reason)
  }

  /** Keep unrelated child scopes alive. A provider goes away only after its dependents. */
  async reconcile(plan: readonly PlanEntry[], retry?: string, rollback = false) {
    const desired = new Map(plan.filter(p => p.enabled).map(p => [p.feature.id, p.summary.digest]))
    for (const id of [...this.order].reverse()) {
      if (desired.has(id) && desired.get(id) === this.catalog.get(id)?.digest) continue
      const child = this.children.get(id)
      if (child) {
        if (!rollback) this.assertIdle(id)
        this.children.delete(id)
        this.catalog.delete(id)
        await child.dispose()
      }
    }
    this.order = plan.map(p => p.feature.id)
    for (const id of this.catalog.keys()) if (!this.order.includes(id)) this.catalog.delete(id)
    for (const { feature, summary, enabled } of plan) {
      const { id, requires = [] } = feature
      const setStatus = (status: FeatureStatus, reason?: string) => {
        const { skill, tool, ...base } = summary
        this.catalog.set(id, {
          ...base, enabled, status, command: '/lingshu ' + id, ...(reason ? { reason } : {}),
          ...(status === 'ready' && skill ? { skill } : {}),
          ...(status === 'ready' && tool ? { tool } : {}),
        })
      }
      if (!enabled) {
        setStatus('disabled')
        continue
      }
      const previous = this.children.get(id)
      if (previous && this.catalog.get(id)?.status === 'failed' && retry === id) {
        this.children.delete(id)
        await previous.dispose()
      } else if (previous) continue
      if (this.catalog.get(id)?.status === 'failed' && retry !== id) continue
      const blocked = requires.filter(dep => !this.active(dep) && this.catalog.get(dep)?.status !== 'pending')
      if (blocked.length) {
        setStatus('blocked', '需要先启用 ' + blocked.join('、'))
        continue
      }
      const dependencies = [...new Set([...(feature.inject ?? []), ...requires.map(readyService)])]
      const missing = dependencies.filter(service => this.host.get(service) === undefined)
      setStatus('pending', missing.length ? '等待 ' + missing.join('、') : undefined)
      await this.activate(feature, dependencies, setStatus)
    }
  }

  private async activate(feature: RegisteredFeature, dependencies: string[], set: (s: FeatureStatus, reason?: string) => void) {
    const { id } = feature
    const activation: Activation = { methods: new Map(), dispose: async () => fiber.dispose() }
    const failed = (error: unknown) => set('failed',
      error instanceof ModuleError ? error.message : '启动失败，请检查模块和宿主日志。')
    const fiber = this.host.plugin({
      name: 'lingshu-' + id,
      inject: dependencies,
      apply: async (ctx: Context) => {
        const lifetime = new AbortController()
        activation.signal = lifetime.signal
        const onDispose = (fn: () => unknown) => {
          ctx.effect(() => async () => { await fn() }, 'lingshu: ' + id)
        }
        const hooks = new DshHookGateway(ctx)
        onDispose(() => {
          lifetime.abort()
          hooks.dispose()
          activation.command = undefined
          activation.guard = undefined
          activation.methods.clear()
          if (this.children.get(id) === activation && this.active(id)) set('pending')
        })
        try {
          const input = this.config.featureOptions?.[id] ?? {}
          const options = feature.parseSettings ? feature.parseSettings(input) : input
          await feature.setup({
            id, host: ctx, settings: Object.freeze({ ...this.defaults[id], ...options }), active: this.active,
            hooks, onDispose, signal: lifetime.signal,
            legacyOption: key => Object.hasOwn(this.config.legacy ?? {}, key) ? this.config.legacy?.[key] : undefined,
            beforeDisable(check) { activation.guard = check },
            command(handler) {
              if (activation.command) throw new Error('Duplicate feature command: ' + id)
              activation.command = handler
            },
            rpc(method, handler) {
              if (!FEATURE_ID.test(method) || activation.methods.has(method)) throw new Error('Invalid or duplicate RPC: ' + method)
              activation.methods.set(method, handler)
            },
          })
          ctx.provide(readyService(id), true)
          set('ready')
        } catch (error) {
          failed(error)
          throw error
        }
      },
    })
    this.children.set(id, activation)
    try {
      await fiber
    } catch (error) {
      this.children.delete(id)
      await fiber.dispose()
      failed(error)
      this.host.logger.warn('Failed to start Lingshu feature ' + id, error)
    }
  }
}
