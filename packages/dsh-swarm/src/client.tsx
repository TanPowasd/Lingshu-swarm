/**
 * Antigravity-inspired Chinese-first `dsh.client` 4-Tab Right-Sidebar shell for `dsh-swarm` (蜂群协作).
 *
 * Visual language faithfully mirrors Google Antigravity's native `swarm_board`:
 *   - Low-chrome monochrome skeleton, quiet text metadata, razor-thin 2px progress line, underline Tabs
 *   - `22×18` crisp pixel-bee sprites (`PixelBee` from `./ui/HiveDagView.js`), Queen `#1C1B22` hex-pattern tile
 *   - `总览` (`overview`) — Goal Hero + Progress Ring & embedded live mini-hive preview + collapsible Token/KV strip + Threads task list + flat `ScreenshotReel`
 *   - `消息板` (`board`) — search + filter bar + borderless `32px + 1fr` hover chat rows + sticky `@mention` composer
 *   - `成员与树` (`members`) — search + grouped `50px + 1fr` pixel-bee roster (Queen / 活跃执行 / 待命停驻 / collapsible 已终止) + `<=2` actions & `···` menu
 *   - `蜂巢图` (`hive`) — warm axial-hex Honeycomb & DAG (`defaultView="hive"`) with replay scrubber & cross-tab actions
 *
 * Preserves 100% of DSH-native capabilities (LandDiffModal, Unland, Steer, Reject&Retry, 60s Approval,
 * inline live activity drawer, 2-step destructive confirm, exportReport, single-connection SSE multiplexing,
 * zero `zod`, zero `node:*`, zero `as any`, SSR `getServerSnapshot` safety, CJK IME `isComposing` protection).
 */

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ComponentType, KeyboardEvent, ReactNode } from 'react'
import type {
  AuthorRole,
  AwaitingHumanState,
  BoardMessage,
  BoardTag,
  HandoffMode,
  HandoffStatus,
  LandResult,
  LiveTelemetryFrame,
  LiveWorkerPhase,
  LiveWorkerTelemetry,
  MemberRole,
  MemberState,
  PlanTask,
  RollbackEntry,
  RosterMember,
  ShadowVerifyStatus,
  SwarmRpcMethod,
  SwarmRpcPayloads,
  SwarmRpcReplies,
  SwarmStateView,
  SwarmSummaryView,
  TaskStatus,
  TokenTotals,
} from './protocol.js'
import { formatRuntimeChip, getBeeTileStyle, HiveDagView, PixelBee, type PixelBeeState } from './ui/HiveDagView.js'
import { ScreenshotReel } from './ui/ScreenshotReel.js'
import { LandDiffModal, type LandDiffRpcRequest } from './ui/LandDiffModal.js'
import { EnvDrawer, type EnvDrawerProps, type EnvDrawerRpcRequest, type EnvDrawerTab } from './ui/EnvDrawer.js'
import { TriageInbox, type TriageInboxProps } from './ui/TriageInbox.js'
import { registerSwarmSurfaces, type SwarmSessionsSource, type SwarmSurfacesContext } from './ui/Surfaces.js'

export { EnvDrawer, TriageInbox }
export type { EnvDrawerProps, EnvDrawerTab, TriageInboxProps }

const RELAY_AGENT_OPTIONS: readonly { readonly id: string; readonly label: string }[] = [
  { id: 'dsh', label: 'DSH 原生' },
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex CLI' },
  { id: 'gemini', label: 'Gemini CLI' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'wsl:dsh', label: 'DSH · WSL2 ext4' },
  { id: 'wsl:claude', label: 'Claude · WSL2 ext4' },
  { id: 'wsl:codex', label: 'Codex · WSL2 ext4' },
  { id: 'wsl:gemini', label: 'Gemini · WSL2 ext4' },
]

const PLUGIN_ID = 'dsh-swarm'
const TAB_KIND = 'dsh-swarm'
const RPC_CHANNEL = '/dsh-swarm'
const PROJECTION_KEY = 'dshSwarm'
const SUMMARY_PROJECTION_KEY = 'dshSwarmSummary'
const TELEMETRY_SSE_ROUTE = '/api/dsh-swarm/events'
const SSE_BASE_BACKOFF_MS = 1000
const SSE_MAX_BACKOFF_MS = 15_000
const MSG_COLLAPSE_THRESHOLD = 480

export type MainTab = 'overview' | 'board' | 'members' | 'hive'
type BoardFilterTab = 'all' | 'milestones' | 'member'

const MAIN_TAB_ORDER: readonly MainTab[] = ['overview', 'board', 'members', 'hive']
const FILTER_TAB_ORDER: readonly BoardFilterTab[] = ['all', 'milestones', 'member']

// ---------------------------------------------------------------------------
// Minimal Structural Client Types
// ---------------------------------------------------------------------------

interface RpcResultEnvelope {
  readonly ok: true
  readonly value: unknown
}

interface RpcErrorEnvelope {
  readonly ok: false
  readonly error: { readonly message: string }
}

interface UiWorkspaceLike {
  openSession(sessionId: string): void | Promise<unknown>
}

interface CommandUiScope {
  on(event: 'command/executed', listener: (sessionId: string, cmd: string, result: { readonly kind: string }) => void): () => void
}

interface SwarmClientContext {
  effect(fn: () => () => unknown, label: string): unknown
  inject(deps: readonly string[], ready: (scope: Record<string, unknown>) => void): void
  connection: {
    rpc: {
      call(
        channel: string,
        method: string,
        body: unknown,
        signal: AbortSignal,
      ): Promise<RpcResultEnvelope | RpcErrorEnvelope>
    }
  }
  sidebarRight: {
    openTabIn(sessionId: string, kind: string): void
  }
  sidebarRightTabs: {
    register(data: {
      readonly id: string
      readonly kind: string
      readonly priority?: 'extension' | 'builtin' | 'fallback'
      readonly title: (address: string) => string
      readonly guide?: readonly {
        readonly id: string
        readonly order: number
        readonly title: () => string
        readonly description?: () => string
        readonly icon?: ComponentType<{ readonly size?: number; readonly className?: string }>
      }[]
    }): () => void
  }
  slots: {
    inject(name: string, ready: () => unknown): unknown
    register(
      spec: { readonly name: string; readonly key?: string; readonly id?: string; readonly order?: number },
      render: ComponentType<Record<string, unknown>>,
    ): unknown
  }
}

type RpcRequest = <K extends SwarmRpcMethod>(
  method: K,
  params: SwarmRpcPayloads[K],
  signal: AbortSignal,
) => Promise<SwarmRpcReplies[K]>

export interface TelemetryStore {
  subscribe(sessionId: string, listener: () => void): () => void
  getSnapshot(sessionId: string): LiveTelemetryFrame | null
  dispose(): void
}

export interface ClientBridges {
  readonly request: RpcRequest
  readonly getSessions: () => SwarmSessionsSource | undefined
  readonly getUiWorkspace: () => UiWorkspaceLike | undefined
  readonly openTab: (sessionId: string) => void
  readonly subscribeSessionsChange: (listener: () => void) => () => void
  readonly subscribeTelemetry?: (sessionId: string, listener: () => void) => () => void
  readonly getTelemetrySnapshot?: (sessionId: string) => LiveTelemetryFrame | null
  readonly prefillComposer?: (sessionId: string, text: string) => boolean
  readonly focusComposer?: (sessionId: string) => void
}

// ---------------------------------------------------------------------------
// Single-Connection Multiplexed SSE Telemetry Store
// ---------------------------------------------------------------------------

interface EventSourceLike {
  onopen: ((ev: Event) => void) | null
  onmessage: ((ev: MessageEvent) => void) | null
  onerror: ((ev: Event) => void) | null
  addEventListener(type: string, listener: (ev: MessageEvent) => void): void
  removeEventListener(type: string, listener: (ev: MessageEvent) => void): void
  close(): void
}

type EventSourceFactory = (url: string) => EventSourceLike

interface TelemetryChannel {
  readonly listeners: Set<() => void>
  source: EventSourceLike | null
  frameHandler: ((ev: MessageEvent) => void) | null
  reconnectTimer: ReturnType<typeof setTimeout> | null
  attempt: number
  snapshot: LiveTelemetryFrame | null
  disposed: boolean
}

function parseTelemetryFrame(raw: unknown): LiveTelemetryFrame | null {
  if (typeof raw !== 'string' || raw.length === 0) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const rec = parsed as Record<string, unknown>
    if (rec.v !== 1 || typeof rec.sessionId !== 'string') return null
    if (!rec.workers || typeof rec.workers !== 'object') return null
    if (!rec.tokenTotals || typeof rec.tokenTotals !== 'object') return null
    return parsed as LiveTelemetryFrame
  } catch {
    return null
  }
}

export function createTelemetryStore(options?: {
  readonly eventSourceFactory?: EventSourceFactory
  readonly route?: string
  readonly baseBackoffMs?: number
  readonly maxBackoffMs?: number
}): TelemetryStore {
  const route = options?.route ?? TELEMETRY_SSE_ROUTE
  const baseBackoffMs = options?.baseBackoffMs ?? SSE_BASE_BACKOFF_MS
  const maxBackoffMs = options?.maxBackoffMs ?? SSE_MAX_BACKOFF_MS
  const channels = new Map<string, TelemetryChannel>()

  const getFactory = (): EventSourceFactory | null => {
    if (options?.eventSourceFactory) return options.eventSourceFactory
    if (typeof EventSource === 'undefined') return null
    return (url: string) => new EventSource(url, { withCredentials: true }) as unknown as EventSourceLike
  }

  const notify = (ch: TelemetryChannel) => {
    for (const listener of Array.from(ch.listeners)) {
      listener()
    }
  }

  const clearTimer = (ch: TelemetryChannel) => {
    if (ch.reconnectTimer !== null) {
      clearTimeout(ch.reconnectTimer)
      ch.reconnectTimer = null
    }
  }

  const closeSource = (ch: TelemetryChannel) => {
    if (ch.source) {
      ch.source.onopen = null
      ch.source.onmessage = null
      ch.source.onerror = null
      if (ch.frameHandler) {
        try {
          ch.source.removeEventListener('telemetry', ch.frameHandler)
          ch.source.removeEventListener('snapshot', ch.frameHandler)
        } catch {
          // Ignore removeEventListener errors during teardown
        }
      }
      try {
        ch.source.close()
      } catch {
        // Ignore close errors during teardown
      }
      ch.source = null
      ch.frameHandler = null
    }
  }

  const scheduleReconnect = (sessionId: string, ch: TelemetryChannel) => {
    if (ch.disposed || ch.listeners.size === 0 || ch.reconnectTimer !== null) return
    const delay = Math.min(maxBackoffMs, baseBackoffMs * Math.pow(2, Math.min(ch.attempt, 6)))
    ch.attempt += 1
    ch.reconnectTimer = setTimeout(() => {
      ch.reconnectTimer = null
      if (!ch.disposed && ch.listeners.size > 0) {
        connect(sessionId, ch)
      }
    }, delay)
  }

  const connect = (sessionId: string, ch: TelemetryChannel) => {
    if (ch.disposed || ch.listeners.size === 0 || ch.source !== null) return
    const factory = getFactory()
    if (!factory) return
    clearTimer(ch)

    const url = `${route}?sessionId=${encodeURIComponent(sessionId)}`
    let es: EventSourceLike
    try {
      es = factory(url)
    } catch {
      scheduleReconnect(sessionId, ch)
      return
    }
    ch.source = es

    const handleFrameEvent = (ev: MessageEvent) => {
      if (ch.disposed || ch.source !== es) return
      const frame = parseTelemetryFrame(ev.data)
      if (!frame) return
      ch.attempt = 0
      ch.snapshot = frame
      notify(ch)
    }
    ch.frameHandler = handleFrameEvent

    es.onopen = () => {
      if (ch.disposed || ch.source !== es) return
      ch.attempt = 0
    }
    es.onmessage = handleFrameEvent
    es.addEventListener('telemetry', handleFrameEvent)
    es.addEventListener('snapshot', handleFrameEvent)
    es.onerror = () => {
      if (ch.disposed || ch.source !== es) return
      closeSource(ch)
      scheduleReconnect(sessionId, ch)
    }
  }

  const subscribe = (sessionId: string, listener: () => void): (() => void) => {
    if (!sessionId) return () => {}
    let ch = channels.get(sessionId)
    if (!ch) {
      ch = {
        listeners: new Set(),
        source: null,
        frameHandler: null,
        reconnectTimer: null,
        attempt: 0,
        snapshot: null,
        disposed: false,
      }
      channels.set(sessionId, ch)
    }
    ch.listeners.add(listener)
    if (ch.source === null && ch.reconnectTimer === null) {
      connect(sessionId, ch)
    }

    let unsubscribed = false
    return () => {
      if (unsubscribed) return
      unsubscribed = true
      const current = channels.get(sessionId)
      if (!current) return
      current.listeners.delete(listener)
      if (current.listeners.size === 0) {
        current.disposed = true
        clearTimer(current)
        closeSource(current)
        channels.delete(sessionId)
      }
    }
  }

  const getSnapshot = (sessionId: string): LiveTelemetryFrame | null => {
    if (!sessionId) return null
    return channels.get(sessionId)?.snapshot ?? null
  }

  const dispose = () => {
    for (const ch of channels.values()) {
      ch.disposed = true
      clearTimer(ch)
      closeSource(ch)
      ch.listeners.clear()
    }
    channels.clear()
  }

  return { subscribe, getSnapshot, dispose }
}

const sharedFallbackTelemetryStore = createTelemetryStore()

// ---------------------------------------------------------------------------
// Unified Chinese Microcopy Maps (aligned with `locale/zh.json` & `tokens.css`)
// ---------------------------------------------------------------------------

const HANDOFF_STATUS_LABEL: Readonly<Record<HandoffStatus, string>> = {
  idle: '空闲',
  active: '执行中',
  paused: '已暂停',
  done: '已完成',
  cancelled: '已终止',
}

const MODE_LABEL: Readonly<Record<HandoffMode, string>> = {
  swarm: 'Swarm 蜂群',
  boost: 'Boost 攻坚',
  teamwork: 'Teamwork 团队',
  fast: 'Fast 极速',
}

const ROLE_LABEL: Readonly<Record<MemberRole, string>> = {
  coordinator: '协调者',
  worker: '执行者',
  verifier: '验证者',
  critic: '攻坚专家',
}

const AUTHOR_ROLE_LABEL: Readonly<Record<AuthorRole, string>> = {
  coordinator: '协调者',
  worker: '执行者',
  verifier: '验证者',
  critic: '攻坚专家',
  human: '人工',
  system: '系统',
}

const MEMBER_STATE_LABEL: Readonly<Record<MemberState, string>> = {
  working: '工作中',
  waiting: '休眠等待',
  stopped: '已停驻',
  killed: '已终止',
}

const LIVE_PHASE_LABEL: Readonly<Record<LiveWorkerPhase, string>> = {
  idle: '空闲',
  thinking: '思考中',
  tool: '执行工具',
  streaming: '流式输出',
}

