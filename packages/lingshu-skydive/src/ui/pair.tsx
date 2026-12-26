import { useEffect, useState } from 'react'
import type { Connection } from './connection.js'
import type { Pairing } from '../types.js'

export function Pair({ api }: { api: Connection }) {
  const [binding, setBinding] = useState<Pairing>()
  const [label, setLabel] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const { call, fail } = api
  useEffect(() => {
    if (!binding) return
    const stop = new AbortController()
    const { token } = binding
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const pair = await call<{ ready: boolean; label: string }>('paired', { token },
          AbortSignal.any([stop.signal, AbortSignal.timeout(5000)]))
        if (stop.signal.aborted) return
        setSeconds(Math.max(0, Math.ceil((binding.expires - Date.now()) / 1000)))
        setLabel(pair.ready ? pair.label : '')
        timer = setTimeout(poll, pair.ready ? 1000 : 650)
      } catch (error) {
        if (!stop.signal.aborted) { setBinding(undefined); setLabel(''); fail(error) }
      }
    }
    void poll()
    return () => {
      stop.abort()
      clearTimeout(timer)
      void call('unpair', { token }).catch(() => {})
    }
  }, [binding, call, fail])

  async function begin() {
    setWaiting(true)
    api.setError(undefined)
    setLabel('')
    try {
      const next = await call<Pairing>('pair')
      setSeconds(120)
      setBinding(next)
    } catch (error) { fail(error) } finally { setWaiting(false) }
  }
  return <div className="sky-pair">
    <p>连接这台电脑上的 Edge 或 Chrome。使用目标页已有的会话，只操作你授权的一个标签页。</p>
    <details>
      <summary>首次使用 · 加载浏览器扩展</summary>
      <p>在扩展管理中打开开发人员模式，选择「加载解压缩的扩展」，选取发行包中的 <code>browser-extension</code> 文件夹。将 Skydive 固定到工具栏。</p>
      <code>edge://extensions/</code><br /><code>chrome://extensions/</code>
    </details>
    {!binding ? <button className="sky-primary" type="button" disabled={waiting} onClick={begin}>
      {waiting ? '正在准备…' : '生成一次性连接码'}
    </button> : <>
      {label ? <>
        <strong>{label}</strong>
        <p>保持目标标签页在后台。打开后会读取可见控件及普通表单值。请先确认站点，不要连接私密页面。</p>
        <button className="sky-primary" type="button" disabled={api.busy} onClick={() =>
          api.action('open', { target: { kind: 'tab', token: binding.token } })}>打开已授权标签页</button>
      </> : <>
        <label>连接码 · 仅在同一台电脑上使用
          <input readOnly aria-label="一次性连接码" value={binding.code} onClick={e => e.currentTarget.select()} />
        </label>
        <ol>
          <li>选中并复制连接码。不要把它发给其他人或模型。</li>
          <li>在目标网页中打开 Skydive 扩展，粘贴并确认。</li>
          <li>切回灵枢，核对要连接的站点。</li>
        </ol>
      </>}
      <div className="sky-row"><small role="status">{label ? '已配对' : '等待授权'} · 剩余 {seconds} 秒</small>
        <button type="button" onClick={() => { setBinding(undefined); setLabel('') }}>取消连接</button></div>
    </>}
  </div>
}
