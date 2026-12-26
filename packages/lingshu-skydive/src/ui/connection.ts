import { useCallback, useEffect, useRef, useState } from 'react'
import type { FeaturePanelProps } from 'dsh-swarm/platform'
import { active } from '../types.js'
import type { Reply, Status, View } from '../types.js'

type Data = Record<string, unknown>
export function useSky(request: FeaturePanelProps['request']) {
  const [client] = useState(() => Array.from(crypto.getRandomValues(new Uint32Array(4))).map(v => v.toString(16).padStart(8, '0')).join(''))
  const [info, setInfo] = useState<Status>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [frame, setFrame] = useState<{ version: number; data: string }>()
  const last = useRef<View | undefined>(undefined)
  const live = useRef(true)
  const refresh = useRef<() => void>(() => {})
  const serial = useRef(0)
  const call = useCallback(async <T,>(name: string, data: Data = {}, signal?: AbortSignal) => {
    const reply = await request<Reply<T>>(name, { ...data, client }, signal ?? AbortSignal.timeout(15_000))
    if (reply?.error) throw new Error(reply.error)
    if (reply?.result === undefined) throw new Error('工作区没有返回数据。')
    return reply.result
  }, [client, request])
  const accept = useCallback((view: View, meta?: Status['capabilities']) => {
    if (!live.current || (last.current && view.seq < last.current.seq)) return
    if (last.current?.seq === view.seq && !meta) return
    last.current = view
    setInfo(old => {
      const capabilities = meta ?? old?.capabilities
      if (old?.view.seq === view.seq && old.capabilities.session === capabilities?.session
        && old.capabilities.accessUntil === capabilities?.accessUntil
        && old.capabilities.apps.join() === capabilities?.apps.join()
        && old.capabilities.speech?.id === capabilities?.speech?.id) return old
      return capabilities ? { view, capabilities } : old
    })
  }, [])
  const fail = useCallback((e: unknown) => {
    if (live.current) setError(e instanceof Error && e.name !== 'TimeoutError' ? e.message : '连接超时，请重新检查状态。')
  }, [])
  const action = useCallback(async (method: string, data: Data = {}) => {
    const stamp = ++serial.current
    setError(undefined)
    setBusy(true)
    try {
      const view = await call<View>(method, method === 'stop' ? data : { revision: last.current?.revision ?? 0, ...data })
      accept(view)
      return true
    } catch (err) {
      if (stamp === serial.current) fail(err)
      return false
    } finally {
      if (live.current && stamp === serial.current) { setBusy(false); refresh.current() }
    }
  }, [accept, call, fail])
  const stop = useCallback((pause: boolean) => action('stop', { pause }), [action])

  useEffect(() => {
    live.current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let poll: AbortController | undefined
    let gone = false
    const sync = async () => {
      clearTimeout(timer)
      poll?.abort()
      const current = new AbortController()
      poll = current
      let interval = 5000
      try {
        const since = last.current?.seq
        const { view, capabilities } = await call<Status>('status', { since },
          AbortSignal.any([current.signal, AbortSignal.timeout(6500)]))
        if (!gone && !current.signal.aborted) accept(view, capabilities)
        if (active(view.phase)) interval = view.seq === since ? 220 : 0
      } catch (err) {
        if (!gone && !current.signal.aborted) fail(err)
      }
      if (gone || current.signal.aborted) return
      timer = setTimeout(sync, interval)
    }
    const leave = () => {
      if (last.current && active(last.current.phase)) void call('stop', { pause: true, leave: true }).catch(() => {})
    }
    refresh.current = () => { void sync() }
    void sync()
    window.addEventListener('pagehide', leave)
    return () => {
      live.current = false
      gone = true
      serial.current++
      clearTimeout(timer)
      poll?.abort()
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [call, accept, fail])

  const version = info?.view.imageVersion
  useEffect(() => {
    if (!version) { setFrame(undefined); return }
    const controller = new AbortController()
    call<string>('preview', { version }, controller.signal).then(data => {
      if (!controller.signal.aborted) setFrame({ version, data })
    }, err => { if (!controller.signal.aborted && last.current?.imageVersion === version) fail(err) })
    return () => controller.abort()
  }, [version, call, fail])
  const download = async () => {
    try {
      const { name, text } = await call<{ name: string; text: string }>('download', { revision: last.current?.revision })
      if (!live.current) return
      const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }))
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
    } catch (err) { fail(err) }
  }
  return {
    call, action, stop, busy, info, error, setError, fail, download,
    revision: () => last.current?.revision ?? -1,
    retry: () => { setError(undefined); refresh.current() },
    frame: frame?.version === version ? frame?.data : undefined,
  }
}
export type Connection = ReturnType<typeof useSky>
