import type { BoardMessage, LandResult, RosterMember } from '../../protocol.js'
import type { EnvDrawerTab } from '../../ui/EnvDrawer.js'
import {
  type LaunchpadPreset, LAUNCHPAD_PRESETS, sanitizeFilename, prefillHostComposer,
  copyTextToClipboard, downloadMarkdownFile,
} from './format.js'
import type { PanelState } from './panel-state.js'

export function panelActions(session: PanelState) {
  const {
    sessionId, bridges, setFallbackState, setResolvedQuestionId, setMainTab, setOlderPosts,
    setHasMoreOlder, setFilterTab, setMemberFilter, setBoardQuery, setHighlightSeq, draft,
    setDraft, setBusyKey, setError, setNotice, setEnvDrawerOpen, setEnvDrawerTab, activeChannel,
    launchMode, launchGoal, setConfirmCancelOpen, setConfirmKillMember, setOpenActivityMembers,
    setSteerMember, setSteerDraft, setRejectMember, rejectReason, setRejectReason,
    rejectForceBoost, setRejectForceBoost, setSwitchModelMember, switchModelInput,
    setSwitchModelInput, switchProviderInput, setSwitchProviderInput, setRelayMember,
    relayTargetAgent, relayNote, setRelayNote, mountedRef, draftRef, msgRefs,
    activeControllersRef, jumpTimersRef, clearJumpTimers, state, callRpc, refreshState,
    silentRefreshFallback, mergedBoard, hasNonMainChannels,
  } = session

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
  return {
    ...session,
    handleLoadOlder, handleJumpSeq, handleFilterMember, handleInsertMention, handleSendHuman,
    handleAnswerQuestion, handleSwitchModelSubmit, handleRelaySubmit, openEnvDrawer,
    handleExportReport, handleOpenWorkerSessionById, handleBoostMember, handleBoostTask,
    handleLanded, handleRollbackLand, handleSteerSubmit, handleSteerFromHive,
    handleRejectRetrySubmit, handleResolveApproval, handleToggleActivityDrawer,
    handleConfirmKillMember, handleConfirmCancel, activePreset, launchCommand,
    handleLaunchPrefill,
  }
}
export type PanelControls = ReturnType<typeof panelActions>
