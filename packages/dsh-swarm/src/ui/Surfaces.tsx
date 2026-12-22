/**
 * Native `@deepseek-ai/dsh@0.3.0-rc.4` Web UI surfaces for `dsh-swarm`:
 * 1. Composer Dock (`conversation.input.dock`, `order: 20`)
 *    - Live multiplexed telemetry ticker + KV-cache & token pill
 *    - 60-second countdown one-click approval banner (`allow` / `deny`)
 *    - Orange `grill-me` clarification attention banner (click focuses main chat)
 *    - Compact inline `插话` (Steer) popover
 * 2. Inline `/handoff` & `/swarm` Command View (`conversation.chat.commandview`)
 *    - Token/cache/savings chip + `导出报告` button alongside error-first failure display
 * 3. Session Activity Island (`ctx.sessionPanelActivities.register`, `id: 'dsh-swarm'`, `order: 240`, `showOnIsland: true`)
 *    - Reads lightweight `dshSwarmSummary` (~200B, zero SSE) for background orange `attention`
 *
 * Constraints:
 * - Strictly type-only imports from `../protocol.js` (zero `zod` or Node runtime imports).
 * - Defensive optional registration so missing host UI packages never throw.
 * - SSR-safe `useSyncExternalStore(subscribe, getSnapshot, getSnapshot)`.
 * - Zero `any` type casts.
 */

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ComponentType, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { PixelBee, formatRuntimeChip, getBeeTileStyle, type PixelBeeState } from './HiveDagView.js'
import type {
  AwaitingHumanState,
  HandoffMode,
  HandoffStatus,
  LiveTelemetryFrame,
  LiveWorkerTelemetry,
  MemberRole,
  PendingQuestionOption,
  PendingQuestionState,
  PlanTask,
  RosterMember,
  SwarmRpcMethod,
  SwarmRpcPayloads,
  SwarmRpcReplies,
  SwarmStateView,
  SwarmSummaryView,
  TokenTotals,
} from '../protocol.js'

const PLUGIN_ID = 'dsh-swarm'
const PROJECTION_KEY = 'dshSwarm'
const SUMMARY_PROJECTION_KEY = 'dshSwarmSummary'
const DOCK_ORDER = 20
const ACTIVITY_ORDER = 240

// ---------------------------------------------------------------------------
// Structural Public Types (safe when optional DSH UI packages are absent)
// ---------------------------------------------------------------------------

export interface SwarmObservableSnapshot<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export interface SwarmSessionsListSnapshot {
  readonly projectionsBySession?: Readonly<Record<string, { readonly values?: Readonly<Record<string, unknown>> } | undefined>>
}

export interface SwarmSessionsSource {
  readonly list: SwarmObservableSnapshot<SwarmSessionsListSnapshot>
}

export type SwarmActivityItemStatus =
  | 'running'
  | 'attention'
  | 'waiting'
  | 'done'
  | 'failed'
  | 'canceled'
  | 'inactive'

export interface SwarmActivityItem {
  readonly id: string
  readonly status: SwarmActivityItemStatus
  readonly text: string
  readonly time?: number | string | null | undefined
  readonly action?: { readonly kind: 'goto'; readonly onClick: () => void } | undefined
  readonly details?: {
    readonly title?: string | null | undefined
    readonly statusText?: string | undefined
    readonly description?: readonly string[] | undefined
  } | undefined
  readonly weight?: number | undefined
}

export interface SwarmPanelActivityRegistration {
  readonly id: string
  readonly title: () => string
  readonly order?: number | undefined
  readonly uncounted?: boolean | undefined
  readonly showOnIsland?: boolean | undefined
  readonly observe: (sessionId: string) => SwarmObservableSnapshot<readonly SwarmActivityItem[]>
}

export interface SwarmPanelActivitiesLike {
  register(activity: SwarmPanelActivityRegistration): () => void
}

export interface SwarmSlotsLike {
  inject(name: string, ready: () => unknown): unknown
  register(
    spec: {
      readonly name: string
      readonly key?: string
      readonly id?: string
      readonly order?: number
    },
    render: ComponentType<Record<string, unknown>>,
  ): unknown
}

export interface SwarmSurfacesContext {
  effect?(fn: () => () => unknown, label: string): unknown
  inject?(deps: readonly string[], ready: (scope: Record<string, unknown>) => void): unknown
  slots?: SwarmSlotsLike
  sessionPanelActivities?: SwarmPanelActivitiesLike
}

export type SwarmSurfaceRpcRequest = <K extends SwarmRpcMethod>(
  method: K,
  params: SwarmRpcPayloads[K],
  signal: AbortSignal,
) => Promise<SwarmRpcReplies[K]>

export interface SwarmSurfacesHelpers {
  readonly request: SwarmSurfaceRpcRequest
  readonly openTab: (sessionId: string) => void
  readonly getSessions: () => SwarmSessionsSource | undefined
  readonly subscribeSessionsChange: (listener: () => void) => () => void
  /** Optional custom reactive state hook; defaults to reading `dshSwarm` projection from `getSessions()`. */
  readonly useSwarmState?: (sessionId: string) => SwarmStateView | null
  /** Optional shared single-connection SSE telemetry hook (SSR-safe, returns null without EventSource). */
  readonly useLiveTelemetry?: (sessionId: string, enabled?: boolean) => LiveTelemetryFrame | null
  /** Optional reactive summary hook; defaults to reading `dshSwarmSummary` projection from `getSessions()`. */
  readonly useSwarmSummary?: (sessionId: string) => SwarmSummaryView | null
  /** Optional host main-chat composer focus handler for `grill-me` attention banner clicks. */
  readonly focusComposer?: (sessionId: string) => void
}

export interface CommandViewNode {
  readonly name?: string | null
  readonly args?: string | null
  readonly outcome: null | {
    readonly kind: 'success' | 'error'
    readonly text?: string
  }
}

export interface SwarmDockProps {
  readonly sessionId: string
  readonly state?: SwarmStateView | null
  readonly telemetry?: LiveTelemetryFrame | null
  readonly summary?: SwarmSummaryView | null
  readonly request?: SwarmSurfaceRpcRequest
  readonly openTab: (sessionId: string) => void
  readonly focusComposer?: (sessionId: string) => void
  readonly bridges?: SwarmSurfacesHelpers
}

export interface SwarmCommandCardProps {
  readonly sessionId: string
  readonly commandName: string
  readonly node: CommandViewNode
  readonly state?: SwarmStateView | null
  readonly telemetry?: LiveTelemetryFrame | null
  readonly summary?: SwarmSummaryView | null
  readonly request?: SwarmSurfaceRpcRequest
  readonly openTab: (sessionId: string) => void
  readonly bridges?: SwarmSurfacesHelpers
}

// ---------------------------------------------------------------------------
// Localized Chinese Copy Maps
// ---------------------------------------------------------------------------

const MODE_SHORT_LABEL: Readonly<Record<HandoffMode, string>> = {
  swarm: 'Swarm',
  boost: 'Boost',
  teamwork: 'Teamwork',
  fast: 'Fast',
}

const MODE_LABEL: Readonly<Record<HandoffMode, string>> = {
  swarm: 'Swarm 蜂群',
  boost: 'Boost 攻坚',
  teamwork: 'Teamwork 团队',
  fast: 'Fast 极速',
}

const PHASE_LABEL: Readonly<Record<HandoffStatus, string>> = {
  idle: '空闲',
  active: '执行中',
  paused: '已暂停',
  done: '已完成',
  cancelled: '已终止',
}

const ROLE_LABEL: Readonly<Record<MemberRole, string>> = {
  coordinator: '协调者',
  worker: '执行者',
  verifier: '验证者',
  critic: '攻坚专家',
}

// ---------------------------------------------------------------------------
// Inline SVG Glyphs (matches DSH 12-16px crisp stroke aesthetic)
// ---------------------------------------------------------------------------

function SwarmHexIcon({ size = 14, className }: { readonly size?: number; readonly className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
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

function PauseGlyph() {
  return (
    <svg width={12} height={12} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <rect x="3.5" y="2.5" width="3" height="11" rx="1" />
      <rect x="9.5" y="2.5" width="3" height="11" rx="1" />
    </svg>
  )
}

function PlayGlyph() {
  return (
    <svg width={12} height={12} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M4.2 2.8a.8.8 0 0 1 1.2-.68l8 5.2a.8.8 0 0 1 0 1.36l-8 5.2a.8.8 0 0 1-1.2-.68V2.8Z" />
    </svg>
  )
}

function PanelGlyph() {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="2" />
      <line x1="9.75" y1="2.25" x2="9.75" y2="13.75" />
    </svg>
  )
}

function ChevronGlyph({ open }: { readonly open: boolean }) {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {open ? <polyline points="4 6 8 10 12 6" /> : <polyline points="6 4 10 8 6 12" />}
    </svg>
  )
}

