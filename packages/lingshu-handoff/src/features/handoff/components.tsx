import {
  Fragment, useEffect, useId, useRef, useState, type KeyboardEvent,
} from 'react'
import type { AwaitingHumanState, ShadowVerifyStatus, TaskStatus } from '../../protocol.js'
import { getBeeTileStyle, PixelBee } from '../../ui/HiveDagView.js'
import { resolveApprovalExpiresAtMs } from './telemetry.js'

// ---------------------------------------------------------------------------
// Antigravity-Native Lightweight Inline SVG Icons & Pixel-Bee Primitives
// ---------------------------------------------------------------------------

export function SwarmIcon({ size = 16, className }: { readonly size?: number; readonly className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polygon points="12 2 16 4.3 16 8.9 12 11.2 8 8.9 8 4.3 12 2" />
      <polygon points="6.5 11.8 10.5 14.1 10.5 18.7 6.5 21 2.5 18.7 2.5 14.1 6.5 11.8" />
      <polygon points="17.5 11.8 21.5 14.1 21.5 18.7 17.5 21 13.5 18.7 13.5 14.1 17.5 11.8" />
    </svg>
  )
}

export function ChevronIcon({ open }: { readonly open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {open ? <polyline points="6 9 12 15 18 9" /> : <polyline points="9 18 15 12 9 6" />}
    </svg>
  )
}

export function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  )
}

export function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  )
}

export function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  )
}

export function ActivityPulseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
    </svg>
  )
}

export function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <line x1="20" y1="20" x2="16.2" y2="16.2" />
    </svg>
  )
}

/** Antigravity multi-segment `18×18` SVG progress donut ring (done green / active blue / blocked gold). */
export function ProgressRing({
  done,
  inProgress,
  blocked,
  total,
}: {
  readonly done: number
  readonly inProgress: number
  readonly blocked: number
  readonly total: number
}) {
  const r = 7
  const c = 2 * Math.PI * r
  if (total <= 0) {
    return (
      <svg className="sw-progress-ring" width={18} height={18} viewBox="0 0 18 18" aria-hidden="true">
        <circle cx={9} cy={9} r={r} fill="none" stroke="var(--sw-line)" strokeWidth={2.2} />
      </svg>
    )
  }
  const doneLen = (done / total) * c
  const activeLen = (inProgress / total) * c
  const blockedLen = (blocked / total) * c
  return (
    <svg className="sw-progress-ring" width={18} height={18} viewBox="0 0 18 18" aria-hidden="true">
      <circle cx={9} cy={9} r={r} fill="none" stroke="var(--sw-line)" strokeWidth={2.2} />
      {doneLen > 0 && (
        <circle
          cx={9}
          cy={9}
          r={r}
          fill="none"
          stroke="var(--sw-ag-ok)"
          strokeWidth={2.2}
          strokeDasharray={`${doneLen} ${c}`}
          strokeDashoffset={0}
          transform="rotate(-90 9 9)"
        />
      )}
      {activeLen > 0 && (
        <circle
          cx={9}
          cy={9}
          r={r}
          fill="none"
          stroke="var(--sw-ag-info)"
          strokeWidth={2.2}
          strokeDasharray={`${activeLen} ${c}`}
          strokeDashoffset={-doneLen}
          transform="rotate(-90 9 9)"
        />
      )}
      {blockedLen > 0 && (
        <circle
          cx={9}
          cy={9}
          r={r}
          fill="none"
          stroke="var(--sw-ag-warn)"
          strokeWidth={2.2}
          strokeDasharray={`${blockedLen} ${c}`}
          strokeDashoffset={-(doneLen + activeLen)}
          transform="rotate(-90 9 9)"
        />
      )}
    </svg>
  )
}

