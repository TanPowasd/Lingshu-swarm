import { HiveDagView } from '../../ui/HiveDagView.js'
import { LandDiffModal } from '../../ui/LandDiffModal.js'
import { EnvDrawer } from '../../ui/EnvDrawer.js'
import type { ClientBridges } from './telemetry.js'
import type { MainTab } from './format.js'
import { SendIcon } from './components.js'
import { usePanelState } from './panel-state.js'
import { panelActions } from './panel-actions.js'
import { activePanel } from './panel-model.js'
import { renderLaunchpad } from './Launchpad.js'
import { renderHeader } from './Header.js'
import { renderOverview } from './Overview.js'
import { renderBoard } from './Board.js'
import { renderMembers } from './Members.js'

export function SwarmPanel({
  sessionId,
  bridges,
  defaultTab = 'overview',
}: {
  readonly sessionId: string
  readonly bridges: ClientBridges
  readonly defaultTab?: MainTab
}) {
  const controls = panelActions(usePanelState({ sessionId, bridges, defaultTab }))
  if (!controls.state || controls.state.status === 'idle') return renderLaunchpad(controls)
  const model = activePanel(controls, controls.state)
  const {
    telemetry, mainTab, landTarget, setLandTarget, draft, setDraft, busyKey,
    setNotice, envDrawerOpen, setEnvDrawerOpen, envDrawerTab, draftRef, state, handlePanelKeyDown,
    landDiffRequest, envDrawerRequest, mergedBoard, handleJumpSeq, handleFilterMember,
    handleInsertMention, handleSendHuman, handleOpenWorkerSessionById, handleBoostMember,
    handleBoostTask, handleLanded, handleSteerFromHive, isFinished, activeMembers, shadowVerify,
  } = model

  return (
    <div className="sw-panel sw-scope" onKeyDown={handlePanelKeyDown}>
      {renderHeader(model)}
      <div className="sw-body">
        {mainTab === 'overview' && renderOverview(model)}
        {mainTab === 'board' && renderBoard(model)}
        {mainTab === 'members' && renderMembers(model)}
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
