import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { Session, pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { Context } from '@deepseek-ai/cordis'
import {
  BOARD_RECORD_TYPE,
  BOARD_WIRE_LIMIT,
  DEFAULT_SWARM_CONFIG,
  DELTA_RECORD_TYPE,
  ROSTER_RECORD_TYPE,
  SUMMARY_PROJECTION_KEY,
  SWARM_RPC_METHODS,
  applyTaskFailureAttempt,
  computeSwarmSummaryView,
  extractScreenshots,
  isBuildArtifactPath,
  isPathOutsideOwnedPaths,
  isTaskReady,
  isValidMemberName,
  memberMatchesMention,
  mergePlanTasks,
  parseAgentRuntimeSpec,
  parseBoardTag,
  parseMentions,
  postMessageArgsSchema,
  shouldAutoBoostTask,
  shouldWakeMember,
  swarmToolArgsSchema,
  workerSwarmToolArgsSchema,
  type RosterMember,
} from '../src/protocol.js'
import {
  SwarmRouter,
  maskApiKey,
  resolveRouteTariff,
  routeKeyOf,
} from '../src/router.js'
import {
  buildCliCommand,
  parseCliStreamEvent,
  scrubExternalEnv,
} from '../src/cli-worker.js'
import {
  normalizePwsh7QuotedCommand,
  probePwshEnvironment,
  smartPruneCommandOutput,
} from '../src/shell-runtime.js'
import {
  buildTarArchive,
  extractTarArchiveToDir,
  windowsPathToWslPath,
  wslPathToWindowsPath,
} from '../src/wsl-bridge.js'
import { SystemLoadMonitor, computeCpuPercent } from '../src/sysload.js'
import {
  ActionRegistry,
  DshHookGateway,
  SwarmActionError,
  SwarmKernel,
  createServiceToken,
} from '../src/kernel/index.js'
import {
  SwarmStore,
  applySwarmEvent,
  applySwarmSummaryEvent,
  swarmProjectionDefinition,
  swarmSummaryProjectionDefinition,
  writeBoardRecord,
  writeDeltaRecord,
  writeRosterSnapshot,
  type SwarmProjectionState,
  type SwarmSummaryInternalState,
} from '../src/store.js'
import { LiveTelemetryHub, isLikelyTestToolCall } from '../src/telemetry.js'
import {
  SwarmWorktreeManager,
  extractApplyPatchPaths,
  installOwnedPathsGuard,
  resolveManagedWorktreeRoots,
} from '../src/worktree.js'
import { verifyAndLand, verifyAndLandBatch, cleanupShadowTree } from '../src/shadow.js'
import { EnvironmentProbeCache, computeEffectiveDefaultEnv, isDefaultWslAllowedByHost } from '../src/adapter/env-probes.js'
import { registerSwarmTools, type SwarmToolsDeps } from '../src/adapter/tool-adapter.js'
import { parseHandoffInput } from '../src/adapter/command-adapter.js'
import {
  AUTO_DISPATCH_TOKEN,
  AutoEscalationMonitor,
  createAutoDispatchModule,
  evaluateTaskForSwarm,
} from '../src/modules/auto-dispatch/index.js'
import { STORE_TOKEN } from '../src/modules/store-board/index.js'
import { HUMAN_LOOP_TOKEN } from '../src/modules/human-loop/index.js'
import { TELEMETRY_TOKEN } from '../src/modules/telemetry-sse/index.js'
import { spawnWorkerImpl, type LifecycleCallbacks } from '../src/modules/orchestrator/lifecycle.js'
import type { OrchestratorContext } from '../src/modules/orchestrator/types.js'
import type { ExternalCliWorkerRunner } from '../src/modules/runners/index.js'
import type { ProcShellService, ProcWslService } from '../src/modules/proc/index.js'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { isCommandWslCompatible } from '../src/modules/shadow-verify/index.js'
import {
  convertOpenAiChatBodyToGenerateOptions,
  createOpenAiSseState,
  streamChunkToOpenAiSseEvents,
  toOpenAiWireUsage,
} from '../src/modules/runners/index.js'

// ---------------------------------------------------------------------------
// Test Helpers
// ---------------------------------------------------------------------------

/** Build a real detached `dsh-session-store` `Session` backed by an in-memory `SessionData`. */
function makeRealSession(id = 'root-test-session', cwd = process.cwd()): {
  session: Session
  events: SessionEvent[]
} {
  const events: SessionEvent[] = []
  const data = {
    header: {
      id: SessionId(id),
      version: 4,
      createdAt: Date.now(),
      cwd,
      isSeeded: false,
    },
    inheritedEventCount: SessionLogOffset(0),
    snapshotEvents: () => [...events],
    async readEvents() {
      return [...events]
    },
    append(batch: readonly SessionEvent[]) {
      events.push(...batch)
    },
  }

  const session = Session.fromData(data as never, { mode: 'create' })
  return { session, events }
}

function makeMember(overrides: Partial<RosterMember> = {}): RosterMember {
  return {
    name: 'worker-1',
    role: 'worker',
    state: 'waiting',
    spawnedBy: 'coordinator',
    workspaceMode: 'tree',
    workspacePath: '/tmp/wt/worker-1',
    tier: 'default',
    updatedAt: 1000,
    ...overrides,
  }
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      try {
        // Safely unlink any leftover node_modules junction before recursive delete on Windows
        const wtRoot = join(dir, '.dsh-swarm', 'worktrees')
        if (existsSync(wtRoot)) {
          for (const entry of ['worker-a', 'worker-b']) {
            const nm = join(wtRoot, entry, 'node_modules')
            try {
              if (lstatSync(nm).isSymbolicLink()) rmSync(nm, { force: true })
            } catch { /* absent */ }
          }
        }
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // best-effort temp cleanup
      }
    })
}

// ---------------------------------------------------------------------------
// 1. protocol.ts tests
// ---------------------------------------------------------------------------

describe('protocol: isValidMemberName', () => {
  it('accepts lowercase alphanumeric names with hyphens and underscores up to 24 chars', () => {
    expect(isValidMemberName('worker')).toBe(true)
    expect(isValidMemberName('worker-1')).toBe(true)
    expect(isValidMemberName('a_b_c')).toBe(true)
    expect(isValidMemberName('1abc')).toBe(true)
    expect(isValidMemberName('a'.repeat(24))).toBe(true)
  })

  it('rejects reserved names, coordinator-* prefix, uppercase, and overlong/invalid names', () => {
    expect(isValidMemberName('all')).toBe(false)
    expect(isValidMemberName('coordinator')).toBe(false)
    expect(isValidMemberName('coordinator-1')).toBe(false)
    expect(isValidMemberName('human')).toBe(false)
    expect(isValidMemberName('watchdog')).toBe(false)
    expect(isValidMemberName('Worker')).toBe(false)
    expect(isValidMemberName('-bad')).toBe(false)
    expect(isValidMemberName('a'.repeat(25))).toBe(false)
    expect(isValidMemberName('')).toBe(false)
  })
})

describe('protocol: parseMentions', () => {
  it('extracts unique lowercase @mentions including CJK-adjacent usage', () => {
    expect(parseMentions('请@verifier检查代码并通知@Worker-1和@all。')).toEqual([
      'verifier',
      'worker-1',
      'all',
    ])
  })

  it('deduplicates repeated mentions and preserves sentence punctuation', () => {
    expect(parseMentions('@verifier, please ping @VERIFIER! Also ask @ui-dev.')).toEqual([
      'verifier',
      'ui-dev',
    ])
  })

  it('rejects email addresses, identifiers with @, and domain tails', () => {
    expect(parseMentions('email foo@bar.com and user_1@host or @example.com')).toEqual([])
    expect(parseMentions('mixed foo@bar.com and @verifier ok')).toEqual(['verifier'])
  })

  it('handles start-of-string and bracketed mentions', () => {
    expect(parseMentions('@worker-2: done (@coordinator)')).toEqual(['worker-2', 'coordinator'])
  })
})

describe('protocol: memberMatchesMention & shouldWakeMember', () => {
  it('matches exact, @all, and numeric group prefixes without false positives', () => {
    expect(memberMatchesMention('verifier', 'verifier')).toBe(true)
    expect(memberMatchesMention('worker-1', 'all')).toBe(true)
    expect(memberMatchesMention('worker-1', 'worker')).toBe(true)
    expect(memberMatchesMention('worker-12', 'worker')).toBe(true)
    expect(memberMatchesMention('worker-alpha', 'worker')).toBe(false)
    expect(memberMatchesMention('workers-1', 'worker')).toBe(false)
    expect(memberMatchesMention('worker', 'worker-1')).toBe(false)
  })

  it('enforces killed, self-post, waitSince, and wakeMode rules', () => {
    const waitingMentions = makeMember({ name: 'worker-1', state: 'waiting', wakeMode: 'mentions', waitSince: 5 })
    const waitingAll = makeMember({ name: 'worker-2', state: 'waiting', wakeMode: 'all', waitSince: 5 })
    const killed = makeMember({ name: 'worker-1', state: 'killed', wakeMode: 'all', waitSince: 0 })

    expect(shouldWakeMember(killed, { seq: 10, author: 'coordinator', mentions: ['all'] })).toBe(false)
    expect(shouldWakeMember(waitingAll, { seq: 10, author: 'worker-2', mentions: ['all'] })).toBe(false)
    expect(shouldWakeMember(waitingMentions, { seq: 5, author: 'coordinator', mentions: ['worker-1'] })).toBe(false)
    expect(shouldWakeMember(waitingMentions, { seq: 6, author: 'coordinator', mentions: ['worker-1'] })).toBe(true)
    expect(shouldWakeMember(waitingMentions, { seq: 6, author: 'coordinator', mentions: ['worker'] })).toBe(true)
    expect(shouldWakeMember(waitingMentions, { seq: 6, author: 'coordinator', mentions: ['verifier'] })).toBe(false)
    expect(shouldWakeMember(waitingAll, { seq: 6, author: 'coordinator', mentions: [] })).toBe(true)
  })
})

describe('protocol: parseBoardTag', () => {
  it('parses leading tags with or without leading @mentions', () => {
    expect(parseBoardTag('@coordinator [done] all tests pass')).toBe('done')
    expect(parseBoardTag('[checkpoint] live server on 3000')).toBe('checkpoint')
    expect(parseBoardTag('@worker-1 [blocked] missing fixture')).toBe('blocked')
    expect(parseBoardTag('@coordinator [stall] all workers asleep')).toBe('stall')
    expect(parseBoardTag('[claim] taking task T1')).toBe('claim')
    expect(parseBoardTag('[decision] using inherit mode')).toBe('decision')
    expect(parseBoardTag('@worker-1 regular update [done] later')).toBe('note')
    expect(parseBoardTag('plain status message')).toBe('note')
  })
})

describe('protocol: extractScreenshots', () => {
  it('extracts both Windows and POSIX Screenshot: paths with deduplication', () => {
    const text = [
      'Screenshot: F:\\out\\home.png',
      'Also checked (Screenshot: f:/out/mobile.webp) and `Screenshot: /tmp/linux.jpg`',
      'Relative: Screenshot: ./shots/diagram.svg',
      'Duplicate: Screenshot: F:\\out\\home.png',
      'Ignore non-image: Screenshot: /tmp/log.txt',
    ].join('\n')
    expect(extractScreenshots(text)).toEqual([
      'F:\\out\\home.png',
      'f:/out/mobile.webp',
      '/tmp/linux.jpg',
      './shots/diagram.svg',
    ])
  })
})

// ---------------------------------------------------------------------------
// 2. store.ts tests (real Session.fromData + appendPluginRecord + pluginRecordOf)
// ---------------------------------------------------------------------------

