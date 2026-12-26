import { useEffect, useRef, useState } from 'react'
import type { FeaturePanelProps } from 'dsh-swarm/platform'
import { active, creating, isLive } from './types.js'
import type { Mode, Route, Status } from './types.js'
import { useSky, type Connection } from './ui/connection.js'
import { Launch } from './ui/launch.js'
import { Outcome, Preview } from './ui/preview.js'
import { Voice } from './ui/voice.js'

const phases = { idle: '未连接', opening: '连接中', ready: '已就绪', planning: '模型规划中', review: '等你确认',
  applying: '核对中', done: '已完成', paused: '已暂停', stopped: '已停止', error: '需要检查' }

function Workspace({ api, status }: { api: Connection; status: Status }) {
  const { view, capabilities: caps } = status
  const [task, setTask] = useState('')
  const [mode, setMode] = useState<Mode>('guide')
  const [via, setVia] = useState<Route['via']>('session')
  const [options, setOptions] = useState<string[]>([])
  const [model, setModel] = useState('')
  const [auto, setAuto] = useState(false)
  const [slow, setSlow] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [attempt, retry] = useState(0)
  const [closing, setClosing] = useState(false)
  const [recording, setRecording] = useState(false)
  const interrupted = useRef(-1)
  const real = isLive(view.target)
  const running = active(view.phase)
  const connected = !!view.fields.length
  const allowed = via === 'session' ? !!caps.session : !!model && options.includes(model)
  useEffect(() => {
    setOptions([])
    setModel('')
    if (via === 'session') { setSelecting(false); return }
    const controller = new AbortController()
    setSelecting(true)
    api.call<string[]>('models', { via }, controller.signal).then(names => {
      if (!controller.signal.aborted) setOptions(names)
    }, err => { if (!controller.signal.aborted) api.fail(err) }).finally(() => {
      if (!controller.signal.aborted) setSelecting(false)
    })
    return () => controller.abort()
  }, [via, attempt, api.call, api.fail])

  function interrupt() {
    if (!running || interrupted.current === view.revision) return
    interrupted.current = view.revision
    void api.stop(true)
  }
  function edit(next: string) {
    interrupt()
    setTask(next.slice(0, 1600))
  }
  function run() {
    if (!task.trim() || api.busy || !allowed || running || recording) return
    const route: Route = via === 'session' ? { via } : { via, model }
    void api.action('start', { task, route, mode, auto: !real && mode === 'edit' && auto, pace: slow ? 600 : 0 })
  }
  return <>
    <header className="sky-bar">
      <span data-active={running}><i />{phases[view.phase]}</span>
      <div className="sky-actions">
        {running && <button type="button" onClick={() => api.stop(true)}>暂停</button>}
        {running ? <button type="button" className="sky-danger" onClick={() => api.stop(false)}>停止</button> :
          <button type="button" onClick={() => connected && !real ? setClosing(true) : api.action('close')}>关闭工作区</button>}
      </div>
    </header>
    {closing && !running && <div className="sky-hint">关闭会清除未下载的草稿。
      <div className="sky-actions">
        <button type="button" onClick={() => setClosing(false)}>继续编辑</button>
        <button type="button" className="sky-danger" onClick={() => api.action('close')}>确认关闭</button>
      </div></div>}
    <div className="sky-desk" data-connected={connected}>
    {connected && <Preview view={view} edit={mode === 'edit'} api={api} insert={name => edit(task + '「' + name + '」')} />}
    <Outcome view={view} api={api} />
    {connected && <section className="sky-block sky-command">
      <div className="sky-modes" aria-label="操作模式" role="group">
        <button type="button" aria-pressed={mode === 'guide'} onClick={() => { if (mode !== 'guide') { interrupt(); setMode('guide'); setAuto(false) } }}>只标注</button>
        <button type="button" aria-pressed={mode === 'edit'} onClick={() => { if (mode !== 'edit') { interrupt(); setMode('edit') } }}>{real ? '后台操作' : '协助编辑'}</button>
      </div>
      <label>规划模型
        <select aria-label="规划模型" value={via} onChange={event => {
          interrupt()
          setModel('')
          api.setError(undefined)
          setVia(event.currentTarget.value as Route['via'])
        }}>
          <option value="session">DSH · {caps.session || '会话尚未选择模型'}</option>
          {caps.local && <><option value="studio">本机 · LM Studio</option><option value="ollama">本机 · Ollama</option></>}
        </select>
      </label>
      {via !== 'session' && <div className="sky-choose">
        <select value={model} aria-label="本机模型" disabled={selecting} onChange={e => { interrupt(); setModel(e.currentTarget.value) }}>
          <option value="">{selecting ? '正在连接…' : '请选择对话模型'}</option>
          {options.map(id => <option key={id} value={id}>{id}</option>)}
        </select>
        <button type="button" disabled={selecting} onClick={() => { interrupt(); retry(n => n + 1) }}>刷新</button>
      </div>}
      <label>指令
        <textarea aria-label="指令" rows={3} value={task} maxLength={1600} readOnly={recording} placeholder={view.target === 'report' ?
          mode === 'guide' ? '在哪里可以切换图表类型？' : '把图改成柱状图，显示数据标签。' :
          mode === 'guide' ? '指出我应该修改哪个控件。' : real ? '例如「点击搜索」或「向下滚动列表」。' : '说明要改动的字段和目标内容。'}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); run() }
          }}
          onChange={e => edit(e.currentTarget.value)} />
      </label>
      {caps.speech && typeof MediaRecorder !== 'undefined' && <Voice key={caps.speech.id} speech={caps.speech}
        api={api} running={running} text={task} change={value => setTask(value.slice(0, 1600))} lock={setRecording} />}
      {view.target === 'report' && !task && !recording && <button type="button" className="sky-example"
        onClick={() => edit(mode === 'guide' ? '在哪里可以切换图表类型？' : '把图表类型改为柱状图，开启数据标签。')}>填入示例指令</button>}
      <small>提交时，指令和控件名称、值及选项将发给所选模型。预览图不发送。{real && '请先核对窗口内容。'}</small>
      {mode === 'edit' && <div className="sky-options">
        {!real && <label><input type="checkbox" checked={auto} onChange={e => { interrupt(); setAuto(e.currentTarget.checked) }} />
          直接修改隔离草稿，跳过预览确认</label>}
        {real ? <small>每次只执行一个确认过的动作。目标须保持在后台。可直接选择控件，或让模型规划。</small> :
          <label><input type="checkbox" checked={slow} onChange={e => { interrupt(); setSlow(e.currentTarget.checked) }} />逐步演示，每步停留 0.6 秒</label>}
      </div>}
      {running ? <div className="sky-row">
        <small>修改指令会暂停任务。</small><button type="button" className="sky-danger" onClick={() => api.stop(false)}>停止任务</button>
      </div> : <button type="button" className="sky-primary" disabled={api.busy || recording || !task.trim() || !allowed || creating(view.phase)}
        onClick={run}>{mode === 'guide' ? '请模型标注' : auto && !real ? '规划并修改草稿' : real ? '预览下一步' : '生成修改建议'}</button>}
    </section>}
    </div>
  </>
}

export default function Skydive({ request }: FeaturePanelProps) {
  const api = useSky(request)
  const info = api.info
  return <div className="ls-sky" onKeyDown={event => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && info && active(info.view.phase)) {
      event.stopPropagation()
      event.preventDefault()
      void api.stop(false)
    }
  }}>
    {api.error && <div className="sky-alert" role="alert">{api.error}
      <button type="button" onClick={api.retry}>重新检查</button></div>}
    {!info ? !api.error && <p role="status">正在连接主会话…</p> : info.view.busyElsewhere ? <p>{info.view.message}</p> :
      info.view.phase === 'idle' ? <Launch api={api} caps={info.capabilities}/> : <Workspace api={api} status={info} />}
  </div>
}
