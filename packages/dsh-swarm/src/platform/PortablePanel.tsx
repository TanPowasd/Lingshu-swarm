import { useEffect, useRef, useState } from 'react'
import type { FeaturePanelProps } from './client.js'

export function PortablePanel({ feature, request }: FeaturePanelProps) {
  const form = feature.form!
  const initial = () => Object.fromEntries(form.fields.map(field =>
    [field.name, field.initial ?? field.choices?.[0] ?? ''])) as Record<string, string>
  const [fields, setFields] = useState(initial)
  const [result, setResult] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')
  const output = useRef<HTMLTextAreaElement>(null)
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])

  async function run() {
    if (running.current) return
    const controller = new AbortController()
    running.current = controller
    setError('')
    setBusy(true)
    setCopied('')
    setResult(undefined)
    try {
      const reply = await request<{ text: string }>('run', { fields }, controller.signal)
      if (!controller.signal.aborted) setResult(reply.text)
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '运行失败。')
    } finally {
      if (running.current === controller) {
        running.current = null
        setBusy(false)
      }
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(result ?? '')
      setCopied('已复制')
    } catch {
      output.current?.select()
      setCopied('请手动复制')
    }
  }

  return <form className="sw-module-form" onSubmit={event => { event.preventDefault(); void run() }}>
    {form.fields.map(field => {
      const shared = {
        name: field.name, required: field.required, disabled: busy,
        value: fields[field.name],
        onChange(event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) {
          setFields({ ...fields, [field.name]: event.currentTarget.value })
          setError('')
          setCopied('')
          setResult(undefined)
        },
      }
      return <label key={field.name}>
        <span>{field.label}{field.required && <span className="sw-center-meta"> · 必填</span>}</span>
        {field.type === 'select'
          ? <select {...shared}>{field.choices?.map(choice => <option key={choice}>{choice}</option>)}</select>
          : field.type === 'textarea'
            ? <textarea {...shared} placeholder={field.placeholder} rows={6} maxLength={65536} />
            : <input {...shared} type="text" placeholder={field.placeholder} maxLength={65536} />}
      </label>
    })}
    <div className="sw-center-actions">
      <button type="submit" className="sw-center-action sw-center-primary" disabled={busy}>{busy ? '处理中…' : form.action}</button>
      <button type="button" className="sw-center-back" onClick={() => {
        if (busy) { running.current?.abort(); return }
        setFields(initial())
        setError('')
        setCopied('')
        setResult(undefined)
      }}>{busy ? '停止' : '重置'}</button>
    </div>
    {error && <div className="sw-center-warning" role="alert">{error}</div>}
    {result !== undefined && <div className="sw-center-output">
      <div className="sw-center-row">
        <strong>处理结果</strong>
        <button type="button" className="sw-center-back" onClick={() => void copy()}>{copied || '复制结果'}</button>
      </div>
      <textarea aria-label="处理结果" ref={output} readOnly rows={6} value={result} />
    </div>}
  </form>
}
