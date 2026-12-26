import { useEffect, useRef, useState } from 'react'
import type { PlatformCall } from './client.js'
import { MAX_PACKAGE_BYTES, type AvailableModules, type Change, type FeatureInfo, type ModuleSummary, type PackageSource } from './feature.js'

export const originName = { builtin: '内置', portable: '轻量模块', native: '本机原生' }

type Preview = ModuleSummary & { skillDescription?: string; instructions?: string }
type WithoutRevision<T> = T extends Change ? Omit<T, 'revision'> : never
export type SubmitChange = (op: WithoutRevision<Change>,
  id: string, success: string, stay?: boolean) => Promise<boolean>

export function ModuleFacts({ item }: { item: ModuleSummary }) {
  return <dl className="sw-module-facts">
    <dt>模块标识</dt><dd><code>{item.id}</code>{item.version && ' · v' + item.version}</dd>
    {item.author && <><dt>作者声明</dt><dd>{item.author}</dd></>}
    <dt>类型</dt><dd>{originName[item.origin ?? 'builtin']}</dd>
    {!!item.requires.length && <><dt>依赖</dt><dd>{item.requires.join('、')}</dd></>}
    {item.tool && <><dt>AI 工具</dt><dd><code>{item.tool}</code></dd></>}
    {item.skill && <><dt>技能</dt><dd><code>/{item.skill}</code></dd></>}
    {item.digest && <><dt>内容指纹</dt><dd><code className="sw-module-hash">{item.digest}</code></dd></>}
  </dl>
}

export function TrustNotice() {
  return <p className="sw-center-warning">原生模块可以用宿主权限读写文件、访问网络、注册工具和运行界面代码。仅启用你信任的本机代码。内容指纹用于核对版本，不能证明作者身份。</p>
}

function Inbox({ path }: { path: string }) {
  const [message, setMessage] = useState('')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path)
      setMessage('路径已复制')
    } catch { setMessage('请选中下方路径手动复制。') }
  }
  return <div className="sw-module-inbox">
    <div className="sw-center-row">
      <strong>本机模块目录</strong>
      <button type="button" className="sw-center-back" onClick={() => void copy()}>复制路径</button>
    </div>
    <p>把可信的 .lingshu.json 放入宿主机的这个目录，再刷新列表。目录不存在时可自行创建。原生模块最大 8 MiB。</p>
    {message && <span role="status">{message}</span>}
    <code>{path}</code>
  </div>
}

