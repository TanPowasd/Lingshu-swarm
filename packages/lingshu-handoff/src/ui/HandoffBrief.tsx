import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { buildHandoffBrief, renderHandoffBrief } from '../protocol/handoff.js'
import { renderNotebookDraft } from '../protocol/memory.js'
import { notebookCheckLabel } from '../protocol/notebook.js'
import type { SwarmStateView } from '../protocol/types.js'

export function HandoffBriefPanel({ state, copy, memoryEnabled = true }: {
  readonly state: SwarmStateView
  readonly copy: (value: string) => Promise<boolean>
  readonly memoryEnabled?: boolean
}) {
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<'md' | 'json' | 'memory'>('md')
  const [feedback, setFeedback] = useState('')
  const [edit, setEdit] = useState<{ original: string; value: string } | null>(null)
  const brief = useMemo(() => buildHandoffBrief(state), [state])
  const memory = memoryEnabled && format === 'memory'
  const generated = useMemo(() => {
    if (memory) return renderNotebookDraft(state)
    if (format === 'json') return JSON.stringify(brief, null, 2)
    return renderHandoffBrief(brief)
  }, [state, brief, format, memory])
  const text = memory && edit ? edit.value : generated

  useEffect(() => { setFeedback('') }, [text])
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(''), 3200)
    return () => clearTimeout(timer)
  }, [feedback])

  async function handleCopy() {
    if (await copy(text)) {
      setFeedback(memory ? '草稿已复制，尚未写入笔记本' : format === 'json' ? '已复制 JSON' : '已复制交接简报')
    } else {
      setOpen(true)
      setFeedback('请手动复制所选内容')
      requestAnimationFrame(() => field.current?.select())
    }
  }

  return (
    <div className="sw-brief">
      <div className="sw-brief-head">
        <button type="button" className="sw-link-btn sw-brief-toggle" aria-expanded={open} aria-controls={id}
          onClick={() => { if (open && memory) setFormat('md'); setOpen(!open) }}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M4 2l4 4-4 4" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          AI 交接简报
        </button>
        <button type="button" className="sw-btn-outline" onClick={handleCopy} disabled={!text.trim()}
          title="复制当前快照，分享前请检查项目私有信息">
          {memory ? '复制草稿' : format === 'json' ? '复制 JSON' : '复制给 AI'}
        </button>
      </div>
      <p className="sw-brief-next"><strong>下一步</strong> {brief.next.instruction}</p>
      {memoryEnabled && brief.lastNotebookCheck && <p className="sw-brief-next" title="仅表示本次协作内最后一次检索的结果，授权可能已经变化">
        <strong>项目记忆</strong> {notebookCheckLabel(brief.lastNotebookCheck.check)}
      </p>}
      <div id={id} hidden={!open}>
        {open && <>
          <div className="sw-brief-formats" role="group" aria-label="交接格式">
            <button type="button" className="sw-link-btn" aria-pressed={format === 'md'} onClick={() => setFormat('md')}>Markdown</button>
            <button type="button" className="sw-link-btn" aria-pressed={format === 'json'} onClick={() => setFormat('json')}>JSON</button>
            {memoryEnabled && <button type="button" className="sw-link-btn" aria-pressed={memory} onClick={() => setFormat('memory')}>记忆草稿</button>}
            <span>快照 #{brief.headSeq}</span>
          </div>
          {memory && edit && <div className="sw-brief-formats">
            <span role="status">{edit.original === generated ? '已在本页编辑' : '原记录已更新，保留你的编辑'}</span>
            <button type="button" className="sw-link-btn" onClick={() => setEdit(null)}>恢复生成稿</button>
          </div>}
          <textarea readOnly={!memory} ref={field} value={text} rows={memory ? 13 : 9} aria-label={memory ? '记忆草稿内容' : '交接内容'} spellCheck={false}
            onChange={event => { if (memory) setEdit({ original: edit?.original ?? generated, value: event.currentTarget.value }) }}
            onFocus={event => { if (!memory) event.currentTarget.select() }} />
          <p className="sw-brief-hint">{memory
            ? '可在本页编辑，不自动保存。核对后再粘贴到 LLMnotBook 的「添加资料」，授权范围由你选择。'
            : '请核对私有信息再分享。复制不会暂停协作或改变已读位置。'}</p>
        </>}
      </div>
      <span className="sw-brief-feedback" role="status">{feedback}</span>
    </div>
  )
}
