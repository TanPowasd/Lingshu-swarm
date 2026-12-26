import { useSyncExternalStore } from 'react'
import type { ClientHost, FeaturePanelProps } from 'dsh-swarm/platform'
import type { SwarmRpcReplies, SwarmStateView, SwarmSummaryView } from '../../protocol.js'
import { EnvDrawer, type EnvDrawerProps, type EnvDrawerTab } from '../../ui/EnvDrawer.js'
import { TriageInbox, type TriageInboxProps } from '../../ui/TriageInbox.js'
import {
  registerSwarmSurfaces, type SwarmSessionsSource, type SwarmSurfacesContext,
} from '../../ui/Surfaces.js'
import {
  type UiWorkspaceLike, type CommandUiScope, type RpcRequest, type ClientBridges,
  createTelemetryStore, useSessionProjection, useLiveTelemetry,
} from './telemetry.js'
import {
  PROJECTION_KEY, SUMMARY_PROJECTION_KEY, focusHostComposer, prefillHostComposer,
} from './format.js'
import { SwarmIcon } from './components.js'
import { SwarmPanel } from './Panel.js'

const PLUGIN_ID = 'dsh-swarm'
const TAB_KIND = 'dsh-swarm'
const RPC_CHANNEL = '/dsh-swarm'


export { EnvDrawer, TriageInbox }
export type { EnvDrawerProps, EnvDrawerTab, TriageInboxProps }
export { SwarmPanel } from './Panel.js'
export { createTelemetryStore, type ClientBridges, type TelemetryStore } from './telemetry.js'
export type { MainTab } from './format.js'

export default function HandoffEntry({ openTab }: FeaturePanelProps) {
  return <div className="sw-center-detail">
    <p>在当前会话输入 <code>/handoff &lt;目标&gt;</code> 启动协作。已有任务可从协作面板核对进度、工作树和验收记录。</p>
    <button type="button" className="sw-center-action" onClick={() => openTab(TAB_KIND)}>打开协作面板</button>
  </div>
}

