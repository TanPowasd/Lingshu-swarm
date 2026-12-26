import type { View } from '../types.js'
import { useState } from 'react'
import { Direct, fieldKey } from './direct.js'
import { labels, supported } from '../live.js'
import { active, creating, isLive } from '../types.js'
import type { Connection } from './connection.js'

export function Preview({ view, api, insert, edit }: { view: View; api: Connection; edit: boolean; insert(name: string): void }) {
  const windowView = isLive(view.target)
  const [selection, choose] = useState('')
  const [large, setLarge] = useState(false)
  return <section className="sky-block sky-preview" data-large={large}>
    <div className="sky-row">
      <strong className="sky-title" title={view.title}>{view.title || '正在连接'}</strong>
      <span className="sky-badge">{windowView ? view.target === 'tab' ? '真实标签页' : '真实窗口' : '隔离草稿'}</span>
    </div>
    {windowView ? <div className="sky-map" role="group" aria-label="控件相对位置示意，选择控件不会执行动作">
      {view.fields.map(field => {
        if (!field.rect) return null
        const [x, y, w, h] = field.rect
        const selected = view.selected.indexOf(field.id)
        const chosen = !active(view.phase) && selection === fieldKey(field)
        return <button type="button" className="sky-zone" key={field.id} data-selected={selected >= 0 || edit && chosen}
          data-scroll={field.type === 'scroll'} aria-label={'选择 ' + field.id + '. ' + field.name}
          disabled={active(view.phase) || (edit && !supported(field))} title={field.name + ' · ' + labels[field.type]}
          onClick={() => edit ? choose(fieldKey(field)) : insert(field.name)}
          style={{ left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: h * 100 + '%' }}>
          {selected >= 0 || chosen || (w >= .08 && h >= .04) ? <b>{field.id}</b> : null}
          {w >= .24 && h >= .065 && field.type !== 'scroll' && <em>{field.name}</em>}</button>
      })}
    </div> : api.frame ? <img className="sky-image" src={'data:image/jpeg;base64,' + api.frame} alt="隔离草稿预览" /> :
      <div className="sky-placeholder">正在生成预览…</div>}
    {windowView && <small>控件位置示意 · {active(view.phase) ? '高亮数字对应所选控件' : edit ? '选择后可手动操作' : '点选控件可将名称加入指令'}</small>}
    {windowView && active(view.phase) && view.selected.length > 0 &&
      <div className="sky-live-selected">{view.selected.map(id => <strong key={id}>{id}. {view.fields.find(f => f.id === id)?.name}</strong>)}</div>}
    {windowView && edit && <div hidden={active(view.phase)}>
      <Direct view={view} api={api} selected={selection} choose={choose} />
    </div>}
    <details>
      <summary>查看发送给模型的控件 · {view.fields.length} 项</summary>
      <div className="sky-fields">
        {view.fields.map(f => <button type="button" key={f.id} data-selected={view.selected.includes(f.id)}
          onClick={() => windowView && edit && supported(f) ? choose(fieldKey(f)) : insert(f.name)} title={edit && windowView ? '选择控件' : '将控件名称加到指令中'}>
          <strong>{f.id}. {f.name}{windowView ? ' · ' + (supported(f) ? labels[f.type] : '只读') : ''}</strong>
          {f.value && <span>{f.value}</span>}
          {f.choices && <small>{f.choices.join(' / ')}</small>}
        </button>)}
      </div>
    </details>
    <div className="sky-actions">
      <button type="button" className="sky-zoom" onClick={() => setLarge(!large)}>{large ? '缩小预览' : '放大预览'}</button>
      <button type="button" disabled={api.busy || creating(view.phase)} onClick={() => api.action('refresh')}>刷新控件</button>
      {!windowView && <>
        {view.canUndo && <button type="button" disabled={api.busy} onClick={() => api.action('undo')}>撤销上次修改</button>}
        <button type="button" disabled={api.busy || active(view.phase)} onClick={api.download}>下载草稿</button>
      </>}
    </div>
  </section>
}

const verbs = { dispatched: '已派发', verified: '已回读', unknown: '待核对', marked: '已标注', unchanged: '已一致' }
const times: [keyof View['time'], string][] = [['open','打开'], ['model','模型'], ['action','执行与回读'], ['preview','预览'], ['total','总计']]
export function Outcome({ view, api }: { view: View; api: Connection }) {
  return <section className="sky-feedback" data-phase={view.phase}>
    <p role={view.phase === 'error' ? 'alert' : 'status'}>{view.message}</p>
    {view.approval && <div className="sky-review">
      {view.approval.items.map((entry, i) => <div key={i} className="sky-change">
        <strong>{isLive(view.target) && view.selected[i] ? '控件 ' + view.selected[i] + ' · ' : (i + 1) + '. '}{entry.name}</strong>
        {(!entry.action || entry.from) && <del>{entry.from || '（空白）'}</del>}
        <ins>{entry.action && entry.action !== entry.to ? entry.action + ' · ' : ''}{entry.to || '（清空）'}</ins>
      </div>)}
      <small>单次确认有效期 60 秒。{isLive(view.target) && '将直接作用于真实应用，可能触发保存、导航等后果。请核对目标。'}</small>
      <div className="sky-actions">
        <button className="sky-primary" type="button" disabled={api.busy}
          onClick={() => api.action('confirm', { token: view.approval!.token })}>
          {isLive(view.target) ? '确认在后台执行' : '应用到草稿'}</button>
        <button type="button" onClick={() => api.stop(true)}>取消并改口</button>
      </div>
    </div>}
    {!!view.receipts.length && <ol className="sky-receipts">
      {view.receipts.map(({ name, state, ms }, i) => <li key={i} data-risk={state === 'unknown'}>
        <span>{i + 1}. {name}</span><strong>{verbs[state]}{ms > 0 && ' · ' + ms + ' ms'}</strong></li>)}
    </ol>}
    <div className="sky-timing">
      {times.map(([key, name]) => view.time[key] == null ? null :
        <small key={key}>{name} {Math.round(view.time[key]! * 10) / 10} ms</small>)}
    </div>
  </section>
}
