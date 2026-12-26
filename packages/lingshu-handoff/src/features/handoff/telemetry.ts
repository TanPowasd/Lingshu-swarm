import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type {
  AwaitingHumanState, LiveTelemetryFrame, SwarmRpcMethod, SwarmRpcPayloads, SwarmRpcReplies,
} from '../../protocol.js'
import type { SwarmSessionsSource } from '../../ui/Surfaces.js'

const TELEMETRY_SSE_ROUTE = '/api/dsh-swarm/events'
const SSE_BASE_BACKOFF_MS = 1000
const SSE_MAX_BACKOFF_MS = 15_000

export interface UiWorkspaceLike {
  openSession(sessionId: string): void | Promise<unknown>
}

export interface CommandUiScope {
  on(event: 'command/executed', listener: (sessionId: string, cmd: string, result: { readonly kind: string }) => void): () => void
}

export type RpcRequest = <K extends SwarmRpcMethod>(
  method: K,
  params: SwarmRpcPayloads[K],
  signal: AbortSignal,
) => Promise<SwarmRpcReplies[K]>

export interface TelemetryStore {
  subscribe(sessionId: string, listener: () => void): () => void
  getSnapshot(sessionId: string): LiveTelemetryFrame | null
  dispose(): void
}

export interface ClientBridges {
  readonly memoryEnabled?: boolean
  readonly openCenter?: (sessionId: string) => void
  readonly request: RpcRequest
  readonly getSessions: () => SwarmSessionsSource | undefined
  readonly getUiWorkspace: () => UiWorkspaceLike | undefined
  readonly openTab: (sessionId: string) => void
  readonly subscribeSessionsChange: (listener: () => void) => () => void
  readonly subscribeTelemetry?: (sessionId: string, listener: () => void) => () => void
  readonly getTelemetrySnapshot?: (sessionId: string) => LiveTelemetryFrame | null
  readonly prefillComposer?: (sessionId: string, text: string) => boolean
  readonly focusComposer?: (sessionId: string) => void
}

// ---------------------------------------------------------------------------
// Single-Connection Multiplexed SSE Telemetry Store
// ---------------------------------------------------------------------------

interface EventSourceLike {
  onopen: ((ev: Event) => void) | null
  onmessage: ((ev: MessageEvent) => void) | null
  onerror: ((ev: Event) => void) | null
  addEventListener(type: string, listener: (ev: MessageEvent) => void): void
  removeEventListener(type: string, listener: (ev: MessageEvent) => void): void
  close(): void
}

type EventSourceFactory = (url: string) => EventSourceLike

interface TelemetryChannel {
  readonly listeners: Set<() => void>
  source: EventSourceLike | null
  frameHandler: ((ev: MessageEvent) => void) | null
  reconnectTimer: ReturnType<typeof setTimeout> | null
  attempt: number
  snapshot: LiveTelemetryFrame | null
  disposed: boolean
}

function parseTelemetryFrame(raw: unknown): LiveTelemetryFrame | null {
  if (typeof raw !== 'string' || raw.length === 0) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const rec = parsed as Record<string, unknown>
    if (rec.v !== 1 || typeof rec.sessionId !== 'string') return null
    if (!rec.workers || typeof rec.workers !== 'object') return null
    if (!rec.tokenTotals || typeof rec.tokenTotals !== 'object') return null
    return parsed as LiveTelemetryFrame
  } catch {
    return null
  }
}

