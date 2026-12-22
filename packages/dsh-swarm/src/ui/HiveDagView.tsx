/**
 * Interactive SVG visualizations for `dsh-swarm`:
 * 1. Teamwork 任务依赖图 (deterministic topological DAG with detail drawer)
 * 2. Antigravity 蜂巢拓扑 (axial-hex hive map with live pulses & #seq timeline replay)
 *
 * Strictly zero runtime dependencies beyond `react` (type-only imports from `../protocol.js`).
 */

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CSSProperties, JSX, KeyboardEvent } from 'react'
import type {
  BoardMessage,
  BoardTag,
  LiveWorkerTelemetry,
  MemberRole,
  MemberState,
  PlanTask,
  RosterMember,
  ShadowVerifyStatus,
  SwarmStateView,
  TaskStatus,
  WorkerContextMode,
} from '../protocol.js'

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type HiveSubView = 'dag' | 'hive' | 'split'

export type PixelBeeState = 'working' | 'waiting' | 'paused' | 'blocked' | 'killed' | 'landed'

export interface PixelBeeProps {
  readonly name: string
  readonly state?: PixelBeeState
  readonly isQueen?: boolean
  readonly scale?: 1 | 2 | 3
  readonly bobbing?: boolean
  readonly className?: string
}

export interface HiveDagViewProps {
  readonly state: SwarmStateView
  readonly board?: readonly BoardMessage[]
  readonly defaultView?: HiveSubView
  readonly previewOnly?: boolean
  readonly liveTelemetry?: Readonly<Record<string, LiveWorkerTelemetry>>
  readonly shadowVerify?: ShadowVerifyStatus | null
  readonly onOpenSession?: (sessionId: string) => void
  readonly onBoostTask?: (taskId: string) => void
  readonly onBoostMember?: (memberName: string) => void
  readonly onJumpSeq?: (seq: number) => void
  readonly onFilterMember?: (memberName: string) => void
  readonly onPreviewLand?: (member: RosterMember) => void
  readonly onSteerMember?: (memberName: string, message: string) => Promise<void> | void
  readonly compact?: boolean
  readonly className?: string
}

// ---------------------------------------------------------------------------
// Pure SVG Pixel-Bee Engine (1:1 port of Antigravity hive.js drawBee, SSR-safe)
// ---------------------------------------------------------------------------

const BEE_W = 22
const BEE_H = 18
const BEE_HUE_PALETTE: readonly number[] = [12, 150, 262, 330, 196, 228, 96, 28, 290, 175, 350, 60]
const BEE_N4: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]]

interface BeeRamp {
  readonly spec: string
  readonly hi: string
  readonly mid: string
  readonly sh: string
  readonly ol: string
  readonly skh: string
  readonly sk: string
  readonly skd: string
}

interface ColorPathRun {
  readonly fill: string
  readonly d: string
}

interface BeeSvgLayers {
  readonly backF0: readonly ColorPathRun[]
  readonly backF1: readonly ColorPathRun[]
  readonly body: readonly ColorPathRun[]
  readonly frontF0: readonly ColorPathRun[]
  readonly frontF1: readonly ColorPathRun[]
}

const beeLayersCache = new Map<string, BeeSvgLayers>()

function hashBeeName(s: string): number {
  let a = 7
  for (const ch of s) {
    a = (a * 31 + ch.charCodeAt(0)) >>> 0
  }
  return a
}

function beeHueOf(name: string, isQueen?: boolean): number {
  if (isQueen || name === 'coordinator') return 46
  return BEE_HUE_PALETTE[hashBeeName(name) % BEE_HUE_PALETTE.length]
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360
  const sat = s / 100
  const lit = l / 100
  const a = sat * Math.min(lit, 1 - lit)
  const f = (n: number) => {
    const k = (n + hue / 30) % 12
    const v = lit - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))
    return Math.round(v * 255).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

function shiftHue(h: number, target: number, amt: number): number {
  const d = ((target - h + 540) % 360) - 180
  return h + d * amt
}

function buildBeeRamp(hue: number): BeeRamp {
  return {
    spec: hslToHex(shiftHue(hue, 55, 0.28), 96, 90),
    hi: hslToHex(shiftHue(hue, 55, 0.18), 90, 74),
    mid: hslToHex(hue, 78, 60),
    sh: hslToHex(shiftHue(hue, 265, 0.22), 58, 44),
    ol: hslToHex(shiftHue(hue, 265, 0.35), 42, 19),
    skh: hslToHex(shiftHue(hue, 265, 0.15), 20, 30),
    sk: hslToHex(shiftHue(hue, 265, 0.3), 24, 18),
    skd: hslToHex(shiftHue(hue, 265, 0.45), 32, 10),
  }
}

function compilePixelGrid(grid: readonly (string | null)[]): readonly ColorPathRun[] {
  const byColor = new Map<string, string[]>()
  for (let y = 0; y < BEE_H; y++) {
    let x = 0
    while (x < BEE_W) {
      const col = grid[y * BEE_W + x]
      if (!col) {
        x += 1
        continue
      }
      let run = 1
      while (x + run < BEE_W && grid[y * BEE_W + x + run] === col) run += 1
      let list = byColor.get(col)
      if (!list) {
        list = []
        byColor.set(col, list)
      }
      list.push(`M${x} ${y}h${run}v1h-${run}z`)
      x += run
    }
  }
  const out: ColorPathRun[] = []
  for (const [fill, segs] of byColor.entries()) {
    out.push({ fill, d: segs.join('') })
  }
  return out
}

function expandWingRows(spec: readonly (readonly [number, number, number])[]): (readonly [number, number])[] {
  const pts: (readonly [number, number])[] = []
  for (const [y, x0, x1] of spec) {
    for (let x = x0; x <= x1; x++) pts.push([x, y])
  }
  return pts
}

function paintWingGrid(pts: readonly (readonly [number, number])[], glint: boolean): readonly ColorPathRun[] {
  const grid: (string | null)[] = new Array(BEE_W * BEE_H).fill(null)
  const set = new Set<string>(pts.map(([x, y]) => `${x},${y}`))
  const interior: (readonly [number, number])[] = []
  for (const [x, y] of pts) {
    if (x < 0 || y < 0 || x >= BEE_W || y >= BEE_H) continue
    const edge = BEE_N4.some(([dx, dy]) => !set.has(`${x + dx},${y + dy}`))
    grid[y * BEE_W + x] = edge ? 'rgba(140,160,192,0.9)' : 'rgba(255,255,255,0.72)'
    if (!edge) interior.push([x, y])
  }
  if (glint && interior.length > 0) {
    interior.sort((a, b) => (a[1] - b[1]) || (a[0] - b[0]))
    const [gx, gy] = interior[0]
    grid[gy * BEE_W + gx] = '#FFFFFF'
  }
  return compilePixelGrid(grid)
}

function getBeeSvgLayers(name: string, isQueen: boolean, state: PixelBeeState): BeeSvgLayers {
  const queen = isQueen || name === 'coordinator'
  const hue = beeHueOf(name, queen)
  const landed = state === 'paused' || state === 'killed' || state === 'landed'
  const asleep = state === 'paused'
  const key = `${hue}|${queen ? 1 : 0}|${landed ? 1 : 0}|${asleep ? 1 : 0}`
  const cached = beeLayersCache.get(key)
  if (cached) return cached
  if (beeLayersCache.size > 512) beeLayersCache.clear()

  const R = buildBeeRamp(hue)
  const grid: (string | null)[] = new Array(BEE_W * BEE_H).fill(null)
  const plot = (x: number, y: number, col: string) => {
    if (x < 0 || y < 0 || x >= BEE_W || y >= BEE_H) return
    grid[y * BEE_W + x] = col
  }

  const cx = 11
  const cy = 10.5
  const rx = 7.3
  const ry = 4.8
  const inside = (x: number, y: number) => {
    const nx = (x + 0.5 - cx) / rx
    const ny = (y + 0.5 - cy) / ry
    return nx * nx + ny * ny <= 1
  }
  const stripe = (x: number, y: number) => {
    const ny = (y + 0.5 - cy) / ry
    const u = x + 0.5 + 1.15 * ny * ny
    return (u > 10.6 && u < 12.5) || (u > 14.3 && u < 16.1) || u > 17.9
  }
  const lLen = Math.hypot(-0.42, -0.62, 0.66)
  const lx = -0.42 / lLen
  const ly = -0.62 / lLen
  const lz = 0.66 / lLen

  for (let y = 0; y < BEE_H; y++) {
    for (let x = 0; x < BEE_W; x++) {
      if (!inside(x, y)) continue
      const nx = (x + 0.5 - cx) / rx
      const ny = (y + 0.5 - cy) / ry
      const rr = Math.min(1, nx * nx + ny * ny)
      const nz = Math.sqrt(1 - rr)
      const intensity = nx * lx + ny * ly + nz * lz
      if (stripe(x, y)) {
        plot(x, y, intensity > 0.80 ? R.skh : intensity > 0.30 ? R.sk : R.skd)
      } else {
        plot(x, y, intensity > 0.965 ? R.spec : intensity > 0.78 ? R.hi : intensity > 0.26 ? R.mid : R.sh)
      }
    }
  }
  for (let y = 0; y < BEE_H; y++) {
    for (let x = 0; x < BEE_W; x++) {
      if (inside(x, y)) continue
      const nbs = BEE_N4.filter(([dx, dy]) => inside(x + dx, y + dy))
      if (nbs.length === 0) continue
      const nx = (x + 0.5 - cx) / rx
      const ny = (y + 0.5 - cy) / ry
      const nLen = Math.hypot(nx, ny) || 1
      const d = (nx / nLen) * lx + (ny / nLen) * ly
      const nextToStripe = nbs.some(([dx, dy]) => stripe(x + dx, y + dy))
      plot(x, y, d > 0.5 && !nextToStripe ? R.sh : R.ol)
    }
  }

  // Stinger
  plot(19, 10, R.ol)
  plot(20, 10, R.ol)

  // Eyes & blush
  if (asleep) {
    plot(6, 10, R.ol)
    plot(7, 10, R.ol)
  } else {
    plot(6, 9, '#FFFFFF')
    plot(7, 9, R.skd)
    plot(6, 10, R.skd)
    plot(7, 10, R.skd)
  }
  plot(5, 11, 'rgba(255,128,150,0.55)')
  plot(4, 11, 'rgba(255,128,150,0.35)')

  // Queen golden crown + ruby gem vs worker curved antennae
  if (queen) {
    const g1 = '#F7CE5B'
    const g2 = '#FFE9A6'
    const g3 = '#C98A2B'
    for (const [x, y] of [[5, 5], [6, 5], [7, 5], [8, 5], [9, 5]] as const) plot(x, y, g1)
    plot(5, 4, g2)
    plot(7, 4, g2)
    plot(9, 4, g2)
    plot(7, 3, g2)
    plot(5, 5, g3)
    plot(9, 5, g3)
    plot(7, 5, '#E4566A')
  } else {
    for (const [x, y] of [[7, 5], [6, 4], [5, 3]] as const) plot(x, y, R.ol)
    plot(4, 3, R.sk)
    for (const [x, y] of [[9, 5], [9, 4], [9, 3]] as const) plot(x, y, R.ol)
    plot(8, 2, R.sk)
  }

  // Sleeping "Z" glyph
  if (asleep) {
    for (const [x, y] of [[0, 0], [1, 0], [2, 0], [3, 0], [2, 1], [1, 2], [0, 3], [1, 3], [2, 3], [3, 3]] as const) {
      plot(x, y, '#8C90A6')
    }
  }

  const backF0 = landed
    ? []
    : paintWingGrid(expandWingRows([[1, 16, 17], [2, 16, 18], [3, 15, 18], [4, 15, 17], [5, 15, 16]]), false)
  const frontF0 = landed
    ? paintWingGrid(expandWingRows([[5, 14, 17], [6, 13, 18]]), true)
    : paintWingGrid(expandWingRows([[0, 13, 14], [1, 12, 15], [2, 11, 15], [3, 11, 14], [4, 11, 13], [5, 11, 12]]), true)
  const backF1 = landed
    ? []
    : paintWingGrid(expandWingRows([[3, 16, 18], [4, 15, 19], [5, 16, 18]]), false)
  const frontF1 = landed
    ? []
    : paintWingGrid(expandWingRows([[3, 13, 16], [4, 12, 17], [5, 12, 17], [6, 13, 15]]), true)

  const layers: BeeSvgLayers = {
    backF0,
    backF1,
    body: compilePixelGrid(grid),
    frontF0,
    frontF1,
  }
  beeLayersCache.set(key, layers)
  return layers
}

export function getBeeAccentColor(name: string, isQueen?: boolean): string {
  return hslToHex(beeHueOf(name, isQueen), 78, 60)
}

export function getBeeTileStyle(name: string, isQueen?: boolean): CSSProperties {
  if (isQueen || name === 'coordinator') {
    return {
      backgroundColor: 'var(--sw-queen-tile)',
      backgroundImage: 'var(--sw-queen-pattern)',
    }
  }
  return {
    background: `color-mix(in srgb, ${getBeeAccentColor(name, false)} 22%, var(--sw-bg-card))`,
  }
}

function BeeGlyphPaths({
  name,
  isQueen = false,
  state = 'working',
}: {
  readonly name: string
  readonly isQueen?: boolean
  readonly state?: PixelBeeState
}): JSX.Element {
  const layers = getBeeSvgLayers(name, isQueen, state)
  return (
    <>
      {layers.backF0.length > 0 && (
        <g className="sw-bee-wing-f0">
          {layers.backF0.map((r, i) => <path key={`b0-${i}`} d={r.d} fill={r.fill} />)}
        </g>
      )}
      {layers.backF1.length > 0 && (
        <g className="sw-bee-wing-f1">
          {layers.backF1.map((r, i) => <path key={`b1-${i}`} d={r.d} fill={r.fill} />)}
        </g>
      )}
      <g>
        {layers.body.map((r, i) => <path key={`body-${i}`} d={r.d} fill={r.fill} />)}
      </g>
      {layers.frontF0.length > 0 && (
        <g className="sw-bee-wing-f0">
          {layers.frontF0.map((r, i) => <path key={`f0-${i}`} d={r.d} fill={r.fill} />)}
        </g>
      )}
      {layers.frontF1.length > 0 && (
        <g className="sw-bee-wing-f1">
          {layers.frontF1.map((r, i) => <path key={`f1-${i}`} d={r.d} fill={r.fill} />)}
        </g>
      )}
    </>
  )
}

export function PixelBee({
  name,
  state = 'working',
  isQueen = false,
  scale = 1,
  bobbing = false,
  className,
}: PixelBeeProps): JSX.Element {
  const cls = [
    'sw-bee-svg',
    state === 'working' || state === 'blocked' ? 'sw-bee-working' : '',
    state === 'waiting' ? 'sw-bee-waiting' : '',
    state === 'killed' ? 'sw-bee-killed' : '',
    bobbing ? 'sw-bee-bobbing' : '',
    className ?? '',
  ].filter(Boolean).join(' ')

  return (
    <svg
      className={cls}
      viewBox={`0 0 ${BEE_W} ${BEE_H}`}
      width={BEE_W * scale}
      height={BEE_H * scale}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <BeeGlyphPaths name={name} isQueen={isQueen} state={state} />
    </svg>
  )
}

function memberToBeeState(member: RosterMember, isReplaying = false, isActive = false, isBlocked = false): PixelBeeState {
  if (member.state === 'killed') return 'killed'
  if (isBlocked) return 'blocked'
  if (isActive || (!isReplaying && member.state === 'working')) return 'working'
  if (member.state === 'stopped') return 'paused'
  if (member.landed && member.state === 'waiting') return 'landed'
  return 'waiting'
}

// ---------------------------------------------------------------------------
// Shared Phase D Runtime / WSL2 Source Micro-Badge Formatter
// ---------------------------------------------------------------------------

export interface RuntimeChipBadge {
  readonly label: string
  readonly isWsl: boolean
}

