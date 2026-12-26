import {
  HANDOFF_STATUS_LABEL, MODE_LABEL, statusDotClass, formatTokens, formatRatioPct, formatUsd,
  focusHostComposer,
} from './format.js'
import {
  DownloadIcon, ShadowVerifyStrip, AttentionBanner, OverflowMenu,
} from './components.js'
import type { ActivePanel } from './panel-model.js'

export function renderHeader(model: ActivePanel) {
  const {
    sessionId, bridges, setFallbackState, telemetry, mainTab, setMainTab, busyKey, error,
    setError, notice, setNotice, openMenuKey, setOpenMenuKey, setTelemetryDetailsOpen,
    confirmCancelOpen, setConfirmCancelOpen, state, awaitingHuman, nowMs, callRpc,
    handleMainTabKeyDown, openEnvDrawer, handleExportReport, handleResolveApproval,
    handleConfirmCancel, doneCount, totalCount, progressPct, isFinished, unlandedCount,
    readyToLandCount, tokenTotals, cacheHitRate, boostShare, hasTokenTelemetry, totalInput,
    budgetDisplayPct, shadowVerify, headerCacheTextClass, headerMenuItems,
  } = model

  return (
    <>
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
    </>
  )
}
