import { useEffect, useRef, useState } from 'react'
import type { Capabilities } from '../types.js'
import type { Connection } from './connection.js'

/** DSH speechController accepts canonical mono PCM16 at 16 kHz. No live playback graph. */
export function wav(samples: Float32Array) {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const out = new DataView(bytes.buffer)
  const write = (offset: number, string: string) => bytes.set(new TextEncoder().encode(string), offset)
  write(0, 'RIFF')
  out.setUint32(4, bytes.length - 8, true)
  write(8, 'WAVEfmt ')
  out.setUint32(16, 16, true)
  out.setUint16(20, 1, true)
  out.setUint16(22, 1, true)
  out.setUint32(24, 16000, true)
  out.setUint32(28, 32000, true)
  out.setUint16(32, 2, true)
  out.setUint16(34, 16, true)
  write(36, 'data')
  out.setUint32(40, bytes.length - 44, true)
  samples.forEach((sample, i) => out.setInt16(44 + 2 * i, Math.min(32767, Math.max(-32768, Math.round(sample * 32768))), true))
  return bytes
}

async function encode(blob: Blob) {
  const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer())
  const bytes = wav(audio.getChannelData(0).subarray(0, 16000 * 15))
  let text = ''
  for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096))
  return btoa(text)
}
type Recording = {
  abort: AbortController
  stream?: MediaStream
  recorder?: MediaRecorder
  timer?: ReturnType<typeof setTimeout>
}
function stopMedia(current: Recording) {
  clearTimeout(current.timer)
  if (current.recorder?.state === 'recording') current.recorder.stop()
  current.stream?.getTracks().forEach(track => track.stop())
}

export function Voice({ speech, api, running, text, change, lock }: {
  speech: NonNullable<Capabilities['speech']>; api: Connection; running: boolean
  text: string; change: (text: string) => void; lock: (value: boolean) => void
}) {
  const live = useRef<Recording | undefined>(undefined)
  const [phase, set] = useState<'off' | 'request' | 'record' | 'sending'>('off')
  const cancel = () => {
    const current = live.current
    if (!current) return
    live.current = undefined
    current.abort.abort()
    stopMedia(current)
    lock(false)
    set('off')
  }
  useEffect(() => {
    window.addEventListener('pagehide', cancel)
    return () => { window.removeEventListener('pagehide', cancel); cancel() }
  }, [])
  const begin = async () => {
    const current: Recording = { abort: new AbortController() }
    const { signal } = current.abort
    live.current = current
    lock(true)
    set('request')
    try {
      if (running && !(await api.stop(true))) { cancel(); return }
      signal.throwIfAborted()
      const revision = api.revision()
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false })
      current.stream = stream
      if (signal.aborted) { stopMedia(current); return }
      const recording = current.recorder = new MediaRecorder(stream)
      const parts: Blob[] = []
      recording.ondataavailable = event => { if (event.data.size) parts.push(event.data) }
      recording.onerror = () => { if (!signal.aborted) { cancel(); api.setError('录音失败，请使用文字指令。') } }
      recording.onstop = async () => {
        if (signal.aborted) return
        stopMedia(current)
        if (current.timer) { cancel(); return } // Only a deliberate finish may send audio.
        try {
          const audio = await encode(new Blob(parts, { type: recording.mimeType }))
          signal.throwIfAborted()
          const transcript = await api.call<string>('transcribe', { revision, provider: speech.id, audio },
            AbortSignal.any([signal, AbortSignal.timeout(30000)]))
          if (!signal.aborted && api.revision() === revision) change(text + transcript)
        } catch (error) { if (!signal.aborted) api.fail(error) }
        finally { if (!signal.aborted) cancel() }
      }
      recording.start()
      current.timer = setTimeout(() => {
        cancel()
        api.setError('录音已达到 15 秒上限，本段未发送。')
      }, 15000)
      set('record')
    } catch { if (!signal.aborted) { cancel(); api.setError('未获得麦克风权限或录音不可用，请使用文字指令。') } }
  }
  const finish = () => {
    if (!live.current) return
    set('sending')
    clearTimeout(live.current.timer)
    live.current.timer = undefined
    stopMedia(live.current)
  }
  return <div className="sky-voice">
    <small>{speech.name} · {speech.cloud ? '云端' : '宿主本机'}转写。点击转写才会发送音频，转写后请核对文字。</small>
    <div className="sky-actions">
      {phase === 'off' ? <button type="button" disabled={api.busy} onClick={begin}>开始说话 · 最长 15 秒</button> : <>
        {phase === 'record' ? <button type="button" onClick={finish}>结束并转写</button> :
          <small role="status">{phase === 'sending' ? '正在转写…' : '正在请求麦克风…'}</small>}
        <button type="button" className="sky-danger" onClick={cancel}>取消语音</button>
      </>}
    </div>
  </div>
}
