import type { ClientFeature, ClientHost } from './client.js'
import { FEATURE_ID, RESERVED_IDS, type Directory, type FeatureInfo } from './feature.js'

type Snapshot = Directory & { loading: boolean; error?: string }
type Unmount = () => void | Promise<void>

async function mountFeature(host: ClientHost, id: string, mount: NonNullable<ClientFeature['mount']>,
  enabled: ReadonlySet<string>, subscribe: (listener: () => void) => () => void): Promise<Unmount> {
  if (!host.plugin) {
    // Minimal embedding hosts retain responsibility for disposing their own effects.
    mount(host, enabled, subscribe)
    return () => {}
  }
  const child = host.plugin({ name: 'lingshu-ui-' + id, apply: scope => mount(scope, enabled, subscribe) })
  try {
    await child
    return () => child.dispose()
  } catch (error) {
    await child.dispose()
    throw error
  }
}

/** Validate the complete response before a malformed or stale backend can mount any surfaces. */
function isCatalog(value: unknown): value is FeatureInfo[] {
  if (!Array.isArray(value)) return false
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item?.id !== 'string' || !FEATURE_ID.test(item.id) || RESERVED_IDS.has(item.id) || seen.has(item.id)
      || typeof item.title !== 'string' || typeof item.description !== 'string' || typeof item.command !== 'string'
      || (item.skill !== undefined && item.skill !== 'lingshu-' + item.id)
      || (item.reason !== undefined && typeof item.reason !== 'string')
      || !['ready', 'pending', 'blocked', 'disabled', 'failed'].includes(item.status)
      || !Array.isArray(item.requires) || !item.requires.every((id: unknown) => typeof id === 'string' && FEATURE_ID.test(id)
        && (seen.has(id) || item.status === 'blocked' || item.status === 'disabled'))) return false
    seen.add(item.id)
  }
  return true
}

/** One shared catalog per browser plugin activation. Reloads never duplicate existing slots. */
export function createCatalog(
  host: ClientHost,
  modules: Readonly<Record<string, ClientFeature>>,
  read: () => Promise<unknown>,
  signal: AbortSignal,
  loadPanel?: (item: FeatureInfo) => Promise<ClientFeature>,
) {
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  const mounted = new Map<string, { digest?: string; dispose: Unmount; module?: ClientFeature }>()
  const enabled = new Set<string>()
  const broken = new Map<string, string | undefined>()
  let state: Snapshot = { items: [], loading: false, revision: 0, profile: '' }
  const update = (next: Snapshot) => {
    if (signal.aborted) return
    state = next
    for (const notify of listeners) notify()
  }
  signal.addEventListener('abort', () => {
    listeners.clear()
    enabled.clear()
    for (const { dispose } of [...mounted.values()].reverse()) void dispose()
    mounted.clear()
  }, { once: true })

  let pending: Promise<void> | undefined
  async function refresh(force = false): Promise<void> {
    if (signal.aborted) return
    if (pending) {
      await pending
      if (!force || signal.aborted) return
      if (pending) return pending
    }
    pending = pull().finally(() => { pending = undefined })
    return pending
  }

  async function pull() {
    update({ ...state, loading: true, error: undefined })
    try {
      const raw = await read()
      if (signal.aborted) return
      const directory = Array.isArray(raw) ? { items: raw, revision: 0, profile: '' } : raw as Directory
      if (!Number.isSafeInteger(directory?.revision) || typeof directory.profile !== 'string') throw new Error('Invalid directory')
      const result = directory.items
      if (!isCatalog(result)) throw new Error('Invalid feature catalog')
      const byId = new Map(result.map(item => [item.id, item]))
      enabled.clear()
      for (const item of result) {
        if (item.status === 'ready' && item.requires.every(dep => enabled.has(dep))) enabled.add(item.id)
      }
      for (const [id, digest] of broken) {
        if (!enabled.has(id) || digest !== byId.get(id)?.digest || (forceRetry && host.plugin)) broken.delete(id)
      }
      forceRetry = false
      for (const [id, { dispose, digest }] of [...mounted].reverse()) {
        if (!enabled.has(id) || digest !== byId.get(id)?.digest) {
          mounted.delete(id)
          await dispose()
        }
      }
      const items: FeatureInfo[] = []
      for (const item of result) {
        if (signal.aborted) return
        const { id } = item
        if (item.status !== 'ready') {
          items.push(item)
          continue
        }
        if (!enabled.has(id) || item.requires.some(dependency => !enabled.has(dependency))) {
          enabled.delete(id)
          const dispose = mounted.get(id)?.dispose
          mounted.delete(id)
          await dispose?.()
          items.push({ ...item, status: 'blocked', reason: '依赖的浏览器组件未能加载。' })
          continue
        }
        if (!mounted.has(id) && !broken.has(id)) {
          try {
            const module = item.origin === 'native' && item.customPanel
              ? await loadPanel?.(item) : modules[id]
            if (signal.aborted) return
            if (!module && item.customPanel) throw new Error('Panel unavailable')
            const dispose = module?.mount ? await mountFeature(host, id, module.mount, enabled, subscribe) : () => {}
            if (signal.aborted) {
              await dispose()
              return
            }
            mounted.set(id, { digest: item.digest, dispose, module })
          } catch {
            broken.set(id, item.digest)
          }
        }
        if (broken.has(id)) {
          enabled.delete(id)
          items.push({ ...item, status: 'failed', reason: '浏览器组件加载失败，请刷新目录重试。' })
        } else items.push(item)
      }
      update({ ...directory, items, loading: false })
    } catch {
      update({ ...state, loading: false, error: '暂时无法读取功能目录，请检查连接和工作区权限后重试。' })
    }
  }

  let forceRetry = false
  return {
    refresh,
    retry: () => { forceRetry = true; return refresh(true) },
    panel: (id: string) => mounted.get(id)?.module?.default,
    snapshot: () => state,
    subscribe,
  }
}
