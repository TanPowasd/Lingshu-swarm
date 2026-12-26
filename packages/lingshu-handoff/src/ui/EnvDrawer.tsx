/**
 * Slide-over Compute & Environment Drawer for `dsh-swarm` (Phase D 4-Pillar Control Surface).
 *
 * Three clean Antigravity underline tabs:
 *   1. `模型路由` (`routing`) — CC Switch presets, 3-state circuit breakers, `一键测速探活`, opt-in read-only CC Switch DB import
 *   2. `异构 Agent` (`agents`) — Mira host & WSL2 CLI/ACP runtime discovery (`重新检测 Agent`)
 *   3. `执行底座` (`runtime`) — Built-in portable `pwsh 7.4` LTS, WSL2 ext4 isolated root, and live Space Load Monitor
 *
 * Strictly `import type` from `../protocol.js` (zero `zod`, zero `node:*`, zero `as any`).
 * Mount conditionally (`{open && <EnvDrawer ... />}`) so closed/SSR states render zero extra tablists or RPC calls.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type {
  AgentRuntimeInfo,
  AutoDispatchConfigSummary,
  AutoDispatchMode,
  CcSwitchImportResult,
  CircuitBreakerState,
  EnvironmentStatusReply,
  LiveTelemetryFrame,
  ProviderLedgerEntry,
  PwshEnvironmentStatus,
  RouteHealthSnapshot,
  RouteProbeResult,
  RoutingPreset,
  SwarmRpcPayloads,
  SwarmRpcReplies,
  SystemLoadSnapshot,
  WslEnvironmentStatus,
} from '../protocol.js'

export type EnvDrawerTab = 'routing' | 'agents' | 'runtime'

const DRAWER_TAB_ORDER: readonly EnvDrawerTab[] = ['routing', 'agents', 'runtime']

export type EnvDrawerRpcRequest = <
  M extends
    | 'getEnvironment'
    | 'applyRoutingPreset'
    | 'probeRoutes'
    | 'importCcSwitch'
    | 'probeAgents'
    | 'setAutoDispatchMode',
>(
  method: M,
  params: SwarmRpcPayloads[M],
  signal: AbortSignal,
) => Promise<SwarmRpcReplies[M]>

export interface EnvDrawerProps {
  readonly open: boolean
  readonly sessionId: string
  readonly request: EnvDrawerRpcRequest
  readonly liveTelemetry?: LiveTelemetryFrame | null
  readonly defaultTab?: EnvDrawerTab
  readonly onClose: () => void
  readonly onPresetApplied?: (presetId: string) => void
}

/** Local client-safe fallback matching `BUILTIN_ROUTING_PRESETS` (avoids importing runtime `zod` from `protocol.ts`). */
const FALLBACK_ROUTING_PRESETS: readonly RoutingPreset[] = [
  {
    id: 'balanced',
    name: '均衡默认',
    description: '常规切片走高效工蜂档，验收与审计自动升配 Boost，兼顾速度、质量与成本。',
    builtin: true,
    maxActiveWorkers: 4,
  },
  {
    id: 'heterogeneous',
    name: '异构全栈',
    description: '按擅长自动混编外部 CLI（UI/重构优先 Claude、算法/验收优先 Codex，未安装自动回退 DSH）。',
    builtin: true,
    roleAgents: { worker: 'dsh', verifier: 'codex', critic: 'claude' },
    maxActiveWorkers: 4,
  },
  {
    id: 'failover',
    name: '多商容灾',
    description: '高敏感 2 次失败快速熔断 + 45s 冷却探活，按优先级自动切备用线路并锁定单工蜂 KV 缓存。',
    builtin: true,
    circuitBreakerThreshold: 2,
    circuitBreakerCooldownMs: 45_000,
    maxActiveWorkers: 4,
  },
  {
    id: 'economy',
    name: '极速省钱',
    description: '工蜂采用低推理开销快速并发，仅在失败升级或关键验收时切入高配模型。',
    builtin: true,
    workerReasoningEffort: 'low',
    boostReasoningEffort: 'medium',
    maxActiveWorkers: 4,
  },
]

