import { useEffect, useState } from 'react'
import type { FeaturePanelProps } from 'dsh-swarm/platform'

interface Report {
  access: 'direct' | 'absent' | 'idle' | 'side'
  message: string
  summary?: string
  at?: number
}

export default function MemoryPanel({ request, hasTab, openTab }: FeaturePanelProps) {
  const [attempt, refresh] = useState(0)
  const [state, setState] = useState<Report | 'error' | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    setState(null)
    request<Report>('status', {}, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
      value => { if (!controller.signal.aborted) setState(value) },
      () => { if (!controller.signal.aborted) setState('error') },
    )
    return () => controller.abort()
  }, [attempt, request])
  return <div className="sw-center-detail">
    <p role="status">{!state ? '正在检查会话…' : state === 'error' ? '暂时无法读取会话状态。' : state.message}</p>
    {state && state !== 'error' && <>
      {state.summary && <p>{state.summary} {state.at && <time>{new Date(state.at).toLocaleString()}</time>}</p>}
      {state.access === 'direct' && <p>在主会话输入 <code>/lingshu-memory 核对上次决定并附原文引用</code>。刷新状态不会发起检索。</p>}
    </>}
    <div className="sw-center-actions">
      {hasTab('llmnotbook', 'dsh-llmnotbook') && (
        <button className="sw-center-action" type="button" onClick={() => openTab('llmnotbook')}>打开项目笔记本</button>
      )}
      <button className="sw-center-action" type="button" disabled={state === null} onClick={() => refresh(value => value + 1)}>刷新状态</button>
    </div>
  </div>
}