const TASK_STATUS_LABEL: Readonly<Record<TaskStatus, string>> = {
  pending: '待办',
  in_progress: '进行中',
  verifying: '验收中',
  done: '已完成',
  blocked: '阻塞',
}

const TAG_LABEL: Readonly<Record<BoardTag, string>> = {
  note: '',
  done: '完成',
  checkpoint: '检查点',
  blocked: '阻塞',
  stall: '停滞',
  claim: '认领',
  decision: '决策',
}

interface LaunchpadPreset {
  readonly mode: HandoffMode
  readonly title: string
  readonly badge: string
  readonly desc: string
  readonly prefix: string
  readonly placeholder: string
}

const LAUNCHPAD_PRESETS: readonly LaunchpadPreset[] = [
  {
    mode: 'swarm',
    title: 'Swarm 智能蜂群',
    badge: '推荐',
    desc: '按 1 / 2 / 3+ 规模自适应并行切片与独立只读验收',
    prefix: '/handoff ',
    placeholder: '例如：重构认证中间件并补齐边界单测与文档',
  },
  {
    mode: 'teamwork',
    title: 'Teamwork 依赖协作',
    badge: 'DAG',
    desc: '先规划结构化里程碑 DAG，再按依赖与检查点推进',
    prefix: '/handoff --team ',
    placeholder: '例如：拆解前后端接口、数据库迁移与集成验收里程碑',
  },
  {
    mode: 'boost',
    title: 'Boost 深度质询',
    badge: '高推理',
    desc: '高推理模型 + 对抗评审专家四步闭环攻坚',
    prefix: '/handoff --boost ',
    placeholder: '例如：定位并发死锁根因并给出可验证修复方案',
  },
  {
    mode: 'fast',
    title: 'Fast 极速直办',
    badge: '免澄清',
    desc: '跳过澄清提问，直接锁定合理假设快速闭环',
    prefix: '/handoff --fast ',
    placeholder: '例如：给导出接口添加 CSV 选项并跑通现有测试',
  },
]

const EMPTY_TOTALS: TokenTotals = {
  input: 0,
  cachedInput: 0,
  output: 0,
  reasoning: 0,
  estimatedCostUsd: 0,
}

function depChipClass(status: TaskStatus | undefined): string {
  if (status === 'done') return 'sw-dep-chip sw-dep-chip-done'
  if (status === 'blocked') return 'sw-dep-chip sw-dep-chip-blocked'
  return 'sw-dep-chip'
}

function tagPillClass(tag: BoardTag): string {
  switch (tag) {
    case 'done': return 'sw-pill sw-pill-ok'
    case 'checkpoint': return 'sw-pill sw-pill-accent'
    case 'blocked': return 'sw-pill sw-pill-danger'
    case 'stall': return 'sw-pill sw-pill-warn'
    case 'decision': return 'sw-pill sw-pill-boost'
    case 'claim': return 'sw-pill sw-pill-accent'
    default: return 'sw-pill'
  }
}

function rolePillClass(role: MemberRole | AuthorRole): string {
  switch (role) {
    case 'coordinator': return 'sw-pill sw-pill-role-coordinator'
    case 'worker': return 'sw-pill sw-pill-role-worker'
    case 'verifier': return 'sw-pill sw-pill-role-verifier'
    case 'critic': return 'sw-pill sw-pill-role-critic'
    case 'human': return 'sw-pill sw-pill-role-human'
    default: return 'sw-pill sw-pill-role-system'
  }
}

function statusDotClass(status: HandoffStatus): string {
  switch (status) {
    case 'active': return 'sw-ag-live-dot sw-ag-live-dot-ok'
    case 'paused': return 'sw-ag-live-dot sw-ag-live-dot-warn'
    case 'cancelled': return 'sw-ag-live-dot sw-ag-live-dot-bad'
    case 'done': return 'sw-ag-live-dot sw-ag-live-dot-done'
    default: return 'sw-ag-live-dot'
  }
}

function mapMemberToBeeState(member: RosterMember | undefined, isLiveActive = false): PixelBeeState {
  if (!member) return 'waiting'
  if (member.state === 'killed') return 'killed'
  if (isLiveActive || member.state === 'working') return 'working'
  if (member.landed) return 'landed'
  if (member.state === 'stopped') return 'paused'
  return 'waiting'
}

function formatTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return ''
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0'
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`
  return String(Math.round(count))
}

function formatRatioPct(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0%'
  const clamped = Math.min(1, Math.max(0, ratio))
  return `${Math.round(clamped * 100)}%`
}

function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0'
  if (amount < 0.01) return `$${amount.toFixed(4)}`
  return `$${amount.toFixed(2)}`
}

function formatElapsed(startedAt: number | null | undefined, nowMs: number): string {
  if (!startedAt || !Number.isFinite(startedAt) || startedAt <= 0) return ''
  const sec = Math.max(0, Math.floor((nowMs - startedAt) / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  return `${min}m${rem < 10 ? '0' : ''}${rem}s`
}

function formatDurationMs(startedAt: number, finishedAt: number | undefined): string {
  if (!finishedAt || finishedAt < startedAt) return ''
  const ms = finishedAt - startedAt
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function shortenPath(p: string): string {
  const normalized = p.replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length <= 3) return p
  return `…/${parts.slice(-3).join('/')}`
}

function summarizeLine(raw: string, maxLen = 78): string {
  const compact = raw
    .replace(/\r?\n+/g, ' ')
    .replace(/^\s*(?:@[a-z0-9][a-z0-9_-]{0,23}[\s,;:]*)+\[(?:done|checkpoint|blocked|stall|claim|decision)\]\s*/i, '')
    .replace(/^\s*\[(?:done|checkpoint|blocked|stall|claim|decision)\]\s*/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  if (compact.length <= maxLen) return compact
  return `${compact.slice(0, maxLen - 1)}…`
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\s+/g, '-')
  return (cleaned || 'dsh-swarm-report').slice(0, 48)
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as { tagName?: string; isContentEditable?: boolean }
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : ''
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return el.isContentEditable === true
}

function findHostComposerTextarea(): HTMLTextAreaElement | null {
  if (typeof document === 'undefined') return null
  const nodes = document.querySelectorAll('textarea')
  for (const node of nodes) {
    if (node.closest('.sw-panel') || node.closest('.sw-modal-root') || node.closest('.sw-scope')) continue
    if (node.disabled || node.readOnly) continue
    return node
  }
  return null
}

function focusHostComposer(): void {
  findHostComposerTextarea()?.focus()
}

function prefillHostComposer(text: string): boolean {
  const target = findHostComposerTextarea()
  if (!target) return false
  try {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    if (setter) setter.call(target, text)
    else target.value = text
    target.dispatchEvent(new Event('input', { bubbles: true }))
    target.focus()
    target.setSelectionRange(text.length, text.length)
    return true
  } catch {
    return false
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', 'true')
      ta.style.position = 'fixed'
      ta.style.left = '-9999px'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(ta)
      return ok
    } catch {
      return false
    }
  }
  return false
}

function downloadMarkdownFile(filename: string, markdown: string): boolean {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return false
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false
  try {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.rel = 'noopener'
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    return true
  } catch {
    return false
  }
}

function resolveLatestLandEntry(member: RosterMember, state: SwarmStateView): RollbackEntry | null {
  if (!member.landed) return null
  if (member.landHistory && member.landHistory.length > 0) {
    for (let i = member.landHistory.length - 1; i >= 0; i -= 1) {
      const item = member.landHistory[i]
      if (!item.rolledBack) return item
    }
  }
  if (state.landHistory && state.landHistory.length > 0) {
    for (let i = state.landHistory.length - 1; i >= 0; i -= 1) {
      const item = state.landHistory[i]
      if (item.member === member.name && !item.rolledBack) return item
    }
  }
  if (member.lastLandId) {
    return {
      landId: member.lastLandId,
      member: member.name,
      landedAt: member.updatedAt,
      files: [],
    }
  }
  return null
}

function budgetToneClass(budgetDisplayPct: number): string {
  if (budgetDisplayPct >= 100) return 'sw-budget-crit'
  if (budgetDisplayPct >= 80) return 'sw-budget-warn'
  return 'sw-budget-ok'
}

// ---------------------------------------------------------------------------
// Antigravity-Native Lightweight Inline SVG Icons & Pixel-Bee Primitives
// ---------------------------------------------------------------------------

function SwarmIcon({ size = 16, className }: { readonly size?: number; readonly className?: string }) {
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

function ChevronIcon({ open }: { readonly open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {open ? <polyline points="6 9 12 15 18 9" /> : <polyline points="9 18 15 12 9 6" />}
    </svg>
  )
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  )
}

function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  )
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  )
}

function ActivityPulseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <line x1="20" y1="20" x2="16.2" y2="16.2" />
    </svg>
  )
}

/** Antigravity multi-segment `18×18` SVG progress donut ring (done green / active blue / blocked gold). */
function ProgressRing({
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
function TaskStateGlyph({ status }: { readonly status: TaskStatus }) {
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
function OnboardHiveIllustration() {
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
// Message Text Tokenizer (`file:line` code pills, `LLMnotBook` citations, `@mention`, `#seq`)
// ---------------------------------------------------------------------------

const FILE_LINE_RE = /^(?:[A-Za-z]:[\\/])?[A-Za-z0-9_.\-/\\]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|css|scss|md|yml|yaml|sh|ps1|py|rs|go|java|sql|html|svg):\d+(?:-\d+)?$/i
const INLINE_TOKEN_RE = /`([^`\r\n]{1,160})`|\[(LLMnotBook|notebook|记忆)(?::([^\]\r\n]{1,80}))?\]|(?:(?<![A-Za-z0-9._-])@([a-z0-9][a-z0-9_-]{0,23})(?![A-Za-z0-9_-]|\.[A-Za-z]))|(?<![A-Za-z0-9])#(\d{1,6})(?![A-Za-z0-9])/gi

function renderRichMessage(text: string, onJumpSeq: (seq: number) => void): ReactNode[] {
  const nodes: ReactNode[] = []
  let lastIndex = 0
  INLINE_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  let keyIdx = 0

  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    if (match[1] !== undefined) {
      const code = match[1]
      const isFileRef = FILE_LINE_RE.test(code.trim())
      nodes.push(
        <code
          key={`c-${keyIdx++}`}
          className={isFileRef ? 'sw-code-ref sw-file-ref' : 'sw-code-ref'}
          title={isFileRef ? `代码位置引用：${code}` : undefined}
        >
          {code}
        </code>,
      )
    } else if (match[2] !== undefined) {
      const label = match[3] ? `${match[2]}: ${match[3]}` : match[2]
      nodes.push(
        <span key={`nb-${keyIdx++}`} className="sw-nb-cite" title={`LLMnotBook 记忆引用：${label}`}>
          {label}
        </span>,
      )
    } else if (match[4] !== undefined) {
      nodes.push(
        <span key={`m-${keyIdx++}`} className="sw-mention">
          @{match[4]}
        </span>,
      )
    } else if (match[5] !== undefined) {
      const seqNum = Number.parseInt(match[5], 10)
      nodes.push(
        <button
          key={`s-${keyIdx++}`}
          type="button"
          className="sw-seq-ref"
          title={`跳转到消息 #${seqNum}`}
          onClick={() => onJumpSeq(seqNum)}
        >
          #{seqNum}
        </button>,
      )
    }
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}

// ---------------------------------------------------------------------------
// Reactive Projection & Multiplexed Telemetry Hooks (zero polling!)
// ---------------------------------------------------------------------------

function readProjection<T>(sessions: SwarmSessionsSource | undefined, sessionId: string, key: string): T | null {
  if (!sessions || !sessionId) return null
  const val = sessions.list.getSnapshot().projectionsBySession?.[sessionId]?.values?.[key]
  return val && typeof val === 'object' ? (val as T) : null
}

