/**
 * Progress Reel gallery for `dsh-swarm`:
 * - Collects verified `screenshots` across board messages (`#seq`, `agent`, `path`, `caption`)
 * - Filmstrip thumbnails with safe `/api/dsh-swarm/artifact` loading & error fallback
 * - Interactive Before/After drag-handle compare slider (`>= 2` frames)
 * - Keyboard-accessible fullscreen zoom lightbox modal (`Esc`, arrows, `+`/`-`/`0`)
 *
 * Strictly zero runtime dependencies beyond `react` (type-only imports from `../protocol.js`).
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BoardMessage } from '../protocol.js'

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export interface ScreenshotFrame {
  readonly id: string
  readonly seq: number
  readonly agent: string
  readonly path: string
  readonly url: string
  readonly caption: string
  readonly ts: number
}

export interface ScreenshotReelProps {
  readonly sessionId: string
  readonly board: readonly BoardMessage[]
  readonly onJumpSeq?: (seq: number) => void
  readonly className?: string
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ARTIFACT_ROUTE = '/api/dsh-swarm/artifact'

function buildArtifactUrl(sessionId: string, rawPath: string, retrySeed = 0): string {
  const q = new URLSearchParams({ sessionId, path: rawPath })
  if (retrySeed > 0) q.set('r', String(retrySeed))
  return `${ARTIFACT_ROUTE}?${q.toString()}`
}

function shortenPath(p: string): string {
  const normalized = p.replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length <= 2) return p
  return `…/${parts.slice(-2).join('/')}`
}

function formatArtifactErrorText(status: number | undefined): {
  readonly title: string
  readonly hint: string
} {
  if (status === 403) {
    return {
      title: '无权访问该截图路径 (403)',
      hint: '该文件不在当前仓库或 WSL 托管工作树白名单根目录内。',
    }
  }
  if (status === 404) {
    return {
      title: '截图文件不存在或已清理 (404)',
      hint: '工作树可能已被回收，或截图路径已失效。',
    }
  }
  if (status === 401) {
    return {
      title: '鉴权已失效 (401)',
      hint: '请刷新当前会话页面后重试加载截图。',
    }
  }
  if (typeof status === 'number' && status >= 400) {
    return {
      title: `图片预览不可用 (${status})`,
      hint: '服务端拒绝或未能读取该截图文件。',
    }
  }
  return {
    title: '图片预览不可用',
    hint: '未能加载该截图，请确认文件仍存在于工作区或点击重试。',
  }
}

function formatTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return ''
  return new Date(ts).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function extractCaptionForPath(msgText: string, shotPath: string): string {
  // 1. Prefer inline `Screenshot: <path> | <caption>` or `— <caption>`
  const inlineRe = new RegExp(`Screenshot:\\s*${escapeRegExp(shotPath)}\\s*[|\\-—:]\\s*([^\\r\\n]+)`, 'i')
  const match = inlineRe.exec(msgText)
  if (match?.[1]?.trim()) {
    return match[1].trim()
  }

  // 2. Fall back to the first meaningful prose line without Screenshot:/@mentions/[tag]
  const lines = msgText.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || /^Screenshot:/i.test(trimmed)) continue
    const cleaned = trimmed
      .replace(/^(?:@[a-z0-9][a-z0-9_-]{0,23}[\s,;:]*)+/i, '')
      .replace(/^\[(?:done|checkpoint|blocked|stall|claim|decision)\]\s*/i, '')
      .trim()
    if (cleaned) {
      return cleaned.length > 72 ? `${cleaned.slice(0, 71)}…` : cleaned
    }
  }
  return shortenPath(shotPath)
}

