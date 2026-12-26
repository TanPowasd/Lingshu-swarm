import {
  useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent,
} from 'react'
import type {
  AwaitingHumanState, BoardMessage, HandoffMode, RosterMember, SwarmRpcMethod, SwarmRpcPayloads,
  SwarmRpcReplies, SwarmStateView, SwarmSummaryView, TaskStatus,
} from '../../protocol.js'
import type { LandDiffRpcRequest } from '../../ui/LandDiffModal.js'
import type { EnvDrawerRpcRequest, EnvDrawerTab } from '../../ui/EnvDrawer.js'
import {
  type ClientBridges, useSessionProjection, resolveApprovalExpiresAtMs, useLiveTelemetry,
  useNowTick,
} from './telemetry.js'
import {
  PROJECTION_KEY, SUMMARY_PROJECTION_KEY, type MainTab, type BoardFilterTab, MAIN_TAB_ORDER,
  FILTER_TAB_ORDER, isEditableElement,
} from './format.js'

export function usePanelState({
  sessionId,
  bridges,
  defaultTab = 'overview',
}: {
  readonly sessionId: string
  readonly bridges: ClientBridges
  readonly defaultTab?: MainTab
}) {
  const projected = useSessionProjection<SwarmStateView>(bridges, sessionId, PROJECTION_KEY)
  const summaryProjected = useSessionProjection<SwarmSummaryView>(bridges, sessionId, SUMMARY_PROJECTION_KEY)
  const [fallbackState, setFallbackState] = useState<SwarmStateView | null>(null)
  const telemetryEnabled = Boolean(sessionId)
  const telemetry = useLiveTelemetry(bridges, sessionId, telemetryEnabled)
  const [resolvedQuestionId, setResolvedQuestionId] = useState<string | null>(null)
  const rawPendingQuestion = telemetry?.pendingQuestion ?? null
  const pendingQuestion = rawPendingQuestion && rawPendingQuestion.id !== resolvedQuestionId
    ? rawPendingQuestion
    : null

  const [mainTab, setMainTab] = useState<MainTab>(defaultTab)
  const [olderPosts, setOlderPosts] = useState<readonly BoardMessage[]>([])
  const [hasMoreOlder, setHasMoreOlder] = useState<boolean>(false)
  const [planOpen, setPlanOpen] = useState<boolean>(true)
  const [filterTab, setFilterTab] = useState<BoardFilterTab>('all')
  const [memberFilter, setMemberFilter] = useState<string>('')
  const [boardQuery, setBoardQuery] = useState<string>('')
  const [memberQuery, setMemberQuery] = useState<string>('')
  const [showRetired, setShowRetired] = useState<boolean>(false)
  const [expandedMsgs, setExpandedMsgs] = useState<ReadonlySet<number>>(() => new Set())
  const [highlightSeq, setHighlightSeq] = useState<number | null>(null)
  const [landTarget, setLandTarget] = useState<RosterMember | null>(null)
  const [draft, setDraft] = useState<string>('')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState<string>('')
  const [notice, setNotice] = useState<string>('')

  // Progressive-disclosure states
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null)
  const [envDrawerOpen, setEnvDrawerOpen] = useState<boolean>(false)
  const [envDrawerTab, setEnvDrawerTab] = useState<EnvDrawerTab>('routing')
  const [activeChannel, setActiveChannel] = useState<string>('')
  const [telemetryDetailsOpen, setTelemetryDetailsOpen] = useState<boolean>(() => {
    const initialBudget = telemetry?.budgetPct ?? projected?.metrics.budgetPct ?? summaryProjected?.budgetPct ?? 0
    return Math.round(initialBudget * 100) >= 80
  })

  // Launchpad state (empty/idle session)
  const [launchMode, setLaunchMode] = useState<HandoffMode>('swarm')
  const [launchGoal, setLaunchGoal] = useState<string>('')

  // Safety 2-step confirmation states
  const [confirmCancelOpen, setConfirmCancelOpen] = useState<boolean>(false)
  const [confirmKillMember, setConfirmKillMember] = useState<string | null>(null)

  // Inline member drawers & universal steering / routing / relay states
  const [openActivityMembers, setOpenActivityMembers] = useState<ReadonlySet<string>>(() => new Set())
  const [steerMember, setSteerMember] = useState<string | null>(null)
  const [steerDraft, setSteerDraft] = useState<string>('')
  const [rejectMember, setRejectMember] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState<string>('')
  const [rejectForceBoost, setRejectForceBoost] = useState<boolean>(false)
  const [switchModelMember, setSwitchModelMember] = useState<string | null>(null)
  const [switchModelInput, setSwitchModelInput] = useState<string>('')
  const [switchProviderInput, setSwitchProviderInput] = useState<string>('')
  const [relayMember, setRelayMember] = useState<string | null>(null)
  const [relayTargetAgent, setRelayTargetAgent] = useState<string>('claude')
  const [relayNote, setRelayNote] = useState<string>('')

  const mountedRef = useRef<boolean>(true)
  const draftRef = useRef<HTMLTextAreaElement | null>(null)
  const launchGoalRef = useRef<HTMLTextAreaElement | null>(null)
  const msgRefs = useRef<Map<number, HTMLElement>>(new Map())
  const activeControllersRef = useRef<Set<AbortController>>(new Set())
  const jumpTimersRef = useRef<number[]>([])

  const clearJumpTimers = () => {
    if (typeof window === 'undefined') return
    for (const id of jumpTimersRef.current) window.clearTimeout(id)
    jumpTimersRef.current = []
  }

  const state = projected ?? fallbackState
  const awaitingHuman: AwaitingHumanState | null =
    telemetry?.awaitingHuman ?? summaryProjected?.awaitingHuman ?? state?.awaitingHuman ?? null

  const approvalExpiresAtMs = awaitingHuman?.kind === 'approval' ? resolveApprovalExpiresAtMs(awaitingHuman) : null
  const hasLiveClock = Boolean(
    approvalExpiresAtMs !== null
    || state?.members.some((m) => m.state === 'working')
    || (telemetry && Object.values(telemetry.workers).some((w) => w.currentTool !== null || w.phase === 'thinking' || w.phase === 'streaming')),
  )
  const nowMs = useNowTick(hasLiveClock, 1000)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearJumpTimers()
      for (const ac of activeControllersRef.current) ac.abort()
      activeControllersRef.current.clear()
    }
  }, [])

  // Reset per-session & per-handoff state cleanly so rapid session switching leaves zero stale bleed
  const handoffId = state?.handoffId ?? ''
  useEffect(() => {
    setFallbackState(null)
    setDraft('')
    setOlderPosts([])
    setHasMoreOlder(false)
    setFilterTab('all')
    setMemberFilter('')
    setBoardQuery('')
    setMemberQuery('')
    setShowRetired(false)
    setExpandedMsgs(new Set())
    setHighlightSeq(null)
    setLandTarget(null)
    setConfirmCancelOpen(false)
    setConfirmKillMember(null)
    setOpenActivityMembers(new Set())
    setOpenMenuKey(null)
    setActiveChannel('')
    setEnvDrawerOpen(false)
    setSteerMember(null)
    setSteerDraft('')
    setRejectMember(null)
    setRejectReason('')
    setRejectForceBoost(false)
    setSwitchModelMember(null)
    setSwitchModelInput('')
    setSwitchProviderInput('')
    setRelayMember(null)
    setRelayNote('')
    setResolvedQuestionId(null)
    setError('')
    setNotice('')
  }, [sessionId])

  useEffect(() => {
    setOlderPosts([])
    setHasMoreOlder(false)
    setFilterTab('all')
    setMemberFilter('')
    setBoardQuery('')
    setMemberQuery('')
    setShowRetired(false)
    setExpandedMsgs(new Set())
    setHighlightSeq(null)
    setLandTarget(null)
    setConfirmCancelOpen(false)
    setConfirmKillMember(null)
    setOpenActivityMembers(new Set())
    setOpenMenuKey(null)
    setActiveChannel('')
    setSteerMember(null)
    setSteerDraft('')
    setRejectMember(null)
    setRejectReason('')
    setRejectForceBoost(false)
    setSwitchModelMember(null)
    setSwitchModelInput('')
    setSwitchProviderInput('')
    setRelayMember(null)
    setRelayNote('')
    setError('')
    setNotice('')
  }, [handoffId])

  useEffect(() => {
    setOpenMenuKey(null)
  }, [mainTab])

  useEffect(() => {
    if (state && state.truncatedBeforeSeq > 0 && olderPosts.length === 0) {
      setHasMoreOlder(true)
    }
  }, [state?.truncatedBeforeSeq, olderPosts.length])

  // Global Alt+1..4 keyboard tab switch (ignoring inputs/textareas/IME composing)
  const handlePanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return
    if (isEditableElement(e.target)) return
    const idx = e.key === '1' ? 0 : e.key === '2' ? 1 : e.key === '3' ? 2 : e.key === '4' ? 3 : -1
    if (idx >= 0) {
      e.preventDefault()
      setMainTab(MAIN_TAB_ORDER[idx])
    }
  }

  const callRpc = useCallback(async <K extends SwarmRpcMethod>(
    key: string,
    method: K,
    params: SwarmRpcPayloads[K],
    onSuccess: (reply: SwarmRpcReplies[K]) => void,
  ): Promise<void> => {
    const ac = new AbortController()
    let timedOut = false
    const timeoutId = typeof window !== 'undefined'
      ? window.setTimeout(() => {
          timedOut = true
          ac.abort()
        }, 15_000)
      : undefined
    activeControllersRef.current.add(ac)
    setBusyKey(key)
    setError('')
    setNotice('')
    try {
      const reply = await bridges.request(method, params, ac.signal)
      if (!mountedRef.current || ac.signal.aborted) return
      onSuccess(reply)
    } catch (err) {
      if (!mountedRef.current) return
      if (timedOut) {
        setError('请求超时，请检查连接后重试。')
      } else if (!ac.signal.aborted) {
        setError(err instanceof Error ? err.message : '操作失败，请重试。')
      }
    } finally {
      if (timeoutId !== undefined && typeof window !== 'undefined') window.clearTimeout(timeoutId)
      activeControllersRef.current.delete(ac)
      if (mountedRef.current) setBusyKey(null)
    }
  }, [bridges])

  const landDiffRequest = useMemo<LandDiffRpcRequest>(() => {
    return (async (method, params, signal) => {
      return await bridges.request(method, params, signal)
    }) as LandDiffRpcRequest
  }, [bridges])

  const envDrawerRequest = useMemo<EnvDrawerRpcRequest>(() => {
    return (async (method, params, signal) => {
      return await bridges.request(method, params, signal)
    }) as EnvDrawerRpcRequest
  }, [bridges])

  const refreshState = () => {
    void callRpc('refresh', 'getState', { sessionId }, (reply) => {
      setFallbackState(reply.state)
    })
  }

  const silentRefreshFallback = () => {
    if (projected !== null) return
    const ac = new AbortController()
    activeControllersRef.current.add(ac)
    void bridges.request('getState', { sessionId }, ac.signal)
      .then((reply) => {
        if (mountedRef.current && !ac.signal.aborted) setFallbackState(reply.state)
      })
      .catch(() => { /* ignore silent fallback refresh failure */ })
      .finally(() => { activeControllersRef.current.delete(ac) })
  }

  // Initial pull if projection hasn't arrived yet (cold session load)
  useEffect(() => {
    if (projected === null) {
      const ac = new AbortController()
      void bridges.request('getState', { sessionId }, ac.signal)
        .then((reply) => {
          if (mountedRef.current) setFallbackState(reply.state)
        })
        .catch(() => { /* keep empty state quietly on initial probe failure */ })
      return () => ac.abort()
    }
    return undefined
  }, [bridges, sessionId, projected === null])

  const taskStatusById = useMemo(() => {
    const map = new Map<string, TaskStatus>()
    if (!state) return map
    for (const t of state.plan) map.set(t.id, t.status)
    return map
  }, [state])

  const memberByName = useMemo(() => {
    const map = new Map<string, RosterMember>()
    if (!state) return map
    for (const m of state.members) map.set(m.name.toLowerCase(), m)
    return map
  }, [state])

  const mergedBoard = useMemo<BoardMessage[]>(() => {
    if (!state) return []
    if (olderPosts.length === 0) return state.board
    const bySeq = new Map<number, BoardMessage>()
    for (const p of olderPosts) bySeq.set(p.seq, p)
    for (const p of state.board) bySeq.set(p.seq, p)
    return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq)
  }, [state, olderPosts])

  const latestMsgByAuthor = useMemo(() => {
    const map = new Map<string, BoardMessage>()
    for (const msg of mergedBoard) {
      map.set(msg.author.toLowerCase(), msg)
    }
    return map
  }, [mergedBoard])

  const availableChannels = useMemo<string[]>(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const msg of mergedBoard) {
      const ch = (msg.channel || 'main').trim()
      if (!ch || seen.has(ch)) continue
      seen.add(ch)
      out.push(ch)
    }
    return out
  }, [mergedBoard])
  const hasNonMainChannels = availableChannels.some((ch) => ch !== 'main')

  const filteredBoard = useMemo<BoardMessage[]>(() => {
    let list = mergedBoard
    if (hasNonMainChannels && activeChannel) {
      list = list.filter((msg) => (msg.channel || 'main') === activeChannel)
    }
    if (filterTab === 'milestones') {
      list = list.filter((msg) => msg.tag !== 'note')
    } else if (filterTab === 'member' && memberFilter) {
      const target = memberFilter.toLowerCase()
      list = list.filter(
        (msg) => msg.author.toLowerCase() === target || msg.mentions.some((m) => m === target || m === 'all'),
      )
    }
    const q = boardQuery.trim().toLowerCase()
    if (q) {
      const qSeq = q.startsWith('#') ? Number.parseInt(q.slice(1), 10) : Number.NaN
      list = list.filter(
        (msg) =>
          (Number.isFinite(qSeq) && msg.seq === qSeq)
          || msg.author.toLowerCase().includes(q)
          || msg.text.toLowerCase().includes(q)
          || msg.mentions.some((m) => m.toLowerCase().includes(q)),
      )
    }
    return list
  }, [mergedBoard, hasNonMainChannels, activeChannel, filterTab, memberFilter, boardQuery])

  const handleMainTabKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const idx = MAIN_TAB_ORDER.indexOf(mainTab)
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % MAIN_TAB_ORDER.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + MAIN_TAB_ORDER.length) % MAIN_TAB_ORDER.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = MAIN_TAB_ORDER.length - 1
    if (nextIdx >= 0) {
      e.preventDefault()
      setMainTab(MAIN_TAB_ORDER[nextIdx])
    }
  }

  const handleFilterKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = FILTER_TAB_ORDER.indexOf(filterTab)
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % FILTER_TAB_ORDER.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + FILTER_TAB_ORDER.length) % FILTER_TAB_ORDER.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = FILTER_TAB_ORDER.length - 1
    if (nextIdx >= 0) {
      e.preventDefault()
      const nextTab = FILTER_TAB_ORDER[nextIdx]
      setFilterTab(nextTab)
      if (nextTab === 'member' && !memberFilter && state && state.members.length > 0) {
        setMemberFilter(state.members[0].name)
      }
    }
  }
  return {
    sessionId, bridges, summaryProjected, setFallbackState, telemetryEnabled,
    telemetry, setResolvedQuestionId, pendingQuestion, mainTab, setMainTab, olderPosts,
    setOlderPosts, hasMoreOlder, setHasMoreOlder, planOpen, setPlanOpen, filterTab, setFilterTab,
    memberFilter, setMemberFilter, boardQuery, setBoardQuery, memberQuery, setMemberQuery,
    showRetired, setShowRetired, expandedMsgs, setExpandedMsgs, highlightSeq, setHighlightSeq,
    landTarget, setLandTarget, draft, setDraft, busyKey, setBusyKey, error, setError, notice,
    setNotice, openMenuKey, setOpenMenuKey, envDrawerOpen, setEnvDrawerOpen, envDrawerTab,
    setEnvDrawerTab, activeChannel, setActiveChannel, telemetryDetailsOpen,
    setTelemetryDetailsOpen, launchMode, setLaunchMode, launchGoal, setLaunchGoal,
    confirmCancelOpen, setConfirmCancelOpen, confirmKillMember, setConfirmKillMember,
    openActivityMembers, setOpenActivityMembers, steerMember, setSteerMember, steerDraft,
    setSteerDraft, rejectMember, setRejectMember, rejectReason, setRejectReason, rejectForceBoost,
    setRejectForceBoost, switchModelMember, setSwitchModelMember, switchModelInput,
    setSwitchModelInput, switchProviderInput, setSwitchProviderInput, relayMember, setRelayMember,
    relayTargetAgent, setRelayTargetAgent, relayNote, setRelayNote, mountedRef, draftRef,
    launchGoalRef, msgRefs, activeControllersRef, jumpTimersRef, clearJumpTimers, state,
    awaitingHuman, nowMs, handlePanelKeyDown, callRpc, landDiffRequest, envDrawerRequest,
    refreshState, silentRefreshFallback, taskStatusById, memberByName, mergedBoard,
    latestMsgByAuthor, availableChannels, hasNonMainChannels, filteredBoard, handleMainTabKeyDown,
    handleFilterKeyDown,
  }
}
export type PanelState = ReturnType<typeof usePanelState>