export function formatRuntimeChip(
  agentRuntime?: string,
  agentEnv?: 'host' | 'wsl',
): RuntimeChipBadge | null {
  const raw = agentRuntime?.trim() ?? ''
  const lower = raw.toLowerCase()
  const isWsl = lower.startsWith('wsl:') || agentEnv === 'wsl'
  const spec = lower.startsWith('wsl:') ? raw.slice(4).trim() : raw
  const specLower = spec.toLowerCase()

  if (!spec || specLower === 'dsh') {
    if (!isWsl) return null
    return { label: 'WSL2 ext4', isWsl: true }
  }

  let base: string
  if (specLower === 'claude') base = 'Claude'
  else if (specLower === 'codex') base = 'Codex'
  else if (specLower === 'gemini') base = 'Gemini'
  else if (specLower === 'opencode') base = 'OpenCode'
  else if (specLower.startsWith('acp:') || specLower === 'acp') base = 'ACP'
  else base = spec.length > 10 ? `${spec.slice(0, 9)}…` : spec

  return {
    label: isWsl ? `${base} · WSL` : base,
    isWsl,
  }
}

function estimateChipWidth(label: string): number {
  let cols = 0
  for (const ch of label) {
    cols += ch === '·' || ch === ' ' ? 3.2 : 4.5
  }
  return Math.max(30, Math.ceil(cols + 8))
}

// ---------------------------------------------------------------------------
// Localized Chinese Labels
// ---------------------------------------------------------------------------

const TASK_STATUS_LABEL: Readonly<Record<TaskStatus, string>> = {
  pending: '待办',
  in_progress: '进行中',
  verifying: '验收中',
  done: '已完成',
  blocked: '阻塞',
}

const ROLE_LABEL: Readonly<Record<MemberRole, string>> = {
  coordinator: '协调者',
  worker: '执行者',
  verifier: '验证者',
  critic: '攻坚专家',
}

const MEMBER_STATE_LABEL: Readonly<Record<MemberState, string>> = {
  working: '工作中',
  waiting: '休眠等待',
  stopped: '已停驻',
  killed: '已终止',
}

const TAG_LABEL: Readonly<Record<BoardTag, string>> = {
  note: '普通',
  done: '完成',
  checkpoint: '检查点',
  blocked: '阻塞',
  stall: '停滞',
  claim: '认领',
  decision: '决策',
}

const SHADOW_PHASE_LABEL: Readonly<Record<ShadowVerifyStatus['phase'], string>> = {
  idle: '待命',
  applying: '影子应用补丁',
  verifying: '影子集成验证中',
  passed: '影子验证通过',
  failed: '影子验证未通过',
}

const CONTEXT_MODE_LABEL: Readonly<Record<WorkerContextMode, string>> = {
  diff: 'Diff 审查',
  fresh: '干净会话',
  fork: '分叉上下文',
}

function lookupTelemetry(
  map: Readonly<Record<string, LiveWorkerTelemetry>> | undefined,
  memberName: string | undefined,
): LiveWorkerTelemetry | undefined {
  if (!map || !memberName) return undefined
  if (Object.prototype.hasOwnProperty.call(map, memberName)) return map[memberName]
  const target = memberName.toLowerCase()
  if (Object.prototype.hasOwnProperty.call(map, target)) return map[target]
  for (const key of Object.keys(map)) {
    if (key.toLowerCase() === target) return map[key]
  }
  return undefined
}

function isTelemetryActive(telemetry: LiveWorkerTelemetry | undefined): boolean {
  if (!telemetry) return false
  return (
    telemetry.phase === 'tool' ||
    telemetry.phase === 'thinking' ||
    telemetry.phase === 'streaming' ||
    telemetry.currentTool !== null
  )
}

function isShadowActiveFor(
  shadowVerify: ShadowVerifyStatus | null | undefined,
  memberName: string | undefined,
): boolean {
  if (!shadowVerify || !memberName) return false
  if (shadowVerify.member.toLowerCase() !== memberName.toLowerCase()) return false
  return shadowVerify.phase === 'applying' || shadowVerify.phase === 'verifying'
}

function isShadowVisibleFor(
  shadowVerify: ShadowVerifyStatus | null | undefined,
  memberName: string | undefined,
): boolean {
  if (!shadowVerify || !memberName) return false
  if (shadowVerify.member.toLowerCase() !== memberName.toLowerCase()) return false
  return shadowVerify.phase !== 'idle'
}

function canPreviewLandMember(member: RosterMember | undefined): member is RosterMember {
  return Boolean(
    member &&
    member.role !== 'coordinator' &&
    member.workspaceMode === 'tree' &&
    !member.landed &&
    member.state !== 'killed',
  )
}

function formatTelemetryPhase(telemetry: LiveWorkerTelemetry): string {
  if (telemetry.phase === 'tool' || telemetry.currentTool) return '调用工具'
  if (telemetry.phase === 'streaming') return '生成输出'
  if (telemetry.phase === 'thinking') return '思考规划'
  return '待命'
}

function formatElapsedCompact(startedAt: number | null | undefined, nowMs: number): string {
  if (!startedAt || !Number.isFinite(startedAt) || startedAt <= 0) return ''
  const secs = Math.max(0, Math.floor((nowMs - startedAt) / 1000))
  if (secs < 60) return `${secs}s`
  const mins = Math.floor(secs / 60)
  return `${mins}m${secs % 60}s`
}

function formatActionDuration(startedAt: number, finishedAt: number | undefined, nowMs: number): string {
  const end = finishedAt && finishedAt >= startedAt ? finishedAt : nowMs
  const ms = Math.max(0, end - startedAt)
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
}

function formatBoostBadge(
  member: RosterMember | undefined,
  taskBoosted: boolean | undefined,
): { readonly text: string; readonly cls: string; readonly title: string } | null {
  if (member?.tier === 'boost') {
    if (member.boostEffective === true) {
      return {
        text: 'Boost 已生效',
        cls: 'sw-hv-badge sw-hv-badge-boost',
        title: '已实际切换至 Boost 强模型',
      }
    }
    if (member.boostEffective === false) {
      return {
        text: 'Boost 回退默认',
        cls: 'sw-hv-badge sw-hv-badge-warn',
        title: '未找到可用 Boost 强模型，当前已回退默认模型',
      }
    }
    return {
      text: 'Boost 升档',
      cls: 'sw-hv-badge sw-hv-badge-boost',
      title: '已标记为 Boost 档位',
    }
  }
  if (taskBoosted) {
    return {
      text: 'Boost 攻坚',
      cls: 'sw-hv-badge sw-hv-badge-boost',
      title: '任务已升档至 Boost 攻坚',
    }
  }
  return null
}

function shadowBadgeClass(phase: ShadowVerifyStatus['phase']): string {
  switch (phase) {
    case 'passed': return 'sw-hv-badge sw-hv-badge-ok'
    case 'failed': return 'sw-hv-badge sw-hv-badge-danger'
    case 'applying':
    case 'verifying': return 'sw-hv-badge sw-hv-badge-verify'
    default: return 'sw-hv-badge'
  }
}

function useLiveNowTick(active: boolean): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  useEffect(() => {
    if (!active || typeof window === 'undefined') return undefined
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  return nowMs
}

type HiveOverflowMenuEntry =
  | { readonly kind: 'sep'; readonly key: string }
  | {
      readonly kind: 'item'
      readonly key: string
      readonly label: string
      readonly variant?: 'default' | 'boost' | 'unland' | 'danger'
      readonly disabled?: boolean
      readonly onSelect: () => void
    }

function HiveOverflowMenu({
  items,
  ariaLabel,
  resetKey,
  upward = false,
  onOpenChange,
}: {
  readonly items: readonly HiveOverflowMenuEntry[]
  readonly ariaLabel: string
  readonly resetKey?: string
  readonly upward?: boolean
  readonly onOpenChange?: (open: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const focusTargetRef = useRef<'first' | 'last' | null>(null)
  const menuId = useId()

  const hasActionableItem = items.some((entry) => entry.kind === 'item')

  useEffect(() => {
    onOpenChange?.(open)
  }, [open, onOpenChange])

  useEffect(() => () => {
    onOpenChange?.(false)
  }, [onOpenChange])

  useEffect(() => {
    setOpen(false)
  }, [resetKey])

  useEffect(() => {
    if (!open || !focusTargetRef.current) return
    const target = focusTargetRef.current
    focusTargetRef.current = null
    const menuEl = menuRef.current
    if (!menuEl) return
    const buttons = Array.from(
      menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
    )
    if (buttons.length === 0) return
    const el = target === 'last' ? buttons[buttons.length - 1] : buttons[0]
    el?.focus()
  }, [open])

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (target && wrapRef.current?.contains(target)) return
      setOpen(false)
    }
    const onWrapKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    const wrapEl = wrapRef.current
    document.addEventListener('pointerdown', onPointerDown)
    wrapEl?.addEventListener('keydown', onWrapKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      wrapEl?.removeEventListener('keydown', onWrapKeyDown)
    }
  }, [open])

  if (!hasActionableItem) return null

  const openWithFocus = (target: 'first' | 'last') => {
    focusTargetRef.current = target
    setOpen(true)
  }

  const handleMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const menuEl = menuRef.current
    if (!menuEl) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
      return
    }
    if (e.key === 'Tab') {
      setOpen(false)
      return
    }
    const buttons = Array.from(
      menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
    )
    if (buttons.length === 0) return
    const currIdx = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      buttons[(currIdx + 1 + buttons.length) % buttons.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      buttons[(currIdx - 1 + buttons.length) % buttons.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      buttons[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      buttons[buttons.length - 1]?.focus()
    }
  }

  return (
    <div ref={wrapRef} className="sw-menu-wrap sw-menu-wrap-end">
      <button
        ref={triggerRef}
        type="button"
        className="sw-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={() => {
          if (open) {
            setOpen(false)
          } else {
            openWithFocus('first')
          }
        }}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            openWithFocus('first')
          } else if (!open && e.key === 'ArrowUp') {
            e.preventDefault()
            openWithFocus('last')
          }
        }}
      >
        ···
      </button>
      <div
        ref={menuRef}
        id={menuId}
        role="menu"
        hidden={!open}
        aria-label={ariaLabel}
        className={`sw-menu-popover ${upward ? 'sw-menu-popover-up' : ''}`.trim()}
        onKeyDown={handleMenuKeyDown}
      >
        {items.map((entry) => {
          if (entry.kind === 'sep') {
            return <div key={entry.key} role="separator" className="sw-menu-sep" />
          }
          const variantCls =
            entry.variant === 'boost'
              ? 'sw-menu-item-boost'
              : entry.variant === 'unland'
                ? 'sw-menu-item-unland'
                : entry.variant === 'danger'
                  ? 'sw-menu-item-danger'
                  : ''
          return (
            <button
              key={entry.key}
              type="button"
              role="menuitem"
              tabIndex={open ? 0 : -1}
              disabled={entry.disabled}
              className={`sw-menu-item ${variantCls}`.trim()}
              onClick={() => {
                setOpen(false)
                entry.onSelect()
              }}
            >
              {entry.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function ShadowVerifyInlineCard({ status }: { readonly status: ShadowVerifyStatus }) {
  const isRunning = status.phase === 'applying' || status.phase === 'verifying'
  const tail = status.tailLines?.slice(-4) ?? []
  return (
    <div
      className={`sw-hv-shadow-card ${isRunning ? 'sw-verify-bar-active' : ''}`.trim()}
      role="status"
      aria-live="polite"
    >
      <div className="sw-hv-shadow-head">
        <span className={shadowBadgeClass(status.phase)}>{SHADOW_PHASE_LABEL[status.phase]}</span>
        <span className="sw-hv-mono sw-hv-shadow-member">@{status.member}</span>
        {status.landId && <span className="sw-hv-mono sw-hv-shadow-meta">{status.landId}</span>}
      </div>
      {status.command && <div className="sw-hv-shadow-cmd sw-hv-mono" title={status.command}>{status.command}</div>}
      {status.summary && <div className="sw-hv-shadow-summary">{status.summary}</div>}
      {tail.length > 0 && (
        <pre className="sw-hv-shadow-tail">{tail.join('\n')}</pre>
      )}
    </div>
  )
}

function MemberLiveDrawer({
  telemetry,
}: {
  readonly telemetry: LiveWorkerTelemetry | undefined
}) {
  const active = isTelemetryActive(telemetry)
  const nowMs = useLiveNowTick(active)

  if (!telemetry) {
    return (
      <div className="sw-hv-live-panel" aria-label="成员实时动态">
        <span className="sw-hv-live-empty">暂无实时遥测数据（等待成员开始执行工具或 SSE 连接就绪）。</span>
      </div>
    )
  }

  const elapsed = active ? formatElapsedCompact(telemetry.turnStartedAt, nowMs) : ''
  const recent = telemetry.recentActions.slice(-5).reverse()

  return (
    <div className="sw-hv-live-panel" aria-label={`成员 ${telemetry.member} 实时动态`}>
      <div className="sw-hv-live-head">
        <span className={`sw-hv-live-dot ${active ? 'sw-hv-live-dot-active' : ''}`.trim()} aria-hidden="true" />
        <span className="sw-hv-live-phase">{formatTelemetryPhase(telemetry)}</span>
        {telemetry.step > 0 && (
          <span className="sw-hv-badge sw-hv-badge-telemetry sw-hv-mono">第 {telemetry.step} 步</span>
        )}
        {elapsed && <span className="sw-hv-live-elapsed sw-hv-mono">{elapsed}</span>}
        {telemetry.oscillationCount >= 2 && (
          <span className="sw-hv-badge sw-hv-badge-warn">连续重试 {telemetry.oscillationCount}</span>
        )}
      </div>

      {(telemetry.currentTool || telemetry.targetSummary) && (
        <div className="sw-hv-live-current">
          {telemetry.currentTool && (
            <span className="sw-hv-live-tool sw-hv-mono">{telemetry.currentTool}</span>
          )}
          {telemetry.targetSummary && (
            <span className="sw-hv-live-target" title={telemetry.targetSummary}>
              {telemetry.targetSummary}
            </span>
          )}
        </div>
      )}

      {recent.length > 0 ? (
        <ul className="sw-hv-live-list">
          {recent.map((act, idx) => (
            <li key={`${act.startedAt}-${act.tool}-${idx}`} className="sw-hv-live-item">
              <span
                className={`sw-hv-live-mark ${act.ok === false ? 'sw-hv-live-mark-err' : act.ok === true ? 'sw-hv-live-mark-ok' : ''}`.trim()}
                aria-label={act.ok === false ? '失败' : act.ok === true ? '成功' : '执行中'}
              >
                {act.ok === false ? '×' : act.ok === true ? '✓' : '·'}
              </span>
              <span className="sw-hv-mono sw-hv-live-item-tool">{act.tool}</span>
              <span className="sw-hv-live-item-target" title={act.targetSummary}>
                {act.targetSummary || '—'}
              </span>
              <span className="sw-hv-mono sw-hv-live-item-dur">
                {formatActionDuration(act.startedAt, act.finishedAt, nowMs)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <span className="sw-hv-live-empty">暂无最近工具记录。</span>
      )}
    </div>
  )
}

function MemberSteerInline({
  memberName,
  onSteerMember,
  onClose,
}: {
  readonly memberName: string
  readonly onSteerMember: (memberName: string, message: string) => Promise<void> | void
  readonly onClose: () => void
}) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [memberName])

  const submit = async () => {
    const trimmed = draft.trim()
    if (!trimmed || sending) return
    setSending(true)
    setError(null)
    try {
      await onSteerMember(memberName, trimmed)
      setDraft('')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '发送插话失败')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="sw-hv-steer-box" aria-label={`向 @${memberName} 插话改向`}>
      <div className="sw-hv-steer-row">
        <input
          ref={inputRef}
          type="text"
          className="sw-hv-steer-input"
          value={draft}
          disabled={sending}
          placeholder={`向 @${memberName} 发送插话改向指令…`}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') {
              e.preventDefault()
              void submit()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              onClose()
            }
          }}
        />
        <button
          type="button"
          className="sw-hv-btn sw-hv-btn-accent"
          disabled={sending || !draft.trim()}
          onClick={() => void submit()}
        >
          {sending ? '发送中…' : '发送'}
        </button>
        <button type="button" className="sw-hv-btn" disabled={sending} onClick={onClose}>
          取消
        </button>
      </div>
      {error && <span className="sw-hv-steer-err" role="alert">{error}</span>}
    </div>
  )
}

function statusColorVar(status: TaskStatus): string {
  switch (status) {
    case 'done': return 'var(--sw-ok)'
    case 'in_progress': return 'var(--sw-role-worker)'
    case 'verifying': return 'var(--sw-role-critic)'
    case 'blocked': return 'var(--sw-danger)'
    default: return 'var(--sw-fg-muted)'
  }
}

function statusBadgeClass(status: TaskStatus): string {
  switch (status) {
    case 'done': return 'sw-hv-badge sw-hv-badge-ok'
    case 'in_progress': return 'sw-hv-badge sw-hv-badge-worker'
    case 'verifying': return 'sw-hv-badge sw-hv-badge-boost'
    case 'blocked': return 'sw-hv-badge sw-hv-badge-danger'
    default: return 'sw-hv-badge'
  }
}

function roleBadgeClass(role: MemberRole): string {
  switch (role) {
    case 'coordinator': return 'sw-hv-badge sw-hv-badge-gold'
    case 'verifier': return 'sw-hv-badge sw-hv-badge-ok'
    case 'critic': return 'sw-hv-badge sw-hv-badge-boost'
    default: return 'sw-hv-badge sw-hv-badge-worker'
  }
}

function roleColorVar(role: MemberRole): string {
  switch (role) {
    case 'coordinator': return 'var(--sw-role-coord)'
    case 'verifier': return 'var(--sw-role-verifier)'
    case 'critic': return 'var(--sw-role-critic)'
    default: return 'var(--sw-role-worker)'
  }
}

function memberStateBadgeClass(memberState: MemberState): string {
  switch (memberState) {
    case 'working': return 'sw-hv-badge sw-hv-badge-ok'
    case 'waiting': return 'sw-hv-badge sw-hv-badge-accent'
    case 'stopped': return 'sw-hv-badge sw-hv-badge-warn'
    default: return 'sw-hv-badge'
  }
}

function memberDotColor(memberState: MemberState): string {
  switch (memberState) {
    case 'working': return 'var(--sw-ok-dot)'
    case 'waiting': return 'var(--sw-accent)'
    case 'stopped': return 'var(--sw-warn-dot)'
    default: return 'var(--sw-fg-faint)'
  }
}

function edgeTagColor(tag: BoardTag): string {
  switch (tag) {
    case 'done': return 'var(--sw-ok)'
    case 'blocked': return 'var(--sw-danger)'
    case 'stall': return 'var(--sw-warn)'
    case 'decision': return 'var(--sw-role-critic)'
    case 'checkpoint': return 'var(--sw-accent)'
    default: return 'var(--sw-role-coord)'
  }
}

/** CJK-aware text truncation (counts wide glyphs as 2 columns). */
function truncateVisual(text: string, maxCols: number): string {
  let cols = 0
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    const weight = code > 0x2e7f ? 2 : 1
    if (cols + weight > maxCols) return `${out}…`
    out += ch
    cols += weight
  }
  return out
}

function shortenPath(p: string): string {
  const normalized = p.replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length <= 3) return p
  return `…/${parts.slice(-3).join('/')}`
}

function formatSnippet(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches)
    setReduced(mq.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])
  return reduced
}

