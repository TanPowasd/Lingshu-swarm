import { Component, useCallback, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createCatalog } from './catalog.js'
import { FEATURE_ID, PLATFORM_CHANNEL, type FeatureInfo } from './feature.js'
import type { ClientFeature, ClientHost, FeaturePanelProps, PlatformCall } from './client.js'
import { Installer, originName, type SubmitChange } from './Installer.js'
import { ModuleControls } from './ModuleControls.js'
import { PortablePanel } from './PortablePanel.js'
import { loadNativePanel } from './native-panel.js'

type Modules = Readonly<Record<string, ClientFeature>>
const TAB = 'lingshu'
const status = { ready: '已启用', pending: '等待宿主', blocked: '缺少依赖', disabled: '已关闭', failed: '启动失败' }

function CenterIcon({ size = 18 }: { readonly size?: number }) {
  return <svg width={size} height={size} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <rect x="3" y="3" width="7" height="7" rx="2" />
    <rect x="3" y="14" width="7" height="7" rx="2" />
    <rect x="14" y="14" width="7" height="7" rx="2" />
    <path d="M17.5 3v7M14 6.5h7" strokeLinecap="round" />
  </svg>
}

class PanelBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed
      ? <p role="alert">此功能暂时无法显示。可返回目录使用其他功能。</p>
      : this.props.children
  }
}

type Catalog = ReturnType<typeof createCatalog>

function Entrypoints({ item }: { item: FeatureInfo }) {
  return <span className="sw-center-entries">
    <span>命令 <code>{item.command}</code></span>
    {item.skill && item.status === 'ready' && <span>技能 <code>/{item.skill}</code></span>}
  </span>
}

function FeatureContent({ item, sessionId, call, ctx, catalog, submit, busy, items, askTrust, onUpdate }: {
  item: FeatureInfo; sessionId: string; call: PlatformCall; ctx: ClientHost; catalog: Catalog
  submit: SubmitChange; busy: boolean; items: readonly FeatureInfo[]; askTrust: boolean
  onUpdate: () => void
}) {
  const Panel = item.origin === 'portable' && item.form ? PortablePanel : catalog.panel(item.id)
  const request = useCallback<FeaturePanelProps['request']>(async <T,>(method: string, payload?: Record<string, unknown>, signal?: AbortSignal) => {
    if (!FEATURE_ID.test(method)) throw new Error('无效的功能方法。')
    return await call(item.id + '/' + method, { ...payload, sessionId }, signal) as T
  }, [item.id, sessionId, call])
  const openTab = useCallback((kind: string) => ctx.sidebarRight.openTabIn(sessionId, kind), [sessionId, ctx])
  const hasTab = useCallback((kind: string, id?: string) => {
    const tab = ctx.sidebarRightTabs.get?.(kind)
    return !!tab && (!id || tab.id === id)
  }, [ctx])
  return <section className="sw-center-detail">
    <div className="sw-center-card">
      <div className="sw-center-row"><h3>{item.title}</h3><span data-status={item.status}>{status[item.status]}</span></div>
      <p>{item.description}</p>
      <Entrypoints item={item} />
      {item.reason && <p className="sw-center-warning">{item.reason}</p>}
      {item.requires.length > 0 && <p className="sw-center-meta">依赖 {item.requires.join('、')}</p>}
      <ModuleControls item={item} submit={submit} busy={busy} items={items} askTrust={askTrust} onUpdate={onUpdate} />
    </div>
    {Panel && item.status === 'ready' && <PanelBoundary>
      <Panel feature={item} sessionId={sessionId} request={request} openTab={openTab} hasTab={hasTab} />
    </PanelBoundary>}
  </section>
}

