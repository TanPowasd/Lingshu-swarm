import { useState } from 'react'
import type { Field, View } from '../types.js'
import { active } from '../types.js'
import { labels, supported, textField } from '../live.js'
import type { Connection } from './connection.js'

export const fieldKey = (f: Field) => JSON.stringify([f.id, f.name, f.type])
export function Direct({ view, api, selected, choose }: {
  view: View; api: Connection; selected: string; choose(key: string): void
}) {
  const usable = view.fields.filter(supported)
  const target = usable.find(f => fieldKey(f) === selected)
  const locked = active(view.phase) || api.busy
  return <div className="sky-direct">
    <div className="sky-row"><strong>手动控制</strong><small>不调用模型</small></div>
    {usable.length ? <select aria-label="要操作的控件" value={target ? selected : ''} disabled={locked}
      onChange={e => choose(e.currentTarget.value)}>
      <option value="">选择控件，或点上方示意图</option>
      {usable.map(f => <option value={fieldKey(f)} key={f.id}>{f.id}. {f.name} · {labels[f.type]}</option>)}
    </select> : <small>当前只识别到只读控件，请刷新或选择其他窗口。</small>}
    {target && <Control key={fieldKey(target)} field={target} api={api} locked={locked} />}
  </div>
}

function Control({ field, api, locked }: { field: Field; api: Connection; locked: boolean }) {
  const [text, change] = useState('')
  const [append, setAppend] = useState(false)
  const [option, select] = useState('')
  const invoke = (value: string) => api.action('direct', { id: field.id, value, append })
  const limit = Math.max(0, (field.limit ?? 2000) - (append ? field.value.length : 0))
  return <>
    {field.value && <div className="sky-current"><small>当前</small>{field.value}</div>}
    {textField(field) ? <>
      <label>要输入的文字
        {field.type === 'multiline' ? <textarea rows={3} value={text} disabled={locked} maxLength={limit}
          onChange={e => change(e.currentTarget.value)} /> : <input type="text" value={text} disabled={locked}
          maxLength={limit} autoComplete="off" onChange={e => change(e.currentTarget.value)} />}
      </label>
      <label className="sky-inline"><input type="checkbox" checked={append} disabled={locked}
        onChange={e => setAppend(e.currentTarget.checked)} />在已有文字末尾追加</label>
      <button type="button" disabled={locked || text.length > limit || (append ? !text : text === field.value)}
        onClick={() => invoke(text)}>{append ? '预览追加' : text ? '预览替换' : '预览清空'}</button>
    </> : field.type === 'select' ? <div className="sky-choose">
      <select aria-label="目标选项" value={option} disabled={locked} onChange={e => select(e.currentTarget.value)}>
        <option value="">选择目标值</option>
        {field.choices?.map((s, i) => <option value={String(i)} key={i}>{s || '（空白）'}</option>)}
      </select>
      <button type="button" disabled={locked || !option || field.choices?.[Number(option)] === field.value}
        onClick={() => invoke(field.choices![Number(option)])}>预览选择</button>
    </div> : <div className="sky-actions">
      {field.choices?.map(value => <button type="button" key={value} disabled={locked || value === field.value}
        onClick={() => invoke(value)}>{field.type === 'button' ? '预览点击' :
          field.type === 'check' ? value === '是' ? '勾选' : '取消勾选' : value}</button>)}
    </div>}
    {field.type === 'scroll' && <small>点击方向会立即滚动目标区域。</small>}
  </>
}