/** Pure mirror of protocol.ts mention matching (zero runtime import from protocol.ts). */
function matchesMention(memberName: string, mention: string): boolean {
  const name = memberName.toLowerCase()
  const target = mention.toLowerCase()
  if (target === 'all' || target === name) return true
  if (name.startsWith(`${target}-`)) {
    return /^\d+$/.test(name.slice(target.length + 1))
  }
  return false
}

// ---------------------------------------------------------------------------
// Crisp Inline Vector Emblems
// ---------------------------------------------------------------------------

function DagIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="4" width="6" height="6" rx="1.5" />
      <rect x="16" y="3" width="6" height="6" rx="1.5" />
      <rect x="16" y="15" width="6" height="6" rx="1.5" />
      <path d="M8 7h4a2 2 0 0 1 2 2v6a2 2 0 0 0 2 2" />
      <path d="M8 7h8" />
    </svg>
  )
}

function HexIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="12 2.5 20.5 7.2 20.5 16.8 12 21.5 3.5 16.8 3.5 7.2" />
      <circle cx="12" cy="12" r="2.6" />
    </svg>
  )
}

function SplitIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <line x1="12" y1="4" x2="12" y2="20" />
    </svg>
  )
}

function RoleEmblem({ role, color }: { readonly role: MemberRole; readonly color: string }) {
  if (role === 'coordinator') {
    return (
      <g fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
        <path d="M-8 5 L-9 -3 L-4 1 L0 -6 L4 1 L9 -3 L8 5 Z" fill={color} fillOpacity="0.2" />
        <line x1="-8" y1="8" x2="8" y2="8" />
      </g>
    )
  }
  if (role === 'verifier') {
    return (
      <g fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
        <path d="M0 -8 L7 -5 V1 C7 5.5 3.5 8.5 0 9.5 C-3.5 8.5 -7 5.5 -7 1 V-5 Z" fill={color} fillOpacity="0.16" />
        <polyline points="-3.2 0.5 -0.8 3 3.6 -2" />
      </g>
    )
  }
  if (role === 'critic') {
    return (
      <g fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
        <polygon points="0 -8.5 7.5 0 0 8.5 -7.5 0" fill={color} fillOpacity="0.18" />
        <circle cx="0" cy="0" r="2.1" fill={color} />
      </g>
    )
  }
  return (
    <g fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
      <polygon points="0 -7.5 6.5 -3.7 6.5 3.7 0 7.5 -6.5 3.7 -6.5 -3.7" fill={color} fillOpacity="0.14" />
      <circle cx="0" cy="0" r="2.1" fill={color} />
    </g>
  )
}

// ---------------------------------------------------------------------------
// Deterministic DAG Layout (Kahn layering + barycenter ordering + cycle safe)
// ---------------------------------------------------------------------------

interface DagNodeLayout {
  readonly task: PlanTask
  readonly layer: number
  readonly row: number
  readonly x: number
  readonly y: number
  readonly inCycle: boolean
}

interface DagEdgeLayout {
  readonly id: string
  readonly from: DagNodeLayout
  readonly to: DagNodeLayout
  readonly status: TaskStatus
  readonly isCycle: boolean
}

interface DagGraphLayout {
  readonly nodes: readonly DagNodeLayout[]
  readonly nodeById: ReadonlyMap<string, DagNodeLayout>
  readonly edges: readonly DagEdgeLayout[]
  readonly width: number
  readonly height: number
  readonly hasCycle: boolean
  readonly dependentsById: ReadonlyMap<string, readonly string[]>
}

const DAG_NODE_W = 220
const DAG_NODE_H = 78
const DAG_LAYER_GAP = 62
const DAG_ROW_GAP = 18
const DAG_PAD = 22

function computeDagLayout(plan: readonly PlanTask[]): DagGraphLayout {
  if (plan.length === 0) {
    return {
      nodes: [],
      nodeById: new Map(),
      edges: [],
      width: 320,
      height: 160,
      hasCycle: false,
      dependentsById: new Map(),
    }
  }

  const orderIndex = new Map<string, number>()
  const taskById = new Map<string, PlanTask>()
  for (let i = 0; i < plan.length; i++) {
    orderIndex.set(plan[i].id, i)
    taskById.set(plan[i].id, plan[i])
  }

  const predsById = new Map<string, string[]>()
  const succsById = new Map<string, string[]>()
  const inDegree = new Map<string, number>()

  for (const t of plan) {
    predsById.set(t.id, [])
    succsById.set(t.id, [])
    inDegree.set(t.id, 0)
  }

  for (const t of plan) {
    const seen = new Set<string>()
    for (const depId of t.blockedBy ?? []) {
      if (depId === t.id || !taskById.has(depId) || seen.has(depId)) continue
      seen.add(depId)
      predsById.get(t.id)!.push(depId)
      succsById.get(depId)!.push(t.id)
      inDegree.set(t.id, (inDegree.get(t.id) ?? 0) + 1)
    }
  }

  // Kahn topological sort with stable index tie-breaking
  const layerMap = new Map<string, number>()
  const queue = plan
    .filter((t) => (inDegree.get(t.id) ?? 0) === 0)
    .map((t) => t.id)

  for (const id of queue) layerMap.set(id, 0)

  const visited = new Set<string>()
  while (queue.length > 0) {
    const id = queue.shift()!
    visited.add(id)
    const currLayer = layerMap.get(id) ?? 0
    for (const nextId of succsById.get(id) ?? []) {
      const prevLayer = layerMap.get(nextId) ?? 0
      if (currLayer + 1 > prevLayer) layerMap.set(nextId, currLayer + 1)
      const deg = (inDegree.get(nextId) ?? 1) - 1
      inDegree.set(nextId, deg)
      if (deg === 0) queue.push(nextId)
    }
  }

  const hasCycle = visited.size < plan.length
  let maxAcyclicLayer = 0
  for (const l of layerMap.values()) {
    if (l > maxAcyclicLayer) maxAcyclicLayer = l
  }

  const cycleLayer = visited.size === 0 ? 0 : maxAcyclicLayer + 1
  const cycleSet = new Set<string>()
  for (const t of plan) {
    if (!visited.has(t.id)) {
      cycleSet.add(t.id)
      layerMap.set(t.id, cycleLayer)
    }
  }

  const maxLayer = hasCycle ? cycleLayer : maxAcyclicLayer
  const buckets: PlanTask[][] = Array.from({ length: maxLayer + 1 }, () => [])
  for (const t of plan) {
    buckets[layerMap.get(t.id) ?? 0].push(t)
  }

  // Single-pass barycenter ordering to reduce edge crossings
  const rowPos = new Map<string, number>()
  for (let l = 0; l <= maxLayer; l++) {
    const bucket = buckets[l]
    if (l > 0) {
      bucket.sort((a, b) => {
        const pa = predsById.get(a.id) ?? []
        const pb = predsById.get(b.id) ?? []
        const ba = pa.length > 0 ? pa.reduce((s, id) => s + (rowPos.get(id) ?? 0), 0) / pa.length : Number.POSITIVE_INFINITY
        const bb = pb.length > 0 ? pb.reduce((s, id) => s + (rowPos.get(id) ?? 0), 0) / pb.length : Number.POSITIVE_INFINITY
        if (ba !== bb) return ba - bb
        return (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0)
      })
    } else {
      bucket.sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0))
    }
    bucket.forEach((t, idx) => rowPos.set(t.id, idx))
  }

  const maxRows = buckets.reduce((m, b) => Math.max(m, b.length), 1)
  const totalHeight = DAG_PAD * 2 + maxRows * DAG_NODE_H + Math.max(0, maxRows - 1) * DAG_ROW_GAP
  const totalWidth = DAG_PAD * 2 + (maxLayer + 1) * DAG_NODE_W + maxLayer * DAG_LAYER_GAP

  const nodes: DagNodeLayout[] = []
  const nodeById = new Map<string, DagNodeLayout>()

  for (let l = 0; l <= maxLayer; l++) {
    const bucket = buckets[l]
    const colHeight = bucket.length * DAG_NODE_H + Math.max(0, bucket.length - 1) * DAG_ROW_GAP
    const startY = Math.round((totalHeight - colHeight) / 2)
    const x = DAG_PAD + l * (DAG_NODE_W + DAG_LAYER_GAP)
    bucket.forEach((task, row) => {
      const y = startY + row * (DAG_NODE_H + DAG_ROW_GAP)
      const node: DagNodeLayout = { task, layer: l, row, x, y, inCycle: cycleSet.has(task.id) }
      nodes.push(node)
      nodeById.set(task.id, node)
    })
  }

  const edges: DagEdgeLayout[] = []
  for (const t of plan) {
    const to = nodeById.get(t.id)
    if (!to) continue
    for (const depId of predsById.get(t.id) ?? []) {
      const from = nodeById.get(depId)
      if (!from) continue
      const isCycle = from.layer >= to.layer || (from.inCycle && to.inCycle)
      edges.push({
        id: `${depId}->${t.id}`,
        from,
        to,
        status: from.task.status,
        isCycle,
      })
    }
  }

  return {
    nodes,
    nodeById,
    edges,
    width: totalWidth,
    height: totalHeight,
    hasCycle,
    dependentsById: succsById,
  }
}

function buildDagEdgePath(edge: DagEdgeLayout): string {
  if (edge.isCycle && edge.from.layer >= edge.to.layer) {
    // Arc gracefully over or underneath backward/cycle edges
    const x1 = edge.from.x + DAG_NODE_W / 2
    const y1 = edge.from.y + DAG_NODE_H
    const x2 = edge.to.x + DAG_NODE_W / 2
    const y2 = edge.to.y + DAG_NODE_H
    const drop = Math.max(36, Math.abs(x1 - x2) * 0.16)
    return `M ${x1} ${y1} C ${x1} ${y1 + drop}, ${x2} ${y2 + drop}, ${x2} ${y2 + 2}`
  }
  const x1 = edge.from.x + DAG_NODE_W
  const y1 = edge.from.y + DAG_NODE_H / 2
  const x2 = edge.to.x - 2
  const y2 = edge.to.y + DAG_NODE_H / 2
  const dx = Math.max(28, (x2 - x1) * 0.48)
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
}

// ---------------------------------------------------------------------------
// Sub-View 1: Teamwork Dependency DAG
// ---------------------------------------------------------------------------

