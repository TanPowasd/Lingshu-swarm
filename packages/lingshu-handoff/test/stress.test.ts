/**
 * High-concurrency stress, race torture, real-Git multi-worktree Windows stress,
 * and 250-post JSONL crash/reload persistence tests for `dsh-swarm`.
 *
 * Isolation guarantees:
 * - Zero network calls, deterministic mock LlmAdapter, zero touches to `env/win/sandbox-home` or `~/.dsh`.
 * - Every temp repo / session dir lives inside `os.tmpdir()` and is cleaned up in `finally`
 *   (unlinking NTFS `node_modules` junctions BEFORE recursive delete).
 */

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
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import AgentDefaultModel from '@deepseek-ai/dsh-agent-default-model'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ConnectionRpcHandler, ConnectionRpcHandlerResult } from '@deepseek-ai/dsh-client-connection'
import CommandRuntime, { type CommandResult } from '@deepseek-ai/dsh-commands'
import LlmRuntime, {
  LlmAdapter,
  ReasoningEffortId,
  ToolCallId,
  createUserMessage,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import * as JsonlSessionPersistencePlugin from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SqliteSessionQueryEngine from '@deepseek-ai/dsh-session-query-sqlite'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistryPlugin from '@deepseek-ai/dsh-tool-registry-native'
import ToolsService from '@deepseek-ai/dsh-tools'
import * as DshSwarmPlugin from './plugin-fixture.js'
import {
  BOARD_WIRE_LIMIT,
  PROJECTION_KEY,
  RPC_CHANNEL,
  type BoardMessage,
  type PlanTask,
  type RosterMember,
  type SwarmStateView,
} from '../src/protocol.js'
import { SwarmBoardRuntime } from '../src/board.js'
import { SwarmSessionManager } from '../src/sessions.js'
import { SwarmStore } from '../src/store.js'
import { LiveTelemetryHub } from '../src/telemetry.js'
import { SwarmWorktreeManager } from '../src/worktree.js'

// ---------------------------------------------------------------------------
// Helpers & Deterministic Mock Adapter
// ---------------------------------------------------------------------------

interface PlannedToolCall {
  readonly name: string
  readonly args: Record<string, unknown>
}

type PlannedOutcome =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tools'; readonly calls: readonly PlannedToolCall[] }

type StressResponder = (req: GenerateOptions<string>, callIndex: number) => PlannedOutcome | Promise<PlannedOutcome>

class StressLlmAdapter extends LlmAdapter {
  readonly requests: GenerateOptions<string>[] = []
  inFlightWorkers = 0
  peakInFlightWorkers = 0
  private callCounter = 0
  private responder: StressResponder

  constructor(responder?: StressResponder) {
    super()
    this.responder = responder ?? (() => ({ kind: 'text', text: 'ok' }))
  }

  setResponder(fn: StressResponder): void {
    this.responder = fn
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve([
      { provider, id: 'default-fast', name: 'Default Fast' },
      { provider, id: 'boost-pro', name: 'Boost Pro' },
    ])
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({
      provider,
      id: model,
      name: model,
      reasoning: {
        defaultEffort: brandString<ReasoningEffortId>('medium'),
        efforts: [
          { id: brandString<ReasoningEffortId>('medium'), name: 'Medium' },
          { id: brandString<ReasoningEffortId>('high'), name: 'High' },
        ],
      },
    })
  }

  override async *stream(options: GenerateOptions<string>): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const isWorker = String(options.sessionId ?? '').startsWith('swarm-')
    if (isWorker) {
      this.inFlightWorkers += 1
      if (this.inFlightWorkers > this.peakInFlightWorkers) {
        this.peakInFlightWorkers = this.inFlightWorkers
      }
    }
    try {
      const idx = ++this.callCounter
      const outcome = await this.responder(options, idx)
      if (outcome.kind === 'text') {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: outcome.text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: outcome.text } }
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      let blockIdx = 0
      for (const c of outcome.calls) {
        const id = ToolCallId(`st-${idx}-${blockIdx}`)
        const rawArgs = JSON.stringify(c.args)
        yield { type: 'block-start', index: blockIdx, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: blockIdx, id, name: c.name, argumentsDelta: rawArgs }
        yield { type: 'block-end', index: blockIdx, block: { type: 'tool-call', id, name: c.name, arguments: rawArgs } }
        blockIdx += 1
      }
      yield { type: 'usage', usage: { inputTokens: 15, outputTokens: 8, totalTokens: 23 } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } finally {
      if (isWorker) {
        this.inFlightWorkers -= 1
      }
    }
  }
}

interface StressHarness {
  readonly ctx: Context
  readonly adapter: StressLlmAdapter
  readonly createRootAgent: (id: string, cwd: string) => Promise<AgentHandle>
  readonly runCommand: (agent: Agent, line: string) => Promise<CommandResult>
  readonly callRpc: (endpoint: string, payload: unknown, peerKind?: 'owner' | 'guest') => Promise<ConnectionRpcHandlerResult>
  readonly getSwarmState: (agent: Agent) => SwarmStateView | null
  readonly dispose: () => Promise<void>
}