describe('store: PluginRecordMap encoding & applySwarmEvent projection', () => {
  it('writes ignorable plugin records for board posts and roster snapshots via real Session', () => {
    const { session, events } = makeRealSession('s-records')
    const { record: roster } = writeRosterSnapshot(session, {
      handoffId: 'h-1',
      status: 'active',
      mode: 'teamwork',
      title: '测试协作',
      objective: '实现四支柱内核',
      members: [makeMember({ name: 'coordinator', role: 'coordinator', state: 'working' })],
      plan: [{ id: 'T1', title: '编写协议', status: 'in_progress', attempts: 0 }],
      metrics: { turnsUsed: 1, boostEscalations: 0, failovers: 0, stallNudges: 0 },
      updatedAt: 100,
    })
    const { record: post } = writeBoardRecord(session, {
      handoffId: 'h-1',
      seq: 1,
      author: 'worker-1',
      authorRole: 'worker',
      text: '@coordinator [checkpoint] 完成初稿 Screenshot: F:\\shots\\ok.png',
      ts: 200,
    })

    const pluginEvents = events.filter((e) => {
      const t: string = e.type
      return t === ROSTER_RECORD_TYPE || t === BOARD_RECORD_TYPE
    })
    expect(pluginEvents).toHaveLength(2)
    const raw0 = pluginEvents[0] as unknown as { type: string; ignorable?: boolean }
    const raw1 = pluginEvents[1] as unknown as { type: string; ignorable?: boolean }
    expect(raw0.type).toBe(ROSTER_RECORD_TYPE)
    expect(raw1.type).toBe(BOARD_RECORD_TYPE)
    expect(raw0.ignorable).toBe(true)
    expect(raw1.ignorable).toBe(true)

    const decodedRoster = pluginRecordOf(pluginEvents[0])
    const decodedBoard = pluginRecordOf(pluginEvents[1])
    expect(decodedRoster?.type).toBe(ROSTER_RECORD_TYPE)
    expect(decodedRoster?.data).toEqual(roster)
    expect(decodedBoard?.type).toBe(BOARD_RECORD_TYPE)
    expect(decodedBoard?.data).toEqual(post)
    expect(post.mentions).toEqual(['coordinator'])
    expect(post.tag).toBe('checkpoint')
    expect(post.screenshots).toEqual(['F:\\shots\\ok.png'])
  })

  it('maintains Object.is reference stability on unrelated and malformed events', () => {
    const initial: SwarmProjectionState = applySwarmEvent(null, {
      seq: 1,
      type: ROSTER_RECORD_TYPE,
      ignorable: true,
      data: {
        v: 1,
        handoffId: 'h-stable',
        status: 'active',
        mode: 'swarm',
        title: '稳定测试',
        objective: 'obj',
        members: [],
        plan: [],
        metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
        updatedAt: 100,
      },
      time: 100,
    } as unknown as SessionEvent)

    expect(initial).not.toBeNull()

    const unrelated = { seq: 2, type: 'assistant/message', data: { text: 'hi' }, time: 101 } as unknown as SessionEvent
    expect(Object.is(applySwarmEvent(initial, unrelated), initial)).toBe(true)

    const malformedBoard = {
      seq: 3,
      type: BOARD_RECORD_TYPE,
      ignorable: true,
      data: { v: 99, broken: true },
      time: 102,
    } as unknown as SessionEvent
    expect(Object.is(applySwarmEvent(initial, malformedBoard), initial)).toBe(true)

    const malformedRoster = {
      seq: 4,
      type: ROSTER_RECORD_TYPE,
      ignorable: true,
      data: { v: 1, handoffId: '' },
      time: 103,
    } as unknown as SessionEvent
    expect(Object.is(applySwarmEvent(initial, malformedRoster), initial)).toBe(true)
  })

  it('preserves board on same handoff roster updates, tracks plan transitions, and resets on new handoffId', () => {
    let state: SwarmProjectionState = swarmProjectionDefinition.init()
    const baseMetrics = { turnsUsed: 1, boostEscalations: 0, failovers: 0, stallNudges: 0 }

    state = applySwarmEvent(state, {
      seq: 1,
      type: BOARD_RECORD_TYPE,
      ignorable: true,
      data: {
        v: 1,
        handoffId: 'h-1',
        seq: 1,
        author: 'coordinator',
        authorRole: 'coordinator',
        text: 'kickoff',
        mentions: [],
        tag: 'note',
        screenshots: [],
        channel: 'main',
        ts: 10,
      },
      time: 10,
    } as unknown as SessionEvent)
    expect(state?.board).toHaveLength(1)
    expect(state?.status).toBe('active')

    state = applySwarmEvent(state, {
      seq: 2,
      type: ROSTER_RECORD_TYPE,
      ignorable: true,
      data: {
        v: 1,
        handoffId: 'h-1',
        status: 'active',
        mode: 'boost',
        title: '任务 A',
        objective: '验证计划状态迁移',
        members: [makeMember({ name: 'worker-1', tier: 'boost' })],
        plan: [
          { id: 'T1', title: '切分任务', status: 'in_progress', attempts: 1, boosted: true },
          { id: 'T2', title: '验收测试', status: 'pending', attempts: 0, blockedBy: ['T1'] },
        ],
        metrics: baseMetrics,
        updatedAt: 20,
      },
      time: 20,
    } as unknown as SessionEvent)
    expect(state?.board).toHaveLength(1)
    expect(state?.plan.map(t => `${t.id}:${t.status}`)).toEqual(['T1:in_progress', 'T2:pending'])

    state = applySwarmEvent(state, {
      seq: 3,
      type: ROSTER_RECORD_TYPE,
      ignorable: true,
      data: {
        v: 1,
        handoffId: 'h-1',
        status: 'active',
        mode: 'boost',
        title: '任务 A',
        objective: '验证计划状态迁移',
        members: [makeMember({ name: 'worker-1', tier: 'boost' })],
        plan: [
          { id: 'T1', title: '切分任务', status: 'done', attempts: 2, boosted: true },
          { id: 'T2', title: '验收测试', status: 'blocked', attempts: 1 },
        ],
        metrics: { ...baseMetrics, boostEscalations: 1 },
        updatedAt: 30,
      },
      time: 30,
    } as unknown as SessionEvent)
    expect(state?.board).toHaveLength(1)
    expect(state?.plan[0].status).toBe('done')
    expect(state?.plan[1].status).toBe('blocked')
    expect(state?.metrics.boostEscalations).toBe(1)

    // New handoffId resets previous board window
    state = applySwarmEvent(state, {
      seq: 4,
      type: ROSTER_RECORD_TYPE,
      ignorable: true,
      data: {
        v: 1,
        handoffId: 'h-2',
        status: 'active',
        mode: 'swarm',
        title: '任务 B',
        objective: '新轮次',
        members: [],
        plan: [],
        metrics: baseMetrics,
        updatedAt: 40,
      },
      time: 40,
    } as unknown as SessionEvent)
    expect(state?.handoffId).toBe('h-2')
    expect(state?.board).toEqual([])
    expect(state?.boardHeadSeq).toBe(0)
  })

  it('truncates wire board at BOARD_WIRE_LIMIT and paginates older records via SwarmStore', async () => {
    const { session } = makeRealSession('s-paginate')
    let projected: SwarmProjectionState = swarmProjectionDefinition.init()

    const fakeCtx = {
      sessionProjections: {
        async register() {
          return {
            stateOf: () => projected,
            async dispose() {},
          }
        },
      },
    }
    const store = new SwarmStore(fakeCtx as never)
    await store.init()

    const total = BOARD_WIRE_LIMIT + 15
    for (let i = 1; i <= total; i++) {
      const post = store.appendBoardPost(session, {
        handoffId: 'h-page',
        author: i % 2 === 0 ? 'worker-1' : 'coordinator',
        authorRole: i % 2 === 0 ? 'worker' : 'coordinator',
        text: `message ${i}`,
        ts: 1000 + i,
      })
      projected = applySwarmEvent(projected, {
        seq: i,
        type: BOARD_RECORD_TYPE,
        ignorable: true,
        data: post,
        time: post.ts,
      } as unknown as SessionEvent)
    }

    expect(projected?.board).toHaveLength(BOARD_WIRE_LIMIT)
    expect(projected?.boardHeadSeq).toBe(total)
    expect(projected?.truncatedBeforeSeq).toBe(16)
    expect(projected?.board[0].seq).toBe(16)

    const all = await store.readAllBoardPosts(session, 'h-page')
    expect(all).toHaveLength(total)
    expect(all[0].seq).toBe(1)

    const page1 = await store.getBoardPage(session, 16, 10)
    expect(page1.posts.map(p => p.seq)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
    expect(page1.hasMore).toBe(true)

    const page2 = await store.getBoardPage(session, 6, 10)
    expect(page2.posts.map(p => p.seq)).toEqual([1, 2, 3, 4, 5])
    expect(page2.hasMore).toBe(false)

    await store.dispose()
  })
})

// ---------------------------------------------------------------------------
// 3. worktree.ts tests (real temporary Git repo + non-Git inherit fallback)
// ---------------------------------------------------------------------------

describe('worktree: SwarmWorktreeManager real Git lifecycle', () => {
  it('snapshots dirty tracked edits, copies untracked files, links node_modules, lands new+edited files, and removes safely', async () => {
    await withTempDir('dsh-swarm-wt-git-', async (repo) => {
      const mgr = new SwarmWorktreeManager()

      // Initialize a real Git repo with an initial commit
      git(repo, ['init'])
      git(repo, ['config', 'core.autocrlf', 'false'])
      git(repo, ['config', 'user.name', 'Test User'])
      git(repo, ['config', 'user.email', 'test@example.com'])
      writeFileSync(join(repo, 'tracked.txt'), 'line 1\nline 2\n', 'utf8')
      writeFileSync(join(repo, '.gitignore'), 'node_modules/\n', 'utf8')
      git(repo, ['add', '.'])
      git(repo, ['commit', '-m', 'init'])

      // Dirty tracked edit (MUST survive untouched in main repo and stash stack MUST stay empty)
      writeFileSync(join(repo, 'tracked.txt'), 'line 1\nline 2 dirty\n', 'utf8')
      // Small non-ignored untracked file
      writeFileSync(join(repo, 'note-untracked.txt'), 'pre-existing untracked\n', 'utf8')
      // Root node_modules canary
      mkdirSync(join(repo, 'node_modules', 'canary-pkg'), { recursive: true })
      const canaryFile = join(repo, 'node_modules', 'canary-pkg', 'index.js')
      writeFileSync(canaryFile, 'export const ok = true\n', 'utf8')

      const stashBefore = git(repo, ['stash', 'list'])
      const created = await mgr.createTree(repo, 'worker-a')
      expect(created.workspaceMode).toBe('tree')
      expect(created.baseSha).toBeTruthy()

      // (a) Main working tree and stash stack untouched
      expect(readFileSync(join(repo, 'tracked.txt'), 'utf8')).toBe('line 1\nline 2 dirty\n')
      expect(git(repo, ['stash', 'list'])).toBe(stashBefore)
      // Worktree inherited dirty tracked edit
      expect(readFileSync(join(created.workspacePath, 'tracked.txt'), 'utf8')).toBe('line 1\nline 2 dirty\n')

      // (b) Non-ignored untracked file copied into worktree
      expect(readFileSync(join(created.workspacePath, 'note-untracked.txt'), 'utf8')).toBe('pre-existing untracked\n')

      // (c) node_modules linked as junction (win32) / dir symlink (POSIX)
      const wtNm = join(created.workspacePath, 'node_modules')
      expect(existsSync(wtNm)).toBe(true)
      expect(lstatSync(wtNm).isSymbolicLink()).toBe(true)
      expect(existsSync(join(wtNm, 'canary-pkg', 'index.js'))).toBe(true)

      // (d) Worker edits tracked file AND creates a brand-new untracked file
      writeFileSync(join(created.workspacePath, 'tracked.txt'), 'line 1\nline 2 dirty\nworker line 3\n', 'utf8')
      writeFileSync(join(created.workspacePath, 'brand-new.txt'), 'hello from worker\n', 'utf8')

      // (d1) previewLand returns added/modified + stat/diff WITHOUT touching main working tree
      const preview = await mgr.previewLand(repo, 'worker-a', created.workspacePath, created.baseSha)
      expect(preview.ok).toBe(true)
      expect(preview.hasConflict).toBe(false)
      expect(preview.added).toContain('brand-new.txt')
      expect(preview.modified).toContain('tracked.txt')
      expect(preview.diff).toContain('hello from worker')
      expect(preview.diff).toContain('worker line 3')
      expect(existsSync(join(repo, 'brand-new.txt'))).toBe(false)
      expect(readFileSync(join(repo, 'tracked.txt'), 'utf8')).toBe('line 1\nline 2 dirty\n')

      const landed = await mgr.landTree(repo, 'worker-a', created.workspacePath, created.baseSha)
      expect(landed.ok).toBe(true)
      expect(landed.appliedFiles).toContain('tracked.txt')
      expect(landed.appliedFiles).toContain('brand-new.txt')
      expect(readFileSync(join(repo, 'tracked.txt'), 'utf8')).toBe('line 1\nline 2 dirty\nworker line 3\n')
      expect(readFileSync(join(repo, 'brand-new.txt'), 'utf8')).toBe('hello from worker\n')

      // (e) Remove worktree cleanly WITHOUT deleting root node_modules
      await mgr.removeTree(repo, created.workspacePath, 'worker-a')
      expect(existsSync(created.workspacePath)).toBe(false)
      expect(existsSync(canaryFile)).toBe(true)
      expect(readFileSync(canaryFile, 'utf8')).toBe('export const ok = true\n')

      // Ensure .dsh-swarm/ was added idempotently to .git/info/exclude
      const excludeText = readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8')
      expect(excludeText).toContain('.dsh-swarm/')
    })
  }, 20_000)

  it('prunes orphaned worktrees and stale manifests while preserving active worktrees and root node_modules', async () => {
    await withTempDir('dsh-swarm-wt-prune-', async (repo) => {
      const mgr = new SwarmWorktreeManager()
      git(repo, ['init'])
      git(repo, ['config', 'core.autocrlf', 'false'])
      git(repo, ['config', 'user.name', 'Test User'])
      git(repo, ['config', 'user.email', 'test@example.com'])
      writeFileSync(join(repo, 'index.ts'), 'export const v = 1\n', 'utf8')
      writeFileSync(join(repo, '.gitignore'), 'node_modules/\n', 'utf8')
      git(repo, ['add', '.'])
      git(repo, ['commit', '-m', 'init'])

      mkdirSync(join(repo, 'node_modules', 'keep-pkg'), { recursive: true })
      const keepFile = join(repo, 'node_modules', 'keep-pkg', 'ok.js')
      writeFileSync(keepFile, 'module.exports = 1\n', 'utf8')

      const active = await mgr.createTree(repo, 'worker-a')
      const orphan = await mgr.createTree(repo, 'worker-b')
      const staleManifest = join(repo, '.dsh-swarm', '.wt-untracked-ghost.json')
      writeFileSync(staleManifest, '{"baseSha":"deadbeef","files":{}}\n', 'utf8')

      const pruned = await mgr.pruneOrphanedTrees(repo, new Set([active.workspacePath]))
      expect(pruned.removed).toContain('worker-b')
      expect(pruned.removed).not.toContain('worker-a')
      expect(existsSync(active.workspacePath)).toBe(true)
      expect(existsSync(orphan.workspacePath)).toBe(false)
      expect(existsSync(staleManifest)).toBe(false)
      expect(existsSync(keepFile)).toBe(true)

      await mgr.removeTree(repo, active.workspacePath, 'worker-a')
    })
  }, 20_000)

  it('gracefully falls back to inherit mode on non-Git directories', async () => {
    await withTempDir('dsh-swarm-wt-nongit-', async (dir) => {
      const mgr = new SwarmWorktreeManager()
      const res = await mgr.createTree(dir, 'worker-b')
      expect(res.workspaceMode).toBe('inherit')
      expect(res.workspacePath).toBe(dir)
      expect(res.fallbackReason).toBeTruthy()
    })
  })
})

describe('protocol & store: Phase 5 hardening helpers (readiness, auto-boost, restart reconcile)', () => {
  it('evaluates task readiness and escalates to boost after 2 failure attempts', () => {
    const plan = [
      { id: 'T1', title: 'base', status: 'done' as const, attempts: 0 },
      { id: 'T2', title: 'dep ready', status: 'pending' as const, blockedBy: ['T1'], attempts: 0 },
      { id: 'T3', title: 'dep blocked', status: 'pending' as const, blockedBy: ['T2'], attempts: 0 },
    ]
    expect(isTaskReady(plan[1], plan)).toBe(true)
    expect(isTaskReady(plan[2], plan)).toBe(false)

    expect(shouldAutoBoostTask(plan[1])).toBe(false)
    const after1 = applyTaskFailureAttempt(plan, 'T2', 100)
    expect(after1.task?.attempts).toBe(1)
    expect(after1.task?.boosted).toBeFalsy()
    expect(after1.shouldEscalateBoost).toBe(false)
    expect(shouldAutoBoostTask(after1.task!)).toBe(false)

    const after2 = applyTaskFailureAttempt(after1.plan, 'T2', 200)
    expect(after2.task?.attempts).toBe(2)
    expect(after2.shouldEscalateBoost).toBe(true)
    expect(shouldAutoBoostTask(after2.task!)).toBe(true)
  })

  it('records task failures and reconciles crashed members to stopped on restart via SwarmStore', async () => {
    const { session, events } = makeRealSession('s-hardening')
    let projected: SwarmProjectionState = swarmProjectionDefinition.init()
    const fakeCtx = {
      sessionProjections: {
        async register() {
          return {
            stateOf: () => projected,
            async dispose() {},
          }
        },
      },
    }
    const store = new SwarmStore(fakeCtx as never)
    await store.init()

    const syncProjection = () => {
      let next: SwarmProjectionState = swarmProjectionDefinition.init()
      for (const ev of events) {
        next = applySwarmEvent(next, ev)
      }
      projected = next
    }

    store.saveRoster(session, {
      handoffId: 'h-rec',
      status: 'active',
      mode: 'teamwork',
      title: '恢复测试',
      objective: 'obj',
      members: [
        makeMember({ name: 'coordinator', role: 'coordinator', state: 'working', workspaceMode: 'inherit' }),
        makeMember({ name: 'worker-1', role: 'worker', state: 'working' }),
        makeMember({ name: 'worker-dead', role: 'worker', state: 'killed', killReason: 'obsolete' }),
      ],
      plan: [{ id: 'T1', title: 'impl', owner: 'worker-1', status: 'in_progress', attempts: 0 }],
      metrics: { turnsUsed: 3, boostEscalations: 0, failovers: 0, stallNudges: 0 },
      updatedAt: 100,
    })
    syncProjection()

    const fail1 = store.recordTaskFailure(session, 'T1', 101)
    expect(fail1.task?.attempts).toBe(1)
    expect(fail1.shouldEscalateBoost).toBe(false)
    syncProjection()

    const fail2 = store.recordTaskFailure(session, 'T1', 102)
    expect(fail2.task?.attempts).toBe(2)
    expect(fail2.shouldEscalateBoost).toBe(true)
    syncProjection()

    const reconciled = store.reconcileAfterRestart(session)
    syncProjection()
    expect(reconciled.recovered).toBe(true)
    expect(reconciled.stoppedMembers.map(m => m.name)).toEqual(['worker-1'])
    expect(projected?.members.find(m => m.name === 'worker-1')?.state).toBe('stopped')
    expect(projected?.members.find(m => m.name === 'worker-dead')?.state).toBe('killed')

    await store.dispose()
  })
})

describe('worktree: extractApplyPatchPaths & installOwnedPathsGuard', () => {
  it('extracts mutated file headers from apply_patch payloads', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: src/new.ts',
      '+export const a = 1',
      '*** Update File: src/old.ts',
      '*** Delete File: src/dead.ts',
      '*** Move to: src/moved.ts',
      '*** End Patch',
    ].join('\n')
    expect(extractApplyPatchPaths(patch)).toEqual([
      'src/new.ts',
      'src/old.ts',
      'src/dead.ts',
      'src/moved.ts',
    ])
  })

  it('blocks out-of-scope writes, .. traversal, and out-of-scope apply_patch calls via ToolExecution { name, arguments }', async () => {
    await withTempDir('dsh-swarm-guard-', async (workspace) => {
      mkdirSync(join(workspace, 'src', 'allowed'), { recursive: true })
      mkdirSync(join(workspace, 'src', 'secret'), { recursive: true })

      let capturedGuard: ((exec: Record<string, unknown>) => unknown) | undefined
      const fakeAgentCtx = {
        tools: {
          guard(fn: (exec: Record<string, unknown>) => unknown) {
            capturedGuard = fn
            return () => {}
          },
        },
      } as unknown as Context

      installOwnedPathsGuard(fakeAgentCtx, workspace, ['src/allowed'])
      expect(capturedGuard).toBeTypeOf('function')

      // Allowed edit inside ownedPaths
      expect(
        capturedGuard!({
          name: 'write',
          arguments: { file_path: join(workspace, 'src', 'allowed', 'ok.ts') },
        }),
      ).toBeUndefined()

      // Non-mutating read tool ignored
      expect(
        capturedGuard!({
          name: 'read',
          arguments: { file_path: join(workspace, 'src', 'secret', 'key.ts') },
        }),
      ).toBeUndefined()

      // Out-of-scope edit denied
      const deniedSecret = capturedGuard!({
        name: 'edit',
        arguments: { file_path: join(workspace, 'src', 'secret', 'key.ts') },
      }) as { code?: string } | undefined
      expect(deniedSecret?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')

      // .. traversal escaping workspace denied
      const deniedTraversal = capturedGuard!({
        name: 'write',
        arguments: { file_path: 'src/allowed/../../secret/key.ts' },
      }) as { code?: string } | undefined
      expect(deniedTraversal?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')

      // apply_patch touching an out-of-scope file denied
      const deniedPatch = capturedGuard!({
        name: 'apply_patch',
        arguments: {
          input: '*** Begin Patch\n*** Update File: src/allowed/ok.ts\n*** Add File: src/secret/evil.ts\n*** End Patch',
        },
      }) as { code?: string } | undefined
      expect(deniedPatch?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')
    })
  })
})

// ---------------------------------------------------------------------------
// 4. Phase C Unit Tests: LiveTelemetryHub, Delta Ledger, Summary, Rollback & Dual-Root
// ---------------------------------------------------------------------------

describe('telemetry: LiveTelemetryHub (0 JSONL writes, coalescing, KV cache/cost, approvals, watchdog)', () => {
  it('delivers immediate initial snapshot, coalesces updates over 500ms window, and emits 0 JSONL writes', async () => {
    const { session, events } = makeRealSession('s-tel-coalesce')
    void session
    const initialEventCount = events.length
    let nowMs = 1_000_000
    const hub = new LiveTelemetryHub({ throttleMs: 80, now: () => nowMs })
    try {
      const received: number[] = []
      const unsub = hub.subscribe('s-tel-coalesce', (frame) => {
        received.push(frame.seq)
      })

      // Immediate initial snapshot arrives synchronously with seq === 0
      expect(received).toEqual([0])
      expect(hub.subscriberCount('s-tel-coalesce')).toBe(1)

      // Burst of rapid activity updates within throttle window coalesces into a single frame
      hub.recordTurnStart('s-tel-coalesce', 'worker-a')
      hub.recordPreStep('s-tel-coalesce', 'worker-a')
      hub.recordToolStart('s-tel-coalesce', 'worker-a', 'read', 'src/index.ts')
      hub.recordStreamActivity('s-tel-coalesce', 'worker-a', 'streaming')
      hub.recordToolEnd('s-tel-coalesce', 'worker-a', 'read', true)
      expect(received).toEqual([0])

      await new Promise((r) => setTimeout(r, 150))
      expect(received).toEqual([0, 1])

      const snap = hub.getSnapshot('s-tel-coalesce')
      expect(snap.workers['worker-a']?.step).toBe(1)
      expect(snap.workers['worker-a']?.recentActions).toHaveLength(1)
      expect(snap.workers['worker-a']?.recentActions[0]?.ok).toBe(true)

      // Pure in-memory guarantee: zero additional session events / plugin records appended
      expect(events.length).toBe(initialEventCount)

      unsub()
      expect(hub.subscriberCount('s-tel-coalesce')).toBe(0)
    } finally {
      hub.disposeAll()
    }
  })

  it('computes token totals, KV cache hit rate, Boost share, cost USD, and budget circuit-breaker thresholds accurately', () => {
    const hub = new LiveTelemetryHub({
      pricing: {
        inputPerMillionUsd: 1.0,
        cachedInputPerMillionUsd: 0.1,
        outputPerMillionUsd: 2.0,
        boostMultiplier: 3.0,
      },
    })
    try {
      hub.setBudgetPolicy('s-cost', { maxSwarmTokens: 1_000, warnRatio: 0.8 })

      // 1) Normal worker turn: 200 uncached + 300 cached input + 100 output = 600 billed
      //    cost = (200*1 + 300*0.1 + 100*2) / 1e6 = 0.00043 USD
      const r1 = hub.recordTokenUsage(
        's-cost',
        'w1',
        { inputTokens: 200, cacheReadTokens: 300, outputTokens: 100 },
        'default',
      )
      expect(r1.tokenTotals.input).toBe(200)
      expect(r1.tokenTotals.cachedInput).toBe(300)
      expect(r1.tokenTotals.output).toBe(100)
      expect(r1.cacheHitRate).toBeCloseTo(0.6, 4)
      expect(r1.boostShare).toBe(0)
      expect(r1.tokenTotals.estimatedCostUsd).toBeCloseTo(0.00043, 6)
      expect(r1.budgetPct).toBeCloseTo(0.6, 4)
      expect(r1.budgetWarningDue).toBe(false)
      expect(r1.budgetExceeded).toBe(false)

      // 2) Boost verifier turn: 100 uncached + 100 cached + 50 output = 250 billed -> total 850 (85% warn!)
      //    delta cost = (100*1 + 100*0.1 + 50*2) * 3 / 1e6 = 0.00063 USD
      const r2 = hub.recordTokenUsage(
        's-cost',
        'verifier',
        { inputTokens: 100, cacheReadTokens: 100, outputTokens: 50, reasoningTokens: 40 },
        'boost',
      )
      expect(r2.tokenTotals.reasoning).toBe(40)
      expect(r2.cacheHitRate).toBeCloseTo(400 / 700, 4)
      expect(r2.boostShare).toBeCloseTo(250 / 850, 4)
      expect(r2.tokenTotals.estimatedCostUsd).toBeCloseTo(0.00106, 6)
      expect(r2.budgetWarningDue).toBe(true)
      expect(r2.budgetExceeded).toBe(false)

      // 3) Third turn pushes over 100% -> budgetExceeded = true; warning does not repeat
      const r3 = hub.recordTokenUsage(
        's-cost',
        'w1',
        { inputTokens: 200, outputTokens: 50 },
        'default',
      )
      expect(r3.budgetWarningDue).toBe(false)
      expect(r3.budgetExceeded).toBe(true)
      expect(r3.budgetPct).toBeGreaterThanOrEqual(1)

      const summary = hub.getTokenSummary('s-cost')
      expect(summary.tokenTotals.input).toBe(500)
      expect(hub.getWorkerTokens('s-cost', 'verifier')?.reasoning).toBe(40)
    } finally {
      hub.disposeAll()
    }
  })

  it('handles approval countdown resolve, timeout auto-deny, headless fail-closed deny, and dispose cleanup', async () => {
    const awaitingEvents: Array<string | null> = []
    const hub = new LiveTelemetryHub({
      onAwaitingHumanChange: (_sid, state) => {
        awaitingEvents.push(state ? `${state.kind}:${state.member ?? ''}` : null)
      },
    })
    try {
      // Headless fails closed immediately to deny
      const headlessReq = hub.requestApproval('s-appr', {
        member: 'w1',
        toolName: 'bash',
        summary: 'npm test',
        headless: true,
      })
      expect(await headlessReq.promise).toBe('deny')
      expect(hub.getPendingApprovals('s-appr')).toHaveLength(0)

      // Interactive resolve -> 'allow'
      const allowReq = hub.requestApproval('s-appr', {
        member: 'w1',
        toolName: 'write',
        summary: '修改配置',
        timeoutMs: 60_000,
      })
      expect(hub.getAwaitingHuman('s-appr')?.kind).toBe('approval')
      expect(hub.resolveApproval('s-appr', allowReq.id, 'allow')).toBe(true)
      expect(hub.resolveApproval('s-appr', allowReq.id, 'deny')).toBe(false)
      expect(await allowReq.promise).toBe('allow')
      expect(hub.getPendingApprovals('s-appr')).toHaveLength(0)

      // Short timeout fails closed to 'deny' automatically
      const timeoutReq = hub.requestApproval('s-appr', {
        member: 'w2',
        toolName: 'bash',
        summary: 'rm -rf tmp',
        timeoutMs: 40,
      })
      expect(await timeoutReq.promise).toBe('deny')
      expect(hub.getAwaitingHuman('s-appr')).toBeNull()
      expect(awaitingEvents).toContain('approval:w1')
      expect(awaitingEvents).toContain('approval:w2')

      // Question indicator yields priority to active approval and clears cleanly
      hub.setAwaitingQuestion('s-appr', '请选择鉴权方案', 'q-1')
      expect(hub.getAwaitingHuman('s-appr')?.kind).toBe('question')
      const abortCtrl = new AbortController()
      const abortReq = hub.requestApproval('s-appr', {
        member: 'w3',
        toolName: 'bash',
        summary: 'deploy',
        timeoutMs: 60_000,
        signal: abortCtrl.signal,
      })
      expect(hub.getAwaitingHuman('s-appr')?.kind).toBe('approval')
      abortCtrl.abort()
      expect(await abortReq.promise).toBe('deny')
      expect(hub.getAwaitingHuman('s-appr')?.kind).toBe('question')
    } finally {
      hub.disposeAll()
    }
  })

  it('detects 3x same-test failure oscillation loops, 20-step soft heartbeat, 25-step hard cap, and silent workers', () => {
    let nowMs = 5_000
    const hub = new LiveTelemetryHub({ now: () => nowMs })
    try {
      expect(isLikelyTestToolCall('bash', 'pnpm vitest run')).toBe(true)
      expect(isLikelyTestToolCall('read', 'test/unit.test.ts')).toBe(false)

      hub.recordTurnStart('s-wd', 'w-loop')
      // 3 consecutive failures on the exact same test command
      for (let i = 1; i <= 3; i += 1) {
        hub.recordToolStart('s-wd', 'w-loop', 'bash', 'npx vitest run test/foo.test.ts')
        const end = hub.recordToolEnd('s-wd', 'w-loop', 'bash', false)
        expect(end.oscillationCount).toBe(i)
        expect(end.oscillationTriggered).toBe(i >= 3)
      }

      // Advance steps to soft heartbeat (20) & hard cap (25)
      let softSeen = false
      let hardSeen = false
      for (let s = 1; s <= 25; s += 1) {
        const res = hub.recordPreStep('s-wd', 'w-loop')
        if (res.softHeartbeatDue) softSeen = true
        if (res.hardLimitReached) hardSeen = true
      }
      expect(softSeen).toBe(true)
      expect(hardSeen).toBe(true)

      // Advance clock beyond silence timeout (180s)
      nowMs += 185_000
      const alerts = hub.inspectWatchdog('s-wd', {
        workingMembers: ['w-loop'],
        workerSilenceTimeoutMs: 180_000,
      })
      const kinds = alerts.map(a => a.kind)
      expect(kinds).toContain('oscillation_loop')
      expect(kinds).toContain('step_hard_limit')
      expect(kinds).toContain('silent_worker')

      // Passing the test command resets oscillationCount
      hub.recordToolStart('s-wd', 'w-loop', 'bash', 'npx vitest run test/foo.test.ts')
      const passEnd = hub.recordToolEnd('s-wd', 'w-loop', 'bash', true)
      expect(passEnd.oscillationCount).toBe(0)
      expect(passEnd.oscillationTriggered).toBe(false)
    } finally {
      hub.disposeAll()
    }
  })
})

describe('store & protocol: compact SwarmDeltaRecord, legacy replay, dshSwarmSummary (~200B), and incremental plan upsert', () => {
  it('replays legacy RosterSnapshotRecord followed by compact SwarmDeltaRecord operations cleanly', () => {
    const { session, events } = makeRealSession('s-delta')
    let full: SwarmProjectionState = swarmProjectionDefinition.init()
    let summaryInternal: SwarmSummaryInternalState = swarmSummaryProjectionDefinition.init()

    const applyAll = (ev: SessionEvent) => {
      full = applySwarmEvent(full, ev)
      summaryInternal = applySwarmSummaryEvent(summaryInternal, ev)
    }

    // Legacy snapshot seed
    writeRosterSnapshot(session, {
      handoffId: 'h-delta',
      status: 'active',
      mode: 'teamwork',
      title: '增量账本测试',
      objective: '验证兼容性',
      members: [makeMember({ name: 'coordinator', role: 'coordinator', state: 'waiting', workspaceMode: 'inherit' })],
      plan: [{ id: 'T1', title: '初始切片', status: 'pending', attempts: 0 }],
      metrics: { turnsUsed: 1, boostEscalations: 0, failovers: 0, stallNudges: 0 },
      updatedAt: 100,
    })

    // Compact deltas: add member, patch boost, upsert plan incrementally, record land & rollback, awaitingHuman, metrics
    writeDeltaRecord(session, {
      v: 1,
      handoffId: 'h-delta',
      op: 'member_upsert',
      member: makeMember({ name: 'w1', role: 'worker', state: 'working', workspaceMode: 'tree', landed: false }),
      metricsDelta: { turnsUsed: 1 },
      ts: 110,
    })
    writeDeltaRecord(session, {
      v: 1,
      handoffId: 'h-delta',
      op: 'member_patch',
      name: 'w1',
      patch: { tier: 'boost', boostEffective: true },
      metricsDelta: { boostEscalations: 1 },
      ts: 120,
    })
    writeDeltaRecord(session, {
      v: 1,
      handoffId: 'h-delta',
      op: 'plan_upsert',
      items: [
        { id: 'T1', title: '初始切片', status: 'done', attempts: 0 },
        { id: 'T2', title: '新增切片', status: 'pending', blockedBy: ['T1'], attempts: 0 },
      ],
      ts: 130,
    })
    writeDeltaRecord(session, {
      v: 1,
      handoffId: 'h-delta',
      op: 'land_record',
      entry: { landId: 'land-001', member: 'w1', landedAt: 140, files: ['src/a.ts'] },
      ts: 140,
    })
    writeDeltaRecord(session, {
      v: 1,
      handoffId: 'h-delta',
      op: 'awaiting_human',
      awaitingHuman: { kind: 'question', id: 'q-1', summary: '确认架构选型' },
      ts: 145,
    })
    writeDeltaRecord(session, {
      v: 1,
      handoffId: 'h-delta',
      op: 'metrics_sync',
      tokenUsage: { input: 1000, cachedInput: 500, output: 200, reasoning: 0, estimatedCostUsd: 0.001 },
      cacheHitRate: 0.3333,
      boostShare: 0.5,
      budgetPct: 0.25,
      ts: 150,
    })

    for (const ev of events) applyAll(ev)

    expect(events.some(e => (e as { type: string }).type === DELTA_RECORD_TYPE)).toBe(true)
    expect(full?.plan.map(t => `${t.id}:${t.status}`)).toEqual(['T1:done', 'T2:pending'])
    expect(isTaskReady(full!.plan[1], full!.plan)).toBe(true)
    const w1 = full?.members.find(m => m.name === 'w1')
    expect(w1?.tier).toBe('boost')
    expect(w1?.boostEffective).toBe(true)
    expect(w1?.landed).toBe(true)
    expect(w1?.lastLandId).toBe('land-001')
    expect(full?.metrics.boostEscalations).toBe(1)
    expect(full?.metrics.turnsUsed).toBe(2)

    // Summary projection invariants: ~200B compact wire JSON & board-event reference stability!
    expect(SUMMARY_PROJECTION_KEY).toBe('dshSwarmSummary')
    expect(swarmSummaryProjectionDefinition.wire.summary).toBe(true)
    const summaryBeforeBoard = summaryInternal?.view
    expect(summaryBeforeBoard).toMatchObject({
      handoffId: 'h-delta',
      activeCount: 1,
      waitingCount: 1,
      unlandedCount: 0,
      doneTasks: 1,
      totalTasks: 2,
      awaitingHuman: { kind: 'question', id: 'q-1', summary: '确认架构选型' },
    })
    const summaryBytes = Buffer.byteLength(JSON.stringify(summaryBeforeBoard), 'utf8')
    expect(summaryBytes).toBeLessThanOrEqual(400)

    // Board chatter MUST be strictly reference-stable (`Object.is`) on `dshSwarmSummary`
    writeBoardRecord(session, {
      handoffId: 'h-delta',
      seq: 1,
      author: 'w1',
      authorRole: 'worker',
      text: 'noisy board update',
      ts: 160,
    })
    const boardEv = events[events.length - 1]
    const afterBoardSummary = applySwarmSummaryEvent(summaryInternal, boardEv)
    expect(Object.is(afterBoardSummary, summaryInternal)).toBe(true)

    // Rollback delta flips landed back to false & increments unlandedCount
    writeDeltaRecord(session, {
      v: 1,
      handoffId: 'h-delta',
      op: 'land_rollback',
      landId: 'land-001',
      member: 'w1',
      ts: 170,
    })
    applyAll(events[events.length - 1])
    expect(full?.members.find(m => m.name === 'w1')?.landed).toBe(false)
    expect(summaryInternal?.view.unlandedCount).toBe(1)

    // `computeSwarmSummaryView` parity check
    const derived = computeSwarmSummaryView(full!)
    expect(derived.unlandedCount).toBe(1)
    expect(derived.doneTasks).toBe(1)
  })

  it('merges plan tasks incrementally by id, resets only on replaceAll, and detects artifact/scope warnings', () => {
    const base = [
      { id: 'T1', title: 'one', status: 'done' as const, attempts: 0 },
      { id: 'T2', title: 'two', status: 'pending' as const, blockedBy: ['T1'], attempts: 0 },
    ]
    const merged = mergePlanTasks(base, [
      { id: 'T2', title: 'two-updated', status: 'in_progress' as const, blockedBy: ['T1'], attempts: 1 },
      { id: 'T3', title: 'three', status: 'pending' as const, blockedBy: ['T2'], attempts: 0 },
    ])
    expect(merged.map(t => `${t.id}:${t.status}`)).toEqual(['T1:done', 'T2:in_progress', 'T3:pending'])
    expect(merged[1].title).toBe('two-updated')
    expect(isTaskReady(merged[2], merged)).toBe(false)

    const replaced = mergePlanTasks(merged, [{ id: 'R1', title: 'reset', status: 'pending' as const, attempts: 0 }], true)
    expect(replaced.map(t => t.id)).toEqual(['R1'])

    expect(isBuildArtifactPath('dist/index.js')).toBe(true)
    expect(isBuildArtifactPath('packages/app/.tsbuildinfo')).toBe(true)
    expect(isBuildArtifactPath('src/core.ts')).toBe(false)
    expect(isPathOutsideOwnedPaths('src/api/auth.ts', ['src/api'])).toBe(false)
    expect(isPathOutsideOwnedPaths('src/secret/key.ts', ['src/api'])).toBe(true)
  })

  it('exposes SwarmStore.getSummaryView() and persists compact deltas via helper methods', async () => {
    const { session, events } = makeRealSession('s-store-summary')
    let projected: SwarmProjectionState = swarmProjectionDefinition.init()
    let summaryState: SwarmSummaryInternalState = swarmSummaryProjectionDefinition.init()

    const fakeCtx = {
      sessionProjections: {
        async register(def: { key: string }) {
          if (def.key === SUMMARY_PROJECTION_KEY) {
            return { stateOf: () => summaryState, async dispose() {} }
          }
          return { stateOf: () => projected, async dispose() {} }
        },
      },
    }
    const store = new SwarmStore(fakeCtx as never)
    await store.init()
    const sync = () => {
      let f: SwarmProjectionState = swarmProjectionDefinition.init()
      let s: SwarmSummaryInternalState = swarmSummaryProjectionDefinition.init()
      for (const ev of events) {
        f = applySwarmEvent(f, ev)
        s = applySwarmSummaryEvent(s, ev)
      }
      projected = f
      summaryState = s
    }

    store.updateStatus(session, 'h-s', 'active', { mode: 'swarm', title: '摘要测试' }, 10)
    store.upsertMember(session, 'h-s', makeMember({ name: 'w1', state: 'working', landed: false }), undefined, 20)
    sync()
    const view = store.getSummaryView(session)
    expect(view?.title).toBe('摘要测试')
    expect(view?.unlandedCount).toBe(1)

    await store.dispose()
  })
})

describe('worktree & shadow: rollbackLand, includeFiles, warnings, getFileDiff, dual-root & shadow verify queue', () => {
  it('supports selective includeFiles, read-only previewLand warnings, atomic rollbackLand without clobbering unrelated files, and getFileDiff', async () => {
    await withTempDir('dsh-swarm-wt-tx-', async (repo) => {
      const mgr = new SwarmWorktreeManager()
      git(repo, ['init'])
      git(repo, ['config', 'core.autocrlf', 'false'])
      git(repo, ['config', 'user.name', 'Test User'])
      git(repo, ['config', 'user.email', 'test@example.com'])
      writeFileSync(join(repo, 'base.txt'), 'init\n', 'utf8')
      git(repo, ['add', '.'])
      git(repo, ['commit', '-m', 'init'])

      const wa = await mgr.createTree(repo, 'worker-a')
      writeFileSync(join(wa.workspacePath, 'keep.txt'), 'from worker a\n', 'utf8')
      writeFileSync(join(wa.workspacePath, 'skip-me.txt'), 'do not land\n', 'utf8')
      mkdirSync(join(wa.workspacePath, 'dist'), { recursive: true })
      writeFileSync(join(wa.workspacePath, 'dist', 'bundle.js'), 'console.log(1)\n', 'utf8')
      // Large edit (>70KiB) to confirm untruncated getFileDiff
      const bigContent = 'export const line = "abcdef0123456789";\n'.repeat(2_000)
      writeFileSync(join(wa.workspacePath, 'big.ts'), bigContent, 'utf8')

      // Snapshot real worker index before previewLand to confirm read-only preview
      const idxPath = join(wa.workspacePath, '.git')
      const preview = await mgr.previewLand(repo, 'worker-a', wa.workspacePath, wa.baseSha, {
        ownedPaths: ['keep.txt', 'big.ts'],
      })
      expect(existsSync(idxPath)).toBe(true)
      expect(preview.ok).toBe(true)
      const distMeta = preview.fileEntries.find(f => f.path === 'dist/bundle.js')
      const skipMeta = preview.fileEntries.find(f => f.path === 'skip-me.txt')
      const keepMeta = preview.fileEntries.find(f => f.path === 'keep.txt')
      expect(distMeta?.buildArtifactWarning).toBe(true)
      expect(skipMeta?.ownedPathWarning).toBe(true)
      expect(keepMeta?.ownedPathWarning).toBeFalsy()

      // Full untruncated single-file diff (>64 KiB)
      const fullDiff = await mgr.getFileDiff(repo, 'worker-a', wa.workspacePath, 'big.ts', wa.baseSha)
      expect(fullDiff.ok).toBe(true)
      expect(fullDiff.diff.length).toBeGreaterThan(65_536)

      // Selective land ONLY keep.txt
      const landed = await mgr.landTree(repo, 'worker-a', wa.workspacePath, wa.baseSha, {
        includeFiles: ['keep.txt'],
      })
      expect(landed.ok).toBe(true)
      expect(landed.landId).toBeTruthy()
      expect(existsSync(join(repo, 'keep.txt'))).toBe(true)
      expect(existsSync(join(repo, 'skip-me.txt'))).toBe(false)

      // Unrelated edit in repo must survive rollbackLand!
      writeFileSync(join(repo, 'unrelated.txt'), 'stays intact\n', 'utf8')
      const rolled = await mgr.rollbackLand(repo, landed.landId!)
      expect(rolled.ok).toBe(true)
      expect(existsSync(join(repo, 'keep.txt'))).toBe(false)
      expect(readFileSync(join(repo, 'unrelated.txt'), 'utf8')).toBe('stays intact\n')

      // Duplicate rollback cleanly rejected
      const secondRollback = await mgr.rollbackLand(repo, landed.landId!)
      expect(secondRollback.ok).toBe(false)

      // After rollback, worker-a reports unlanded changes again
      const unlanded = await mgr.hasUnlandedChanges(repo, 'worker-a', wa.workspacePath, wa.baseSha)
      expect(unlanded.hasChanges).toBe(true)

      // Verify shadow integration queue rejects red check without touching rootCwd, then passes green
      const hub = new LiveTelemetryHub()
      const shadowRed = await verifyAndLand({
        rootCwd: repo,
        member: {
          name: 'worker-a',
          workspaceMode: 'tree',
          workspacePath: wa.workspacePath,
          baseSha: wa.baseSha,
        },
        worktrees: mgr,
        includeFiles: ['keep.txt'],
        verifyCommand: `${process.execPath} -e "process.exit(1)"`,
        telemetry: hub,
        rootSessionId: 's-shadow',
      })
      expect(shadowRed.ok).toBe(false)
      expect(shadowRed.shadowVerify?.phase).toBe('failed')
      expect(existsSync(join(repo, 'keep.txt'))).toBe(false)

      const shadowGreen = await verifyAndLand({
        rootCwd: repo,
        member: {
          name: 'worker-a',
          workspaceMode: 'tree',
          workspacePath: wa.workspacePath,
          baseSha: wa.baseSha,
        },
        worktrees: mgr,
        includeFiles: ['keep.txt'],
        verifyCommand: `${process.execPath} -e "process.exit(0)"`,
        telemetry: hub,
        rootSessionId: 's-shadow',
      })
      expect(shadowGreen.ok).toBe(true)
      expect(shadowGreen.shadowVerify?.phase).toBe('passed')
      expect(existsSync(join(repo, 'keep.txt'))).toBe(true)

      hub.disposeAll()
      await cleanupShadowTree(repo)
      await mgr.removeTree(repo, wa.workspacePath, 'worker-a')
    })
  }, 20_000)

  it('resolves dual managed worktree roots cleanly (rootCwd + optional nativeWtRoot on WSL /mnt/*)', () => {
    const winOrLocal = resolveManagedWorktreeRoots(process.cwd())
    expect(winOrLocal.rootCwd).toBeTruthy()
    if (process.platform === 'win32') {
      expect(winOrLocal.nativeWtRoot).toBeNull()
    }
  })
})

describe('protocol: LLM Tool Schema Budget Gate (permanent anti-regression lock)', () => {
  it('enforces strict serialized JSON Schema ceilings and blocks human-only params from leaking onto the LLM surface', () => {
    const coordJson = JSON.stringify(z.toJSONSchema(swarmToolArgsSchema))
    const workerJson = JSON.stringify(z.toJSONSchema(workerSwarmToolArgsSchema))
    const postJson = JSON.stringify(z.toJSONSchema(postMessageArgsSchema))

    expect(coordJson.length).toBeLessThanOrEqual(2_200)
    expect(workerJson.length).toBeLessThanOrEqual(1_400)

    const coordSchema = JSON.parse(coordJson) as {
      properties?: Record<string, { enum?: string[] }>
    }
    const workerSchema = JSON.parse(workerJson) as {
      properties?: Record<string, { enum?: string[] }>
    }
    const postSchema = JSON.parse(postJson) as {
      properties?: Record<string, unknown>
    }

    const coordProps = Object.keys(coordSchema.properties ?? {})
    const workerProps = Object.keys(workerSchema.properties ?? {})
    const postProps = Object.keys(postSchema.properties ?? {})

    // Removed human-only / redundant parameters MUST stay absent from LLM schemas
    expect(coordSchema.properties?.action?.enum ?? []).not.toContain('unland')
    expect(workerSchema.properties?.action?.enum ?? []).not.toContain('unland')
    expect(workerSchema.properties?.action?.enum ?? []).not.toContain('title')
    expect(workerSchema.properties?.action?.enum ?? []).not.toContain('plan')

    for (const removed of ['landId', 'includeFiles', 'skipVerify', 'replaceAll', 'contextMode', 'discardUnlanded']) {
      expect(coordProps).not.toContain(removed)
      expect(workerProps).not.toContain(removed)
    }
    expect(postProps).not.toContain('channel')

    // Minimal `force` and Phase D `agent` stay present on both schemas
    expect(coordProps).toContain('force')
    expect(workerProps).toContain('force')
    expect(coordProps).toContain('agent')
    expect(workerProps).toContain('agent')

    // All 29 human Web UI RPC methods stay intact (19 Phase C + 8 Phase D + 2 auto-dispatch)
    expect(SWARM_RPC_METHODS).toHaveLength(29)
    expect(SWARM_RPC_METHODS).toContain('rollbackLand')
    expect(SWARM_RPC_METHODS).toContain('landMember')
    expect(SWARM_RPC_METHODS).toContain('killMember')
    for (const dRpc of [
      'getEnvironment',
      'applyRoutingPreset',
      'probeRoutes',
      'switchMemberModel',
      'importCcSwitch',
      'relayToWorker',
      'answerQuestion',
      'probeAgents',
      'evaluateAutoDispatch',
      'setAutoDispatchMode',
    ] as const) {
      expect(SWARM_RPC_METHODS).toContain(dRpc)
    }
  })
})

// ---------------------------------------------------------------------------
// 5. Phase D Unit Tests: SwarmRouter, CLI Worker, Shell Runtime, WSL Bridge & SysLoad
// ---------------------------------------------------------------------------

describe('Phase D: SwarmRouter (3-state circuit breaker, sticky routing, allowlist, tariff & read-only CC Switch import)', () => {
  it('transitions closed -> open -> half_open -> closed/open, enforces sticky routing, allowlist, tariffs & key masking', () => {
    let nowMs = 10_000
    const router = new SwarmRouter(
      { on: () => () => {} } as never,
      () => ({
        ...DEFAULT_SWARM_CONFIG,
        circuitBreakerThreshold: 2,
        circuitBreakerCooldownMs: 5_000,
        modelAllowlist: ['deepseek/deepseek-chat', 'deepseek/deepseek-reasoner', 'anthropic/claude-sonnet-4'],
      }),
      { now: () => nowMs },
    )
    try {
      expect(maskApiKey('sk-1234567890abcdef')).not.toContain('1234567890ab')
      expect(maskApiKey('sk-1234567890abcdef')).toContain('sk-')
      expect(router.isAllowedByAllowlist('deepseek', 'deepseek-chat')).toBe(true)
      expect(router.isAllowedByAllowlist('evil', 'banned-model')).toBe(false)

      const t = resolveRouteTariff('deepseek', 'deepseek-reasoner')
      expect(t).toBeDefined()
      expect(t!.inputPerMillionUsd).toBeGreaterThan(0)
      expect(t!.outputPerMillionUsd).toBeGreaterThan(0)

      const candidates = [
        { provider: 'deepseek', model: 'deepseek-chat' },
        { provider: 'deepseek', model: 'deepseek-reasoner' },
        { provider: 'anthropic', model: 'claude-sonnet-4' },
      ]

      // Sticky route wins while healthy
      const stickyKey = routeKeyOf('deepseek', 'deepseek-reasoner')
      expect(router.selectNextHealthyRoute(candidates, { stickyKey })?.model).toBe('deepseek-reasoner')

      // 2 failures trip circuit breaker to `open`
      router.recordRouteFailure('deepseek', 'deepseek-chat', '429 rate limit', 120)
      expect(router.canAttemptRoute('deepseek', 'deepseek-chat', nowMs)).toBe(true)
      router.recordRouteFailure('deepseek', 'deepseek-chat', '503 overloaded', 140)
      expect(router.canAttemptRoute('deepseek', 'deepseek-chat', nowMs)).toBe(false)
      expect(router.getRouteHealth().find(r => r.routeKey === 'deepseek/deepseek-chat')?.state).toBe('open')

      // After cooldown (>= 5,000ms clamped minimum), transitions to `half_open` and allows a single probe
      nowMs += 6_000
      expect(router.canAttemptRoute('deepseek', 'deepseek-chat', nowMs)).toBe(true)
      router.recordRouteSuccess('deepseek', 'deepseek-chat', { ttftMs: 180, tokensPerSec: 65, latencyMs: 420 })
      expect(router.getRouteHealth().find(r => r.routeKey === 'deepseek/deepseek-chat')?.state).toBe('closed')
    } finally {
      router.dispose()
    }
  })

  it('imports a temporary node:sqlite CC Switch DB read-only in dryRun & live mode without leaking raw API keys', async () => {
    await withTempDir('dsh-swarm-ccswitch-', async (dir) => {
      const dbPath = join(dir, 'cc-switch.db')
      const secretKey = 'sk-SUPERSECRETKEY9988776655'
      const sqlite = await import('node:sqlite')
      const db = new sqlite.DatabaseSync(dbPath)
      db.exec(`
        CREATE TABLE providers (
          id TEXT PRIMARY KEY,
          app_type TEXT,
          name TEXT,
          settings_config TEXT,
          website_url TEXT,
          category TEXT
        );
      `)
      const stmt = db.prepare('INSERT INTO providers (id, app_type, name, settings_config, website_url, category) VALUES (?, ?, ?, ?, ?, ?)')
      stmt.run(
        'prov-ds',
        'claude',
        'DeepSeek Main',
        JSON.stringify({
          env: {
            ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic',
            ANTHROPIC_AUTH_TOKEN: secretKey,
            ANTHROPIC_MODEL: 'deepseek-chat',
          },
        }),
        'https://deepseek.com',
        'primary',
      )
      db.close()

      const router = new SwarmRouter(
        { on: () => () => {} } as never,
        () => ({ ...DEFAULT_SWARM_CONFIG }),
      )
      try {
        const dryRes = await router.importFromCcSwitchDb({ dbPath, dryRun: true })
        expect(dryRes.ok).toBe(true)
        expect(dryRes.found).toBe(true)
        expect(dryRes.candidates.length).toBeGreaterThanOrEqual(1)
        expect(JSON.stringify(dryRes)).not.toContain(secretKey)

        const liveRes = await router.importFromCcSwitchDb({
          dbPath,
          dryRun: false,
          selectedIds: [dryRes.candidates[0].id],
        })
        expect(liveRes.ok).toBe(true)
        expect(liveRes.importedIds).toContain(dryRes.candidates[0].id)
        expect(JSON.stringify(liveRes)).not.toContain(secretKey)
      } finally {
        router.dispose()
      }
    })
  })
})

describe('Phase D: cli-worker, shell-runtime, wsl-bridge & SystemLoadMonitor', () => {
  it('scrubs external env vars, builds host & wsl:* CLI commands, and parses NDJSON stream events', () => {
    const scrubbed = scrubExternalEnv('claude', {
      PATH: '/usr/bin',
      DSH_HOME: '/secret/dsh',
      LINGSHU_WSL_CLEAN_ROOT: '/secret/wsl',
      OPENAI_API_KEY: 'sk-openai-leak',
      ANTHROPIC_API_KEY: 'sk-anthropic-ok',
    })
    expect(scrubbed.DSH_HOME).toBeUndefined()
    expect(scrubbed.LINGSHU_WSL_CLEAN_ROOT).toBeUndefined()
    expect(scrubbed.OPENAI_API_KEY).toBeUndefined()
    expect(scrubbed.ANTHROPIC_API_KEY).toBe('sk-anthropic-ok')

    const claudeSpec = parseAgentRuntimeSpec('claude')!
    const hostCmd = buildCliCommand(claudeSpec, { prompt: 'fix bug', readOnly: true })
    expect(hostCmd.executable).toBe('claude')
    expect(hostCmd.args).toContain('--permission-mode')
    expect(hostCmd.args).toContain('plan')

    const wslSpec = parseAgentRuntimeSpec('wsl:codex')!
    const wslCmd = buildCliCommand(wslSpec, {
      prompt: 'run tests',
      readOnly: true,
      wslWorkspacePath: '/tmp/wt/w1',
      wslDistro: 'Ubuntu-24.04',
    })
    const wslFullCmd = [wslCmd.executable, ...wslCmd.args].join(' ')
    if (process.platform === 'win32') {
      expect(wslCmd.executable.toLowerCase()).toContain('wsl')
      expect(wslCmd.args.join(' ')).toContain('codex')
    } else {
      expect(wslCmd.executable).toBe('codex')
    }
    expect(wslFullCmd).toContain('codex')
    expect(wslFullCmd).toContain('read-only')

    const parsed = parseCliStreamEvent('claude', JSON.stringify({
      type: 'assistant',
      session_id: 'ext-s1',
      message: {
        content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'src/a.ts' } }],
        usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 80 },
      },
    }))
    expect(parsed?.externalSessionId).toBe('ext-s1')
    expect(parsed?.usage?.inputTokens).toBe(120)
    expect(parsed?.usage?.cacheReadTokens).toBe(80)
  })

  it('probes pwsh7, normalizes quoted command executables, and smart-prunes huge output with error + tail retention', async () => {
    const pwsh = await probePwshEnvironment()
    if (pwsh.available) {
      expect(pwsh.version).toBeTruthy()
      expect(Number(pwsh.version!.split('.')[0])).toBeGreaterThanOrEqual(7)
    }

    expect(normalizePwsh7QuotedCommand('"C:\\Program Files\\node\\node.exe" -e "1"')).toBe('& "C:\\Program Files\\node\\node.exe" -e "1"')
    expect(normalizePwsh7QuotedCommand('"hello" + "world"')).toBe('"hello" + "world"')

    await withTempDir('dsh-swarm-prune-', async (logDir) => {
      const noisy = [
        ...Array.from({ length: 120 }, (_, i) => `\x1b[32mCompiling module ${i}...\x1b[0m\r`),
        'Error: TS2345 Argument mismatch at src/foo.ts:42',
        ...Array.from({ length: 120 }, (_, i) => `progress line ${i}`),
        'FAIL summary: 1 failed, 99 passed',
      ].join('\n')
      const pruned = smartPruneCommandOutput(noisy, { maxChars: 1_200, logDir, label: 'unit-test' })
      expect(pruned.truncated).toBe(true)
      expect(pruned.text.length).toBeLessThanOrEqual(1_400)
      expect(pruned.text).toContain('TS2345')
      expect(pruned.text).toContain('FAIL summary: 1 failed')
      expect(pruned.logPath && existsSync(pruned.logPath)).toBe(true)
    })
  })

  it('round-trips UTF-8 PAX tar archives cleanly, blocks Tar-Slip/symlinks, and converts Win/WSL paths', async () => {
    expect(windowsPathToWslPath('F:\\Code\\Ai产物\\Lingshu-swarm')).toBe('/mnt/f/Code/Ai产物/Lingshu-swarm')
    expect(wslPathToWindowsPath('/mnt/f/Code/Ai产物/Lingshu-swarm')).toBe('F:\\Code\\Ai产物\\Lingshu-swarm')

    await withTempDir('dsh-swarm-tar-', async (destDir) => {
      const tar = buildTarArchive([
        { relPosix: 'src/中文组件.ts', buf: Buffer.from('export const ok = true\n', 'utf8'), mode: 0o644 },
      ])
      const extracted = extractTarArchiveToDir(tar, destDir)
      expect(extracted).toEqual(['src/中文组件.ts'])
      expect(readFileSync(join(destDir, 'src', '中文组件.ts'), 'utf8')).toBe('export const ok = true\n')

      // Tar-Slip path traversal safely skipped without writing outside destDir
      const evilTar = buildTarArchive([
        { relPosix: '../escape.txt', buf: Buffer.from('evil', 'utf8'), mode: 0o644 },
      ])
      expect(extractTarArchiveToDir(evilTar, destDir)).toEqual([])
      expect(existsSync(join(destDir, '..', 'escape.txt'))).toBe(false)

      // Symlink entry safely skipped (manually construct POSIX typeflag '2' header)
      const hdr = Buffer.alloc(512, 0)
      hdr.write('evil-link', 0, 'utf8')
      hdr.write('0000777\0', 100, 'ascii')
      hdr.write('0000000\0', 108, 'ascii')
      hdr.write('0000000\0', 116, 'ascii')
      hdr.write('00000000000\0', 124, 'ascii')
      hdr.write('00000000000\0', 136, 'ascii')
      hdr.write('        ', 148, 'ascii')
      hdr.write('2', 156, 'ascii') // symlink typeflag
      hdr.write('/etc/passwd', 157, 'utf8')
      hdr.write('ustar\0', 257, 'ascii')
      hdr.write('00', 263, 'ascii')
      let sum = 0
      for (let i = 0; i < 512; i += 1) sum += hdr[i]
      hdr.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii')
      const symTar = Buffer.concat([hdr, Buffer.alloc(1024, 0)])
      expect(extractTarArchiveToDir(symTar, destDir)).toEqual([])
      expect(existsSync(join(destDir, 'evil-link'))).toBe(false)
    })
  })

  it('computes CPU percent and triggers SystemLoadMonitor backpressure when free memory is below threshold', () => {
    const prev = [{ model: 'cpu', speed: 2000, times: { user: 100, nice: 0, sys: 0, idle: 900, irq: 0 } }]
    const next = [{ model: 'cpu', speed: 2000, times: { user: 200, nice: 0, sys: 0, idle: 1000, irq: 0 } }]
    expect(computeCpuPercent(prev, next)).toBeCloseTo(50, 1)

    let freeBytes = 128 * 1024 * 1024 // 128 MiB -> critical below 512 MiB
    const mon = new SystemLoadMonitor({
      getMinFreeMemMb: () => 512,
      getConfiguredMaxWorkers: () => 4,
      getActiveWorkers: () => 2,
      readCpus: () => next,
      readMemory: () => ({ freeBytes, totalBytes: 8 * 1024 * 1024 * 1024, rssBytes: 256 * 1024 * 1024 }),
    })
    try {
      const snapLow = mon.sampleNow()
      expect(snapLow.pressure).toBe('critical')
      expect(mon.shouldBackpressure()).toBe(true)

      freeBytes = 4 * 1024 * 1024 * 1024
      const snapOk = mon.sampleNow()
      expect(snapOk.pressure).toBe('normal')
      expect(mon.shouldBackpressure()).toBe(false)
    } finally {
      mon.dispose()
    }
  })
})