/** Antigravity `14×14` circular task status indicator (`.o2-ti`). */
export function TaskStateGlyph({ status }: { readonly status: TaskStatus }) {
  if (status === 'done') {
    return (
      <svg className="sw-ti sw-ti-done" width={14} height={14} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx={8} cy={8} r={6.5} fill="var(--sw-ag-ok)" />
        <polyline points="4.8 8.2 7.1 10.5 11.4 5.8" fill="none" stroke="#ffffff" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  if (status === 'in_progress') {
    return (
      <svg className="sw-ti sw-ti-running" width={14} height={14} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx={8} cy={8} r={6} fill="none" stroke="var(--sw-line)" strokeWidth={1.7} />
        <path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="var(--sw-ag-info)" strokeWidth={1.8} strokeLinecap="round" />
      </svg>
    )
  }
  if (status === 'verifying') {
    return (
      <svg className="sw-ti sw-ti-verifying" width={14} height={14} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx={8} cy={8} r={6} fill="var(--sw-boost-soft)" stroke="var(--sw-boost)" strokeWidth={1.6} />
        <circle cx={8} cy={8} r={2} fill="var(--sw-boost)" />
      </svg>
    )
  }
  if (status === 'blocked') {
    return (
      <svg className="sw-ti sw-ti-blocked" width={14} height={14} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx={8} cy={8} r={6.2} fill="var(--sw-warn-soft)" stroke="var(--sw-ag-warn)" strokeWidth={1.6} />
        <line x1={8} y1={4.6} x2={8} y2={8.7} stroke="var(--sw-ag-warn)" strokeWidth={1.6} strokeLinecap="round" />
        <circle cx={8} cy={11.3} r={0.95} fill="var(--sw-ag-warn)" />
      </svg>
    )
  }
  return (
    <svg className="sw-ti sw-ti-pending" width={14} height={14} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx={8} cy={8} r={5.8} fill="none" stroke="var(--sw-fg-faint)" strokeWidth={1.4} strokeDasharray="2.6 2.2" />
    </svg>
  )
}

/** Antigravity `onboardView` pixel-bee hero illustration (Queen delegating via golden dashed arcs to 3 worker bees). */
export function OnboardHiveIllustration() {
  return (
    <div className="sw-onboard-stage" aria-hidden="true">
      <svg className="sw-onboard-arcs" viewBox="0 0 260 96" fill="none">
        <path d="M74 48 C118 22, 146 18, 190 22" stroke="var(--sw-queen-crown)" strokeWidth={1.5} strokeDasharray="4 4" opacity={0.85} />
        <path d="M74 48 C122 48, 144 48, 190 48" stroke="var(--sw-queen-crown)" strokeWidth={1.5} strokeDasharray="4 4" opacity={0.75} />
        <path d="M74 48 C118 74, 146 78, 190 74" stroke="var(--sw-queen-crown)" strokeWidth={1.5} strokeDasharray="4 4" opacity={0.85} />
      </svg>
      <div className="sw-onboard-queen sw-bee-tile sw-bee-tile-md sw-bee-tile-queen">
        <PixelBee name="coordinator" isQueen state="working" scale={2} />
      </div>
      <div className="sw-onboard-workers">
        <div className="sw-onboard-worker sw-bee-tile sw-bee-tile-sm" style={getBeeTileStyle('worker-api', false)}>
          <PixelBee name="worker-api" state="working" scale={1} bobbing />
        </div>
        <div className="sw-onboard-worker sw-onboard-worker-mid sw-bee-tile sw-bee-tile-sm" style={getBeeTileStyle('worker-ui', false)}>
          <PixelBee name="worker-ui" state="waiting" scale={1} bobbing />
        </div>
        <div className="sw-onboard-worker sw-bee-tile sw-bee-tile-sm" style={getBeeTileStyle('verifier', false)}>
          <PixelBee name="verifier" state="working" scale={1} bobbing />
        </div>
      </div>
    </div>
  )
}


// ---------------------------------------------------------------------------
// Shadow Verification & Human Attention Banners
// ---------------------------------------------------------------------------

export function ShadowVerifyStrip({ status }: { readonly status: ShadowVerifyStatus }) {
  const [tailOpen, setTailOpen] = useState<boolean>(status.phase === 'failed')
  useEffect(() => {
    if (status.phase === 'failed') setTailOpen(true)
  }, [status.phase])
  const isRunning = status.phase === 'applying' || status.phase === 'verifying'
  const label =
    status.phase === 'applying'
      ? `正在同步影子集成树（@${status.member}）`
      : status.phase === 'verifying'
        ? `影子集成验证中（@${status.member}）`
        : status.phase === 'passed'
          ? `影子验证通过，已合入 @${status.member}`
          : `影子验证未通过（@${status.member} · 主树完好）`

  const barClass = isRunning
    ? 'sw-verify-strip sw-verify-strip-running sw-verify-bar-active'
    : status.phase === 'passed'
      ? 'sw-verify-strip sw-verify-strip-ok'
      : 'sw-verify-strip sw-verify-strip-failed'

  return (
    <div className={barClass} role={status.phase === 'failed' ? 'alert' : 'status'}>
      <div className="sw-verify-head">
        <span className="sw-verify-label">{label}</span>
        {status.command && <code className="sw-code-ref">{status.command}</code>}
        {status.tailLines && status.tailLines.length > 0 && (
          <button
            type="button"
            className="sw-verify-toggle"
            aria-expanded={tailOpen}
            onClick={() => setTailOpen((v) => !v)}
          >
            {tailOpen ? '收起日志' : '查看日志'}
          </button>
        )}
      </div>
      {status.summary && <div className="sw-verify-summary">{status.summary}</div>}
      {tailOpen && status.tailLines && status.tailLines.length > 0 && (
        <pre className="sw-verify-tail">{status.tailLines.join('\n')}</pre>
      )}
    </div>
  )
}

export function AttentionBanner({
  attention,
  nowMs,
  busy,
  onFocusQuestion,
  onResolveApproval,
}: {
  readonly attention: AwaitingHumanState
  readonly nowMs: number
  readonly busy: boolean
  readonly onFocusQuestion: () => void
  readonly onResolveApproval: (approvalId: string, decision: 'allow' | 'deny') => void
}) {
  const expiresAtMs = attention.kind === 'approval' ? resolveApprovalExpiresAtMs(attention) : null
  const remainingSec = expiresAtMs !== null
    ? Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000))
    : null

  return (
    <div className="sw-attention-banner" role="alert">
      <span className="sw-dot sw-dot-attention" aria-hidden="true" />
      <div className="sw-attention-copy">
        <strong>
          {attention.kind === 'approval' ? '成员请求操作审批' : '需求待确认（主对话）'}
          {attention.member ? ` · @${attention.member}` : ''}
        </strong>
        {attention.summary && <span className="sw-attention-summary">{attention.summary}</span>}
      </div>
      <div className="sw-attention-actions">
        {attention.kind === 'question' ? (
          <button type="button" className="sw-btn-outline" onClick={onFocusQuestion}>
            定位到提问
          </button>
        ) : (
          <>
            {remainingSec !== null && (
              <span className="sw-pill sw-pill-attention">{remainingSec}s 后自动拒绝</span>
            )}
            {attention.id && (
              <>
                <button
                  type="button"
                  className="sw-btn-primary"
                  disabled={busy}
                  onClick={() => onResolveApproval(attention.id!, 'allow')}
                >
                  允许一次
                </button>
                <button
                  type="button"
                  className="sw-btn-danger"
                  disabled={busy}
                  onClick={() => onResolveApproval(attention.id!, 'deny')}
                >
                  拒绝
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Accessible Progressive-Disclosure Overflow Menu (reuses `tokens.css` `.sw-menu-*`)
// ---------------------------------------------------------------------------

export interface OverflowMenuItem {
  readonly id: string
  readonly label: string
  readonly variant?: 'default' | 'boost' | 'unland' | 'danger'
  readonly disabled?: boolean
  readonly separatorBefore?: boolean
  readonly onSelect: () => void
}

export function OverflowMenu({
  ariaLabel,
  open,
  onOpenChange,
  items,
  end = false,
  align = 'right',
  up = false,
}: {
  readonly ariaLabel: string
  readonly open: boolean
  readonly onOpenChange: (next: boolean) => void
  readonly items: readonly OverflowMenuItem[]
  readonly end?: boolean
  readonly align?: 'left' | 'right'
  readonly up?: boolean
}) {
  const menuId = useId()
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined
    const firstItem = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
    firstItem?.focus()

    const handleOutside = (ev: Event) => {
      const target = ev.target as Node | null
      if (target && wrapRef.current?.contains(target)) return
      onOpenChange(false)
    }
    document.addEventListener('pointerdown', handleOutside, true)
    document.addEventListener('mousedown', handleOutside, true)
    return () => {
      document.removeEventListener('pointerdown', handleOutside, true)
      document.removeEventListener('mousedown', handleOutside, true)
    }
  }, [open, onOpenChange])

  if (items.length === 0) return null

  const handleMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onOpenChange(false)
      triggerRef.current?.focus()
      return
    }
    if (e.key === 'Tab') {
      onOpenChange(false)
      return
    }
    const buttons = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [],
    )
    if (buttons.length === 0) return
    const activeIdx = buttons.indexOf(document.activeElement as HTMLButtonElement)
    let nextIdx = -1
    if (e.key === 'ArrowDown') nextIdx = activeIdx >= 0 ? (activeIdx + 1) % buttons.length : 0
    else if (e.key === 'ArrowUp') nextIdx = activeIdx >= 0 ? (activeIdx - 1 + buttons.length) % buttons.length : buttons.length - 1
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = buttons.length - 1
    if (nextIdx >= 0) {
      e.preventDefault()
      buttons[nextIdx].focus()
    }
  }

  const popoverClasses = [
    'sw-menu-popover',
    align === 'left' ? 'sw-menu-popover-left' : '',
    up ? 'sw-menu-popover-up' : '',
  ].filter(Boolean).join(' ')

  return (
    <div ref={wrapRef} className={end ? 'sw-menu-wrap sw-menu-wrap-end' : 'sw-menu-wrap'}>
      <button
        ref={triggerRef}
        type="button"
        className="sw-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={() => onOpenChange(!open)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.preventDefault()
            e.stopPropagation()
            onOpenChange(false)
          } else if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            onOpenChange(true)
          }
        }}
      >
        ···
      </button>
      <div
        ref={menuRef}
        id={menuId}
        role="menu"
        aria-label={ariaLabel}
        hidden={!open}
        className={popoverClasses}
        onKeyDown={handleMenuKeyDown}
      >
        {items.map((item) => {
          const itemClass = item.variant === 'danger'
            ? 'sw-menu-item sw-menu-item-danger'
            : item.variant === 'boost'
              ? 'sw-menu-item sw-menu-item-boost'
              : item.variant === 'unland'
                ? 'sw-menu-item sw-menu-item-unland'
                : 'sw-menu-item'
          return (
            <Fragment key={item.id}>
              {item.separatorBefore && <div role="separator" className="sw-menu-sep" />}
              <button
                type="button"
                role="menuitem"
                tabIndex={open ? 0 : -1}
                disabled={item.disabled}
                className={itemClass}
                onClick={() => {
                  onOpenChange(false)
                  item.onSelect()
                }}
              >
                {item.label}
              </button>
            </Fragment>
          )
        })}
      </div>
    </div>
  )
}