function TaskDagPanel({
  state,
  compact,
  liveTelemetry,
  shadowVerify,
  onOpenSession,
  onBoostTask,
  onFilterMember,
  onPreviewLand,
  onSteerMember,
}: {
  readonly state: SwarmStateView
  readonly compact: boolean
  readonly liveTelemetry?: Readonly<Record<string, LiveWorkerTelemetry>>
  readonly shadowVerify?: ShadowVerifyStatus | null
  readonly onOpenSession?: (sessionId: string) => void
  readonly onBoostTask?: (taskId: string) => void
  readonly onFilterMember?: (memberName: string) => void
  readonly onPreviewLand?: (member: RosterMember) => void
  readonly onSteerMember?: (memberName: string, message: string) => Promise<void> | void
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [zoom, setZoom] = useState<number>(1)
  const [fitMode, setFitMode] = useState<boolean>(true)
  const [viewportWidth, setViewportWidth] = useState<number>(0)
  const [steerOpen, setSteerOpen] = useState<boolean>(false)
  const [liveExpanded, setLiveExpanded] = useState<boolean>(false)
  const [menuOpen, setMenuOpen] = useState<boolean>(false)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const markerDefault = `sw-dag-arr-default-${uid}`
  const markerDone = `sw-dag-arr-done-${uid}`
  const markerBlocked = `sw-dag-arr-blocked-${uid}`
  const markerWarn = `sw-dag-arr-warn-${uid}`
  const markerAccent = `sw-dag-arr-accent-${uid}`

  const layout = useMemo(() => computeDagLayout(state.plan), [state.plan])

  useEffect(() => {
    const el = viewportRef.current
    if (!el || typeof window === 'undefined') return undefined
    const updateWidth = () => {
      const next = el.clientWidth
      if (next > 0) setViewportWidth(next)
    }
    updateWidth()
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(updateWidth)
      ro.observe(el)
      return () => ro.disconnect()
    }
    window.addEventListener('resize', updateWidth)
    return () => window.removeEventListener('resize', updateWidth)
  }, [state.plan.length])

  const fitZoom = useMemo(() => {
    if (viewportWidth <= 0 || layout.width <= 0) return 1
    const avail = Math.max(200, viewportWidth - 16)
    return Math.min(1, Math.max(0.35, Math.floor((avail / layout.width) * 100) / 100))
  }, [viewportWidth, layout.width])

  const effectiveZoom = fitMode ? fitZoom : zoom

  const memberByName = useMemo(() => {
    const map = new Map<string, RosterMember>()
    for (const m of state.members) map.set(m.name.toLowerCase(), m)
    return map
  }, [state.members])

  useEffect(() => {
    if (selectedId && !layout.nodeById.has(selectedId)) {
      setSelectedId(null)
    }
  }, [layout.nodeById, selectedId])

  useEffect(() => {
    setSteerOpen(false)
    if (!selectedId) {
      setLiveExpanded(false)
      return
    }
    const node = layout.nodeById.get(selectedId)
    const ownerTel = lookupTelemetry(liveTelemetry, node?.task.owner)
    setLiveExpanded(isTelemetryActive(ownerTel))
  }, [selectedId, layout.nodeById])

  useEffect(() => {
    if (!selectedId || typeof window === 'undefined') return undefined
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (e.key === 'Escape') setSelectedId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedId])

  const selectedNode = selectedId ? layout.nodeById.get(selectedId) ?? null : null

  const relatedIds = useMemo(() => {
    if (!selectedId) return null
    const set = new Set<string>([selectedId])
    const node = layout.nodeById.get(selectedId)
    if (node) {
      for (const dep of node.task.blockedBy ?? []) {
        if (layout.nodeById.has(dep)) set.add(dep)
      }
    }
    for (const next of layout.dependentsById.get(selectedId) ?? []) set.add(next)
    return set
  }, [layout, selectedId])

  if (state.plan.length === 0) {
    return (
      <section className="sw-hv-card" aria-label="Teamwork 任务依赖图">
        <div className="sw-hv-card-head">
          <span className="sw-hv-card-title"><DagIcon />任务依赖图</span>
          <span className="sw-hv-card-count">0 项任务</span>
        </div>
        <div className="sw-hv-empty">
          <svg width="42" height="28" viewBox="0 0 64 40" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="2" aria-hidden="true">
            <rect x="2" y="12" width="16" height="16" rx="4" />
            <rect x="46" y="3" width="16" height="14" rx="4" />
            <rect x="46" y="23" width="16" height="14" rx="4" />
            <path d="M18 20 C30 20, 32 10, 46 10" strokeDasharray="3 3" />
            <path d="M18 20 C30 20, 32 30, 46 30" strokeDasharray="3 3" />
          </svg>
          <strong>暂无结构化任务依赖图</strong>
          <span>使用 <code>/handoff --team</code> 或由协调者录入计划后，此处将自动渲染分层 DAG 与验收详情。</span>
        </div>
      </section>
    )
  }

  const doneCount = state.plan.filter((t) => t.status === 'done').length
  const scaledW = Math.round(layout.width * effectiveZoom)
  const scaledH = Math.round(layout.height * effectiveZoom)

  const handleNodeKey = (e: KeyboardEvent<SVGGElement>, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      setSelectedId((curr) => (curr === id ? null : id))
    }
  }

  const selectedOwnerMember = selectedNode?.task.owner
    ? memberByName.get(selectedNode.task.owner.toLowerCase())
    : undefined
  const selectedOwnerTelemetry = selectedNode?.task.owner
    ? lookupTelemetry(liveTelemetry, selectedNode.task.owner)
    : undefined
  const selectedOwnerLive = isTelemetryActive(selectedOwnerTelemetry)
  const selectedBoostBadge = selectedNode
    ? formatBoostBadge(selectedOwnerMember, selectedNode.task.boosted)
    : null
  const selectedShowShadow = selectedNode
    ? isShadowVisibleFor(shadowVerify, selectedNode.task.owner)
    : false
  const selectedOwnerName = selectedNode?.task.owner
  const dagCanPreviewLand = Boolean(onPreviewLand && canPreviewLandMember(selectedOwnerMember))
  const dagCanSteer = Boolean(selectedOwnerName && onSteerMember && selectedOwnerMember?.state !== 'killed')
  const dagCanFilter = Boolean(selectedOwnerName && onFilterMember)
  const dagCanBoost = Boolean(selectedNode && onBoostTask && !selectedNode.task.boosted && selectedNode.task.status !== 'done')
  const dagCanOpenSession = Boolean(selectedOwnerMember?.sessionId && onOpenSession)
  const dagPrimarySecond: 'live' | 'steer' | 'filter' | null =
    selectedOwnerName
      ? dagCanPreviewLand
        ? 'live'
        : dagCanSteer
          ? 'steer'
          : dagCanFilter
            ? 'filter'
            : null
      : null
  const dagOverflowItems: HiveOverflowMenuEntry[] = []
  if (selectedNode) {
    if (dagCanSteer && dagPrimarySecond !== 'steer' && selectedOwnerName && onSteerMember) {
      dagOverflowItems.push({
        kind: 'item',
        key: 'steer',
        label: '插话改向',
        onSelect: () => setSteerOpen((v) => !v),
      })
    }
    if (dagCanFilter && dagPrimarySecond !== 'filter' && selectedOwnerName && onFilterMember) {
      dagOverflowItems.push({
        kind: 'item',
        key: 'filter',
        label: '筛选此成员消息',
        onSelect: () => onFilterMember(selectedOwnerName),
      })
    }
    if (dagCanBoost && onBoostTask) {
      dagOverflowItems.push({
        kind: 'item',
        key: 'boost',
        label: '升档 Boost',
        variant: 'boost',
        onSelect: () => onBoostTask(selectedNode.task.id),
      })
    }
    if (dagCanOpenSession && selectedOwnerMember?.sessionId && onOpenSession) {
      if (dagOverflowItems.length > 0) dagOverflowItems.push({ kind: 'sep', key: 'sep-session' })
      dagOverflowItems.push({
        kind: 'item',
        key: 'session',
        label: '查看会话（只读）',
        onSelect: () => onOpenSession(selectedOwnerMember.sessionId!),
      })
    }
  }

  return (
    <section className={`sw-hv-card sw-dag ${menuOpen ? 'sw-hv-card-menu-open' : ''}`.trim()} aria-label="Teamwork 任务依赖图">
      <div className="sw-hv-card-head">
        <span className="sw-hv-card-title">
          <DagIcon />
          任务依赖图
          <span className="sw-hv-card-count">{doneCount}/{state.plan.length} 完成</span>
          {layout.hasCycle && <span className="sw-hv-badge sw-hv-badge-warn">存在环依赖</span>}
        </span>
        <div className="sw-dag-toolbar-right">
          <button
            type="button"
            className="sw-hv-btn sw-hv-btn-icon"
            title="缩小"
            aria-label="缩小依赖图"
            onClick={() => {
              const base = fitMode ? fitZoom : zoom
              setFitMode(false)
              setZoom(Math.max(0.35, Number((base - 0.15).toFixed(2))))
            }}
          >
            −
          </button>
          <span className="sw-dag-zoom-label">{Math.round(effectiveZoom * 100)}%</span>
          <button
            type="button"
            className="sw-hv-btn sw-hv-btn-icon"
            title="放大"
            aria-label="放大依赖图"
            onClick={() => {
              const base = fitMode ? fitZoom : zoom
              setFitMode(false)
              setZoom(Math.min(1.6, Number((base + 0.15).toFixed(2))))
            }}
          >
            +
          </button>
          <button
            type="button"
            className={`sw-hv-btn ${fitMode ? 'sw-hv-btn-accent' : ''}`.trim()}
            aria-pressed={fitMode}
            onClick={() => { setFitMode(true); setZoom(1) }}
          >
            适应
          </button>
        </div>
      </div>

      <div ref={viewportRef} className={`sw-dag-viewport ${compact ? 'sw-dag-viewport-compact' : ''}`}>
        <svg
          className="sw-dag-svg"
          width={scaledW}
          height={scaledH}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label={`任务依赖图，共 ${state.plan.length} 项任务`}
        >
          <defs>
            <marker id={markerDefault} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0 1 L7 4 L0 7 Z" fill="var(--sw-border-strong)" />
            </marker>
            <marker id={markerDone} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0 1 L7 4 L0 7 Z" fill="var(--sw-ok)" />
            </marker>
            <marker id={markerBlocked} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0 1 L7 4 L0 7 Z" fill="var(--sw-danger)" />
            </marker>
            <marker id={markerWarn} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0 1 L7 4 L0 7 Z" fill="var(--sw-warn)" />
            </marker>
            <marker id={markerAccent} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0 1 L7 4 L0 7 Z" fill="var(--sw-accent)" />
            </marker>
          </defs>

          {/* Dependency arrows */}
          <g>
            {layout.edges.map((edge) => {
              const isRelated = selectedId !== null && (edge.from.task.id === selectedId || edge.to.task.id === selectedId)
              const isDim = selectedId !== null && !isRelated
              const classes = ['sw-dag-edge']
              let marker = `url(#${markerDefault})`
              if (isRelated) {
                classes.push('sw-dag-edge-active')
                marker = `url(#${markerAccent})`
              } else if (edge.isCycle) {
                classes.push('sw-dag-edge-cycle')
                marker = `url(#${markerWarn})`
              } else if (edge.status === 'done') {
                classes.push('sw-dag-edge-done')
                marker = `url(#${markerDone})`
              } else if (edge.status === 'blocked' || edge.to.task.status === 'blocked') {
                classes.push('sw-dag-edge-blocked')
                marker = `url(#${markerBlocked})`
              }
              if (isDim) classes.push('sw-dag-edge-dim')
              return (
                <path
                  key={edge.id}
                  className={classes.join(' ')}
                  d={buildDagEdgePath(edge)}
                  markerEnd={marker}
                />
              )
            })}
          </g>

          {/* Task nodes */}
          <g>
            {layout.nodes.map((node) => {
              const { task, x, y } = node
              const isSel = selectedId === task.id
              const isDim = relatedIds !== null && !relatedIds.has(task.id)
              const cls = [
                'sw-dag-node',
                `sw-dag-node-${task.status}`,
                isSel ? 'sw-dag-node-sel' : '',
                isDim ? 'sw-dag-node-dim' : '',
              ].filter(Boolean).join(' ')
              const showAttempts = task.attempts > 0
              const warnRetry = task.attempts >= 2 && task.status !== 'done'
              const ownerMember = task.owner ? memberByName.get(task.owner.toLowerCase()) : undefined
              const ownerTelemetry = task.owner ? lookupTelemetry(liveTelemetry, task.owner) : undefined
              const ownerActive = isTelemetryActive(ownerTelemetry)
              const ownerShadowActive = isShadowActiveFor(shadowVerify, task.owner)
              const ownerBoostFallback = ownerMember?.tier === 'boost' && ownerMember.boostEffective === false
              const showBoostChip = Boolean(task.boosted || ownerMember?.tier === 'boost')
              const ownerStep = ownerTelemetry && ownerTelemetry.step > 0 ? ownerTelemetry.step : 0
              const showStepChip = !ownerShadowActive && ownerStep > 0 && (ownerActive || task.status === 'in_progress' || task.status === 'verifying')
              const titleText = truncateVisual(task.title, 25)
              const statusText = TASK_STATUS_LABEL[task.status]
              const statusDotOffset = statusText.length * 10 + 18
              const pathCount = task.ownedPaths?.length ?? 0

              // Right-to-left pill positioning on row 3 so ID/title/pills can never collide
              let cursorX = DAG_NODE_W - 10
              const pathChipW = pathCount > 0 ? (pathCount >= 10 ? 44 : 38) : 0
              const pathChipX = pathChipW > 0 ? (cursorX -= pathChipW) : 0
              if (pathChipW > 0) cursorX -= 4
              const retryChipW = showAttempts ? 26 : 0
              const retryChipX = retryChipW > 0 ? (cursorX -= retryChipW) : 0
              if (retryChipW > 0) cursorX -= 4
              const liveChipText = ownerShadowActive ? '验证' : showStepChip ? `${ownerStep}步` : ''
              const liveChipW = liveChipText ? (liveChipText.length >= 3 ? 32 : 28) : 0
              const liveChipX = liveChipW > 0 ? (cursorX -= liveChipW) : 0
              if (liveChipW > 0) cursorX -= 4
              const boostChipW = showBoostChip ? (ownerBoostFallback ? 32 : 36) : 0
              const boostChipX = boostChipW > 0 ? (cursorX -= boostChipW) : 0
              const hasOwnerBee = Boolean(task.owner)
              const ownerTextX = hasOwnerBee ? 32 : 12
              const ownerMaxCols = Math.max(5, Math.floor((cursorX - ownerTextX - 4) / 6.2))
              const ownerLabel = task.owner ? `@${truncateVisual(task.owner, ownerMaxCols)}` : '未分配'
              const ownerBeeState: PixelBeeState = ownerMember
                ? memberToBeeState(ownerMember, false, ownerActive, task.status === 'blocked')
                : task.status === 'done'
                  ? 'landed'
                  : task.status === 'in_progress' || task.status === 'verifying'
                    ? 'working'
                    : task.status === 'blocked'
                      ? 'blocked'
                      : 'waiting'

              return (
                <g
                  key={task.id}
                  className={cls}
                  transform={`translate(${x}, ${y})`}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSel}
                  aria-label={`${task.id} ${task.title}，状态：${statusText}${ownerShadowActive ? '，影子集成验证中' : ownerActive ? `，实时执行第${ownerStep || 1}步` : ''}${showBoostChip ? (ownerBoostFallback ? '，Boost回退默认' : '，Boost') : ''}`}
                  onClick={() => setSelectedId((curr) => (curr === task.id ? null : task.id))}
                  onKeyDown={(e) => handleNodeKey(e, task.id)}
                >
                  {(ownerShadowActive || ownerActive || task.status === 'in_progress') && (
                    <rect
                      className={
                        ownerShadowActive
                          ? 'sw-dag-node-verify-ring'
                          : ownerActive
                            ? 'sw-dag-node-live-ring'
                            : 'sw-dag-node-pulse'
                      }
                      x="-2"
                      y="-2"
                      width={DAG_NODE_W + 4}
                      height={DAG_NODE_H + 4}
                      rx="11"
                    />
                  )}
                  <rect className="sw-dag-node-bg" width={DAG_NODE_W} height={DAG_NODE_H} rx="10" />
                  <rect className="sw-dag-node-tint" width={DAG_NODE_W} height={DAG_NODE_H} rx="10" fill="transparent" />

                  {/* Row 1: Status dot + ID + Status label */}
                  <circle cx="14" cy="16.5" r="3.4" fill={statusColorVar(task.status)} />
                  <text className="sw-dag-id" x="23" y="20">{truncateVisual(task.id, 13)}</text>
                  <text className="sw-dag-meta" x={DAG_NODE_W - 11} y="20" textAnchor="end">
                    {statusText}
                  </text>

                  {/* Row 2: Title */}
                  <text className="sw-dag-title" x="12" y="42">{titleText}</text>

                  {/* Row 3: Inline 1x Pixel Bee + Owner + right-aligned pills */}
                  {hasOwnerBee && task.owner && (
                    <g
                      className={`sw-bee-svg ${ownerBeeState === 'working' || ownerBeeState === 'blocked' ? 'sw-bee-working' : ownerBeeState === 'waiting' ? 'sw-bee-waiting' : ownerBeeState === 'killed' ? 'sw-bee-killed' : ''}`.trim()}
                      transform="translate(10, 52.5) scale(0.85)"
                      pointerEvents="none"
                    >
                      <BeeGlyphPaths
                        name={task.owner}
                        isQueen={ownerMember?.role === 'coordinator' || task.owner === 'coordinator'}
                        state={ownerBeeState}
                      />
                    </g>
                  )}
                  <text className="sw-dag-meta-mono" x={ownerTextX} y="64.5">{ownerLabel}</text>

                  {boostChipW > 0 && (
                    <g transform={`translate(${boostChipX}, 53.5)`}>
                      <rect
                        width={boostChipW}
                        height="15"
                        rx="7.5"
                        fill={ownerBoostFallback ? 'var(--sw-warn-soft)' : 'var(--sw-boost-soft)'}
                        stroke={ownerBoostFallback ? 'var(--sw-warn-border)' : 'var(--sw-boost-border)'}
                        strokeWidth="0.9"
                      />
                      <text
                        x={boostChipW / 2}
                        y="10.8"
                        textAnchor="middle"
                        fontSize="8.6"
                        fontWeight="600"
                        fill={ownerBoostFallback ? 'var(--sw-warn)' : 'var(--sw-role-critic)'}
                      >
                        {ownerBoostFallback ? '回退' : 'Boost'}
                      </text>
                    </g>
                  )}

                  {liveChipW > 0 && (
                    <g transform={`translate(${liveChipX}, 53.5)`}>
                      <rect
                        width={liveChipW}
                        height="15"
                        rx="7.5"
                        fill={ownerShadowActive ? 'var(--sw-verify-soft)' : 'var(--sw-telemetry-soft)'}
                        stroke={ownerShadowActive ? 'var(--sw-verify-border)' : 'var(--sw-telemetry-border)'}
                        strokeWidth="0.9"
                      />
                      <text
                        x={liveChipW / 2}
                        y="10.8"
                        textAnchor="middle"
                        fontSize="8.6"
                        fontWeight="600"
                        fill={ownerShadowActive ? 'var(--sw-verify)' : 'var(--sw-telemetry)'}
                      >
                        {liveChipText}
                      </text>
                    </g>
                  )}

                  {retryChipW > 0 && (
                    <g transform={`translate(${retryChipX}, 53.5)`}>
                      <rect
                        width={retryChipW}
                        height="15"
                        rx="7.5"
                        fill={warnRetry ? 'var(--sw-warn-soft)' : 'var(--sw-bg-subtle)'}
                        stroke={warnRetry ? 'var(--sw-warn-border)' : 'var(--sw-border)'}
                        strokeWidth="0.9"
                      />
                      <text
                        x={retryChipW / 2}
                        y="10.8"
                        textAnchor="middle"
                        fontSize="8.8"
                        fontWeight="600"
                        fill={warnRetry ? 'var(--sw-warn)' : 'var(--sw-fg-muted)'}
                      >
                        ×{task.attempts}
                      </text>
                    </g>
                  )}

                  {pathChipW > 0 && (
                    <g transform={`translate(${pathChipX}, 53.5)`}>
                      <rect
                        width={pathChipW}
                        height="15"
                        rx="4"
                        fill="var(--sw-bg-subtle)"
                        stroke="var(--sw-border)"
                        strokeWidth="0.8"
                      />
                      <text
                        x={pathChipW / 2}
                        y="10.7"
                        textAnchor="middle"
                        fontSize="8.5"
                        fill="var(--sw-fg-muted)"
                      >
                        {pathCount} 文件
                      </text>
                    </g>
                  )}
                </g>
              )
            })}
          </g>
        </svg>
      </div>

      {/* Status Legend */}
      <div className="sw-dag-legend" aria-label="状态图例">
        {(['pending', 'in_progress', 'verifying', 'done', 'blocked'] as const).map((st) => (
          <span key={st} className="sw-hv-stat-item">
            <i className="sw-hv-stat-dot" style={{ background: statusColorVar(st) }} />
            {TASK_STATUS_LABEL[st]}
          </span>
        ))}
        <span style={{ marginLeft: 'auto', opacity: 0.8 }}>点击节点查看验收详情</span>
      </div>

      {/* Detail Drawer */}
      {selectedNode && (
        <div className="sw-dag-drawer" role="region" aria-label={`任务 ${selectedNode.task.id} 详情`}>
          <div className="sw-dag-drawer-head">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div className="sw-dag-drawer-row">
                <span className="sw-hv-badge sw-hv-mono">{selectedNode.task.id}</span>
                <span className={statusBadgeClass(selectedNode.task.status)}>
                  {TASK_STATUS_LABEL[selectedNode.task.status]}
                </span>
                {selectedBoostBadge && (
                  <span className={selectedBoostBadge.cls} title={selectedBoostBadge.title}>
                    {selectedBoostBadge.text}
                  </span>
                )}
                <span className={selectedNode.task.attempts >= 2 && selectedNode.task.status !== 'done' ? 'sw-hv-badge sw-hv-badge-warn' : 'sw-hv-badge'}>
                  重试 {selectedNode.task.attempts} 次
                </span>
                {selectedNode.task.attempts >= 2 && !selectedNode.task.boosted && selectedNode.task.status !== 'done' && (
                  <span className="sw-hv-badge sw-hv-badge-boost">建议升档 Boost</span>
                )}
              </div>
              <h4 className="sw-dag-drawer-title">{selectedNode.task.title}</h4>
            </div>
            <button type="button" className="sw-hv-btn" onClick={() => setSelectedId(null)}>关闭</button>
          </div>

          <div className="sw-dag-drawer-row">
            <span className="sw-dag-drawer-lbl">负责人：</span>
            {selectedNode.task.owner ? (() => {
              const ownerChip = formatRuntimeChip(selectedOwnerMember?.agentRuntime, selectedOwnerMember?.agentEnv)
              return (
                <>
                  <span className="sw-wchip">
                    <PixelBee
                      name={selectedNode.task.owner}
                      isQueen={selectedOwnerMember?.role === 'coordinator' || selectedNode.task.owner === 'coordinator'}
                      state={selectedOwnerMember ? memberToBeeState(selectedOwnerMember, false, selectedOwnerLive, selectedNode.task.status === 'blocked') : 'landed'}
                      scale={1}
                    />
                    <span>@{selectedNode.task.owner}</span>
                  </span>
                  {ownerChip && (
                    <span className={ownerChip.isWsl ? 'sw-runtime-chip sw-runtime-chip-wsl' : 'sw-runtime-chip'}>
                      {ownerChip.label}
                    </span>
                  )}
                </>
              )
            })() : (
              <span style={{ color: 'var(--sw-fg-muted)' }}>未分配</span>
            )}
          </div>

          {(selectedOwnerName || dagOverflowItems.length > 0) && (
            <div className="sw-hv-quick-actions" aria-label="快捷操作">
              {selectedOwnerName && dagCanPreviewLand && selectedOwnerMember && onPreviewLand && (
                <button
                  type="button"
                  className="sw-hv-btn sw-hv-btn-accent"
                  onClick={() => onPreviewLand(selectedOwnerMember)}
                >
                  预览并合入
                </button>
              )}
              {selectedOwnerName && (
                <button
                  type="button"
                  className={`sw-hv-btn ${liveExpanded ? 'sw-hv-btn-telemetry' : ''}`.trim()}
                  aria-expanded={liveExpanded}
                  onClick={() => setLiveExpanded((v) => !v)}
                >
                  <span className={`sw-hv-live-dot ${selectedOwnerLive ? 'sw-hv-live-dot-active' : ''}`.trim()} aria-hidden="true" />
                  实时动态
                  {selectedOwnerTelemetry && selectedOwnerTelemetry.step > 0 ? ` · ${selectedOwnerTelemetry.step}步` : ''}
                </button>
              )}
              {selectedOwnerName && dagPrimarySecond === 'steer' && onSteerMember && (
                <button
                  type="button"
                  className={`sw-hv-btn ${steerOpen ? 'sw-hv-btn-accent' : ''}`.trim()}
                  aria-expanded={steerOpen}
                  onClick={() => setSteerOpen((v) => !v)}
                >
                  插话改向
                </button>
              )}
              {selectedOwnerName && dagPrimarySecond === 'filter' && onFilterMember && (
                <button
                  type="button"
                  className="sw-hv-btn"
                  onClick={() => onFilterMember(selectedOwnerName)}
                >
                  筛选此成员消息
                </button>
              )}
              <HiveOverflowMenu
                items={dagOverflowItems}
                ariaLabel={`任务 ${selectedNode.task.id} 更多操作`}
                resetKey={`${state.handoffId}:${selectedNode.task.id}`}
                upward
                onOpenChange={setMenuOpen}
              />
            </div>
          )}

          {selectedShowShadow && shadowVerify && (
            <ShadowVerifyInlineCard status={shadowVerify} />
          )}

          {steerOpen && selectedNode.task.owner && onSteerMember && (
            <MemberSteerInline
              memberName={selectedNode.task.owner}
              onSteerMember={onSteerMember}
              onClose={() => setSteerOpen(false)}
            />
          )}

          {liveExpanded && selectedNode.task.owner && (
            <MemberLiveDrawer telemetry={selectedOwnerTelemetry} />
          )}

          {(selectedNode.task.blockedBy?.length ?? 0) > 0 && (
            <div className="sw-dag-drawer-row">
              <span className="sw-dag-drawer-lbl">前置依赖：</span>
              {selectedNode.task.blockedBy!.map((depId) => {
                const target = layout.nodeById.get(depId)
                if (!target) {
                  return <span key={depId} className="sw-hv-badge sw-hv-badge-warn sw-hv-mono">{depId}（未登记）</span>
                }
                return (
                  <button
                    key={depId}
                    type="button"
                    className="sw-dag-dep-btn"
                    title={target.task.title}
                    onClick={() => setSelectedId(depId)}
                  >
                    <i className="sw-hv-stat-dot" style={{ background: statusColorVar(target.task.status) }} />
                    {depId}
                  </button>
                )
              })}
            </div>
          )}

          {(layout.dependentsById.get(selectedNode.task.id)?.length ?? 0) > 0 && (
            <div className="sw-dag-drawer-row">
              <span className="sw-dag-drawer-lbl">解锁下游：</span>
              {layout.dependentsById.get(selectedNode.task.id)!.map((nextId) => {
                const target = layout.nodeById.get(nextId)
                if (!target) return null
                return (
                  <button
                    key={nextId}
                    type="button"
                    className="sw-dag-dep-btn"
                    title={target.task.title}
                    onClick={() => setSelectedId(nextId)}
                  >
                    <i className="sw-hv-stat-dot" style={{ background: statusColorVar(target.task.status) }} />
                    {nextId}
                  </button>
                )
              })}
            </div>
          )}

          {selectedNode.task.acceptance && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
              <span className="sw-dag-drawer-lbl">验收标准：</span>
              <p className="sw-dag-acceptance">{selectedNode.task.acceptance}</p>
            </div>
          )}

          {selectedNode.task.ownedPaths && selectedNode.task.ownedPaths.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span className="sw-dag-drawer-lbl">所属路径 ({selectedNode.task.ownedPaths.length})：</span>
              <div className="sw-dag-path-list">
                {selectedNode.task.ownedPaths.map((p) => (
                  <span key={p} className="sw-dag-path-chip" title={p}>{p}</span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Antigravity Flat-Top Axial-Hex Honeycomb Geometry (from hive.js)
// ---------------------------------------------------------------------------

interface AxialCoord {
  readonly q: number
  readonly r: number
}

const HV_RING: readonly (readonly [number, number])[] = [
  [0, -1], [1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0],
]

// Balanced ring-1 slot assignment matching Antigravity hive.js HV_FEW
const HV_FEW: Readonly<Record<number, readonly number[]>> = {
  1: [0],
  2: [5, 1],
  3: [0, 2, 4],
  4: [5, 1, 4, 2],
  5: [5, 0, 1, 4, 2],
}

const HV_SPIRAL_DIRS: readonly (readonly [number, number])[] = [
  [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1],
]

function generateHexSpiral(count: number): AxialCoord[] {
  const coords: AxialCoord[] = [{ q: 0, r: 0 }]
  const outer = Math.max(0, count - 1)
  if (outer === 0) return coords
  if (outer < 6) {
    const slots = HV_FEW[outer] ?? []
    for (const idx of slots) {
      const [q, r] = HV_RING[idx]
      coords.push({ q, r })
    }
    return coords
  }
  let ring = 1
  while (coords.length < count) {
    let q = 0
    let r = -ring
    for (let side = 0; side < 6 && coords.length < count; side++) {
      const [dq, dr] = HV_SPIRAL_DIRS[side]
      for (let step = 0; step < ring && coords.length < count; step++) {
        coords.push({ q, r })
        q += dq
        r += dr
      }
    }
    ring += 1
  }
  return coords
}

function axialToPixel(q: number, r: number, size: number): { readonly x: number; readonly y: number } {
  return {
    x: size * 1.5 * q,
    y: size * Math.sqrt(3) * (r + q / 2),
  }
}

function hexPolygonPath(cx: number, cy: number, radius: number, startAngleDeg = 0): string {
  const pts: string[] = []
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (startAngleDeg + 60 * i)
    pts.push(`${i === 0 ? 'M' : 'L'}${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`)
  }
  return `${pts.join('')}Z`
}

function hexPolygonPoints(cx: number, cy: number, radius: number): string {
  const pts: string[] = []
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i)
    pts.push(`${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`)
  }
  return pts.join(' ')
}

function hexCellTint(member: RosterMember, isCenter: boolean): string {
  if (isCenter) return 'var(--sw-honey-cell-hub)'
  if (member.state === 'killed') return 'var(--sw-bg-subtle)'
  const accent = getBeeAccentColor(member.name, false)
  return `color-mix(in srgb, ${accent} 10%, var(--sw-honey-cell))`
}

function computeMemberProgress(member: RosterMember, plan: readonly PlanTask[], isCenter: boolean): { readonly done: number; readonly total: number; readonly ratio: number } {
  if (isCenter) {
    const total = plan.length
    const done = plan.filter((t) => t.status === 'done').length
    return { done, total, ratio: total > 0 ? done / total : (member.state === 'waiting' && member.landed ? 1 : 0) }
  }
  const owned = plan.filter((t) => t.owner?.toLowerCase() === member.name.toLowerCase())
  if (owned.length > 0) {
    const done = owned.filter((t) => t.status === 'done').length
    return { done, total: owned.length, ratio: done / owned.length }
  }
  if (member.landed || member.state === 'killed') {
    return { done: member.landed ? 1 : 0, total: 1, ratio: member.landed ? 1 : 0 }
  }
  return { done: 0, total: 0, ratio: member.state === 'working' ? 0.4 : 0 }
}

const WAIT_TEXT_RE = /\?|请|等待|阻塞|blocked|waiting on|could you|can you|please/i

interface HexNode {
  readonly member: RosterMember
  readonly q: number
  readonly r: number
  readonly x: number
  readonly y: number
  readonly isCenter: boolean
  readonly radius: number
}

interface HexEdge {
  readonly key: string
  readonly from: HexNode
  readonly to: HexNode
  readonly seq: number
  readonly tag: BoardTag
  readonly isActive: boolean
}

function buildCurvedEdge(from: HexNode, to: HexNode, curveOffset: number): string {
  const mx = (from.x + to.x) / 2
  const my = (from.y + to.y) / 2
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const nx = (-dy / len) * curveOffset
  const ny = (dx / len) * curveOffset
  return `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${(mx + nx).toFixed(1)} ${(my + ny).toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`
}

const STATE_SORT_RANK: Readonly<Record<MemberState, number>> = {
  working: 0,
  waiting: 1,
  stopped: 2,
  killed: 3,
}

const ROLE_SORT_RANK: Readonly<Record<MemberRole, number>> = {
  coordinator: 0,
  verifier: 1,
  critic: 2,
  worker: 3,
}

// ---------------------------------------------------------------------------
// Sub-View 2: Interactive Axial-Hex Hive with Timeline Replay Scrubber
// ---------------------------------------------------------------------------

function HiveTopologyPanel({
  state,
  board,
  compact,
  previewOnly = false,
  liveTelemetry,
  shadowVerify,
  onOpenSession,
  onBoostMember,
  onJumpSeq,
  onFilterMember,
  onPreviewLand,
  onSteerMember,
}: {
  readonly state: SwarmStateView
  readonly board: readonly BoardMessage[]
  readonly compact: boolean
  readonly previewOnly?: boolean
  readonly liveTelemetry?: Readonly<Record<string, LiveWorkerTelemetry>>
  readonly shadowVerify?: ShadowVerifyStatus | null
  readonly onOpenSession?: (sessionId: string) => void
  readonly onBoostMember?: (memberName: string) => void
  readonly onJumpSeq?: (seq: number) => void
  readonly onFilterMember?: (memberName: string) => void
  readonly onPreviewLand?: (member: RosterMember) => void
  readonly onSteerMember?: (memberName: string, message: string) => Promise<void> | void
}) {
  const [selectedName, setSelectedName] = useState<string | null>(null)
  const [hoveredName, setHoveredName] = useState<string | null>(null)
  const [replayIdx, setReplayIdx] = useState<number | null>(null) // null = live head
  const [playing, setPlaying] = useState<boolean>(false)
  const [copiedPath, setCopiedPath] = useState<boolean>(false)
  const [steerOpen, setSteerOpen] = useState<boolean>(false)
  const [liveExpanded, setLiveExpanded] = useState<boolean>(false)
  const [menuOpen, setMenuOpen] = useState<boolean>(false)
  const copyTimerRef = useRef<number | null>(null)
  const prefersReducedMotion = usePrefersReducedMotion()
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const waitMarkerId = `sw-hv-wait-arr-${uid}`

  useEffect(() => () => {
    if (copyTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    setSteerOpen(false)
    if (!selectedName) {
      setLiveExpanded(false)
      return
    }
    const tel = lookupTelemetry(liveTelemetry, selectedName)
    setLiveExpanded(isTelemetryActive(tel))
  }, [selectedName])

  useEffect(() => {
    if (!selectedName || typeof window === 'undefined') return undefined
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (e.key === 'Escape') setSelectedName(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedName])

  const sortedBoard = useMemo(
    () => [...board].sort((a, b) => a.seq - b.seq),
    [board],
  )

  // Reset replay cursor cleanly when handoff changes or board shrinks
  useEffect(() => {
    setReplayIdx(null)
    setPlaying(false)
    setSelectedName(null)
  }, [state.handoffId])

  useEffect(() => {
    if (replayIdx !== null && replayIdx >= sortedBoard.length) {
      setReplayIdx(null)
      setPlaying(false)
    }
  }, [sortedBoard.length, replayIdx])

  // Auto-advance timeline replay while playing (pure state updater; stop effect below)
  useEffect(() => {
    if (!playing || sortedBoard.length === 0 || typeof window === 'undefined') return undefined
    const timer = window.setInterval(() => {
      setReplayIdx((curr) => {
        const next = curr === null ? 0 : curr + 1
        return Math.min(next, sortedBoard.length - 1)
      })
    }, 1150)
    return () => window.clearInterval(timer)
  }, [playing, sortedBoard.length])

  useEffect(() => {
    if (playing && sortedBoard.length > 0 && replayIdx !== null && replayIdx >= sortedBoard.length - 1) {
      setPlaying(false)
    }
  }, [playing, replayIdx, sortedBoard.length])

  const hexSpacingR = compact ? 52 : 58
  const hexNodes = useMemo<HexNode[]>(() => {
    const existingCoord = state.members.find((m) => m.role === 'coordinator')
    const centerMember: RosterMember = existingCoord ?? {
      name: 'coordinator',
      role: 'coordinator',
      state: state.status === 'active' ? 'working' : state.status === 'paused' ? 'stopped' : 'waiting',
      spawnedBy: 'human',
      workspaceMode: 'inherit',
      workspacePath: '',
      tier: 'default',
      updatedAt: state.updatedAt,
    }
    const others = state.members
      .filter((m) => m !== existingCoord)
      .slice()
      .sort((a, b) => {
        const stDiff = STATE_SORT_RANK[a.state] - STATE_SORT_RANK[b.state]
        if (stDiff !== 0) return stDiff
        const roleDiff = ROLE_SORT_RANK[a.role] - ROLE_SORT_RANK[b.role]
        if (roleDiff !== 0) return roleDiff
        return a.name.localeCompare(b.name)
      })

    const allMembers = [centerMember, ...others]
    const coords = generateHexSpiral(allMembers.length)
    return allMembers.map((member, i) => {
      const { q, r } = coords[i]
      const { x, y } = axialToPixel(q, r, hexSpacingR)
      const isCenter = i === 0
      return {
        member,
        q,
        r,
        x,
        y,
        isCenter,
        radius: isCenter ? hexSpacingR - 1 : hexSpacingR - 4,
      }
    })
  }, [state.members, state.status, state.updatedAt, hexSpacingR])

  const hexByName = useMemo(() => {
    const map = new Map<string, HexNode>()
    for (const node of hexNodes) map.set(node.member.name.toLowerCase(), node)
    return map
  }, [hexNodes])

  const viewBox = useMemo(() => {
    let minX = -hexSpacingR * 2
    let maxX = hexSpacingR * 2
    let minY = -hexSpacingR * 1.8
    let maxY = hexSpacingR * 1.8
    for (const n of hexNodes) {
      minX = Math.min(minX, n.x - n.radius - 16)
      maxX = Math.max(maxX, n.x + n.radius + 16)
      minY = Math.min(minY, n.y - n.radius - 16)
      maxY = Math.max(maxY, n.y + n.radius + 16)
    }
    return {
      x: Math.floor(minX),
      y: Math.floor(minY),
      w: Math.ceil(maxX - minX),
      h: Math.ceil(maxY - minY),
    }
  }, [hexNodes, hexSpacingR])

  const isReplaying = replayIdx !== null && sortedBoard.length > 0
  const activeMsg = isReplaying ? sortedBoard[replayIdx] : (sortedBoard.length > 0 ? sortedBoard[sortedBoard.length - 1] : null)

  // Compute message flight beams, dashed warm-gold wait arrows & replay highlights
  const { edges, waitEdges, waitingMembers, replaySender, replayTargets, seenBeforeReplay } = useMemo(() => {
    const cutoff = isReplaying ? replayIdx + 1 : sortedBoard.length
    const slice = sortedBoard.slice(0, cutoff)
    const activeWindowStart = isReplaying ? slice.length - 1 : Math.max(0, slice.length - 3)
    const seen = new Set<string>(['coordinator'])
    const out: HexEdge[] = []
    const targets = new Set<string>()
    const lastByAuthor = new Map<string, BoardMessage>()
    const maxSeqByAuthor = new Map<string, number>()
    let sender: string | null = null

    slice.forEach((msg, idx) => {
      const fromKey = msg.author.toLowerCase()
      seen.add(fromKey)
      lastByAuthor.set(fromKey, msg)
      if (msg.seq > (maxSeqByAuthor.get(fromKey) ?? 0)) maxSeqByAuthor.set(fromKey, msg.seq)
      const fromNode = hexByName.get(fromKey)
      const isCurrentActive = isReplaying ? idx === slice.length - 1 : idx >= activeWindowStart
      if (isReplaying && idx === slice.length - 1) sender = fromKey
      if (!fromNode) return

      const matchedTargets = new Set<string>()
      for (const mention of msg.mentions) {
        for (const node of hexNodes) {
          const k = node.member.name.toLowerCase()
          if (k === fromKey) continue
          if (matchesMention(k, mention)) matchedTargets.add(k)
        }
      }

      for (const targetKey of matchedTargets) {
        seen.add(targetKey)
        if (isReplaying && idx === slice.length - 1) targets.add(targetKey)
        const toNode = hexByName.get(targetKey)
        if (!toNode) continue
        out.push({
          key: `${msg.seq}-${fromKey}-${targetKey}`,
          from: fromNode,
          to: toNode,
          seq: msg.seq,
          tag: msg.tag,
          isActive: isCurrentActive,
        })
      }
    })

    const wEdges: { readonly key: string; readonly from: HexNode; readonly to: HexNode }[] = []
    const wMembers = new Set<string>()
    if (state.status !== 'done' && state.status !== 'cancelled') {
      for (const node of hexNodes) {
        const k = node.member.name.toLowerCase()
        if (node.member.state === 'killed' || node.member.state === 'working') continue
        const lp = lastByAuthor.get(k)
        if (!lp || lp.mentions.length === 0) continue
        if (lp.tag !== 'blocked' && !WAIT_TEXT_RE.test(lp.text)) continue
        const targetMention = lp.mentions.find((m) => m.toLowerCase() !== 'all' && m.toLowerCase() !== k)
        if (!targetMention) continue
        const toNode = hexByName.get(targetMention.toLowerCase())
        if (!toNode) continue
        const toKey = toNode.member.name.toLowerCase()
        if ((maxSeqByAuthor.get(toKey) ?? 0) <= lp.seq) {
          wEdges.push({ key: `wait-${k}-${toKey}-${lp.seq}`, from: node, to: toNode })
          wMembers.add(k)
        }
      }
    }

    // Limit historical trail so huge boards stay crisp and buttery smooth
    const hist = out.filter((e) => !e.isActive).slice(-24)
    const act = out.filter((e) => e.isActive)
    return {
      edges: [...hist, ...act],
      waitEdges: wEdges,
      waitingMembers: wMembers,
      replaySender: sender,
      replayTargets: targets,
      seenBeforeReplay: seen,
    }
  }, [sortedBoard, isReplaying, replayIdx, hexByName, hexNodes, state.status])

  const selectedNode = selectedName ? hexByName.get(selectedName.toLowerCase()) ?? null : null
  const hoveredNode = hoveredName ? hexByName.get(hoveredName.toLowerCase()) ?? null : null
  const selectedTelemetry = selectedNode ? lookupTelemetry(liveTelemetry, selectedNode.member.name) : undefined
  const selectedLiveActive = isTelemetryActive(selectedTelemetry)
  const selectedBoostBadge = selectedNode ? formatBoostBadge(selectedNode.member, false) : null
  const selectedShowShadow = selectedNode ? isShadowVisibleFor(shadowVerify, selectedNode.member.name) : false
  const hoveredTelemetry = hoveredNode ? lookupTelemetry(liveTelemetry, hoveredNode.member.name) : undefined
  const hoveredBoostBadge = hoveredNode ? formatBoostBadge(hoveredNode.member, false) : null
  const hoveredShadowActive = hoveredNode ? isShadowActiveFor(shadowVerify, hoveredNode.member.name) : false
  const selectedMember = selectedNode?.member
  const hiveCanPreviewLand = Boolean(onPreviewLand && canPreviewLandMember(selectedMember))
  const hiveCanSteer = Boolean(selectedMember && onSteerMember && selectedMember.role !== 'coordinator' && selectedMember.state !== 'killed')
  const hiveCanFilter = Boolean(selectedMember && onFilterMember)
  const hiveCanBoost = Boolean(selectedMember && onBoostMember && selectedMember.role !== 'coordinator' && selectedMember.state !== 'killed' && selectedMember.tier !== 'boost')
  const hiveCanJump = Boolean(selectedMember?.lastPostedSeq && onJumpSeq)
  const hiveCanOpenSession = Boolean(selectedMember && selectedMember.role !== 'coordinator' && selectedMember.sessionId && onOpenSession)
  const hivePrimarySecond: 'live' | 'steer' | 'filter' | null =
    selectedMember
      ? hiveCanPreviewLand
        ? 'live'
        : hiveCanSteer
          ? 'steer'
          : hiveCanFilter
            ? 'filter'
            : null
      : null
  const hiveOverflowItems: HiveOverflowMenuEntry[] = []
  if (selectedMember) {
    if (hiveCanSteer && hivePrimarySecond !== 'steer' && onSteerMember) {
      hiveOverflowItems.push({
        kind: 'item',
        key: 'steer',
        label: '插话改向',
        onSelect: () => setSteerOpen((v) => !v),
      })
    }
    if (hiveCanFilter && hivePrimarySecond !== 'filter' && onFilterMember) {
      hiveOverflowItems.push({
        kind: 'item',
        key: 'filter',
        label: '筛选此成员消息',
        onSelect: () => onFilterMember(selectedMember.name),
      })
    }
    if (hiveCanBoost && onBoostMember) {
      hiveOverflowItems.push({
        kind: 'item',
        key: 'boost',
        label: '升档 Boost',
        variant: 'boost',
        onSelect: () => onBoostMember(selectedMember.name),
      })
    }
    if (hiveCanJump && selectedMember.lastPostedSeq && onJumpSeq) {
      hiveOverflowItems.push({
        kind: 'item',
        key: 'jump',
        label: `跳转 #${selectedMember.lastPostedSeq}`,
        onSelect: () => onJumpSeq(selectedMember.lastPostedSeq!),
      })
    }
    if (hiveCanOpenSession && selectedMember.sessionId && onOpenSession) {
      if (hiveOverflowItems.length > 0) hiveOverflowItems.push({ kind: 'sep', key: 'sep-session' })
      hiveOverflowItems.push({
        kind: 'item',
        key: 'session',
        label: '查看会话（只读）',
        onSelect: () => onOpenSession(selectedMember.sessionId!),
      })
    }
  }

  const handleTogglePlay = () => {
    if (sortedBoard.length === 0) return
    if (playing) {
      setPlaying(false)
      return
    }
    if (replayIdx === null || replayIdx >= sortedBoard.length - 1) {
      setReplayIdx(0)
    }
    setPlaying(true)
  }

  const handleCopyPath = (pathText: string) => {
    void navigator.clipboard?.writeText(pathText).then(() => {
      setCopiedPath(true)
      if (typeof window !== 'undefined') {
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null
          setCopiedPath(false)
        }, 1400)
      }
    }).catch(() => {})
  }

  const workingCount = state.members.filter((m) => m.state === 'working').length
  const sliderVal = isReplaying ? replayIdx : Math.max(0, sortedBoard.length - 1)

  if (state.members.length === 0 && state.boardHeadSeq === 0) {
    return (
      <section className="sw-hv-card" aria-label="蜂巢协作拓扑">
        <div className="sw-hv-card-head">
          <span className="sw-hv-card-title"><HexIcon />蜂巢拓扑</span>
          <span className="sw-hv-card-count">0 名成员</span>
        </div>
        <div className="sw-hv-empty">
          <svg width="40" height="36" viewBox="0 0 48 44" fill="none" stroke="var(--sw-role-coord)" strokeOpacity="0.65" strokeWidth="1.8" aria-hidden="true">
            <polygon points="24 3 41 12.5 41 31.5 24 41 7 31.5 7 12.5" strokeDasharray="3 3" />
            <circle cx="24" cy="22" r="4" fill="var(--sw-role-coord-fill)" fillOpacity="0.25" />
          </svg>
          <strong>蜂巢尚未展开成员</strong>
          <span>协调者派发执行者、验证者或 Boost 攻坚专家后，这里会实时呈现蜂窝拓扑与协作消息脉冲。</span>
        </div>
      </section>
    )
  }

  return (
    <section className={`sw-hv-card sw-hive ${previewOnly ? 'sw-hive-preview' : ''} ${menuOpen ? 'sw-hv-card-menu-open' : ''}`.trim()} aria-label="蜂巢协作拓扑">
      {!previewOnly && (
        <div className="sw-hv-card-head">
          <span className="sw-hv-card-title">
            <HexIcon />
            蜂巢拓扑
            <span className="sw-hv-card-count">
              {state.members.length} 成员 · {workingCount} 工作中
            </span>
          </span>
          {isReplaying ? (
            <button
              type="button"
              className="sw-hv-btn sw-hv-btn-accent"
              onClick={() => { setPlaying(false); setReplayIdx(null) }}
            >
              回到实时
            </button>
          ) : (
            <span className="sw-hv-badge sw-hv-badge-ok">
              <i className="sw-hv-stat-dot" style={{ background: 'var(--sw-ok-dot)' }} />
              实时
            </span>
          )}
        </div>
      )}

      <div className={`sw-hive-stage ${previewOnly ? 'sw-hive-stage-preview' : ''}`.trim()}>
        <svg
          className={`sw-hive-svg ${compact ? 'sw-hive-svg-compact' : ''} ${previewOnly ? 'sw-hive-svg-preview' : ''}`.trim()}
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
          role="img"
          aria-label={`蜂巢协作拓扑，共 ${hexNodes.length} 个节点`}
        >
          <defs>
            <marker id={waitMarkerId} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M0 1 L7 4 L0 7 Z" fill="var(--sw-warn)" fillOpacity="0.82" />
            </marker>
          </defs>

          {/* Dashed warm-gold waiting arrows */}
          <g>
            {waitEdges.map((we) => {
              const d = buildCurvedEdge(we.from, we.to, 18)
              return (
                <path
                  key={we.key}
                  className="sw-hive-edge sw-hive-edge-wait"
                  d={d}
                  markerEnd={`url(#${waitMarkerId})`}
                />
              )
            })}
          </g>

          {/* Communication flight beams */}
          <g>
            {edges.map((edge, idx) => {
              const pairDir = edge.from.member.name.toLowerCase() < edge.to.member.name.toLowerCase() ? 1 : -1
              const offset = pairDir * (14 + (idx % 2) * 8)
              const d = buildCurvedEdge(edge.from, edge.to, offset)
              const stroke = edge.tag === 'note' ? 'var(--sw-accent)' : edgeTagColor(edge.tag)
              return (
                <g key={edge.key}>
                  <path
                    className={`sw-hive-edge ${edge.isActive ? 'sw-hive-edge-active' : 'sw-hive-edge-hist'}`}
                    d={d}
                    stroke={stroke}
                  />
                  {edge.isActive && !prefersReducedMotion && (
                    <circle className="sw-hive-edge-dot" r="2.9" fill={stroke}>
                      <animateMotion dur="1.35s" repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                </g>
              )
            })}
          </g>

          {/* Flat-top warm honeycomb cells with perimeter progress arcs & pixel bees */}
          <g>
            {hexNodes.map((node) => {
              const { member, x, y, radius, isCenter } = node
              const nameKey = member.name.toLowerCase()
              const isSelected = selectedName?.toLowerCase() === nameKey
              const isReplaySender = isReplaying && replaySender === nameKey
              const isReplayTarget = isReplaying && replayTargets.has(nameKey)
              const isDim = isReplaying && !isCenter && !seenBeforeReplay.has(nameKey)
              const isWorkingLive = !isReplaying && member.state === 'working'
              const memberTelemetry = lookupTelemetry(liveTelemetry, member.name)
              const hasLiveActivity = !isReplaying && isTelemetryActive(memberTelemetry)
              const memberShadowActive = !isReplaying && isShadowActiveFor(shadowVerify, member.name)
              const isMemberWaiting = waitingMembers.has(nameKey)
              const isBoostFallback = member.tier === 'boost' && member.boostEffective === false
              const boostTooltip =
                member.boostEffective === true
                  ? 'Boost 已生效'
                  : isBoostFallback
                    ? 'Boost 未生效（已回退默认模型）'
                    : 'Boost 升档'
              const stepVal = memberTelemetry && memberTelemetry.step > 0 ? memberTelemetry.step : 0
              const showStepPill = !isReplaying && member.state !== 'killed' && (memberShadowActive || (stepVal > 0 && (hasLiveActivity || member.state === 'working')))
              const stepPillLabel = memberShadowActive ? '验证中' : `${stepVal}步`
              const stepPillW = stepPillLabel.length >= 3 ? 38 : 30
              const runtimeChip = formatRuntimeChip(member.agentRuntime, member.agentEnv)
              const showHexRuntimeChip = !previewOnly && !showStepPill && runtimeChip !== null
              const hexRuntimeLabel = runtimeChip ? runtimeChip.label.replace(/\s*·\s*/g, '·') : ''
              const hexRuntimeW = hexRuntimeLabel ? estimateChipWidth(hexRuntimeLabel) : 0
              const rColor = roleColorVar(member.role)
              const prog = computeMemberProgress(member, state.plan, isCenter)
              const beeState = memberToBeeState(member, isReplaying, hasLiveActivity, isMemberWaiting)
              const beeScale = isCenter ? (compact ? 1.65 : 1.9) : (compact ? 1.35 : 1.55)
              const beeW = BEE_W * beeScale
              const beeH = BEE_H * beeScale
              const beeCls = [
                'sw-bee-svg',
                beeState === 'working' || beeState === 'blocked' ? 'sw-bee-working' : '',
                beeState === 'waiting' ? 'sw-bee-waiting' : '',
                beeState === 'killed' ? 'sw-bee-killed' : '',
              ].filter(Boolean).join(' ')
              const progStroke = isCenter
                ? 'var(--sw-queen-crown)'
                : member.state === 'killed'
                  ? 'var(--sw-fg-faint)'
                  : memberShadowActive
                    ? 'var(--sw-verify)'
                    : isMemberWaiting
                      ? 'var(--sw-warn)'
                      : prog.ratio >= 1
                        ? 'var(--sw-ok)'
                        : getBeeAccentColor(member.name, false)

              const classes = [
                'sw-hive-hex',
                `sw-hive-role-${member.role}`,
                isCenter ? 'sw-hive-hex-hub' : '',
                member.state === 'killed' ? 'sw-hive-hex-killed' : '',
                isSelected ? 'sw-hive-hex-sel' : '',
                isReplaySender ? 'sw-hive-hex-replay-sender' : '',
                isReplayTarget ? 'sw-hive-hex-replay-target' : '',
                memberShadowActive ? 'sw-hive-hex-verifying' : '',
                hasLiveActivity ? 'sw-hive-hex-live' : '',
                isDim ? 'sw-hive-hex-dim' : '',
              ].filter(Boolean).join(' ')

              const displayName = member.role === 'coordinator' && member.name === 'coordinator'
                ? '协调者'
                : truncateVisual(member.name, 12)
              const isLongLabel = displayName.length >= 10
              const subText = isCenter
                ? (state.plan.length > 0 ? `${prog.done}/${state.plan.length}` : MEMBER_STATE_LABEL[member.state])
                : (isMemberWaiting ? '等待回复' : member.landed ? '已合入' : ROLE_LABEL[member.role])

              return (
                <g
                  key={member.name}
                  className={classes}
                  transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)})`}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  aria-label={`${member.name}，${ROLE_LABEL[member.role]}，${MEMBER_STATE_LABEL[member.state]}${runtimeChip ? `，运行于${runtimeChip.label}` : ''}${memberShadowActive ? '，影子集成验证中' : hasLiveActivity ? `，实时执行第${stepVal || 1}步` : ''}${member.tier === 'boost' ? `，${boostTooltip}` : ''}`}
                  onClick={() => setSelectedName((curr) => (curr === member.name ? null : member.name))}
                  onMouseEnter={() => setHoveredName(member.name)}
                  onMouseLeave={() => setHoveredName((curr) => (curr === member.name ? null : curr))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setSelectedName((curr) => (curr === member.name ? null : member.name))
                    }
                  }}
                >
                  {memberShadowActive ? (
                    <polygon
                      className="sw-hive-verify-ring"
                      points={hexPolygonPoints(0, 0, radius + 2)}
                    />
                  ) : hasLiveActivity && !isReplaySender ? (
                    <polygon
                      className="sw-hive-telemetry-ring"
                      points={hexPolygonPoints(0, 0, radius + 2)}
                    />
                  ) : (isWorkingLive || isReplaySender) ? (
                    <polygon
                      className="sw-hive-pulse-ring"
                      points={hexPolygonPoints(0, 0, radius)}
                      stroke={isReplaySender ? 'var(--sw-queen-crown)' : rColor}
                    />
                  ) : null}

                  <polygon
                    className="sw-hive-poly"
                    points={hexPolygonPoints(0, 0, radius)}
                    style={{ fill: hexCellTint(member, isCenter) }}
                  />

                  {/* Perimeter progress arc matching Antigravity hive.js pathLength="1" */}
                  {prog.ratio > 0 && (
                    <path
                      className="sw-hive-prog-ring"
                      d={hexPolygonPath(0, 0, radius - 2.2, -120)}
                      pathLength={1}
                      stroke={progStroke}
                      strokeDasharray={`${Math.min(1, prog.ratio).toFixed(3)} 1`}
                    />
                  )}

                  {/* Pixel Bee Sprite (pure SSR-safe SVG layers) */}
                  <g
                    className={beeCls}
                    transform={`translate(${(-beeW / 2).toFixed(1)}, ${(-beeH / 2 - (isCenter ? 10 : showHexRuntimeChip ? 10.5 : 9)).toFixed(1)}) scale(${beeScale})`}
                    pointerEvents="none"
                  >
                    <BeeGlyphPaths
                      name={member.name}
                      isQueen={isCenter || member.role === 'coordinator'}
                      state={beeState}
                    />
                  </g>

                  <text className={`sw-hive-label ${isLongLabel ? 'sw-hive-label-sm' : ''}`.trim()} x="0" y={showHexRuntimeChip ? 14 : 16}>
                    {displayName}
                  </text>
                  <text className={`sw-hive-sub ${isMemberWaiting ? 'sw-hive-sub-warn' : ''}`.trim()} x="0" y={showHexRuntimeChip ? 24.5 : 27}>
                    {subText}
                  </text>

                  {/* State indicator dot (top-left flat edge vertex area) */}
                  <circle
                    cx={-radius * 0.44}
                    cy={-radius * 0.62}
                    r="4.1"
                    fill={hasLiveActivity ? 'var(--sw-telemetry-dot)' : isMemberWaiting ? 'var(--sw-warn-dot)' : memberDotColor(member.state)}
                    stroke="var(--sw-bg-card)"
                    strokeWidth="1.5"
                  />

                  {/* Boost tier spark indicator (top-right flat edge vertex area) */}
                  {member.tier === 'boost' && member.state !== 'killed' && (
                    <g transform={`translate(${radius * 0.44}, ${-radius * 0.62})`}>
                      <title>{boostTooltip}</title>
                      <circle
                        r="6"
                        fill={isBoostFallback ? 'var(--sw-warn-soft)' : 'var(--sw-role-critic)'}
                        stroke={isBoostFallback ? 'var(--sw-warn)' : 'var(--sw-bg-card)'}
                        strokeWidth="1.3"
                        strokeDasharray={isBoostFallback ? '2.2 1.8' : undefined}
                      />
                      <path
                        d="M0.6 -3.3 L-2.4 0.3 H0 L-0.6 3.3 L2.4 -0.3 H0 Z"
                        fill={isBoostFallback ? 'var(--sw-warn)' : 'var(--sw-fg-on-accent)'}
                      />
                    </g>
                  )}

                  {/* Low-chrome Phase D runtime source micro-badge inside bottom flat edge */}
                  {showHexRuntimeChip && runtimeChip && (
                    <g
                      className={`sw-hive-runtime-chip ${runtimeChip.isWsl ? 'sw-hive-runtime-chip-wsl' : ''}`.trim()}
                      transform={`translate(${(-hexRuntimeW / 2).toFixed(1)}, ${(radius * 0.866 - 14).toFixed(1)})`}
                      pointerEvents="none"
                    >
                      <title>{runtimeChip.label}</title>
                      <rect
                        width={hexRuntimeW}
                        height="11.5"
                        rx="3.5"
                      />
                      <text
                        x={hexRuntimeW / 2}
                        y="8.4"
                        textAnchor="middle"
                      >
                        {hexRuntimeLabel}
                      </text>
                    </g>
                  )}

                  {/* Compact live step / shadow-verify pill perched cleanly on bottom flat edge */}
                  {showStepPill && (
                    <g
                      className="sw-hive-step-pill"
                      transform={`translate(${-stepPillW / 2}, ${(radius * 0.866 - 7).toFixed(1)})`}
                      pointerEvents="none"
                    >
                      <rect
                        width={stepPillW}
                        height="13.5"
                        rx="6.75"
                        fill={memberShadowActive ? 'var(--sw-verify-soft)' : 'var(--sw-telemetry-soft)'}
                        stroke={memberShadowActive ? 'var(--sw-verify)' : 'var(--sw-telemetry)'}
                        strokeWidth="1"
                      />
                      <text
                        x={stepPillW / 2}
                        y="9.7"
                        textAnchor="middle"
                        fontSize="8.2"
                        fontWeight="600"
                        fill={memberShadowActive ? 'var(--sw-verify)' : 'var(--sw-telemetry)'}
                      >
                        {stepPillLabel}
                      </text>
                    </g>
                  )}
                </g>
              )
            })}
          </g>
        </svg>

        {hoveredNode && (
          <div className="sw-hive-hover-bar">
            <i
              className="sw-hv-stat-dot"
              style={{
                background: isTelemetryActive(hoveredTelemetry)
                  ? 'var(--sw-telemetry-dot)'
                  : memberDotColor(hoveredNode.member.state),
              }}
            />
            <strong className="sw-hv-mono">{hoveredNode.member.name}</strong>
            <span>{ROLE_LABEL[hoveredNode.member.role]}</span>
            <span>·</span>
            <span>{MEMBER_STATE_LABEL[hoveredNode.member.state]}</span>
            {(() => {
              const hoveredChip = formatRuntimeChip(hoveredNode.member.agentRuntime, hoveredNode.member.agentEnv)
              return hoveredChip ? (
                <span className={hoveredChip.isWsl ? 'sw-runtime-chip sw-runtime-chip-wsl' : 'sw-runtime-chip'}>
                  {hoveredChip.label}
                </span>
              ) : null
            })()}
            {hoveredShadowActive && (
              <span className="sw-hv-badge sw-hv-badge-verify">影子验证中</span>
            )}
            {!hoveredShadowActive && hoveredTelemetry && hoveredTelemetry.step > 0 && (
              <span className="sw-hv-badge sw-hv-badge-telemetry sw-hv-mono">第 {hoveredTelemetry.step} 步</span>
            )}
            {!hoveredShadowActive && hoveredTelemetry?.currentTool && (
              <span className="sw-hv-mono sw-hive-hover-tool">{hoveredTelemetry.currentTool}</span>
            )}
            {hoveredBoostBadge && (
              <span className={hoveredBoostBadge.cls} title={hoveredBoostBadge.title}>
                {hoveredBoostBadge.text}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Timeline Replay Player Bar (#1..#headSeq, hidden only in previewOnly mode) */}
      {!previewOnly && sortedBoard.length > 0 && (
        <div className="sw-hive-replay" aria-label="协作时间轴回放">
          <div className="sw-hive-replay-controls">
            <button
              type="button"
              className="sw-hv-btn sw-hv-btn-icon"
              title="回到首条"
              aria-label="回到首条消息"
              disabled={sliderVal <= 0}
              onClick={() => {
                setPlaying(false)
                setReplayIdx(0)
              }}
            >
              ⏮
            </button>
            <button
              type="button"
              className="sw-hv-btn sw-hv-btn-icon"
              title="上一条"
              aria-label="上一条消息"
              disabled={sliderVal <= 0}
              onClick={() => {
                setPlaying(false)
                setReplayIdx(Math.max(0, sliderVal - 1))
              }}
            >
              ◀
            </button>
            <button
              type="button"
              className="sw-hv-btn sw-hv-btn-icon"
              title={playing ? '暂停回放' : '自动回放'}
              aria-label={playing ? '暂停回放' : '自动回放'}
              onClick={handleTogglePlay}
            >
              {playing ? '❚❚' : '▶'}
            </button>
            <input
              type="range"
              className="sw-hive-scrubber"
              min={0}
              max={Math.max(0, sortedBoard.length - 1)}
              step={1}
              value={sliderVal}
              aria-label="拖动回放消息序列"
              onChange={(e) => {
                setPlaying(false)
                const next = Number.parseInt(e.target.value, 10)
                setReplayIdx(next >= sortedBoard.length - 1 ? null : next)
              }}
            />
            <button
              type="button"
              className="sw-hv-btn sw-hv-btn-icon"
              title="下一条"
              aria-label="下一条消息"
              disabled={!isReplaying}
              onClick={() => {
                setPlaying(false)
                const next = sliderVal + 1
                setReplayIdx(next >= sortedBoard.length - 1 ? null : next)
              }}
            >
              ›
            </button>
            <span className={`sw-hv-badge sw-hv-mono ${!isReplaying ? 'sw-hv-badge-ok' : ''}`.trim()}>
              #{activeMsg?.seq ?? state.boardHeadSeq} / #{state.boardHeadSeq}
            </span>
          </div>
          {state.truncatedBeforeSeq > 0 && sortedBoard.length > 0 && sortedBoard[0].seq > 1 && (
            <span className="sw-hive-truncated">
              当前仅回放已加载区间（#{sortedBoard[0].seq}–#{sortedBoard[sortedBoard.length - 1].seq}）
            </span>
          )}

          {activeMsg && (
            <div className="sw-hive-replay-msg">
              <button
                type="button"
                className="sw-hive-seq-btn"
                title={`跳转到消息 #${activeMsg.seq}`}
                onClick={() => onJumpSeq?.(activeMsg.seq)}
              >
                #{activeMsg.seq}
              </button>
              <strong className="sw-hv-mono">{activeMsg.author}</strong>
              {activeMsg.tag !== 'note' && (
                <span className="sw-hv-badge">{TAG_LABEL[activeMsg.tag]}</span>
              )}
              <span className="sw-hive-replay-snippet" title={activeMsg.text}>
                {formatSnippet(activeMsg.text)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Selected Member Inspector */}
      {selectedNode && (
        <div className="sw-hive-inspector" role="region" aria-label={`成员 ${selectedNode.member.name} 详情`}>
          <div className="sw-hive-inspector-head">
            <span
              className={`sw-bee-tile sw-bee-tile-sm ${selectedNode.member.role === 'coordinator' ? 'sw-bee-tile-queen' : ''}`.trim()}
              style={getBeeTileStyle(selectedNode.member.name, selectedNode.member.role === 'coordinator')}
            >
              <PixelBee
                name={selectedNode.member.name}
                isQueen={selectedNode.member.role === 'coordinator'}
                state={memberToBeeState(selectedNode.member, isReplaying, selectedLiveActive, waitingMembers.has(selectedNode.member.name.toLowerCase()))}
                scale={1}
              />
            </span>
            <span className="sw-hive-inspector-name">{selectedNode.member.name}</span>
            <span className={roleBadgeClass(selectedNode.member.role)}>
              {ROLE_LABEL[selectedNode.member.role]}
            </span>
            <span className={memberStateBadgeClass(selectedNode.member.state)}>
              {MEMBER_STATE_LABEL[selectedNode.member.state]}
            </span>
            {(() => {
              const selectedChip = formatRuntimeChip(selectedNode.member.agentRuntime, selectedNode.member.agentEnv)
              return selectedChip ? (
                <span className={selectedChip.isWsl ? 'sw-runtime-chip sw-runtime-chip-wsl' : 'sw-runtime-chip'}>
                  {selectedChip.label}
                </span>
              ) : null
            })()}
            {selectedBoostBadge && (
              <span className={selectedBoostBadge.cls} title={selectedBoostBadge.title}>
                {selectedBoostBadge.text}
              </span>
            )}
            {selectedNode.member.contextMode && (
              <span className="sw-hv-badge">{CONTEXT_MODE_LABEL[selectedNode.member.contextMode]}</span>
            )}
            {selectedNode.member.landed && (
              <span className="sw-hv-badge sw-hv-badge-ok">已合入</span>
            )}
            <span style={{ flex: 1 }} />
            <button type="button" className="sw-hv-btn" onClick={() => setSelectedName(null)}>关闭</button>
          </div>

          <div className="sw-hive-inspector-meta">
            <span>
              工作区：{selectedNode.member.workspaceMode === 'tree' ? 'Git 工作树' : '共享工作区'}
            </span>
            {selectedNode.member.model && (
              <span className="sw-hv-mono">
                模型：{selectedNode.member.model.provider}/{selectedNode.member.model.model}
                {selectedNode.member.model.reasoningEffort ? ` (${selectedNode.member.model.reasoningEffort})` : ''}
              </span>
            )}
          </div>

          {selectedNode.member.workspacePath && (
            <div className="sw-dag-drawer-row">
              <span className="sw-dag-path-chip" title={selectedNode.member.workspacePath}>
                {shortenPath(selectedNode.member.workspacePath)}
              </span>
              <button
                type="button"
                className="sw-hv-btn"
                onClick={() => handleCopyPath(selectedNode.member.workspacePath)}
              >
                {copiedPath ? '已复制' : '复制路径'}
              </button>
            </div>
          )}

          {selectedNode.member.ownedPaths && selectedNode.member.ownedPaths.length > 0 && (
            <div className="sw-dag-path-list">
              {selectedNode.member.ownedPaths.map((p) => (
                <span key={p} className="sw-dag-path-chip" title={p}>{p}</span>
              ))}
            </div>
          )}

          <div className="sw-hv-quick-actions" aria-label="成员快捷操作">
            {hiveCanPreviewLand && onPreviewLand && (
              <button
                type="button"
                className="sw-hv-btn sw-hv-btn-accent"
                onClick={() => onPreviewLand(selectedNode.member)}
              >
                预览并合入
              </button>
            )}
            <button
              type="button"
              className={`sw-hv-btn ${liveExpanded ? 'sw-hv-btn-telemetry' : ''}`.trim()}
              aria-expanded={liveExpanded}
              onClick={() => setLiveExpanded((v) => !v)}
            >
              <span className={`sw-hv-live-dot ${selectedLiveActive ? 'sw-hv-live-dot-active' : ''}`.trim()} aria-hidden="true" />
              实时动态
              {selectedTelemetry && selectedTelemetry.step > 0 ? ` · ${selectedTelemetry.step}步` : ''}
            </button>
            {hivePrimarySecond === 'steer' && onSteerMember && (
              <button
                type="button"
                className={`sw-hv-btn ${steerOpen ? 'sw-hv-btn-accent' : ''}`.trim()}
                aria-expanded={steerOpen}
                onClick={() => setSteerOpen((v) => !v)}
              >
                插话改向
              </button>
            )}
            {hivePrimarySecond === 'filter' && onFilterMember && (
              <button
                type="button"
                className="sw-hv-btn"
                onClick={() => onFilterMember(selectedNode.member.name)}
              >
                筛选此成员消息
              </button>
            )}
            <HiveOverflowMenu
              items={hiveOverflowItems}
              ariaLabel={`@${selectedNode.member.name} 更多操作`}
              resetKey={`${state.handoffId}:${selectedNode.member.name}`}
              upward
              onOpenChange={setMenuOpen}
            />
          </div>

          {selectedShowShadow && shadowVerify && (
            <ShadowVerifyInlineCard status={shadowVerify} />
          )}

          {steerOpen && onSteerMember && (
            <MemberSteerInline
              memberName={selectedNode.member.name}
              onSteerMember={onSteerMember}
              onClose={() => setSteerOpen(false)}
            />
          )}

          {liveExpanded && (
            <MemberLiveDrawer telemetry={selectedTelemetry} />
          )}
        </div>
      )}

      {/* Role Legend (hidden in previewOnly mode) */}
      {!previewOnly && (
        <div className="sw-hive-legend" aria-label="角色图例">
          {(['coordinator', 'worker', 'verifier', 'critic'] as const).map((r) => (
            <span key={r} className="sw-hv-stat-item">
              <i className="sw-hv-stat-dot" style={{ background: roleColorVar(r) }} />
              {ROLE_LABEL[r]}
            </span>
          ))}
          <span style={{ marginLeft: 'auto', opacity: 0.8 }}>点击蜂格检视像素蜜蜂</span>
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Main Export: HiveDagView
// ---------------------------------------------------------------------------

const VIEW_ORDER: readonly HiveSubView[] = ['dag', 'hive', 'split']

export function HiveDagView({
  state,
  board,
  defaultView,
  previewOnly = false,
  liveTelemetry,
  shadowVerify,
  onOpenSession,
  onBoostTask,
  onBoostMember,
  onJumpSeq,
  onFilterMember,
  onPreviewLand,
  onSteerMember,
  compact = false,
  className,
}: HiveDagViewProps) {
  const hasTasks = state.plan.length > 0
  const initialView: HiveSubView = defaultView ?? (hasTasks ? 'dag' : 'hive')
  const [view, setView] = useState<HiveSubView>(initialView)
  const [containerWidth, setContainerWidth] = useState<number>(0)
  const hasUserSelectedRef = useRef<boolean>(defaultView !== undefined)
  const hasTasksRef = useRef<boolean>(hasTasks)
  hasTasksRef.current = hasTasks
  const rootRef = useRef<HTMLDivElement | null>(null)
  const tabRefs = useRef<Partial<Record<HiveSubView, HTMLButtonElement | null>>>({})
  const effectiveBoard = board ?? state.board

  useEffect(() => {
    const el = rootRef.current
    if (!el || typeof window === 'undefined') return undefined
    const applyWidth = () => {
      const next = el.clientWidth
      if (next <= 0) return
      setContainerWidth(next)
      if (!hasUserSelectedRef.current) {
        const autoView: HiveSubView = next >= 640 ? 'split' : (hasTasksRef.current ? 'dag' : 'hive')
        setView((curr) => (curr === autoView ? curr : autoView))
      }
    }
    applyWidth()
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(applyWidth)
      ro.observe(el)
      return () => ro.disconnect()
    }
    window.addEventListener('resize', applyWidth)
    return () => window.removeEventListener('resize', applyWidth)
  }, [])

  useEffect(() => {
    if (hasUserSelectedRef.current || containerWidth <= 0 || containerWidth >= 640) return
    const autoView: HiveSubView = hasTasks ? 'dag' : 'hive'
    setView((curr) => (curr === autoView ? curr : autoView))
  }, [hasTasks, containerWidth])

  const selectView = (nextView: HiveSubView) => {
    hasUserSelectedRef.current = true
    setView(nextView)
  }

  const doneCount = state.plan.filter((t) => t.status === 'done').length
  const workingCount = state.members.filter((m) => m.state === 'working').length
  const isNarrow = containerWidth > 0 && containerWidth < 640
  const showTopShadow = Boolean(shadowVerify && shadowVerify.phase !== 'idle')
  const shadowRunning = Boolean(shadowVerify && (shadowVerify.phase === 'applying' || shadowVerify.phase === 'verifying'))

  const handleTabListKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = VIEW_ORDER.indexOf(view)
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % VIEW_ORDER.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + VIEW_ORDER.length) % VIEW_ORDER.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = VIEW_ORDER.length - 1
    if (nextIdx >= 0) {
      e.preventDefault()
      const nextView = VIEW_ORDER[nextIdx]
      selectView(nextView)
      tabRefs.current[nextView]?.focus()
    }
  }

  if (previewOnly) {
    return (
      <div
        ref={rootRef}
        className={`sw-hv-root sw-hive-root sw-hv-preview-only sw-scope ${className ?? ''}`.trim()}
        data-swarm-hive-dag
      >
        <HiveTopologyPanel
          state={state}
          board={effectiveBoard}
          compact
          previewOnly
          liveTelemetry={liveTelemetry}
          shadowVerify={shadowVerify}
          onOpenSession={onOpenSession}
          onBoostMember={onBoostMember}
          onJumpSeq={onJumpSeq}
          onFilterMember={onFilterMember}
          onPreviewLand={onPreviewLand}
          onSteerMember={onSteerMember}
        />
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      className={`sw-hv-root sw-hive-root sw-scope ${isNarrow ? 'sw-hv-narrow' : ''} ${className ?? ''}`.trim()}
      data-swarm-hive-dag
    >
      <div className="sw-hv-topbar">
        <div
          className="sw-hv-seg"
          role="tablist"
          aria-label="可视化视图切换"
          onKeyDown={handleTabListKeyDown}
        >
          <button
            ref={(el) => { tabRefs.current.dag = el }}
            type="button"
            role="tab"
            className="sw-hv-seg-btn"
            aria-selected={view === 'dag'}
            tabIndex={view === 'dag' ? 0 : -1}
            onClick={() => selectView('dag')}
          >
            <DagIcon />
            依赖图
          </button>
          <button
            ref={(el) => { tabRefs.current.hive = el }}
            type="button"
            role="tab"
            className="sw-hv-seg-btn"
            aria-selected={view === 'hive'}
            tabIndex={view === 'hive' ? 0 : -1}
            onClick={() => selectView('hive')}
          >
            <HexIcon />
            蜂巢拓扑
          </button>
          <button
            ref={(el) => { tabRefs.current.split = el }}
            type="button"
            role="tab"
            className="sw-hv-seg-btn"
            aria-selected={view === 'split'}
            tabIndex={view === 'split' ? 0 : -1}
            onClick={() => selectView('split')}
          >
            <SplitIcon />
            双视图
          </button>
        </div>

        <div className="sw-hv-mini-stats">
          <span className="sw-hv-stat-item">
            <i className="sw-hv-stat-dot" style={{ background: 'var(--sw-ok-dot)' }} />
            {workingCount} 工作中
          </span>
          {state.plan.length > 0 && (
            <span className="sw-hv-stat-item">
              <i className="sw-hv-stat-dot" style={{ background: 'var(--sw-accent)' }} />
              任务 {doneCount}/{state.plan.length}
            </span>
          )}
          <span className="sw-hv-stat-item sw-hv-mono">#{state.boardHeadSeq}</span>
        </div>
      </div>

      {showTopShadow && shadowVerify && (
        <div
          className={`sw-hv-shadow-bar ${shadowRunning ? 'sw-verify-bar-active' : ''}`.trim()}
          role="status"
          aria-live="polite"
        >
          <span className={shadowBadgeClass(shadowVerify.phase)}>{SHADOW_PHASE_LABEL[shadowVerify.phase]}</span>
          <span className="sw-hv-mono sw-hv-shadow-member">@{shadowVerify.member}</span>
          {(shadowVerify.summary || shadowVerify.command) && (
            <span className="sw-hv-shadow-bar-text" title={shadowVerify.summary ?? shadowVerify.command}>
              {shadowVerify.summary ?? shadowVerify.command}
            </span>
          )}
        </div>
      )}

      {view === 'dag' && (
        <TaskDagPanel
          state={state}
          compact={compact}
          liveTelemetry={liveTelemetry}
          shadowVerify={shadowVerify}
          onOpenSession={onOpenSession}
          onBoostTask={onBoostTask}
          onFilterMember={onFilterMember}
          onPreviewLand={onPreviewLand}
          onSteerMember={onSteerMember}
        />
      )}

      {view === 'hive' && (
        <HiveTopologyPanel
          state={state}
          board={effectiveBoard}
          compact={compact}
          liveTelemetry={liveTelemetry}
          shadowVerify={shadowVerify}
          onOpenSession={onOpenSession}
          onBoostMember={onBoostMember}
          onJumpSeq={onJumpSeq}
          onFilterMember={onFilterMember}
          onPreviewLand={onPreviewLand}
          onSteerMember={onSteerMember}
        />
      )}

      {view === 'split' && (
        <div className="sw-hv-split">
          <TaskDagPanel
            state={state}
            compact
            liveTelemetry={liveTelemetry}
            shadowVerify={shadowVerify}
            onOpenSession={onOpenSession}
            onBoostTask={onBoostTask}
            onFilterMember={onFilterMember}
            onPreviewLand={onPreviewLand}
            onSteerMember={onSteerMember}
          />
          <HiveTopologyPanel
            state={state}
            board={effectiveBoard}
            compact
            liveTelemetry={liveTelemetry}
            shadowVerify={shadowVerify}
            onOpenSession={onOpenSession}
            onBoostMember={onBoostMember}
            onJumpSeq={onJumpSeq}
            onFilterMember={onFilterMember}
            onPreviewLand={onPreviewLand}
            onSteerMember={onSteerMember}
          />
        </div>
      )}
    </div>
  )
}