function SteerGlyph() {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.55}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 8h9.5" />
      <polyline points="8.5 4.5 12 8 8.5 11.5" />
    </svg>
  )
}

function ExportGlyph() {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.55}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 2.5v7" />
      <polyline points="5 6.5 8 9.5 11 6.5" />
      <path d="M3 11.5v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-1.5" />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// Reactive Projection Readers (zero polling, SSR-safe)
// ---------------------------------------------------------------------------

function readProjectionValue<T>(
  sessions: SwarmSessionsSource | undefined,
  sessionId: string,
  key: string,
): T | null {
  if (!sessions || !sessionId) return null
  const val = sessions.list.getSnapshot().projectionsBySession?.[sessionId]?.values?.[key]
  return val && typeof val === 'object' ? (val as T) : null
}

function readSwarmProjection(sessions: SwarmSessionsSource | undefined, sessionId: string): SwarmStateView | null {
  return readProjectionValue<SwarmStateView>(sessions, sessionId, PROJECTION_KEY)
}

function readSwarmSummaryProjection(sessions: SwarmSessionsSource | undefined, sessionId: string): SwarmSummaryView | null {
  return readProjectionValue<SwarmSummaryView>(sessions, sessionId, SUMMARY_PROJECTION_KEY)
}

function useResolvedProjection<T>(
  helpers: SwarmSurfacesHelpers | undefined,
  sessionId: string,
  explicitValue: T | null | undefined,
  key: string,
): T | null {
  const hasExplicit = explicitValue !== undefined
  const subscribe = useMemo(() => {
    if (!helpers || hasExplicit) return () => () => {}
    return (onChange: () => void) => {
      let currentSessions = helpers.getSessions()
      let offSessionsList: (() => void) | undefined = currentSessions?.list.subscribe(onChange)
      const offRegistry = helpers.subscribeSessionsChange(() => {
        const nextSessions = helpers.getSessions()
        if (nextSessions !== currentSessions) {
          offSessionsList?.()
          currentSessions = nextSessions
          offSessionsList = currentSessions?.list.subscribe(onChange)
        }
        onChange()
      })
      return () => {
        offRegistry()
        offSessionsList?.()
        offSessionsList = undefined
      }
    }
  }, [helpers, hasExplicit])

  const getSnapshot = useMemo(() => {
    if (!helpers || hasExplicit) return () => null
    return () => readProjectionValue<T>(helpers.getSessions(), sessionId, key)
  }, [helpers, hasExplicit, sessionId, key])

  const reactive = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return hasExplicit ? explicitValue : reactive
}

function makeConnectedSwarmDock(helpers: SwarmSurfacesHelpers) {
  return function ConnectedSwarmDock(props: Record<string, unknown>) {
    const sessionProp = props.session as { readonly id?: string } | undefined
    const sessionId = String(props.sessionId ?? sessionProp?.id ?? '')
    const customState = helpers.useSwarmState ? helpers.useSwarmState(sessionId) : undefined
    const customSummary = helpers.useSwarmSummary ? helpers.useSwarmSummary(sessionId) : undefined
    const resolvedState = useResolvedProjection<SwarmStateView>(helpers, sessionId, customState, PROJECTION_KEY)
    const resolvedSummary = useResolvedProjection<SwarmSummaryView>(helpers, sessionId, customSummary, SUMMARY_PROJECTION_KEY)
    const telemetryEnabled = Boolean(sessionId)
    const customTelemetry = helpers.useLiveTelemetry ? helpers.useLiveTelemetry(sessionId, telemetryEnabled) : undefined
    if (!sessionId) return null
    return (
      <SwarmDock
        key={sessionId}
        sessionId={sessionId}
        state={resolvedState}
        telemetry={customTelemetry}
        summary={resolvedSummary}
        openTab={helpers.openTab}
        focusComposer={helpers.focusComposer}
        bridges={helpers}
      />
    )
  }
}

function makeConnectedCommandCard(commandName: 'handoff' | 'swarm', helpers: SwarmSurfacesHelpers) {
  return function ConnectedCommandCard(props: Record<string, unknown>) {
    const sessionId = String(props.sessionId ?? '')
    const node = (props.node ?? { outcome: null }) as CommandViewNode
    const customState = helpers.useSwarmState ? helpers.useSwarmState(sessionId) : undefined
    const customSummary = helpers.useSwarmSummary ? helpers.useSwarmSummary(sessionId) : undefined
    const resolvedState = useResolvedProjection<SwarmStateView>(helpers, sessionId, customState, PROJECTION_KEY)
    const resolvedSummary = useResolvedProjection<SwarmSummaryView>(helpers, sessionId, customSummary, SUMMARY_PROJECTION_KEY)
    const effectiveStatus = resolvedState?.status ?? resolvedSummary?.status
    const telemetryEnabled = Boolean(sessionId) && (
      node.outcome === null || effectiveStatus === 'active' || effectiveStatus === 'paused'
    )
    const customTelemetry = helpers.useLiveTelemetry ? helpers.useLiveTelemetry(sessionId, telemetryEnabled) : undefined
    return (
      <SwarmCommandCard
        sessionId={sessionId}
        commandName={commandName}
        node={node}
        state={resolvedState}
        telemetry={customTelemetry}
        summary={resolvedSummary}
        request={helpers.request}
        openTab={helpers.openTab}
        bridges={helpers}
      />
    )
  }
}

// ---------------------------------------------------------------------------
// Small Pure Helpers
// ---------------------------------------------------------------------------

function parseModeFromArgs(args: string | null | undefined): HandoffMode | null {
  if (!args) return null
  if (/(?:^|\s)--boost(?:\s|$)/i.test(args) || /(?:^|\s)--mode=boost(?:\s|$)/i.test(args)) return 'boost'
  if (/(?:^|\s)--(?:teamwork|team)(?:\s|$)/i.test(args) || /(?:^|\s)--mode=(?:teamwork|team)(?:\s|$)/i.test(args)) return 'teamwork'
  if (/(?:^|\s)--fast(?:\s|$)/i.test(args) || /(?:^|\s)--mode=fast(?:\s|$)/i.test(args)) return 'fast'
  if (/(?:^|\s)--swarm(?:\s|$)/i.test(args) || /(?:^|\s)--mode=swarm(?:\s|$)/i.test(args)) return 'swarm'
  return null
}

function stripFlagsFromArgs(args: string | null | undefined): string {
  if (!args) return ''
  return args
    .replace(/(?:^|\s)--mode=(?:boost|teamwork|team|fast|swarm)(?=\s|$)/gi, ' ')
    .replace(/(?:^|\s)--(?:boost|teamwork|team|fast|swarm|resume|export|pause|cancel|status)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function computeStats(state: SwarmStateView): {
  readonly doneCount: number
  readonly totalCount: number
  readonly workingCount: number
  readonly activeMembers: number
  readonly blockedCount: number
  readonly boostCount: number
  readonly progressPct: number
} {
  const totalCount = state.plan.length
  let doneCount = 0
  let blockedCount = 0
  let boostCount = 0
  for (const task of state.plan) {
    if (task.status === 'done') doneCount += 1
    else if (task.status === 'blocked') blockedCount += 1
    if (task.boosted) boostCount += 1
  }
  let workingCount = 0
  let activeMembers = 0
  for (const member of state.members) {
    if (member.state !== 'killed') activeMembers += 1
    if (member.state === 'working') workingCount += 1
  }
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : (state.status === 'done' ? 100 : 0)
  return { doneCount, totalCount, workingCount, activeMembers, blockedCount, boostCount, progressPct }
}

function validTimestamp(ts: number | undefined): number | null {
  return typeof ts === 'number' && Number.isFinite(ts) && ts > 0 ? ts : null
}

function modeModifier(mode: HandoffMode): string {
  switch (mode) {
    case 'boost': return 'sw-dock-mode-boost'
    case 'teamwork': return 'sw-dock-mode-teamwork'
    case 'fast': return 'sw-dock-mode-fast'
    default: return 'sw-dock-mode-swarm'
  }
}

function statusModifier(status: HandoffStatus): string {
  switch (status) {
    case 'active': return 'sw-cmd-status-active'
    case 'paused': return 'sw-cmd-status-paused'
    case 'done': return 'sw-cmd-status-done'
    case 'cancelled': return 'sw-cmd-status-cancelled'
    default: return 'sw-cmd-status-idle'
  }
}

function formatCompactTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0'
  if (count < 1000) return `${Math.round(count)}`
  if (count < 1_000_000) {
    const k = count / 1000
    return `${k >= 100 ? k.toFixed(0) : k.toFixed(1).replace(/\.0$/, '')}k`
  }
  return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

function hasNonZeroTokenTotals(t: TokenTotals | null | undefined): t is TokenTotals {
  if (!t) return false
  return t.input + t.cachedInput + t.output + t.reasoning > 0 || t.estimatedCostUsd > 0
}

function resolveTokenTotals(
  telemetry: LiveTelemetryFrame | null | undefined,
  summary: SwarmSummaryView | null | undefined,
  state: SwarmStateView | null | undefined,
): TokenTotals | null {
  if (hasNonZeroTokenTotals(telemetry?.tokenTotals)) return telemetry.tokenTotals
  if (hasNonZeroTokenTotals(summary?.tokenTotals)) return summary.tokenTotals
  if (hasNonZeroTokenTotals(state?.metrics.tokenUsage)) return state.metrics.tokenUsage
  return null
}

function resolveCacheHitPct(
  totals: TokenTotals | null,
  telemetry: LiveTelemetryFrame | null | undefined,
  state: SwarmStateView | null | undefined,
): number | null {
  const telemetryHasTokens = hasNonZeroTokenTotals(telemetry?.tokenTotals)
  const explicitRate = telemetryHasTokens
    ? telemetry?.cacheHitRate
    : state?.metrics.cacheHitRate
  if (typeof explicitRate === 'number' && Number.isFinite(explicitRate) && (explicitRate > 0 || telemetryHasTokens)) {
    return Math.round(Math.max(0, Math.min(1, explicitRate)) * 100)
  }
  if (!totals) return null
  const totalInput = totals.input + totals.cachedInput
  if (totalInput <= 0) return null
  return Math.round((totals.cachedInput / totalInput) * 100)
}

function resolveApprovalRemainingSeconds(
  awaiting: AwaitingHumanState | null | undefined,
  nowMs: number,
): number | null {
  if (!awaiting || awaiting.kind !== 'approval') return null
  const expiresMs = typeof awaiting.expiresAtMs === 'number' && Number.isFinite(awaiting.expiresAtMs)
    ? awaiting.expiresAtMs
    : (awaiting.expiresAt ? Date.parse(awaiting.expiresAt) : Number.NaN)
  if (!Number.isFinite(expiresMs)) return 60
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000))
}