// ---------------------------------------------------------------------------
// 6. Phase E Permanent Microkernel & Modularity Architecture Gates
// ---------------------------------------------------------------------------

describe('Phase E: microkernel & modularity permanent architecture gates', () => {
  const SRC_ROOT = resolve(import.meta.dirname, '../src')

  function walkSrcFiles(dir: string): string[] {
    const out: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) out.push(...walkSrcFiles(full))
      else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
    }
    return out
  }

  it('enforces single hook gateway, single system primitives module, and strict file-size ceilings', () => {
    const allFiles = walkSrcFiles(SRC_ROOT).map((abs) => {
      const rel = abs.slice(SRC_ROOT.length + 1).replace(/\\/g, '/')
      const text = readFileSync(abs, 'utf8')
      const lines = text.split(/\r?\n/).length
      return { rel, text, lines }
    })

    // 1) Anti-monolith file size gates
    const rootIndex = allFiles.find(f => f.rel === 'index.ts')!
    expect(rootIndex.lines).toBeLessThanOrEqual(180)

    const facades = [
      'board.ts', 'cli-worker.ts', 'prompt.ts', 'protocol.ts', 'router.ts',
      'sessions.ts', 'shadow.ts', 'shell-runtime.ts', 'store.ts', 'sysload.ts',
      'telemetry.ts', 'tools.ts', 'worktree.ts', 'wsl-bridge.ts',
    ]
    for (const name of facades) {
      const file = allFiles.find(f => f.rel === name)
      expect(file, `missing thin facade ${name}`).toBeDefined()
      expect(file!.lines, `facade ${name} exceeded 30 lines`).toBeLessThanOrEqual(30)
    }

    const oversizedBackend = allFiles
      .filter(f => f.rel.includes('/') && !f.rel.startsWith('ui/') && f.lines > 650)
      .map(f => `${f.rel}:${f.lines}`)
    expect(oversizedBackend).toEqual([])

    // 2) Single DSH Cordis Hook Gateway (`src/kernel/hook-gateway.ts`)
    // All lifecycle hook subscriptions must flow through DshHookGateway (`hooks.on` / `gateway.on`),
    // never directly via Cordis `ctx.on(...)` / `agent.ctx.on(...)` outside the gateway module.
    const directHookRe = /(?<!\bhooks)(?<!\bgateway)\.on\(\s*['"](?:agent|tools|llm|user-questions|approval|session)\//
    const hookLeaks = allFiles
      .filter(f => f.rel !== 'kernel/hook-gateway.ts' && directHookRe.test(f.text))
      .map(f => f.rel)
    expect(hookLeaks).toEqual([])

    // 3) Single System Primitives module (`src/modules/proc/*`)
    const sysDefRe = /(?:function\s+(?:scrubVerifyEnv|scrubExternalEnv|resolveWin32Command)\b|const\s+SAFE_[A-Z_]*DISTRO\b|['"](?:wsl\.exe|taskkill)['"])/
    const sysLeaks: string[] = []
    for (const f of allFiles) {
      if (f.rel.startsWith('modules/proc/')) continue
      if (facades.includes(f.rel)) continue
      const lines = f.text.split(/\r?\n/)
      lines.forEach((line, idx) => {
        const s = line.trim()
        if (s.startsWith('//') || s.startsWith('*') || s.startsWith('/*')) return
        if (s.startsWith('import ') || (s.startsWith('export ') && s.includes(' from '))) return
        if (sysDefRe.test(s)) sysLeaks.push(`${f.rel}:${idx + 1}: ${s}`)
      })
    }
    expect(sysLeaks).toEqual([])
  })

  it('boots SwarmKernel modules in topological order, rejects cycles, disposes in reverse, and supports pluggable custom modules', async () => {
    const order: string[] = []
    const dummyCtx = { on: () => () => {} } as unknown as Context
    const greetingToken = createServiceToken<string>('test:greeting')

    const kernel = new SwarmKernel({ ctx: dummyCtx, getConfig: () => ({ ...DEFAULT_SWARM_CONFIG }) })
    kernel
      .use({
        id: 'consumer',
        dependsOn: ['provider'],
        setup(kctx) {
          order.push(`setup:consumer:${kctx.require(greetingToken)}`)
          kctx.onDispose(() => { order.push('dispose:consumer') })
          kctx.actions.define({
            name: 'custom.echo',
            auth: 'owner',
            bindings: { rpc: 'getState' },
            inputSchema: z.object({ msg: z.string().min(1) }),
            handler: async (input) => ({ echoed: input.msg }),
          })
        },
      })
      .use({
        id: 'provider',
        setup(kctx) {
          order.push('setup:provider')
          kctx.provide(greetingToken, 'hello')
          kctx.onDispose(() => { order.push('dispose:provider') })
        },
      })

    await kernel.boot()
    expect(order).toEqual(['setup:provider', 'setup:consumer:hello'])

    const customOk = await kernel.actions.invokeRpc('getState', { msg: 'ping' }, { isOwner: true })
    expect(customOk.ok).toBe(true)
    if (customOk.ok) expect(customOk.value).toEqual({ echoed: 'ping' })

    await kernel.dispose()
    expect(order).toEqual([
      'setup:provider',
      'setup:consumer:hello',
      'dispose:consumer',
      'dispose:provider',
    ])

    // Cyclic dependency rejected deterministically
    const cyclic = new SwarmKernel({ ctx: dummyCtx, getConfig: () => ({ ...DEFAULT_SWARM_CONFIG }) })
    cyclic
      .use({ id: 'a', dependsOn: ['b'], setup() {} })
      .use({ id: 'b', dependsOn: ['a'], setup() {} })
    await expect(cyclic.boot()).rejects.toThrow(/circular|cycl/i)
    await cyclic.dispose()
  })

  it('orders DshHookGateway phases deterministically (guard -> policy -> bridge -> telemetry) and cleans up on disposeScope', async () => {
    const bound = new Map<string, Array<{ fn: (...a: unknown[]) => unknown; prepend: boolean }>>()
    const fakeCtx = {
      on(ev: string, fn: (...a: unknown[]) => unknown, opts?: { prepend?: boolean }) {
        const list = bound.get(ev) ?? []
        const item = { fn, prepend: opts?.prepend === true }
        if (item.prepend) list.unshift(item)
        else list.push(item)
        bound.set(ev, list)
        return () => {
          const cur = bound.get(ev) ?? []
          const idx = cur.indexOf(item)
          if (idx >= 0) cur.splice(idx, 1)
        }
      },
    } as unknown as Context

    const gw = new DshHookGateway(fakeCtx)
    const seq: string[] = []
    gw.on('agent/status', () => { seq.push('telemetry') }, { phase: 'telemetry', scope: 's-1' })
    gw.on('agent/status', () => { seq.push('policy') }, { phase: 'policy', scope: 's-1' })
    gw.on('agent/status', () => { seq.push('guard') }, { phase: 'guard', scope: 's-1' })
    gw.on('agent/status', () => { seq.push('bridge') }, { phase: 'bridge', scope: 's-1' })

    const listeners = bound.get('agent/status') ?? []
    for (const l of listeners) l.fn({ status: 'idle' })
    expect(seq).toEqual(['guard', 'policy', 'bridge', 'telemetry'])

    gw.disposeScope('s-1')
    expect((bound.get('agent/status') ?? [])).toHaveLength(0)
    gw.dispose()
  })

  it('enforces ActionRegistry uniform auth, Zod BAD_REQUEST validation, and SwarmActionError mapping', async () => {
    const reg = new ActionRegistry()
    reg.define({
      name: 'test.secret',
      auth: 'owner',
      bindings: { rpc: 'pause' },
      inputSchema: z.object({ sessionId: z.string().min(1) }),
      handler: async (input) => {
        if (input.sessionId === 'boom') {
          throw new SwarmActionError('CONFLICT', 'already paused')
        }
        return { paused: input.sessionId }
      },
    })

    const forbidden = await reg.invokeRpc('pause', { sessionId: 's1' }, { isOwner: false })
    expect(forbidden.ok).toBe(false)
    if (!forbidden.ok) expect(forbidden.error.code).toBe('FORBIDDEN')

    const bad = await reg.invokeRpc('pause', { sessionId: '' }, { isOwner: true })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error.code).toBe('BAD_REQUEST')

    const conflict = await reg.invokeRpc('pause', { sessionId: 'boom' }, { isOwner: true })
    expect(conflict.ok).toBe(false)
    if (!conflict.ok) expect(conflict.error.code).toBe('CONFLICT')

    const ok = await reg.invokeRpc('pause', { sessionId: 's1' }, { isOwner: true })
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.value).toEqual({ paused: 's1' })
    reg.dispose()
  })
})

