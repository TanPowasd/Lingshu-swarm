import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { FeatureSettings, PlatformConfig, RegisteredFeature } from './contracts.js'
import { PLATFORM_CHANNEL } from './feature.js'
import { ModuleError } from './packages.js'
import { ModuleStore } from './module-store.js'
import { ModuleManager } from './manager.js'
import { FeatureRuntime } from './runtime.js'

export * from './feature.js'
export * from './contracts.js'
export { decodePackage, describePackage, fingerprint, moduleId, type ModulePackage } from './packages.js'
export type NativeModuleSetup = (
  context: import('./contracts.js').FeatureContext,
  sdk: { defineTool: typeof import('@deepseek-ai/dsh-tools').defineTool; resolvePeer(specifier: string): string },
) => void | Promise<void>
export type { FeaturePanelProps, ClientFeature, ClientHost } from './client.js'

const failure = (code: string, message: string) => ({ ok: false as const, error: { code, message, details: {} } })

/** The owner-only management plane never appears as an LLM tool or a mutable slash command. */
export async function startPlatform(
  host: Context,
  entries: readonly RegisteredFeature[],
  config: PlatformConfig = {},
  defaults: Readonly<Record<string, FeatureSettings>> = {},
) {
  const runtime = new FeatureRuntime(host, config, defaults)
  const manager = new ModuleManager(runtime, entries, config, ModuleStore.fromHost(host))
  host.effect(() => () => manager.close(), 'lingshu: module manager')
  await manager.start()
  host.commands.register({
    name: 'lingshu', description: '灵枢功能目录与模块命令', recordInput: false,
    input: { hint: 'list | <功能 ID> [参数]' },
    handler: invocation => runtime.dispatch(invocation),
  })
  host.inject(['connection', 'webServer'], ctx => {
    ctx.connection.rpc.handle(PLATFORM_CHANNEL, async (endpoint, payload, signal, peer) => {
      if (peer?.principal?.kind !== 'owner') return failure('FORBIDDEN', '仅工作区所有者可访问灵枢。')
      const method = endpoint.replace(/^\/?(?:lingshu\/)?/, '')
      try {
        signal.throwIfAborted()
        const value = await manager.request(method, payload, signal)
        return { ok: true, value: value ?? null }
      } catch (err) {
        if (signal.aborted) return failure('ABORTED', '请求已取消。')
        if (err instanceof ModuleError) return failure(err.code, err.message)
        ctx.logger.warn('Lingshu RPC failed: ' + method, err)
        return failure('FEATURE_ERROR', '功能请求失败，请检查宿主日志。')
      }
    })
  })
  const directory = Object.freeze({ list: runtime.list, active: runtime.active })
  host.provide('lingshu.platform', directory)
  return directory
}