function formatActivityTicker(
  telemetry: LiveTelemetryFrame | null | undefined,
  nowMs: number,
): { readonly label: string; readonly title: string } | null {
  if (!telemetry) return null
  const workers = Object.values(telemetry.workers)
  if (workers.length === 0) return null

  let best: LiveWorkerTelemetry | null = null
  for (const w of workers) {
    const isActive = Boolean(w.currentTool) || (w.phase !== undefined && w.phase !== 'idle')
    if (!isActive) continue
    if (!best) {
      best = w
      continue
    }
    const bestIsCoord = best.member === 'coordinator'
    const currIsCoord = w.member === 'coordinator'
    if (bestIsCoord && !currIsCoord) {
      best = w
    } else if (bestIsCoord === currIsCoord && w.lastActivityAt > best.lastActivityAt) {
      best = w
    }
  }
  if (!best) return null

  const actionText = best.currentTool
    ? (best.targetSummary ? `${best.currentTool} ${best.targetSummary}` : `运行 ${best.currentTool}`)
    : best.phase === 'thinking'
      ? '深度推理中'
      : best.phase === 'streaming'
        ? '生成输出中'
        : '执行中'
  const lastActionStart = best.recentActions.length > 0
    ? best.recentActions[best.recentActions.length - 1].startedAt
    : null
  const originTs = lastActionStart ?? best.turnStartedAt ?? best.lastActivityAt
  const elapsedSec = originTs > 0 && nowMs >= originTs ? Math.max(0, Math.round((nowMs - originTs) / 1000)) : null
  const stepPart = best.step > 0 ? `第${best.step}步` : '执行中'
  const elapsedPart = elapsedSec !== null ? ` (${elapsedSec}s)` : ''
  const label = `@${best.member} · ${stepPart} · ${actionText}${elapsedPart}`
  return { label, title: label }
}

function focusMainComposerDom(sessionId: string, customFocus?: (sid: string) => void): void {
  if (customFocus) {
    customFocus(sessionId)
    return
  }
  if (typeof document === 'undefined') return
  const selectors = [
    '[data-dsh-composer] textarea',
    '.dsh-composer textarea',
    'main textarea',
    'textarea[placeholder]',
  ]
  for (const sel of selectors) {
    const candidates = document.querySelectorAll<HTMLTextAreaElement>(sel)
    for (const el of candidates) {
      if (el.closest('.sw-scope') || el.disabled || el.readOnly) continue
      el.focus()
      el.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
      return
    }
  }
}

function triggerMarkdownDownload(filename: string, markdown: string): void {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(markdown).catch(() => {})
  }
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return
  if (typeof URL.createObjectURL !== 'function') return
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body?.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ---------------------------------------------------------------------------
// Activity Island Projection (pure, exported for unit tests)
// ---------------------------------------------------------------------------

const EMPTY_ACTIVITIES: readonly SwarmActivityItem[] = Object.freeze([])

function awaitingHumanActivityItem(
  awaiting: AwaitingHumanState,
  onClick: () => void,
): SwarmActivityItem {
  const isApproval = awaiting.kind === 'approval'
  const statusText = isApproval ? '待审批' : '等待您确认'
  const prefix = isApproval
    ? (awaiting.member ? `待审批：@${awaiting.member}` : '待审批')
    : '等待您确认'
  const text = awaiting.summary ? `${prefix} · ${awaiting.summary}` : prefix
  return {
    id: `attention:${awaiting.kind}:${awaiting.id ?? 'current'}`,
    status: 'attention',
    text,
    time: validTimestamp(awaiting.expiresAtMs),
    action: { kind: 'goto', onClick },
    details: {
      title: isApproval ? '成员请求操作审批' : '需求待确认（grill-me）',
      statusText,
      description: awaiting.summary ? [awaiting.summary] : undefined,
    },
    weight: 10,
  }
}

function memberActivityItem(member: RosterMember, onClick: () => void): SwarmActivityItem {
  const roleLabel = ROLE_LABEL[member.role]
  const modelText = member.model ? `${member.model.model}${member.model.reasoningEffort ? ` (${member.model.reasoningEffort})` : ''}` : ''
  const description: string[] = [
    `角色：${roleLabel}${member.tier === 'boost' ? ' · Boost' : ''}`,
    `工作区：${member.workspaceMode === 'tree' ? 'Git 工作树' : '共享工作区'}`,
  ]
  if (modelText) description.push(`模型：${modelText}`)
  return {
    id: `member:${member.name}`,
    status: 'running',
    text: `@${member.name} · ${roleLabel}`,
    time: validTimestamp(member.updatedAt),
    action: { kind: 'goto', onClick },
    details: {
      title: `@${member.name}`,
      statusText: member.tier === 'boost' ? '工作中 · Boost' : '工作中',
      description,
    },
    weight: member.role === 'coordinator' ? 1 : 2,
  }
}

function blockedTaskActivityItem(task: PlanTask, onClick: () => void): SwarmActivityItem {
  const description: string[] = []
  if (task.owner) description.push(`负责人：@${task.owner}`)
  if (task.acceptance) description.push(`验收：${task.acceptance}`)
  return {
    id: `task:${task.id}`,
    status: 'attention',
    text: `阻塞：${task.title}`,
    time: validTimestamp(task.updatedAt),
    action: { kind: 'goto', onClick },
    details: {
      title: `${task.id} ${task.title}`,
      statusText: '需要处理',
      description: description.length > 0 ? description : undefined,
    },
    weight: 3,
  }
}

/**
 * Project lightweight `dshSwarmSummary` (~200B, zero SSE) into Activity Island items
 * so unopened background sessions waiting on `grill-me` or `approval` immediately light up orange `attention`.
 */
