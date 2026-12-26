import { EnvDrawer } from '../../ui/EnvDrawer.js'
import { TriageInbox } from '../../ui/TriageInbox.js'
import { LAUNCHPAD_PRESETS, focusHostComposer, copyTextToClipboard } from './format.js'
import { RefreshIcon, OnboardHiveIllustration } from './components.js'
import type { PanelControls } from './panel-actions.js'

export function renderLaunchpad(model: PanelControls) {
  const {
    sessionId, bridges, telemetry, pendingQuestion, setLandTarget, busyKey, error,
    setError, notice, setNotice, envDrawerOpen, setEnvDrawerOpen, envDrawerTab, launchMode,
    setLaunchMode, launchGoal, setLaunchGoal, mountedRef, launchGoalRef, nowMs,
    handlePanelKeyDown, envDrawerRequest, refreshState, handleAnswerQuestion, openEnvDrawer,
    handleResolveApproval, activePreset, launchCommand, handleLaunchPrefill,
  } = model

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