function collectFrames(sessionId: string, board: readonly BoardMessage[]): ScreenshotFrame[] {
  const frames: ScreenshotFrame[] = []
  const seen = new Set<string>()
  const sorted = [...board].sort((a, b) => a.seq - b.seq)
  for (const msg of sorted) {
    if (!msg.screenshots || msg.screenshots.length === 0) continue
    for (const rawPath of msg.screenshots) {
      const id = `${msg.seq}::${rawPath}`
      if (seen.has(id)) continue
      seen.add(id)
      frames.push({
        id,
        seq: msg.seq,
        agent: msg.author,
        path: rawPath,
        url: buildArtifactUrl(sessionId, rawPath),
        caption: extractCaptionForPath(msg.text, rawPath),
        ts: msg.ts,
      })
    }
  }
  return frames
}

// ---------------------------------------------------------------------------
// Inline Icons
// ---------------------------------------------------------------------------

function CameraIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h3l2-2h6l2 2h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  )
}

function ExpandIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="15 3 21 3 21 9" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="21" y1="3" x2="14" y2="10" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  )
}

function BrokenImageIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m3 16 5-5 4 4 3-3 6 6" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// Main Component: ScreenshotReel
// ---------------------------------------------------------------------------

export function ScreenshotReel({ sessionId, board, onJumpSeq, className }: ScreenshotReelProps) {
  const frames = useMemo(() => collectFrames(sessionId, board), [sessionId, board])

  const [mode, setMode] = useState<'single' | 'compare'>('single')
  const [activeIdx, setActiveIdx] = useState<number>(0)
  const [beforeIdx, setBeforeIdx] = useState<number>(0)
  const [afterIdx, setAfterIdx] = useState<number>(0)
  const [splitPct, setSplitPct] = useState<number>(50)
  const [lightboxOpen, setLightboxOpen] = useState<boolean>(false)
  const [zoomed, setZoomed] = useState<boolean>(false)
  const [failedMap, setFailedMap] = useState<Readonly<Record<string, boolean>>>({})
  const [errorStatusMap, setErrorStatusMap] = useState<Readonly<Record<string, number>>>({})
  const [retryMap, setRetryMap] = useState<Readonly<Record<string, number>>>({})

  const stageRef = useRef<HTMLDivElement | null>(null)
  const zoomBtnRef = useRef<HTMLButtonElement | null>(null)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const draggingRef = useRef<boolean>(false)
  const focusTimerRef = useRef<number | null>(null)
  const probeControllersRef = useRef<Map<string, AbortController>>(new Map())

  const abortAllProbes = () => {
    for (const ctrl of probeControllersRef.current.values()) ctrl.abort()
    probeControllersRef.current.clear()
  }

  useEffect(() => () => {
    abortAllProbes()
    if (focusTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(focusTimerRef.current)
      focusTimerRef.current = null
    }
  }, [])

  // Reset all view/failure state when switching sessions so stale flags never bleed
  useEffect(() => {
    abortAllProbes()
    setMode('single')
    setActiveIdx(0)
    setBeforeIdx(0)
    setAfterIdx(0)
    setSplitPct(50)
    setLightboxOpen(false)
    setZoomed(false)
    setFailedMap({})
    setErrorStatusMap({})
    setRetryMap({})
    draggingRef.current = false
  }, [sessionId])

  // Keep indices strictly in bounds as frames arrive
  useEffect(() => {
    if (frames.length === 0) {
      setActiveIdx(0)
      setBeforeIdx(0)
      setAfterIdx(0)
      setMode('single')
      setLightboxOpen(false)
      return
    }
    setActiveIdx((curr) => (curr >= frames.length ? frames.length - 1 : curr))
    setBeforeIdx((curr) => (curr >= frames.length ? 0 : curr))
    setAfterIdx((curr) => {
      if (curr === 0 && frames.length >= 2) return frames.length - 1
      return curr >= frames.length ? frames.length - 1 : curr
    })
  }, [frames.length])

  const closeLightbox = () => {
    setLightboxOpen(false)
    setZoomed(false)
    if (typeof window !== 'undefined') {
      if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current)
      focusTimerRef.current = window.setTimeout(() => {
        focusTimerRef.current = null
        zoomBtnRef.current?.focus()
      }, 0)
    }
  }

  // Move keyboard focus to Close button when lightbox opens
  useEffect(() => {
    if (!lightboxOpen) return undefined
    closeBtnRef.current?.focus()
    return undefined
  }, [lightboxOpen])

  // Lightbox keyboard controls (Escape, ArrowLeft/Right, +/-/0)
  useEffect(() => {
    if (!lightboxOpen || typeof window === 'undefined') return undefined
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeLightbox()
      } else if (e.key === 'ArrowLeft') {
        setActiveIdx((curr) => Math.max(0, curr - 1))
        setZoomed(false)
      } else if (e.key === 'ArrowRight') {
        setActiveIdx((curr) => Math.min(frames.length - 1, curr + 1))
        setZoomed(false)
      } else if (e.key === '+' || e.key === '=') {
        setZoomed(true)
      } else if (e.key === '-' || e.key === '0') {
        setZoomed(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lightboxOpen, frames.length])

  const frameUrl = (frame: ScreenshotFrame): string => {
    const retry = retryMap[frame.id] ?? 0
    return retry > 0 ? buildArtifactUrl(sessionId, frame.path, retry) : frame.url
  }

  const probeFailureStatus = (frame: ScreenshotFrame) => {
    if (typeof fetch !== 'function' || typeof AbortController !== 'function') return
    if (probeControllersRef.current.has(frame.id)) return
    const ctrl = new AbortController()
    probeControllersRef.current.set(frame.id, ctrl)
    const url = frameUrl(frame)
    void fetch(url, { method: 'HEAD', credentials: 'same-origin', signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted) return
        if (res.status === 405) {
          return fetch(url, { method: 'GET', credentials: 'same-origin', signal: ctrl.signal }).then((getRes) => {
            if (ctrl.signal.aborted) return
            if (!getRes.ok) {
              setErrorStatusMap((prev) => ({ ...prev, [frame.id]: getRes.status }))
            }
          })
        }
        if (!res.ok) {
          setErrorStatusMap((prev) => ({ ...prev, [frame.id]: res.status }))
        }
        return undefined
      })
      .catch(() => {
        // Ignore network/abort errors; keep clean default fallback message
      })
      .finally(() => {
        if (probeControllersRef.current.get(frame.id) === ctrl) {
          probeControllersRef.current.delete(frame.id)
        }
      })
  }

  const markFailed = (frame: ScreenshotFrame) => {
    setFailedMap((prev) => (prev[frame.id] ? prev : { ...prev, [frame.id]: true }))
    probeFailureStatus(frame)
  }

  const retryFrame = (id: string) => {
    const prevCtrl = probeControllersRef.current.get(id)
    if (prevCtrl) {
      prevCtrl.abort()
      probeControllersRef.current.delete(id)
    }
    setFailedMap((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setErrorStatusMap((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setRetryMap((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }))
  }

  const updateSplitFromClientX = (clientX: number) => {
    const el = stageRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100))
    setSplitPct(Math.round(pct * 10) / 10)
  }

  if (frames.length === 0) {
    return (
      <section className={`sw-reel-root sw-reel sw-scope ${className ?? ''}`.trim()} aria-label="验证截图回放">
        <div className="sw-reel-head">
          <span className="sw-reel-title"><CameraIcon />验证截图</span>
          <span className="sw-hv-card-count">0 张</span>
        </div>
        <div className="sw-hv-empty">
          <CameraIcon />
          <strong>暂无验证截图</strong>
          <span>成员在消息板附上 <code>Screenshot: 路径 | 说明</code> 后，此处会自动汇集缩略图与前后对比滑块。</span>
        </div>
      </section>
    )
  }

  const activeFrame = frames[activeIdx] ?? frames[0]
  const beforeFrame = frames[beforeIdx] ?? frames[0]
  const afterFrame = frames[afterIdx] ?? frames[frames.length - 1]
  const canCompare = frames.length >= 2

  return (
    <section className={`sw-reel-root sw-reel sw-scope ${className ?? ''}`.trim()} aria-label="验证截图进度胶片">
      <div className="sw-reel-head">
        <span className="sw-reel-title">
          <CameraIcon />
          验证截图
          <span className="sw-hv-card-count">{frames.length} 张</span>
        </span>
        {canCompare && (
          <div className="sw-hv-seg" role="group" aria-label="预览模式切换">
            <button
              type="button"
              className="sw-hv-seg-btn"
              aria-pressed={mode === 'single'}
              onClick={() => setMode('single')}
            >
              单帧
            </button>
            <button
              type="button"
              className="sw-hv-seg-btn"
              aria-pressed={mode === 'compare'}
              onClick={() => setMode('compare')}
            >
              前后对比
            </button>
          </div>
        )}
      </div>

      <div className="sw-reel-body">
        {/* Before/After frame selectors */}
        {mode === 'compare' && canCompare && (
          <div className="sw-reel-compare-bar">
            <span className="sw-hv-badge">A 前</span>
            <select
              className="sw-reel-select"
              aria-label="选择对比前截图"
              value={beforeIdx}
              onChange={(e) => setBeforeIdx(Number.parseInt(e.target.value, 10))}
            >
              {frames.map((f, i) => (
                <option key={f.id} value={i}>
                  #{f.seq} · {f.agent} · {shortenPath(f.path)}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="sw-hv-btn sw-hv-btn-icon"
              title="交换前后截图"
              aria-label="交换前后截图"
              onClick={() => {
                setBeforeIdx(afterIdx)
                setAfterIdx(beforeIdx)
              }}
            >
              ⇄
            </button>
            <span className="sw-hv-badge sw-hv-badge-accent">B 后</span>
            <select
              className="sw-reel-select"
              aria-label="选择对比后截图"
              value={afterIdx}
              onChange={(e) => setAfterIdx(Number.parseInt(e.target.value, 10))}
            >
              {frames.map((f, i) => (
                <option key={f.id} value={i}>
                  #{f.seq} · {f.agent} · {shortenPath(f.path)}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Main stage */}
        {mode === 'compare' && canCompare ? (
          <div
            ref={stageRef}
            className="sw-reel-stage"
            onPointerDown={(e) => {
              draggingRef.current = true
              e.currentTarget.setPointerCapture?.(e.pointerId)
              updateSplitFromClientX(e.clientX)
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current) return
              updateSplitFromClientX(e.clientX)
            }}
            onPointerUp={() => { draggingRef.current = false }}
            onPointerCancel={() => { draggingRef.current = false }}
            onLostPointerCapture={() => { draggingRef.current = false }}
          >
            {/* Base layer: B (After) */}
            {failedMap[afterFrame.id] ? (() => {
              const errInfo = formatArtifactErrorText(errorStatusMap[afterFrame.id])
              return (
                <div className="sw-reel-fallback">
                  <BrokenImageIcon />
                  <strong>B 帧 · {errInfo.title}</strong>
                  <span className="sw-reel-fallback-hint">{errInfo.hint}</span>
                  <span className="sw-hv-mono" title={afterFrame.path}>{shortenPath(afterFrame.path)}</span>
                </div>
              )
            })() : (
              <img
                className="sw-reel-img"
                src={frameUrl(afterFrame)}
                alt={`对比后 #${afterFrame.seq} ${afterFrame.caption}`}
                draggable={false}
                onError={() => markFailed(afterFrame)}
              />
            )}

            {/* Clipped top layer: A (Before) */}
            <div
              className="sw-reel-compare-layer"
              style={{ clipPath: `inset(0 ${(100 - splitPct).toFixed(2)}% 0 0)` }}
            >
              {failedMap[beforeFrame.id] ? (() => {
                const errInfo = formatArtifactErrorText(errorStatusMap[beforeFrame.id])
                return (
                  <div className="sw-reel-fallback">
                    <BrokenImageIcon />
                    <strong>A 帧 · {errInfo.title}</strong>
                    <span className="sw-reel-fallback-hint">{errInfo.hint}</span>
                    <span className="sw-hv-mono" title={beforeFrame.path}>{shortenPath(beforeFrame.path)}</span>
                  </div>
                )
              })() : (
                <img
                  className="sw-reel-img"
                  src={frameUrl(beforeFrame)}
                  alt={`对比前 #${beforeFrame.seq} ${beforeFrame.caption}`}
                  draggable={false}
                  onError={() => markFailed(beforeFrame)}
                />
              )}
            </div>

            <div className="sw-reel-compare-divider" style={{ left: `${splitPct}%` }}>
              <span className="sw-reel-compare-knob" aria-hidden="true">⇄</span>
            </div>

            <input
              type="range"
              className="sw-reel-compare-range"
              min={0}
              max={100}
              step={1}
              value={Math.round(splitPct)}
              aria-label="前后截图对比滑块"
              onChange={(e) => setSplitPct(Number.parseInt(e.target.value, 10))}
            />

            <span className="sw-reel-tag sw-reel-tag-left">
              A · #{beforeFrame.seq}
              {failedMap[beforeFrame.id] && (
                <button
                  type="button"
                  className="sw-reel-tag-retry"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => retryFrame(beforeFrame.id)}
                >
                  重试
                </button>
              )}
            </span>
            <span className="sw-reel-tag sw-reel-tag-right">
              B · #{afterFrame.seq}
              {failedMap[afterFrame.id] && (
                <button
                  type="button"
                  className="sw-reel-tag-retry"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => retryFrame(afterFrame.id)}
                >
                  重试
                </button>
              )}
            </span>
          </div>
        ) : (
          <div className="sw-reel-stage">
            {failedMap[activeFrame.id] ? (() => {
              const errInfo = formatArtifactErrorText(errorStatusMap[activeFrame.id])
              return (
                <div className="sw-reel-fallback">
                  <BrokenImageIcon />
                  <strong>{errInfo.title}</strong>
                  <span className="sw-reel-fallback-hint">{errInfo.hint}</span>
                  <span className="sw-hv-mono" title={activeFrame.path}>{shortenPath(activeFrame.path)}</span>
                  <button type="button" className="sw-hv-btn" onClick={() => retryFrame(activeFrame.id)}>重试加载</button>
                </div>
              )
            })() : (
              <img
                className="sw-reel-img sw-reel-img-single"
                src={frameUrl(activeFrame)}
                alt={`#${activeFrame.seq} ${activeFrame.caption}`}
                loading="lazy"
                onClick={() => setLightboxOpen(true)}
                onError={() => markFailed(activeFrame)}
              />
            )}

            <button
              type="button"
              className="sw-reel-tag sw-reel-tag-left"
              style={{ cursor: onJumpSeq ? 'pointer' : 'default' }}
              title={`跳转到消息 #${activeFrame.seq}`}
              onClick={() => onJumpSeq?.(activeFrame.seq)}
            >
              {activeIdx === frames.length - 1 ? `最新 · #${activeFrame.seq}` : `${activeIdx + 1} / ${frames.length} · #${activeFrame.seq}`}
            </button>

            {frames.length > 1 && (
              <>
                <button
                  type="button"
                  className="sw-reel-nav sw-reel-nav-prev"
                  aria-label="上一张截图"
                  disabled={activeIdx <= 0}
                  onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="sw-reel-nav sw-reel-nav-next"
                  aria-label="下一张截图"
                  disabled={activeIdx >= frames.length - 1}
                  onClick={() => setActiveIdx((i) => Math.min(frames.length - 1, i + 1))}
                >
                  ›
                </button>
              </>
            )}

            {!failedMap[activeFrame.id] && (
              <button
                ref={zoomBtnRef}
                type="button"
                className="sw-reel-zoom-btn"
                title="全屏放大预览"
                aria-label="全屏放大预览"
                onClick={() => setLightboxOpen(true)}
              >
                <ExpandIcon />
              </button>
            )}
          </div>
        )}

        {/* Caption & metadata bar (Antigravity o2-reel minimal caption + timeline track) */}
        <div className="sw-reel-caption-bar">
          <div className="sw-reel-caption-main">
            <p className="sw-reel-caption">
              {mode === 'compare' && canCompare
                ? `对比 #${beforeFrame.seq}（${beforeFrame.caption}） → #${afterFrame.seq}（${afterFrame.caption}）`
                : activeFrame.caption}
            </p>
            <div className="sw-reel-meta">
              {mode === 'single' && (
                <>
                  <span>@{activeFrame.agent}</span>
                  <span>·</span>
                  <span className="sw-hv-mono" title={activeFrame.path}>{shortenPath(activeFrame.path)}</span>
                  {activeFrame.ts > 0 && <span>· {formatTime(activeFrame.ts)}</span>}
                </>
              )}
              {mode === 'compare' && canCompare && (
                <span>拖动滑块或使用左右方向键对比 UI 差异（{Math.round(splitPct)}%）</span>
              )}
            </div>
          </div>
          {mode === 'single' && onJumpSeq && (
            <button
              type="button"
              className="sw-hv-btn sw-hv-btn-accent"
              onClick={() => onJumpSeq(activeFrame.seq)}
            >
              定位 #{activeFrame.seq}
            </button>
          )}
        </div>

        {/* Antigravity o2-rtrack dot-notched scrubber timeline */}
        {frames.length > 1 && mode === 'single' && (
          <div className="sw-reel-track">
            {frames.map((frame, k) => (
              <i
                key={`dot-${frame.id}`}
                className={k === activeIdx ? 'sw-reel-track-dot-on' : undefined}
                style={{ left: `${((k / (frames.length - 1)) * 100).toFixed(2)}%` }}
                aria-hidden="true"
              />
            ))}
            <input
              type="range"
              className="sw-reel-scrub"
              min={0}
              max={frames.length - 1}
              step={1}
              value={activeIdx}
              aria-label="拖动浏览截图进度"
              onChange={(e) => setActiveIdx(Number.parseInt(e.target.value, 10))}
            />
          </div>
        )}

        {/* Filmstrip thumbnails */}
        <div className="sw-reel-strip" role="list" aria-label="截图胶片缩略图">
          {frames.map((frame, i) => {
            const isCurrent = mode === 'single' ? i === activeIdx : (i === beforeIdx || i === afterIdx)
            return (
              <button
                key={frame.id}
                type="button"
                role="listitem"
                className="sw-reel-thumb"
                aria-current={isCurrent ? 'true' : undefined}
                title={`#${frame.seq} ${frame.agent} — ${frame.caption}`}
                onClick={() => {
                  if (mode === 'compare') {
                    setAfterIdx(i)
                  } else {
                    setActiveIdx(i)
                  }
                }}
              >
                {failedMap[frame.id] ? (
                  <span className="sw-reel-thumb-fallback"><BrokenImageIcon /></span>
                ) : (
                  <img
                    className="sw-reel-thumb-img"
                    src={frameUrl(frame)}
                    alt={`缩略图 #${frame.seq}`}
                    loading="lazy"
                    onError={() => markFailed(frame)}
                  />
                )}
                <span className="sw-reel-thumb-seq">
                  {mode === 'compare' && i === beforeIdx ? 'A ' : ''}
                  {mode === 'compare' && i === afterIdx ? 'B ' : ''}
                  #{frame.seq}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Fullscreen Zoom Lightbox Modal (portaled to document.body to avoid sidebar clipping) */}
      {lightboxOpen && (() => {
        const lightboxNode = (
          <div
            className="sw-reel-lightbox sw-scope"
            role="dialog"
            aria-modal="true"
            aria-label="截图全屏放大预览"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                closeLightbox()
              }
            }}
          >
            <div className="sw-reel-lightbox-head">
              <span className="sw-hv-badge sw-hv-mono">#{activeFrame.seq}</span>
              <strong className="sw-hv-mono">{activeFrame.agent}</strong>
              <span className="sw-reel-lightbox-counter">{activeIdx + 1} / {frames.length}</span>
              <span className="sw-reel-lightbox-spacer" />
              <button
                type="button"
                className="sw-hv-btn"
                onClick={() => setZoomed((z) => !z)}
              >
                {zoomed ? '适应窗口 (0)' : '原尺寸放大 (+)'}
              </button>
              {onJumpSeq && (
                <button
                  type="button"
                  className="sw-hv-btn"
                  onClick={() => {
                    setLightboxOpen(false)
                    setZoomed(false)
                    onJumpSeq(activeFrame.seq)
                  }}
                >
                  跳转消息 #{activeFrame.seq}
                </button>
              )}
              <button
                ref={closeBtnRef}
                type="button"
                className="sw-hv-btn"
                aria-label="关闭放大预览"
                onClick={closeLightbox}
              >
                关闭 (Esc)
              </button>
            </div>

            <div className="sw-reel-lightbox-stage">
              <div className={`sw-reel-lightbox-scroll ${zoomed ? 'sw-reel-lightbox-scroll-zoom' : 'sw-reel-lightbox-scroll-fit'}`}>
                {failedMap[activeFrame.id] ? (() => {
                  const errInfo = formatArtifactErrorText(errorStatusMap[activeFrame.id])
                  return (
                    <div className="sw-reel-fallback">
                      <BrokenImageIcon />
                      <strong>{errInfo.title}</strong>
                      <span className="sw-reel-fallback-hint">{errInfo.hint}</span>
                      <span className="sw-hv-mono">{activeFrame.path}</span>
                      <button type="button" className="sw-hv-btn" onClick={() => retryFrame(activeFrame.id)}>重试加载</button>
                    </div>
                  )
                })() : (
                  <img
                    className={`sw-reel-lightbox-img ${zoomed ? 'sw-reel-lightbox-img-zoom' : ''}`}
                    src={frameUrl(activeFrame)}
                    alt={`放大预览 #${activeFrame.seq} ${activeFrame.caption}`}
                    onClick={() => setZoomed((z) => !z)}
                    onError={() => markFailed(activeFrame)}
                  />
                )}
              </div>

              {frames.length > 1 && (
                <>
                  <button
                    type="button"
                    className="sw-reel-nav sw-reel-nav-prev"
                    aria-label="上一张"
                    disabled={activeIdx <= 0}
                    onClick={() => { setActiveIdx((i) => Math.max(0, i - 1)); setZoomed(false) }}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="sw-reel-nav sw-reel-nav-next"
                    aria-label="下一张"
                    disabled={activeIdx >= frames.length - 1}
                    onClick={() => { setActiveIdx((i) => Math.min(frames.length - 1, i + 1)); setZoomed(false) }}
                  >
                    ›
                  </button>
                </>
              )}
            </div>

            <div className="sw-reel-lightbox-foot">
              <p className="sw-reel-lightbox-cap">{activeFrame.caption}</p>
              <span className="sw-reel-lightbox-meta" title={activeFrame.path}>{activeFrame.path}</span>
              {frames.length > 1 && (
                <div className="sw-reel-strip" aria-label="切换截图">
                  {frames.map((frame, i) => (
                    <button
                      key={frame.id}
                      type="button"
                      className="sw-reel-thumb"
                      aria-current={i === activeIdx ? 'true' : undefined}
                      onClick={() => { setActiveIdx(i); setZoomed(false) }}
                    >
                      {failedMap[frame.id] ? (
                        <span className="sw-reel-thumb-fallback"><BrokenImageIcon /></span>
                      ) : (
                        <img className="sw-reel-thumb-img" src={frameUrl(frame)} alt={`#${frame.seq}`} />
                      )}
                      <span className="sw-reel-thumb-seq">
                        {mode === 'compare' && i === beforeIdx ? 'A ' : ''}
                        {mode === 'compare' && i === afterIdx ? 'B ' : ''}
                        #{frame.seq}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )
        return typeof document !== 'undefined' ? createPortal(lightboxNode, document.body) : lightboxNode
      })()}
    </section>
  )
}