export function Installer({ call, submit, busy, installed, target }: {
  call: PlatformCall
  submit: SubmitChange
  busy: boolean
  installed: readonly FeatureInfo[]
  target?: FeatureInfo
}) {
  const picker = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<{ item: Preview; source?: PackageSource }>()
  const [available, setAvailable] = useState<AvailableModules>()
  const [attempt, refresh] = useState(0)
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const [trust, setTrust] = useState(false)
  const [over, setOver] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const locked = busy || reading
  useEffect(() => {
    const abort = new AbortController()
    controller.current = abort
    call<AvailableModules>('modules/available', {}, abort.signal).then(
      reply => { if (!abort.signal.aborted) setAvailable(reply) },
      () => { if (!abort.signal.aborted) setError('无法读取本机模块，请刷新重试。') },
    )
    return () => abort.abort()
  }, [attempt, call])

  async function inspect(input: File | ModuleSummary) {
    const signal = controller.current?.signal
    if (locked || signal?.aborted) return
    setError('')
    setTrust(false)
    setReading(true)
    try {
      let source: PackageSource
      if (input instanceof File) {
        if (input.size > MAX_PACKAGE_BYTES) throw new Error('轻量模块最大 1 MiB。原生模块请放入本机模块目录，再刷新列表。')
        source = { file: new TextDecoder('utf-8', { fatal: true }).decode(await input.arrayBuffer()) }
      } else if (input.origin === 'builtin') {
        setPreview({ item: input })
        return
      } else source = { local: input.digest! }
      const item = await call<Preview>('modules/preview', source, signal)
      if (target && item.id !== target.id) throw new Error('请选择「' + target.title + '」的其他版本。')
      if (!signal?.aborted) setPreview({ source, item })
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : '未能读取模块文件。')
    } finally { setReading(false) }
  }

  if (preview) {
    const { item, source } = preview
    const prior = installed.find(f => f.id === item.id)
    const requiresTrust = prior?.enabled && item.origin === 'native'
    const apply = () => {
      if (!source) return submit({ op: 'restore', id: item.id }, item.id, '已重新安装「' + item.title + '」，可在下方启用。')
      if (!prior?.digest) return submit({ op: 'install', source, digest: item.digest! }, item.id, '已安装「' + item.title + '」，可在下方启用。')
      return submit({
        op: 'replace', id: item.id, source, previous: prior.digest, digest: item.digest!,
        ...(requiresTrust && trust ? { trust: item.digest } : {}),
      }, item.id, '「' + item.title + '」已替换为 v' + item.version + '。')
    }
    return <div className="sw-center-install">
      <section className="sw-center-card">
        <span className="sw-center-meta">{prior ? '替换预览' : '安装预览'}</span>
        <h3>{item.title}</h3>
        <p>{item.description}</p>
        <ModuleFacts item={item} />
        {item.skillDescription && <details className="sw-module-skill">
          <summary>查看提供给 AI 的技能指引</summary>
          <p>{item.skillDescription}</p>
          <pre>{item.instructions}</pre>
        </details>}
        {item.origin === 'native' ? <TrustNotice /> : item.origin === 'portable' &&
          <p className="sw-center-meta">轻量模块仅接收输入字段，由宿主隔离执行。请自行核对工具和技能描述。</p>}
        {prior ? <p>将替换 v{prior.version}。{prior.enabled ? '新版将立即生效，启动失败会尝试恢复原版本。' : '替换后仍保持停用。'}</p>
          : <p>安装后默认停用。启用后，当前配置下的所有会话都可使用此功能。</p>}
        {requiresTrust && <label className="sw-module-trust"><input type="checkbox" checked={trust}
          onChange={e => setTrust(e.currentTarget.checked)} />我信任并允许运行新版原生代码</label>}
        <div className="sw-center-actions">
          <button type="button" className="sw-center-action sw-center-primary" disabled={busy || (requiresTrust && !trust)}
            onClick={() => void apply()}>
            {busy ? '处理中…' : prior ? '确认替换' : '确认安装'}
          </button>
          <button type="button" className="sw-center-back" disabled={busy} onClick={() => setPreview(undefined)}>取消</button>
        </div>
      </section>
    </div>
  }

  const choices = available?.modules.filter(item => (!target || target.id === item.id)
    && !installed.some(current => current.id === item.id && current.digest === item.digest))
  return <div className="sw-center-install">
    {target && <p>当前版本 · {target.title} v{target.version}</p>}
    {available?.inbox && <Inbox path={available.inbox} />}
    <input hidden type="file" ref={picker} accept=".json,application/json" aria-label="选择模块包"
      onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void inspect(file)
      }} />
    {target?.origin !== 'native' && <button type="button" className="sw-module-drop" data-over={over} disabled={locked}
      onDragOver={event => { event.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={event => {
        event.preventDefault()
        setOver(false)
        const files = event.dataTransfer.files
        if (files.length !== 1) { setError('请一次选择一个模块包。'); return }
        void inspect(files[0])
      }} onClick={() => picker.current?.click()}>
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3M12 15V4m-5 5 5-5 5 5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <strong>{reading ? '正在校验…' : '选择文件或拖放到这里'}</strong>
      <span className="sw-center-meta">轻量模块 · .lingshu.json · 最大 1 MiB</span>
    </button>}
    {error && <p role="alert" className="sw-center-warning">{error}</p>}
    <div className="sw-center-row"><strong>{target ? '可替换的版本' : '可安装的模块'}</strong>
      <button type="button" className="sw-center-back" disabled={locked} onClick={() => {
        setError('')
        setAvailable(undefined)
        refresh(x => x + 1)
      }}>刷新列表</button>
    </div>
    {!available ? <p>正在读取…</p> : !choices?.length && <p className="sw-center-meta">{target
      ? '没有发现其他版本。加入模块包后，点「刷新列表」重新检查。' : '没有发现待安装的本机模块。'}</p>}
    {choices?.map(item => <button key={item.digest ?? item.id} type="button" className="sw-center-card" disabled={locked}
      onClick={() => void inspect(item)}>
      <span className="sw-center-row"><strong>{item.title}</strong><span className="sw-center-meta">
        {originName[item.origin ?? 'builtin']}{item.version && ' · ' + item.version}
      </span></span>
      <span className="sw-center-desc">{item.description}</span>
      <span className="sw-center-link">{item.origin === 'builtin' ? '重新安装' : installed.some(f => f.id === item.id)
        ? '比较并替换' : '查看并安装'} →</span>
    </button>)}
    {!!available?.rejected && <p role="alert" className="sw-center-warning">有 {available.rejected} 个本机条目未通过检查，已跳过。</p>}
  </div>
}
