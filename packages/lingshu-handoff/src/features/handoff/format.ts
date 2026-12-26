import type {
  AuthorRole, BoardTag, HandoffMode, HandoffStatus, LiveWorkerPhase, MemberRole, MemberState,
  RollbackEntry, RosterMember, SwarmStateView, TaskStatus, TokenTotals,
} from '../../protocol.js'
import type { PixelBeeState } from '../../ui/HiveDagView.js'

export const RELAY_AGENT_OPTIONS: readonly { readonly id: string; readonly label: string }[] = [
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

export const PROJECTION_KEY = 'dshSwarm'
export const SUMMARY_PROJECTION_KEY = 'dshSwarmSummary'
export const MSG_COLLAPSE_THRESHOLD = 480

export type MainTab = 'overview' | 'board' | 'members' | 'hive'
export type BoardFilterTab = 'all' | 'milestones' | 'member'

export const MAIN_TAB_ORDER: readonly MainTab[] = ['overview', 'board', 'members', 'hive']
export const FILTER_TAB_ORDER: readonly BoardFilterTab[] = ['all', 'milestones', 'member']

// ---------------------------------------------------------------------------
// Unified Chinese Microcopy Maps (aligned with `locale/zh.json` & `tokens.css`)
// ---------------------------------------------------------------------------

export const HANDOFF_STATUS_LABEL: Readonly<Record<HandoffStatus, string>> = {
  idle: '空闲',
  active: '执行中',
  paused: '已暂停',
  done: '已完成',
  cancelled: '已终止',
}

export const MODE_LABEL: Readonly<Record<HandoffMode, string>> = {
  swarm: 'Swarm 蜂群',
  boost: 'Boost 攻坚',
  teamwork: 'Teamwork 团队',
  fast: 'Fast 极速',
}

export const ROLE_LABEL: Readonly<Record<MemberRole, string>> = {
  coordinator: '协调者',
  worker: '执行者',
  verifier: '验证者',
  critic: '攻坚专家',
}

export const AUTHOR_ROLE_LABEL: Readonly<Record<AuthorRole, string>> = {
  coordinator: '协调者',
  worker: '执行者',
  verifier: '验证者',
  critic: '攻坚专家',
  human: '人工',
  system: '系统',
}

export const MEMBER_STATE_LABEL: Readonly<Record<MemberState, string>> = {
  working: '工作中',
  waiting: '休眠等待',
  stopped: '已停驻',
  killed: '已终止',
}

export const LIVE_PHASE_LABEL: Readonly<Record<LiveWorkerPhase, string>> = {
  idle: '空闲',
  thinking: '思考中',
  tool: '执行工具',
  streaming: '流式输出',
}

export const TASK_STATUS_LABEL: Readonly<Record<TaskStatus, string>> = {
  pending: '待办',
  in_progress: '进行中',
  verifying: '验收中',
  done: '已完成',
  blocked: '阻塞',
}

export const TAG_LABEL: Readonly<Record<BoardTag, string>> = {
  note: '',
  done: '完成',
  checkpoint: '检查点',
  blocked: '阻塞',
  stall: '停滞',
  claim: '认领',
  decision: '决策',
}

export interface LaunchpadPreset {
  readonly mode: HandoffMode
  readonly title: string
  readonly badge: string
  readonly desc: string
  readonly prefix: string
  readonly placeholder: string
}

export const LAUNCHPAD_PRESETS: readonly LaunchpadPreset[] = [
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

export const EMPTY_TOTALS: TokenTotals = {
  input: 0,
  cachedInput: 0,
  output: 0,
  reasoning: 0,
  estimatedCostUsd: 0,
}

export function depChipClass(status: TaskStatus | undefined): string {
  if (status === 'done') return 'sw-dep-chip sw-dep-chip-done'
  if (status === 'blocked') return 'sw-dep-chip sw-dep-chip-blocked'
  return 'sw-dep-chip'
}

export function tagPillClass(tag: BoardTag): string {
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

export function rolePillClass(role: MemberRole | AuthorRole): string {
  switch (role) {
    case 'coordinator': return 'sw-pill sw-pill-role-coordinator'
    case 'worker': return 'sw-pill sw-pill-role-worker'
    case 'verifier': return 'sw-pill sw-pill-role-verifier'
    case 'critic': return 'sw-pill sw-pill-role-critic'
    case 'human': return 'sw-pill sw-pill-role-human'
    default: return 'sw-pill sw-pill-role-system'
  }
}

export function statusDotClass(status: HandoffStatus): string {
  switch (status) {
    case 'active': return 'sw-ag-live-dot sw-ag-live-dot-ok'
    case 'paused': return 'sw-ag-live-dot sw-ag-live-dot-warn'
    case 'cancelled': return 'sw-ag-live-dot sw-ag-live-dot-bad'
    case 'done': return 'sw-ag-live-dot sw-ag-live-dot-done'
    default: return 'sw-ag-live-dot'
  }
}

export function mapMemberToBeeState(member: RosterMember | undefined, isLiveActive = false): PixelBeeState {
  if (!member) return 'waiting'
  if (member.state === 'killed') return 'killed'
  if (isLiveActive || member.state === 'working') return 'working'
  if (member.landed) return 'landed'
  if (member.state === 'stopped') return 'paused'
  return 'waiting'
}

export function formatTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return ''
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

export function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0'
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`
  return String(Math.round(count))
}

export function formatRatioPct(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0%'
  const clamped = Math.min(1, Math.max(0, ratio))
  return `${Math.round(clamped * 100)}%`
}

export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0'
  if (amount < 0.01) return `$${amount.toFixed(4)}`
  return `$${amount.toFixed(2)}`
}

export function formatElapsed(startedAt: number | null | undefined, nowMs: number): string {
  if (!startedAt || !Number.isFinite(startedAt) || startedAt <= 0) return ''
  const sec = Math.max(0, Math.floor((nowMs - startedAt) / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  return `${min}m${rem < 10 ? '0' : ''}${rem}s`
}

export function formatDurationMs(startedAt: number, finishedAt: number | undefined): string {
  if (!finishedAt || finishedAt < startedAt) return ''
  const ms = finishedAt - startedAt
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

export function shortenPath(p: string): string {
  const normalized = p.replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length <= 3) return p
  return `…/${parts.slice(-3).join('/')}`
}

export function summarizeLine(raw: string, maxLen = 78): string {
  const compact = raw
    .replace(/\r?\n+/g, ' ')
    .replace(/^\s*(?:@[a-z0-9][a-z0-9_-]{0,23}[\s,;:]*)+\[(?:done|checkpoint|blocked|stall|claim|decision)\]\s*/i, '')
    .replace(/^\s*\[(?:done|checkpoint|blocked|stall|claim|decision)\]\s*/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  if (compact.length <= maxLen) return compact
  return `${compact.slice(0, maxLen - 1)}…`
}

export function sanitizeFilename(raw: string): string {
  const cleaned = raw.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\s+/g, '-')
  return (cleaned || 'dsh-swarm-report').slice(0, 48)
}

export function isEditableElement(target: EventTarget | null): boolean {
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

export function focusHostComposer(): void {
  findHostComposerTextarea()?.focus()
}

export function prefillHostComposer(text: string): boolean {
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

export async function copyTextToClipboard(text: string): Promise<boolean> {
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

export function downloadMarkdownFile(filename: string, markdown: string): boolean {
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

export function resolveLatestLandEntry(member: RosterMember, state: SwarmStateView): RollbackEntry | null {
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

export function budgetToneClass(budgetDisplayPct: number): string {
  if (budgetDisplayPct >= 100) return 'sw-budget-crit'
  if (budgetDisplayPct >= 80) return 'sw-budget-warn'
  return 'sw-budget-ok'
}