describe('Default-WSL2 A1-Plus: 5-gate host routing, command compat, zero-secret wire & tariff', () => {
  it('enforces computeEffectiveDefaultEnv & isDefaultWslAllowedByHost 5-gate matrix and safe fallback', () => {
    const makeRootAgent = (provider: string | undefined, hasShell: boolean) => ({
      model: { current: () => (provider !== undefined ? { provider } : undefined) },
      ctx: { get: (name: string) => (name === 'shell' && hasShell ? {} : undefined) },
    })

    if (process.platform === 'win32') {
      // computeEffectiveDefaultEnv: default 'auto' prefers WSL2 when available & isolatedEnvReady
      expect(computeEffectiveDefaultEnv({ wslEnabled: true, defaultAgentEnv: 'auto' }, { available: true, isolatedEnvReady: true })).toBe('wsl')
      expect(computeEffectiveDefaultEnv({ wslEnabled: true, defaultAgentEnv: 'wsl' }, { available: true, isolatedEnvReady: true })).toBe('wsl')
      // Fallback paths -> 'host'
      expect(computeEffectiveDefaultEnv({ wslEnabled: true, defaultAgentEnv: 'auto' }, { available: true, isolatedEnvReady: false })).toBe('host')
      expect(computeEffectiveDefaultEnv({ wslEnabled: true, defaultAgentEnv: 'auto' }, { available: false, isolatedEnvReady: false })).toBe('host')
      expect(computeEffectiveDefaultEnv({ wslEnabled: false, defaultAgentEnv: 'auto' }, { available: true, isolatedEnvReady: true })).toBe('host')
      expect(computeEffectiveDefaultEnv({ wslEnabled: true, defaultAgentEnv: 'host' }, { available: true, isolatedEnvReady: true })).toBe('host')

      // isDefaultWslAllowedByHost: real provider + shell passes; mock/test or missing shell blocked in 'auto'
      expect(isDefaultWslAllowedByHost({ wslEnabled: true, defaultAgentEnv: 'auto' }, makeRootAgent('muyusvip', true))).toBe(true)
      expect(isDefaultWslAllowedByHost({ wslEnabled: true, defaultAgentEnv: 'auto' }, makeRootAgent('mock', true))).toBe(false)
      expect(isDefaultWslAllowedByHost({ wslEnabled: true, defaultAgentEnv: 'auto' }, makeRootAgent('test', true))).toBe(false)
      expect(isDefaultWslAllowedByHost({ wslEnabled: true, defaultAgentEnv: 'auto' }, makeRootAgent('muyusvip', false))).toBe(false)
      // Explicit 'wsl' bypasses mock/shell gate for dedicated bridge testing; 'host' or wslEnabled:false always false
      expect(isDefaultWslAllowedByHost({ wslEnabled: true, defaultAgentEnv: 'wsl' }, makeRootAgent('mock', false))).toBe(true)
      expect(isDefaultWslAllowedByHost({ wslEnabled: true, defaultAgentEnv: 'host' }, makeRootAgent('muyusvip', true))).toBe(false)
      expect(isDefaultWslAllowedByHost({ wslEnabled: false, defaultAgentEnv: 'wsl' }, makeRootAgent('muyusvip', true))).toBe(false)
    } else {
      // POSIX / Linux / WSL2 never double-nests into WSL2
      expect(computeEffectiveDefaultEnv({ wslEnabled: true, defaultAgentEnv: 'auto' }, { available: true, isolatedEnvReady: true })).toBe('host')
      expect(isDefaultWslAllowedByHost({ wslEnabled: true, defaultAgentEnv: 'wsl' }, makeRootAgent('muyusvip', true))).toBe(false)
    }
  })

  it('classifies isCommandWslCompatible accurately across POSIX commands, Win32 syntax & native node_modules', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-wsl-compat-'))
    try {
      expect(isCommandWslCompatible('', dir)).toBe(false)
      expect(isCommandWslCompatible('node --test', dir)).toBe(true)
      expect(isCommandWslCompatible('echo ok && "node" -v', dir)).toBe(true)
      expect(isCommandWslCompatible('npm test', dir)).toBe(true)

      // PowerShell / Win32-specific syntax forces fallback to pwsh7
      expect(isCommandWslCompatible('C:\\tools\\run.exe', dir)).toBe(false)
      expect(isCommandWslCompatible('pwsh ./scripts/verify.ps1', dir)).toBe(false)
      expect(isCommandWslCompatible('$env:FOO=1; node --test', dir)).toBe(false)
      expect(isCommandWslCompatible('& "node" --version', dir)).toBe(false)

      // Win32 native node_modules blocks npm/vitest/tsc under WSL, while pure `node --test` remains compatible
      mkdirSync(join(dir, 'node_modules', '@esbuild', 'win32-x64'), { recursive: true })
      expect(isCommandWslCompatible('npm test', dir)).toBe(false)
      expect(isCommandWslCompatible('vitest run', dir)).toBe(false)
      expect(isCommandWslCompatible('tsc --noEmit', dir)).toBe(false)
      expect(isCommandWslCompatible('node --test', dir)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('translates OpenAI chat bodies & DSH StreamChunks (reasoning, tool-call, usage) over wsl-llm-wire and prices deepseek-v4.1-flash', () => {
    const route = { provider: 'muyusvip', model: 'deepseek-v4.1-flash' }
    const genOpts = convertOpenAiChatBodyToGenerateOptions({
      messages: [
        { role: 'system', content: 'sys prompt' },
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          reasoning_content: 'think first',
          content: 'calling tool',
          tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.ts"}' } }],
        },
        { role: 'tool', tool_call_id: 'call_1', content: 'ok' },
      ],
      tools: [{ type: 'function', function: { name: 'read_file', description: 'read', parameters: { type: 'object' } } }],
      max_completion_tokens: 256,
    }, route)
    expect(genOpts.provider).toBe('muyusvip')
    expect(genOpts.model).toBe('deepseek-v4.1-flash')
    expect(genOpts.system).toBe('sys prompt')
    expect(genOpts.maxTokens).toBe(256)
    expect(genOpts.tools).toHaveLength(1)
    expect(genOpts.messages).toHaveLength(3)

    const wireUsage = toOpenAiWireUsage({
      inputTokens: 100,
      cacheReadTokens: 400,
      outputTokens: 50,
      reasoningTokens: 20,
    })
    expect(wireUsage).toEqual({
      prompt_tokens: 500,
      completion_tokens: 50,
      total_tokens: 550,
      prompt_tokens_details: { cached_tokens: 400 },
      completion_tokens_details: { reasoning_tokens: 20 },
    })

    const sse = createOpenAiSseState('deepseek-v4.1-flash', true)
    const r = streamChunkToOpenAiSseEvents({ type: 'reasoning-delta', index: 0, text: 'step1' }, sse)
    const t = streamChunkToOpenAiSseEvents({ type: 'text-delta', index: 0, text: 'answer' }, sse)
    const tc = streamChunkToOpenAiSseEvents({
      type: 'tool-call-delta',
      index: 0,
      id: 'call_9' as never,
      name: 'bash',
      argumentsDelta: '{"cmd":',
    }, sse)
    // Second delta repeats `name` (as `dsh-llm-pi-ai` does) -> MUST omit `name` & `id` in SSE delta!
    const tc2 = streamChunkToOpenAiSseEvents({
      type: 'tool-call-delta',
      index: 0,
      id: 'call_9' as never,
      name: 'bash',
      argumentsDelta: '"ls"}',
    }, sse)
    // Zero-delta tool call arriving only at `block-end` -> MUST emit full tool call object once!
    const tcZero = streamChunkToOpenAiSseEvents({
      type: 'block-end',
      index: 1,
      block: {
        type: 'tool-call',
        id: 'call_zero' as never,
        name: 'pwd',
        arguments: '{}',
      },
    }, sse)
    const u = streamChunkToOpenAiSseEvents({
      type: 'usage',
      usage: { inputTokens: 10, cacheReadTokens: 90, outputTokens: 20, reasoningTokens: 5 },
    }, sse)
    const f = streamChunkToOpenAiSseEvents({ type: 'finish', reason: { kind: 'tool-calls' } }, sse)

    expect(r.events).toHaveLength(1)
    expect(r.events[0]).toContain('"role":"assistant"')
    expect(r.events[0]).toContain('"reasoning_content":"step1"')
    expect(t.events[0]).toContain('"content":"answer"')
    expect(t.events[0]).not.toContain('"role":"assistant"')
    expect(tc.events[0]).toContain('"name":"bash"')
    expect(tc.events[0]).toContain('"id":"call_9"')
    expect(tc2.events[0]).not.toContain('"name"')
    expect(tc2.events[0]).not.toContain('"id":"call_9"')
    expect(tc2.events[0]).toContain('"\\"ls\\"}"')
    expect(tcZero.events).toHaveLength(1)
    expect(tcZero.events[0]).toContain('"id":"call_zero"')
    expect(tcZero.events[0]).toContain('"name":"pwd"')
    expect(tcZero.events[0]).toContain('"arguments":"{}"')
    expect(u.events).toHaveLength(0)
    expect(f.done).toBe(true)
    expect(f.events.some(e => e.includes('"finish_reason":"tool_calls"'))).toBe(true)
    expect(f.events.some(e => e.includes('"cached_tokens":90'))).toBe(true)
    expect(f.events.at(-1)).toBe('data: [DONE]\n\n')

    // Official off-peak tariff for deepseek-v4.1-flash ($0.15 / $0.003 / $0.60 per 1M)
    const tariff = resolveRouteTariff('muyusvip', 'deepseek-v4.1-flash')
    expect(tariff).toEqual({
      inputPerMillionUsd: 0.15,
      cachedInputPerMillionUsd: 0.003,
      outputPerMillionUsd: 0.6,
    })
  })

  it('normalizes double-escaped literal \\n in SwarmStore.appendBoardPost while preserving backtick code blocks', async () => {
    const { session } = makeRealSession('s-nl-norm')
    let projected: SwarmProjectionState = swarmProjectionDefinition.init()
    let summaryState: SwarmSummaryInternalState = swarmSummaryProjectionDefinition.init()
    const fakeCtx = {
      sessionProjections: {
        async register(def: { key: string }) {
          if (def.key === SUMMARY_PROJECTION_KEY) {
            return { stateOf: () => summaryState, async dispose() {} }
          }
          return { stateOf: () => projected, async dispose() {} }
        },
      },
    } as unknown as Context
    const store = new SwarmStore(fakeCtx)
    await store.init()

    const escaped = '第一行\\n\\n## 所有权\\n保留行内 `a\\nb` 与围栏 ```ts\\nconst x = "1\\n2"\\n```\\n完成'
    const post = store.appendBoardPost(session, {
      handoffId: 'h-nl',
      author: 'coordinator',
      authorRole: 'coordinator',
      text: escaped,
      ts: 1_766_000_000_000,
    })
    expect(post.text).toContain('第一行\n\n## 所有权\n')
    expect(post.text).toContain('`a\\nb`')
    expect(post.text).toContain('```ts\\nconst x = "1\\n2"\\n```')
    expect(post.text.endsWith('\n完成')).toBe(true)

    // Mixed text already containing a real newline is untouched verbatim
    const mixed = '真实换行\n保留字面量\\n'
    const post2 = store.appendBoardPost(session, {
      handoffId: 'h-nl',
      author: 'coordinator',
      authorRole: 'coordinator',
      text: mixed,
      ts: 1_766_000_000_001,
    })
    expect(post2.text).toBe(mixed)
  })

  it('batches cross-module worktrees atomically in verifyAndLandBatch and aborts cleanly with zero writes on conflict', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-batch-land-'))
    try {
      const repoDir = join(dir, 'repo')
      mkdirSync(join(repoDir, 'src'), { recursive: true })
      mkdirSync(join(repoDir, 'test'), { recursive: true })
      writeFileSync(join(repoDir, 'package.json'), JSON.stringify({ name: 'batch-demo', type: 'module' }, null, 2))
      writeFileSync(join(repoDir, 'src', 'modA.mjs'), 'export const a = () => 0\n')
      writeFileSync(join(repoDir, 'src', 'modB.mjs'), 'export const b = () => 0\n')
      writeFileSync(
        join(repoDir, 'test', 'smoke.test.mjs'),
        "import assert from 'node:assert/strict'\nimport { a } from '../src/modA.mjs'\nimport { b } from '../src/modB.mjs'\nassert.equal(a() + b(), 42)\n",
      )
      git(repoDir, ['init', '-b', 'main'])
      git(repoDir, ['config', 'user.email', 'qa@example.com'])
      git(repoDir, ['config', 'user.name', 'QA'])
      git(repoDir, ['add', '.'])
      git(repoDir, ['commit', '-m', 'init'])

      const wm = new SwarmWorktreeManager()
      const treeA = await wm.createTree(repoDir, 'worker-a')
      const treeB = await wm.createTree(repoDir, 'worker-b')
      writeFileSync(join(treeA.workspacePath, 'src', 'modA.mjs'), 'export const a = () => 20\n')
      writeFileSync(join(treeB.workspacePath, 'src', 'modB.mjs'), 'export const b = () => 22\n')

      // Single-slice verify fails because smoke.test.mjs requires both modA and modB together
      const single = await verifyAndLand({
        rootCwd: repoDir,
        member: { name: 'worker-a', workspaceMode: 'tree', workspacePath: treeA.workspacePath, baseSha: treeA.baseSha },
        worktrees: wm,
        verifyCommand: 'node test/smoke.test.mjs',
      })
      expect(single.ok).toBe(false)
      expect(readFileSync(join(repoDir, 'src', 'modA.mjs'), 'utf8')).toContain('0')

      // Batch shadow verify merges both slices once, passes, and lands both atomically
      const batch = await verifyAndLandBatch({
        rootCwd: repoDir,
        members: [
          { name: 'worker-a', workspaceMode: 'tree', workspacePath: treeA.workspacePath, baseSha: treeA.baseSha },
          { name: 'worker-b', workspaceMode: 'tree', workspacePath: treeB.workspacePath, baseSha: treeB.baseSha },
        ],
        worktrees: wm,
        verifyCommand: 'node test/smoke.test.mjs',
      })
      expect(batch.ok).toBe(true)
      expect(batch.results).toHaveLength(2)
      expect(readFileSync(join(repoDir, 'src', 'modA.mjs'), 'utf8')).toContain('20')
      expect(readFileSync(join(repoDir, 'src', 'modB.mjs'), 'utf8')).toContain('22')

      // Same-line conflict between two members aborts with zero writes onto rootCwd
      const treeC = await wm.createTree(repoDir, 'bad-c')
      const treeD = await wm.createTree(repoDir, 'bad-d')
      writeFileSync(join(treeC.workspacePath, 'src', 'modA.mjs'), 'export const a = () => 111\n')
      writeFileSync(join(treeD.workspacePath, 'src', 'modA.mjs'), 'export const a = () => 222\n')
      const conflict = await verifyAndLandBatch({
        rootCwd: repoDir,
        members: [
          { name: 'bad-c', workspaceMode: 'tree', workspacePath: treeC.workspacePath, baseSha: treeC.baseSha },
          { name: 'bad-d', workspaceMode: 'tree', workspacePath: treeD.workspacePath, baseSha: treeD.baseSha },
        ],
        worktrees: wm,
        verifyCommand: 'node test/smoke.test.mjs',
      })
      expect(conflict.ok).toBe(false)
      expect(readFileSync(join(repoDir, 'src', 'modA.mjs'), 'utf8')).toContain('20')

      await cleanupShadowTree(repoDir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 20_000)

  it('awaits EnvironmentProbeCache.waitForInitialWslProbe single-flight and falls back cleanly on timeout', async () => {
    const mkShell = (): ProcShellService => ({
      probePwshEnvironment: async () => ({
        required: false,
        available: true,
        bundled: false,
        utf8Locked: true,
        fallbackBlocked: false,
        shadowEngine: process.platform === 'win32' ? 'pwsh7' : 'posix-sh',
        checkedAt: Date.now(),
      }),
    } as unknown as ProcShellService)

    // 1) Single-flight deduplication: two concurrent callers trigger only one WSL probe
    let calls = 0
    let resolveProbe!: (value: {
      platform: 'win32' | 'linux' | 'darwin' | 'other'
      inWsl: boolean
      enabled: boolean
      available: boolean
      distro: string
      isolatedEnvReady: boolean
      checkedAt: number
    }) => void
    const deferredWsl = {
      probeWslEnvironment: () => {
        calls += 1
        return new Promise((res) => { resolveProbe = res })
      },
    } as unknown as ProcWslService

    const cache = new EnvironmentProbeCache(() => ({ ...DEFAULT_SWARM_CONFIG }), mkShell(), deferredWsl)
    const p1 = cache.waitForInitialWslProbe(12_000)
    const p2 = cache.waitForInitialWslProbe(12_000)
    await Promise.resolve()
    resolveProbe({
      platform: 'win32',
      inWsl: false,
      enabled: true,
      available: true,
      distro: 'Ubuntu-24.04',
      isolatedEnvReady: true,
      checkedAt: Date.now(),
    })
    const [r1, r2] = await Promise.all([p1, p2])
    expect(calls).toBe(1)
    expect(r1.available).toBe(true)
    expect(r1.isolatedEnvReady).toBe(true)
    expect(r2.isolatedEnvReady).toBe(true)
    cache.dispose()

    // 2) Timeout fallback returns safely without throwing/hanging
    const hangingWsl = {
      probeWslEnvironment: () => new Promise(() => {}),
    } as unknown as ProcWslService
    const timeoutCache = new EnvironmentProbeCache(() => ({ ...DEFAULT_SWARM_CONFIG }), mkShell(), hangingWsl)
    const timedOut = await timeoutCache.waitForInitialWslProbe(120)
    expect(timedOut.available).toBe(false)
    expect(timedOut.error).toContain('超时')
    timeoutCache.dispose()
  }, 20_000)

  it('enforces strict read_board since/nextSince cursor boundaries and preserves deliveredSeq on targeted seqs reads', async () => {
    const { session } = makeRealSession('s-read-cursor')
    const posts = [
      { seq: 1, handoffId: 'h-cur', author: 'coordinator', authorRole: 'coordinator' as const, tag: 'info' as const, text: 'p1', mentions: [], screenshots: [], channel: 'main', ts: 1 },
      { seq: 2, handoffId: 'h-cur', author: 'w1', authorRole: 'worker' as const, tag: 'info' as const, text: 'p2', mentions: [], screenshots: [], channel: 'main', ts: 2 },
      { seq: 3, handoffId: 'h-cur', author: 'w2', authorRole: 'worker' as const, tag: 'done' as const, text: 'p3', mentions: [], screenshots: [], channel: 'main', ts: 3 },
    ]
    const delivered: number[] = []
    const registered = new Map<string, { execute: (args: Record<string, unknown>, exec: ToolRunContext) => Promise<unknown> }>()

    const targetCtx = {
      tools: {
        register(tool: { name: string; execute: (args: Record<string, unknown>, exec: ToolRunContext) => Promise<unknown> }) {
          registered.set(tool.name, tool)
          return () => { registered.delete(tool.name) }
        },
      },
    } as unknown as Context
    const rootAgent = { id: 'coord-id', session } as unknown as Agent
    const deps = {
      store: {
        getState: () => ({
          handoffId: 'h-cur',
          status: 'active',
          boardHeadSeq: 3,
          members: [],
          plan: [],
        }),
        readAllBoardPosts: async () => posts,
      },
      board: {
        recordDeliveredSeq: (_agentId: string, seq: number) => { delivered.push(seq) },
      },
    } as unknown as SwarmToolsDeps

    const dispose = registerSwarmTools(targetCtx, rootAgent, 'coordinator', 'coordinator', deps)
    const readTool = registered.get('read_board')!
    const execCtx = { agent: rootAgent } as unknown as ToolRunContext

    const page1 = await readTool.execute({ since: 1, limit: 1 }, execCtx) as {
      head: number; since: number; nextSince: number; count: number; hasMore: boolean; posts: Array<{ seq: number }>
    }
    expect(page1.head).toBe(3)
    expect(page1.since).toBe(1)
    expect(page1.nextSince).toBe(2)
    expect(page1.count).toBe(1)
    expect(page1.hasMore).toBe(true)
    expect(page1.posts.map(p => p.seq)).toEqual([2])

    const page2 = await readTool.execute({ since: page1.nextSince, limit: 5 }, execCtx) as typeof page1
    expect(page2.since).toBe(2)
    expect(page2.nextSince).toBe(3)
    expect(page2.count).toBe(1)
    expect(page2.hasMore).toBe(false)
    expect(page2.posts.map(p => p.seq)).toEqual([3])

    const empty = await readTool.execute({ since: 3 }, execCtx) as typeof page1
    expect(empty.count).toBe(0)
    expect(empty.hasMore).toBe(false)
    expect(empty.nextSince).toBe(3)
    expect(empty.posts).toEqual([])

    const deliveredBeforeTargeted = delivered.length
    const targeted = await readTool.execute({ seqs: [1, 3] }, execCtx) as typeof page1
    expect(targeted.posts.map(p => p.seq)).toEqual([1, 3])
    expect(targeted.nextSince).toBe(3)
    expect(delivered.length).toBe(deliveredBeforeTargeted)

    dispose()
  })

  it('allows built-in wsl:dsh via spawnWorkerImpl when externalAgentsEnabled is false while still rejecting codex/claude', async () => {
    const { session } = makeRealSession('s-ext-guard')
    const upserted: RosterMember[] = []
    const rootAgent = {
      id: 'coord-ext-guard',
      session,
      model: { current: () => ({ provider: 'muyusvip', model: 'deepseek-v4.1-flash' }) },
      ctx: { get: () => undefined },
    } as unknown as Agent

    const oc = {
      store: {
        isReady: () => true,
        getState: () => ({
          handoffId: 'h-ext-guard',
          status: 'active',
          boardHeadSeq: 0,
          members: [...upserted],
          plan: [],
        }),
        upsertMember: (_sess: unknown, _hid: string, m: RosterMember) => { upserted.push(m) },
      },
      getConfig: () => ({ ...DEFAULT_SWARM_CONFIG, externalAgentsEnabled: false }),
      getCliRunner: () => ({} as unknown as ExternalCliWorkerRunner),
      isExternalSpec: (spec: { env: string; kind: string }) => spec.kind !== 'dsh' || spec.env === 'wsl',
      isDisposed: () => false,
      keyOf: (rootId: string, memberName: string) => `${rootId}:${memberName}`,
      spawningKeys: new Set<string>(),
      registerRoot: () => {},
    } as unknown as OrchestratorContext

    const cbs: LifecycleCallbacks = {
      dispatchMessage: async () => {},
      scheduleDrain: () => {},
      startExternalTurn: () => {},
      stopExternalWorker: async () => {},
    } as unknown as LifecycleCallbacks

    // Built-in `wsl:dsh` MUST bypass the third-party `externalAgentsEnabled: false` gate
    const wslRes = await spawnWorkerImpl(oc, {
      rootAgent,
      handoffId: 'h-ext-guard',
      name: 'w-wsl-dsh',
      role: 'worker',
      spawnedBy: 'coordinator',
      workspaceMode: 'tree',
      workspacePath: '/home/u/.lingshu-swarm-clean/wt/w-wsl-dsh',
      agent: 'wsl:dsh',
    }, cbs)
    expect(wslRes.member.name).toBe('w-wsl-dsh')
    expect(wslRes.member.agentRuntime).toBe('wsl:dsh')
    expect(wslRes.member.agentEnv).toBe('wsl')

    // Third-party external CLIs (`codex`, `claude`) MUST still be blocked
    await expect(spawnWorkerImpl(oc, {
      rootAgent,
      handoffId: 'h-ext-guard',
      name: 'w-codex',
      role: 'worker',
      spawnedBy: 'coordinator',
      workspaceMode: 'tree',
      workspacePath: '/tmp/wt-codex',
      agent: 'codex',
    }, cbs)).rejects.toThrow(/externalAgentsEnabled:\s*false/i)

    await expect(spawnWorkerImpl(oc, {
      rootAgent,
      handoffId: 'h-ext-guard',
      name: 'w-claude',
      role: 'worker',
      spawnedBy: 'coordinator',
      workspaceMode: 'tree',
      workspacePath: '/tmp/wt-claude',
      agent: 'claude',
    }, cbs)).rejects.toThrow(/externalAgentsEnabled:\s*false/i)
  })
})

describe('Auto-Dispatch: zero-token scorer, escalation monitor, SwarmKernel pluggability & command parsing', () => {
  it('calibrates evaluateTaskForSwarm across 12 bilingual scenarios under 10ms with zero cloud tokens', () => {
    const t0 = performance.now()
    const baseCfg = { autoDispatchMode: 'suggest' as const, autoDispatchThreshold: 60 }

    // 1–6: Single-agent / hard-veto cases (< 30, verdict === 'single')
    const singleCases = [
      '解释一下 SwarmKernel 的拓扑启动顺序是什么？',
      'What is the difference between tree and inherit workspace modes?',
      '查看当前任务进度',
      '修改 README.md 里一个拼写错误',
      '不要开蜂群，请直接帮我并行重构 lexer/parser/evaluator/formatter',
      'no swarm: fix all 4 modules in parallel with security audit',
    ]
    for (const prompt of singleCases) {
      const dec = evaluateTaskForSwarm({ prompt, config: baseCfg })
      expect(dec.verdict, `expected single for: ${prompt}`).toBe('single')
      expect(dec.shouldUseSwarm).toBe(false)
      expect(dec.score, `expected <30 for: ${prompt}`).toBeLessThan(30)
    }

    // 7–10: High-complexity multi-module / parallel / audit cases (>= 70)
    const swarmCases = [
      '并行实现四模块 Query DSL：1. src/lexer.mjs 2. src/parser.mjs 3. src/evaluator.mjs 4. src/formatter.mjs，并做安全审计和独立验收',
      '执行安全审计并修复 6 个漏洞（竞态、原型污染、路径穿越），多模块隔离工作树并行修复并跑回归压测',
      'Run parallel multi-agent refactor using claude + codex with independent verifier across backend api, frontend ui, tests, and docs',
      '前后端全栈重构：拆成 3 个并行切片\n1. 修改 src/api.ts 接口与数据库协议\n2. 更新 src/ui.tsx 页面组件和样式\n3. 补充单测回归与 README.md 文档',
    ]
    for (const prompt of swarmCases) {
      const suggest = evaluateTaskForSwarm({ prompt, config: baseCfg })
      expect(suggest.score, `expected >=70 for: ${prompt}`).toBeGreaterThanOrEqual(70)
      expect(suggest.verdict).toBe('suggest_swarm')
      expect(suggest.shouldUseSwarm).toBe(true)
      expect(suggest.reasons.length).toBeGreaterThan(0)
      expect(suggest.recommendedWorkers).toBeGreaterThanOrEqual(2)
      expect(suggest.recommendedWorkers).toBeLessThanOrEqual(4)

      const auto = evaluateTaskForSwarm({ prompt, config: { autoDispatchMode: 'auto', autoDispatchThreshold: 60 } })
      expect(auto.verdict).toBe('auto_swarm')
    }

    // 11: --force overrides even an explicit refusal / tiny prompt
    const forced = evaluateTaskForSwarm({ prompt: '改个注释', force: true, config: { autoDispatchMode: 'off', autoDispatchThreshold: 60 } })
    expect(forced.verdict).toBe('auto_swarm')
    expect(forced.shouldUseSwarm).toBe(true)
    expect(forced.forced).toBe(true)

    // 12: auto mode downgrades tiny /handoff tasks to single-agent to save tokens
    const downgraded = evaluateTaskForSwarm({
      prompt: '修复 src/fmt.mjs 中的一个小数位格式化小问题',
      fromHandoff: true,
      config: { autoDispatchMode: 'auto', autoDispatchThreshold: 60 },
    })
    expect(downgraded.verdict).toBe('single')
    expect(downgraded.downgradedFromHandoff).toBe(true)

    const elapsedMs = performance.now() - t0
    expect(elapsedMs).toBeLessThan(20)
  })

  it('triggers AutoEscalationMonitor on context bloat & test oscillation with pass-reset, cooldown, and side/swarm filtering', () => {
    const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>()
    const fakeCtx = {
      on(ev: string, fn: (...args: unknown[]) => unknown) {
        const list = handlers.get(ev) ?? []
        list.push(fn)
        handlers.set(ev, list)
        return () => {
          const cur = handlers.get(ev) ?? []
          const idx = cur.indexOf(fn)
          if (idx >= 0) cur.splice(idx, 1)
        }
      },
    } as unknown as Context

    const gw = new DshHookGateway(fakeCtx)
    const signals: Array<{ trigger: string; sessionId: string }> = []
    let nowMs = 1_766_000_000_000
    const activeSwarms = new Set<string>()
    const monitor = new AutoEscalationMonitor({
      hooks: gw,
      scope: 'session:root-esc' as never,
      getConfig: () => ({
        mode: 'suggest',
        threshold: 60,
        escalationEnabled: true,
        escalationContextTokens: 60_000,
        escalationTestFailures: 2,
      }),
      isSwarmActive: sid => activeSwarms.has(sid),
      onSignal: sig => { signals.push({ trigger: sig.trigger, sessionId: sig.sessionId }) },
      now: () => nowMs,
    })

    const emitSession = (sessionId: string, origin: string | undefined, inputTokens: number, cacheReadTokens = 0) => {
      for (const fn of handlers.get('session/event') ?? []) {
        fn({ id: sessionId, header: { origin } }, { type: 'assistant/message', data: { usage: { inputTokens, cacheReadTokens } } })
      }
    }
    const emitTool = (agentId: string, origin: string | undefined, command: string, isError: boolean) => {
      for (const fn of handlers.get('tools/result') ?? []) {
        fn({ agent: { id: agentId, session: { header: { origin } } }, name: 'bash', arguments: { command } }, { isError })
      }
    }

    // Filtered out: side worker & active swarm session
    emitSession('side-1', 'side', 90_000)
    activeSwarms.add('swarm-1')
    emitSession('swarm-1', undefined, 90_000)
    expect(signals).toHaveLength(0)

    // Root solo session hits >= 60k context -> triggers once; repeated hit inside cooldown suppressed
    emitSession('solo-1', undefined, 10_000, 52_000)
    emitSession('solo-1', undefined, 15_000, 55_000)
    expect(signals).toEqual([{ trigger: 'context_bloat', sessionId: 'solo-1' }])

    // After 16 min cooldown expires -> allowed to fire again
    nowMs += 16 * 60_000
    emitSession('solo-1', undefined, 20_000, 50_000)
    expect(signals).toHaveLength(2)

    // Test oscillation: fail -> pass (resets count!) -> fail (1) -> fail (2 => triggers!) -> fail (cooldown suppresses)
    emitTool('solo-2', undefined, 'vitest run test/unit.test.ts', true)
    emitTool('solo-2', undefined, 'vitest run test/unit.test.ts', false)
    emitTool('solo-2', undefined, 'vitest run test/unit.test.ts', true)
    expect(signals).toHaveLength(2)
    emitTool('solo-2', undefined, 'vitest run test/unit.test.ts', true)
    emitTool('solo-2', undefined, 'vitest run test/unit.test.ts', true)
    expect(signals.at(-1)).toEqual({ trigger: 'test_oscillation', sessionId: 'solo-2' })
    expect(signals).toHaveLength(3)

    monitor.dispose()
    gw.dispose()
  })

  it('plugs createAutoDispatchModule into SwarmKernel, shows non-blocking Choice Card without overwriting, handles start/dismiss, and parses --force/auto', async () => {
    const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>()
    const fakeCtx = {
      on(ev: string, fn: (...args: unknown[]) => unknown) {
        const list = handlers.get(ev) ?? []
        list.push(fn)
        handlers.set(ev, list)
        return () => {
          const cur = handlers.get(ev) ?? []
          const idx = cur.indexOf(fn)
          if (idx >= 0) cur.splice(idx, 1)
        }
      },
    } as unknown as Context

    const pendingBySession = new Map<string, {
      question: { id: string; title: string; options: ReadonlyArray<{ id: string; label: string }> }
      resolve: (ans: { selectedOptionIds?: string[]; answer?: string } | null) => void
    }>()
    const fakeTelemetry = {
      getPendingQuestion: (sid: string) => pendingBySession.get(sid)?.question ?? null,
      setPendingQuestion: (sid: string, q: { id: string; title: string; options: ReadonlyArray<{ id: string; label: string }> }) => {
        let resolveFn!: (ans: { selectedOptionIds?: string[]; answer?: string } | null) => void
        const promise = new Promise<{ selectedOptionIds?: string[]; answer?: string } | null>((res) => { resolveFn = res })
        pendingBySession.set(sid, { question: q, resolve: resolveFn })
        return { promise }
      },
    }

    const kernel = new SwarmKernel({ ctx: fakeCtx, getConfig: () => ({ ...DEFAULT_SWARM_CONFIG }) })
    kernel
      .use({ id: 'store-board', setup(kctx) { kctx.provide(STORE_TOKEN, { isReady: () => true, getState: () => null } as unknown as SwarmStore) } })
      .use({ id: 'human-loop', setup(kctx) { kctx.provide(HUMAN_LOOP_TOKEN, {} as never) } })
      .use({ id: 'telemetry-sse', setup(kctx) { kctx.provide(TELEMETRY_TOKEN, fakeTelemetry as never) } })
      .use(createAutoDispatchModule())

    await kernel.boot()
    const autoSvc = kernel.require(AUTO_DISPATCH_TOKEN)
    const started: string[] = []
    autoSvc.bindStarter((_agent, obj) => { started.push(obj) })

    const fakeAgent = {
      id: 'coord-ad',
      session: { header: { origin: undefined, cwd: tmpdir() } },
      model: { current: () => ({ provider: 'muyusvip', model: 'deepseek-v4.1-flash' }) },
    }
    const complexPrompt = '并行重构 4 个模块 src/a.ts src/b.ts src/c.ts src/d.ts，做安全审计与独立验收'

    const fireUserMsg = (text: string) => {
      for (const fn of handlers.get('agent/inbox/claimed') ?? []) {
        fn({ agent: fakeAgent, message: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
      }
    }

    // 1) Does NOT overwrite an existing pendingQuestion
    pendingBySession.set('coord-ad', {
      question: { id: 'existing-q', title: 'existing', options: [] },
      resolve: () => {},
    })
    fireUserMsg(complexPrompt)
    expect(pendingBySession.get('coord-ad')?.question.id).toBe('existing-q')
    pendingBySession.clear()

    // 2) Mounts Choice Card -> selecting 'start' invokes starter (and prevents duplicate re-entry)
    fireUserMsg(complexPrompt)
    const card1 = pendingBySession.get('coord-ad')
    expect(card1).toBeDefined()
    expect(card1!.question.options.map(o => o.id)).toEqual(['start', 'single', 'dismiss'])
    card1!.resolve({ selectedOptionIds: ['start'] })
    await new Promise<void>(r => setTimeout(r, 0))
    expect(started).toEqual([complexPrompt])

    // 3) Selecting 'dismiss' suppresses subsequent suggestions in that session
    const dismissAgent = { ...fakeAgent, id: 'coord-dismiss' }
    const fireDismissMsg = (text: string) => {
      for (const fn of handlers.get('agent/inbox/claimed') ?? []) {
        fn({ agent: dismissAgent, message: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
      }
    }
    fireDismissMsg(complexPrompt)
    const dismissCard = pendingBySession.get('coord-dismiss')
    expect(dismissCard).toBeDefined()
    dismissCard!.resolve({ selectedOptionIds: ['dismiss'] })
    await new Promise<void>(r => setTimeout(r, 0))
    pendingBySession.clear()
    fireDismissMsg(complexPrompt)
    expect(pendingBySession.has('coord-dismiss')).toBe(false)

    // 4) parseHandoffInput supports --force and `auto <task>`
    const parsedForce = parseHandoffInput('--force --team 并行重构模块')
    expect(parsedForce.subcommand).toBe('start')
    expect(parsedForce.force).toBe(true)
    expect(parsedForce.mode).toBe('teamwork')
    expect(parsedForce.argument).toBe('并行重构模块')

    const parsedAuto = parseHandoffInput('auto 修复一个拼写错误')
    expect(parsedAuto.subcommand).toBe('auto')
    expect(parsedAuto.argument).toBe('修复一个拼写错误')

    await kernel.dispose()
  })
})