async function bootHarness(opts: {
  sessionsDir: string
  withSwarm?: boolean
  withWebRpc?: boolean
  swarmConfig?: Partial<DshSwarmPlugin.Config>
  responder?: StressResponder
}): Promise<StressHarness> {
  const ctx = new Context()
  const adapter = new StressLlmAdapter(opts.responder)

  let rpcHandler: ConnectionRpcHandler | undefined
  if (opts.withWebRpc) {
    ctx.provide('webServer', {} as never)
    ctx.provide('connection', {
      rpc: {
        handle(channel: string, handler: ConnectionRpcHandler) {
          if (channel === RPC_CHANNEL) rpcHandler = handler
          return async () => {
            if (rpcHandler === handler) rpcHandler = undefined
          }
        },
      },
    } as never)
  }

  await ctx.plugin(LlmRuntime)
  ctx.llm.registerAdapter(['mock'], adapter)
  await ctx.plugin(JsonlSessionPersistencePlugin, { root: opts.sessionsDir, compression: 'zstd' })
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SqliteSessionQueryEngine, { path: ':memory:', openAt: 'never' })
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolsService)
  await ctx.plugin(NativeToolRegistryPlugin)
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(AgentDefaultModel, { provider: 'mock', model: 'default-fast' })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop)

  if (opts.withSwarm !== false) {
    await ctx.plugin(DshSwarmPlugin, {
      defaultWorkspace: 'inherit',
      ...opts.swarmConfig,
    })
  }

  const getSwarmState = (agent: Agent): SwarmStateView | null => {
    const snap = ctx.sessionProjections.snapshot(agent.session)
    return (snap.values[PROJECTION_KEY] as SwarmStateView | null | undefined) ?? null
  }

  const createRootAgent = (id: string, cwd: string) =>
    ctx.agents.create({
      sessionId: SessionId(id),
      meta: { cwd },
      agentOptions: { provider: 'mock', model: 'default-fast' },
    })

  const runCommand = async (agent: Agent, line: string): Promise<CommandResult> => {
    const exec = await ctx.commands.execute(agent, line, [], new AbortController().signal)
    if (!exec) throw new Error(`Command failed to execute: ${line}`)
    return exec.result
  }

  const callRpc = async (endpoint: string, payload: unknown, peerKind: 'owner' | 'guest' = 'owner') => {
    if (!rpcHandler) throw new Error('RPC handler not registered')
    return rpcHandler(endpoint, payload, new AbortController().signal, { principal: { kind: peerKind } } as never)
  }

  return {
    ctx,
    adapter,
    createRootAgent,
    runCommand,
    callRpc,
    getSwarmState,
    async dispose() {
      await ctx.fiber.dispose()
    },
  }
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 15_000, stepMs = 10): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await sleep(stepMs)
  }
  if (!(await predicate())) {
    throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms))
}

function withTempWorkspace<T>(
  prefix: string,
  fn: (dirs: { rootDir: string; workspaceDir: string; sessionsDir: string }) => Promise<T>,
): Promise<T> {
  const rootDir = mkdtempSync(join(tmpdir(), prefix))
  const workspaceDir = join(rootDir, 'workspace')
  const sessionsDir = join(rootDir, 'sessions')
  mkdirSync(workspaceDir, { recursive: true })
  mkdirSync(sessionsDir, { recursive: true })

  return fn({ rootDir, workspaceDir, sessionsDir }).finally(() => {
    try {
      const wtDir = join(workspaceDir, '.dsh-swarm', 'worktrees')
      if (existsSync(wtDir)) {
        for (const child of readdirSync(wtDir)) {
          const nm = join(wtDir, child, 'node_modules')
          try {
            if (lstatSync(nm).isSymbolicLink()) rmSync(nm, { force: true })
          } catch {
            // absent
          }
        }
      }
      rmSync(rootDir, { recursive: true, force: true })
    } catch {
      // best-effort temp cleanup
    }
  })
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (1664525 * s + 1013904223) >>> 0
    return s / 0x100000000
  }
}

function makeDirectRuntime(
  ctx: Context,
  store: SwarmStore,
  maxActiveWorkers: number,
  hooks?: {
    onWorkerIdle?: (rootId: SessionId, name: string, agent: Agent) => void
  },
) {
  const getConfig = (): DshSwarmPlugin.DshSwarmConfig => ({
    ...DshSwarmPlugin.DEFAULT_SWARM_CONFIG,
    maxActiveWorkers,
    defaultWorkspace: 'inherit',
  })
  let board!: SwarmBoardRuntime
  const sessions = new SwarmSessionManager(ctx, store, getConfig, {
    onWorkerIdle: (rootId, name, agent) => {
      board.handleWorkerIdle(rootId, name, agent)
      hooks?.onWorkerIdle?.(rootId, name, agent)
    },
    setupWorker: async (workerCtx, _workerAgent, info) => {
      const disposeStop = board.installStopGate(workerCtx, info.rootAgent, info.member.name)
      workerCtx.effect(() => disposeStop)
    },
  })
  board = new SwarmBoardRuntime(ctx, store, sessions, getConfig)
  return { sessions, board }
}

// ---------------------------------------------------------------------------
// Stress Test Suite (4 Scenarios)
// ---------------------------------------------------------------------------