function useSessionProjection<T>(bridges: ClientBridges, sessionId: string, key: string): T | null {
  const subscribe = useMemo(() => {
    return (onChange: () => void) => {
      let currentSessions: SwarmSessionsSource | undefined
      let offList: (() => void) | undefined

      const syncListSubscription = () => {
        const nextSessions = bridges.getSessions()
        if (nextSessions === currentSessions) return
        if (offList) {
          offList()
          offList = undefined
        }
        currentSessions = nextSessions
        if (currentSessions) {
          offList = currentSessions.list.subscribe(onChange)
        }
      }

      syncListSubscription()
      const offSessionsChange = bridges.subscribeSessionsChange(() => {
        syncListSubscription()
        onChange()
      })

      return () => {
        offSessionsChange()
        if (offList) offList()
      }
    }
  }, [bridges])

  const getSnapshot = useMemo(() => {
    return () => readProjection<T>(bridges.getSessions(), sessionId, key)
  }, [bridges, sessionId, key])

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

function resolveApprovalExpiresAtMs(attention: AwaitingHumanState): number | null {
  if (typeof attention.expiresAtMs === 'number' && Number.isFinite(attention.expiresAtMs) && attention.expiresAtMs > 0) {
    return attention.expiresAtMs
  }
  if (typeof attention.expiresAt === 'string' && attention.expiresAt.length > 0) {
    const parsed = Date.parse(attention.expiresAt)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

function useLiveTelemetry(bridges: ClientBridges, sessionId: string, enabled = true): LiveTelemetryFrame | null {
  const subscribeFn = bridges.subscribeTelemetry ?? sharedFallbackTelemetryStore.subscribe
  const snapshotFn = bridges.getTelemetrySnapshot ?? sharedFallbackTelemetryStore.getSnapshot

  const subscribe = useMemo(() => {
    if (!sessionId || !enabled) return () => () => {}
    return (listener: () => void) => subscribeFn(sessionId, listener)
  }, [subscribeFn, sessionId, enabled])

  const getSnapshot = useMemo(() => {
    if (!sessionId) return () => null
    return () => snapshotFn(sessionId)
  }, [snapshotFn, sessionId])

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

function useNowTick(active: boolean, intervalMs = 1000): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  useEffect(() => {
    if (!active || typeof window === 'undefined') return undefined
    setNowMs(Date.now())
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [active, intervalMs])
  return nowMs
}

// ---------------------------------------------------------------------------
// Shadow Verification & Human Attention Banners
// ---------------------------------------------------------------------------

function ShadowVerifyStrip({ status }: { readonly status: ShadowVerifyStatus }) {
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

function AttentionBanner({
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

interface OverflowMenuItem {
  readonly id: string
  readonly label: string
  readonly variant?: 'default' | 'boost' | 'unland' | 'danger'
  readonly disabled?: boolean
  readonly separatorBefore?: boolean
  readonly onSelect: () => void
}

function OverflowMenu({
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

// ---------------------------------------------------------------------------
// Antigravity-Inspired 4-Tab Right-Sidebar Panel (`蜂群协作`)
// ---------------------------------------------------------------------------

export function SwarmPanel({
  sessionId,
  bridges,
  defaultTab = 'overview',
}: {
  readonly sessionId: string
  readonly bridges: ClientBridges
  readonly defaultTab?: MainTab
}) {
  const projected = useSessionProjection<SwarmStateView>(bridges, sessionId, PROJECTION_KEY)
  const summaryProjected = useSessionProjection<SwarmSummaryView>(bridges, sessionId, SUMMARY_PROJECTION_KEY)
  const [fallbackState, setFallbackState] = useState<SwarmStateView | null>(null)
  const effectiveStatus = projected?.status ?? fallbackState?.status ?? summaryProjected?.status
  const telemetryEnabled = Boolean(sessionId)
  const telemetry = useLiveTelemetry(bridges, sessionId, telemetryEnabled)
  const [resolvedQuestionId, setResolvedQuestionId] = useState<string | null>(null)
  const rawPendingQuestion = telemetry?.pendingQuestion ?? null
  const pendingQuestion = rawPendingQuestion && rawPendingQuestion.id !== resolvedQuestionId
    ? rawPendingQuestion
    : null

  const [mainTab, setMainTab] = useState<MainTab>(defaultTab)
  const [olderPosts, setOlderPosts] = useState<readonly BoardMessage[]>([])
  const [hasMoreOlder, setHasMoreOlder] = useState<boolean>(false)
  const [planOpen, setPlanOpen] = useState<boolean>(true)
  const [filterTab, setFilterTab] = useState<BoardFilterTab>('all')
  const [memberFilter, setMemberFilter] = useState<string>('')
  const [boardQuery, setBoardQuery] = useState<string>('')
  const [memberQuery, setMemberQuery] = useState<string>('')
  const [showRetired, setShowRetired] = useState<boolean>(false)
  const [expandedMsgs, setExpandedMsgs] = useState<ReadonlySet<number>>(() => new Set())
  const [highlightSeq, setHighlightSeq] = useState<number | null>(null)
  const [landTarget, setLandTarget] = useState<RosterMember | null>(null)
  const [draft, setDraft] = useState<string>('')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState<string>('')
  const [notice, setNotice] = useState<string>('')

  // Progressive-disclosure states
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null)
  const [envDrawerOpen, setEnvDrawerOpen] = useState<boolean>(false)
  const [envDrawerTab, setEnvDrawerTab] = useState<EnvDrawerTab>('routing')
  const [activeChannel, setActiveChannel] = useState<string>('')
  const [telemetryDetailsOpen, setTelemetryDetailsOpen] = useState<boolean>(() => {
    const initialBudget = telemetry?.budgetPct ?? projected?.metrics.budgetPct ?? summaryProjected?.budgetPct ?? 0
    return Math.round(initialBudget * 100) >= 80
  })

  // Launchpad state (empty/idle session)
  const [launchMode, setLaunchMode] = useState<HandoffMode>('swarm')
  const [launchGoal, setLaunchGoal] = useState<string>('')

  // Safety 2-step confirmation states
  const [confirmCancelOpen, setConfirmCancelOpen] = useState<boolean>(false)
  const [confirmKillMember, setConfirmKillMember] = useState<string | null>(null)

  // Inline member drawers & universal steering / routing / relay states
  const [openActivityMembers, setOpenActivityMembers] = useState<ReadonlySet<string>>(() => new Set())
  const [steerMember, setSteerMember] = useState<string | null>(null)
  const [steerDraft, setSteerDraft] = useState<string>('')
  const [rejectMember, setRejectMember] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState<string>('')
  const [rejectForceBoost, setRejectForceBoost] = useState<boolean>(false)
  const [switchModelMember, setSwitchModelMember] = useState<string | null>(null)
  const [switchModelInput, setSwitchModelInput] = useState<string>('')
  const [switchProviderInput, setSwitchProviderInput] = useState<string>('')
  const [relayMember, setRelayMember] = useState<string | null>(null)
  const [relayTargetAgent, setRelayTargetAgent] = useState<string>('claude')
  const [relayNote, setRelayNote] = useState<string>('')

  const mountedRef = useRef<boolean>(true)
  const draftRef = useRef<HTMLTextAreaElement | null>(null)
  const launchGoalRef = useRef<HTMLTextAreaElement | null>(null)
  const msgRefs = useRef<Map<number, HTMLElement>>(new Map())
  const activeControllersRef = useRef<Set<AbortController>>(new Set())
  const jumpTimersRef = useRef<number[]>([])

  const clearJumpTimers = () => {
    if (typeof window === 'undefined') return
    for (const id of jumpTimersRef.current) window.clearTimeout(id)
    jumpTimersRef.current = []
  }

  const state = projected ?? fallbackState
  const awaitingHuman: AwaitingHumanState | null =
    telemetry?.awaitingHuman ?? summaryProjected?.awaitingHuman ?? state?.awaitingHuman ?? null

  const approvalExpiresAtMs = awaitingHuman?.kind === 'approval' ? resolveApprovalExpiresAtMs(awaitingHuman) : null
  const hasLiveClock = Boolean(
    approvalExpiresAtMs !== null
    || state?.members.some((m) => m.state === 'working')
    || (telemetry && Object.values(telemetry.workers).some((w) => w.currentTool !== null || w.phase === 'thinking' || w.phase === 'streaming')),
  )
  const nowMs = useNowTick(hasLiveClock, 1000)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearJumpTimers()
      for (const ac of activeControllersRef.current) ac.abort()
      activeControllersRef.current.clear()
    }
  }, [])

  // Reset per-session & per-handoff state cleanly so rapid session switching leaves zero stale bleed
  const handoffId = state?.handoffId ?? ''
  useEffect(() => {
    setFallbackState(null)
    setDraft('')
    setOlderPosts([])
    setHasMoreOlder(false)
    setFilterTab('all')
    setMemberFilter('')
    setBoardQuery('')
    setMemberQuery('')
    setShowRetired(false)
    setExpandedMsgs(new Set())
    setHighlightSeq(null)
    setLandTarget(null)
    setConfirmCancelOpen(false)
    setConfirmKillMember(null)
    setOpenActivityMembers(new Set())
    setOpenMenuKey(null)
    setActiveChannel('')
    setEnvDrawerOpen(false)
    setSteerMember(null)
    setSteerDraft('')
    setRejectMember(null)
    setRejectReason('')
    setRejectForceBoost(false)
    setSwitchModelMember(null)
    setSwitchModelInput('')
    setSwitchProviderInput('')
    setRelayMember(null)
    setRelayNote('')
    setResolvedQuestionId(null)
    setError('')
    setNotice('')
  }, [sessionId])

  useEffect(() => {
    setOlderPosts([])
    setHasMoreOlder(false)
    setFilterTab('all')
    setMemberFilter('')
    setBoardQuery('')
    setMemberQuery('')
    setShowRetired(false)
    setExpandedMsgs(new Set())
    setHighlightSeq(null)
    setLandTarget(null)
    setConfirmCancelOpen(false)
    setConfirmKillMember(null)
    setOpenActivityMembers(new Set())
    setOpenMenuKey(null)
    setActiveChannel('')
    setSteerMember(null)
    setSteerDraft('')
    setRejectMember(null)
    setRejectReason('')
    setRejectForceBoost(false)
    setSwitchModelMember(null)
    setSwitchModelInput('')
    setSwitchProviderInput('')
    setRelayMember(null)
    setRelayNote('')
    setError('')
    setNotice('')
  }, [handoffId])

  useEffect(() => {
    setOpenMenuKey(null)
  }, [mainTab])

  useEffect(() => {
    if (state && state.truncatedBeforeSeq > 0 && olderPosts.length === 0) {
      setHasMoreOlder(true)
    }
  }, [state?.truncatedBeforeSeq, olderPosts.length])

  // Global Alt+1..4 keyboard tab switch (ignoring inputs/textareas/IME composing)
  const handlePanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return
    if (isEditableElement(e.target)) return
    const idx = e.key === '1' ? 0 : e.key === '2' ? 1 : e.key === '3' ? 2 : e.key === '4' ? 3 : -1
    if (idx >= 0) {
      e.preventDefault()
      setMainTab(MAIN_TAB_ORDER[idx])
    }
  }

  const callRpc = useCallback(async <K extends SwarmRpcMethod>(
    key: string,
    method: K,
    params: SwarmRpcPayloads[K],
    onSuccess: (reply: SwarmRpcReplies[K]) => void,
  ): Promise<void> => {
    const ac = new AbortController()
    let timedOut = false
    const timeoutId = typeof window !== 'undefined'
      ? window.setTimeout(() => {
          timedOut = true
          ac.abort()
        }, 15_000)
      : undefined
    activeControllersRef.current.add(ac)
    setBusyKey(key)
    setError('')
    setNotice('')
    try {
      const reply = await bridges.request(method, params, ac.signal)
      if (!mountedRef.current || ac.signal.aborted) return
      onSuccess(reply)
    } catch (err) {
      if (!mountedRef.current) return
      if (timedOut) {
        setError('请求超时，请检查连接后重试。')
      } else if (!ac.signal.aborted) {
        setError(err instanceof Error ? err.message : '操作失败，请重试。')
      }
    } finally {
      if (timeoutId !== undefined && typeof window !== 'undefined') window.clearTimeout(timeoutId)
      activeControllersRef.current.delete(ac)
      if (mountedRef.current) setBusyKey(null)
    }
  }, [bridges])

  const landDiffRequest = useMemo<LandDiffRpcRequest>(() => {
    return (async (method, params, signal) => {
      return await bridges.request(method, params, signal)
    }) as LandDiffRpcRequest
  }, [bridges])

  const envDrawerRequest = useMemo<EnvDrawerRpcRequest>(() => {
    return (async (method, params, signal) => {
      return await bridges.request(method, params, signal)
    }) as EnvDrawerRpcRequest
  }, [bridges])

  const refreshState = () => {
    void callRpc('refresh', 'getState', { sessionId }, (reply) => {
      setFallbackState(reply.state)
    })
  }

  const silentRefreshFallback = () => {
    if (projected !== null) return
    const ac = new AbortController()
    activeControllersRef.current.add(ac)
    void bridges.request('getState', { sessionId }, ac.signal)
      .then((reply) => {
        if (mountedRef.current && !ac.signal.aborted) setFallbackState(reply.state)
      })
      .catch(() => { /* ignore silent fallback refresh failure */ })
      .finally(() => { activeControllersRef.current.delete(ac) })
  }

  // Initial pull if projection hasn't arrived yet (cold session load)
  useEffect(() => {
    if (projected === null) {
      const ac = new AbortController()
      void bridges.request('getState', { sessionId }, ac.signal)
        .then((reply) => {
          if (mountedRef.current) setFallbackState(reply.state)
        })
        .catch(() => { /* keep empty state quietly on initial probe failure */ })
      return () => ac.abort()
    }
    return undefined
  }, [bridges, sessionId, projected === null])

  const taskStatusById = useMemo(() => {
    const map = new Map<string, TaskStatus>()
    if (!state) return map
    for (const t of state.plan) map.set(t.id, t.status)
    return map
  }, [state])

  const memberByName = useMemo(() => {
    const map = new Map<string, RosterMember>()
    if (!state) return map
    for (const m of state.members) map.set(m.name.toLowerCase(), m)
    return map
  }, [state])

  const mergedBoard = useMemo<BoardMessage[]>(() => {
    if (!state) return []
    if (olderPosts.length === 0) return state.board
    const bySeq = new Map<number, BoardMessage>()
    for (const p of olderPosts) bySeq.set(p.seq, p)
    for (const p of state.board) bySeq.set(p.seq, p)
    return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq)
  }, [state, olderPosts])

  const latestMsgByAuthor = useMemo(() => {
    const map = new Map<string, BoardMessage>()
    for (const msg of mergedBoard) {
      map.set(msg.author.toLowerCase(), msg)
    }
    return map
  }, [mergedBoard])

  const availableChannels = useMemo<string[]>(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const msg of mergedBoard) {
      const ch = (msg.channel || 'main').trim()
      if (!ch || seen.has(ch)) continue
      seen.add(ch)
      out.push(ch)
    }
    return out
  }, [mergedBoard])
  const hasNonMainChannels = availableChannels.some((ch) => ch !== 'main')

  const filteredBoard = useMemo<BoardMessage[]>(() => {
    let list = mergedBoard
    if (hasNonMainChannels && activeChannel) {
      list = list.filter((msg) => (msg.channel || 'main') === activeChannel)
    }
    if (filterTab === 'milestones') {
      list = list.filter((msg) => msg.tag !== 'note')
    } else if (filterTab === 'member' && memberFilter) {
      const target = memberFilter.toLowerCase()
      list = list.filter(
        (msg) => msg.author.toLowerCase() === target || msg.mentions.some((m) => m === target || m === 'all'),
      )
    }
    const q = boardQuery.trim().toLowerCase()
    if (q) {
      const qSeq = q.startsWith('#') ? Number.parseInt(q.slice(1), 10) : Number.NaN
      list = list.filter(
        (msg) =>
          (Number.isFinite(qSeq) && msg.seq === qSeq)
          || msg.author.toLowerCase().includes(q)
          || msg.text.toLowerCase().includes(q)
          || msg.mentions.some((m) => m.toLowerCase().includes(q)),
      )
    }
    return list
  }, [mergedBoard, hasNonMainChannels, activeChannel, filterTab, memberFilter, boardQuery])

  const handleMainTabKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const idx = MAIN_TAB_ORDER.indexOf(mainTab)
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % MAIN_TAB_ORDER.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + MAIN_TAB_ORDER.length) % MAIN_TAB_ORDER.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = MAIN_TAB_ORDER.length - 1
    if (nextIdx >= 0) {
      e.preventDefault()
      setMainTab(MAIN_TAB_ORDER[nextIdx])
    }
  }

  const handleFilterKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = FILTER_TAB_ORDER.indexOf(filterTab)
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % FILTER_TAB_ORDER.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + FILTER_TAB_ORDER.length) % FILTER_TAB_ORDER.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = FILTER_TAB_ORDER.length - 1
    if (nextIdx >= 0) {
      e.preventDefault()
      const nextTab = FILTER_TAB_ORDER[nextIdx]
      setFilterTab(nextTab)
      if (nextTab === 'member' && !memberFilter && state && state.members.length > 0) {
        setMemberFilter(state.members[0].name)
      }
    }
  }

  const handleLoadOlder = () => {
    if (!state || mergedBoard.length === 0) return
    const earliestSeq = mergedBoard[0].seq
    void callRpc('load-older', 'getBoardPage', { sessionId, beforeSeq: earliestSeq, limit: 50 }, (reply) => {
      setOlderPosts((prev) => {
        const bySeq = new Map<number, BoardMessage>()
        for (const p of reply.posts) bySeq.set(p.seq, p)
        for (const p of prev) bySeq.set(p.seq, p)
        return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq)
      })
      setHasMoreOlder(reply.hasMore)
    })
  }

  const handleJumpSeq = (seq: number) => {
    setMainTab('board')
    setFilterTab('all')
    setBoardQuery('')
    const existsInLoaded = mergedBoard.some((m) => m.seq === seq)
    if (!existsInLoaded) {
      setNotice(`消息 #${seq} 位于更早历史中，请先点击「加载更早消息」。`)
      return
    }
    setHighlightSeq(seq)
    clearJumpTimers()
    if (typeof window === 'undefined') return
    const reduced = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const scrollTimer = window.setTimeout(() => {
      const el = msgRefs.current.get(seq)
      if (el) el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' })
    }, 30)
    const clearTimer = window.setTimeout(() => {
      setHighlightSeq((curr) => (curr === seq ? null : curr))
    }, 2200)
    jumpTimersRef.current = [scrollTimer, clearTimer]
  }

  const handleFilterMember = (name: string) => {
    setMainTab('board')
    setFilterTab('member')
    setMemberFilter(name)
    setBoardQuery('')
  }

  const handleInsertMention = (name: string) => {
    const token = `@${name} `
    setDraft((prev) => (prev.includes(token) ? prev : `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${token}`))
    draftRef.current?.focus()
  }

  const handleSendHuman = () => {
    const text = draft.trim()
    if (!text) return
    const targetChannel = hasNonMainChannels && activeChannel ? activeChannel : 'main'
    void callRpc('post', 'postHumanMessage', { sessionId, text, channel: targetChannel }, (reply) => {
      setDraft('')
      if (reply.state) setFallbackState(reply.state)
      const wokeText = reply.woke.length > 0 ? `，已唤醒：${reply.woke.map((w) => `@${w}`).join('、')}` : ''
      setNotice(`已发布消息 #${reply.seq}${wokeText}`)
    })
  }

  const handleAnswerQuestion = (questionId: string, answer: string, selectedOptionIds?: readonly string[]) => {
    void callRpc(`answer-${questionId}`, 'answerQuestion', { sessionId, questionId, answer, selectedOptionIds }, (r) => {
      if (r.ok && r.resolved) {
        setResolvedQuestionId(questionId)
        const isAutoCard = questionId.startsWith('autodisp-') || questionId.startsWith('autoesc-')
        setNotice(isAutoCard ? '已提交选择。' : '已提交回复，协作将继续推进。')
        if (isAutoCard) refreshState()
      } else {
        setError(r.error || '提交答复失败，可能问题已过期。')
      }
    })
  }

  const handleSwitchModelSubmit = (workerName: string) => {
    const raw = switchModelInput.trim()
    if (!raw) return
    const slashIdx = raw.indexOf('/')
    const provider = switchProviderInput.trim() || (slashIdx > 0 ? raw.slice(0, slashIdx) : undefined)
    const model = slashIdx > 0 ? raw.slice(slashIdx + 1) : raw
    void callRpc(
      `switch-${workerName}`,
      'switchMemberModel',
      { sessionId, workerName, provider, model, pinSticky: true },
      (r) => {
        if (r.ok) {
          setSwitchModelMember(null)
          setSwitchModelInput('')
          setSwitchProviderInput('')
          setNotice(`已将 @${workerName} 切换至 ${r.model ? `${r.model.provider}/${r.model.model}` : model}（已锁定粘性缓存）。`)
          silentRefreshFallback()
        } else {
          setError(r.error || '切换模型/线路失败。')
        }
      },
    )
  }

  const handleRelaySubmit = (fromWorker: string) => {
    const targetAgent = relayTargetAgent.trim()
    if (!targetAgent) return
    void callRpc(
      `relay-${fromWorker}`,
      'relayToWorker',
      {
        sessionId,
        fromWorker,
        targetAgent,
        note: relayNote.trim() || undefined,
        includeDiff: true,
        keepSource: true,
      },
      (r) => {
        if (r.ok) {
          if (r.state) setFallbackState(r.state)
          setRelayMember(null)
          setRelayNote('')
          setNotice(`已将 @${fromWorker} 接力给 @${r.toWorker}（${r.targetAgent}）${r.seq ? `（#${r.seq}）` : ''}。`)
        } else {
          setError(r.error || '接力失败。')
        }
      },
    )
  }

  const openEnvDrawer = (nextTab: EnvDrawerTab = 'routing') => {
    setEnvDrawerTab(nextTab)
    setEnvDrawerOpen(true)
  }

  const handleExportReport = () => {
    void callRpc('export-report', 'exportReport', { sessionId }, (reply) => {
      const fileName = `${sanitizeFilename(reply.title || reply.handoffId || 'swarm-report')}.md`
      const downloaded = downloadMarkdownFile(fileName, reply.markdown)
      void copyTextToClipboard(reply.markdown).then((copied) => {
        if (!mountedRef.current) return
        if (copied && downloaded) setNotice(`已复制并导出 Markdown 交付报告（${fileName}）。`)
        else if (downloaded) setNotice(`已导出 Markdown 交付报告（${fileName}）。`)
        else if (copied) setNotice('已复制 Markdown 交付报告到剪贴板。')
        else setNotice('报告已生成（当前环境不支持自动复制或下载）。')
      })
    })
  }

  const handleOpenWorkerSessionById = (workerSessionId: string) => {
    const ws = bridges.getUiWorkspace()
    if (!ws || !workerSessionId) {
      setError('当前界面不支持打开子成员会话。')
      return
    }
    void Promise.resolve(ws.openSession(workerSessionId)).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : '打开成员会话失败。')
    })
  }

  const handleBoostMember = (memberName: string) => {
    void callRpc(`boost-${memberName}`, 'boostWorker', { sessionId, workerName: memberName }, (r) => {
      setNotice(`已将 @${memberName} 升档至 Boost（${r.model.model}）。`)
    })
  }

  const handleBoostTask = (taskId: string) => {
    const task = state?.plan.find((t) => t.id === taskId)
    if (!task?.owner) {
      setError(`任务 ${taskId} 尚未指定负责人，请先在协调者中指派后再升档 Boost。`)
      return
    }
    handleBoostMember(task.owner)
  }

  const handleLanded = (result: LandResult) => {
    if (result.ok) {
      const idSuffix = result.landId ? `（${result.landId.slice(0, 12)}）` : ''
      setNotice(`已将 @${result.workerName} 合入主工作树（${result.appliedFiles.length} 个文件）${idSuffix}。`)
      silentRefreshFallback()
    } else {
      setError(result.conflict ? `合入冲突：${result.conflict}` : result.summary)
    }
  }

  const handleRollbackLand = (memberName: string, landId: string) => {
    void callRpc(`unland-${memberName}`, 'rollbackLand', { sessionId, landId }, (r) => {
      if (r.ok) {
        setNotice(`已撤销 @${memberName} 的合入（恢复 ${r.restoredFiles.length} 个、移除 ${r.removedFiles.length} 个文件）。`)
        silentRefreshFallback()
      } else {
        setError(r.error || r.summary || '撤销合入失败。')
      }
    })
  }

  const handleSteerSubmit = (workerName: string, message: string) => {
    const trimmed = message.trim()
    if (!trimmed) return
    void callRpc(`steer-${workerName}`, 'steerWorker', { sessionId, workerName, message: trimmed }, (r) => {
      if (r.state) setFallbackState(r.state)
      setSteerMember(null)
      setSteerDraft('')
      const modeLabel = r.delivery === 'steered' ? '已实时插话改向' : r.delivery === 'dispatched' ? '已唤醒并改向' : '已入队改向'
      setNotice(`${modeLabel} @${workerName}${r.seq ? `（#${r.seq}）` : ''}。`)
    })
  }

  const handleSteerFromHive = async (workerName: string, message: string): Promise<void> => {
    const trimmed = message.trim()
    if (!trimmed) return
    const ac = new AbortController()
    activeControllersRef.current.add(ac)
    setBusyKey(`steer-${workerName}`)
    setError('')
    try {
      const r = await bridges.request('steerWorker', { sessionId, workerName, message: trimmed }, ac.signal)
      if (!mountedRef.current || ac.signal.aborted) return
      if (r.state) setFallbackState(r.state)
      const modeLabel = r.delivery === 'steered' ? '已实时插话改向' : r.delivery === 'dispatched' ? '已唤醒并改向' : '已入队改向'
      setNotice(`${modeLabel} @${workerName}${r.seq ? `（#${r.seq}）` : ''}。`)
    } catch (err) {
      if (mountedRef.current && !ac.signal.aborted) {
        setError(err instanceof Error ? err.message : '插话改向失败，请重试。')
      }
      throw err
    } finally {
      activeControllersRef.current.delete(ac)
      if (mountedRef.current) setBusyKey(null)
    }
  }

  const handleRejectRetrySubmit = (workerName: string) => {
    const reason = rejectReason.trim()
    if (!reason) return
    void callRpc(
      `reject-${workerName}`,
      'rejectAndRetryWorker',
      { sessionId, workerName, reason, forceBoost: rejectForceBoost || undefined },
      (r) => {
        if (r.state) setFallbackState(r.state)
        setRejectMember(null)
        setRejectReason('')
        setRejectForceBoost(false)
        const boostHint = r.escalated ? '并已升档 Boost' : ''
        setNotice(`已驳回并要求 @${workerName} 重做（第 ${r.attempts} 次尝试${boostHint}）。`)
      },
    )
  }

  const handleResolveApproval = (approvalId: string, decision: 'allow' | 'deny') => {
    void callRpc(`approval-${approvalId}`, 'resolveApproval', { sessionId, approvalId, decision }, (r) => {
      setNotice(r.decision === 'allow' ? '已允许此次操作。' : '已拒绝此次操作。')
    })
  }

  const handleToggleActivityDrawer = (memberName: string) => {
    setOpenActivityMembers((prev) => {
      const next = new Set(prev)
      if (next.has(memberName)) next.delete(memberName)
      else next.add(memberName)
      return next
    })
  }

  const handleConfirmKillMember = (member: RosterMember, discardUnlanded: boolean) => {
    void callRpc(
      `kill-${member.name}`,
      'killWorker',
      { sessionId, workerName: member.name, discardUnlanded: discardUnlanded || undefined },
      (r) => {
        setFallbackState(r.state)
        setConfirmKillMember(null)
        setNotice(`已终止成员 @${r.killed}。`)
      },
    )
  }

  const handleConfirmCancel = () => {
    void callRpc('cancel', 'cancel', { sessionId, reason: '用户确认终止协作' }, (r) => {
      setFallbackState(r.state)
      setConfirmCancelOpen(false)
      setNotice('已终止本次协作。')
    })
  }

  const activePreset = LAUNCHPAD_PRESETS.find((p) => p.mode === launchMode) ?? LAUNCHPAD_PRESETS[0]
  const launchCommand = `${activePreset.prefix}${launchGoal.trim()}`

  const handleLaunchPrefill = (preset: LaunchpadPreset, goalText: string) => {
    const cmd = `${preset.prefix}${goalText.trim()}`
    const inserted = bridges.prefillComposer
      ? bridges.prefillComposer(sessionId, cmd)
      : prefillHostComposer(cmd)
    void copyTextToClipboard(cmd).then((copied) => {
      if (!mountedRef.current) return
      if (inserted && copied) setNotice(`已填入主输入框并复制：${cmd.trim()}`)
      else if (inserted) setNotice(`已填入主输入框：${cmd.trim()}`)
      else if (copied) setNotice(`已复制启动命令（请粘贴至主对话发送）：${cmd.trim()}`)
      else setNotice(`请手动复制至主对话发送：${cmd.trim()}`)
    })
  }

  // -------------------------------------------------------------------------
  // Empty / Idle Launchpad (Antigravity `onboardView` Pixel-Bee Illustration + 4 Mode Cards)
  // -------------------------------------------------------------------------

  if (!state || state.status === 'idle') {
    return (
      <div className="sw-panel sw-scope" onKeyDown={handlePanelKeyDown}>
        {error && (
          <div className="sw-banner sw-banner-error" role="alert">
            <span style={{ flex: 1 }}>{error}</span>
            <button type="button" onClick={() => setError('')}>关闭</button>
          </div>
        )}
        {!error && notice && (
          <div className="sw-banner sw-banner-info" role="status">
            <span style={{ flex: 1 }}>{notice}</span>
            <button type="button" onClick={() => setNotice('')}>知道了</button>
          </div>
        )}
        {pendingQuestion && (
          <div className="sw-idle-triage">
            <TriageInbox
              pendingQuestion={pendingQuestion}
              awaitingHuman={null}
              routeHealth={[]}
              plan={[]}
              members={[]}
              nowMs={nowMs}
              busy={busyKey !== null}
              onAnswerQuestion={handleAnswerQuestion}
              onResolveApproval={handleResolveApproval}
              onFocusQuestion={() => (bridges.focusComposer ? bridges.focusComposer(sessionId) : focusHostComposer())}
              onOpenEnvDrawer={openEnvDrawer}
              onPreviewLand={(member) => setLandTarget(member)}
            />
          </div>
        )}
        <div className="sw-empty sw-launchpad">
          <div className="sw-launchpad-hero">
            <OnboardHiveIllustration />
            <strong>当前会话未启动蜂群协作</strong>
            <span>选择一种协作模式，一键预填 <code>/handoff &lt;目标&gt;</code> 或 <code>/swarm &lt;目标&gt;</code>：</span>
          </div>

          <div className="sw-launch-grid" role="radiogroup" aria-label="协作模式">
            {LAUNCHPAD_PRESETS.map((preset) => {
              const selected = launchMode === preset.mode
              return (
                <button
                  key={preset.mode}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`sw-launch-card${selected ? ' sw-launch-card-active' : ''}`}
                  onClick={() => {
                    setLaunchMode(preset.mode)
                    launchGoalRef.current?.focus()
                  }}
                >
                  <div className="sw-launch-card-head">
                    <span className="sw-launch-card-title">{preset.title}</span>
                    <span className={preset.mode === 'swarm' ? 'sw-pill sw-pill-accent' : preset.mode === 'boost' ? 'sw-pill sw-pill-boost' : 'sw-pill'}>
                      {preset.badge}
                    </span>
                  </div>
                  <span className="sw-launch-card-desc">{preset.desc}</span>
                  <code className="sw-launch-card-cmd">{preset.prefix.trim()}</code>
                </button>
              )
            })}
          </div>

          <div className="sw-launch-composer">
            <textarea
              ref={launchGoalRef}
              value={launchGoal}
              aria-label="输入协作目标"
              placeholder={activePreset.placeholder}
              onChange={(e) => setLaunchGoal(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  handleLaunchPrefill(activePreset, launchGoal)
                }
              }}
            />
            <div className="sw-launch-actions">
              <button
                type="button"
                className="sw-btn-primary"
                onClick={() => handleLaunchPrefill(activePreset, launchGoal)}
              >
                填入主输入框
              </button>
              <button
                type="button"
                className="sw-btn-outline"
                onClick={() => {
                  void copyTextToClipboard(launchCommand).then(() => {
                    if (mountedRef.current) setNotice(`已复制命令：${launchCommand.trim()}`)
                  })
                }}
              >
                复制命令
              </button>
              <button type="button" className="sw-btn-outline" onClick={refreshState} disabled={busyKey !== null}>
                <RefreshIcon />
                刷新状态
              </button>
              <button type="button" className="sw-btn-outline" onClick={() => openEnvDrawer('routing')}>
                <span className="sw-circuit-dot sw-circuit-dot-closed" aria-hidden="true" />
                算力与环境
              </button>
            </div>
          </div>
        </div>
        {envDrawerOpen && (
          <EnvDrawer
            open
            sessionId={sessionId}
            request={envDrawerRequest}
            liveTelemetry={telemetry}
            defaultTab={envDrawerTab}
            onClose={() => setEnvDrawerOpen(false)}
            onPresetApplied={(pid) => setNotice(`已切换路由预设：${pid}`)}
          />
        )}
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // Derived Telemetry, Counts & Member Grouping
  // -------------------------------------------------------------------------

  const doneCount = state.plan.filter((t: PlanTask) => t.status === 'done').length
  const inProgressCount = state.plan.filter((t: PlanTask) => t.status === 'in_progress' || t.status === 'verifying').length
  const blockedCount = state.plan.filter((t: PlanTask) => t.status === 'blocked').length
  const totalCount = state.plan.length
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : (state.status === 'done' ? 100 : 0)
  const isFinished = state.status === 'done' || state.status === 'cancelled'
  const activeMembers = state.members.filter((m) => m.state !== 'killed')
  const unlandedTreeMembers = activeMembers.filter((m) => m.role !== 'coordinator' && m.workspaceMode === 'tree' && !m.landed)
  const unlandedCount = unlandedTreeMembers.length
  const readyToLandCount = unlandedTreeMembers.filter((m) => m.state !== 'working').length
  const milestoneCount = mergedBoard.filter((m) => m.tag !== 'note').length
  const hasScreenshots = mergedBoard.some((m) => m.screenshots.length > 0)

  const liveTokens = telemetry?.tokenTotals
  const liveHasTokens = Boolean(
    liveTokens && (
      liveTokens.input + liveTokens.cachedInput + liveTokens.output + liveTokens.reasoning > 0
      || liveTokens.estimatedCostUsd > 0
      || (telemetry?.budgetPct ?? 0) > 0
    ),
  )
  const tokenTotals: TokenTotals = liveHasTokens && liveTokens
    ? liveTokens
    : (state.metrics.tokenUsage ?? summaryProjected?.tokenTotals ?? EMPTY_TOTALS)
  const cacheHitRate = liveHasTokens && telemetry
    ? telemetry.cacheHitRate
    : (state.metrics.cacheHitRate ?? 0)
  const boostShare = liveHasTokens && telemetry
    ? telemetry.boostShare
    : (state.metrics.boostShare ?? 0)
  const budgetPct = (liveHasTokens || (telemetry?.budgetPct ?? 0) > 0) && telemetry
    ? telemetry.budgetPct
    : (state.metrics.budgetPct ?? summaryProjected?.budgetPct ?? 0)
  const hasTokenTelemetry = tokenTotals.input > 0 || tokenTotals.cachedInput > 0 || tokenTotals.output > 0 || budgetPct > 0
  const totalInput = tokenTotals.input + tokenTotals.cachedInput
  const budgetDisplayPct = Math.round(budgetPct * 100)
  const budgetClampedPct = Math.min(100, Math.max(0, budgetDisplayPct))
  const shadowVerify = telemetry?.shadowVerify ?? null
  const telemetryAlertHigh = budgetDisplayPct >= 80
  const effectiveTelemetryDetailsOpen = telemetryDetailsOpen || telemetryAlertHigh

  const headerCacheTextClass = budgetDisplayPct >= 100
    ? 'sw-meta-btn sw-meta-crit'
    : budgetDisplayPct >= 80
      ? 'sw-meta-btn sw-meta-warn'
      : 'sw-meta-btn'

  const headerMenuItems: OverflowMenuItem[] = [
    ...(!isFinished
      ? [{
          id: 'export',
          label: '导出报告',
          disabled: busyKey !== null,
          onSelect: handleExportReport,
        }]
      : []),
    {
      id: 'refresh',
      label: '刷新状态',
      disabled: busyKey !== null,
      onSelect: refreshState,
    },
    ...(!isFinished
      ? [{
          id: 'cancel',
          label: '终止',
          variant: 'danger' as const,
          separatorBefore: true,
          disabled: busyKey !== null,
          onSelect: () => setConfirmCancelOpen(true),
        }]
      : []),
  ]

  // Antigravity member roster grouping + search
  const normalizedMemberQuery = memberQuery.trim().toLowerCase()
  const visibleMembers = normalizedMemberQuery
    ? state.members.filter(
        (m) =>
          m.name.toLowerCase().includes(normalizedMemberQuery)
          || ROLE_LABEL[m.role].includes(normalizedMemberQuery)
          || (m.model?.model.toLowerCase().includes(normalizedMemberQuery) ?? false),
      )
    : state.members
  const coordinatorMembers = visibleMembers.filter((m) => m.role === 'coordinator' && m.state !== 'killed')
  const workingMembers = visibleMembers.filter((m) => m.role !== 'coordinator' && m.state === 'working')
  const idleMembers = visibleMembers.filter((m) => m.role !== 'coordinator' && (m.state === 'waiting' || m.state === 'stopped'))
  const retiredMembers = visibleMembers.filter((m) => m.state === 'killed')

  const coordMember = state.members.find((m) => m.role === 'coordinator')
  const coordLive = coordMember ? telemetry?.workers?.[coordMember.name] : undefined
  const coordBeeState: PixelBeeState = state.status === 'paused'
    ? 'paused'
    : state.status === 'cancelled'
      ? 'killed'
      : state.status === 'done'
        ? 'landed'
        : mapMemberToBeeState(coordMember, Boolean(coordLive && (coordLive.currentTool !== null || coordLive.phase === 'thinking')))

  const renderMemberRow = (member: RosterMember) => {
    const isRoot = member.role === 'coordinator'
    const isKilled = member.state === 'killed'
    const isUnlandedTree = !isRoot && member.workspaceMode === 'tree' && !member.landed && !isKilled
    const canLand = isUnlandedTree
    const canBoost = !isRoot && !isKilled && member.tier !== 'boost'
    const canKill = !isRoot && !isKilled
    const canSteer = !isRoot && !isKilled
    const latestLand = resolveLatestLandEntry(member, state)
    const canUnland = !isRoot && !isKilled && member.workspaceMode === 'tree' && latestLand !== null
    const live: LiveWorkerTelemetry | undefined = telemetry?.workers?.[member.name]
    const isLiveActive = Boolean(live && (live.currentTool !== null || live.phase === 'thinking' || live.phase === 'streaming'))
    const activityOpen = openActivityMembers.has(member.name)
    const elapsed = formatElapsed(live?.turnStartedAt, nowMs)
    const phaseLabel = live?.phase ? LIVE_PHASE_LABEL[live.phase] : ''
    const beeState = mapMemberToBeeState(member, isLiveActive)
    const latestPost = latestMsgByAuthor.get(member.name.toLowerCase())
    const cornerDotClass = isKilled
      ? 'sw-bee-corner-dot sw-bee-corner-dot-bad'
      : member.state === 'stopped'
        ? 'sw-bee-corner-dot sw-bee-corner-dot-warn'
        : isLiveActive || member.state === 'working'
          ? 'sw-bee-corner-dot'
          : 'sw-bee-corner-dot sw-bee-corner-dot-idle'

    const memberMenuKey = `member:${member.name}`
    const memberMenuOpen = openMenuKey === memberMenuKey
    const openSteerBar = () => {
      setRejectMember(null)
      setConfirmKillMember(null)
      setSteerMember((curr) => (curr === member.name ? null : member.name))
      setSteerDraft('')
    }
    const openRejectBar = () => {
      setSteerMember(null)
      setConfirmKillMember(null)
      setRejectMember((curr) => (curr === member.name ? null : member.name))
      setRejectReason('')
      setRejectForceBoost(false)
    }
    const showPrimarySteer = !isRoot && !isKilled && !canLand && !member.landed && canSteer
    const memberMenuItems: OverflowMenuItem[] = []
    if (isKilled) {
      if (member.sessionId) {
        memberMenuItems.push({
          id: 'view-session',
          label: '查看会话（只读）',
          onSelect: () => handleOpenWorkerSessionById(member.sessionId!),
        })
      }
    } else if (!isRoot) {
      if (member.landed && canUnland && latestLand) {
        memberMenuItems.push({
          id: 'unland',
          label: '撤销此次合入',
          variant: 'unland',
          disabled: busyKey !== null,
          onSelect: () => handleRollbackLand(member.name, latestLand.landId),
        })
      }
      if (!showPrimarySteer && canSteer) {
        memberMenuItems.push({
          id: 'steer',
          label: '插话改向',
          disabled: busyKey !== null,
          onSelect: openSteerBar,
        })
      }
      if (canSteer) {
        memberMenuItems.push({
          id: 'reject',
          label: '驳回重做',
          disabled: busyKey !== null,
          onSelect: openRejectBar,
        })
      }
      if (canBoost) {
        memberMenuItems.push({
          id: 'boost',
          label: '升档 Boost',
          variant: 'boost',
          disabled: busyKey !== null,
          onSelect: () => handleBoostMember(member.name),
        })
      }
      memberMenuItems.push({
        id: 'switch-model',
        label: '切换模型/线路',
        disabled: busyKey !== null,
        onSelect: () => {
          setSteerMember(null)
          setRejectMember(null)
          setRelayMember(null)
          setConfirmKillMember(null)
          setSwitchProviderInput(member.routeProvider ?? member.model?.provider ?? '')
          setSwitchModelInput(member.routeModel ?? member.model?.model ?? '')
          setSwitchModelMember((curr) => (curr === member.name ? null : member.name))
        },
      })
      memberMenuItems.push({
        id: 'relay',
        label: '接力给其他 Agent',
        disabled: busyKey !== null,
        onSelect: () => {
          setSteerMember(null)
          setRejectMember(null)
          setSwitchModelMember(null)
          setConfirmKillMember(null)
          setRelayTargetAgent(member.agentEnv === 'wsl' ? 'wsl:claude' : 'claude')
          setRelayNote('')
          setRelayMember((curr) => (curr === member.name ? null : member.name))
        },
      })
      if (member.sessionId) {
        memberMenuItems.push({
          id: 'view-session',
          label: '查看会话（只读）',
          onSelect: () => handleOpenWorkerSessionById(member.sessionId!),
        })
      }
      if (canKill) {
        memberMenuItems.push({
          id: 'kill',
          label: '终止',
          variant: 'danger',
          separatorBefore: memberMenuItems.length > 0,
          disabled: busyKey !== null,
          onSelect: () => {
            setSteerMember(null)
            setRejectMember(null)
            setConfirmKillMember(member.name)
          },
        })
      }
    }

    const liveLineText = live && (isLiveActive || live.step > 0)
      ? `第 ${live.step} 步${live.currentTool ? ` · ${live.currentTool}` : phaseLabel ? ` · ${phaseLabel}` : ''}${live.targetSummary ? ` · ${live.targetSummary}` : ''}${elapsed ? ` (${elapsed})` : ''}`
      : ''

    return (
      <div
        key={member.name}
        className={`sw-member${isKilled ? ' sw-member-killed' : ''}${memberMenuOpen ? ' sw-member-menu-open' : ''}`}
      >
        <div className="sw-member-grid-row">
          <div
            className={`sw-bee-tile sw-bee-tile-md${isRoot ? ' sw-bee-tile-queen' : ''}`}
            style={getBeeTileStyle(member.name, isRoot)}
            aria-hidden="true"
          >
            <PixelBee name={member.name} isQueen={isRoot} state={beeState} scale={2} />
            <span className={cornerDotClass} />
          </div>

          <div className="sw-member-content">
            <div className="sw-member-head">
              <span className="sw-member-name">@{member.name}</span>
              {(() => {
                const chip = formatRuntimeChip(member.agentRuntime, member.agentEnv)
                return chip ? (
                  <span className={chip.isWsl ? 'sw-runtime-chip sw-runtime-chip-wsl' : 'sw-runtime-chip'}>
                    {chip.label}
                  </span>
                ) : null
              })()}
              <span className={rolePillClass(member.role)}>{ROLE_LABEL[member.role]}</span>
              <span className="sw-pill">{MEMBER_STATE_LABEL[member.state]}</span>
              {member.tier === 'boost' && member.boostEffective === false && (
                <span className="sw-pill sw-pill-warn" title="未检测到可用高推理模型，已回退默认模型">
                  Boost 回退默认模型
                </span>
              )}
              {member.tier === 'boost' && member.boostEffective === true && (
                <span className="sw-pill sw-pill-boost">Boost 已生效</span>
              )}
              {member.tier === 'boost' && member.boostEffective === undefined && (
                <span className="sw-pill sw-pill-boost">Boost</span>
              )}
              {member.landed && <span className="sw-pill sw-pill-ok">已合入</span>}
              <span className="sw-member-mono-tail">
                {member.model ? `${member.model.model}${member.model.reasoningEffort ? ` (${member.model.reasoningEffort})` : ''}` : ''}
                {member.lastPostedSeq ? `${member.model ? ' · ' : ''}#${member.lastPostedSeq}` : ''}
              </span>
            </div>

            <div className="sw-member-detail">
              <span className="sw-quiet-chip">
                {member.workspaceMode === 'tree' ? 'Git 工作树' : '共享工作区'}
                {member.workspacePath ? ` · ${shortenPath(member.workspacePath)}` : ''}
              </span>
              {member.forkedFrom && <span className="sw-quiet-chip">分叉自 @{member.forkedFrom}</span>}
              {live && live.oscillationCount > 0 && (
                <span className="sw-pill sw-pill-warn" title="连续测试失败振荡计数">
                  振荡 ×{live.oscillationCount}
                </span>
              )}
            </div>

            {liveLineText ? (
              <div className={isLiveActive ? 'sw-member-line sw-shimmer-text' : 'sw-member-line'} title={liveLineText}>
                {liveLineText}
              </div>
            ) : member.killReason ? (
              <div className="sw-member-line">终止原因：{member.killReason}</div>
            ) : latestPost ? (
              <button
                type="button"
                className="sw-member-line sw-member-line-btn"
                title={`跳转到消息 #${latestPost.seq}`}
                onClick={() => handleJumpSeq(latestPost.seq)}
              >
                #{latestPost.seq} {summarizeLine(latestPost.text)}
              </button>
            ) : null}

            <div className="sw-member-actions">
              {canLand && (
                <button
                  type="button"
                  className="sw-btn-primary"
                  disabled={busyKey !== null}
                  onClick={() => setLandTarget(member)}
                >
                  预览并合入
                </button>
              )}
              <button
                type="button"
                className={activityOpen ? 'sw-btn-primary' : 'sw-btn-outline'}
                aria-expanded={activityOpen}
                onClick={() => handleToggleActivityDrawer(member.name)}
              >
                <ActivityPulseIcon />
                实时动态
              </button>
              {showPrimarySteer && (
                <button
                  type="button"
                  className="sw-btn-outline"
                  disabled={busyKey !== null}
                  onClick={openSteerBar}
                >
                  插话改向
                </button>
              )}
              {memberMenuItems.length > 0 && (
                <OverflowMenu
                  ariaLabel={`@${member.name} 更多操作`}
                  open={memberMenuOpen}
                  onOpenChange={(next) => setOpenMenuKey(next ? memberMenuKey : null)}
                  items={memberMenuItems}
                  end
                  align="right"
                />
              )}
            </div>
          </div>
        </div>

        {/* Inline collapsible live activity drawer */}
        {activityOpen && (
          <div className="sw-activity-drawer" role="region" aria-label={`@${member.name} 实时动态`}>
            {!live ? (
              <span className="sw-objective">暂无实时遥测流（等待成员开始下一步工具调用）。</span>
            ) : (
              <>
                <div className="sw-activity-summary">
                  <span>状态：{live.phase ? LIVE_PHASE_LABEL[live.phase] : '空闲'}</span>
                  <span>步数：{live.step}</span>
                  {elapsed && <span>耗时：{elapsed}</span>}
                  <span>输入：{formatTokens(live.tokens.input + live.tokens.cachedInput)}</span>
                  <span>输出：{formatTokens(live.tokens.output)}</span>
                </div>
                {live.recentActions.length === 0 ? (
                  <span className="sw-objective">尚无近期工具调用记录。</span>
                ) : (
                  <ul className="sw-activity-list">
                    {live.recentActions.slice(-8).reverse().map((act, idx) => (
                      <li key={`${act.startedAt}-${idx}`} className="sw-activity-item">
                        <span className={act.ok === false ? 'sw-activity-dot-err' : act.ok === true ? 'sw-activity-dot-ok' : 'sw-activity-dot-run'} />
                        <span className="sw-activity-tool">{act.tool}</span>
                        <span className="sw-activity-target" title={act.targetSummary}>{act.targetSummary}</span>
                        <span className="sw-activity-dur">{formatDurationMs(act.startedAt, act.finishedAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )}

        {/* Inline Steer input bar */}
        {steerMember === member.name && (
          <div
            className="sw-inline-action-bar"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setSteerMember(null)
              }
            }}
          >
            <input
              type="text"
              className="sw-inline-input"
              value={steerDraft}
              aria-label={`向 @${member.name} 插话改向`}
              placeholder={`给 @${member.name} 发送实时纠偏指令…`}
              onChange={(e) => setSteerDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  handleSteerSubmit(member.name, steerDraft)
                }
              }}
            />
            <button
              type="button"
              className="sw-btn-primary"
              disabled={!steerDraft.trim() || busyKey !== null}
              onClick={() => handleSteerSubmit(member.name, steerDraft)}
            >
              发送改向
            </button>
            <button type="button" className="sw-btn-outline" onClick={() => setSteerMember(null)}>
              取消
            </button>
          </div>
        )}

        {/* Inline Reject & Retry bar */}
        {rejectMember === member.name && (
          <div
            className="sw-inline-action-bar sw-inline-action-stack"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setRejectMember(null)
              }
            }}
          >
            <input
              type="text"
              className="sw-inline-input"
              value={rejectReason}
              aria-label={`驳回 @${member.name} 的原因`}
              placeholder="输入驳回原因与验收要求…"
              onChange={(e) => setRejectReason(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  handleRejectRetrySubmit(member.name)
                }
              }}
            />
            <div className="sw-inline-action-row">
              <label className="sw-inline-check">
                <input
                  type="checkbox"
                  checked={rejectForceBoost}
                  onChange={(e) => setRejectForceBoost(e.target.checked)}
                />
                <span>同时升档 Boost</span>
              </label>
              <button
                type="button"
                className="sw-btn-danger"
                disabled={!rejectReason.trim() || busyKey !== null}
                onClick={() => handleRejectRetrySubmit(member.name)}
              >
                确认驳回重做
              </button>
              <button type="button" className="sw-btn-outline" onClick={() => setRejectMember(null)}>
                取消
              </button>
            </div>
          </div>
        )}

        {/* Inline Switch Model / Route bar */}
        {switchModelMember === member.name && (
          <div
            className="sw-inline-action-bar sw-inline-action-stack"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setSwitchModelMember(null)
              }
            }}
          >
            <div className="sw-inline-action-row">
              <input
                type="text"
                className="sw-inline-input"
                value={switchProviderInput}
                aria-label={`@${member.name} 供应商`}
                placeholder="供应商（可选）"
                onChange={(e) => setSwitchProviderInput(e.target.value)}
              />
              <input
                type="text"
                className="sw-inline-input"
                value={switchModelInput}
                aria-label={`@${member.name} 目标模型`}
                placeholder="模型 ID 或 provider/model"
                onChange={(e) => setSwitchModelInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    handleSwitchModelSubmit(member.name)
                  }
                }}
              />
            </div>
            <div className="sw-inline-action-row">
              <button
                type="button"
                className="sw-btn-primary"
                disabled={!switchModelInput.trim() || busyKey !== null}
                onClick={() => handleSwitchModelSubmit(member.name)}
              >
                应用并锁定缓存
              </button>
              <button type="button" className="sw-btn-outline" onClick={() => setSwitchModelMember(null)}>
                取消
              </button>
            </div>
          </div>
        )}

        {/* Inline Relay to Other Agent bar */}
        {relayMember === member.name && (
          <div
            className="sw-inline-action-bar sw-inline-action-stack"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setRelayMember(null)
              }
            }}
          >
            <div className="sw-inline-action-row">
              <select
                className="sw-inline-select"
                value={relayTargetAgent}
                aria-label={`接力 @${member.name} 的目标执行体`}
                onChange={(e) => setRelayTargetAgent(e.target.value)}
              >
                {RELAY_AGENT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>
              <input
                type="text"
                className="sw-inline-input"
                value={relayNote}
                aria-label={`接力 @${member.name} 的交接说明`}
                placeholder="交接备注（可选）"
                onChange={(e) => setRelayNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    handleRelaySubmit(member.name)
                  }
                }}
              />
            </div>
            <div className="sw-inline-action-row">
              <button
                type="button"
                className="sw-btn-primary"
                disabled={busyKey !== null}
                onClick={() => handleRelaySubmit(member.name)}
              >
                发起接力
              </button>
              <button type="button" className="sw-btn-outline" onClick={() => setRelayMember(null)}>
                取消
              </button>
            </div>
          </div>
        )}

        {/* Inline 2-step kill confirmation */}
        {confirmKillMember === member.name && (
          <div className="sw-confirm-bar" role="alertdialog" aria-label={`确认终止 @${member.name}`}>
            <span className="sw-confirm-text">
              {isUnlandedTree
                ? `该成员尚有未合入变更，确认丢弃并终止 @${member.name}？`
                : `确认终止成员 @${member.name}？`}
            </span>
            <div className="sw-confirm-actions">
              {isUnlandedTree && (
                <button type="button" className="sw-btn-outline" disabled={busyKey !== null} onClick={handleExportReport}>
                  先导出报告
                </button>
              )}
              <button type="button" className="sw-btn-outline" onClick={() => setConfirmKillMember(null)}>
                返回保留
              </button>
              <button
                type="button"
                className="sw-btn-danger"
                disabled={busyKey !== null}
                onClick={() => handleConfirmKillMember(member, isUnlandedTree)}
              >
                {isUnlandedTree ? '确认丢弃并终止' : '确认终止'}
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="sw-panel sw-scope" onKeyDown={handlePanelKeyDown}>
      {/* Antigravity Low-Chrome Sticky Header */}
      <header className="sw-header">
        <div className="sw-header-top">
          <h2 className="sw-title" title={state.title || '蜂群协作任务'}>{state.title || '蜂群协作任务'}</h2>
          <span className="sw-ag-status">
            <span className={statusDotClass(state.status)} aria-hidden="true" />
            <span>{HANDOFF_STATUS_LABEL[state.status]}</span>
          </span>
          <div className="sw-controls">
            {state.status === 'active' && (
              <button
                type="button"
                className="sw-btn-outline"
                disabled={busyKey !== null}
                onClick={() => callRpc('pause', 'pause', { sessionId }, (r) => { setFallbackState(r.state); setNotice('已暂停协作。') })}
              >
                暂停
              </button>
            )}
            {state.status === 'paused' && (
              <button
                type="button"
                className="sw-btn-primary"
                disabled={busyKey !== null}
                onClick={() => callRpc('resume', 'resume', { sessionId }, (r) => { setFallbackState(r.state); setNotice('已继续协作。') })}
              >
                继续
              </button>
            )}
            {isFinished && (
              <button
                type="button"
                className="sw-btn-outline"
                disabled={busyKey !== null}
                title="导出 Markdown 交付报告"
                onClick={handleExportReport}
              >
                <DownloadIcon />
                导出报告
              </button>
            )}
            <OverflowMenu
              ariaLabel="更多协作操作"
              open={openMenuKey === 'header'}
              onOpenChange={(next) => setOpenMenuKey(next ? 'header' : null)}
              items={headerMenuItems}
              align="right"
            />
          </div>
        </div>

        {/* Quiet Single-Line Monochrome Metadata */}
        <div className="sw-header-meta">
          <span>{MODE_LABEL[state.mode]}</span>
          {totalCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{doneCount}/{totalCount}</span>
            </>
          )}
          {hasTokenTelemetry && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className={headerCacheTextClass}
                title={`输入 ${formatTokens(totalInput)} · 输出 ${formatTokens(tokenTotals.output)} · 缓存命中 ${formatRatioPct(cacheHitRate)} · Boost 占比 ${formatRatioPct(boostShare)}${budgetDisplayPct > 0 ? ` · 预算 ${budgetDisplayPct}%` : ''}（点击查看详表）`}
                onClick={() => {
                  setMainTab('overview')
                  setTelemetryDetailsOpen(true)
                }}
              >
                缓存 {formatRatioPct(cacheHitRate)}
                {tokenTotals.estimatedCostUsd > 0 ? ` (${formatUsd(tokenTotals.estimatedCostUsd)})` : ''}
              </button>
            </>
          )}
          {readyToLandCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="sw-meta-warn">{readyToLandCount} 待合入</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>轮次 {state.metrics.turnsUsed}</span>
          {state.metrics.boostEscalations > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>升档 {state.metrics.boostEscalations}</span>
            </>
          )}
          {state.metrics.failovers > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>容灾 {state.metrics.failovers}</span>
            </>
          )}
          {state.metrics.stallNudges > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>唤醒 {state.metrics.stallNudges}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <button
            type="button"
            className="sw-meta-btn sw-meta-env-btn"
            aria-label="打开算力与环境"
            onClick={() => openEnvDrawer('routing')}
          >
            <span
              className={`sw-circuit-dot ${
                telemetry?.routeHealth?.some((r) => r.state === 'open')
                  ? 'sw-circuit-dot-open'
                  : telemetry?.routeHealth?.some((r) => r.state === 'half_open')
                    ? 'sw-circuit-dot-half_open'
                    : 'sw-circuit-dot-closed'
              }`}
              aria-hidden="true"
            />
            <span>算力与环境</span>
          </button>
        </div>

        {/* Inline 2-step global cancel confirmation */}
        {confirmCancelOpen && (
          <div className="sw-confirm-bar" role="alertdialog" aria-label="确认终止协作">
            <span className="sw-confirm-text">
              {unlandedCount > 0
                ? `当前仍有 ${unlandedCount} 个未合入工作树，确认丢弃并终止协作？`
                : '确认终止当前蜂群协作？'}
            </span>
            <div className="sw-confirm-actions">
              <button type="button" className="sw-btn-outline" disabled={busyKey !== null} onClick={handleExportReport}>
                先导出报告
              </button>
              <button type="button" className="sw-btn-outline" onClick={() => setConfirmCancelOpen(false)}>
                返回保留
              </button>
              <button type="button" className="sw-btn-danger" disabled={busyKey !== null} onClick={handleConfirmCancel}>
                确认丢弃并终止
              </button>
            </div>
          </div>
        )}

        {/* Razor-thin 2px hairline progress bar */}
        {totalCount > 0 && (
          <div
            className="sw-hairline-progress"
            role="progressbar"
            aria-label={`任务进度 ${progressPct}%`}
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="sw-hairline-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </header>

      {/* Antigravity Plain Underline 4-Tab Bar (Alt+1..4) */}
      <nav
        className="sw-nav"
        role="tablist"
        aria-label="蜂群协作视图"
        title="Alt+1~4 快速切换视图"
        onKeyDown={handleMainTabKeyDown}
      >
        <button
          type="button"
          role="tab"
          className="sw-nav-tab"
          aria-selected={mainTab === 'overview'}
          tabIndex={mainTab === 'overview' ? 0 : -1}
          onClick={() => setMainTab('overview')}
        >
          <span>总览</span>
        </button>
        <button
          type="button"
          role="tab"
          className="sw-nav-tab"
          aria-selected={mainTab === 'board'}
          tabIndex={mainTab === 'board' ? 0 : -1}
          onClick={() => setMainTab('board')}
        >
          <span>消息板</span>
          {state.boardHeadSeq > 0 && <span className="sw-tab-count">#{state.boardHeadSeq}</span>}
        </button>
        <button
          type="button"
          role="tab"
          className="sw-nav-tab"
          aria-selected={mainTab === 'members'}
          tabIndex={mainTab === 'members' ? 0 : -1}
          onClick={() => setMainTab('members')}
        >
          <span>成员与树</span>
          {readyToLandCount > 0 && (
            <span className="sw-tab-count sw-tab-count-warn" aria-label={`${readyToLandCount} 个待合入`}>
              {readyToLandCount}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          className="sw-nav-tab"
          aria-selected={mainTab === 'hive'}
          tabIndex={mainTab === 'hive' ? 0 : -1}
          onClick={() => setMainTab('hive')}
        >
          <span>蜂巢图</span>
        </button>
      </nav>

      {/* Human Attention Banner (outside Overview; Overview uses TriageInbox Stage 1) */}
      {awaitingHuman && mainTab !== 'overview' && (
        <AttentionBanner
          attention={awaitingHuman}
          nowMs={nowMs}
          busy={busyKey !== null}
          onFocusQuestion={() => (bridges.focusComposer ? bridges.focusComposer(sessionId) : focusHostComposer())}
          onResolveApproval={handleResolveApproval}
        />
      )}

      {/* Shadow Integration Queue Progress Strip */}
      {shadowVerify && shadowVerify.phase !== 'idle' && (
        <ShadowVerifyStrip status={shadowVerify} />
      )}

      {/* Feedback Banners */}
      {error && (
        <div className="sw-banner sw-banner-error" role="alert">
          <span style={{ flex: 1 }}>{error}</span>
          <button type="button" onClick={() => setError('')}>关闭</button>
        </div>
      )}
      {!error && notice && (
        <div className="sw-banner sw-banner-info" role="status">
          <span style={{ flex: 1 }}>{notice}</span>
          <button type="button" onClick={() => setNotice('')}>知道了</button>
        </div>
      )}

      {/* Tab Body */}
      <div className="sw-body">
        {/* TAB 1: 总览 (Antigravity Story-First Overview) */}
        {mainTab === 'overview' && (
          <>
            {/* 0. Mira 3-Stage "Needs You" Triage Inbox (returns null when empty -> 0 height) */}
            <TriageInbox
              pendingQuestion={pendingQuestion}
              awaitingHuman={awaitingHuman}
              routeHealth={telemetry?.routeHealth}
              plan={state.plan}
              members={state.members}
              nowMs={nowMs}
              busy={busyKey !== null}
              onAnswerQuestion={handleAnswerQuestion}
              onResolveApproval={handleResolveApproval}
              onFocusQuestion={() => (bridges.focusComposer ? bridges.focusComposer(sessionId) : focusHostComposer())}
              onOpenEnvDrawer={openEnvDrawer}
              onBoostMember={handleBoostMember}
              onPreviewLand={(member) => setLandTarget(member)}
            />

            {isFinished && (
              <section className="sw-finish-card">
                <div className="sw-finish-copy">
                  <strong>本次协作{state.status === 'done' ? '已完成交付' : '已终止'}</strong>
                  <span>可一键导出包含架构决策、成员贡献与避坑摘要的 Markdown 报告。</span>
                </div>
                <button
                  type="button"
                  className="sw-btn-primary"
                  disabled={busyKey !== null}
                  onClick={handleExportReport}
                >
                  <DownloadIcon />
                  导出报告
                </button>
              </section>
            )}

            {/* 1. Goal Hero Card (Antigravity `.o2-goal` + Queen tile) */}
            <section className="sw-goal-card">
              <div className="sw-goal-copy">
                <span className="sw-goal-kicker">目标</span>
                <h3 className="sw-goal-title">{state.title || '蜂群协作任务'}</h3>
                {state.objective && <p className="sw-goal-desc">{state.objective}</p>}
              </div>
              <div className="sw-bee-tile sw-bee-tile-md sw-bee-tile-queen" aria-hidden="true">
                <PixelBee name="coordinator" isQueen state={coordBeeState} scale={2} />
              </div>
            </section>

            {/* 2. Progress Ring + Embedded Live Mini-Hive Preview */}
            <section className="sw-overview-hive-card">
              <div className="sw-overview-hive-head">
                <ProgressRing
                  done={doneCount}
                  inProgress={inProgressCount}
                  blocked={blockedCount}
                  total={totalCount}
                />
                <span className="sw-overview-progress-text">
                  {totalCount > 0 ? `${doneCount} / ${totalCount} 项任务已完成` : `${activeMembers.length} 位成员协作中`}
                </span>
                {blockedCount > 0 && <span className="sw-pill sw-pill-warn">{blockedCount} 阻塞</span>}
                <button
                  type="button"
                  className="sw-link-btn"
                  onClick={() => setMainTab('hive')}
                >
                  查看完整蜂巢 →
                </button>
              </div>
              <div className="sw-overview-hive-preview">
                <HiveDagView
                  state={state}
                  board={mergedBoard}
                  defaultView="hive"
                  liveTelemetry={telemetry?.workers}
                  shadowVerify={shadowVerify}
                  onOpenSession={handleOpenWorkerSessionById}
                  onBoostTask={handleBoostTask}
                  onBoostMember={handleBoostMember}
                  onJumpSeq={handleJumpSeq}
                  onFilterMember={handleFilterMember}
                  onPreviewLand={(member) => setLandTarget(member)}
                  onSteerMember={handleSteerFromHive}
                  compact
                  previewOnly
                />
              </div>
            </section>

            {/* 3. Single-Line Collapsible Token / KV-Cache Summary Strip */}
            <section className="sw-telemetry-card" aria-label="Token 与缓存效率看板">
              <button
                type="button"
                className="sw-telemetry-card-head sw-telemetry-toggle"
                aria-expanded={effectiveTelemetryDetailsOpen}
                onClick={() => setTelemetryDetailsOpen((v) => !v)}
              >
                <ChevronIcon open={effectiveTelemetryDetailsOpen} />
                <span className="sw-telemetry-title">Token · KV 缓存</span>
                <span className="sw-telemetry-summary-line">
                  缓存 {formatRatioPct(cacheHitRate)}
                  {boostShare > 0 ? ` · Boost ${formatRatioPct(boostShare)}` : ''}
                  {tokenTotals.estimatedCostUsd > 0 ? ` · ${formatUsd(tokenTotals.estimatedCostUsd)}` : ''}
                </span>
                {budgetDisplayPct >= 100 ? (
                  <span className="sw-pill sw-pill-danger">已触达 100% 熔断</span>
                ) : budgetDisplayPct >= 80 ? (
                  <span className="sw-pill sw-pill-warn">已达 80% 预警</span>
                ) : (
                  <span className="sw-pill sw-pill-telemetry">{telemetry && telemetryEnabled ? '实时 SSE' : '快照模式'}</span>
                )}
              </button>
              <div className="sw-telemetry-details" hidden={!effectiveTelemetryDetailsOpen}>
                <div className="sw-telemetry-grid">
                  <div className="sw-telemetry-metric">
                    <span className="sw-stat-label">总输入</span>
                    <strong>{formatTokens(totalInput)}</strong>
                  </div>
                  <div className="sw-telemetry-metric">
                    <span className="sw-stat-label">缓存命中</span>
                    <strong className="sw-meter-cache-text">{formatRatioPct(cacheHitRate)}</strong>
                  </div>
                  <div className="sw-telemetry-metric">
                    <span className="sw-stat-label">输出</span>
                    <strong>{formatTokens(tokenTotals.output)}</strong>
                  </div>
                  <div className="sw-telemetry-metric">
                    <span className="sw-stat-label">Boost 占比</span>
                    <strong className="sw-meter-boost-text">{formatRatioPct(boostShare)}</strong>
                  </div>
                </div>
                {budgetDisplayPct > 0 && (
                  <div className="sw-progress-row">
                    <span>预算消耗</span>
                    <div
                      className="sw-budget-track"
                      role="progressbar"
                      aria-label={`预算消耗 ${budgetDisplayPct}%`}
                      aria-valuenow={budgetDisplayPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className={`sw-budget-fill ${budgetToneClass(budgetDisplayPct)}`}
                        style={{ width: `${budgetClampedPct}%` }}
                      />
                    </div>
                    <span>{budgetDisplayPct}%</span>
                  </div>
                )}
                {tokenTotals.estimatedCostUsd > 0 && (
                  <div className="sw-telemetry-foot">
                    <span>估算费用：{formatUsd(tokenTotals.estimatedCostUsd)}</span>
                    {tokenTotals.reasoning > 0 && <span>推理 Token：{formatTokens(tokenTotals.reasoning)}</span>}
                  </div>
                )}
                {telemetry?.providerLedger && telemetry.providerLedger.length > 0 && (
                  <div className="sw-ledger-mini">
                    <span className="sw-stat-label">分供应商账本</span>
                    {telemetry.providerLedger.map((entry) => (
                      <div key={entry.routeKey} className="sw-ledger-mini-row">
                        <span className="sw-ledger-mini-key">{entry.provider}/{entry.model}</span>
                        <span>{entry.requests} 次 · {formatUsd(entry.estimatedCostUsd)}</span>
                      </div>
                    ))}
                  </div>
                )}
                {telemetry?.systemLoad && (
                  <div className="sw-load-mini">
                    <span>本机负载：CPU {Math.round(telemetry.systemLoad.cpuPercent)}%</span>
                    <span>可用内存 {Math.round(telemetry.systemLoad.freeMemMb)} MiB</span>
                    {telemetry.systemLoad.throttled && (
                      <span className="sw-pill sw-pill-warn">背压限流</span>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* 4. Antigravity Threads-Style Task Checklist */}
            <section className="sw-section">
              <button
                type="button"
                className="sw-section-head"
                aria-expanded={planOpen}
                onClick={() => setPlanOpen((v) => !v)}
              >
                <ChevronIcon open={planOpen} />
                <span>团队任务清单</span>
                <span className="sw-section-count">{doneCount}/{totalCount}</span>
              </button>
              {planOpen && (
                <div className="sw-thread-list">
                  {totalCount === 0 && <div className="sw-thread-empty">尚未拆分结构化任务清单</div>}
                  {state.plan.map((task) => {
                    const ownerMember = task.owner ? memberByName.get(task.owner.toLowerCase()) : undefined
                    const ownerLive = task.owner ? telemetry?.workers?.[task.owner] : undefined
                    const ownerLiveActive = Boolean(ownerLive && (ownerLive.currentTool !== null || ownerLive.phase === 'thinking' || ownerLive.phase === 'streaming'))
                    const ownerBeeState = mapMemberToBeeState(ownerMember, ownerLiveActive)
                    const liveToolSummary = ownerLiveActive && ownerLive
                      ? `${ownerLive.currentTool ?? LIVE_PHASE_LABEL[ownerLive.phase ?? 'thinking']}${ownerLive.targetSummary ? ` · ${ownerLive.targetSummary}` : ''}`
                      : ''
                    return (
                      <div key={task.id} className="sw-thread-row">
                        <TaskStateGlyph status={task.status} />
                        <div className="sw-thread-main">
                          <div className="sw-task-head">
                            <span className="sw-task-id">{task.id}</span>
                            <span className="sw-task-title">{task.title}</span>
                            {task.boosted && <span className="sw-pill sw-pill-boost">Boost</span>}
                            {task.owner && (
                              <span className="sw-wchip" title={`${task.owner} · ${TASK_STATUS_LABEL[task.status]}`}>
                                <PixelBee
                                  name={task.owner}
                                  isQueen={ownerMember?.role === 'coordinator'}
                                  state={ownerBeeState}
                                  scale={1}
                                />
                                <span>@{task.owner}</span>
                                {(() => {
                                  const ownerChip = formatRuntimeChip(ownerMember?.agentRuntime, ownerMember?.agentEnv)
                                  return ownerChip ? (
                                    <span className={ownerChip.isWsl ? 'sw-runtime-chip sw-runtime-chip-wsl' : 'sw-runtime-chip'}>
                                      {ownerChip.label}
                                    </span>
                                  ) : null
                                })()}
                              </span>
                            )}
                          </div>
                          {liveToolSummary && (
                            <div className="sw-thread-sub sw-shimmer-text">{liveToolSummary}</div>
                          )}
                          <div className="sw-task-meta">
                            <span>{TASK_STATUS_LABEL[task.status]}</span>
                            {task.blockedBy && task.blockedBy.length > 0 && (
                              <span className="sw-dep-chips">
                                <span>依赖：</span>
                                {task.blockedBy.map((depId) => {
                                  const depStatus = taskStatusById.get(depId)
                                  const depLabel = depStatus ? ` (${TASK_STATUS_LABEL[depStatus]})` : ''
                                  return (
                                    <span key={depId} className={depChipClass(depStatus)} title={`前置任务 ${depId}${depLabel}`}>
                                      {depId}
                                    </span>
                                  )
                                })}
                              </span>
                            )}
                            {task.attempts > 0 && <span>尝试：{task.attempts} 次</span>}
                            {task.ownedPaths && task.ownedPaths.length > 0 && (
                              <span className="sw-path" title={task.ownedPaths.join('\n')}>
                                {task.ownedPaths.join(', ')}
                              </span>
                            )}
                          </div>
                          {task.acceptance && <div className="sw-thread-sub">{task.acceptance}</div>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>

            {/* 5. Flat Progress Reel */}
            {hasScreenshots && (
              <ScreenshotReel
                sessionId={sessionId}
                board={mergedBoard}
                onJumpSeq={handleJumpSeq}
              />
            )}
          </>
        )}

        {/* TAB 2: 消息板 (Antigravity Borderless `32px + 1fr` Hover Chat Feed) */}
        {mainTab === 'board' && (
          <>
            <div className="sw-board-toolbar">
              <div className="sw-search-box">
                <SearchIcon />
                <input
                  type="search"
                  value={boardQuery}
                  aria-label="搜索公共板消息"
                  placeholder="搜索消息、@成员 或 #seq…"
                  onChange={(e) => setBoardQuery(e.target.value)}
                />
              </div>
              <div
                className="sw-tablist"
                role="tablist"
                aria-label="公共板筛选模式"
                onKeyDown={handleFilterKeyDown}
              >
                <button
                  type="button"
                  role="tab"
                  className="sw-tab"
                  aria-selected={filterTab === 'all'}
                  tabIndex={filterTab === 'all' ? 0 : -1}
                  onClick={() => setFilterTab('all')}
                >
                  全部 ({mergedBoard.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  className="sw-tab"
                  aria-selected={filterTab === 'milestones'}
                  tabIndex={filterTab === 'milestones' ? 0 : -1}
                  onClick={() => setFilterTab('milestones')}
                >
                  关键里程碑 ({milestoneCount})
                </button>
                <button
                  type="button"
                  role="tab"
                  className="sw-tab"
                  aria-selected={filterTab === 'member'}
                  tabIndex={filterTab === 'member' ? 0 : -1}
                  onClick={() => {
                    setFilterTab('member')
                    if (!memberFilter && state.members.length > 0) {
                      setMemberFilter(state.members[0].name)
                    }
                  }}
                >
                  仅看某成员
                </button>
              </div>
            </div>

            {hasNonMainChannels && (
              <div className="sw-channels" role="group" aria-label="消息频道">
                <button
                  type="button"
                  className={`sw-channel-tab${activeChannel === '' ? ' sw-channel-tab-active' : ''}`}
                  aria-pressed={activeChannel === ''}
                  onClick={() => setActiveChannel('')}
                >
                  全部频道
                </button>
                {availableChannels.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    className={`sw-channel-tab${activeChannel === ch ? ' sw-channel-tab-active' : ''}`}
                    aria-pressed={activeChannel === ch}
                    onClick={() => setActiveChannel(ch)}
                  >
                    #{ch}
                  </button>
                ))}
              </div>
            )}

            {filterTab === 'member' && state.members.length > 0 && (
              <div className="sw-filter-bar" role="group" aria-label="选择成员">
                {state.members.map((m) => (
                  <button
                    key={m.name}
                    type="button"
                    className="sw-filter-chip"
                    aria-pressed={memberFilter === m.name}
                    onClick={() => setMemberFilter(m.name)}
                  >
                    @{m.name}
                  </button>
                ))}
              </div>
            )}

            {(olderPosts.length > 0 ? hasMoreOlder : state.truncatedBeforeSeq > 0) && (
              <button
                type="button"
                className="sw-load-more"
                disabled={busyKey !== null}
                onClick={handleLoadOlder}
              >
                {busyKey === 'load-older' ? '正在加载…' : '加载更早消息'}
              </button>
            )}

            <div className="sw-board-list">
              {filteredBoard.length === 0 && <div className="sw-thread-empty">暂无匹配消息</div>}
              {filteredBoard.map((msg) => {
                const isHumanOrSystem = msg.authorRole === 'human' || msg.authorRole === 'system'
                const isQueenMsg = msg.authorRole === 'coordinator'
                const authorMember = memberByName.get(msg.author.toLowerCase())
                const authorBeeState = mapMemberToBeeState(authorMember, false)
                const isLong = msg.text.length > MSG_COLLAPSE_THRESHOLD
                const isExpanded = expandedMsgs.has(msg.seq)
                const shownText = isLong && !isExpanded ? `${msg.text.slice(0, MSG_COLLAPSE_THRESHOLD)}…` : msg.text
                return (
                  <article
                    key={`${msg.handoffId}-${msg.seq}`}
                    ref={(el) => {
                      if (el) msgRefs.current.set(msg.seq, el)
                      else msgRefs.current.delete(msg.seq)
                    }}
                    className={`sw-msg-row${highlightSeq === msg.seq ? ' sw-msg-highlight' : ''}`}
                  >
                    {isHumanOrSystem ? (
                      <div
                        className={`sw-bee-tile sw-bee-tile-sm ${msg.authorRole === 'human' ? 'sw-avatar-human' : 'sw-avatar-system'}`}
                        aria-hidden="true"
                      >
                        {msg.authorRole === 'human' ? '我' : '系'}
                      </div>
                    ) : (
                      <div
                        className={`sw-bee-tile sw-bee-tile-sm${isQueenMsg ? ' sw-bee-tile-queen' : ''}`}
                        style={getBeeTileStyle(msg.author, isQueenMsg)}
                        aria-hidden="true"
                      >
                        <PixelBee name={msg.author} isQueen={isQueenMsg} state={authorBeeState} scale={1} />
                      </div>
                    )}
                    <div className="sw-msg-body">
                      <div className="sw-msg-head">
                        <span className="sw-msg-author">{msg.author}</span>
                        <span className={rolePillClass(msg.authorRole)}>{AUTHOR_ROLE_LABEL[msg.authorRole]}</span>
                        {msg.mentions.length > 0 && (
                          <span className="sw-msg-to">
                            → {msg.mentions.slice(0, 3).map((m) => `@${m}`).join(' ')}
                            {msg.mentions.length > 3 ? ` +${msg.mentions.length - 3}` : ''}
                          </span>
                        )}
                        {msg.tag !== 'note' && (
                          <span className={tagPillClass(msg.tag)}>{TAG_LABEL[msg.tag]}</span>
                        )}
                        {msg.channel && msg.channel !== 'main' && (
                          <span className="sw-msg-channel">#{msg.channel}</span>
                        )}
                        <span className="sw-msg-meta-right">
                          <button
                            type="button"
                            className="sw-seq-btn"
                            title={`引用消息 #${msg.seq}`}
                            onClick={() => {
                              setDraft((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}#${msg.seq} `)
                              draftRef.current?.focus()
                            }}
                          >
                            #{msg.seq}
                          </button>
                          <span className="sw-msg-time">{formatTime(msg.ts)}</span>
                        </span>
                      </div>
                      <p className="sw-msg-text">{renderRichMessage(shownText, handleJumpSeq)}</p>
                      {isLong && (
                        <button
                          type="button"
                          className="sw-link-btn sw-msg-expand"
                          onClick={() => {
                            setExpandedMsgs((prev) => {
                              const next = new Set(prev)
                              if (next.has(msg.seq)) next.delete(msg.seq)
                              else next.add(msg.seq)
                              return next
                            })
                          }}
                        >
                          {isExpanded ? '收起' : '展开全文'}
                        </button>
                      )}
                      {msg.screenshots.length > 0 && (
                        <div className="sw-shot-links">
                          {msg.screenshots.map((shot) => (
                            <button
                              key={shot}
                              type="button"
                              className="sw-shot-link-btn"
                              title={`在总览画廊中查看截图：${shot}`}
                              onClick={() => setMainTab('overview')}
                            >
                              截图：{shortenPath(shot)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          </>
        )}

        {/* TAB 3: 成员与树 (Antigravity `50px + 1fr` Pixel-Bee Roster) */}
        {mainTab === 'members' && (
          <div className="sw-roster-wrap">
            <div className="sw-search-box">
              <SearchIcon />
              <input
                type="search"
                value={memberQuery}
                aria-label="搜索成员"
                placeholder="搜索成员名、角色或模型…"
                onChange={(e) => setMemberQuery(e.target.value)}
              />
            </div>

            {visibleMembers.length === 0 && <div className="sw-thread-empty">暂无匹配成员</div>}

            {coordinatorMembers.length > 0 && (
              <div className="sw-roster-group">
                <div className="sw-roster-group-head">蜂王协调者</div>
                <div className="sw-member-grid">{coordinatorMembers.map(renderMemberRow)}</div>
              </div>
            )}

            {workingMembers.length > 0 && (
              <div className="sw-roster-group">
                <div className="sw-roster-group-head">活跃执行 ({workingMembers.length})</div>
                <div className="sw-member-grid">{workingMembers.map(renderMemberRow)}</div>
              </div>
            )}

            {idleMembers.length > 0 && (
              <div className="sw-roster-group">
                <div className="sw-roster-group-head">待命停驻 ({idleMembers.length})</div>
                <div className="sw-member-grid">{idleMembers.map(renderMemberRow)}</div>
              </div>
            )}

            {retiredMembers.length > 0 && (
              <div className="sw-roster-group">
                <button
                  type="button"
                  className="sw-roster-retired-toggle"
                  aria-expanded={showRetired}
                  onClick={() => setShowRetired((v) => !v)}
                >
                  <ChevronIcon open={showRetired} />
                  <span>已终止 ({retiredMembers.length})</span>
                </button>
                <div className="sw-member-grid" hidden={!showRetired}>
                  {retiredMembers.map(renderMemberRow)}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: 蜂巢图 (Warm Axial-Hex Honeycomb default) */}
        {mainTab === 'hive' && (
          <HiveDagView
            state={state}
            board={mergedBoard}
            defaultView="hive"
            liveTelemetry={telemetry?.workers}
            shadowVerify={shadowVerify}
            onOpenSession={handleOpenWorkerSessionById}
            onBoostTask={handleBoostTask}
            onBoostMember={handleBoostMember}
            onJumpSeq={handleJumpSeq}
            onFilterMember={handleFilterMember}
            onPreviewLand={(member) => setLandTarget(member)}
            onSteerMember={handleSteerFromHive}
            compact
          />
        )}
      </div>

      {/* Human Composer (mounted cleanly on `消息板` tab only) */}
      {mainTab === 'board' && (
        <footer className="sw-composer">
          {isFinished ? (
            <span className="sw-composer-hint">
              本次协作{state.status === 'done' ? '已完成' : '已终止'}，公共板处于只读归档状态。输入 /handoff &lt;目标&gt; 可发起新一轮协作。
            </span>
          ) : (
            <>
              <div className="sw-quick-mentions">
                <button type="button" className="sw-quick-chip" onClick={() => handleInsertMention('coordinator')}>
                  @coordinator
                </button>
                <button type="button" className="sw-quick-chip" onClick={() => handleInsertMention('all')}>
                  @all
                </button>
                {activeMembers
                  .filter((m) => m.role !== 'coordinator')
                  .map((m) => (
                    <button key={m.name} type="button" className="sw-quick-chip" onClick={() => handleInsertMention(m.name)}>
                      @{m.name}
                    </button>
                  ))}
              </div>
              <div className="sw-composer-box">
                <textarea
                  ref={draftRef}
                  value={draft}
                  aria-label="在公共消息板发送人工插话"
                  placeholder="在公共板插话（例如：@coordinator 请先优先验收测试模块）"
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      handleSendHuman()
                    }
                  }}
                />
                <button
                  type="button"
                  className="sw-btn-primary"
                  disabled={!draft.trim() || busyKey !== null}
                  onClick={handleSendHuman}
                >
                  <SendIcon />
                  发送
                </button>
              </div>
              <span className="sw-composer-hint">Ctrl+Enter 发送 · 使用 @成员 精准唤醒，点击 #seq 可引用或跳转 · Alt+1~4 切换视图</span>
            </>
          )}
        </footer>
      )}

      {/* Interactive Git Tree LandDiffModal */}
      {landTarget && (
        <LandDiffModal
          open
          sessionId={sessionId}
          workerName={landTarget.name}
          workerRole={landTarget.role === 'coordinator' ? undefined : landTarget.role}
          workerAgentRuntime={landTarget.agentRuntime}
          workerAgentEnv={landTarget.agentEnv}
          workspacePath={landTarget.workspacePath}
          ownedPaths={landTarget.ownedPaths}
          request={landDiffRequest}
          shadowVerify={shadowVerify}
          onClose={() => setLandTarget(null)}
          onLanded={handleLanded}
          onSteerSent={(workerName) => setNotice(`已发回 @${workerName} 自动消解冲突。`)}
        />
      )}

      {/* Slide-over Compute & Environment Drawer (mounted strictly when open) */}
      {envDrawerOpen && (
        <EnvDrawer
          open
          sessionId={sessionId}
          request={envDrawerRequest}
          liveTelemetry={telemetry}
          defaultTab={envDrawerTab}
          onClose={() => setEnvDrawerOpen(false)}
          onPresetApplied={(pid) => setNotice(`已切换路由预设：${pid}`)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Browser Plugin Entrypoint
// ---------------------------------------------------------------------------

export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight', 'connection']

export function apply(ctx: SwarmClientContext): void {
  let sessionsRef: SwarmSessionsSource | undefined
  let uiWorkspaceRef: UiWorkspaceLike | undefined
  const sessionsListeners = new Set<() => void>()
  const autoOpenedHandoffs = new Set<string>()
  const lastSeenActiveBySession = new Map<string, string>()
  const telemetryStore = createTelemetryStore()

  ctx.effect(() => () => {
    telemetryStore.dispose()
  }, 'dsh-swarm: telemetry SSE store')

  const notifySessionsChange = () => {
    for (const listener of sessionsListeners) listener()
  }

  const request: RpcRequest = async (method, params, signal) => {
    const res = await ctx.connection.rpc.call(RPC_CHANNEL, method, params, signal)
    if (!res.ok) throw new Error(res.error.message)
    return res.value as SwarmRpcReplies[typeof method]
  }

  const openTab = (sessionId: string) => {
    ctx.sidebarRight.openTabIn(sessionId, TAB_KIND)
  }

  const bridges: ClientBridges = {
    request,
    getSessions: () => sessionsRef,
    getUiWorkspace: () => uiWorkspaceRef,
    openTab,
    subscribeSessionsChange: (listener) => {
      sessionsListeners.add(listener)
      return () => {
        sessionsListeners.delete(listener)
      }
    },
    subscribeTelemetry: telemetryStore.subscribe,
    getTelemetrySnapshot: telemetryStore.getSnapshot,
    prefillComposer: (_sessionId, text) => prefillHostComposer(text),
    focusComposer: () => focusHostComposer(),
  }

  // Right-Sidebar Tab definition
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: PLUGIN_ID,
        kind: TAB_KIND,
        priority: 'extension',
        title: () => '蜂群协作',
        guide: [
          {
            id: TAB_KIND,
            order: 56,
            title: () => '蜂群协作',
            description: () => 'Swarm · Boost · Teamwork 多代理协同看板',
            icon: SwarmIcon,
          },
        ],
      }),
    'dsh-swarm: sidebar tab',
  )

  // Right-Sidebar Tab body
  ctx.slots.inject('sidebar.right.pane.tab', () =>
    ctx.slots.register(
      { name: 'sidebar.right.pane.tab', key: PLUGIN_ID },
      (props) => {
        const sessionId = String(props.sessionId ?? '')
        return <SwarmPanel key={sessionId} sessionId={sessionId} bridges={bridges} />
      },
    ),
  )

  // Session header action button (right next to LLMnotBook order 50)
  ctx.slots.inject('conversation.session.header.actions', () =>
    ctx.slots.register(
      { name: 'conversation.session.header.actions', id: PLUGIN_ID, order: 55 },
      (props) => {
        const sessionId = String(props.sessionId ?? '')
        return (
          <button
            type="button"
            title="蜂群协作"
            aria-label="蜂群协作"
            onClick={() => openTab(sessionId)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: 5,
              color: 'inherit',
              border: 0,
              background: 'transparent',
              cursor: 'pointer',
            }}
          >
            <SwarmIcon size={17} />
          </button>
        )
      },
    ),
  )

  // Mount native DSH surfaces (Composer Dock, Inline Command Cards, Activity Island)
  const disposeSurfaces = registerSwarmSurfaces(ctx as unknown as SwarmSurfacesContext, {
    request,
    openTab,
    getSessions: () => sessionsRef,
    subscribeSessionsChange: bridges.subscribeSessionsChange,
    focusComposer: bridges.focusComposer,
    useLiveTelemetry: (sessionId: string, enabled = true) => useLiveTelemetry(bridges, sessionId, enabled),
    useSwarmSummary: (sessionId: string) => useSessionProjection<SwarmSummaryView>(bridges, sessionId, SUMMARY_PROJECTION_KEY),
  })
  ctx.effect(() => disposeSurfaces, 'dsh-swarm: native surfaces')

  // Optional: auto-open right-sidebar tab on /handoff or /swarm command execution
  ctx.inject(['commandUi'], (raw) => {
    const scope = raw as unknown as CommandUiScope
    scope.on('command/executed', (sessionId, cmd, result) => {
      if ((cmd === 'handoff' || cmd === 'swarm') && result.kind === 'success') {
        openTab(sessionId)
      }
    })
  })

  // Optional: reactive zero-polling projection store + auto-open on newly active handoffId
  ctx.inject(['sessions'], (raw) => {
    const scope = raw as { sessions?: SwarmSessionsSource; effect?: SwarmClientContext['effect'] }
    const sessions = scope.sessions
    if (!sessions) return
    sessionsRef = sessions
    notifySessionsChange()

    const checkAutoOpen = () => {
      const map = sessions.list.getSnapshot().projectionsBySession
      if (!map) return
      for (const [sid, entry] of Object.entries(map)) {
        const val = entry?.values?.[PROJECTION_KEY] as SwarmStateView | null | undefined
        if (!val || val.status !== 'active') continue
        const key = `${sid}:${val.handoffId}`
        if (lastSeenActiveBySession.get(sid) === val.handoffId) continue
        lastSeenActiveBySession.set(sid, val.handoffId)
        if (!autoOpenedHandoffs.has(key)) {
          autoOpenedHandoffs.add(key)
          openTab(sid)
        }
      }
    }

    const off = sessions.list.subscribe(checkAutoOpen)
    const registerEffect = typeof scope.effect === 'function' ? scope.effect.bind(scope) : ctx.effect.bind(ctx)
    registerEffect(() => () => {
      off()
      autoOpenedHandoffs.clear()
      lastSeenActiveBySession.clear()
      if (sessionsRef === sessions) {
        sessionsRef = undefined
        notifySessionsChange()
      }
    }, 'dsh-swarm: sessions projection bridge')
  })

  // Optional: one-click open worker session
  ctx.inject(['uiWorkspace'], (raw) => {
    const scope = raw as { uiWorkspace?: UiWorkspaceLike; effect?: SwarmClientContext['effect'] }
    const ws = scope.uiWorkspace
    if (!ws) return
    uiWorkspaceRef = ws
    const registerEffect = typeof scope.effect === 'function' ? scope.effect.bind(scope) : ctx.effect.bind(ctx)
    registerEffect(() => () => {
      if (uiWorkspaceRef === ws) uiWorkspaceRef = undefined
    }, 'dsh-swarm: uiWorkspace bridge')
  })
}
