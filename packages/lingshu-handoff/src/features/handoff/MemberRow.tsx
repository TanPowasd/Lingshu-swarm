import type { LiveWorkerTelemetry, RosterMember } from '../../protocol.js'
import { formatRuntimeChip, getBeeTileStyle, PixelBee } from '../../ui/HiveDagView.js'
import {
  RELAY_AGENT_OPTIONS, ROLE_LABEL, MEMBER_STATE_LABEL, LIVE_PHASE_LABEL, rolePillClass,
  mapMemberToBeeState, formatTokens, formatElapsed, formatDurationMs, shortenPath,
  summarizeLine, resolveLatestLandEntry,
} from './format.js'
import { ActivityPulseIcon, type OverflowMenuItem, OverflowMenu } from './components.js'
import type { ActivePanel } from './panel-model.js'

export function renderMember(model: ActivePanel, member: RosterMember) {
  const {
    telemetry, setLandTarget, busyKey, openMenuKey, setOpenMenuKey, confirmKillMember,
    setConfirmKillMember, openActivityMembers, steerMember, setSteerMember, steerDraft,
    setSteerDraft, rejectMember, setRejectMember, rejectReason, setRejectReason, rejectForceBoost,
    setRejectForceBoost, switchModelMember, setSwitchModelMember, switchModelInput,
    setSwitchModelInput, switchProviderInput, setSwitchProviderInput, relayMember, setRelayMember,
    relayTargetAgent, setRelayTargetAgent, relayNote, setRelayNote, state, nowMs,
    latestMsgByAuthor, handleJumpSeq, handleSwitchModelSubmit, handleRelaySubmit,
    handleExportReport, handleOpenWorkerSessionById, handleBoostMember, handleRollbackLand,
    handleSteerSubmit, handleRejectRetrySubmit, handleToggleActivityDrawer,
    handleConfirmKillMember,
  } = model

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
              {member.treeOwner ? `沿用 @${member.treeOwner} 的工作树` : member.workspaceMode === 'tree' ? 'Git 工作树' : '共享工作区'}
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
          <p className="sw-brief-hint">
            新成员会收到任务简报和改动差异，接手未完成任务。{member.role === 'worker' && '接力时会暂停原执行者的写入。'}
          </p>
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
