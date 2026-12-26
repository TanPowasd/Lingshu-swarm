import type { PlanTask, SwarmStateView, TokenTotals } from '../../protocol.js'
import { pendingTrees } from '../../protocol/trees.js'
import type { PixelBeeState } from '../../ui/HiveDagView.js'
import { ROLE_LABEL, EMPTY_TOTALS, mapMemberToBeeState } from './format.js'
import type { OverflowMenuItem } from './components.js'
import type { PanelControls } from './panel-actions.js'

export function activePanel(controls: PanelControls, state: SwarmStateView) {
  const {
    summaryProjected, telemetry, memberQuery, busyKey, telemetryDetailsOpen, setConfirmCancelOpen,
    refreshState, mergedBoard, handleExportReport,
  } = controls

  const doneCount = state.plan.filter((t: PlanTask) => t.status === 'done').length
  const inProgressCount = state.plan.filter((t: PlanTask) => t.status === 'in_progress' || t.status === 'verifying').length
  const blockedCount = state.plan.filter((t: PlanTask) => t.status === 'blocked').length
  const totalCount = state.plan.length
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : (state.status === 'done' ? 100 : 0)
  const isFinished = state.status === 'done' || state.status === 'cancelled'
  const activeMembers = state.members.filter((m) => m.state !== 'killed')
  const unlandedTreeMembers = pendingTrees(activeMembers)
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
    ...(controls.bridges.openCenter ? [{
      id: 'feature-center',
      label: '灵枢功能中心',
      onSelect: () => controls.bridges.openCenter?.(controls.sessionId),
    }] : []),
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

  return {
    ...controls, state,
    doneCount, inProgressCount, blockedCount, totalCount, progressPct, isFinished, activeMembers,
    unlandedCount, readyToLandCount, milestoneCount, hasScreenshots, tokenTotals, cacheHitRate,
    boostShare, hasTokenTelemetry, totalInput, budgetDisplayPct, budgetClampedPct, shadowVerify,
    effectiveTelemetryDetailsOpen, headerCacheTextClass, headerMenuItems, visibleMembers,
    coordinatorMembers, workingMembers, idleMembers, retiredMembers, coordBeeState,
  }
}
export type ActivePanel = ReturnType<typeof activePanel>