export function mount(ctx: ClientHost, enabled: ReadonlySet<string>,
  subscribe: (listener: () => void) => () => void = () => () => {}): void {
  let sessionsRef: SwarmSessionsSource | undefined
  let uiWorkspaceRef: UiWorkspaceLike | undefined
  const sessionsListeners = new Set<() => void>()
  const autoOpenedHandoffs = new Set<string>()
  const lastSeenActiveBySession = new Map<string, string>()
  const telemetryStore = createTelemetryStore()

  ctx.effect(() => () => {
    telemetryStore.dispose()
  }, 'dsh-swarm: telemetry SSE store')

  const notifySessionsChange = () => {
    for (const listener of sessionsListeners) listener()
  }

  const request: RpcRequest = async (method, params, signal) => {
    const res = await ctx.connection.rpc.call(RPC_CHANNEL, method, params, signal)
    if (!res.ok) throw new Error(res.error.message)
    return res.value as SwarmRpcReplies[typeof method]
  }

  const openTab = (sessionId: string) => {
    ctx.sidebarRight.openTabIn(sessionId, TAB_KIND)
  }

  const bridges: ClientBridges = {
    get memoryEnabled() { return enabled.has('memory') },
    openCenter: sessionId => ctx.sidebarRight.openTabIn(sessionId, 'lingshu'),
    request,
    getSessions: () => sessionsRef,
    getUiWorkspace: () => uiWorkspaceRef,
    openTab,
    subscribeSessionsChange: (listener) => {
      sessionsListeners.add(listener)
      return () => {
        sessionsListeners.delete(listener)
      }
    },
    subscribeTelemetry: telemetryStore.subscribe,
    getTelemetrySnapshot: telemetryStore.getSnapshot,
    prefillComposer: (_sessionId, text) => prefillHostComposer(text),
    focusComposer: () => focusHostComposer(),
  }

  // Right-Sidebar Tab definition
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: PLUGIN_ID,
        kind: TAB_KIND,
        priority: 'extension',
        title: () => '蜂群协作',
        guide: [
          {
            id: TAB_KIND,
            order: 56,
            title: () => '蜂群协作',
            description: () => 'Swarm · Boost · Teamwork 多代理协同看板',
            icon: SwarmIcon,
          },
        ],
      }),
    'dsh-swarm: sidebar tab',
  )

  // Refresh optional actions in an already-open tab without losing panel state.
  const memoryAvailable = () => enabled.has('memory')
  function LivePanel({ sessionId }: { sessionId: string }) {
    useSyncExternalStore(subscribe, memoryAvailable, memoryAvailable)
    return <SwarmPanel key={sessionId} sessionId={sessionId} bridges={bridges} />
  }

  // Right-Sidebar Tab body
  ctx.slots.inject('sidebar.right.pane.tab', () =>
    ctx.slots.register(
      { name: 'sidebar.right.pane.tab', key: PLUGIN_ID },
      (props) => {
        const sessionId = String(props.sessionId ?? '')
        return <LivePanel sessionId={sessionId} />
      },
    ),
  )

  // Session header action button (right next to LLMnotBook order 50)
  ctx.slots.inject('conversation.session.header.actions', () =>
    ctx.slots.register(
      { name: 'conversation.session.header.actions', id: PLUGIN_ID, order: 55 },
      (props) => {
        const sessionId = String(props.sessionId ?? '')
        return (
          <button
            type="button"
            title="蜂群协作"
            aria-label="蜂群协作"
            onClick={() => openTab(sessionId)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: 5,
              color: 'inherit',
              border: 0,
              background: 'transparent',
              cursor: 'pointer',
            }}
          >
            <SwarmIcon size={17} />
          </button>
        )
      },
    ),
  )

  // Mount native DSH surfaces (Composer Dock, Inline Command Cards, Activity Island)
  const disposeSurfaces = registerSwarmSurfaces(ctx as unknown as SwarmSurfacesContext, {
    request,
    openTab,
    getSessions: () => sessionsRef,
    subscribeSessionsChange: bridges.subscribeSessionsChange,
    focusComposer: bridges.focusComposer,
    useLiveTelemetry: (sessionId: string, enabled = true) => useLiveTelemetry(bridges, sessionId, enabled),
    useSwarmSummary: (sessionId: string) => useSessionProjection<SwarmSummaryView>(bridges, sessionId, SUMMARY_PROJECTION_KEY),
  })
  ctx.effect(() => disposeSurfaces, 'dsh-swarm: native surfaces')

  // Optional: auto-open right-sidebar tab on /handoff or /swarm command execution
  ctx.inject(['commandUi'], (raw) => {
    const scope = raw as unknown as CommandUiScope
    scope.on('command/executed', (sessionId, cmd, result) => {
      if ((cmd === 'handoff' || cmd === 'swarm') && result.kind === 'success') {
        openTab(sessionId)
      }
    })
  })

  // Optional: reactive zero-polling projection store + auto-open on newly active handoffId
  ctx.inject(['sessions'], (raw) => {
    const scope = raw as { sessions?: SwarmSessionsSource; effect?: ClientHost['effect'] }
    const sessions = scope.sessions
    if (!sessions) return
    sessionsRef = sessions
    notifySessionsChange()

    const checkAutoOpen = () => {
      const map = sessions.list.getSnapshot().projectionsBySession
      if (!map) return
      for (const [sid, entry] of Object.entries(map)) {
        const val = entry?.values?.[PROJECTION_KEY] as SwarmStateView | null | undefined
        if (!val || val.status !== 'active') continue
        const key = `${sid}:${val.handoffId}`
        if (lastSeenActiveBySession.get(sid) === val.handoffId) continue
        lastSeenActiveBySession.set(sid, val.handoffId)
        if (!autoOpenedHandoffs.has(key)) {
          autoOpenedHandoffs.add(key)
          openTab(sid)
        }
      }
    }

    const off = sessions.list.subscribe(checkAutoOpen)
    const registerEffect = typeof scope.effect === 'function' ? scope.effect.bind(scope) : ctx.effect.bind(ctx)
    registerEffect(() => () => {
      off()
      autoOpenedHandoffs.clear()
      lastSeenActiveBySession.clear()
      if (sessionsRef === sessions) {
        sessionsRef = undefined
        notifySessionsChange()
      }
    }, 'dsh-swarm: sessions projection bridge')
  })

  // Optional: one-click open worker session
  ctx.inject(['uiWorkspace'], (raw) => {
    const scope = raw as { uiWorkspace?: UiWorkspaceLike; effect?: ClientHost['effect'] }
    const ws = scope.uiWorkspace
    if (!ws) return
    uiWorkspaceRef = ws
    const registerEffect = typeof scope.effect === 'function' ? scope.effect.bind(scope) : ctx.effect.bind(ctx)
    registerEffect(() => () => {
      if (uiWorkspaceRef === ws) uiWorkspaceRef = undefined
    }, 'dsh-swarm: uiWorkspace bridge')
  })
}