export function createTelemetryStore(options?: {
  readonly eventSourceFactory?: EventSourceFactory
  readonly route?: string
  readonly baseBackoffMs?: number
  readonly maxBackoffMs?: number
}): TelemetryStore {
  const route = options?.route ?? TELEMETRY_SSE_ROUTE
  const baseBackoffMs = options?.baseBackoffMs ?? SSE_BASE_BACKOFF_MS
  const maxBackoffMs = options?.maxBackoffMs ?? SSE_MAX_BACKOFF_MS
  const channels = new Map<string, TelemetryChannel>()

  const getFactory = (): EventSourceFactory | null => {
    if (options?.eventSourceFactory) return options.eventSourceFactory
    if (typeof EventSource === 'undefined') return null
    return (url: string) => new EventSource(url, { withCredentials: true }) as unknown as EventSourceLike
  }

  const notify = (ch: TelemetryChannel) => {
    for (const listener of Array.from(ch.listeners)) {
      listener()
    }
  }

  const clearTimer = (ch: TelemetryChannel) => {
    if (ch.reconnectTimer !== null) {
      clearTimeout(ch.reconnectTimer)
      ch.reconnectTimer = null
    }
  }

  const closeSource = (ch: TelemetryChannel) => {
    if (ch.source) {
      ch.source.onopen = null
      ch.source.onmessage = null
      ch.source.onerror = null
      if (ch.frameHandler) {
        try {
          ch.source.removeEventListener('telemetry', ch.frameHandler)
          ch.source.removeEventListener('snapshot', ch.frameHandler)
        } catch {
          // Ignore removeEventListener errors during teardown
        }
      }
      try {
        ch.source.close()
      } catch {
        // Ignore close errors during teardown
      }
      ch.source = null
      ch.frameHandler = null
    }
  }

  const scheduleReconnect = (sessionId: string, ch: TelemetryChannel) => {
    if (ch.disposed || ch.listeners.size === 0 || ch.reconnectTimer !== null) return
    const delay = Math.min(maxBackoffMs, baseBackoffMs * Math.pow(2, Math.min(ch.attempt, 6)))
    ch.attempt += 1
    ch.reconnectTimer = setTimeout(() => {
      ch.reconnectTimer = null
      if (!ch.disposed && ch.listeners.size > 0) {
        connect(sessionId, ch)
      }
    }, delay)
  }

  const connect = (sessionId: string, ch: TelemetryChannel) => {
    if (ch.disposed || ch.listeners.size === 0 || ch.source !== null) return
    const factory = getFactory()
    if (!factory) return
    clearTimer(ch)

    const url = `${route}?sessionId=${encodeURIComponent(sessionId)}`
    let es: EventSourceLike
    try {
      es = factory(url)
    } catch {
      scheduleReconnect(sessionId, ch)
      return
    }
    ch.source = es

    const handleFrameEvent = (ev: MessageEvent) => {
      if (ch.disposed || ch.source !== es) return
      const frame = parseTelemetryFrame(ev.data)
      if (!frame) return
      ch.attempt = 0
      ch.snapshot = frame
      notify(ch)
    }
    ch.frameHandler = handleFrameEvent

    es.onopen = () => {
      if (ch.disposed || ch.source !== es) return
      ch.attempt = 0
    }
    es.onmessage = handleFrameEvent
    es.addEventListener('telemetry', handleFrameEvent)
    es.addEventListener('snapshot', handleFrameEvent)
    es.onerror = () => {
      if (ch.disposed || ch.source !== es) return
      closeSource(ch)
      scheduleReconnect(sessionId, ch)
    }
  }

  const subscribe = (sessionId: string, listener: () => void): (() => void) => {
    if (!sessionId) return () => {}
    let ch = channels.get(sessionId)
    if (!ch) {
      ch = {
        listeners: new Set(),
        source: null,
        frameHandler: null,
        reconnectTimer: null,
        attempt: 0,
        snapshot: null,
        disposed: false,
      }
      channels.set(sessionId, ch)
    }
    ch.listeners.add(listener)
    if (ch.source === null && ch.reconnectTimer === null) {
      connect(sessionId, ch)
    }

    let unsubscribed = false
    return () => {
      if (unsubscribed) return
      unsubscribed = true
      const current = channels.get(sessionId)
      if (!current) return
      current.listeners.delete(listener)
      if (current.listeners.size === 0) {
        current.disposed = true
        clearTimer(current)
        closeSource(current)
        channels.delete(sessionId)
      }
    }
  }

  const getSnapshot = (sessionId: string): LiveTelemetryFrame | null => {
    if (!sessionId) return null
    return channels.get(sessionId)?.snapshot ?? null
  }

  const dispose = () => {
    for (const ch of channels.values()) {
      ch.disposed = true
      clearTimer(ch)
      closeSource(ch)
      ch.listeners.clear()
    }
    channels.clear()
  }

  return { subscribe, getSnapshot, dispose }
}

const sharedFallbackTelemetryStore = createTelemetryStore()

// ---------------------------------------------------------------------------
// Reactive Projection & Multiplexed Telemetry Hooks (zero polling!)
// ---------------------------------------------------------------------------

function readProjection<T>(sessions: SwarmSessionsSource | undefined, sessionId: string, key: string): T | null {
  if (!sessions || !sessionId) return null
  const val = sessions.list.getSnapshot().projectionsBySession?.[sessionId]?.values?.[key]
  return val && typeof val === 'object' ? (val as T) : null
}

export function useSessionProjection<T>(bridges: ClientBridges, sessionId: string, key: string): T | null {
  const subscribe = useMemo(() => {
    return (onChange: () => void) => {
      let currentSessions: SwarmSessionsSource | undefined
      let offList: (() => void) | undefined

      const syncListSubscription = () => {
        const nextSessions = bridges.getSessions()
        if (nextSessions === currentSessions) return
        if (offList) {
          offList()
          offList = undefined
        }
        currentSessions = nextSessions
        if (currentSessions) {
          offList = currentSessions.list.subscribe(onChange)
        }
      }

      syncListSubscription()
      const offSessionsChange = bridges.subscribeSessionsChange(() => {
        syncListSubscription()
        onChange()
      })

      return () => {
        offSessionsChange()
        if (offList) offList()
      }
    }
  }, [bridges])

  const getSnapshot = useMemo(() => {
    return () => readProjection<T>(bridges.getSessions(), sessionId, key)
  }, [bridges, sessionId, key])

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function resolveApprovalExpiresAtMs(attention: AwaitingHumanState): number | null {
  if (typeof attention.expiresAtMs === 'number' && Number.isFinite(attention.expiresAtMs) && attention.expiresAtMs > 0) {
    return attention.expiresAtMs
  }
  if (typeof attention.expiresAt === 'string' && attention.expiresAt.length > 0) {
    const parsed = Date.parse(attention.expiresAt)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

export function useLiveTelemetry(bridges: ClientBridges, sessionId: string, enabled = true): LiveTelemetryFrame | null {
  const subscribeFn = bridges.subscribeTelemetry ?? sharedFallbackTelemetryStore.subscribe
  const snapshotFn = bridges.getTelemetrySnapshot ?? sharedFallbackTelemetryStore.getSnapshot

  const subscribe = useMemo(() => {
    if (!sessionId || !enabled) return () => () => {}
    return (listener: () => void) => subscribeFn(sessionId, listener)
  }, [subscribeFn, sessionId, enabled])

  const getSnapshot = useMemo(() => {
    if (!sessionId) return () => null
    return () => snapshotFn(sessionId)
  }, [snapshotFn, sessionId])

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function useNowTick(active: boolean, intervalMs = 1000): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  useEffect(() => {
    if (!active || typeof window === 'undefined') return undefined
    setNowMs(Date.now())
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [active, intervalMs])
  return nowMs
}