describe('dsh-swarm concurrency, race, worktree & persistence stress suite', () => {
  it('1. 10-worker burst + backpressure queue (maxActiveWorkers: 4) with 60 concurrent @prefix/@all posts', async () => {
    await withTempWorkspace('dsh-swarm-stress-burst-', async ({ workspaceDir, sessionsDir }) => {
      const workerNames = [
        'worker-1',
        'worker-2',
        'worker-3',
        'worker-4',
        'worker-5',
        'worker-6',
        'aux-1',
        'aux-2',
        'verifier',
        'critic',
      ] as const

      const h = await bootHarness({
        sessionsDir,
        withSwarm: false,
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          if (sid.startsWith('swarm-')) {
            // Hold each turn briefly so backpressure queue fills genuinely under load.
            await sleep(45)
            return { kind: 'text', text: 'ack' }
          }
          return { kind: 'text', text: 'coord ok' }
        },
      })

      const store = new SwarmStore(h.ctx)
      await store.init()
      const { sessions, board } = makeDirectRuntime(h.ctx, store, 4)

      try {
        const rootHandle = await h.createRootAgent('root-stress-burst', workspaceDir)
        const handoffId = 'handoff-burst-10'
        const coordMember: RosterMember = {
          name: 'coordinator',
          role: 'coordinator',
          state: 'working',
          sessionId: rootHandle.agent.id,
          spawnedBy: 'human',
          workspaceMode: 'inherit',
          workspacePath: workspaceDir,
          tier: 'default',
          wakeMode: 'mentions',
          waitSince: 0,
          updatedAt: Date.now(),
        }
        store.saveRoster(rootHandle.agent.session, {
          handoffId,
          status: 'active',
          mode: 'swarm',
          title: '10-Worker Burst Stress',
          objective: 'Test maxActiveWorkers=4 under 60 concurrent board posts',
          members: [coordMember],
          plan: [],
          metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
          updatedAt: Date.now(),
        })
        board.trackRoot(rootHandle.agent)

        // Spawn 10 dormant workers sequentially so initial roster is clean before burst.
        for (const wName of workerNames) {
          const role = wName === 'verifier' ? 'verifier' : wName === 'critic' ? 'critic' : 'worker'
          await sessions.spawnWorker({
            rootAgent: rootHandle.agent,
            handoffId,
            name: wName,
            role,
            spawnedBy: 'coordinator',
            workspaceMode: 'inherit',
            workspacePath: workspaceDir,
          })
        }

        // Fire 60 concurrent board posts mixing @prefix group mentions, @all, and direct @mentions!
        const targets = ['@worker', '@aux', '@all', '@verifier', '@critic', '@worker-3']
        const burstResults = await Promise.all(
          Array.from({ length: 60 }, (_, i) =>
            board.postMessage(rootHandle.agent, {
              author: 'coordinator',
              authorRole: 'coordinator',
              text: `${targets[i % targets.length]} burst message index=${i}`,
            }),
          ),
        )

        // 1) Zero lost sequence numbers & strict monotonic seq 1..60
        const seqs = burstResults.map(r => r.record.seq).sort((a, b) => a - b)
        expect(seqs).toHaveLength(60)
        expect(seqs).toEqual(Array.from({ length: 60 }, (_, i) => i + 1))

        const allPosts = await store.readAllBoardPosts(rootHandle.agent.session, handoffId)
        expect(allPosts).toHaveLength(60)
        expect(allPosts.map(p => p.seq)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1))

        // Wait for all workers & queued dispatches to drain cleanly without deadlock
        await waitFor(() => {
          const anyRunning = workerNames.some((n) => {
            const w = sessions.getLiveWorker(rootHandle.agent.id, n)
            return w !== undefined && (w.status === 'running' || w.inbox.nextTurn.length > 0)
          })
          return !anyRunning && h.adapter.inFlightWorkers === 0
        }, 20_000, 20)

        // 2) Verify every worker received at least one wakeup turn
        const wokeWorkers = new Set(
          h.adapter.requests
            .map(r => String(r.sessionId ?? ''))
            .filter(s => s.startsWith('swarm-')),
        )
        expect(wokeWorkers.size).toBe(10)

        // 3) CRITICAL BACKPRESSURE ASSERTION: peak concurrent active workers MUST be <= 4!
        expect(h.adapter.peakInFlightWorkers).toBeGreaterThan(0)
        expect(h.adapter.peakInFlightWorkers).toBeLessThanOrEqual(4)

        await sessions.disposeAll()
        await rootHandle.dispose()
      } finally {
        await store.dispose()
        await h.dispose()
      }
    })
  }, 30_000)

  it('2. rapid swarm_wait vs @mention race torture (20 randomized cycles, zero missed wakeups, zero stop-gate busy-loops)', async () => {
    await withTempWorkspace('dsh-swarm-stress-race-', async ({ workspaceDir, sessionsDir }) => {
      const rng = createSeededRng(20261219)
      let stopGateSteers = 0
      let workerWakeCount = 0

      const h = await bootHarness({
        sessionsDir,
        withSwarm: false,
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          if (sid.startsWith('swarm-')) {
            workerWakeCount += 1
          }
          return { kind: 'text', text: 'race-ack' }
        },
      })

      const store = new SwarmStore(h.ctx)
      await store.init()
      const { sessions, board } = makeDirectRuntime(h.ctx, store, 4)

      try {
        const rootHandle = await h.createRootAgent('root-stress-race', workspaceDir)
        const handoffId = 'handoff-race-20'
        store.saveRoster(rootHandle.agent.session, {
          handoffId,
          status: 'active',
          mode: 'swarm',
          title: 'Race Torture',
          objective: '20 randomized post/wait cycles',
          members: [{
            name: 'coordinator',
            role: 'coordinator',
            state: 'working',
            sessionId: rootHandle.agent.id,
            spawnedBy: 'human',
            workspaceMode: 'inherit',
            workspacePath: workspaceDir,
            tier: 'default',
            wakeMode: 'mentions',
            waitSince: 0,
            updatedAt: Date.now(),
          }],
          plan: [{ id: 'T1', title: 'race check', owner: 'racer', status: 'in_progress', attempts: 0 }],
          metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
          updatedAt: Date.now(),
        })
        board.trackRoot(rootHandle.agent)

        const { agent: racerAgent } = await sessions.spawnWorker({
          rootAgent: rootHandle.agent,
          handoffId,
          name: 'racer',
          role: 'worker',
          spawnedBy: 'coordinator',
          workspaceMode: 'inherit',
          workspacePath: workspaceDir,
        })

        // Instrument steer to prove ZERO stop-gate busy-loops fire while parked!
        const origSteer = racerAgent.steer.bind(racerAgent)
        racerAgent.steer = (msg) => {
          stopGateSteers += 1
          return origSteer(msg)
        }

        let readCursor = 0

        for (let cycle = 0; cycle < 20; cycle++) {
          const mode = Math.floor(rng() * 3) // 0: post-before-wait, 1: concurrent wait+post race, 2: non-matching mention stays parked
          let concluded = false
          const makeExec = () => ({
            agent: racerAgent,
            signal: new AbortController().signal,
            concludeTurn() {
              concluded = true
            },
          })

          if (mode === 0) {
            // Post BEFORE swarm_wait -> MUST wake immediately with exact post!
            const posted = await board.postMessage(rootHandle.agent, {
              author: 'coordinator',
              authorRole: 'coordinator',
              text: `@racer cycle=${cycle} pre-post`,
            })
            const waitRes = await board.swarmWait(rootHandle.agent, racerAgent, 'racer', readCursor, true, makeExec() as never)
            expect(waitRes.wokeImmediately).toBe(true)
            expect(concluded).toBe(false)
            expect(waitRes.posts.some(p => p.seq === posted.record.seq)).toBe(true)
            expect(board.isParkedOnSwarmWait(racerAgent.id)).toBe(false)
            readCursor = Math.max(readCursor, ...waitRes.posts.map(p => p.seq))
            // Simulate worker reporting back on board before parking
            await board.postMessage(rootHandle.agent, {
              author: 'racer',
              authorRole: 'worker',
              text: `[done] cycle=${cycle} handled`,
            })
            readCursor += 1
            await racerAgent.whenIdle()
          } else if (mode === 1) {
            // Concurrent swarm_wait(readCursor) vs board.postMessage(@racer) race!
            // Either swarm_wait saw the post immediately OR parked and postMessage immediately cleared parked & woke racer.
            const [waitRes, posted] = await Promise.all([
              board.swarmWait(rootHandle.agent, racerAgent, 'racer', readCursor, true, makeExec() as never),
              (async () => {
                if (rng() < 0.5) await Promise.resolve()
                return board.postMessage(rootHandle.agent, {
                  author: 'coordinator',
                  authorRole: 'coordinator',
                  text: `@racer cycle=${cycle} concurrent-race`,
                })
              })(),
            ])
            const wokeByReturn = waitRes.wokeImmediately && waitRes.posts.some(p => p.seq === posted.record.seq)
            const wokeByDoorbell = !waitRes.wokeImmediately && posted.woke.includes('racer')
            expect(wokeByReturn || wokeByDoorbell).toBe(true)
            expect(board.isParkedOnSwarmWait(racerAgent.id)).toBe(false)
            readCursor = Math.max(readCursor, posted.record.seq)
            await board.postMessage(rootHandle.agent, {
              author: 'racer',
              authorRole: 'worker',
              text: `[done] cycle=${cycle} race handled`,
            })
            readCursor += 1
            await racerAgent.whenIdle()
          } else {
            // Park racer, emit an unrelated @bystander post -> MUST remain parked & emit ZERO stop-gate steers!
            const waitRes = await board.swarmWait(rootHandle.agent, racerAgent, 'racer', readCursor, true, makeExec() as never)
            expect(waitRes.wokeImmediately).toBe(false)
            expect(concluded).toBe(true)
            expect(board.isParkedOnSwarmWait(racerAgent.id)).toBe(true)

            const steersBefore = stopGateSteers
            await racerAgent.ctx.parallel('agent/turn-stopping', {
              agent: racerAgent,
              signal: new AbortController().signal,
            } as never)
            expect(stopGateSteers).toBe(steersBefore)

            const unrelated = await board.postMessage(rootHandle.agent, {
              author: 'coordinator',
              authorRole: 'coordinator',
              text: `@bystander cycle=${cycle} ignore-me`,
            })
            expect(unrelated.woke).not.toContain('racer')
            expect(board.isParkedOnSwarmWait(racerAgent.id)).toBe(true)

            // Advance cursor past unrelated note then wake cleanly with @racer
            readCursor = unrelated.record.seq
            const wakePost = await board.postMessage(rootHandle.agent, {
              author: 'coordinator',
              authorRole: 'coordinator',
              text: `@racer cycle=${cycle} follow-up-wake`,
            })
            expect(wakePost.woke).toContain('racer')
            expect(board.isParkedOnSwarmWait(racerAgent.id)).toBe(false)
            readCursor = wakePost.record.seq
            await board.postMessage(rootHandle.agent, {
              author: 'racer',
              authorRole: 'worker',
              text: `[done] cycle=${cycle} wakeup handled`,
            })
            readCursor += 1
            await racerAgent.whenIdle()
          }
        }

        // Also test the async readEvents() path (truncatedBeforeSeq > 0) for missed-wakeup race!
        const handoffId2 = handoffId
        for (let i = 0; i < BOARD_WIRE_LIMIT + 10; i++) {
          store.appendBoardPost(rootHandle.agent.session, {
            handoffId: handoffId2,
            author: 'coordinator',
            authorRole: 'coordinator',
            text: `filler noise #${i} for disk pagination`,
          })
        }
        const preTruncState = store.getState(rootHandle.agent.session)!
        expect(preTruncState.truncatedBeforeSeq).toBeGreaterThan(0)
        const cursorBeforeRace = preTruncState.boardHeadSeq

        let asyncConcluded = false
        const [asyncWaitRes, asyncPost] = await Promise.all([
          board.swarmWait(
            rootHandle.agent,
            racerAgent,
            'racer',
            cursorBeforeRace,
            true,
            {
              agent: racerAgent,
              signal: new AbortController().signal,
              concludeTurn() {
                asyncConcluded = true
              },
            } as never,
          ),
          board.postMessage(rootHandle.agent, {
            author: 'coordinator',
            authorRole: 'coordinator',
            text: '@racer async-truncated-race',
          }),
        ])
        const survivedAsyncRace =
          (asyncWaitRes.wokeImmediately && asyncWaitRes.posts.some(p => p.seq === asyncPost.record.seq))
          || (asyncConcluded && asyncPost.woke.includes('racer'))
        expect(survivedAsyncRace).toBe(true)
        await board.postMessage(rootHandle.agent, {
          author: 'racer',
          authorRole: 'worker',
          text: '[done] async race handled',
        })
        await racerAgent.whenIdle()

        expect(stopGateSteers).toBe(0)
        expect(workerWakeCount).toBeGreaterThan(0)

        await sessions.disposeAll()
        await rootHandle.dispose()
      } finally {
        await store.dispose()
        await h.dispose()
      }
    })
  }, 30_000)

  it('3. real-Git 4-worktree Windows stress: dirty repo + untracked + NTFS junction + 4 concurrent edits landed with zero data loss', async () => {
    await withTempWorkspace('dsh-swarm-stress-git-', async ({ workspaceDir }) => {
      const worktrees = new SwarmWorktreeManager()

      // Initialize real Git repo
      git(workspaceDir, ['init'])
      git(workspaceDir, ['config', 'user.name', 'QA Stress'])
      git(workspaceDir, ['config', 'user.email', 'qa-stress@local'])
      mkdirSync(join(workspaceDir, 'src'), { recursive: true })
      mkdirSync(join(workspaceDir, 'notes'), { recursive: true })
      mkdirSync(join(workspaceDir, 'node_modules', 'fake-pkg'), { recursive: true })

      writeFileSync(join(workspaceDir, '.gitignore'), 'node_modules/\n', 'utf8')
      writeFileSync(join(workspaceDir, 'src', 'base.ts'), 'export const base = "v0"\n', 'utf8')
      writeFileSync(
        join(workspaceDir, 'src', 'shared.ts'),
        [
          'export const sectionA = "orig-A"',
          '// pad 1',
          '// pad 2',
          '// pad 3',
          '// pad 4',
          'export const sectionB = "orig-B"',
          '// pad 5',
          '// pad 6',
          '// pad 7',
          '// pad 8',
          'export const sectionC = "orig-C"',
          '// pad 9',
          '// pad 10',
          'export const sectionD = "orig-D"',
          '',
        ].join('\n'),
        'utf8',
      )
      writeFileSync(join(workspaceDir, 'node_modules', 'fake-pkg', 'index.js'), 'module.exports = { ok: true }\n', 'utf8')

      git(workspaceDir, ['add', '.'])
      git(workspaceDir, ['commit', '-m', 'initial commit'])

      // Dirty repo BEFORE creating worktrees:
      // (a) unstaged tracked edit in src/base.ts
      // (b) non-ignored untracked file in notes/preexisting.txt
      writeFileSync(join(workspaceDir, 'src', 'base.ts'), 'export const base = "dirty-uncommitted"\n', 'utf8')
      writeFileSync(join(workspaceDir, 'notes', 'preexisting.txt'), 'original untracked note\n', 'utf8')

      // Create 4 simultaneous worktrees concurrently
      const names = ['wt-1', 'wt-2', 'wt-3', 'wt-4'] as const
      const created = await Promise.all(names.map(n => worktrees.createTree(workspaceDir, n)))

      // Zero side effects on stash list
      expect(git(workspaceDir, ['stash', 'list'])).toBe('')

      for (const tree of created) {
        expect(tree.workspaceMode).toBe('tree')
        expect(tree.baseSha).toBeTruthy()
        const wtNm = join(tree.workspacePath, 'node_modules')
        expect(existsSync(wtNm)).toBe(true)
        if (process.platform === 'win32') {
          expect(lstatSync(wtNm).isSymbolicLink()).toBe(true)
        }
        expect(readFileSync(join(wtNm, 'fake-pkg', 'index.js'), 'utf8')).toContain('ok: true')
        expect(readFileSync(join(tree.workspacePath, 'src', 'base.ts'), 'utf8')).toContain('dirty-uncommitted')
        expect(readFileSync(join(tree.workspacePath, 'notes', 'preexisting.txt'), 'utf8')).toBe('original untracked note\n')
      }

      const listBeforeRemove = git(workspaceDir, ['worktree', 'list', '--porcelain'])
        .split(/\r?\n/)
        .filter(l => l.startsWith('worktree '))
      expect(listBeforeRemove).toHaveLength(5) // main + 4 workers

      // In all 4 worktrees: add brand-new untracked files AND modify distinct sections of tracked shared.ts
      const [wt1, wt2, wt3, wt4] = created
      writeFileSync(join(wt1.workspacePath, 'src', 'new-wt1.ts'), 'export const wt1 = "中文-1"\n', 'utf8')
      writeFileSync(
        join(wt1.workspacePath, 'src', 'shared.ts'),
        readFileSync(join(wt1.workspacePath, 'src', 'shared.ts'), 'utf8').replace('orig-A', 'landed-A'),
        'utf8',
      )

      mkdirSync(join(wt2.workspacePath, 'src', 'nested'), { recursive: true })
      writeFileSync(join(wt2.workspacePath, 'src', 'nested', 'new-wt2.ts'), 'export const wt2 = "中文-2"\n', 'utf8')
      writeFileSync(
        join(wt2.workspacePath, 'src', 'shared.ts'),
        readFileSync(join(wt2.workspacePath, 'src', 'shared.ts'), 'utf8').replace('orig-B', 'landed-B'),
        'utf8',
      )

      writeFileSync(join(wt3.workspacePath, 'src', 'new-wt3.ts'), 'export const wt3 = "中文-3"\n', 'utf8')
      writeFileSync(
        join(wt3.workspacePath, 'src', 'shared.ts'),
        readFileSync(join(wt3.workspacePath, 'src', 'shared.ts'), 'utf8').replace('orig-C', 'landed-C'),
        'utf8',
      )

      writeFileSync(join(wt4.workspacePath, 'src', 'new-wt4.ts'), 'export const wt4 = "中文-4"\n', 'utf8')
      writeFileSync(
        join(wt4.workspacePath, 'src', 'shared.ts'),
        readFileSync(join(wt4.workspacePath, 'src', 'shared.ts'), 'utf8').replace('orig-D', 'landed-D'),
        'utf8',
      )
      writeFileSync(join(wt4.workspacePath, 'notes', 'preexisting.txt'), 'updated by wt-4\n', 'utf8')

      // Land all 4 sequentially onto the dirty main working tree
      for (let i = 0; i < names.length; i++) {
        const res = await worktrees.landTree(workspaceDir, names[i], created[i].workspacePath, created[i].baseSha)
        expect(res.ok, `land ${names[i]} failed: ${res.summary} ${res.conflict ?? ''}`).toBe(true)
      }

      // ZERO data loss verification across all 4 workers + pre-existing dirty edits
      expect(readFileSync(join(workspaceDir, 'src', 'base.ts'), 'utf8')).toBe('export const base = "dirty-uncommitted"\n')
      expect(readFileSync(join(workspaceDir, 'notes', 'preexisting.txt'), 'utf8')).toBe('updated by wt-4\n')
      expect(readFileSync(join(workspaceDir, 'src', 'new-wt1.ts'), 'utf8')).toBe('export const wt1 = "中文-1"\n')
      expect(readFileSync(join(workspaceDir, 'src', 'nested', 'new-wt2.ts'), 'utf8')).toBe('export const wt2 = "中文-2"\n')
      expect(readFileSync(join(workspaceDir, 'src', 'new-wt3.ts'), 'utf8')).toBe('export const wt3 = "中文-3"\n')
      expect(readFileSync(join(workspaceDir, 'src', 'new-wt4.ts'), 'utf8')).toBe('export const wt4 = "中文-4"\n')

      const finalShared = readFileSync(join(workspaceDir, 'src', 'shared.ts'), 'utf8')
      expect(finalShared).toContain('landed-A')
      expect(finalShared).toContain('landed-B')
      expect(finalShared).toContain('landed-C')
      expect(finalShared).toContain('landed-D')

      // Clean removeTree on all 4 — root node_modules MUST remain 100% intact & git worktree list back to 1
      for (let i = 0; i < names.length; i++) {
        await worktrees.removeTree(workspaceDir, created[i].workspacePath, names[i])
        expect(existsSync(created[i].workspacePath)).toBe(false)
      }

      expect(readFileSync(join(workspaceDir, 'node_modules', 'fake-pkg', 'index.js'), 'utf8')).toBe(
        'module.exports = { ok: true }\n',
      )
      const listAfterRemove = git(workspaceDir, ['worktree', 'list', '--porcelain'])
        .split(/\r?\n/)
        .filter(l => l.startsWith('worktree '))
      expect(listAfterRemove).toHaveLength(1)
    })
  }, 30_000)

  it('4. crash/reload persistence torture: 250 board posts + roster updates, JSONL reload, BOARD_WIRE_LIMIT pagination & unload safety', async () => {
    await withTempWorkspace('dsh-swarm-stress-persist-', async ({ workspaceDir, sessionsDir }) => {
      const sessionId = 'root-stress-persist-250'
      const handoffId = 'handoff-persist-250'
      const expectedFirstSeq = 250 - BOARD_WIRE_LIMIT + 1

      // Phase 1: Write 250 board posts + 10 roster/plan updates to real zstd JSONL persistence
      const h1 = await bootHarness({
        sessionsDir,
        withSwarm: false,
      })
      const store1 = new SwarmStore(h1.ctx)
      await store1.init()

      try {
        const root1 = await h1.createRootAgent(sessionId, workspaceDir)
        let plan: PlanTask[] = []

        const savePlan = (idx: number) => {
          plan = Array.from({ length: idx }, (_, t) => ({
            id: `T${t + 1}`,
            title: `里程碑任务 ${t + 1}`,
            owner: `worker-${(t % 4) + 1}`,
            status: t + 1 < idx ? 'done' as const : 'in_progress' as const,
            attempts: t % 3,
          }))
          store1.saveRoster(root1.agent.session, {
            handoffId,
            status: 'active',
            mode: 'teamwork',
            title: `持久化压力测试 v${idx}`,
            objective: 'Write 250 board posts + multiple roster snapshots',
            members: [
              {
                name: 'coordinator',
                role: 'coordinator',
                state: 'working',
                sessionId,
                spawnedBy: 'human',
                workspaceMode: 'inherit',
                workspacePath: workspaceDir,
                tier: 'default',
                updatedAt: Date.now(),
              },
            ],
            plan,
            metrics: { turnsUsed: idx * 2, boostEscalations: 1, failovers: 0, stallNudges: 0 },
            updatedAt: Date.now(),
          })
        }

        for (let i = 1; i <= 250; i++) {
          if (i % 25 === 1) {
            savePlan(Math.floor(i / 25) + 1)
          }
          const extra = i % 50 === 0 ? ` Screenshot: F:\\shots\\frame-${i}.png` : ''
          store1.appendBoardPost(root1.agent.session, {
            handoffId,
            author: i % 2 === 0 ? 'worker-1' : 'coordinator',
            authorRole: i % 2 === 0 ? 'worker' : 'coordinator',
            text: i === 250 ? '[done] 全部 250 条压测消息写入完成' : `@worker-${(i % 4) + 1} 压测消息 #${i}${extra}`,
          })
        }

        const liveState = store1.getState(root1.agent.session)!
        expect(liveState.boardHeadSeq).toBe(250)
        expect(liveState.board).toHaveLength(BOARD_WIRE_LIMIT)
        expect(liveState.board[0].seq).toBe(expectedFirstSeq)
        expect(liveState.board[BOARD_WIRE_LIMIT - 1].seq).toBe(250)
        expect(liveState.truncatedBeforeSeq).toBe(expectedFirstSeq)
        expect(liveState.plan).toHaveLength(10)

        await h1.ctx.sessions.flush(root1.agent.session)
        await root1.dispose()
      } finally {
        await store1.dispose()
        await h1.dispose()
      }

      // Phase 2: Reload from disk JSONL with dsh-swarm mounted + RPC getBoardPage check
      const h2 = await bootHarness({
        sessionsDir,
        withSwarm: true,
        withWebRpc: true,
      })

      try {
        const root2 = await h2.ctx.agents.resume({
          resumeSessionId: SessionId(sessionId),
          agentOptions: { provider: 'mock', model: 'default-fast' },
        })
        const reloadedState = h2.getSwarmState(root2.agent)!
        expect(reloadedState).not.toBeNull()
        expect(reloadedState.boardHeadSeq).toBe(250)
        expect(reloadedState.board).toHaveLength(BOARD_WIRE_LIMIT)
        expect(reloadedState.board[0].seq).toBe(expectedFirstSeq)
        expect(reloadedState.board[BOARD_WIRE_LIMIT - 1].seq).toBe(250)
        expect(reloadedState.truncatedBeforeSeq).toBe(expectedFirstSeq)
        expect(reloadedState.plan).toHaveLength(10)
        expect(reloadedState.status).toBe('paused') // crash-restart reconciliation!
        expect(reloadedState.title).toBe('持久化压力测试 v10')

        // Paginate older posts #1..(expectedFirstSeq-1) in chunks of 20 via plugin RPC `getBoardPage`
        const rp1 = await h2.callRpc('getBoardPage', { sessionId, beforeSeq: expectedFirstSeq, limit: 20 }, 'owner')
        expect(rp1.ok).toBe(true)
        const p1 = (rp1 as { ok: true; value: { posts: BoardMessage[]; hasMore: boolean } }).value
        expect(p1.hasMore).toBe(true)
        expect(p1.posts.map(p => p.seq)).toEqual(Array.from({ length: 20 }, (_, i) => expectedFirstSeq - 20 + i))

        const rp2 = await h2.callRpc('getBoardPage', { sessionId, beforeSeq: expectedFirstSeq - 20, limit: 20 }, 'owner')
        expect(rp2.ok).toBe(true)
        const p2 = (rp2 as { ok: true; value: { posts: BoardMessage[]; hasMore: boolean } }).value
        expect(p2.hasMore).toBe(true)
        expect(p2.posts.map(p => p.seq)).toEqual(Array.from({ length: 20 }, (_, i) => expectedFirstSeq - 40 + i))

        // Fetch all remaining older posts in one page (`limit: 200`) and check screenshot extraction
        const olderCount = expectedFirstSeq - 1
        const rpcRes = await h2.callRpc('getBoardPage', { sessionId, beforeSeq: expectedFirstSeq, limit: olderCount }, 'owner')
        expect(rpcRes.ok).toBe(true)
        const rpcValue = (rpcRes as { ok: true; value: { posts: BoardMessage[]; hasMore: boolean } }).value
        expect(rpcValue.hasMore).toBe(false)
        expect(rpcValue.posts.map(p => p.seq)).toEqual(Array.from({ length: olderCount }, (_, i) => 1 + i))
        expect(rpcValue.posts.find(p => p.seq === 50)?.screenshots).toEqual(['F:\\shots\\frame-50.png'])

        // Verify union of paginated + projected wire window covers 1..250 with ZERO loss!
        const combinedSeqs = [...rpcValue.posts, ...reloadedState.board].map(p => p.seq)
        expect(combinedSeqs).toEqual(Array.from({ length: 250 }, (_, i) => i + 1))

        await h2.ctx.sessions.flush(root2.agent.session)
        await root2.dispose()
      } finally {
        await h2.dispose()
      }

      // Phase 3: Reload from disk JSONL with dsh-swarm COMPLETELY UNLOADED -> zero errors!
      const h3 = await bootHarness({
        sessionsDir,
        withSwarm: false,
        responder: () => ({ kind: 'text', text: '卸载后 250 条历史会话仍可正常对话' }),
      })

      try {
        const root3 = await h3.ctx.agents.resume({
          resumeSessionId: SessionId(sessionId),
          agentOptions: { provider: 'mock', model: 'default-fast' },
        })
        root3.agent.followup(createUserMessage({
          content: [{ type: 'text', text: '继续验证' }],
          source: { kind: 'user' },
        }))
        await waitFor(() => h3.adapter.requests.length >= 1)
        await root3.agent.whenIdle()
        await root3.dispose()
      } finally {
        await h3.dispose()
      }
    })
  }, 30_000)

  it('5. Phase C LiveTelemetryHub 1000-event burst coalescing + 0 JSONL writes + compact dshSwarmSummary stability', async () => {
    await withTempWorkspace('dsh-swarm-stress-tel-', async ({ workspaceDir, sessionsDir }) => {
      const h = await bootHarness({ sessionsDir, withSwarm: true })
      const telemetry = new LiveTelemetryHub({ throttleMs: 50 })
      try {
        const root = await h.createRootAgent('root-tel-burst', workspaceDir)
        const eventsBefore = root.agent.session.snapshotEvents().length
        const frames: number[] = []
        const unsub = telemetry.subscribe('root-tel-burst', (frame) => {
          frames.push(frame.seq)
        })
        expect(frames.length).toBe(1) // immediate initial snapshot!

        for (let i = 0; i < 1000; i += 1) {
          const worker = `worker-${(i % 4) + 1}`
          telemetry.recordToolStart('root-tel-burst', worker, 'run_command', `step-${i}`)
          telemetry.recordTokenUsage(
            'root-tel-burst',
            worker,
            { inputTokens: 100, cacheReadTokens: 75, outputTokens: 20, reasoningTokens: 5 },
            i % 10 === 0 ? 'boost' : 'worker',
          )
          telemetry.recordToolEnd('root-tel-burst', worker, 'run_command', true)
        }
        await sleep(90)
        telemetry.flushNow('root-tel-burst')
        expect(frames.length).toBeGreaterThanOrEqual(2)
        expect(frames.length).toBeLessThan(20) // heavily coalesced!

        const summary = telemetry.getTokenSummary('root-tel-burst')
        expect(summary.tokenTotals.input).toBe(100_000)
        expect(summary.tokenTotals.cachedInput).toBe(75_000)
        expect(summary.cacheHitRate).toBeCloseTo(75_000 / 175_000, 3)
        // ZERO JSONL session event writes from 1000 high-frequency telemetry events
        expect(root.agent.session.snapshotEvents().length).toBe(eventsBefore)

        unsub()
        expect(telemetry.subscriberCount('root-tel-burst')).toBe(0)
        telemetry.disposeSession('root-tel-burst')
        await root.dispose()
      } finally {
        telemetry.disposeAll()
        await h.dispose()
      }
    })
  })
})