export function projectSwarmSummaryActivityItems(
  summary: SwarmSummaryView | null | undefined,
  onClick: () => void,
): readonly SwarmActivityItem[] {
  if (!summary || summary.status === 'idle' || summary.status === 'cancelled') return EMPTY_ACTIVITIES
  const items: SwarmActivityItem[] = []
  const taskSuffix = summary.totalTasks > 0 ? `任务 ${summary.doneTasks}/${summary.totalTasks}` : `${summary.activeCount} 工作中`

  if (summary.awaitingHuman) {
    items.push(awaitingHumanActivityItem(summary.awaitingHuman, onClick))
  }

  if (summary.status === 'active') {
    if (summary.blockedCount > 0) {
      items.push({
        id: `summary-blocked:${summary.handoffId}`,
        status: 'attention',
        text: `${summary.blockedCount} 个任务阻塞 · ${summary.title || MODE_SHORT_LABEL[summary.mode]}`,
        time: validTimestamp(summary.updatedAt),
        action: { kind: 'goto', onClick },
        details: {
          title: summary.title || '蜂群协作',
          statusText: '存在阻塞任务',
          description: [`模式：${MODE_LABEL[summary.mode]}`, taskSuffix],
        },
        weight: 4,
      })
    }
    if (items.length === 0 || summary.activeCount > 0) {
      items.push({
        id: `summary-handoff:${summary.handoffId}`,
        status: 'running',
        text: `${MODE_SHORT_LABEL[summary.mode]} · ${taskSuffix}`,
        time: validTimestamp(summary.updatedAt),
        action: { kind: 'goto', onClick },
        details: {
          title: summary.title || '蜂群协作',
          statusText: summary.activeCount > 0 ? `${summary.activeCount} 名成员工作中` : '执行中',
          description: [`模式：${MODE_LABEL[summary.mode]}`, taskSuffix],
        },
        weight: 2,
      })
    }
    return items
  }

  if (summary.status === 'paused') {
    if (items.length === 0) {
      items.push({
        id: `summary-handoff:${summary.handoffId}`,
        status: 'waiting',
        text: `${MODE_SHORT_LABEL[summary.mode]} 已暂停 · ${taskSuffix}`,
        time: null,
        action: { kind: 'goto', onClick },
        details: {
          title: summary.title || '蜂群协作',
          statusText: '已暂停',
          description: [`模式：${MODE_LABEL[summary.mode]}`, taskSuffix],
        },
        weight: 1,
      })
    }
    return items
  }

  if (summary.status === 'done') {
    items.push({
      id: `summary-handoff:${summary.handoffId}`,
      status: 'done',
      text: `${MODE_SHORT_LABEL[summary.mode]} 已完成 · ${taskSuffix}`,
      time: validTimestamp(summary.updatedAt),
      action: { kind: 'goto', onClick },
      details: {
        title: summary.title || '蜂群协作',
        statusText: '已完成',
        description: [`模式：${MODE_LABEL[summary.mode]}`, taskSuffix],
      },
      weight: 1,
    })
    return items
  }

  return EMPTY_ACTIVITIES
}

function pendingQuestionActivityItem(
  pq: PendingQuestionState,
  onClick: () => void,
): SwarmActivityItem {
  return {
    id: `question:${pq.id}`,
    status: 'attention',
    text: `待拍板：${pq.prompt}`,
    time: validTimestamp(pq.createdAt),
    action: { kind: 'goto', onClick },
    details: {
      title: pq.title || '需要您拍板（Choice Cards）',
      statusText: '等待您确认',
      description: [pq.prompt],
    },
    weight: 11,
  }
}

/**
 * Project a session's `SwarmStateView` (and optional `SwarmSummaryView` override for `awaitingHuman`)
 * into native DSH `SessionPanelActivityItem` entries.
 * Only `running` and `attention` items count toward the floating Activity Island badge.
 */
export function projectSwarmActivityItems(
  state: SwarmStateView | null | undefined,
  onClick: () => void,
  summary?: SwarmSummaryView | null,
  pendingQuestion?: PendingQuestionState | null,
): readonly SwarmActivityItem[] {
  if (!state) {
    const items: SwarmActivityItem[] = []
    if (pendingQuestion) items.push(pendingQuestionActivityItem(pendingQuestion, onClick))
    if (summary) {
      for (const item of projectSwarmSummaryActivityItems(summary, onClick)) {
        if (pendingQuestion && item.id.startsWith('attention:question:')) continue
        items.push(item)
      }
    }
    return items.length > 0 ? items : EMPTY_ACTIVITIES
  }
  if (state.status === 'idle') {
    return pendingQuestion ? [pendingQuestionActivityItem(pendingQuestion, onClick)] : EMPTY_ACTIVITIES
  }
  const items: SwarmActivityItem[] = []
  const stats = computeStats(state)
  const taskSuffix = stats.totalCount > 0 ? `任务 ${stats.doneCount}/${stats.totalCount}` : `${stats.activeMembers} 名成员`
  const awaitingHuman = summary?.awaitingHuman ?? state.awaitingHuman ?? null

  if (pendingQuestion && (state.status === 'active' || state.status === 'paused')) {
    items.push(pendingQuestionActivityItem(pendingQuestion, onClick))
  } else if (awaitingHuman && (state.status === 'active' || state.status === 'paused')) {
    items.push(awaitingHumanActivityItem(awaitingHuman, onClick))
  }

  if (state.status === 'active') {
    const workingWorkers = state.members.filter((m) => m.state === 'working' && m.role !== 'coordinator')
    for (const member of workingWorkers) {
      items.push(memberActivityItem(member, onClick))
    }
    const workingCoordinator = state.members.find((m) => m.state === 'working' && m.role === 'coordinator')
    if (workingWorkers.length === 0 && workingCoordinator) {
      items.push(memberActivityItem(workingCoordinator, onClick))
    }
    for (const task of state.plan) {
      if (task.status === 'blocked') {
        items.push(blockedTaskActivityItem(task, onClick))
      }
    }
    if (items.length === 0) {
      items.push({
        id: `handoff:${state.handoffId}`,
        status: 'running',
        text: `${MODE_SHORT_LABEL[state.mode]} · ${taskSuffix}`,
        time: validTimestamp(state.updatedAt),
        action: { kind: 'goto', onClick },
        details: {
          title: state.title || state.objective || '蜂群协作',
          statusText: '等待成员响应',
          description: [`模式：${MODE_LABEL[state.mode]}`, taskSuffix, `消息 #${state.boardHeadSeq}`],
        },
        weight: 2,
      })
    }
    return items
  }

  if (state.status === 'paused') {
    items.push({
      id: `handoff:${state.handoffId}`,
      status: 'waiting',
      text: `${MODE_SHORT_LABEL[state.mode]} 已暂停 · ${taskSuffix}`,
      time: null,
      action: { kind: 'goto', onClick },
      details: {
        title: state.title || state.objective || '蜂群协作',
        statusText: '已暂停',
        description: [`模式：${MODE_LABEL[state.mode]}`, taskSuffix],
      },
      weight: 1,
    })
    return items
  }

  if (state.status === 'done') {
    items.push({
      id: `handoff:${state.handoffId}`,
      status: 'done',
      text: `${MODE_SHORT_LABEL[state.mode]} 已完成 · ${taskSuffix}`,
      time: validTimestamp(state.updatedAt),
      action: { kind: 'goto', onClick },
      details: {
        title: state.title || state.objective || '蜂群协作',
        statusText: '已完成',
        description: [`模式：${MODE_LABEL[state.mode]}`, taskSuffix, `共 ${state.metrics.turnsUsed} 轮`],
      },
      weight: 1,
    })
    return items
  }

  return EMPTY_ACTIVITIES
}

// ---------------------------------------------------------------------------
// Surface 1: Composer Dock (`conversation.input.dock`, `order: 20`)
// ---------------------------------------------------------------------------

/**
 * Compact floating status capsule above the chat composer when a handoff is active/paused.
 * Returns `null` when idle, absent, completed, or cancelled so ordinary chats stay untouched.
 */