function FeatureCenter({ catalog, call, ctx, sessionId, broadcast }: {
  catalog: Catalog; call: PlatformCall; ctx: ClientHost; sessionId: string; broadcast: () => void
}) {
  const { items, loading, error, revision, profile, warning } = useSyncExternalStore(catalog.subscribe, catalog.snapshot, catalog.snapshot)
  const [query, setQuery] = useState('')
  const [selected, select] = useState('')
  const [askTrust, setAskTrust] = useState(false)
  const [installing, install] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [feedback, report] = useState<{ text: string; failed?: boolean }>()
  const current = items.find(item => item.id === selected)
  const matches = useMemo(() => {
    const key = query.trim().toLowerCase()
    return items.filter(item => [item.title, item.command, '/lingshu-' + item.id, item.tool, item.description, status[item.status]]
      .join(' ').toLowerCase().includes(key))
  }, [items, query])
  const submit: SubmitChange = async (op, id, success, stay) => {
    if (running.current) return false
    running.current = true
    setBusy(true)
    report(undefined)
    try {
      await call('modules/change', { ...op, revision })
      broadcast()
      if (op.op === 'enable') await catalog.retry()
      else await catalog.refresh(true)
      install(false)
      setAskTrust(false)
      if (!stay) {
        select(op.op === 'uninstall' ? '' : id)
        setQuery('')
      }
      const failedPanel = catalog.snapshot().items.find(f => f.id === id && f.status === 'failed')
      report(failedPanel ? { failed: true, text: failedPanel.reason || '页面加载失败。' } : { text: success })
      return true
    } catch (cause) {
      report({ text: cause instanceof Error ? cause.message : '暂时无法更新，请重试。', failed: true })
      await catalog.refresh(true)
      return false
    } finally { running.current = false; setBusy(false) }
  }
  const back = () => { if (!installing) select(''); install(false); report(undefined); setAskTrust(false) }
  const openInstaller = () => { report(undefined); setAskTrust(false); install(true) }
  const toggle = (item: FeatureInfo) => {
    if (!item.enabled && item.origin === 'native') {
      setAskTrust(true)
      report(undefined)
      select(item.id)
      return
    }
    void submit({ op: item.enabled ? 'disable' : 'enable', id: item.id }, item.id,
      '「' + item.title + '」已' + (item.enabled ? '禁用' : '启用') + '。', true)
  }
  const locked = busy || loading || !!warning || !!error
  return <div className="sw-scope sw-center">
    <div className="sw-center-row sw-center-toolbar">
      {current || installing ? <button type="button" className="sw-center-back" disabled={busy} onClick={back}>← {current && installing ? '模块详情' : '功能目录'}</button>
        : <h3>功能目录</h3>}
      <div className="sw-center-actions">
        {!installing && <button className="sw-center-back" type="button" disabled={busy || loading}
          onClick={() => { report(undefined); void catalog.retry() }}>{loading ? '读取中…' : error ? '重试' : '刷新目录'}</button>}
        {!current && !installing && items.length > 0 && <button type="button" className="sw-center-action sw-center-primary" disabled={locked}
          onClick={openInstaller}>
          <span aria-hidden="true">＋ </span>安装模块
        </button>}
        {installing && <strong>{current ? '更新模块' : '安装模块'}</strong>}
      </div>
    </div>
    <div className="sw-center-row sw-center-summary">
      <span>{profile || '当前'} 配置 · {items.filter(item => item.status === 'ready').length} / {items.length} 已启用</span>
      {feedback && <button type="button" className="sw-center-back" onClick={() => report(undefined)}>清除提示</button>}
    </div>
    {error && <p role="alert" className="sw-center-warning">{error}</p>}
    {warning && <p role="alert" className="sw-center-warning">{warning}</p>}
    {feedback && <p role={feedback.failed ? 'alert' : 'status'} className={feedback.failed ? 'sw-center-warning' : 'sw-center-success'}>{feedback.text}</p>}
    {installing ? <Installer key={revision} call={call} submit={submit} busy={locked} installed={items} target={current} />
      : current ? <FeatureContent key={current.id + (current.digest ?? '') + current.status} item={current} items={items}
        sessionId={sessionId} catalog={catalog} call={call} ctx={ctx} busy={locked} submit={submit}
        onUpdate={openInstaller} askTrust={askTrust && current.origin === 'native' && !current.enabled} />
      : !items.length ? !warning && !error && <section className="sw-center-empty">
        <span className="sw-center-symbol"><CenterIcon size={26} /></span>
        <h3>{loading ? '正在读取功能目录…' : '还没有安装模块'}</h3>
        <p>选择本机模块，或导入轻量模块包。<br />安装后可以在这里启用、更新和卸载。</p>
        <button type="button" className="sw-center-action sw-center-primary" disabled={locked}
          onClick={openInstaller}><span aria-hidden="true">＋ </span>安装模块</button>
        <p className="sw-center-meta">模块按配置管理，所有会话共享开关。</p>
      </section>
      : <>
        <input type="search" aria-label="搜索灵枢功能" placeholder="搜索功能、命令或技能" value={query}
          onChange={event => setQuery(event.currentTarget.value)} />
        {matches.map(item => <article key={item.id} className="sw-center-item">
          <button type="button" className="sw-center-card" onClick={() => { report(undefined); select(item.id) }}>
            <span className="sw-center-row">
              <span className="sw-center-name"><strong>{item.title}</strong><span className="sw-center-tiny">
                {originName[item.origin ?? 'builtin']}{item.version && ' · ' + item.version}
              </span></span>
              <span data-status={item.status}>{status[item.status]}</span>
            </span>
            <span className="sw-center-desc">{item.reason ?? item.description}</span>
            <span className="sw-center-row"><Entrypoints item={item} /><span aria-hidden="true">→</span></span>
          </button>
          <button role="switch" type="button" className="sw-module-switch"
            aria-checked={item.enabled ?? item.status === 'ready'} disabled={locked}
            title={item.enabled ? '禁用' : '启用'} aria-label={item.title + '启用状态'} onClick={() => toggle(item)} />
        </article>)}
        {!error && !loading && !matches.length && <p role="status">没有匹配的功能。</p>}
        <p className="sw-center-meta">开关对当前配置的所有会话生效。点开模块使用或卸载，输入 <code>/lingshu</code> 查看命令。</p>
      </>}
  </div>
}

