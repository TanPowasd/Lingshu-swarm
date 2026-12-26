import { formatRuntimeChip, HiveDagView, PixelBee } from '../../ui/HiveDagView.js'
import { ScreenshotReel } from '../../ui/ScreenshotReel.js'
import { TriageInbox } from '../../ui/TriageInbox.js'
import { HandoffBriefPanel } from '../../ui/HandoffBrief.js'
import {
  LIVE_PHASE_LABEL, TASK_STATUS_LABEL, depChipClass, mapMemberToBeeState, formatTokens,
  formatRatioPct, formatUsd, focusHostComposer, copyTextToClipboard, budgetToneClass,
} from './format.js'
import { ChevronIcon, DownloadIcon, ProgressRing, TaskStateGlyph } from './components.js'
import type { ActivePanel } from './panel-model.js'

export function renderOverview(model: ActivePanel) {
  const {
    sessionId, bridges, telemetryEnabled, telemetry, pendingQuestion, setMainTab, planOpen,
    setPlanOpen, setLandTarget, busyKey, setTelemetryDetailsOpen, state, awaitingHuman, nowMs,
    taskStatusById, memberByName, mergedBoard, handleJumpSeq, handleFilterMember,
    handleAnswerQuestion, openEnvDrawer, handleExportReport, handleOpenWorkerSessionById,
    handleBoostMember, handleBoostTask, handleSteerFromHive, handleResolveApproval, doneCount,
    inProgressCount, blockedCount, totalCount, isFinished, activeMembers, hasScreenshots,
    tokenTotals, cacheHitRate, boostShare, totalInput, budgetDisplayPct, budgetClampedPct,
    shadowVerify, effectiveTelemetryDetailsOpen, coordBeeState,
  } = model

  return (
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
          {state.objective && state.objective !== state.title && <p className="sw-goal-desc">{state.objective}</p>}
        </div>
        <div className="sw-bee-tile sw-bee-tile-md sw-bee-tile-queen" aria-hidden="true">
          <PixelBee name="coordinator" isQueen state={coordBeeState} scale={2} />
        </div>
        <HandoffBriefPanel memoryEnabled={bridges.memoryEnabled} key={state.handoffId} state={state} copy={copyTextToClipboard} />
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
  )
}