const CIRCUIT_LABEL: Readonly<Record<CircuitBreakerState, string>> = {
  closed: '正常',
  half_open: '半开探活',
  open: '已熔断',
}

const AUTO_DISPATCH_MODES: readonly { readonly id: AutoDispatchMode; readonly label: string }[] = [
  { id: 'off', label: '关闭' },
  { id: 'suggest', label: '智能建议' },
  { id: 'auto', label: '全自动' },
]

const AUTO_DISPATCH_MODE_LABEL: Readonly<Record<AutoDispatchMode, string>> = {
  off: '关闭',
  suggest: '智能建议',
  auto: '全自动',
}

const DEFAULT_AUTO_DISPATCH_SUMMARY: AutoDispatchConfigSummary = {
  mode: 'suggest',
  threshold: 60,
  escalationEnabled: true,
  escalationContextTokens: 60_000,
  escalationTestFailures: 2,
}

function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0'
  if (amount < 0.01) return `$${amount.toFixed(4)}`
  return `$${amount.toFixed(2)}`
}

function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0'
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`
  return String(Math.round(count))
}

function formatPressureLabel(load: SystemLoadSnapshot): string {
  if (load.throttled || load.pressure === 'critical') return '高负载背压'
  if (load.pressure === 'high') return '负载偏高'
  if (load.pressure === 'elevated') return '适中'
  return '充裕'
}

function resolveDefaultRuntimeSummary(env: EnvironmentStatusReply): {
  readonly label: string
  readonly modeTag: string
  readonly badgeClass: string
  readonly hint: string
} {
  const configured = env.defaultAgentEnv ?? 'auto'
  const effective = env.effectiveDefaultEnv ?? (
    env.wsl.available && env.wsl.isolatedEnvReady && configured !== 'host' ? 'wsl' : 'host'
  )
  if (effective === 'wsl') {
    const isAuto = configured === 'auto'
    return {
      label: isAuto ? '默认底座：WSL2 ext4（自动优先）' : '默认底座：WSL2 ext4（固定）',
      modeTag: isAuto ? '自动优先' : '强制 WSL2',
      badgeClass: 'sw-pill sw-pill-ok',
      hint: '新工蜂默认运行在 WSL2 ext4 隔离工作树内；不可用或涉及宿主专属命令时自动回退宿主机。',
    }
  }
  const hostName = env.wsl.platform === 'win32' || env.pwsh.available ? '宿主机 pwsh 7' : '宿主机'
  const isFallback = configured !== 'host'
  return {
    label: `默认底座：${hostName}`,
    modeTag: configured === 'host' ? '手动固定' : '自动回退',
    badgeClass: isFallback ? 'sw-pill sw-pill-warn' : 'sw-pill',
    hint: configured === 'host'
      ? '已配置为固定使用宿主机执行层；设 defaultAgentEnv 为 auto 可开启 WSL2 ext4 自动优先。'
      : 'WSL2 ext4 隔离底座当前未就绪，已自动回退至宿主机执行层。',
  }
}

export function EnvDrawer({
  open,
  sessionId,
  request,
  liveTelemetry = null,
  defaultTab = 'routing',
  onClose,
  onPresetApplied,
}: EnvDrawerProps) {
  const [tab, setTab] = useState<EnvDrawerTab>(defaultTab)
  const [env, setEnv] = useState<EnvironmentStatusReply | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [error, setError] = useState<string>('')
  const [notice, setNotice] = useState<string>('')
  const [probeResults, setProbeResults] = useState<readonly RouteProbeResult[]>([])
  const [ccPreview, setCcPreview] = useState<CcSwitchImportResult | null>(null)
  const [selectedCcIds, setSelectedCcIds] = useState<ReadonlySet<string>>(() => new Set())

  const mountedRef = useRef<boolean>(true)
  const acRef = useRef<AbortController | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      acRef.current?.abort()
    }
  }, [])

  const loadEnvironment = useCallback(async (refresh = false) => {
    acRef.current?.abort()
    const ac = new AbortController()
    acRef.current = ac
    setLoading(true)
    setError('')
    try {
      const reply = await request('getEnvironment', { sessionId: sessionId || undefined, refresh }, ac.signal)
      if (!mountedRef.current || ac.signal.aborted) return
      setEnv(reply)
    } catch (err) {
      if (!mountedRef.current || ac.signal.aborted) return
      setError(err instanceof Error ? err.message : '读取算力与环境状态失败。')
    } finally {
      if (mountedRef.current && !ac.signal.aborted) setLoading(false)
    }
  }, [request, sessionId])

  useEffect(() => {
    if (!open) return undefined
    setTab(defaultTab)
    void loadEnvironment(false)
    return undefined
  }, [open, defaultTab, loadEnvironment])

  useEffect(() => {
    if (!open || typeof window === 'undefined') return undefined
    const onKeyDown = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === 'Escape' && !ev.defaultPrevented) {
        ev.preventDefault()
        ev.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const handleTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = DRAWER_TAB_ORDER.indexOf(tab)
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % DRAWER_TAB_ORDER.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + DRAWER_TAB_ORDER.length) % DRAWER_TAB_ORDER.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = DRAWER_TAB_ORDER.length - 1
    if (nextIdx >= 0) {
      e.preventDefault()
      setTab(DRAWER_TAB_ORDER[nextIdx])
    }
  }

  const handleApplyPreset = async (presetId: string) => {
    const ac = new AbortController()
    setBusyAction(`preset-${presetId}`)
    setError('')
    setNotice('')
    try {
      const reply = await request('applyRoutingPreset', { sessionId: sessionId || undefined, presetId, persist: true }, ac.signal)
      if (!mountedRef.current) return
      if (reply.ok) {
        setEnv((prev) => (prev ? { ...prev, activePreset: reply.activePreset } : prev))
        setNotice(`已切换预设：${reply.applied.name}${reply.persisted ? '（已热写入配置）' : '（当前会话生效）'}${reply.warning ? ` · ${reply.warning}` : ''}`)
        onPresetApplied?.(reply.activePreset)
      } else {
        setError(reply.warning || '切换预设失败。')
      }
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : '切换预设失败。')
    } finally {
      if (mountedRef.current) setBusyAction(null)
    }
  }

  const handleProbeRoutes = async () => {
    const ac = new AbortController()
    setBusyAction('probe-routes')
    setError('')
    setNotice('')
    try {
      const reply = await request('probeRoutes', { sessionId: sessionId || undefined }, ac.signal)
      if (!mountedRef.current) return
      setProbeResults(reply.results)
      setEnv((prev) => (prev ? { ...prev, routeHealth: reply.routeHealth } : prev))
      const okCount = reply.results.filter((r) => r.ok).length
      setNotice(`已完成 ${reply.results.length} 条线路探活（${okCount} 条正常）。`)
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : '线路探活失败。')
    } finally {
      if (mountedRef.current) setBusyAction(null)
    }
  }

  const handlePreviewCcSwitch = async () => {
    const ac = new AbortController()
    setBusyAction('cc-preview')
    setError('')
    setNotice('')
    try {
      const reply = await request('importCcSwitch', { sessionId: sessionId || undefined, dryRun: true }, ac.signal)
      if (!mountedRef.current) return
      setCcPreview(reply)
      if (!reply.found) {
        setNotice('本机未检测到 ~/.cc-switch/cc-switch.db（零静默扫描，可手动指定路径）。')
      } else {
        const preselected = new Set(reply.candidates.filter((c) => c.enabled !== false).map((c) => c.id))
        setSelectedCcIds(preselected)
        setNotice(`只读扫描发现 ${reply.candidates.length} 个候选供应商（密钥已脱敏）。`)
      }
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : '读取 CC Switch 数据库失败。')
    } finally {
      if (mountedRef.current) setBusyAction(null)
    }
  }

  const handleConfirmCcImport = async () => {
    const ids = Array.from(selectedCcIds)
    if (ids.length === 0) return
    const ac = new AbortController()
    setBusyAction('cc-import')
    setError('')
    setNotice('')
    try {
      const reply = await request('importCcSwitch', { sessionId: sessionId || undefined, dryRun: false, selectedIds: ids }, ac.signal)
      if (!mountedRef.current) return
      setCcPreview(reply)
      if (reply.ok) {
        setNotice(`已导入 ${reply.importedIds.length} 个供应商${reply.skippedIds.length > 0 ? `，跳过 ${reply.skippedIds.length} 个` : ''}。`)
        void loadEnvironment(true)
      } else {
        setError(reply.error || '导入 CC Switch 供应商失败。')
      }
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : '导入 CC Switch 供应商失败。')
    } finally {
      if (mountedRef.current) setBusyAction(null)
    }
  }

  const handleProbeAgents = async () => {
    const ac = new AbortController()
    setBusyAction('probe-agents')
    setError('')
    setNotice('')
    try {
      const reply = await request('probeAgents', { sessionId: sessionId || undefined, includeWsl: true, forceRefresh: true }, ac.signal)
      if (!mountedRef.current) return
      setEnv((prev) =>
        prev
          ? { ...prev, agents: reply.agents, wsl: reply.wsl, pwsh: reply.pwsh }
          : {
              ok: true,
              activePreset: 'balanced',
              routingPresets: FALLBACK_ROUTING_PRESETS,
              routeHealth: [],
              providerLedger: [],
              agents: reply.agents,
              wsl: reply.wsl,
              pwsh: reply.pwsh,
              systemLoad: liveTelemetry?.systemLoad ?? null,
              modelAllowlist: [],
              externalAgentsEnabled: true,
            },
      )
      const readyCount = reply.agents.filter((a) => a.available).length
      setNotice(`已完成环境检测：${readyCount}/${reply.agents.length} 个执行体就绪。`)
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : '检测外部 Agent 失败。')
    } finally {
      if (mountedRef.current) setBusyAction(null)
    }
  }

  const handleSetAutoDispatch = async (nextMode: AutoDispatchMode, nextEscalationEnabled: boolean) => {
    const current = env?.autoDispatch ?? DEFAULT_AUTO_DISPATCH_SUMMARY
    const ac = new AbortController()
    setBusyAction('auto-dispatch')
    setError('')
    setNotice('')
    try {
      const reply = await request(
        'setAutoDispatchMode',
        {
          sessionId: sessionId || undefined,
          mode: nextMode,
          threshold: current.threshold,
          escalationEnabled: nextEscalationEnabled,
          escalationContextTokens: current.escalationContextTokens,
          escalationTestFailures: current.escalationTestFailures,
          persist: true,
        },
        ac.signal,
      )
      if (!mountedRef.current) return
      if (reply.ok) {
        setEnv((prev) => (prev ? { ...prev, autoDispatch: reply.autoDispatch } : prev))
        const escText = reply.autoDispatch.escalationEnabled ? '动态升级已开启' : '动态升级已关闭'
        setNotice(
          `自动调度已切换为「${AUTO_DISPATCH_MODE_LABEL[reply.autoDispatch.mode]}」· ${escText}`
          + `${reply.persisted ? '（已热写入配置）' : '（当前会话生效）'}`
          + `${reply.warning ? ` · ${reply.warning}` : ''}`,
        )
      } else {
        setError(reply.warning || '更新自动调度设置失败。')
      }
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : '更新自动调度设置失败。')
    } finally {
      if (mountedRef.current) setBusyAction(null)
    }
  }

  const presets: readonly RoutingPreset[] = env?.routingPresets && env.routingPresets.length > 0
    ? env.routingPresets
    : FALLBACK_ROUTING_PRESETS
  const activePresetId = env?.activePreset ?? 'balanced'
  const routeHealth: readonly RouteHealthSnapshot[] =
    (liveTelemetry?.routeHealth && liveTelemetry.routeHealth.length > 0)
      ? liveTelemetry.routeHealth
      : (env?.routeHealth ?? [])
  const providerLedger: readonly ProviderLedgerEntry[] =
    (liveTelemetry?.providerLedger && liveTelemetry.providerLedger.length > 0)
      ? liveTelemetry.providerLedger
      : (env?.providerLedger ?? [])
  const agents: readonly AgentRuntimeInfo[] = env?.agents ?? []
  const pwsh: PwshEnvironmentStatus | undefined = env?.pwsh
  const wsl: WslEnvironmentStatus | undefined = env?.wsl
  const systemLoad: SystemLoadSnapshot | null = liveTelemetry?.systemLoad ?? env?.systemLoad ?? null
  const defaultRuntime = env ? resolveDefaultRuntimeSummary(env) : null
  const autoDispatch: AutoDispatchConfigSummary = env?.autoDispatch ?? DEFAULT_AUTO_DISPATCH_SUMMARY
  const escalationCtxK = Math.max(1, Math.round(autoDispatch.escalationContextTokens / 1000))
  const autoDispatchSummaryLine = autoDispatch.mode === 'off'
    ? '已关闭自动建议 · 本地零 Token < 5ms'
    : autoDispatch.mode === 'auto'
      ? `评分 ≥ ${Math.max(autoDispatch.threshold + 10, 70)} 自动拉起 · 本地零 Token < 5ms`
      : `评分 ≥ ${autoDispatch.threshold} 触发 · 本地零 Token < 5ms`

  return (
    <div
      className="sw-drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <aside className="sw-drawer" role="dialog" aria-modal="true" aria-label="算力与环境">
        <div className="sw-drawer-head">
          <strong className="sw-drawer-title">算力与环境</strong>
          <div className="sw-drawer-head-actions">
            <button
              type="button"
              className="sw-btn-outline"
              disabled={loading || busyAction !== null}
              onClick={() => void loadEnvironment(true)}
            >
              {loading ? '刷新中…' : '刷新'}
            </button>
            <button type="button" className="sw-btn-outline" onClick={onClose} aria-label="关闭算力与环境抽屉">
              关闭
            </button>
          </div>
        </div>

        <div className="sw-drawer-tabs" role="tablist" aria-label="算力与环境分区" onKeyDown={handleTabKeyDown}>
          <button
            type="button"
            role="tab"
            className="sw-drawer-tab"
            aria-selected={tab === 'routing'}
            tabIndex={tab === 'routing' ? 0 : -1}
            onClick={() => setTab('routing')}
          >
            模型路由
          </button>
          <button
            type="button"
            role="tab"
            className="sw-drawer-tab"
            aria-selected={tab === 'agents'}
            tabIndex={tab === 'agents' ? 0 : -1}
            onClick={() => setTab('agents')}
          >
            异构 Agent
          </button>
          <button
            type="button"
            role="tab"
            className="sw-drawer-tab"
            aria-selected={tab === 'runtime'}
            tabIndex={tab === 'runtime' ? 0 : -1}
            onClick={() => setTab('runtime')}
          >
            执行底座
          </button>
        </div>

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

        <div className="sw-drawer-body">
          {/* TAB 1: 模型路由 (CC Switch) */}
          {tab === 'routing' && (
            <>
              <div className="sw-drawer-card">
                <div className="sw-drawer-card-head">
                  <strong>路由预设</strong>
                  <span className="sw-stat-label">零重启热切</span>
                </div>
                <div className="sw-drawer-preset-grid">
                  {presets.map((preset) => {
                    const isActive = preset.id === activePresetId
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`sw-drawer-preset${isActive ? ' sw-drawer-preset-active' : ''}`}
                        aria-pressed={isActive}
                        disabled={busyAction !== null}
                        onClick={() => void handleApplyPreset(preset.id)}
                      >
                        <div className="sw-drawer-preset-top">
                          <span>{preset.name}</span>
                          {isActive && <span className="sw-pill sw-pill-ok">当前</span>}
                        </div>
                        <span className="sw-drawer-preset-desc">{preset.description}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="sw-drawer-card">
                <div className="sw-drawer-card-head">
                  <strong>线路熔断健康</strong>
                  <div className="sw-drawer-inline-actions">
                    <button
                      type="button"
                      className="sw-btn-outline"
                      disabled={busyAction !== null}
                      onClick={() => void handleProbeRoutes()}
                    >
                      {busyAction === 'probe-routes' ? '测速中…' : '一键测速探活'}
                    </button>
                    <button
                      type="button"
                      className="sw-btn-outline"
                      disabled={busyAction !== null}
                      onClick={() => void handlePreviewCcSwitch()}
                    >
                      {busyAction === 'cc-preview' ? '读取中…' : '只读导入 CC Switch'}
                    </button>
                  </div>
                </div>

                {routeHealth.length === 0 ? (
                  <span className="sw-stat-label">暂无线路采样记录，点击「一键测速探活」检测连通性与 TTFT。</span>
                ) : (
                  <div className="sw-drawer-list">
                    {routeHealth.map((route) => {
                      const probe = probeResults.find((p) => p.routeKey === route.routeKey)
                      return (
                        <div key={route.routeKey} className="sw-drawer-row">
                          <span className={`sw-circuit-dot sw-circuit-dot-${route.state}`} aria-hidden="true" />
                          <div className="sw-drawer-row-main">
                            <span className="sw-drawer-mono">{route.provider}/{route.model}</span>
                            <span className="sw-drawer-row-sub">
                              {CIRCUIT_LABEL[route.state]}
                              {` · 成功率 ${Math.round(route.successRate * 100)}%`}
                              {route.avgTtftMs !== null ? ` · TTFT ${Math.round(route.avgTtftMs)}ms` : ''}
                              {route.avgTokensPerSec !== null ? ` · ${Math.round(route.avgTokensPerSec)} tok/s` : ''}
                              {probe && probe.latencyMs !== null ? ` · 探活 ${Math.round(probe.latencyMs)}ms` : ''}
                            </span>
                            {route.lastError && <span className="sw-drawer-row-err">{route.lastError}</span>}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {ccPreview && ccPreview.candidates.length > 0 && (
                  <div className="sw-cc-preview">
                    <div className="sw-drawer-card-head">
                      <span className="sw-stat-label">CC Switch 候选（{ccPreview.dbPath}，密钥已脱敏）</span>
                      <button
                        type="button"
                        className="sw-btn-primary"
                        disabled={selectedCcIds.size === 0 || busyAction !== null}
                        onClick={() => void handleConfirmCcImport()}
                      >
                        {busyAction === 'cc-import' ? '导入中…' : `确认导入 (${selectedCcIds.size})`}
                      </button>
                    </div>
                    <div className="sw-drawer-list">
                      {ccPreview.candidates.map((cand) => {
                        const checked = selectedCcIds.has(cand.id)
                        return (
                          <label key={cand.id} className="sw-drawer-check-row">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedCcIds((prev) => {
                                  const next = new Set(prev)
                                  if (e.target.checked) next.add(cand.id)
                                  else next.delete(cand.id)
                                  return next
                                })
                              }}
                            />
                            <div className="sw-drawer-row-main">
                              <span>
                                <strong>{cand.name}</strong>
                                <span className="sw-drawer-row-sub"> · {cand.protocol} · {cand.hasApiKey ? (cand.apiKeyMasked || '已配置密钥') : '无密钥'}</span>
                              </span>
                              {cand.models.length > 0 && (
                                <span className="sw-drawer-mono">{cand.models.slice(0, 3).join(', ')}</span>
                              )}
                            </div>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              {providerLedger.length > 0 && (
                <div className="sw-drawer-card">
                  <strong>分供应商账本</strong>
                  <div className="sw-drawer-list">
                    {providerLedger.map((entry) => (
                      <div key={entry.routeKey} className="sw-drawer-row">
                        <div className="sw-drawer-row-main">
                          <span className="sw-drawer-mono">{entry.provider}/{entry.model}</span>
                          <span className="sw-drawer-row-sub">
                            {entry.requests} 请求 · 输入 {formatTokens(entry.inputTokens + entry.cachedInputTokens)} · 输出 {formatTokens(entry.outputTokens)}
                          </span>
                        </div>
                        <span className="sw-drawer-mono">{formatUsd(entry.estimatedCostUsd)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 2: 异构 Agent (Mira) */}
          {tab === 'agents' && (
            <div className="sw-drawer-card">
              <div className="sw-drawer-card-head">
                <strong>外部与原生执行体</strong>
                <button
                  type="button"
                  className="sw-btn-outline"
                  disabled={busyAction !== null}
                  onClick={() => void handleProbeAgents()}
                >
                  {busyAction === 'probe-agents' ? '检测中…' : '重新检测 Agent'}
                </button>
              </div>
              {agents.length === 0 ? (
                <span className="sw-stat-label">尚未探测外部 Agent，点击「重新检测 Agent」扫描 Windows 与 WSL2。</span>
              ) : (
                <div className="sw-drawer-list">
                  {agents.map((agent) => (
                    <div key={agent.id} className="sw-drawer-row">
                      <span
                        className={`sw-circuit-dot ${agent.available ? 'sw-circuit-dot-closed' : 'sw-circuit-dot-open'}`}
                        aria-hidden="true"
                      />
                      <div className="sw-drawer-row-main">
                        <div className="sw-drawer-row-title">
                          <strong>{agent.displayName}</strong>
                          <span className={agent.env === 'wsl' ? 'sw-runtime-chip sw-runtime-chip-wsl' : 'sw-runtime-chip'}>
                            {agent.env === 'wsl' ? 'WSL2 ext4' : agent.id}
                          </span>
                          {agent.version && <span className="sw-drawer-mono">{agent.version}</span>}
                        </div>
                        {agent.strengths && <span className="sw-drawer-row-sub">{agent.strengths}</span>}
                        <div className="sw-drawer-caps">
                          <span className={agent.available ? 'sw-pill sw-pill-ok' : 'sw-pill'}>
                            {agent.available ? '就绪' : '未安装'}
                          </span>
                          {agent.supportsResume && <span className="sw-pill">可续接</span>}
                          {agent.supportsReadOnly && <span className="sw-pill">只读隔离</span>}
                          {agent.supportsStreaming && <span className="sw-pill">流式遥测</span>}
                        </div>
                        {agent.error && <span className="sw-drawer-row-err">{agent.error}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: 执行底座 (Default Runtime + PWSH7 + WSL2 ext4 + Space Load Monitor) */}
          {tab === 'runtime' && (
            <>
              <div className="sw-drawer-card sw-drawer-card-runtime">
                <div className="sw-drawer-card-head">
                  <strong>当前生效默认底座</strong>
                  {defaultRuntime && (
                    <span className={defaultRuntime.badgeClass}>{defaultRuntime.modeTag}</span>
                  )}
                </div>
                {!defaultRuntime ? (
                  <span className="sw-stat-label">正在获取默认执行底座状态…</span>
                ) : (
                  <div className="sw-drawer-kv">
                    <span className="sw-drawer-default-line">{defaultRuntime.label}</span>
                    <span className="sw-drawer-row-sub">{defaultRuntime.hint}</span>
                  </div>
                )}
              </div>

              <div className="sw-drawer-card sw-drawer-card-autodispatch">
                <div className="sw-drawer-card-head">
                  <strong>自动调度</strong>
                  <span
                    className={
                      autoDispatch.mode === 'auto'
                        ? 'sw-pill sw-pill-ok'
                        : autoDispatch.mode === 'suggest'
                          ? 'sw-pill sw-pill-warn'
                          : 'sw-pill'
                    }
                  >
                    {AUTO_DISPATCH_MODE_LABEL[autoDispatch.mode]}
                  </span>
                </div>
                <div className="sw-seg-pills" role="group" aria-label="自动调度模式">
                  {AUTO_DISPATCH_MODES.map((opt) => {
                    const isActive = autoDispatch.mode === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`sw-seg-pill${isActive ? ' sw-seg-pill-active' : ''}`}
                        aria-pressed={isActive}
                        disabled={loading || busyAction !== null}
                        onClick={() => void handleSetAutoDispatch(opt.id, autoDispatch.escalationEnabled)}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
                <label className="sw-drawer-toggle-row">
                  <input
                    type="checkbox"
                    checked={autoDispatch.escalationEnabled}
                    disabled={loading || busyAction !== null}
                    onChange={(e) => void handleSetAutoDispatch(autoDispatch.mode, e.target.checked)}
                  />
                  <span className="sw-drawer-toggle-label">运行中动态升级</span>
                  <span className="sw-drawer-row-sub">
                    （&gt;{escalationCtxK}k tok 或测试连挂 ≥{autoDispatch.escalationTestFailures} 次自动提示切 Swarm）
                  </span>
                </label>
                <span className="sw-drawer-row-sub">{autoDispatchSummaryLine}</span>
              </div>

              <div className="sw-drawer-card">
                <div className="sw-drawer-card-head">
                  <strong>PowerShell 7 执行层</strong>
                  <span className={pwsh?.available ? 'sw-pill sw-pill-ok' : 'sw-pill sw-pill-warn'}>
                    {pwsh?.available ? '就绪' : '未检测到'}
                  </span>
                </div>
                {!pwsh ? (
                  <span className="sw-stat-label">正在获取 PowerShell 环境信息…</span>
                ) : (
                  <div className="sw-drawer-kv">
                    {pwsh.version && <span>版本：{pwsh.version}</span>}
                    <span>验证引擎：{pwsh.shadowEngine}</span>
                    {pwsh.path && <span className="sw-drawer-mono">{pwsh.path}</span>}
                    <div className="sw-drawer-caps">
                      {pwsh.bundled && <span className="sw-pill sw-pill-ok">内置便携</span>}
                      {pwsh.utf8Locked && <span className="sw-pill">UTF-8 无 BOM</span>}
                      {pwsh.fallbackBlocked && <span className="sw-pill">禁用 5.1 回退</span>}
                    </div>
                    {pwsh.setupHint && <span className="sw-drawer-row-sub">{pwsh.setupHint}</span>}
                    {pwsh.error && <span className="sw-drawer-row-err">{pwsh.error}</span>}
                  </div>
                )}
              </div>

              <div className="sw-drawer-card">
                <div className="sw-drawer-card-head">
                  <strong>WSL2 ext4 隔离底座</strong>
                  <span className={wsl?.available && wsl.isolatedEnvReady ? 'sw-pill sw-pill-ok' : wsl?.available ? 'sw-pill sw-pill-warn' : 'sw-pill'}>
                    {wsl?.available && wsl.isolatedEnvReady ? '就绪' : wsl?.available ? '待初始化' : '未启用'}
                  </span>
                </div>
                {!wsl ? (
                  <span className="sw-stat-label">正在获取 WSL2 环境信息…</span>
                ) : (
                  <div className="sw-drawer-kv">
                    <span>平台：{wsl.platform}{wsl.inWsl ? ' (WSL)' : ''}</span>
                    {wsl.distro && <span>发行版：{wsl.distro}</span>}
                    {wsl.nodeVersion && <span>隔离 Node：{wsl.nodeVersion}</span>}
                    {wsl.gitVersion && <span>Git：{wsl.gitVersion}</span>}
                    {wsl.cleanRoot && <span className="sw-drawer-mono">{wsl.cleanRoot}</span>}
                    {wsl.setupHint && <span className="sw-drawer-row-sub">{wsl.setupHint}</span>}
                    {wsl.error && <span className="sw-drawer-row-err">{wsl.error}</span>}
                  </div>
                )}
              </div>

              <div className="sw-drawer-card">
                <div className="sw-drawer-card-head">
                  <strong>本机负载与背压</strong>
                  {systemLoad && (
                    <span className={systemLoad.throttled ? 'sw-pill sw-pill-warn' : 'sw-pill sw-pill-ok'}>
                      {formatPressureLabel(systemLoad)}
                    </span>
                  )}
                </div>
                {!systemLoad ? (
                  <span className="sw-stat-label">暂无实时负载采样（蜂群活跃期间自动推送）。</span>
                ) : (
                  <div className="sw-drawer-kv">
                    <span>CPU 占用：{Math.round(systemLoad.cpuPercent)}%</span>
                    <span>可用内存：{Math.round(systemLoad.freeMemMb)} / {Math.round(systemLoad.totalMemMb)} MiB（已用 {Math.round(systemLoad.memUsedPercent)}%）</span>
                    <span>进程 RSS：{Math.round(systemLoad.rssMb)} MiB</span>
                    <span>并发建议：{systemLoad.activeWorkers} / {systemLoad.recommendedMaxWorkers}（配置上限 {systemLoad.configuredMaxWorkers}）</span>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  )
}