export async function mountCenter(ctx: ClientHost, modules: Modules): Promise<void> {
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort(), 'lingshu: client lifetime')
  const call: PlatformCall = async <T,>(name: string, payload: unknown, signal?: AbortSignal) => {
    const combined = AbortSignal.any([lifetime.signal, AbortSignal.timeout(30000), ...(signal ? [signal] : [])])
    const reply = await ctx.connection.rpc.call(PLATFORM_CHANNEL, name, payload, combined)
    if (!reply.ok) throw new Error(reply.error.message)
    return reply.value as T
  }
  const catalog = createCatalog(ctx, modules, () => call('catalog', { management: true }, AbortSignal.timeout(10000)),
    lifetime.signal, item => loadNativePanel(call, item))
  let channel: BroadcastChannel | undefined
  const reload = () => { void catalog.refresh(true) }
  const broadcast = () => channel?.postMessage('changed')
  ctx.on?.('connection/reset', reload)
  if (typeof window !== 'undefined') ctx.effect(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('lingshu:modules')
      channel.onmessage = reload
    }
    window.addEventListener('focus', reload)
    return () => { channel?.close(); channel = undefined; window.removeEventListener('focus', reload) }
  }, 'lingshu: resync module directory')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB, kind: TAB, priority: 'extension', title: () => '灵枢',
    guide: [{ id: TAB, title: () => '灵枢', description: () => '查看项目功能与可用命令', icon: CenterIcon, order: 54 }],
  }), 'lingshu: feature center')
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: TAB },
    props => <FeatureCenter key={String(props.sessionId)} sessionId={String(props.sessionId ?? '')} catalog={catalog}
      ctx={ctx} call={call} broadcast={broadcast} />,
  ))
  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register(
    { name: 'conversation.session.header.actions', id: TAB, order: 54 },
    props => <button type="button" className="sw-center-open" aria-label="灵枢功能中心" title="灵枢功能中心"
      onClick={() => ctx.sidebarRight.openTabIn(String(props.sessionId ?? ''), TAB)}><CenterIcon /></button>,
  ))
  await catalog.refresh()
}