export function SwarmDock({
  sessionId,
  state: explicitState,
  telemetry: explicitTelemetry,
  summary: explicitSummary,
  request,
  openTab,
  focusComposer,
  bridges,
}: SwarmDockProps) {
  const state = useResolvedProjection<SwarmStateView>(bridges, sessionId, explicitState, PROJECTION_KEY)
  const summary = useResolvedProjection<SwarmSummaryView>(bridges, sessionId, explicitSummary, SUMMARY_PROJECTION_KEY)
  const telemetry = explicitTelemetry ?? null

  const [busy, setBusy] = useState(false)
  const [approvalBusy, setApprovalBusy] = useState(false)
  const [questionBusy, setQuestionBusy] = useState(false)
  const [resolvedQuestionId, setResolvedQuestionId] = useState('')
  const [selectedOptionIds, setSelectedOptionIds] = useState<string[]>([])
  const [steerOpen, setSteerOpen] = useState(false)
  const [steerTarget, setSteerTarget] = useState('')
  const [steerText, setSteerText] = useState('')
  const [steerBusy, setSteerBusy] = useState(false)
  const [steerNotice, setSteerNotice] = useState('')
  const [errorText, setErrorText] = useState('')

  const mountedRef = useRef(true)
  const abortRef = useRef<AbortController | null>(null)
  const steerInputRef = useRef<HTMLInputElement | null>(null)
  const steerPopoverId = useId()

  const awaitingHuman: AwaitingHumanState | null = telemetry?.awaitingHuman ?? summary?.awaitingHuman ?? state?.awaitingHuman ?? null
  const rawPendingQuestion: PendingQuestionState | null = telemetry?.pendingQuestion ?? null
  const pendingQuestion: PendingQuestionState | null = rawPendingQuestion && rawPendingQuestion.id !== resolvedQuestionId
    ? rawPendingQuestion
    : null
  const hasChoiceCards = Boolean(pendingQuestion && pendingQuestion.options.length > 0)
  const isSwarmLive = Boolean(state && (state.status === 'active' || state.status === 'paused'))
  const isSwarmFinished = state?.status === 'done' || state?.status === 'cancelled'
  const hasPendingAttention = Boolean(pendingQuestion) || (!isSwarmFinished && Boolean(awaitingHuman))
  const isApprovalPending = !isSwarmFinished && awaitingHuman?.kind === 'approval'

  // Deterministic SSR initial timestamp; live client tick ONLY when approval countdown or ticker is active.
  const deterministicRefTs = telemetry?.ts ?? summary?.updatedAt ?? state?.updatedAt ?? 0
  const [nowMs, setNowMs] = useState<number>(() => deterministicRefTs)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  const handoffId = state?.handoffId ?? ''
  const pendingQuestionId = rawPendingQuestion?.id ?? ''
  useEffect(() => {
    setErrorText('')
    setSteerOpen(false)
    setSteerText('')
    setSteerNotice('')
  }, [sessionId, handoffId])

  useEffect(() => {
    setSelectedOptionIds([])
    setQuestionBusy(false)
    setResolvedQuestionId('')
  }, [sessionId, pendingQuestionId])

  const hasLiveWorkerActivity = Boolean(
    telemetry && Object.values(telemetry.workers).some((w) => w.currentTool || (w.phase !== undefined && w.phase !== 'idle')),
  )

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    if (!isApprovalPending && !hasLiveWorkerActivity) return undefined
    setNowMs(Date.now())
    const timer = window.setInterval(() => {
      if (mountedRef.current) setNowMs(Date.now())
    }, 1000)
    return () => window.clearInterval(timer)
  }, [isApprovalPending, hasLiveWorkerActivity, awaitingHuman?.id, awaitingHuman?.expiresAtMs])

  useEffect(() => {
    if (steerOpen) {
      steerInputRef.current?.focus()
    }
  }, [steerOpen])

  if (!isSwarmLive && !hasPendingAttention) {
    return null
  }

  const rpc = request ?? bridges?.request
  const stats = state ? computeStats(state) : null
  const isPaused = state?.status === 'paused'
  const phaseLabel = isPaused ? '已暂停' : '执行中'
  const titleText = state?.title || state?.objective || '蜂群协作'
  const dotClass = (awaitingHuman || hasChoiceCards || Boolean(pendingQuestion))
    ? 'sw-dock-dot sw-dock-dot-attention'
    : isPaused
      ? 'sw-dock-dot sw-dock-dot-paused'
      : 'sw-dock-dot sw-dock-dot-active'
  const dockBeeState: PixelBeeState = (awaitingHuman || hasChoiceCards || Boolean(pendingQuestion))
    ? 'blocked'
    : isPaused
      ? 'paused'
      : (stats?.workingCount ?? 0) > 0
        ? 'working'
        : 'waiting'

  const ticker = formatActivityTicker(telemetry, nowMs > 0 ? nowMs : (telemetry?.ts ?? 0))
  const tokenTotals = resolveTokenTotals(telemetry, summary, state)
  const cacheHitPct = resolveCacheHitPct(tokenTotals, telemetry, state)
  const totalTokens = tokenTotals
    ? tokenTotals.input + tokenTotals.cachedInput + tokenTotals.output + tokenTotals.reasoning
    : 0
  const approvalRemainingSec = resolveApprovalRemainingSeconds(awaitingHuman, nowMs > 0 ? nowMs : deterministicRefTs)

  const steerableMembers = state ? state.members.filter((m) => m.state !== 'killed') : []
  const defaultSteerMember =
    steerableMembers.find((m) => m.state === 'working' && m.role !== 'coordinator')?.name
    ?? steerableMembers.find((m) => m.role !== 'coordinator')?.name
    ?? steerableMembers[0]?.name
    ?? ''
  const resolvedSteerTarget = steerableMembers.some((m) => m.name === steerTarget)
    ? steerTarget
    : defaultSteerMember

  const handleTogglePause = () => {
    if (!rpc || busy) return
    const method: 'pause' | 'resume' = isPaused ? 'resume' : 'pause'
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setBusy(true)
    setErrorText('')
    void rpc(method, { sessionId }, ac.signal)
      .catch((err: unknown) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setErrorText(err instanceof Error && err.message ? err.message : (isPaused ? '继续失败，请重试' : '暂停失败，请重试'))
      })
      .finally(() => {
        if (abortRef.current === ac) abortRef.current = null
        if (mountedRef.current) setBusy(false)
      })
  }

  const handleResolveApproval = (decision: 'allow' | 'deny') => {
    if (!rpc || approvalBusy || !awaitingHuman || awaitingHuman.kind !== 'approval') return
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setApprovalBusy(true)
    setErrorText('')
    void rpc(
      'resolveApproval',
      {
        sessionId,
        approvalId: awaitingHuman.id ?? 'pending',
        decision,
      },
      ac.signal,
    )
      .catch((err: unknown) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setErrorText(err instanceof Error && err.message ? err.message : '审批操作失败，请重试')
      })
      .finally(() => {
        if (abortRef.current === ac) abortRef.current = null
        if (mountedRef.current) setApprovalBusy(false)
      })
  }

  const handleAnswerChoice = (opt: PendingQuestionOption) => {
    if (!rpc || questionBusy || !pendingQuestion) return
    if (pendingQuestion.multiSelect) {
      setSelectedOptionIds((prev) => (
        prev.includes(opt.id) ? prev.filter((id) => id !== opt.id) : [...prev, opt.id]
      ))
      return
    }
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setQuestionBusy(true)
    setErrorText('')
    const targetQuestionId = pendingQuestion.id
    void rpc(
      'answerQuestion',
      {
        sessionId,
        questionId: targetQuestionId,
        answer: opt.value ?? opt.label,
        selectedOptionIds: [opt.id],
      },
      ac.signal,
    )
      .then((res) => {
        if (!mountedRef.current || ac.signal.aborted) return
        if (res?.ok && res?.resolved) setResolvedQuestionId(targetQuestionId)
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setErrorText(err instanceof Error && err.message ? err.message : '提交选择失败，请重试')
      })
      .finally(() => {
        if (abortRef.current === ac) abortRef.current = null
        if (mountedRef.current) setQuestionBusy(false)
      })
  }

  const handleSubmitMultiChoice = () => {
    if (!rpc || questionBusy || !pendingQuestion || selectedOptionIds.length === 0) return
    const selectedOpts = pendingQuestion.options.filter((o) => selectedOptionIds.includes(o.id))
    const answerText = selectedOpts.map((o) => o.value ?? o.label).join(', ')
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setQuestionBusy(true)
    setErrorText('')
    const targetQuestionId = pendingQuestion.id
    void rpc(
      'answerQuestion',
      {
        sessionId,
        questionId: targetQuestionId,
        answer: answerText,
        selectedOptionIds,
      },
      ac.signal,
    )
      .then((res) => {
        if (!mountedRef.current || ac.signal.aborted) return
        if (res?.ok && res?.resolved) setResolvedQuestionId(targetQuestionId)
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setErrorText(err instanceof Error && err.message ? err.message : '提交选择失败，请重试')
      })
      .finally(() => {
        if (abortRef.current === ac) abortRef.current = null
        if (mountedRef.current) setQuestionBusy(false)
      })
  }

  const handleSendSteer = () => {
    const trimmed = steerText.trim()
    if (!rpc || steerBusy || !trimmed || !resolvedSteerTarget) return
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setSteerBusy(true)
    setErrorText('')
    setSteerNotice('')
    void rpc(
      'steerWorker',
      { sessionId, workerName: resolvedSteerTarget, message: trimmed },
      ac.signal,
    )
      .then(() => {
        if (!mountedRef.current || ac.signal.aborted) return
        setSteerText('')
        setSteerOpen(false)
        setSteerNotice(`已向 @${resolvedSteerTarget} 发送插话指令`)
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setErrorText(err instanceof Error && err.message ? err.message : '插话发送失败，请重试')
      })
      .finally(() => {
        if (abortRef.current === ac) abortRef.current = null
        if (mountedRef.current) setSteerBusy(false)
      })
  }

  const handleSteerKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setSteerOpen(false)
      return
    }
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      handleSendSteer()
    }
  }

  return (
    <div className="sw-scope sw-dock sw-dock-wrap" data-swarm-dock="" data-status={state?.status ?? 'idle'}>
      {/* Orange human-in-the-loop banners (grill-me question or 60s countdown approval) */}
      {awaitingHuman?.kind === 'approval' && (
        <div
          className="sw-dock-attention sw-dock-attention-approval"
          role="alertdialog"
          aria-label="成员请求操作审批"
        >
          <span className="sw-dot sw-dot-attention" aria-hidden="true" />
          <div className="sw-dock-attention-body">
            <span className="sw-dock-attention-tag">待审批</span>
            <span className="sw-dock-attention-text" title={awaitingHuman.summary}>
              {awaitingHuman.member ? `@${awaitingHuman.member}：` : ''}
              {awaitingHuman.summary || '请求执行高权限操作'}
            </span>
          </div>
          <span className="sw-dock-countdown sw-tabular" aria-label={`剩余 ${approvalRemainingSec ?? 60} 秒`}>
            {approvalRemainingSec ?? 60}s 后自动拒绝
          </span>
          <div className="sw-dock-attention-actions">
            <button
              type="button"
              className="sw-dock-btn sw-dock-btn-allow"
              disabled={!rpc || approvalBusy}
              onClick={() => handleResolveApproval('allow')}
            >
              允许一次
            </button>
            <button
              type="button"
              className="sw-dock-btn sw-dock-btn-deny"
              disabled={!rpc || approvalBusy}
              onClick={() => handleResolveApproval('deny')}
            >
              拒绝
            </button>
          </div>
        </div>
      )}

      {hasChoiceCards && pendingQuestion && (
        <div
          className="sw-dock-attention sw-dock-attention-choices"
          role="region"
          aria-label={pendingQuestion.title || '需要你拍板'}
        >
          <div className="sw-dock-attention-top">
            <span className="sw-dot sw-dot-attention" aria-hidden="true" />
            <span className="sw-dock-attention-tag">{pendingQuestion.title || '需要你拍板'}</span>
            {pendingQuestion.member && (
              <span className="sw-runtime-chip">
                @{pendingQuestion.member}
                {(() => {
                  const m = state?.members.find((x) => x.name === pendingQuestion.member)
                  const chip = m ? formatRuntimeChip(m.agentRuntime, m.agentEnv) : null
                  return chip ? ` · ${chip.label}` : ''
                })()}
              </span>
            )}
            <span className="sw-dock-attention-text" title={pendingQuestion.prompt}>
              {pendingQuestion.prompt}
            </span>
            <button
              type="button"
              className="sw-dock-btn sw-dock-btn-attention"
              onClick={() => focusMainComposerDom(sessionId, focusComposer ?? bridges?.focusComposer)}
            >
              定位到提问
            </button>
          </div>
          <div className="sw-dock-choice-row" role="group" aria-label="快捷拍板选项">
            {pendingQuestion.options.map((opt) => {
              const isSelected = selectedOptionIds.includes(opt.id)
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`sw-dock-choice-btn${isSelected ? ' sw-dock-choice-btn-selected' : ''}`}
                  title={opt.description || opt.label}
                  disabled={!rpc || questionBusy}
                  aria-pressed={pendingQuestion.multiSelect ? isSelected : undefined}
                  onClick={() => handleAnswerChoice(opt)}
                >
                  <span>{opt.label}</span>
                  {opt.recommended && <span className="sw-dock-choice-rec">推荐</span>}
                </button>
              )
            })}
            {pendingQuestion.multiSelect && (
              <button
                type="button"
                className="sw-dock-btn sw-dock-btn-primary"
                disabled={!rpc || questionBusy || selectedOptionIds.length === 0}
                onClick={handleSubmitMultiChoice}
              >
                {questionBusy ? '提交中…' : `确认选择 (${selectedOptionIds.length})`}
              </button>
            )}
          </div>
        </div>
      )}

      {!hasChoiceCards && pendingQuestion && (
        <button
          type="button"
          className="sw-dock-attention sw-dock-attention-question"
          aria-label={pendingQuestion.title || '需要你拍板，点击定位到主对话提问'}
          onClick={() => focusMainComposerDom(sessionId, focusComposer ?? bridges?.focusComposer)}
        >
          <span className="sw-dot sw-dot-attention" aria-hidden="true" />
          <span className="sw-dock-attention-body">
            <span className="sw-dock-attention-tag">{pendingQuestion.title || '需要你拍板'}</span>
            <span className="sw-dock-attention-text" title={pendingQuestion.prompt}>
              {pendingQuestion.prompt}
            </span>
          </span>
          <span className="sw-dock-btn sw-dock-btn-attention" aria-hidden="true">
            定位到提问
          </span>
        </button>
      )}

      {!pendingQuestion && awaitingHuman?.kind === 'question' && (
        <button
          type="button"
          className="sw-dock-attention sw-dock-attention-question"
          aria-label="需求待确认，点击定位到主对话提问"
          onClick={() => focusMainComposerDom(sessionId, focusComposer ?? bridges?.focusComposer)}
        >
          <span className="sw-dot sw-dot-attention" aria-hidden="true" />
          <span className="sw-dock-attention-body">
            <span className="sw-dock-attention-tag">需求待确认</span>
            <span className="sw-dock-attention-text" title={awaitingHuman.summary}>
              {awaitingHuman.summary || '协调者正在主对话等待您的确认，回复后自动继续'}
            </span>
          </span>
          <span className="sw-dock-btn sw-dock-btn-attention" aria-hidden="true">
            定位到提问
          </span>
        </button>
      )}

      {/* Main compact glass capsule (rendered only for active/paused handoffs) */}
      {isSwarmLive && state && stats && (
      <div className="sw-dock-capsule" role="status" aria-live="polite">
        {stats.totalCount > 0 && (
          <div className="sw-dock-progress" aria-hidden="true">
            <div className="sw-dock-progress-fill" style={{ width: `${stats.progressPct}%` }} />
          </div>
        )}

        <div className="sw-dock-main">
          <span className={dotClass} aria-hidden="true" />
          <span className="sw-dock-glyph" aria-hidden="true">
            <PixelBee name="coordinator" isQueen state={dockBeeState} scale={1} />
          </span>
          <span className={`sw-dock-mode ${modeModifier(state.mode)}`}>
            {MODE_SHORT_LABEL[state.mode]}
          </span>
          <span className="sw-dock-phase">{phaseLabel}</span>
          <span className="sw-dock-sep" aria-hidden="true">·</span>

          {ticker ? (
            <span className="sw-dock-ticker" title={ticker.title}>
              <span className="sw-dot sw-dot-telemetry" aria-hidden="true" />
              <span className="sw-dock-ticker-text sw-tabular">{ticker.label}</span>
            </span>
          ) : (
            <span className="sw-dock-title" title={titleText}>
              {titleText}
            </span>
          )}

          <div className="sw-dock-stats">
            {(cacheHitPct !== null || totalTokens > 0) && (
              <span
                className="sw-dock-telemetry-pill sw-tabular"
                title={
                  tokenTotals
                    ? `Token ${formatCompactTokens(totalTokens)} · 预估费用 $${tokenTotals.estimatedCostUsd.toFixed(4)}`
                    : undefined
                }
              >
                {cacheHitPct !== null ? `缓存 ${cacheHitPct}%` : `Token ${formatCompactTokens(totalTokens)}`}
              </span>
            )}
            {stats.totalCount > 0 && (
              <span className="sw-dock-stat" aria-label={`任务 ${stats.doneCount}/${stats.totalCount}`}>
                <span className="sw-dock-stat-full">任务 {stats.doneCount}/{stats.totalCount}</span>
                <span className="sw-dock-stat-compact" aria-hidden="true">{stats.doneCount}/{stats.totalCount}</span>
              </span>
            )}
            {stats.workingCount > 0 && (
              <span className="sw-dock-stat" aria-label={`${stats.workingCount} 工作中`}>
                <span className="sw-dock-stat-full">{stats.workingCount} 工作中</span>
                <span className="sw-dock-stat-compact" aria-hidden="true">{stats.workingCount}工作中</span>
              </span>
            )}
            {stats.blockedCount > 0 && (
              <span className="sw-dock-stat sw-dock-stat-warn" aria-label={`${stats.blockedCount} 阻塞`}>
                <span className="sw-dock-stat-full">{stats.blockedCount} 阻塞</span>
                <span className="sw-dock-stat-compact" aria-hidden="true">{stats.blockedCount}阻塞</span>
              </span>
            )}
          </div>
        </div>

        <div className="sw-dock-actions">
          {rpc && steerableMembers.length > 0 && (
            <button
              type="button"
              className={`sw-dock-btn${steerOpen ? ' sw-dock-btn-active' : ''}`}
              aria-expanded={steerOpen}
              aria-controls={steerPopoverId}
              aria-label="插话改向"
              onClick={() => setSteerOpen((v) => !v)}
            >
              <SteerGlyph />
              <span>插话</span>
            </button>
          )}
          {rpc && (
            <button
              type="button"
              className="sw-dock-btn sw-dock-btn-icon"
              disabled={busy}
              title={isPaused ? '继续蜂群协作' : '暂停蜂群协作'}
              aria-label={isPaused ? '继续蜂群协作' : '暂停蜂群协作'}
              onClick={handleTogglePause}
            >
              {isPaused ? <PlayGlyph /> : <PauseGlyph />}
            </button>
          )}
          <button
            type="button"
            className="sw-dock-btn sw-dock-btn-primary"
            aria-label="打开协作面板"
            onClick={() => openTab(sessionId)}
          >
            <PanelGlyph />
            <span>打开面板</span>
          </button>
        </div>
      </div>
      )}

      {/* Inline Steer popover */}
      {isSwarmLive && steerOpen && rpc && steerableMembers.length > 0 && (
        <div
          id={steerPopoverId}
          className="sw-dock-steer-popover"
          role="region"
          aria-label="快速插话改向"
        >
          <select
            className="sw-dock-steer-select"
            aria-label="选择插话成员"
            value={resolvedSteerTarget}
            disabled={steerBusy}
            onChange={(e) => setSteerTarget(e.target.value)}
          >
            {steerableMembers.map((m) => (
              <option key={m.name} value={m.name}>
                @{m.name} ({ROLE_LABEL[m.role]})
              </option>
            ))}
          </select>
          <input
            ref={steerInputRef}
            type="text"
            className="sw-dock-steer-input"
            placeholder={`给 @${resolvedSteerTarget} 发送即时插话指令…`}
            value={steerText}
            disabled={steerBusy}
            onChange={(e) => setSteerText(e.target.value)}
            onKeyDown={handleSteerKeyDown}
          />
          <button
            type="button"
            className="sw-dock-btn sw-dock-btn-primary"
            disabled={steerBusy || !steerText.trim()}
            onClick={handleSendSteer}
          >
            {steerBusy ? '发送中…' : '发送插话'}
          </button>
          <button
            type="button"
            className="sw-dock-btn"
            disabled={steerBusy}
            onClick={() => setSteerOpen(false)}
          >
            取消
          </button>
        </div>
      )}

      {steerNotice && (
        <div className="sw-dock-notice" role="status">
          <span>{steerNotice}</span>
          <button type="button" className="sw-dock-notice-dismiss" onClick={() => setSteerNotice('')}>
            知道了
          </button>
        </div>
      )}

      {errorText && (
        <div className="sw-dock-error" role="alert">
          <span className="sw-dock-error-text">{errorText}</span>
          <button type="button" className="sw-dock-error-dismiss" onClick={() => setErrorText('')}>
            知道了
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Surface 2: Inline `/handoff` & `/swarm` Command View (`conversation.chat.commandview`)
// ---------------------------------------------------------------------------

/**
 * Structured Chinese lifecycle card rendered inline inside the chat transcript
 * for `/handoff` and `/swarm` commands.
 */
export function SwarmCommandCard({
  sessionId,
  commandName,
  node,
  state: explicitState,
  telemetry: explicitTelemetry,
  summary: explicitSummary,
  request,
  openTab,
  bridges,
}: SwarmCommandCardProps) {
  const state = useResolvedProjection<SwarmStateView>(bridges, sessionId, explicitState, PROJECTION_KEY)
  const summary = useResolvedProjection<SwarmSummaryView>(bridges, sessionId, explicitSummary, SUMMARY_PROJECTION_KEY)
  const telemetry = explicitTelemetry ?? null

  const [expanded, setExpanded] = useState(false)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportToast, setExportToast] = useState('')
  const [exportError, setExportError] = useState('')

  const mountedRef = useRef(true)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  useEffect(() => {
    setExportToast('')
    setExportError('')
  }, [sessionId, state?.handoffId])

  const outcome = node?.outcome ?? null
  const running = outcome === null
  const failed = outcome?.kind === 'error'
  const rawBody = outcome?.text?.trim() ?? ''
  const firstLine = rawBody.split(/\r?\n/)[0]?.trim() ?? ''
  const argMode = parseModeFromArgs(node?.args)
  const cleanArgs = stripFlagsFromArgs(node?.args)
  const effectiveMode: HandoffMode | null = !failed ? (state?.mode ?? argMode) : argMode

  let statusText = '正在启动…'
  let statusClass = 'sw-cmd-status sw-cmd-status-active'
  if (failed) {
    statusText = '执行失败'
    statusClass = 'sw-cmd-status sw-cmd-status-error'
  } else if (state && state.status !== 'idle') {
    statusText = PHASE_LABEL[state.status]
    statusClass = `sw-cmd-status ${statusModifier(state.status)}`
  } else if (!running) {
    statusText = '已启动'
    statusClass = 'sw-cmd-status sw-cmd-status-done'
  }

  const objective = failed
    ? (firstLine || '命令执行未成功，请展开查看原因。')
    : (state?.objective
      || cleanArgs
      || state?.title
      || firstLine
      || (running ? '正在初始化蜂群任务与工作树…' : '已交由蜂群协作面板接管。'))

  const stats = !failed && state && state.status !== 'idle' ? computeStats(state) : null
  const hasDetails = rawBody.length > 0 && (failed || rawBody.includes('\n') || rawBody !== objective)
  const cmdBeeState: PixelBeeState = failed
    ? 'blocked'
    : state?.status === 'paused'
      ? 'paused'
      : state?.status === 'cancelled'
        ? 'killed'
        : state?.status === 'done'
          ? 'landed'
          : (running || state?.status === 'active')
            ? 'working'
            : 'waiting'

  const rpc = request ?? bridges?.request
  const isFinished = !failed && Boolean(state && (state.status === 'done' || state.status === 'cancelled'))
  const tokenTotals = resolveTokenTotals(telemetry, summary, state)
  const cacheHitPct = resolveCacheHitPct(tokenTotals, telemetry, state)
  const totalTokens = tokenTotals
    ? tokenTotals.input + tokenTotals.cachedInput + tokenTotals.output + tokenTotals.reasoning
    : 0
  const cachedSavingsUsd = tokenTotals && tokenTotals.cachedInput > 0
    ? (tokenTotals.cachedInput / 1_000_000) * (0.28 - 0.028)
    : 0

  const handleExportReport = () => {
    if (!rpc || exportBusy) return
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setExportBusy(true)
    setExportError('')
    setExportToast('')
    void rpc('exportReport', { sessionId }, ac.signal)
      .then((res) => {
        if (!mountedRef.current || ac.signal.aborted) return
        const safeId = (res.handoffId || sessionId || 'swarm').replace(/[^a-zA-Z0-9_-]/g, '-')
        triggerMarkdownDownload(`swarm-report-${safeId}.md`, res.markdown)
        setExportToast('已复制并导出报告')
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || ac.signal.aborted) return
        setExportError(err instanceof Error && err.message ? err.message : '导出报告失败')
      })
      .finally(() => {
        if (abortRef.current === ac) abortRef.current = null
        if (mountedRef.current) setExportBusy(false)
      })
  }

  return (
    <div
      className="sw-scope sw-cmd-card"
      data-swarm-command={commandName}
      data-state={failed ? 'error' : running ? 'running' : state?.status ?? 'ok'}
      aria-busy={running || undefined}
    >
      <div className="sw-bee-tile sw-bee-tile-md sw-bee-tile-queen sw-cmd-bee-tile" aria-hidden="true">
        <PixelBee
          name="coordinator"
          isQueen
          state={cmdBeeState}
          scale={2}
          bobbing={running || state?.status === 'active'}
        />
      </div>

      <div className="sw-cmd-content">
        <div className="sw-cmd-head">
          <span className="sw-cmd-name">/{commandName}</span>
          {effectiveMode && (
            <span className={`sw-cmd-mode ${modeModifier(effectiveMode)}`}>
              {MODE_LABEL[effectiveMode]}
            </span>
          )}
          <span className={statusClass}>
            {!failed && (running || state?.status === 'active') && <span className="sw-cmd-dot" aria-hidden="true" />}
            {statusText}
          </span>

          <span className="sw-cmd-spacer" />

          {isFinished && rpc && (
            <button
              type="button"
              className="sw-cmd-btn sw-cmd-btn-ghost"
              disabled={exportBusy}
              onClick={handleExportReport}
            >
              <ExportGlyph />
              <span>{exportBusy ? '导出中…' : '导出报告'}</span>
            </button>
          )}

          {hasDetails && (
            <button
              type="button"
              className="sw-cmd-btn sw-cmd-btn-ghost"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              <ChevronGlyph open={expanded} />
              <span>{expanded ? '收起详情' : '查看输出'}</span>
            </button>
          )}
          <button
            type="button"
            className="sw-cmd-btn sw-cmd-btn-accent"
            onClick={() => openTab(sessionId)}
          >
            <PanelGlyph />
            <span>打开右侧协作面板</span>
          </button>
        </div>

        <div className={failed ? 'sw-cmd-objective sw-cmd-objective-error' : 'sw-cmd-objective'} title={objective}>
          {objective}
        </div>

        {stats && (
          <div className="sw-cmd-summary-row">
            <div className="sw-cmd-chips">
              <span className="sw-cmd-chip">
                {stats.totalCount > 0 ? `任务 ${stats.doneCount}/${stats.totalCount}` : '任务待拆分'}
              </span>
              <span className="sw-cmd-chip">
                成员 {stats.activeMembers}（{stats.workingCount} 工作中）
              </span>
              {stats.blockedCount > 0 && (
                <span className="sw-cmd-chip sw-cmd-chip-warn">阻塞 {stats.blockedCount}</span>
              )}
              {stats.boostCount > 0 && (
                <span className="sw-cmd-chip sw-cmd-chip-boost">Boost {stats.boostCount}</span>
              )}
              {state && state.boardHeadSeq > 0 && (
                <span className="sw-cmd-chip">消息 #{state.boardHeadSeq}</span>
              )}
              {(totalTokens > 0 || cacheHitPct !== null) && (
                <span
                  className="sw-cmd-chip sw-cmd-chip-telemetry"
                  title={tokenTotals ? `预估费用 $${tokenTotals.estimatedCostUsd.toFixed(4)}` : undefined}
                >
                  {totalTokens > 0 ? `Token ${formatCompactTokens(totalTokens)}` : 'Token 0'}
                  {cacheHitPct !== null ? ` · 缓存 ${cacheHitPct}%` : ''}
                  {cachedSavingsUsd >= 0.001 ? ` · 省 $${cachedSavingsUsd.toFixed(3)}` : ''}
                </span>
              )}
            </div>
            {stats.totalCount > 0 && (
              <div
                className="sw-cmd-progress"
                role="progressbar"
                aria-valuenow={stats.progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`任务完成进度 ${stats.progressPct}%`}
              >
                <div className="sw-cmd-progress-fill" style={{ width: `${stats.progressPct}%` }} />
              </div>
            )}
          </div>
        )}

        {exportToast && (
          <div className="sw-cmd-feedback sw-cmd-feedback-ok" role="status">
            {exportToast}
          </div>
        )}

        {exportError && (
          <div className="sw-cmd-feedback sw-cmd-feedback-err" role="alert">
            {exportError}
          </div>
        )}

        {expanded && rawBody && (
          <pre className={failed ? 'sw-cmd-body sw-cmd-body-error' : 'sw-cmd-body'}>
            {rawBody}
          </pre>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Surface Registration Helper (100% Defensive against Optional UI Packages)
// ---------------------------------------------------------------------------

function callDisposer(value: unknown): void {
  if (typeof value === 'function') {
    try {
      ;(value as () => unknown)()
    } catch {
      // Ignore teardown errors from optional host slots.
    }
  }
}

/**
 * Register all native DSH integration surfaces (`conversation.input.dock`,
 * `conversation.chat.commandview` for `'handoff'` & `'swarm'`, and
 * `sessionPanelActivities` + keyed icon) defensively.
 *
 * Returns an idempotent disposer that releases all active registrations.
 */
export function registerSwarmSurfaces(
  ctx: SwarmSurfacesContext,
  helpers: SwarmSurfacesHelpers,
): () => void {
  const disposers: Array<() => void> = []
  let disposed = false

  const track = (raw: unknown): void => {
    if (typeof raw !== 'function') return
    if (disposed) {
      callDisposer(raw)
      return
    }
    disposers.push(() => callDisposer(raw))
  }

  // 1. Composer Dock (`conversation.input.dock`, order: 20 — right below GoalBar order: 10)
  try {
    if (typeof ctx.slots?.inject === 'function' && typeof ctx.slots.register === 'function') {
      const slots = ctx.slots
      const ConnectedDock = makeConnectedSwarmDock(helpers)
      track(slots.inject('conversation.input.dock', () => slots.register(
        { name: 'conversation.input.dock', id: PLUGIN_ID, order: DOCK_ORDER },
        ConnectedDock,
      )))
    }
  } catch {
    // Host build omits conversation.input.dock
  }

  // 2. Inline `/handoff` & `/swarm` Command View cards (`conversation.chat.commandview`)
  try {
    if (typeof ctx.slots?.inject === 'function' && typeof ctx.slots.register === 'function') {
      const slots = ctx.slots
      const ConnectedHandoffCard = makeConnectedCommandCard('handoff', helpers)
      const ConnectedSwarmCard = makeConnectedCommandCard('swarm', helpers)
      track(slots.inject('conversation.chat.commandview', () => {
        const dHandoff = slots.register(
          { name: 'conversation.chat.commandview', key: 'handoff' },
          ConnectedHandoffCard,
        )
        const dSwarm = slots.register(
          { name: 'conversation.chat.commandview', key: 'swarm' },
          ConnectedSwarmCard,
        )
        return () => {
          callDisposer(dHandoff)
          callDisposer(dSwarm)
        }
      }))
    }
  } catch {
    // Host build omits conversation.chat.commandview
  }

  // 3. Keyed 16px Activity Island Icon (`conversation.session.panel.activity.icon`)
  try {
    if (typeof ctx.slots?.inject === 'function' && typeof ctx.slots.register === 'function') {
      const slots = ctx.slots
      track(slots.inject('conversation.session.panel.activity.icon', () => slots.register(
        { name: 'conversation.session.panel.activity.icon', key: PLUGIN_ID },
        () => <SwarmHexIcon size={16} />,
      )))
    }
  } catch {
    // Host build omits session-panel activity icon slot
  }

  // 4. Session Activity Island (`sessionPanelActivities.register`, id: 'dsh-swarm', order: 240, showOnIsland: true)
  const mountActivity = (activities: SwarmPanelActivitiesLike | undefined): void => {
    if (disposed || !activities || typeof activities.register !== 'function') return
    const clickHandlers = new Map<string, () => void>()
    const getClickHandler = (sessionId: string): (() => void) => {
      let fn = clickHandlers.get(sessionId)
      if (!fn) {
        fn = () => helpers.openTab(sessionId)
        clickHandlers.set(sessionId, fn)
      }
      return fn
    }

    track(() => clickHandlers.clear())

    try {
      const off = activities.register({
        id: PLUGIN_ID,
        order: ACTIVITY_ORDER,
        showOnIsland: true,
        title: () => '蜂群协作',
        observe: (sessionId) => {
          let cachedState: SwarmStateView | null | undefined = undefined
          let cachedSummary: SwarmSummaryView | null | undefined = undefined
          let cachedItems: readonly SwarmActivityItem[] = EMPTY_ACTIVITIES
          const onClick = getClickHandler(sessionId)

          return {
            getSnapshot: () => {
              const sessions = helpers.getSessions()
              const nextState = readSwarmProjection(sessions, sessionId)
              const nextSummary = readSwarmSummaryProjection(sessions, sessionId)
              if (nextState !== cachedState || nextSummary !== cachedSummary) {
                cachedState = nextState
                cachedSummary = nextSummary
                cachedItems = nextState
                  ? projectSwarmActivityItems(nextState, onClick, nextSummary)
                  : projectSwarmSummaryActivityItems(nextSummary, onClick)
              }
              return cachedItems
            },
            subscribe: (listener) => {
              let currentSessions = helpers.getSessions()
              let offSessionsList: (() => void) | undefined = currentSessions?.list.subscribe(listener)
              const offRegistry = helpers.subscribeSessionsChange(() => {
                const nextSessions = helpers.getSessions()
                if (nextSessions !== currentSessions) {
                  offSessionsList?.()
                  currentSessions = nextSessions
                  offSessionsList = currentSessions?.list.subscribe(listener)
                }
                listener()
              })
              return () => {
                offRegistry()
                offSessionsList?.()
                offSessionsList = undefined
              }
            },
          }
        },
      })
      track(off)
    } catch {
      // Gracefully skip if duplicate registration or incompatible session-panel version
    }
  }

  try {
    if (ctx.sessionPanelActivities) {
      mountActivity(ctx.sessionPanelActivities)
    } else if (typeof ctx.inject === 'function') {
      const offInject = ctx.inject(['sessionPanelActivities'], (scope) => {
        const svc = scope?.sessionPanelActivities as SwarmPanelActivitiesLike | undefined
        mountActivity(svc)
      })
      track(offInject)
    }
  } catch {
    // Host build omits sessionPanelActivities
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    const copy = disposers.splice(0, disposers.length)
    for (let i = copy.length - 1; i >= 0; i -= 1) {
      copy[i]()
    }
  }

  try {
    ctx.effect?.(() => dispose, 'dsh-swarm: native web surfaces')
  } catch {
    // Optional effect hook unavailable in standalone tests
  }

  return dispose
}
