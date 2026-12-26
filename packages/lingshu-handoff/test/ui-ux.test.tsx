/**
 * Flagship UI/UX Interaction, Responsive Ergonomics, Keyboard/ARIA Accessibility,
 * Extreme Edge-Case Resilience & Bundle Hygiene Test Suite for `dsh-swarm`.
 *
 * Uses `react-dom/server` `renderToStaticMarkup`, PostCSS AST verification across
 * all 4 CSS layers (`tokens.css`, `style.css`, `hive.css`, `surfaces.css`), and
 * reactive client harness checks — zero extra browser runtime dependencies required.
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import {
  apply,
  createTelemetryStore,
  inject,
  SwarmPanel,
  type ClientBridges,
  type MainTab,
} from './client-fixture.js'
import type {
  BoardMessage,
  HandoffMode,
  HandoffStatus,
  LiveTelemetryFrame,
  LiveWorkerTelemetry,
  MemberRole,
  MemberState,
  PlanTask,
  RosterMember,
  ShadowVerifyStatus,
  SwarmRpcMethod,
  SwarmRpcPayloads,
  SwarmRpcReplies,
  SwarmStateView,
  SwarmSummaryView,
  TaskStatus,
} from '../src/protocol.js'
import {
  getBeeAccentColor,
  getBeeTileStyle,
  HiveDagView,
  PixelBee,
} from '../src/ui/HiveDagView.js'
import { EnvDrawer } from '../src/ui/EnvDrawer.js'
import { TriageInbox } from '../src/ui/TriageInbox.js'
import { LandDiffModal, parseUnifiedDiff, type LandDiffRpcRequest, type LandPreviewResult } from '../src/ui/LandDiffModal.js'
import { ScreenshotReel } from '../src/ui/ScreenshotReel.js'
import {
  projectSwarmActivityItems,
  projectSwarmSummaryActivityItems,
  registerSwarmSurfaces,
  SwarmCommandCard,
  SwarmDock,
  type SwarmActivityItem,
  type SwarmPanelActivityRegistration,
  type SwarmSessionsSource,
} from '../src/ui/Surfaces.js'

const PKG_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

// ---------------------------------------------------------------------------
// Deterministic Fixture Builders
// ---------------------------------------------------------------------------

function makeMember(
  name: string,
  overrides: Partial<RosterMember> = {},
): RosterMember {
  return {
    name,
    role: 'worker',
    state: 'working',
    sessionId: `sess-${name}`,
    spawnedBy: 'coordinator',
    workspaceMode: 'tree',
    workspacePath: `F:\\Code\\Ai产物\\Lingshu-swarm\\.dsh-swarm\\worktrees\\${name}`,
    baseSha: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
    ownedPaths: [`src/${name}/`],
    tier: 'default',
    model: { provider: 'deepseek', model: 'deepseek-chat' },
    updatedAt: 1_766_000_000_000,
    ...overrides,
  }
}

function makeTask(
  id: string,
  title: string,
  status: TaskStatus = 'pending',
  overrides: Partial<PlanTask> = {},
): PlanTask {
  return {
    id,
    title,
    status,
    attempts: 0,
    updatedAt: 1_766_000_000_000,
    ...overrides,
  }
}

function makeMessage(
  seq: number,
  author: string,
  text: string,
  overrides: Partial<BoardMessage> = {},
): BoardMessage {
  return {
    v: 1,
    handoffId: 'hoff-flagship-1',
    seq,
    author,
    authorRole: author === 'coordinator' ? 'coordinator' : 'worker',
    text,
    mentions: [],
    tag: 'note',
    screenshots: [],
    channel: 'main',
    ts: 1_766_000_000_000 + seq * 1000,
    ...overrides,
  }
}

function makeState(overrides: Partial<SwarmStateView> = {}): SwarmStateView {
  const board = overrides.board ?? [
    makeMessage(1, 'coordinator', '@worker-api @worker-ui [decision] 启动四支柱并行开发', {
      mentions: ['worker-api', 'worker-ui'],
      tag: 'decision',
    }),
    makeMessage(2, 'worker-api', '@verifier [checkpoint] 核心协议与接口已就绪，请参考 #1', {
      mentions: ['verifier'],
      tag: 'checkpoint',
    }),
  ]
  return {
    handoffId: 'hoff-flagship-1',
    status: 'active',
    mode: 'teamwork',
    title: '构建 Lingshu-swarm 旗舰多代理插件',
    objective: '实现 Git 工作树隔离、零消耗唤醒、公共消息板与深浅双主题完美 UI。',
    members: [
      makeMember('coordinator', {
        role: 'coordinator',
        state: 'waiting',
        sessionId: 'root-session-1',
        spawnedBy: 'human',
        workspaceMode: 'inherit',
        workspacePath: 'F:\\Code\\Ai产物\\Lingshu-swarm',
      }),
      makeMember('worker-api', {
        role: 'worker',
        state: 'working',
      }),
      makeMember('verifier', {
        role: 'verifier',
        state: 'waiting',
        workspaceMode: 'inherit',
        workspacePath: 'F:\\Code\\Ai产物\\Lingshu-swarm',
        tier: 'boost',
        model: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
      }),
    ],
    plan: [
      makeTask('T1', '设计共享协议与消息板 Schema', 'done', {
        owner: 'worker-api',
        attempts: 1,
        ownedPaths: ['src/protocol.ts', 'src/store.ts'],
        acceptance: 'Zod schema 校验通过且投影引用稳定',
      }),
      makeTask('T2', '实现 4-Tab 中文协作侧栏与无障碍交互', 'in_progress', {
        owner: 'worker-ui',
        blockedBy: ['T1'],
        attempts: 2,
        boosted: true,
        ownedPaths: ['src/client.tsx', 'src/ui/'],
        acceptance: '320px 窄栏零溢出，键盘 Esc 与 Ctrl+Enter 100% 可用',
      }),
      makeTask('T3', '全量 E2E 验收与工作树安全合入', 'blocked', {
        owner: 'verifier',
        blockedBy: ['T1', 'T2'],
        attempts: 0,
        acceptance: '所有自动化单测与真机验证 100% 通过',
      }),
    ],
    boardHeadSeq: board.length > 0 ? board[board.length - 1].seq : 0,
    truncatedBeforeSeq: 0,
    board,
    metrics: {
      turnsUsed: 14,
      boostEscalations: 2,
      failovers: 1,
      stallNudges: 1,
    },
    updatedAt: 1_766_000_020_000,
    ...overrides,
  }
}

function makeMockBridges(
  sessionId: string,
  projectedState: SwarmStateView | null,
): {
  readonly bridges: ClientBridges
  readonly setProjected: (next: SwarmStateView | null, targetSessionId?: string) => void
  readonly openedTabs: string[]
  readonly openedWorkerSessions: string[]
} {
  let bySession: Record<string, { readonly values?: Record<string, unknown> } | undefined> = {
    [sessionId]: { values: { dshSwarm: projectedState } },
  }
  const listListeners = new Set<() => void>()
  const sessionSourceListeners = new Set<() => void>()
  const openedTabs: string[] = []
  const openedWorkerSessions: string[] = []

  const sessionsSource: SwarmSessionsSource = {
    list: {
      getSnapshot: () => ({ projectionsBySession: bySession }),
      subscribe: (fn) => {
        listListeners.add(fn)
        return () => {
          listListeners.delete(fn)
        }
      },
    },
  }

  const request = (async <K extends SwarmRpcMethod>(
    method: K,
    _params: SwarmRpcPayloads[K],
    _signal: AbortSignal,
  ): Promise<SwarmRpcReplies[K]> => {
    if (method === 'getState') {
      return { state: projectedState } as SwarmRpcReplies[K]
    }
    throw new Error(`Unexpected unmocked RPC in SSR test: ${method}`)
  }) as ClientBridges['request']

  const bridges: ClientBridges = {
    request,
    getSessions: () => sessionsSource,
    getUiWorkspace: () => ({
      openSession: (sid) => {
        openedWorkerSessions.push(sid)
      },
    }),
    openTab: (sid) => {
      openedTabs.push(sid)
    },
    subscribeSessionsChange: (fn) => {
      sessionSourceListeners.add(fn)
      return () => {
        sessionSourceListeners.delete(fn)
      }
    },
  }

  return {
    bridges,
    openedTabs,
    openedWorkerSessions,
    setProjected: (next, targetSessionId = sessionId) => {
      bySession = {
        ...bySession,
        [targetSessionId]: { values: { dshSwarm: next } },
      }
      for (const fn of listListeners) fn()
    },
  }
}

// ---------------------------------------------------------------------------
// 1. Right-Sidebar `SwarmPanel` Lifecycle, Empty/Idle Guards & 4-Tab UX
// ---------------------------------------------------------------------------

describe('1. SwarmPanel 4-Tab Right-Sidebar UX, Lifecycle States & Microcopy', () => {
  it('1.1 renders crisp Chinese empty state for BOTH null and status === "idle" without leaking destructive Cancel button', () => {
    const nullHarness = makeMockBridges('sess-empty', null)
    const nullHtml = renderToStaticMarkup(<SwarmPanel sessionId="sess-empty" bridges={nullHarness.bridges} />)

    expect(nullHtml).toContain('当前会话未启动蜂群协作')
    expect(nullHtml).toContain('/handoff &lt;目标&gt;')
    expect(nullHtml).toContain('/swarm &lt;目标&gt;')
    expect(nullHtml).toContain('刷新状态')
    expect(nullHtml).not.toContain('>终止<')
    expect(nullHtml).not.toContain('在公共板插话')

    const idleState = makeState({ status: 'idle', plan: [], members: [], board: [], boardHeadSeq: 0 })
    const idleHarness = makeMockBridges('sess-idle', idleState)
    const idleHtml = renderToStaticMarkup(<SwarmPanel sessionId="sess-idle" bridges={idleHarness.bridges} />)

    expect(idleHtml).toContain('当前会话未启动蜂群协作')
    expect(idleHtml).not.toContain('>终止<')
    expect(idleHtml).not.toContain('role="tablist"')
  })

  it('1.2 renders active Teamwork Overview tab with ARIA progressbar, roving tablist, dependency chips & flat ScreenshotReel', () => {
    const state = makeState({
      board: [
        makeMessage(1, 'coordinator', '@worker-ui 启动 UI 验证', { mentions: ['worker-ui'], tag: 'claim' }),
        makeMessage(
          2,
          'worker-ui',
          '@verifier [done] 已完成深色预览\nScreenshot: F:\\Code\\Ai产物\\Lingshu-swarm\\shots\\dark-overview.png | 深色总览首屏验收',
          {
            mentions: ['verifier'],
            tag: 'done',
            screenshots: ['F:\\Code\\Ai产物\\Lingshu-swarm\\shots\\dark-overview.png'],
          },
        ),
      ],
      boardHeadSeq: 2,
    })
    const { bridges } = makeMockBridges('sess-active', state)
    const html = renderToStaticMarkup(<SwarmPanel sessionId="sess-active" bridges={bridges} defaultTab="overview" />)

    // Header & status pills
    expect(html).toContain('构建 Lingshu-swarm 旗舰多代理插件')
    expect(html).toContain('执行中')
    expect(html).toContain('Teamwork 团队')
    expect(html).toContain('>暂停<')
    expect(html).toContain('>终止<')
    expect(html).toContain('轮次 14')
    expect(html).toContain('升档 2')
    expect(html).toContain('容灾 1')
    expect(html).toContain('唤醒 1')

    // Accessible progressbar (1/3 = 33%)
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuenow="33"')
    expect(html).toContain('aria-valuemin="0"')
    expect(html).toContain('aria-valuemax="100"')

    // 4-Tab navigation bar with roving tabIndex
    expect(html).toContain('aria-label="蜂群协作视图"')
    for (const tabLabel of ['总览', '消息板', '成员与树', '蜂巢图']) {
      expect(html).toContain(`>${tabLabel}<`)
    }
    expect(html).toContain('tabindex="0"')
    expect(html).toContain('tabindex="-1"')

    // Pure Chinese section heading (no awkward "(Teamwork)" English suffix) & zero nested reel wrapper
    expect(html).toContain('>团队任务清单<')
    expect(html).not.toContain('团队任务清单（Teamwork）')
    expect(html).not.toContain('进度截图画廊')
    expect(html).toContain('sw-dep-chip sw-dep-chip-done')
    expect(html).toContain('验证截图')
    expect(html).toContain('深色总览首屏验收')
  })

  it('1.3 renders Paused, Done, and Cancelled states with exact button visibility & read-only board archive notice', () => {
    const pausedHarness = makeMockBridges('sess-paused', makeState({ status: 'paused' }))
    const pausedHtml = renderToStaticMarkup(<SwarmPanel sessionId="sess-paused" bridges={pausedHarness.bridges} />)
    expect(pausedHtml).toContain('已暂停')
    expect(pausedHtml).toContain('>继续<')
    expect(pausedHtml).toContain('>终止<')
    expect(pausedHtml).not.toContain('>暂停<')

    const doneHarness = makeMockBridges('sess-done', makeState({ status: 'done' }))
    const doneBoardHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="sess-done" bridges={doneHarness.bridges} defaultTab="board" />,
    )
    expect(doneBoardHtml).toContain('已完成')
    expect(doneBoardHtml).not.toContain('>暂停<')
    expect(doneBoardHtml).not.toContain('>继续<')
    expect(doneBoardHtml).not.toContain('>终止<')
    expect(doneBoardHtml).toContain('本次协作已完成，公共板处于只读归档状态')
    expect(doneBoardHtml).not.toContain('<textarea')

    const cancelledHarness = makeMockBridges('sess-cancel', makeState({ status: 'cancelled' }))
    const cancelledBoardHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="sess-cancel" bridges={cancelledHarness.bridges} defaultTab="board" />,
    )
    expect(cancelledBoardHtml).toContain('已终止')
    expect(cancelledBoardHtml).not.toContain('>终止</button>')
    expect(cancelledBoardHtml).toContain('本次协作已终止，公共板处于只读归档状态')
  })

  it('1.4 renders Board tab with ARIA filter tablist, pagination, @mention/#seq tokens, role pills & accessible Chinese composer', () => {
    const board: BoardMessage[] = [
      makeMessage(51, 'coordinator', '@worker-1 [claim] 请接手核心解析模块，避免误伤 foo@bar.com 邮箱文本', {
        authorRole: 'coordinator',
        mentions: ['worker-1'],
        tag: 'claim',
      }),
      makeMessage(52, 'worker-1', '请@verifier立即复核 #51 的边界逻辑（非域名 @example.com）', {
        authorRole: 'worker',
        mentions: ['verifier'],
        tag: 'checkpoint',
      }),
      makeMessage(53, 'critic-boost', '@worker-1 [blocked] 发现竞态问题，详见 #52', {
        authorRole: 'critic',
        mentions: ['worker-1'],
        tag: 'blocked',
      }),
      makeMessage(54, 'human', '@coordinator 优先合入安全补丁 [aabbccddeeff001122334455#12 · 0123456789abcdef01234567:L18]', {
        authorRole: 'human',
        mentions: ['coordinator'],
        tag: 'decision',
      }),
      makeMessage(55, 'watchdog', '[stall] 所有成员进入等待态', {
        authorRole: 'system',
        mentions: [],
        tag: 'stall',
      }),
    ]
    const state = makeState({
      board,
      boardHeadSeq: 55,
      truncatedBeforeSeq: 51,
    })
    const { bridges } = makeMockBridges('sess-board', state)
    const html = renderToStaticMarkup(<SwarmPanel sessionId="sess-board" bridges={bridges} defaultTab="board" />)

    // Filter tablist + load older button
    expect(html).toContain('aria-label="公共板筛选模式"')
    expect(html).toContain('全部 (5)')
    expect(html).toContain('关键里程碑 (5)')
    expect(html).toContain('仅看某成员')
    expect(html).toContain('加载更早消息')

    // Mention & #seq tokenization without email/domain false positives
    expect(html).toContain('<span class="sw-mention">@worker-1</span>')
    expect(html).toContain('<span class="sw-mention">@verifier</span>')
    expect(html).not.toContain('<span class="sw-mention">@bar</span>')
    expect(html).not.toContain('<span class="sw-mention">@example</span>')
    expect(html).toContain('title="跳转到消息 #51"')
    expect(html).toContain('title="引用消息 #53"')
    expect(html).toContain('sw-nb-anchor')
    expect(html).toContain('[aabbccddeeff001122334455#12 · 0123456789abcdef01234567:L18]')
    expect(html).not.toContain('title="跳转到消息 #12"')

    // All 6 semantic author role badges
    expect(html).toContain('sw-pill-role-coordinator')
    expect(html).toContain('sw-pill-role-worker')
    expect(html).toContain('sw-pill-role-critic')
    expect(html).toContain('sw-pill-role-human')
    expect(html).toContain('sw-pill-role-system')
    expect(html).toContain('>人工<')
    expect(html).toContain('>系统<')
    expect(html).toContain('>停滞<')

    // Accessible human composer textarea
    expect(html).toContain('aria-label="在公共消息板发送人工插话"')
    expect(html).toContain('Ctrl+Enter 发送')
  })

  it('1.5 renders Members & Worktrees tab across 11 members with distinct "已停驻" state, root safeguards & Land/Boost actions', () => {
    const members: RosterMember[] = [
      makeMember('coordinator', {
        role: 'coordinator',
        state: 'working',
        workspaceMode: 'inherit',
        workspacePath: 'F:\\Code\\Ai产物\\Lingshu-swarm',
      }),
      ...Array.from({ length: 7 }, (_, idx) =>
        makeMember(`worker-${idx + 1}`, {
          role: 'worker',
          state: idx === 0 ? 'working' : idx === 1 ? 'stopped' : 'waiting',
          tier: idx === 2 ? 'boost' : 'default',
          landed: idx === 3,
          forkedFrom: idx === 2 ? 'worker-1' : undefined,
        }),
      ),
      makeMember('verifier-main', {
        role: 'verifier',
        state: 'waiting',
        workspaceMode: 'inherit',
        tier: 'boost',
      }),
      makeMember('critic-fork', {
        role: 'critic',
        state: 'working',
        workspaceMode: 'inherit',
        tier: 'boost',
        forkedFrom: 'worker-2',
      }),
      makeMember('worker-old', {
        role: 'worker',
        state: 'killed',
        landed: true,
        killReason: '切片已安全合入并回收工作树',
      }),
    ]
    const state = makeState({ members })
    const { bridges } = makeMockBridges('sess-members', state)
    const html = renderToStaticMarkup(<SwarmPanel sessionId="sess-members" bridges={bridges} defaultTab="members" />)

    // Terminology: cold-parked member uses "已停驻" (never colliding with handoff "已暂停")
    expect(html).toContain('>已停驻<')
    expect(html).toContain('>休眠等待<')
    expect(html).toContain('>工作中<')
    expect(html).toContain('>已合入<')
    expect(html).toContain('终止原因：切片已安全合入并回收工作树')
    expect(html).toContain('分叉自 @worker-1')
    expect(html).toContain('Git 工作树')
    expect(html).toContain('共享工作区')
    expect(html).toContain('预览并合入')
    expect(html).toContain('升档 Boost')
    expect(html).toContain('查看会话')

    // Also verify quick-mention bar on board tab renders all active non-coordinator members cleanly
    const boardHtml = renderToStaticMarkup(<SwarmPanel sessionId="sess-members" bridges={bridges} defaultTab="board" />)
    expect(boardHtml).toContain('@worker-7')
    expect(boardHtml).not.toContain('@worker-old')
  })
})

// ---------------------------------------------------------------------------
// 2. Extreme Scale & Long-String Resilience (20-Task DAG, 12-Member Hive, Reel)
// ---------------------------------------------------------------------------

describe('2. Extreme Scale Visualizations & Long-String Resilience (HiveDagView & ScreenshotReel)', () => {
  it('2.1 renders a 20-task 5-layer DAG + cycle-safe fallback with unique SVG marker IDs and Chinese ARIA labels', () => {
    const plan20: PlanTask[] = Array.from({ length: 20 }, (_, idx) => {
      const n = idx + 1
      const layer = Math.floor(idx / 4)
      const blockedBy =
        layer === 0
          ? []
          : [`T${(layer - 1) * 4 + 1}`, `T${(layer - 1) * 4 + ((idx % 4) + 1)}`]
      const statuses: readonly TaskStatus[] = ['done', 'in_progress', 'verifying', 'blocked', 'pending']
      return makeTask(
        `T${n}`,
        `第 ${n} 阶段超长中文子任务：构建高并发跨平台工作树隔离与自动容灾流水线验证模块`,
        statuses[idx % statuses.length],
        {
          owner: `worker-${(idx % 6) + 1}`,
          blockedBy: Array.from(new Set(blockedBy)),
          attempts: idx % 4,
          boosted: idx % 5 === 0,
          ownedPaths: [`packages/dsh-swarm/src/slice-${n}/index.ts`, `packages/dsh-swarm/test/slice-${n}.test.ts`],
          acceptance: `切片 T${n} 通过全量契约测试且 0 内存泄漏`,
        },
      )
    })

    const state20 = makeState({ plan: plan20 })
    const dagHtmlA = renderToStaticMarkup(<HiveDagView state={state20} defaultView="dag" />)
    const dagHtmlB = renderToStaticMarkup(
      <div>
        <HiveDagView state={state20} defaultView="dag" />
        <HiveDagView state={state20} defaultView="dag" />
      </div>,
    )

    expect(dagHtmlA).toContain('aria-label="任务依赖图，共 20 项任务"')
    expect(dagHtmlA).toContain('4/20 完成')
    expect(dagHtmlA).toContain('缩小依赖图')
    expect(dagHtmlA).toContain('放大依赖图')
    expect(dagHtmlA).toContain('>适应<')
    expect(dagHtmlA).toContain('>依赖图<')
    expect(dagHtmlA).toContain('>蜂巢拓扑<')
    expect(dagHtmlA).toContain('>双视图<')
    expect(dagHtmlA).not.toContain('依赖图 DAG')
    expect(dagHtmlA).not.toContain('蜂巢拓扑 Hive')

    // All 20 nodes rendered as keyboard-accessible SVG buttons
    const nodeMatches = dagHtmlA.match(/class="sw-dag-node /g) ?? []
    expect(nodeMatches.length).toBe(20)

    // Verify zero duplicate <marker id="..."> collisions when two HiveDagView instances mount together
    const markerIds = Array.from(dagHtmlB.matchAll(/<marker id="([^"]+)"/g), (m) => m[1])
    expect(markerIds.length).toBe(10)
    expect(new Set(markerIds).size).toBe(10)

    // Cycle-resilient Kahn layout never hangs or throws on cyclic dependencies
    const cyclicPlan: PlanTask[] = [
      makeTask('C1', '环路节点甲', 'blocked', { blockedBy: ['C2'] }),
      makeTask('C2', '环路节点乙', 'blocked', { blockedBy: ['C1'] }),
    ]
    const cyclicHtml = renderToStaticMarkup(<HiveDagView state={makeState({ plan: cyclicPlan })} defaultView="dag" />)
    expect(cyclicHtml).toContain('存在环依赖')
    expect(cyclicHtml).toContain('sw-dag-edge-cycle')
  })

  it('2.2 renders a 12-member multi-ring Axial-Hex Hive with full 10-char labels, replay scrubber & graceful empty states', () => {
    const members12: RosterMember[] = [
      makeMember('coordinator', { role: 'coordinator', state: 'working', workspaceMode: 'inherit' }),
      makeMember('worker-api', { role: 'worker', state: 'working' }),
      makeMember('worker-web', { role: 'worker', state: 'working', tier: 'boost' }),
      makeMember('worker-cli', { role: 'worker', state: 'waiting' }),
      makeMember('worker-git', { role: 'worker', state: 'stopped' }),
      makeMember('worker-doc', { role: 'worker', state: 'waiting' }),
      makeMember('worker-sec', { role: 'worker', state: 'working' }),
      makeMember('worker-old', { role: 'worker', state: 'killed' }),
      makeMember('verifier-1', { role: 'verifier', state: 'working', tier: 'boost', workspaceMode: 'inherit' }),
      makeMember('verifier-2', { role: 'verifier', state: 'waiting', tier: 'boost', workspaceMode: 'inherit' }),
      makeMember('critic-ux', { role: 'critic', state: 'working', tier: 'boost', workspaceMode: 'inherit' }),
      makeMember('critic-db', { role: 'critic', state: 'waiting', tier: 'boost', workspaceMode: 'inherit' }),
    ]
    const board: BoardMessage[] = Array.from({ length: 12 }, (_, idx) => {
      const seq = idx + 21
      const target = members12[(idx + 1) % members12.length].name
      return makeMessage(seq, members12[idx % members12.length].name, `@${target} 推进协作阶段 #${seq}`, {
        mentions: [target],
        tag: idx % 3 === 0 ? 'checkpoint' : 'note',
      })
    })
    const hiveState = makeState({
      members: members12,
      board,
      boardHeadSeq: 32,
      truncatedBeforeSeq: 21,
    })

    const splitHtml = renderToStaticMarkup(<HiveDagView state={hiveState} defaultView="split" compact />)
    expect(splitHtml).toContain('aria-label="蜂巢协作拓扑，共 12 个节点"')
    expect(splitHtml).toContain('12 成员 · 6 工作中')
    // 10-char member names like "worker-api" render in full without premature truncation
    expect(splitHtml).toContain('>worker-api<')
    expect(splitHtml).toContain('worker-git，执行者，已停驻')
    expect(splitHtml).toContain('拖动回放消息序列')
    expect(splitHtml).toContain('当前仅回放已加载区间（#21–#32）')

    // Empty DAG & Empty Hive graceful Chinese fallbacks
    const emptyVisualState = makeState({ plan: [], members: [], board: [], boardHeadSeq: 0 })
    const emptySplitHtml = renderToStaticMarkup(<HiveDagView state={emptyVisualState} defaultView="split" />)
    expect(emptySplitHtml).toContain('暂无结构化任务依赖图')
    expect(emptySplitHtml).toContain('蜂巢尚未展开成员')
  })

  it('2.3 renders ScreenshotReel across 0, 1, and 4 frames with encoded artifact URLs, captions & compare readiness', () => {
    const emptyReelHtml = renderToStaticMarkup(<ScreenshotReel sessionId="sess-reel" board={[]} />)
    expect(emptyReelHtml).toContain('0 张')
    expect(emptyReelHtml).toContain('暂无验证截图')
    expect(emptyReelHtml).not.toContain('>前后对比<')

    const singleBoard: BoardMessage[] = [
      makeMessage(
        4,
        'worker-ui',
        'Screenshot: F:\\Code\\Ai产物\\Lingshu-swarm\\验证截图\\浅色首屏.png | 浅色模式右侧栏首屏像素走查',
        {
          screenshots: ['F:\\Code\\Ai产物\\Lingshu-swarm\\验证截图\\浅色首屏.png'],
        },
      ),
    ]
    const singleHtml = renderToStaticMarkup(<ScreenshotReel sessionId="sess-reel" board={singleBoard} />)
    expect(singleHtml).toContain('1 张')
    expect(singleHtml).toContain('浅色模式右侧栏首屏像素走查')
    expect(singleHtml).toContain('/api/dsh-swarm/artifact?sessionId=sess-reel&amp;path=')
    expect(singleHtml).not.toContain('前后对比')
    expect(singleHtml).not.toContain('上一张截图')

    const multiBoard: BoardMessage[] = [
      ...singleBoard,
      makeMessage(7, 'worker-ui', 'Screenshot: ./artifacts/dark-overview.webp — 深色总览对比帧', {
        screenshots: ['./artifacts/dark-overview.webp'],
      }),
      makeMessage(9, 'verifier', '@coordinator [done] 蜂巢拓扑与 Diff 弹窗截图通过', {
        tag: 'done',
        screenshots: [
          '/tmp/swarm-shots/hive-topology.png',
          'F:\\Code\\Ai产物\\Lingshu-swarm\\shots\\land-diff.svg',
        ],
      }),
    ]
    const multiHtml = renderToStaticMarkup(
      <ScreenshotReel sessionId="sess-reel" board={multiBoard} onJumpSeq={() => {}} />,
    )
    expect(multiHtml).toContain('4 张')
    expect(multiHtml).toContain('>单帧<')
    expect(multiHtml).toContain('>前后对比<')
    expect(multiHtml).toContain('上一张截图')
    expect(multiHtml).toContain('下一张截图')
    expect(multiHtml).toContain('aria-label="全屏放大预览"')
    expect(multiHtml).toContain('定位 #4')
    expect((multiHtml.match(/role="listitem"/g) ?? []).length).toBe(4)
  })

  it('2.4 survives extreme long CJK titles, 260-char Windows paths, and 300-char unbroken tokens without runtime error', () => {
    const hugeTitle = '超长标题压力测试：'.repeat(22)
    const hugePath = `F:\\Code\\Ai产物\\Lingshu-swarm\\.dsh-swarm\\worktrees\\worker-extreme\\${'deep_nested_dir\\'.repeat(12)}组件视图文件.tsx`
    const unbrokenToken = 'A'.repeat(320)

    const extremeState = makeState({
      title: hugeTitle,
      objective: `${hugeTitle} · ${unbrokenToken}`,
      members: [
        makeMember('worker-extreme', {
          workspacePath: hugePath,
          ownedPaths: [hugePath],
        }),
      ],
      plan: [
        makeTask('T-LONG-9999', hugeTitle, 'in_progress', {
          owner: 'worker-extreme',
          ownedPaths: [hugePath],
          acceptance: unbrokenToken,
        }),
      ],
      board: [
        makeMessage(1, 'worker-extreme', `${hugeTitle}\n${unbrokenToken}`, {
          screenshots: [hugePath.replace(/\.tsx$/, '.png')],
        }),
      ],
    })

    const { bridges } = makeMockBridges('sess-extreme', extremeState)
    for (const tab of ['overview', 'board', 'members', 'hive'] as readonly MainTab[]) {
      const html = renderToStaticMarkup(<SwarmPanel sessionId="sess-extreme" bridges={bridges} defaultTab={tab} />)
      expect(html.length).toBeGreaterThan(200)
    }
    const membersHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="sess-extreme" bridges={bridges} defaultTab="members" />,
    )
    expect(membersHtml).toContain('…/deep_nested_dir/deep_nested_dir/组件视图文件.tsx')
  })
})

// ---------------------------------------------------------------------------
// 3. Native DSH Surfaces & LandDiffModal Unified Diff / Conflict UX
// ---------------------------------------------------------------------------

describe('3. Native DSH Surfaces (SwarmDock, SwarmCommandCard, Activity Island) & LandDiffModal', () => {
  it('3.1 renders SwarmDock ONLY for active/paused states and returns null for idle/done/cancelled', () => {
    const noop = () => {}
    expect(renderToStaticMarkup(<SwarmDock sessionId="s1" state={null} openTab={noop} />)).toBe('')
    for (const inactiveStatus of ['idle', 'done', 'cancelled'] as readonly HandoffStatus[]) {
      expect(
        renderToStaticMarkup(<SwarmDock sessionId="s1" state={makeState({ status: inactiveStatus })} openTab={noop} />),
      ).toBe('')
    }

    const mockRpc = vi.fn() as unknown as NonNullable<Parameters<typeof SwarmDock>[0]['request']>
    const activeDock = renderToStaticMarkup(
      <SwarmDock sessionId="s1" state={makeState({ status: 'active', mode: 'boost' })} request={mockRpc} openTab={noop} />,
    )
    expect(activeDock).toContain('role="status"')
    expect(activeDock).toContain('Boost')
    expect(activeDock).toContain('执行中')
    expect(activeDock).toContain('任务 1/3')
    expect(activeDock).toContain('1 工作中')
    expect(activeDock).toContain('1 阻塞')
    expect(activeDock).toContain('aria-label="暂停蜂群协作"')
    expect(activeDock).toContain('打开协作面板')

    const pausedDock = renderToStaticMarkup(
      <SwarmDock sessionId="s1" state={makeState({ status: 'paused', mode: 'fast' })} request={mockRpc} openTab={noop} />,
    )
    expect(pausedDock).toContain('Fast')
    expect(pausedDock).toContain('已暂停')
    expect(pausedDock).toContain('aria-label="继续蜂群协作"')
  })

  it('3.2 renders SwarmCommandCard across running, active, paused, done & error outcomes with CLI mode inference', () => {
    const noop = () => {}

    const runningHtml = renderToStaticMarkup(
      <SwarmCommandCard
        sessionId="s1"
        commandName="handoff"
        node={{ args: '--boost 重构鉴权中间件', outcome: null }}
        state={null}
        openTab={noop}
      />,
    )
    expect(runningHtml).toContain('/handoff')
    expect(runningHtml).toContain('Boost 攻坚')
    expect(runningHtml).toContain('正在启动…')
    expect(runningHtml).toContain('重构鉴权中间件')
    expect(runningHtml).toContain('aria-busy="true"')
    expect(runningHtml).toContain('打开右侧协作面板')

    const activeCardHtml = renderToStaticMarkup(
      <SwarmCommandCard
        sessionId="s1"
        commandName="swarm"
        node={{ args: '--team 全链路改造', outcome: { kind: 'success', text: '已启动蜂群协作\n共拆分 3 个切片' } }}
        state={makeState({ status: 'active', mode: 'teamwork' })}
        openTab={noop}
      />,
    )
    expect(activeCardHtml).toContain('/swarm')
    expect(activeCardHtml).toContain('Teamwork 团队')
    expect(activeCardHtml).toContain('任务 1/3')
    expect(activeCardHtml).toContain('role="progressbar"')
    expect(activeCardHtml).toContain('aria-valuenow="33"')
    expect(activeCardHtml).toContain('查看输出')

    const errorCardHtml = renderToStaticMarkup(
      <SwarmCommandCard
        sessionId="s1"
        commandName="handoff"
        node={{ args: '--fast 测试', outcome: { kind: 'error', text: '当前工作区存在未解决的致命配置错误' } }}
        state={null}
        openTab={noop}
      />,
    )
    expect(errorCardHtml).toContain('data-state="error"')
    expect(errorCardHtml).toContain('执行失败')
    expect(errorCardHtml).toContain('当前工作区存在未解决的致命配置错误')
  })

  it('3.3 projects Session Activity Island items accurately and registers optional host surfaces defensively', () => {
    const onGoto = vi.fn()
    expect(projectSwarmActivityItems(null, onGoto)).toEqual([])
    expect(projectSwarmActivityItems(makeState({ status: 'idle' }), onGoto)).toEqual([])
    expect(projectSwarmActivityItems(makeState({ status: 'cancelled' }), onGoto)).toEqual([])

    const activeItems = projectSwarmActivityItems(makeState({ status: 'active' }), onGoto)
    expect(activeItems.some((i: SwarmActivityItem) => i.status === 'running' && i.text.includes('@worker-api'))).toBe(true)
    expect(activeItems.some((i: SwarmActivityItem) => i.status === 'attention' && i.text.includes('阻塞：'))).toBe(true)

    const pausedItems = projectSwarmActivityItems(makeState({ status: 'paused' }), onGoto)
    expect(pausedItems).toHaveLength(1)
    expect(pausedItems[0].status).toBe('waiting')
    expect(pausedItems[0].text).toContain('已暂停')

    const doneItems = projectSwarmActivityItems(makeState({ status: 'done' }), onGoto)
    expect(doneItems).toHaveLength(1)
    expect(doneItems[0].status).toBe('done')
    expect(doneItems[0].text).toContain('已完成')

    // Defensive registration when slots or sessionPanelActivities are missing or throw
    const { bridges, setProjected } = makeMockBridges('sess-island', makeState({ status: 'active' }))
    expect(() => registerSwarmSurfaces({}, bridges)()).not.toThrow()

    let capturedActivity: SwarmPanelActivityRegistration | undefined
    const registeredSlots: string[] = []
    const disposedCount = { count: 0 }

    const dispose = registerSwarmSurfaces(
      {
        slots: {
          inject: (name, ready) => {
            if (name === 'conversation.session.panel.activity.icon') {
              throw new Error('simulated missing optional slot')
            }
            return ready()
          },
          register: (spec) => {
            registeredSlots.push(`${spec.name}:${spec.key ?? spec.id ?? ''}`)
            return () => {
              disposedCount.count += 1
            }
          },
        },
        sessionPanelActivities: {
          register: (reg) => {
            capturedActivity = reg
            return () => {
              disposedCount.count += 1
            }
          },
        },
      },
      bridges,
    )

    expect(registeredSlots).toContain('conversation.input.dock:dsh-swarm')
    expect(registeredSlots).toContain('conversation.chat.commandview:handoff')
    expect(registeredSlots).toContain('conversation.chat.commandview:swarm')
    expect(capturedActivity?.title()).toBe('蜂群协作')
    expect(capturedActivity?.showOnIsland).toBe(true)

    const obs = capturedActivity!.observe('sess-island')
    const snap1 = obs.getSnapshot()
    const snap2 = obs.getSnapshot()
    expect(snap1).toBe(snap2) // Referentially stable when state unchanged

    let notified = 0
    const offObs = obs.subscribe(() => {
      notified += 1
    })
    setProjected(makeState({ status: 'paused' }))
    expect(notified).toBe(1)
    expect(obs.getSnapshot()[0]?.status).toBe('waiting')
    offObs()

    dispose()
    dispose() // Idempotent double-dispose
    expect(disposedCount.count).toBe(4)
  })

  it('3.4 parses quoted CJK/spaced unified diffs and renders LandDiffModal across clean, conflicted, truncated & failed previews', () => {
    const sampleDiff = [
      'diff --git "a/src/组件 面板/中文视图.tsx" "b/src/组件 面板/中文视图.tsx"',
      'new file mode 100644',
      '--- /dev/null',
      '+++ "b/src/组件 面板/中文视图.tsx"',
      '@@ -0,0 +1,3 @@',
      '+export function Banner() {',
      '+  return <div>蜂群协作已就绪</div>',
      '+}',
      'diff --git a/src/shared.ts b/src/shared.ts',
      '--- a/src/shared.ts',
      '+++ b/src/shared.ts',
      '@@ -10,3 +10,5 @@',
      ' export const version = 1',
      '-export const mode = "legacy"',
      '+<<<<<<< ours',
      '+export const mode = "swarm"',
      '+>>>>>>> theirs',
    ].join('\n')

    const parsed = parseUnifiedDiff(sampleDiff)
    expect(parsed).toHaveLength(2)
    expect(parsed[0].path).toBe('src/组件 面板/中文视图.tsx')
    expect(parsed[0].additions).toBe(3)
    expect(parsed[0].deletions).toBe(0)
    expect(parsed[0].hasConflictMarker).toBe(false)
    expect(parsed[1].path).toBe('src/shared.ts')
    expect(parsed[1].hasConflictMarker).toBe(true)

    const noopReq: LandDiffRpcRequest = vi.fn() as unknown as LandDiffRpcRequest
    expect(
      renderToStaticMarkup(
        <LandDiffModal open={false} sessionId="s1" workerName="worker-ui" request={noopReq} onClose={() => {}} />,
      ),
    ).toBe('')

    // 1) Clean preview
    const cleanPreview: LandPreviewResult = {
      ok: true,
      workerName: 'worker-ui',
      baseSha: '89abcdef01234567',
      stat: ' 1 file changed, 3 insertions(+)',
      diff: parsed[0].lines.map((l) => l.content).join('\n'),
      files: [{ status: 'A', path: 'src/组件 面板/中文视图.tsx' }],
      truncated: true,
    }
    const cleanHtml = renderToStaticMarkup(
      <LandDiffModal
        open
        sessionId="s1"
        workerName="worker-ui"
        workerRole="worker"
        workspacePath="F:\\Code\\Ai产物\\Lingshu-swarm\\.dsh-swarm\\worktrees\\worker-ui"
        ownedPaths={['src/组件 面板/']}
        request={noopReq}
        initialPreview={cleanPreview}
        onClose={() => {}}
      />,
    )
    expect(cleanHtml).toContain('role="dialog"')
    expect(cleanHtml).toContain('aria-modal="true"')
    expect(cleanHtml).toContain('预览并合入 @worker-ui')
    expect(cleanHtml).toContain('基准提交 89abcdef')
    expect(cleanHtml).toContain('+1 新增')
    expect(cleanHtml).toContain('role="group" aria-label="变更文件筛选"')
    expect(cleanHtml).toContain('aria-pressed="true"')
    expect(cleanHtml).toContain('预览已截断展示前段内容')
    expect(cleanHtml).toContain('确认合入主工作树')
    expect(cleanHtml).toContain('<kbd>Esc</kbd>')

    // 2) Pre-check merge conflict (`ok: true` with non-empty `error` from `worktrees.previewLand`)
    const conflictPreview: LandPreviewResult = {
      ...cleanPreview,
      truncated: false,
      error: '3-way 合并冲突：src/shared.ts 第 12 行与主工作树未提交修改重叠',
    }
    const conflictHtml = renderToStaticMarkup(
      <LandDiffModal
        open
        sessionId="s1"
        workerName="worker-ui"
        request={noopReq}
        initialPreview={conflictPreview}
        onClose={() => {}}
      />,
    )
    expect(conflictHtml).toContain('role="alert"')
    expect(conflictHtml).toContain('检测到潜在合入冲突（工作树已安全保留）')
    expect(conflictHtml).toContain('3-way 合并冲突：src/shared.ts 第 12 行与主工作树未提交修改重叠')
    // Diff body remains inspectable so user can examine exact conflicting hunks
    expect(conflictHtml).toContain('蜂群协作已就绪')

    // 3) Fatal preview failure (`ok: false`) disables confirm button and offers reload
    const failedHtml = renderToStaticMarkup(
      <LandDiffModal
        open
        sessionId="s1"
        workerName="worker-ui"
        request={noopReq}
        initialPreview={{
          ok: false,
          workerName: 'worker-ui',
          stat: '',
          diff: '',
          files: [],
          truncated: false,
          error: '工作树目录不存在或已被外部移除',
        }}
        onClose={() => {}}
      />,
    )
    expect(failedHtml).toContain('变更预览加载失败')
    expect(failedHtml).toContain('重新加载')
    expect(failedHtml).toMatch(/disabled=""[^>]*>[\s\S]*?确认合入主工作树/)

    // 4) Empty clean worktree disables confirm button gracefully
    const emptyTreeHtml = renderToStaticMarkup(
      <LandDiffModal
        open
        sessionId="s1"
        workerName="worker-ui"
        request={noopReq}
        initialPreview={{
          ok: true,
          workerName: 'worker-ui',
          stat: '',
          diff: '',
          files: [],
          truncated: false,
        }}
        onClose={() => {}}
      />,
    )
    expect(emptyTreeHtml).toContain('暂无未合入的变更')
  })
})

// ---------------------------------------------------------------------------
// 4. Client Plugin Wiring, PostCSS Responsive/A11y Audit & Bundle Hygiene
// ---------------------------------------------------------------------------

describe('4. Client Entrypoint Wiring, CSS Responsive/A11y Contracts & Bundle Hygiene', () => {
  it('4.1 wires dsh.client apply(ctx) slots, auto-opens once per active handoffId without fighting user close, and cleans up', async () => {
    expect(inject).toEqual(['slots', 'sidebarRightTabs', 'sidebarRight', 'connection'])

    const cleanups: Array<() => unknown> = []
    const slotRenderers = new Map<string, (props: Record<string, unknown>) => ReactElement>()
    const openedTabs: Array<{ sessionId: string; kind: string }> = []
    let registeredTabTitle = ''
    let registeredGuideTitle = ''
    let commandListener: ((sid: string, cmd: string, res: { kind: string }) => void) | undefined

    let projectionsBySession: Record<string, { values?: Record<string, unknown> }> = {}
    const sessionListeners = new Set<() => void>()
    const sessions: SwarmSessionsSource = {
      list: {
        getSnapshot: () => ({ projectionsBySession }),
        subscribe: (fn) => {
          sessionListeners.add(fn)
          return () => sessionListeners.delete(fn)
        },
      },
    }

    await apply({
      effect: (fn) => {
        const cleanup = fn()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
        return cleanup
      },
      inject: (deps, ready) => {
        if (deps[0] === 'commandUi') {
          ready({
            on: (_ev: string, cb: typeof commandListener) => {
              commandListener = cb
              return () => {}
            },
          })
        } else if (deps[0] === 'sessions') {
          ready({ sessions })
        } else if (deps[0] === 'uiWorkspace') {
          ready({ uiWorkspace: { openSession: () => {} } })
        }
      },
      connection: {
        rpc: {
          call: async (channel, method) => channel === '/lingshu' && method === 'catalog'
            ? { ok: true as const, value: ['memory', 'handoff'].map(id => ({
              id, status: 'ready', title: id, description: id, command: '/lingshu ' + id, requires: [],
            })) }
            : { ok: true as const, value: { state: null } },
        },
      },
      sidebarRight: {
        openTabIn: (sid, kind) => {
          openedTabs.push({ sessionId: sid, kind })
        },
      },
      sidebarRightTabs: {
        register: (spec) => {
          registeredTabTitle = spec.title('addr')
          registeredGuideTitle = spec.guide?.[0]?.title() ?? ''
          return () => {}
        },
      },
      slots: {
        inject: (_name, ready) => ready(),
        register: (spec, render) => {
          slotRenderers.set(`${spec.name}:${spec.key ?? spec.id ?? ''}`, render as (p: Record<string, unknown>) => ReactElement)
          return () => {}
        },
      },
    })

    expect(registeredTabTitle).toBe('蜂群协作')
    expect(slotRenderers.has('sidebar.right.pane.tab:lingshu')).toBe(true)
    expect(slotRenderers.has('conversation.session.header.actions:lingshu')).toBe(true)
    expect(registeredGuideTitle).toBe('蜂群协作')
    expect(slotRenderers.has('sidebar.right.pane.tab:dsh-swarm')).toBe(true)
    expect(slotRenderers.has('conversation.session.header.actions:dsh-swarm')).toBe(true)
    expect(slotRenderers.has('conversation.input.dock:dsh-swarm')).toBe(true)

    const HeaderBtn = slotRenderers.get('conversation.session.header.actions:dsh-swarm')!
    const headerBtnHtml = renderToStaticMarkup(<HeaderBtn sessionId="s-root" />)
    expect(headerBtnHtml).toContain('aria-label="蜂群协作"')

    // Command execution auto-opens tab
    commandListener?.('s-cmd', 'handoff', { kind: 'success' })
    expect(openedTabs).toEqual([{ sessionId: 's-cmd', kind: 'dsh-swarm' }])

    // Projection activation auto-opens ONCE per handoffId (subsequent board posts do NOT fight manual close)
    projectionsBySession = { 's-proj': { values: { dshSwarm: makeState({ handoffId: 'h-1', status: 'active' }) } } }
    for (const fn of sessionListeners) fn()
    for (const fn of sessionListeners) fn()
    expect(openedTabs.filter((x) => x.sessionId === 's-proj')).toHaveLength(1)

    // New handoffId on same session DOES auto-open once
    projectionsBySession = { 's-proj': { values: { dshSwarm: makeState({ handoffId: 'h-2', status: 'active' }) } } }
    for (const fn of sessionListeners) fn()
    expect(openedTabs.filter((x) => x.sessionId === 's-proj')).toHaveLength(2)

    for (const cleanup of cleanups) cleanup()
    expect(sessionListeners.size).toBe(0)
  })

  it('4.2 validates all 4 CSS stylesheets via PostCSS AST for narrow-sidebar responsiveness, specificity, CJK weights & reduced-motion', () => {
    const cssRelFiles = [
      'src/ui/tokens.css',
      'src/style.css',
      'src/ui/hive.css',
      'src/ui/surfaces.css',
    ] as const

    const rawByFile = new Map<string, string>()
    for (const rel of cssRelFiles) {
      const text = readFileSync(resolve(PKG_ROOT, rel), 'utf8')
      rawByFile.set(rel, text)
      // Must parse with zero PostCSS syntax errors and strict LF line endings
      expect(text.includes('\r'), `${rel} must use LF only`).toBe(false)
      const ast = postcss.parse(text, { from: rel })

      // Check zero DirectWrite-jitter non-standard numeric font-weights (like 550 or 650)
      ast.walkDecls(/^font-weight$/, (decl) => {
        if (/^\d+$/.test(decl.value.trim())) {
          expect(['400', '500', '600', '700']).toContain(decl.value.trim())
        }
      })

      // Check zero unscoped bare tag selectors outside :where()/:is()/descendant of .sw-* or body
      ast.walkRules((rule) => {
        if (rule.parent?.type === 'atrule' && (rule.parent as postcss.AtRule).name.endsWith('keyframes')) return
        for (const sel of rule.selectors) {
          const trimmed = sel.trim()
          expect(
            trimmed.includes('.sw-') || trimmed.startsWith('body'),
            `Selector "${trimmed}" in ${rel} must be scoped to .sw-* or body`,
          ).toBe(true)
        }
      })
    }

    const tokensCss = rawByFile.get('src/ui/tokens.css')!
    const styleCss = rawByFile.get('src/style.css')!
    const hiveCss = rawByFile.get('src/ui/hive.css')!
    const surfacesCss = rawByFile.get('src/ui/surfaces.css')!

    // Responsive container queries for narrow 320px-420px right-sidebars & squeezed center chat columns
    expect(styleCss).toContain('container-type: inline-size')
    expect(styleCss).toContain('@container (max-width: 380px)')
    expect(styleCss).toMatch(/\.sw-quick-mentions\s*\{[^}]*max-height:\s*54px/)

    expect(surfacesCss).toContain('container-type: inline-size')
    expect(surfacesCss).toContain('@container (max-width: 640px)')
    expect(surfacesCss).toMatch(/\.sw-dock-main\s*\{[^}]*overflow:\s*hidden/)

    // Zero rigid 300px grid overflow in narrow 320px sidebar split view
    expect(hiveCss).toContain('minmax(min(100%,')
    expect(hiveCss).not.toContain('minmax(300px, 1fr)')

    // Regression lock: zero high-specificity blanket `.sw-panel svg` / `.sw-reel-root button` traps
    expect(styleCss).not.toMatch(/^\s*\.sw-panel\s+svg\s*\{/m)
    expect(styleCss).not.toMatch(/^\s*\.sw-panel\s+button\s*\{/m)
    expect(hiveCss).not.toMatch(/^\s*\.sw-reel-root\s+button\b/m)

    // DSH superellipse override & reduced-motion compliance across bundled & standalone layers
    expect(tokensCss).toContain('corner-shape: round')
    expect(tokensCss).toContain('.sw-pill.sw-pill-role-coordinator')
    for (const selector of ['.sw-panel', '.sw-dock-wrap', '.sw-hv-root', '.sw-reel-root', '.sw-reel-lightbox']) {
      expect(tokensCss).toContain(selector)
    }
    for (const rel of ['src/ui/tokens.css', 'src/ui/hive.css', 'src/ui/surfaces.css'] as const) {
      expect(rawByFile.get(rel), `${rel} must honor prefers-reduced-motion`).toContain('prefers-reduced-motion: reduce')
    }
  })

  it('4.3 verifies bilingual locale parity (zh/en) and browser bundle hygiene (zero zod / zero node:* in lib/client.js)', () => {
    const zh = JSON.parse(readFileSync(resolve(PKG_ROOT, 'locale/zh.json'), 'utf8')) as Record<string, unknown>
    const en = JSON.parse(readFileSync(resolve(PKG_ROOT, 'locale/en.json'), 'utf8')) as Record<string, unknown>

    expect(Object.keys(zh)).toEqual(Object.keys(en))
    expect(Object.keys(zh.status as object)).toEqual(Object.keys(en.status as object))
    expect(Object.keys(zh.role as object)).toEqual(Object.keys(en.role as object))
    expect(Object.keys(zh.memberState as object)).toEqual(Object.keys(en.memberState as object))
    expect(Object.keys(zh.taskStatus as object)).toEqual(Object.keys(en.taskStatus as object))
    expect((zh.memberState as Record<string, string>).stopped).toBe('已停驻')
    expect((zh.status as Record<string, string>).paused).toBe('已暂停')

    const current = readFileSync(resolve(PKG_ROOT, 'dist/current.txt'), 'utf8').trim()
    const installed = JSON.parse(readFileSync(resolve(PKG_ROOT, 'dist', current), 'utf8'))
    const bundle = installed.client
    expect(bundle).toContain('export default function load(')
    expect(installed.style).toContain('.sw-panel')
    const core = readFileSync(resolve(PKG_ROOT, '../dsh-swarm/lib/client.js'), 'utf8')
    expect(core.startsWith('window.__ModuleLoader__.load(')).toBe(true)
    expect(core).not.toContain('蜂群协作')
    expect(bundle).not.toMatch(/require\(["']zod["']\)/)
    expect(bundle).not.toContain('ZodError')
    expect(bundle).not.toMatch(/require\(["']node:/)
  })
})

// ---------------------------------------------------------------------------
// 5. Phase C Flagship UI: SSE Multiplexing, Launchpad, Telemetry, Approvals & LandDiffModal
// ---------------------------------------------------------------------------

function makeTelemetryFrame(
  sessionId: string,
  overrides: Partial<LiveTelemetryFrame> = {},
): LiveTelemetryFrame {
  const workers: Record<string, LiveWorkerTelemetry> = overrides.workers ?? {
    'worker-api': {
      member: 'worker-api',
      phase: 'tool',
      currentTool: 'bash',
      targetSummary: 'vitest run test/unit.test.ts',
      step: 5,
      turnStartedAt: 1_766_000_000_000,
      lastActivityAt: 1_766_000_009_000,
      recentActions: [
        {
          tool: 'bash',
          targetSummary: 'vitest run test/unit.test.ts',
          startedAt: 1_766_000_001_000,
          ok: true,
        },
      ],
      tokens: { input: 2_000, cachedInput: 6_000, output: 800, reasoning: 0 },
      oscillationCount: 0,
    },
  }
  return {
    v: 1,
    sessionId,
    handoffId: 'hoff-phase-c',
    seq: 3,
    ts: 1_766_000_010_000,
    workers,
    tokenTotals: {
      input: 4_000,
      cachedInput: 12_000,
      output: 1_200,
      reasoning: 400,
      estimatedCostUsd: 0.0042,
    },
    cacheHitRate: 0.75,
    boostShare: 0.3,
    budgetPct: 0.85,
    shadowVerify: null,
    awaitingHuman: null,
    ...overrides,
  }
}

describe('5. Phase C Flagship UI: SSE Multiplexing, Telemetry, Launchpad, Approvals & Diff Controls', () => {
  it('5.1 multiplexes a single EventSource per sessionId, closes on last unsubscribe, and degrades silently without EventSource (SSR)', () => {
    const createdUrls: string[] = []
    const closedCount = { value: 0 }
    const listenersByType = new Map<string, Set<(ev: MessageEvent) => void>>()

    const store = createTelemetryStore({
      eventSourceFactory: (url) => {
        createdUrls.push(url)
        return {
          onopen: null,
          onmessage: null,
          onerror: null,
          addEventListener(type, fn) {
            const set = listenersByType.get(type) ?? new Set()
            set.add(fn)
            listenersByType.set(type, set)
          },
          removeEventListener(type, fn) {
            listenersByType.get(type)?.delete(fn)
          },
          close() {
            closedCount.value += 1
          },
        }
      },
    })

    let hitsA = 0
    let hitsB = 0
    const unsubA = store.subscribe('sess-mux', () => { hitsA += 1 })
    const unsubB = store.subscribe('sess-mux', () => { hitsB += 1 })

    // Strictly ONE EventSource opened for two concurrent consumers!
    expect(createdUrls).toEqual(['/api/dsh-swarm/events?sessionId=sess-mux'])
    expect(store.getSnapshot('sess-mux')).toBeNull()

    const frame = makeTelemetryFrame('sess-mux')
    for (const fn of listenersByType.get('telemetry') ?? []) {
      fn({ data: JSON.stringify(frame) } as MessageEvent)
    }
    expect(hitsA).toBe(1)
    expect(hitsB).toBe(1)
    expect(store.getSnapshot('sess-mux')?.cacheHitRate).toBe(0.75)

    // Unsubscribing one consumer keeps connection alive; unsubscribing the last closes it
    unsubA()
    expect(closedCount.value).toBe(0)
    unsubB()
    expect(closedCount.value).toBe(1)
    store.dispose()

    // SSR degradation without EventSource never throws
    const prevEs = (globalThis as { EventSource?: unknown }).EventSource
    try {
      delete (globalThis as { EventSource?: unknown }).EventSource
      const ssrStore = createTelemetryStore()
      const off = ssrStore.subscribe('sess-ssr', () => {})
      expect(ssrStore.getSnapshot('sess-ssr')).toBeNull()
      off()
      ssrStore.dispose()
    } finally {
      if (prevEs !== undefined) {
        (globalThis as { EventSource?: unknown }).EventSource = prevEs
      }
    }
  })

  it('5.2 renders Chinese interactive 4-mode empty launchpad and exportReport / token-cache / budget dashboard', () => {
    const emptyHarness = makeMockBridges('sess-launch', null)
    const launchHtml = renderToStaticMarkup(<SwarmPanel sessionId="sess-launch" bridges={emptyHarness.bridges} />)
    expect(launchHtml).toContain('Swarm 智能蜂群')
    expect(launchHtml).toContain('Teamwork 依赖协作')
    expect(launchHtml).toContain('Boost 深度质询')
    expect(launchHtml).toContain('Fast 极速直办')

    const activeState = makeState({
      status: 'active',
      members: [
        makeMember('coordinator', { role: 'coordinator', state: 'waiting', workspaceMode: 'inherit' }),
        makeMember('worker-api', {
          role: 'worker',
          state: 'working',
          workspaceMode: 'tree',
          tier: 'boost',
          boostEffective: true,
        }),
        makeMember('worker-landed', {
          role: 'worker',
          state: 'waiting',
          workspaceMode: 'tree',
          landed: true,
          lastLandId: 'land-abc123',
        }),
        makeMember('worker-fallback', {
          role: 'worker',
          state: 'working',
          workspaceMode: 'tree',
          tier: 'boost',
          boostEffective: false,
        }),
      ],
    })
    const activeHarness = makeMockBridges('sess-c', activeState)
    const frame = makeTelemetryFrame('sess-c', {
      awaitingHuman: {
        kind: 'approval',
        id: 'appr-1',
        member: 'worker-api',
        summary: '运行高危迁移脚本',
        expiresAt: new Date(Date.now() + 55_000).toISOString(),
        expiresAtMs: Date.now() + 55_000,
      },
      shadowVerify: {
        member: 'worker-landed',
        phase: 'verifying',
        command: 'tsc --noEmit',
        tailLines: ['Checking packages/dsh-swarm...'],
      },
    })
    const bridgesWithTel: ClientBridges = {
      ...activeHarness.bridges,
      subscribeTelemetry: () => () => {},
      getTelemetrySnapshot: () => frame,
    }

    const overviewHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="sess-c" bridges={bridgesWithTel} defaultTab="overview" />,
    )
    expect(overviewHtml).toContain('导出报告')
    expect(overviewHtml).toContain('75%') // cache hit rate
    expect(overviewHtml).toContain('30%') // boost share
    expect(overviewHtml).toContain('允许一次')
    expect(overviewHtml).toContain('拒绝')
    expect(overviewHtml).toContain('运行高危迁移脚本')

    // Members tab: inline live activity drawer toggle, Unland, Steer, boostEffective distinction
    const membersHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="sess-c" bridges={bridgesWithTel} defaultTab="members" />,
    )
    expect(membersHtml).toContain('实时动态')
    expect(membersHtml).toContain('撤销此次合入')
    expect(membersHtml).toContain('插话改向')
    expect(membersHtml).toContain('驳回重做')
    expect(membersHtml).toContain('Boost 已生效')
    expect(membersHtml).toContain('Boost 回退默认')

    // Verify both the confirmation text and the action that submits it.
    const clientSrc = ['Header.tsx', 'MemberRow.tsx', 'panel-actions.ts']
      .map(file => readFileSync(resolve(PKG_ROOT, 'src/features/handoff', file), 'utf8')).join('\n')
    expect(clientSrc).toContain('确认丢弃并终止')
    expect(clientSrc).toContain('discardUnlanded')
    expect(clientSrc).toContain('先导出报告')
    expect(clientSrc).toContain("'exportReport'")
  })

  it('5.3 lights up Activity Island orange attention from lightweight dshSwarmSummary & renders SwarmDock 60s approval/question banners', () => {
    const onGoto = vi.fn()
    const summaryQuestion: SwarmSummaryView = {
      handoffId: 'h-sum-1',
      status: 'active',
      mode: 'swarm',
      title: '后台等待确认',
      activeCount: 1,
      waitingCount: 1,
      blockedCount: 0,
      unlandedCount: 1,
      doneTasks: 0,
      totalTasks: 2,
      awaitingHuman: { kind: 'question', id: 'q-1', summary: '请选择缓存策略' },
      tokenTotals: { input: 500, cachedInput: 1000, output: 200, reasoning: 0, estimatedCostUsd: 0.001 },
      budgetPct: 0.2,
      updatedAt: 1_766_000_000_000,
    }
    const itemsQ = projectSwarmSummaryActivityItems(summaryQuestion, onGoto)
    expect(itemsQ.some(i => i.status === 'attention' && i.text.includes('等待您确认'))).toBe(true)

    const summaryApproval: SwarmSummaryView = {
      ...summaryQuestion,
      awaitingHuman: {
        kind: 'approval',
        id: 'a-1',
        member: 'w1',
        summary: '执行 git push',
        expiresAtMs: Date.now() + 45_000,
      },
    }
    const itemsA = projectSwarmSummaryActivityItems(summaryApproval, onGoto)
    expect(itemsA.some(i => i.status === 'attention' && i.text.includes('待审批'))).toBe(true)

    // SwarmDock approval countdown + live ticker + KV-cache pill
    const mockReq = vi.fn() as unknown as NonNullable<Parameters<typeof SwarmDock>[0]['request']>
    const dockApprovalHtml = renderToStaticMarkup(
      <SwarmDock
        sessionId="s-dock"
        state={makeState({ status: 'active' })}
        telemetry={makeTelemetryFrame('s-dock', { awaitingHuman: summaryApproval.awaitingHuman })}
        summary={summaryApproval}
        request={mockReq}
        openTab={() => {}}
      />,
    )
    expect(dockApprovalHtml).toContain('允许一次')
    expect(dockApprovalHtml).toContain('拒绝')
    expect(dockApprovalHtml).toContain('执行 git push')
    expect(dockApprovalHtml).toContain('75%')

    // SwarmCommandCard finished state shows exportReport button
    const doneCardHtml = renderToStaticMarkup(
      <SwarmCommandCard
        sessionId="s-card"
        commandName="handoff"
        node={{ args: '交付任务', outcome: { kind: 'success', text: '已完成' } }}
        state={makeState({ status: 'done' })}
        summary={{ ...summaryQuestion, status: 'done', awaitingHuman: null }}
        request={mockReq}
        openTab={() => {}}
      />,
    )
    expect(doneCardHtml).toContain('导出报告')
  })

  it('5.4 upgrades LandDiffModal with file checkboxes, scope/artifact warning badges, conflict disable + send-back, lazy diff & shadow verify progress', () => {
    const noopReq: LandDiffRpcRequest = vi.fn() as unknown as LandDiffRpcRequest
    const preview: LandPreviewResult = {
      ok: true,
      workerName: 'worker-ui',
      baseSha: 'abcdef1234567890',
      stat: '2 files changed',
      diff: 'diff --git a/src/ui.ts b/src/ui.ts\n--- a/src/ui.ts\n+++ b/src/ui.ts\n@@ -1 +1 @@\n-a\n+<<<<<<< ours\n',
      files: [
        { status: 'M', path: 'src/other.ts', ownedPathWarning: true, truncated: true },
        { status: 'A', path: 'dist/out.js', buildArtifactWarning: true },
      ],
      truncated: true,
      error: '合并冲突：src/other.ts',
    }
    const shadowVerify: ShadowVerifyStatus = {
      member: 'worker-ui',
      phase: 'verifying',
      command: 'pnpm typecheck',
      tailLines: ['tsc --noEmit in progress'],
    }
    const html = renderToStaticMarkup(
      <LandDiffModal
        open
        sessionId="s-land"
        workerName="worker-ui"
        ownedPaths={['src/ui.ts']}
        shadowVerify={shadowVerify}
        request={noopReq}
        initialPreview={preview}
        onClose={() => {}}
      />,
    )

    expect(html).toContain('type="checkbox"')
    expect(html).toContain('超出职责路径')
    expect(html).toContain('疑似构建产物')
    expect(html).toContain('加载完整 Diff')
    expect(html).toContain('跳过影子验证直接合入')
    expect(html).toContain('pnpm typecheck')
    expect(html).toContain('自动消解冲突')
    // Blind confirm button MUST be disabled during conflict!
    expect(html).toMatch(/disabled=""[^>]*>[\s\S]*?确认合入/)
  })

  it('5.5 renders HiveDagView with live telemetry step pills, shadow verify strip, boostEffective & cross-tab drawer actions', () => {
    const state = makeState({
      members: [
        makeMember('coordinator', { role: 'coordinator', state: 'working', workspaceMode: 'inherit' }),
        makeMember('worker-api', {
          role: 'worker',
          state: 'working',
          workspaceMode: 'tree',
          tier: 'boost',
          boostEffective: true,
          landed: false,
        }),
      ],
    })
    const frame = makeTelemetryFrame('s-hive')
    const shadowVerify: ShadowVerifyStatus = {
      member: 'worker-api',
      phase: 'verifying',
      command: 'vitest run',
    }
    const hiveLiveHtml = renderToStaticMarkup(
      <HiveDagView
        state={state}
        defaultView="hive"
        liveTelemetry={frame.workers}
        shadowVerify={null}
        onFilterMember={() => {}}
        onPreviewLand={() => {}}
        onSteerMember={() => {}}
      />,
    )
    expect(hiveLiveHtml).toContain('sw-hive-telemetry-ring')
    expect(hiveLiveHtml).toContain('Boost 已生效')

    const hiveVerifyHtml = renderToStaticMarkup(
      <HiveDagView
        state={state}
        defaultView="hive"
        liveTelemetry={frame.workers}
        shadowVerify={shadowVerify}
        onFilterMember={() => {}}
        onPreviewLand={() => {}}
        onSteerMember={() => {}}
      />,
    )
    expect(hiveVerifyHtml).toContain('sw-hive-verify-ring')
    expect(hiveVerifyHtml).toContain('sw-hive-hex-live')
    expect(hiveVerifyHtml).toContain('vitest run')
    expect(hiveVerifyHtml).toContain('影子集成验证中')

    // When `defaultView` is omitted on a narrow initial render with tasks, it adapts to single-view `dag` (not split)
    const adaptiveHtml = renderToStaticMarkup(
      <HiveDagView
        state={state}
        liveTelemetry={frame.workers}
        shadowVerify={shadowVerify}
      />,
    )
    expect(adaptiveHtml).toContain('sw-dag-node')
    expect(adaptiveHtml).toContain('影子集成验证中')
    expect(adaptiveHtml).not.toContain('sw-hive-telemetry-ring')

    const clientSrc = ['Panel.tsx', 'Overview.tsx']
      .map(file => readFileSync(resolve(PKG_ROOT, 'src/features/handoff', file), 'utf8')).join('\n')
    expect(clientSrc).not.toMatch(/<HiveDagView[\s\S]*?defaultView="split"/)
    // Responsive <640px threshold verified inside HiveDagView
    const hiveSrc = readFileSync(resolve(PKG_ROOT, 'src/ui/HiveDagView.tsx'), 'utf8')
    expect(hiveSrc).toContain('640')
  })

  it('5.6 enforces Progressive Disclosure & Overflow Menu anti-regression contracts (members, header, telemetry collapse, SwarmDock & HiveDagView)', () => {
    const membersState = makeState({
      status: 'active',
      members: [
        makeMember('coordinator', { role: 'coordinator', state: 'waiting', workspaceMode: 'inherit' }),
        makeMember('worker-unlanded', { role: 'worker', state: 'working', workspaceMode: 'tree', landed: false }),
        makeMember('worker-landed', { role: 'worker', state: 'waiting', workspaceMode: 'tree', landed: true, lastLandId: 'land-99' }),
        makeMember('verifier-1', { role: 'verifier', state: 'waiting', workspaceMode: 'inherit', tier: 'boost', boostEffective: true }),
      ],
    })
    const lowBudgetFrame = makeTelemetryFrame('s-pd', { budgetPct: 0.35 })
    const highBudgetFrame = makeTelemetryFrame('s-pd', { budgetPct: 0.85 })

    const makeBridgesWith = (frame: LiveTelemetryFrame): ClientBridges => ({
      ...makeMockBridges('s-pd', membersState).bridges,
      subscribeTelemetry: () => () => {},
      getTelemetrySnapshot: () => frame,
    })

    // 1) Members tab: <= 2 directly visible action buttons per card; secondary/danger actions live inside hidden role="menu"
    const membersHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="s-pd" bridges={makeBridgesWith(lowBudgetFrame)} defaultTab="members" />,
    )
    const memberActionSections = membersHtml.split('<div class="sw-member-actions">').slice(1)
    expect(memberActionSections).toHaveLength(4)
    for (const rawSection of memberActionSections) {
      // Only inspect buttons before the card's overflow menu wrapper (or before closing the action row)
      const menuStart = rawSection.indexOf('<div class="sw-menu-wrap')
      const beforeMenu = menuStart >= 0 ? rawSection.slice(0, menuStart) : rawSection.slice(0, rawSection.indexOf('</div>'))
      const directButtons = beforeMenu.match(/<button\b/g) ?? []
      expect(directButtons.length).toBeLessThanOrEqual(2)
    }
    expect(membersHtml).toMatch(/<div[^>]*role="menu"[^>]*hidden=""/)
    // Extract all hidden menu popovers (splitting cleanly so inner `<div role="separator"></div>` never truncates match)
    const menuContents = membersHtml
      .split(/<div[^>]*role="menu"[^>]*hidden=""[^>]*>/)
      .slice(1)
      .map((s) => s.split('</div></div>')[0])
      .join('\n')
    expect(menuContents).toContain('驳回重做')
    expect(menuContents).toContain('升档 Boost')
    expect(menuContents).toContain('撤销此次合入')
    expect(menuContents).toContain('查看会话（只读）')
    expect(menuContents).toContain('终止')

    // 2) Header `.sw-controls`: exactly 1 primary button + `···` overflow menu
    const overviewLowHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="s-pd" bridges={makeBridgesWith(lowBudgetFrame)} defaultTab="overview" />,
    )
    const controlsMatch = /<div class="sw-controls">([\s\S]*?)<div class="sw-menu-wrap/.exec(overviewLowHtml)
    expect(controlsMatch).not.toBeNull()
    expect((controlsMatch![1].match(/<button\b/g) ?? []).length).toBe(1)
    expect(overviewLowHtml).toContain('aria-label="更多协作操作"')
    expect(overviewLowHtml).toContain('aria-haspopup="menu"')

    // 3) Overview `Token · KV 缓存` details collapse when budget < 80% and auto-expand when >= 80%
    expect(overviewLowHtml).toMatch(/<div class="sw-telemetry-details"[^>]*hidden=""/)
    const overviewHighHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="s-pd" bridges={makeBridgesWith(highBudgetFrame)} defaultTab="overview" />,
    )
    expect(overviewHighHtml).toContain('sw-telemetry-details')
    expect(overviewHighHtml).not.toMatch(/<div class="sw-telemetry-details"[^>]*hidden=""/)

    // 4) SwarmDock hides `0 工作中` noise and uses concise `缓存 X%` + `打开面板`
    const idleWorkersState = makeState({
      status: 'active',
      members: [
        makeMember('coordinator', { role: 'coordinator', state: 'waiting', workspaceMode: 'inherit' }),
        makeMember('worker-1', { role: 'worker', state: 'waiting', workspaceMode: 'tree' }),
      ],
    })
    const mockReq = vi.fn() as unknown as NonNullable<Parameters<typeof SwarmDock>[0]['request']>
    const dockHtml = renderToStaticMarkup(
      <SwarmDock
        sessionId="s-pd"
        state={idleWorkersState}
        telemetry={lowBudgetFrame}
        request={mockReq}
        openTab={() => {}}
      />,
    )
    expect(dockHtml).not.toContain('0 工作中')
    expect(dockHtml).toContain('缓存 75%')
    expect(dockHtml).toContain('>打开面板<')

    // 5) HiveDagView inspector/drawer enforces single-line `.sw-hv-quick-actions` + `···` overflow menu
    const hiveSrc = readFileSync(resolve(PKG_ROOT, 'src/ui/HiveDagView.tsx'), 'utf8')
    expect(hiveSrc).toContain('sw-hv-quick-actions')
    expect(hiveSrc).toContain('HiveOverflowMenu')
    expect(hiveSrc).toContain('if (e.defaultPrevented) return')
  })

  it('5.7 locks Google Antigravity PixelBee SVG engine & native swarm_board visual contracts across all surfaces', () => {
    // 1) Pure SSR-safe 22x18 SVG PixelBee engine & deterministic queen/worker tile styles
    const queenSvg = renderToStaticMarkup(<PixelBee name="coordinator" isQueen state="working" scale={2} bobbing />)
    expect(queenSvg).toContain('viewBox="0 0 22 18"')
    expect(queenSvg).toContain('sw-bee-svg')
    expect(queenSvg).toContain('sw-bee-wing-f0')
    expect(queenSvg).toContain('sw-bee-wing-f1')
    expect(queenSvg).toContain('sw-bee-working')
    expect(queenSvg).toContain('width="44"')
    expect(queenSvg).toContain('height="36"')
    expect(getBeeTileStyle('coordinator', true)).toMatchObject({
      backgroundColor: 'var(--sw-queen-tile)',
      backgroundImage: 'var(--sw-queen-pattern)',
    })
    const workerSvg = renderToStaticMarkup(<PixelBee name="worker-api" state="paused" scale={1} />)
    expect(workerSvg).toContain('viewBox="0 0 22 18"')
    expect(workerSvg).toContain('width="22"')
    expect(workerSvg).toContain('height="18"')
    expect(getBeeAccentColor('worker-api')).not.toBe(getBeeAccentColor('coordinator', true))

    // 2) Overview: Goal Hero queen tile, embedded compact `previewOnly` hive (no replay scrubber), no legacy 2x2 KPI grid
    const richState = makeState({
      members: [
        makeMember('coordinator', { role: 'coordinator', state: 'working', workspaceMode: 'inherit' }),
        makeMember('worker-api', { role: 'worker', state: 'working', workspaceMode: 'tree' }),
        makeMember('worker-old', { role: 'worker', state: 'killed', killReason: '已回收工作树' }),
      ],
    })
    const { bridges } = makeMockBridges('s-ag', richState)
    const overviewHtml = renderToStaticMarkup(<SwarmPanel sessionId="s-ag" bridges={bridges} defaultTab="overview" />)
    expect(overviewHtml).toContain('sw-bee-tile-queen')
    expect(overviewHtml).toContain('viewBox="0 0 22 18"')
    expect(overviewHtml).toContain('查看完整蜂巢')
    expect(overviewHtml).toContain('AI 交接简报')
    expect(overviewHtml).toContain('下一步')
    expect(overviewHtml).toContain('复制给 AI')
    expect(overviewHtml).not.toContain('sw-hive-replay') // previewOnly hides replay toolbar inside Overview embed
    expect(overviewHtml).not.toContain('sw-kpi-grid')

    // 3) Board: borderless hover rows with 32x28 `sw-bee-tile-sm` pixel bee avatars
    const boardHtml = renderToStaticMarkup(<SwarmPanel sessionId="s-ag" bridges={bridges} defaultTab="board" />)
    expect(boardHtml).toContain('sw-bee-tile-sm')
    expect(boardHtml).toContain('viewBox="0 0 22 18"')

    // 4) Members: 2x `sw-bee-tile-md` avatars & retired/killed group collapsed via native `hidden=""`
    const membersHtml = renderToStaticMarkup(<SwarmPanel sessionId="s-ag" bridges={bridges} defaultTab="members" />)
    expect(membersHtml).toContain('sw-bee-tile-md')
    expect(membersHtml).toContain('width="44"')
    expect(membersHtml).toContain('height="36"')
    expect(membersHtml).toMatch(/<div[^>]*hidden=""[^>]*>[\s\S]*?worker-old/)

    // 5) Surfaces integration: SwarmDock, SwarmCommandCard & LandDiffModal all render PixelBee SVG badges
    const mockReq = vi.fn() as unknown as NonNullable<Parameters<typeof SwarmDock>[0]['request']>
    const dockHtml = renderToStaticMarkup(
      <SwarmDock sessionId="s-ag" state={richState} request={mockReq} openTab={() => {}} />,
    )
    expect(dockHtml).toContain('viewBox="0 0 22 18"')

    const cardHtml = renderToStaticMarkup(
      <SwarmCommandCard
        sessionId="s-ag"
        commandName="handoff"
        node={{ args: '复刻反重力蜜蜂 UI', outcome: null }}
        state={richState}
        openTab={() => {}}
      />,
    )
    expect(cardHtml).toContain('sw-bee-tile-queen')
    expect(cardHtml).toContain('viewBox="0 0 22 18"')

    const noopLandReq: LandDiffRpcRequest = vi.fn() as unknown as LandDiffRpcRequest
    const modalHtml = renderToStaticMarkup(
      <LandDiffModal
        open
        sessionId="s-ag"
        workerName="worker-api"
        request={noopLandReq}
        initialPreview={{ ok: true, workerName: 'worker-api', stat: '', diff: '', files: [], truncated: false }}
        onClose={() => {}}
      />,
    )
    expect(modalHtml).toContain('sw-bee-tile-sm')
    expect(modalHtml).toContain('viewBox="0 0 22 18"')
  })

  it('5.8 verifies Phase D EnvDrawer, TriageInbox Choice Cards, progressive #channel bar, runtime chips & overflow actions', () => {
    const noopEnvReq = vi.fn() as unknown as Parameters<typeof EnvDrawer>[0]['request']
    // 1) EnvDrawer closed state emits ZERO tablist / ZERO dialog chrome
    const closedDrawerHtml = renderToStaticMarkup(
      <EnvDrawer open={false} sessionId="s-d" request={noopEnvReq} onClose={() => {}} />,
    )
    expect(closedDrawerHtml).toBe('')
    expect(closedDrawerHtml).not.toContain('role="tablist"')

    // 2) EnvDrawer open state renders 3 tabs (`模型路由`, `异构 Agent`, `执行底座`)
    const openRoutingHtml = renderToStaticMarkup(
      <EnvDrawer open sessionId="s-d" request={noopEnvReq} defaultTab="routing" onClose={() => {}} />,
    )
    expect(openRoutingHtml).toContain('role="tablist"')
    expect(openRoutingHtml).toContain('模型路由')
    expect(openRoutingHtml).toContain('异构 Agent')
    expect(openRoutingHtml).toContain('执行底座')
    expect(openRoutingHtml).toContain('均衡默认')

    // 3) TriageInbox returns null (0 height) when nothing needs attention
    const emptyTriageHtml = renderToStaticMarkup(
      <TriageInbox
        pendingQuestion={null}
        awaitingHuman={null}
        routeHealth={[]}
        plan={[]}
        members={[]}
        nowMs={1_766_000_000_000}
        busy={false}
        onAnswerQuestion={() => {}}
        onResolveApproval={() => {}}
        onFocusQuestion={() => {}}
        onOpenEnvDrawer={() => {}}
        onPreviewLand={() => {}}
      />,
    )
    expect(emptyTriageHtml).toBe('')

    // 4) TriageInbox renders 3-stage Needs you with 44px Choice Cards when pendingQuestion/open circuit/unlanded tree exist
    const richTriageHtml = renderToStaticMarkup(
      <TriageInbox
        pendingQuestion={{
          id: 'pq-1',
          sessionId: 's-d',
          prompt: '请选择前端状态库方案',
          options: [
            { id: 'opt-1', label: 'Zustand 轻量方案', recommended: true },
            { id: 'opt-2', label: 'Redux Toolkit' },
          ],
          multiSelect: false,
          createdAt: 1_766_000_000_000,
        }}
        awaitingHuman={null}
        routeHealth={[
          {
            routeKey: 'deepseek/deepseek-chat',
            provider: 'deepseek',
            model: 'deepseek-chat',
            state: 'open',
            consecutiveFailures: 3,
            totalRequests: 5,
            totalSuccesses: 2,
            totalFailures: 3,
            successRate: 0.4,
            avgTtftMs: null,
            avgTokensPerSec: null,
            lastLatencyMs: null,
            priority: 1,
          },
        ]}
        plan={[makeTask('T-blk', '修复熔断器', 'blocked')]}
        members={[makeMember('w-wt', { role: 'worker', state: 'waiting', workspaceMode: 'tree', landed: false })]}
        nowMs={1_766_000_000_000}
        busy={false}
        onAnswerQuestion={() => {}}
        onResolveApproval={() => {}}
        onFocusQuestion={() => {}}
        onOpenEnvDrawer={() => {}}
        onPreviewLand={() => {}}
      />,
    )
    expect(richTriageHtml).toContain('sw-choice-card')
    expect(richTriageHtml).toContain('Zustand 轻量方案')
    expect(richTriageHtml).toContain('已熔断')
    expect(richTriageHtml).toContain('预览并合入')

    // 5) Progressive `#channel` bar: hidden when only `main`, visible when non-`main` exists
    const mainOnlyState = makeState({
      members: [
        makeMember('coordinator', { role: 'coordinator', state: 'waiting', workspaceMode: 'inherit' }),
        makeMember('w-claude', {
          role: 'worker',
          state: 'working',
          workspaceMode: 'tree',
          agentRuntime: 'claude',
          agentEnv: 'wsl',
        }),
      ],
    })
    const mainBoardHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="s-ch" bridges={makeMockBridges('s-ch', mainOnlyState).bridges} defaultTab="board" />,
    )
    expect(mainBoardHtml).not.toContain('sw-channels')

    const multiChannelState = makeState({
      ...mainOnlyState,
      board: [
        makeMessage(1, 'coordinator', '主线启动'),
        makeMessage(2, 'w-claude', '并行评审结论', { channel: 'review' }),
      ],
      boardHeadSeq: 2,
    })
    const multiBoardHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="s-ch" bridges={makeMockBridges('s-ch', multiChannelState).bridges} defaultTab="board" />,
    )
    expect(multiBoardHtml).toContain('sw-channels')
    expect(multiBoardHtml).toContain('#review')

    // 6) `.sw-runtime-chip` on member card, HiveDagView & LandDiffModal + overflow menu `切换模型/线路` & `接力给其他 Agent`
    const membersHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="s-ch" bridges={makeMockBridges('s-ch', mainOnlyState).bridges} defaultTab="members" />,
    )
    expect(membersHtml).toContain('sw-runtime-chip')
    expect(membersHtml).toContain('Claude · WSL')
    expect(membersHtml).toContain('切换模型/线路')
    expect(membersHtml).toContain('接力给其他 Agent')

    const hiveHtml = renderToStaticMarkup(<HiveDagView state={mainOnlyState} defaultView="hive" />)
    expect(hiveHtml).toContain('sw-hive-runtime-chip')

    const noopLandReq: LandDiffRpcRequest = vi.fn() as unknown as LandDiffRpcRequest
    const modalChipHtml = renderToStaticMarkup(
      <LandDiffModal
        open
        sessionId="s-ch"
        workerName="w-claude"
        workerAgentRuntime="claude"
        workerAgentEnv="wsl"
        request={noopLandReq}
        initialPreview={{ ok: true, workerName: 'w-claude', stat: '', diff: '', files: [], truncated: false }}
        onClose={() => {}}
      />,
    )
    expect(modalChipHtml).toContain('sw-runtime-chip')
    expect(modalChipHtml).toContain('Claude · WSL')
  })

  it('5.9 verifies EnvDrawer default runtime card (WSL2 ext4 / pwsh 7) and HiveDagView active step pill geometry', () => {
    const noopEnvReq = vi.fn() as unknown as Parameters<typeof EnvDrawer>[0]['request']

    // 1) EnvDrawer `runtime` tab SSR renders default runtime card shell
    const runtimeTabHtml = renderToStaticMarkup(
      <EnvDrawer open sessionId="s-rt" request={noopEnvReq} defaultTab="runtime" onClose={() => {}} />,
    )
    expect(runtimeTabHtml).toContain('sw-drawer-card-runtime')
    expect(runtimeTabHtml).toContain('当前生效默认底座')
    expect(runtimeTabHtml).toContain('PowerShell 7 执行层')
    expect(runtimeTabHtml).toContain('WSL2 ext4 隔离底座')

    // Verify all resolved runtime labels & fallback badges exist in EnvDrawer source (non-SSR effect state)
    const envDrawerSrc = readFileSync(resolve(PKG_ROOT, 'src/ui/EnvDrawer.tsx'), 'utf8')
    expect(envDrawerSrc).toContain('默认底座：WSL2 ext4（自动优先）')
    expect(envDrawerSrc).toContain('宿主机 pwsh 7')
    expect(envDrawerSrc).toContain('默认底座：${hostName}')
    expect(envDrawerSrc).toContain('自动回退')
    expect(envDrawerSrc).toContain('手动固定')
    expect(envDrawerSrc).toContain('sw-drawer-default-line')

    // 2) HiveDagView active step pill (`.sw-hive-step-pill`) & verify variant (`sw-hive-step-pill-verify`)
    const stepState = makeState({
      status: 'active',
      members: [
        makeMember('coordinator', { role: 'coordinator', state: 'waiting', workspaceMode: 'inherit' }),
        makeMember('w-math', { role: 'worker', state: 'working', workspaceMode: 'tree' }),
        makeMember('w-ver', { role: 'worker', state: 'waiting', workspaceMode: 'tree' }),
      ],
    })
    const stepTel = makeTelemetryFrame('s-rt', {
      workers: {
        'w-math': {
          member: 'w-math',
          phase: 'tool',
          currentTool: 'bash',
          targetSummary: 'node --test',
          step: 12,
          turnStartedAt: 1_766_000_000_000,
          lastActivityAt: 1_766_000_005_000,
          recentActions: [],
          tokens: { input: 1000, cachedInput: 500, output: 100, reasoning: 0 },
          oscillationCount: 0,
        },
      },
      shadowVerify: {
        member: 'w-ver',
        phase: 'verifying',
        command: 'node --test',
        tailLines: [],
      },
    })
    const hiveStepHtml = renderToStaticMarkup(
      <HiveDagView
        state={stepState}
        liveTelemetry={stepTel.workers}
        shadowVerify={stepTel.shadowVerify}
        defaultView="hive"
      />,
    )
    expect(hiveStepHtml).toContain('sw-hive-step-pill')
    expect(hiveStepHtml).toContain('12步')
    expect(hiveStepHtml).toContain('sw-hive-step-pill-verify')
    expect(hiveStepHtml).toContain('验证中')
    expect(hiveStepHtml).toContain('height="11.5"')
    expect(hiveStepHtml).toContain('rx="5.75"')

    // Pill must be styled via CSS classes (opaque color-mix backing), not inline fill/stroke overrides
    const hiveCss = readFileSync(resolve(PKG_ROOT, 'src/ui/hive.css'), 'utf8')
    expect(hiveCss).toContain('.sw-hive-step-pill rect')
    expect(hiveCss).toContain('.sw-hive-step-pill-verify')
    expect(hiveCss).toContain('color-mix(in srgb, var(--sw-telemetry) 15%, var(--sw-bg-card))')
  })

  it('5.10 verifies EnvDrawer auto-dispatch control card (3-mode pills, escalation toggle & setAutoDispatchMode contract)', () => {
    const noopEnvReq = vi.fn() as unknown as Parameters<typeof EnvDrawer>[0]['request']
    const runtimeHtml = renderToStaticMarkup(
      <EnvDrawer open sessionId="s-ad" request={noopEnvReq} defaultTab="runtime" onClose={() => {}} />,
    )
    expect(runtimeHtml).toContain('sw-drawer-card-autodispatch')
    expect(runtimeHtml).toContain('自动调度')
    expect(runtimeHtml).toContain('sw-seg-pills')
    expect(runtimeHtml).toContain('关闭')
    expect(runtimeHtml).toContain('智能建议')
    expect(runtimeHtml).toContain('全自动')
    expect(runtimeHtml).toContain('aria-pressed="true"')
    expect(runtimeHtml).toContain('运行中动态升级')
    expect(runtimeHtml).toContain('本地零 Token &lt; 5ms')

    const envDrawerSrc = readFileSync(resolve(PKG_ROOT, 'src/ui/EnvDrawer.tsx'), 'utf8')
    expect(envDrawerSrc).toContain("'setAutoDispatchMode'")
    expect(envDrawerSrc).toContain('AUTO_DISPATCH_MODES')
    expect(envDrawerSrc).not.toMatch(/from\s+['"]zod['"]/)

    const styleCss = readFileSync(resolve(PKG_ROOT, 'src/style.css'), 'utf8')
    expect(styleCss).toContain('.sw-drawer-card-autodispatch')
    expect(styleCss).toContain('.sw-seg-pill-active')
    expect(styleCss).toContain('.sw-drawer-toggle-row')
    expect(styleCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('5.11 renders non-swarm Choice Card (state === null + autodisp-*) across Activity Island, SwarmDock & idle SwarmPanel without fake active pills', () => {
    const autodispQuestion = {
      id: 'autodisp-1766000000000',
      sessionId: 's-solo-ad',
      title: '检测到适合 Swarm 并行协作的任务（评分 85）',
      prompt: '含显式并行/多代理/异构协作信号（+45）',
      options: [
        { id: 'start', label: '一键启动 Swarm（推荐 4 工蜂）', recommended: true },
        { id: 'single', label: '继续单代理' },
        { id: 'dismiss', label: '本次会话不再提示' },
      ],
      multiSelect: false,
      allowFreeText: false,
      createdAt: 1_766_000_000_000,
    }
    const soloTelemetry = makeTelemetryFrame('s-solo-ad', {
      handoffId: undefined,
      workers: {},
      pendingQuestion: autodispQuestion,
    })

    // 1) Activity Island projects orange `attention` when pendingQuestion is present, empty otherwise
    expect(projectSwarmActivityItems(null, () => {}, null, null)).toEqual([])
    const attnItems = projectSwarmActivityItems(null, () => {}, null, autodispQuestion)
    expect(attnItems.length).toBeGreaterThanOrEqual(1)
    expect(attnItems[0].status).toBe('attention')
    expect(attnItems[0].text).toContain('待拍板')

    // 2) SwarmDock renders non-blocking Choice Card on state === null (no fake active swarm status pills)
    const noopReq = vi.fn() as unknown as NonNullable<Parameters<typeof SwarmDock>[0]['request']>
    const emptyDockHtml = renderToStaticMarkup(
      <SwarmDock sessionId="s-solo-ad" state={null} telemetry={null} request={noopReq} openTab={() => {}} />,
    )
    expect(emptyDockHtml).toBe('')

    const soloDockHtml = renderToStaticMarkup(
      <SwarmDock sessionId="s-solo-ad" state={null} telemetry={soloTelemetry} request={noopReq} openTab={() => {}} />,
    )
    expect(soloDockHtml).toContain('一键启动 Swarm（推荐 4 工蜂）')
    expect(soloDockHtml).toContain('继续单代理')
    expect(soloDockHtml).toContain('本次会话不再提示')
    expect(soloDockHtml).not.toContain('协作中')
    expect(soloDockHtml).not.toContain('已暂停')

    // 3) SwarmPanel idle state mounts TriageInbox when pendingQuestion != null, zero noise when null
    const emptyHarness = makeMockBridges('s-solo-ad', null)
    const idleCleanHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="s-solo-ad" bridges={emptyHarness.bridges} />,
    )
    expect(idleCleanHtml).not.toContain('sw-idle-triage')

    const bridgesWithSoloTel: ClientBridges = {
      ...emptyHarness.bridges,
      subscribeTelemetry: () => () => {},
      getTelemetrySnapshot: () => soloTelemetry,
    }
    const idleCardHtml = renderToStaticMarkup(
      <SwarmPanel sessionId="s-solo-ad" bridges={bridgesWithSoloTel} />,
    )
    expect(idleCardHtml).toContain('sw-idle-triage')
    expect(idleCardHtml).toContain('sw-choice-card')
    expect(idleCardHtml).toContain('一键启动 Swarm（推荐 4 工蜂）')
    expect(idleCardHtml).toContain('继续单代理')
    expect(idleCardHtml).toContain('本次会话不再提示')
  })
})
