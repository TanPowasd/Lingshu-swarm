import { useEffect, useState } from 'react'
import type { Capabilities, PickerItem, Target } from '../types.js'
import type { Connection } from './connection.js'
import { Pair } from './pair.js'

const choices = [
  ['tab', '真实标签页', 'M3 4h18v16H3z M3 9h18 M7 6.5h.1 M10 6.5h.1 M9 13h6 M9 16h4'],
  ['window', 'Windows 窗口', 'M3 4h18v13H3z M12 17v3 M8 20h8'],
  ['report', '周报图表', 'M4 20V11 M12 20V4 M20 20V8'],
  ['document', '文稿', 'M6 3h9l4 4v14H6z M9 10h7 M9 14h7 M9 18h4'],
  ['form', 'HTML 表单', 'M4 4h16v16H4z M7 8h10 M7 12h4 M7 16h7'],
  ['page', '指定网页', 'M3 4h18v16H3z M3 9h18 M7 6.5h.1'],
] as const

export function Launch({ api, caps }: { api: Connection; caps: Capabilities }) {
  const [kind, choose] = useState<Target['kind']>(caps.browser || !caps.windows ? 'report' : 'window')
  const [text, setText] = useState('')
  const [html, setHtml] = useState('')
  const [items, setItems] = useState<PickerItem[]>()
  const [loading, load] = useState(false)
  const [token, setToken] = useState('')
  const [index, setIndex] = useState(0)
  useEffect(() => { setToken(''); setItems(undefined) }, [kind, caps.accessUntil])
  const listWindows = async () => {
    load(true)
    setToken('')
    api.setError(undefined)
    try { setItems(await api.call<PickerItem[]>('windows')) }
    catch (error) { api.fail(error) } finally { load(false) }
  }
  const open = () => {
    const target: Target = kind === 'report' ? { kind } : kind === 'document' ? { kind, text } :
      kind === 'form' ? { kind, html } : kind === 'page' ? { kind, index } : { kind, token }
    void api.action('open', { target })
  }
  const disabled = api.busy || loading || (kind === 'window' ? !token : !caps.browser || (kind === 'form' && !html))
  return <section className="sky-block">
    <div className="sky-row"><strong>选择工作区</strong><span className="sky-badge">默认只标注</span></div>
    {api.info?.view.message.includes('断开') && <p role="alert">{api.info.view.message}</p>}
    <div className="sky-grid">
      {choices.filter(([key]) => key === 'window' ? caps.windows : key === 'tab' ? caps.tabs : key !== 'page' || caps.pages.length > 0).map(([key, label, path]) =>
        <button type="button" key={key} aria-pressed={key === kind} onClick={() => choose(key)}>
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"
            strokeLinecap="round" aria-hidden="true"><path d={path} /></svg>{label}
        </button>)}
    </div>
    {kind === 'tab' && <Pair api={api} />}
    {kind === 'report' && <p>打开一份可编辑的示例周报。可以改图表、标题和标签，完成后下载 HTML。</p>}
    {kind === 'document' && <label>文稿内容 <small>{text.length} / 6000</small>
      <textarea rows={5} value={text} maxLength={6000} placeholder="输入或粘贴需要处理的文字，也可以从空白开始。"
        onChange={e => setText(e.currentTarget.value)} /></label>}
    {kind === 'form' && <><label>选择 UTF-8 HTML 文件
      <input type="file" accept=".html,.htm,text/html" onChange={async e => {
        const file = e.currentTarget.files?.[0]
        setHtml('')
        if (!file) return
        if (file.size > 262144) { api.setError('文件大小不能超过 256 KiB。'); return }
        load(true)
        try { setHtml(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())) }
        catch { api.setError('无法读取文件，请使用 UTF-8 编码。') } finally { load(false) }
      }}/></label>
      <p>只提取普通表单控件，忽略脚本和外部资源。修改后可下载 JSON。请勿选择含隐私的文件。</p></>}
    {kind === 'page' && <><label>宿主指定的静态页面
      <select value={index} onChange={event => setIndex(Number(event.currentTarget.value))}>
        {caps.pages.map((page, i) => <option key={i} value={i}>{page}</option>)}
      </select></label><p>只读取一次 HTML，编辑独立副本。不会登录、执行页面脚本或提交网站。</p></>}
    {kind === 'window' && (caps.apps.length ? <>
      <p>只列出运行 DSH 的电脑上这些应用的可见窗口。选择后会读取控件名称和普通文本。请先让目标退到后台。</p>
      {!!caps.accessUntil && <small>临时授权至 {new Date(caps.accessUntil).toLocaleString()}</small>}
      <div className="sky-row"><span>{caps.apps.join('、')}</span>
        <button type="button" onClick={listWindows} disabled={loading}>{loading ? '读取中…' : '列出窗口'}</button></div>
      {items?.length === 0 && <p>未找到符合条件的窗口，请先打开应用并取消最小化。</p>}
      {!!items?.length && <select aria-label="选择一个窗口" value={token} onChange={e => setToken(e.currentTarget.value)}>
        <option value="">选择一个窗口</option>
        {items.map(item => <option key={item.token} value={item.token}>{item.label}</option>)}
      </select>}
    </> : caps.temporary ? <div className="sky-hint">
      请在运行 DSH 的本机发行目录授权要操作的进程。下例临时开放记事本 60 分钟，名单会自动刷新。
      <code>node skydive-windows.mjs --profile web --allow notepad</code>
      <small>须使用相同的 DSH_HOME。若为其他配置，请替换 web。远端工作区所有者也能使用获准的窗口。</small>
      <button type="button" onClick={api.retry}>重新检查授权</button>
    </div> : <div className="sky-hint">宿主尚未授权任何应用。启动 DSH 前，可在 PowerShell 设置
      <code>$env:LINGSHU_SKYDIVE_WINDOWS = 'notepad'</code>。只列出你明确允许的进程名，多个名称用逗号隔开。</div>)}
    {kind !== 'window' && kind !== 'tab' && (caps.browser ? <small>独立无头浏览器 · 不使用个人标签页、剪贴板或系统输入</small>
      : <p role="alert">DSH 所在设备未找到 Edge 或 Chrome。</p>)}
    {kind !== 'tab' && <button className="sky-primary" type="button" disabled={disabled} onClick={open}>{kind === 'window' ? '读取所选窗口' : '打开隔离草稿'}</button>}
  </section>
}
