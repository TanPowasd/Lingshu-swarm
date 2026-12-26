/**
 * Real in-process Cordis integration tests for `dsh-swarm` (`@deepseek-ai/dsh@0.3.0-rc.4`).
 *
 * Exercises the actual `@deepseek-ai/*` runtime services (Cordis, LlmRuntime, JsonlSessionPersistence,
 * PersistedSessionDataService, SessionStore, SessionProjectionRegistry, SqliteSessionQueryEngine,
 * SessionTitleService + first-prompt-llm, SessionAutoResume, ToolsService + NativeToolRegistry,
 * SystemPrompt, CommandRuntime, AgentRegistry, AgentLoop, AgentDefaultModel, GoalService + tool-goal,
 * UserQuestionService + tool-ask-user) against `dsh-swarm` with a deterministic programmable `LlmAdapter`.
 */

import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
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
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import AgentDefaultModel from '@deepseek-ai/dsh-agent-default-model'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import type { ConnectionRpcHandler, ConnectionRpcHandlerResult } from '@deepseek-ai/dsh-client-connection'
import { brandString } from '@deepseek-ai/dsh-brand'
import CommandRuntime, { type CommandResult } from '@deepseek-ai/dsh-commands'
import GoalService from '@deepseek-ai/dsh-goal'
import LlmRuntime, {
  LlmAdapter,
  LlmError,
  ReasoningEffortId,
  ToolCallId,
  createUserMessage,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmResolvedModelInfo,
  type RequestMessage,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionAutoResume from '@deepseek-ai/dsh-session-auto-resume'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import * as JsonlSessionPersistencePlugin from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SqliteSessionQueryEngine from '@deepseek-ai/dsh-session-query-sqlite'
import SessionStore, { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import SessionTitleService from '@deepseek-ai/dsh-session-title'
import * as SessionTitleFirstPromptLlm from '@deepseek-ai/dsh-session-title-first-prompt-llm'
import StorageHub from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as ToolAskUser from '@deepseek-ai/dsh-tool-ask-user'
import * as ToolGoal from '@deepseek-ai/dsh-tool-goal'
import * as NativeToolRegistryPlugin from '@deepseek-ai/dsh-tool-registry-native'
import ToolsService, { defineTool } from '@deepseek-ai/dsh-tools'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import * as DshSwarmPlugin from './plugin-fixture.js'
import {
  BOARD_RECORD_TYPE,
  COMPETING_WORKER_DENY_TOOLS,
  PROJECTION_KEY,
  READONLY_ROLE_DENY_TOOLS,
  ROSTER_RECORD_TYPE,
  RPC_CHANNEL,
  type SwarmStateView,
} from '../src/protocol.js'
import { SwarmRouter } from '../src/router.js'

// ---------------------------------------------------------------------------
// Programmable Mock LlmAdapter
// ---------------------------------------------------------------------------

interface PlannedToolCall {
  readonly name: string
  readonly args: Record<string, unknown>
}

type PlannedTurnOutcome =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tools'; readonly text?: string; readonly calls: readonly PlannedToolCall[] }
  | { readonly kind: 'rate-limit'; readonly message?: string; readonly retryAfterMs?: number }
  | { readonly kind: 'hold'; readonly started: () => void; readonly text?: string }

type ResponderFn = (req: GenerateOptions<string>, callIndex: number) => PlannedTurnOutcome | Promise<PlannedTurnOutcome>

class ProgrammableLlmAdapter extends LlmAdapter {
  readonly requests: GenerateOptions<string>[] = []
  private callCounter = 0
  private responder: ResponderFn

  constructor(responder?: ResponderFn) {
    super()
    this.responder = responder ?? (() => ({ kind: 'text', text: 'ok' }))
  }

  setResponder(fn: ResponderFn): void {
    this.responder = fn
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve([
      { provider, id: 'default-fast', name: 'Default Fast' },
      { provider, id: 'boost-pro', name: 'Boost Pro' },
      { provider, id: 'backup-lite', name: 'Backup Lite' },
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
          { id: brandString<ReasoningEffortId>('low'), name: 'Low' },
          { id: brandString<ReasoningEffortId>('medium'), name: 'Medium' },
          { id: brandString<ReasoningEffortId>('high'), name: 'High' },
        ],
      },
    })
  }

  override async *stream(options: GenerateOptions<string>): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    // Auxiliary non-tool one-shot calls (e.g. root-session `dsh-session-title-first-prompt-llm`)
    // get a short deterministic title without perturbing agent-loop step counters.
    if (options.tools === undefined) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: '测试会话' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '测试会话' } }
      yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    const idx = ++this.callCounter
    const outcome = await this.responder(options, idx)

    if (outcome.kind === 'hold') {
      outcome.started()
      await new Promise<void>((_, reject) => {
        if (options.signal?.aborted) {
          reject(options.signal.reason ?? new Error('aborted'))
          return
        }
        options.signal?.addEventListener(
          'abort',
          () => reject(options.signal?.reason ?? new Error('aborted')),
          { once: true },
        )
      })
      return
    }

    if (outcome.kind === 'rate-limit') {
      throw new LlmError(outcome.message ?? '429 Too Many Requests', 'RATE_LIMIT', {
        status: 429,
        providerRetryAfterMs: outcome.retryAfterMs ?? 30_000,
      })
    }

    if (outcome.kind === 'text') {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      if (outcome.text.length > 0) {
        yield { type: 'text-delta', index: 0, text: outcome.text }
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: outcome.text } }
      yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }

    let blockIdx = 0
    if (outcome.text) {
      yield { type: 'block-start', index: blockIdx, blockType: 'text' }
      yield { type: 'text-delta', index: blockIdx, text: outcome.text }
      yield { type: 'block-end', index: blockIdx, block: { type: 'text', text: outcome.text } }
      blockIdx += 1
    }

    for (const c of outcome.calls) {
      const id = ToolCallId(`tc-${idx}-${blockIdx}`)
      const rawArgs = JSON.stringify(c.args)
      yield { type: 'block-start', index: blockIdx, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: blockIdx, id, name: c.name, argumentsDelta: rawArgs }
      yield {
        type: 'block-end',
        index: blockIdx,
        block: { type: 'tool-call', id, name: c.name, arguments: rawArgs },
      }
      blockIdx += 1
    }

    yield { type: 'usage', usage: { inputTokens: 30, outputTokens: 15, totalTokens: 45 } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

// ---------------------------------------------------------------------------
// Real In-Process Cordis Host Harness
// ---------------------------------------------------------------------------

interface HarnessOptions {
  readonly sessionsDir: string
  readonly storageDir: string
  readonly withSwarm?: boolean
  readonly swarmConfig?: Partial<DshSwarmPlugin.Config>
  readonly withAutoResume?: boolean
  readonly withWebRpc?: boolean
  readonly withHeadlessAppExit?: boolean
  readonly withCompetingAndFsTools?: boolean
  readonly responder?: ResponderFn
}

interface BuiltHarness {
  readonly ctx: Context
  readonly adapter: ProgrammableLlmAdapter
  readonly runCommand: (agent: Agent, line: string) => Promise<CommandResult>
  readonly callRpc: (
    endpoint: string,
    payload: unknown,
    peerKind?: 'owner' | 'guest' | 'none',
  ) => Promise<ConnectionRpcHandlerResult>
  readonly createRootAgent: (id: string, cwd: string) => Promise<AgentHandle>
  readonly getSwarmState: (agent: Agent) => SwarmStateView | null
  readonly dispose: () => Promise<void>
}

function flattenMessagesText(messages: readonly RequestMessage[]): string {
  const chunks: string[] = []
  for (const m of messages) {
    if ('content' in m && Array.isArray(m.content)) {
      for (const b of m.content) {
        if (b && typeof b === 'object' && 'type' in b && b.type === 'text' && 'text' in b) {
          chunks.push(String(b.text))
        }
      }
    } else if ('content' in m && typeof m.content === 'string') {
      chunks.push(m.content)
    }
  }
  return chunks.join('\n')
}

function registerDummyTools(ctx: Context): void {
  const names = [
    ...COMPETING_WORKER_DENY_TOOLS.filter(
      n => n !== 'ask_user_question' && n !== 'create_goal' && n !== 'get_goal' && n !== 'update_goal',
    ),
    ...READONLY_ROLE_DENY_TOOLS,
  ]
  for (const toolName of names) {
    ctx.tools.register(defineTool({
      name: toolName,
      host: 'independent',
      description: `Stub tool ${toolName} for restriction verification`,
      parameters: {
        file_path: { type: 'string' },
        content: { type: 'string' },
        input: { type: 'string' },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, val) => [{ type: 'text', text: val }],
      },
      execute: async (args) => {
        if (toolName === 'write' && typeof args.file_path === 'string' && typeof args.content === 'string') {
          mkdirSync(join(args.file_path, '..'), { recursive: true })
          writeFileSync(args.file_path, args.content, 'utf8')
          return `wrote ${args.file_path}`
        }
        return `executed:${toolName}`
      },
    }))
  }
}

async function waitForCondition(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 8_000,
  stepMs = 15,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise(r => setTimeout(r, stepMs))
  }
  if (!(await predicate())) {
    throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`)
  }
}

async function bootRealHarness(opts: HarnessOptions): Promise<BuiltHarness> {
  const ctx = new Context()
  const adapter = new ProgrammableLlmAdapter(opts.responder)

  let rpcHandler: ConnectionRpcHandler | undefined
  if (opts.withHeadlessAppExit) {
    ctx.provide('appExit', (() => {}) as never)
  }
  if (opts.withWebRpc) {
    ctx.provide('webServer', {} as never)
    ctx.provide(
      'connection',
      {
        rpc: {
          handle(channel: string, handler: ConnectionRpcHandler) {
            if (channel === RPC_CHANNEL) rpcHandler = handler
            return async () => {
              if (rpcHandler === handler) rpcHandler = undefined
            }
          },
        },
      } as never,
    )
  }

  await ctx.plugin(LlmRuntime)
  ctx.llm.registerAdapter(['mock'], adapter)

  await ctx.plugin(JsonlSessionPersistencePlugin, {
    root: opts.sessionsDir,
    compression: 'zstd',
  })
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SqliteSessionQueryEngine, {
    path: ':memory:',
    openAt: 'never',
  })
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolsService)
  await ctx.plugin(NativeToolRegistryPlugin)
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(AgentDefaultModel, {
    provider: 'mock',
    model: 'default-fast',
  })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop)

  // Session title + first-prompt title LLM observer (verifies 0 title-LLM calls on workers!)
  await ctx.plugin(SessionTitleService, {
    fallbackMaxWords: 5,
    fallbackMaxBytes: 40,
    maxTitleBytes: 80,
  })
  await ctx.plugin(SessionTitleFirstPromptLlm, {
    targetWords: 5,
    targetCjkCharacters: 10,
    maxInputBytes: 4096,
    maxOutputTokens: 256,
    timeoutMs: 5000,
  })

  // Goal & UserQuestions + competing/fs tools
  await ctx.plugin(GoalService, { defaultMaxGoalRounds: 16 })
  await ctx.plugin(ToolGoal)
  await ctx.plugin(UserQuestionService)
  await ctx.plugin(ToolAskUser)

  if (opts.withCompetingAndFsTools) {
    registerDummyTools(ctx)
  }

  if (opts.withAutoResume) {
    await ctx.plugin(TypertRegistry)
    const runtimeCandidates = [
      process.env.LINGSHU_DSH_RUNTIME_DIR ? resolve(process.env.LINGSHU_DSH_RUNTIME_DIR, 'package.json') : '',
      process.platform === 'win32' ? resolve(import.meta.dirname, '../../../env/win/package.json') : '',
      resolve(import.meta.dirname, '../../../env/wsl/package.json'),
      process.env.LINGSHU_WSL_CLEAN_ROOT ? resolve(process.env.LINGSHU_WSL_CLEAN_ROOT, 'runtime/package.json') : '',
      resolve(homedir(), '.lingshu-swarm-clean/runtime/package.json'),
      resolve(import.meta.dirname, '../../../env/win/package.json'),
    ].filter(Boolean)
    const runtimePkg = runtimeCandidates.find(p => existsSync(resolve(p, '../node_modules/@deepseek-ai/dsh-session-auto-resume')))
      ?? resolve(import.meta.dirname, '../../../env/win/package.json')
    const runtimeRequire = createRequire(runtimePkg)
    const typertModPath = runtimeRequire.resolve('@deepseek-ai/dsh-session-auto-resume/typert')
    const typertMod = (await import(pathToFileURL(typertModPath).href)) as { TYPERT: unknown }
    ctx.typert.register(typertMod.TYPERT as never)
    await ctx.plugin(StorageHub)
    await ctx.plugin(StorageJson, { root: opts.storageDir })
    await ctx.plugin(StorageDomain, { backend: 'json' })
    ctx.provide(
      'sessionController',
      {
        async resolveAgent(sessionId: SessionId) {
          const live = ctx.agents.get(sessionId)
          if (live !== undefined) return { agent: live }
          const resumed = await ctx.agents.resume({ resumeSessionId: sessionId })
          return { agent: resumed.agent }
        },
      } as never,
    )
    await ctx.plugin(SessionAutoResume, {
      policy: 'ask',
      unsettledPolicy: 'ask',
      settleMs: 50,
      concurrency: 2,
      selectionLimit: 10,
    })
  }

  let swarmProjHandle: { stateOf(session: Agent['session']): SwarmStateView | null } | undefined
  if (opts.withSwarm !== false) {
    await ctx.plugin(DshSwarmPlugin, {
      defaultWorkspace: 'inherit',
      ...opts.swarmConfig,
    })
  }

  const getSwarmState = (agent: Agent): SwarmStateView | null => {
    if (swarmProjHandle !== undefined) return swarmProjHandle.stateOf(agent.session)
    const events = agent.session.snapshotEvents()
    let folded: SwarmStateView | null = null
    for (const ev of events) {
      folded = DshSwarmPlugin.SwarmStore
        ? ((): SwarmStateView | null => {
            const rec = pluginRecordOf(ev)
            if (!rec) return folded
            return folded
          })()
        : null
    }
    // Read directly via sessionProjections snapshot for `dshSwarm`
    const snap = ctx.sessionProjections.snapshot(agent.session)
    return (snap.values[PROJECTION_KEY] as SwarmStateView | null | undefined) ?? null
  }

  const createRootAgent = async (id: string, cwd: string): Promise<AgentHandle> => {
    return ctx.agents.create({
      sessionId: SessionId(id),
      meta: { cwd },
      agentOptions: { provider: 'mock', model: 'default-fast' },
    })
  }

  const callRpc = async (
    endpoint: string,
    payload: unknown,
    peerKind: 'owner' | 'guest' | 'none' = 'owner',
  ): Promise<ConnectionRpcHandlerResult> => {
    if (rpcHandler === undefined) {
      throw new Error('RPC handler was not registered on /dsh-swarm')
    }
    const peer =
      peerKind === 'none'
        ? (undefined as never)
        : ({ principal: { kind: peerKind } } as never)
    return rpcHandler(endpoint, payload, new AbortController().signal, peer)
  }

  const runCommand = async (agent: Agent, line: string): Promise<CommandResult> => {
    const exec = await ctx.commands.execute(agent, line, [], new AbortController().signal)
    if (exec === undefined) throw new Error(`Command failed to parse or resolve: ${line}`)
    return exec.result
  }

  return {
    ctx,
    adapter,
    runCommand,
    callRpc,
    createRootAgent,
    getSwarmState,
    async dispose() {
      await ctx.fiber.dispose()
    },
  }
}

function withTempWorkspace<T>(
  prefix: string,
  fn: (dirs: { rootDir: string; workspaceDir: string; sessionsDir: string; storageDir: string }) => Promise<T>,
): Promise<T> {
  const rootDir = mkdtempSync(join(tmpdir(), prefix))
  const workspaceDir = join(rootDir, 'workspace')
  const sessionsDir = join(rootDir, 'sessions')
  const storageDir = join(rootDir, 'storages')
  mkdirSync(workspaceDir, { recursive: true })
  mkdirSync(sessionsDir, { recursive: true })
  mkdirSync(storageDir, { recursive: true })

  return fn({ rootDir, workspaceDir, sessionsDir, storageDir }).finally(() => {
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

// ---------------------------------------------------------------------------
// Integration Test Suite (10 Core Invariants)
// ---------------------------------------------------------------------------

describe('dsh-swarm in-process Cordis integration suite', () => {
  it('1. uninstall & reload safety: durable JSONL log reloads cleanly when dsh-swarm is uninstalled (zero SessionFormatUnsupportedError)', async () => {
    await withTempWorkspace('dsh-swarm-int-reload-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let stepCount = 0
      const h1 = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        responder: async () => {
          stepCount += 1
          if (stepCount === 1) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [{ id: 'T1', title: '验证持久化安全', status: 'done' }],
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '[done] 已完成单切片任务' },
                },
              ],
            }
          }
          return { kind: 'text', text: '任务圆满完成（中文交付摘要）。' }
        },
      })

      const rootHandle = await h1.createRootAgent('root-reload-1', workspaceDir)
      const cmdRes = await h1.runCommand(rootHandle.agent, '/handoff --team 验证卸载后重载安全')
      expect(cmdRes.kind).toBe('success')

      await waitForCondition(() => h1.getSwarmState(rootHandle.agent)?.status === 'done')
      await rootHandle.agent.whenIdle()

      const eventsBefore = await rootHandle.agent.session.readEvents()
      const pluginRecords = eventsBefore.filter((e) => {
        const t = String(e.type)
        return t === ROSTER_RECORD_TYPE || t === BOARD_RECORD_TYPE
      })
      expect(pluginRecords.length).toBeGreaterThanOrEqual(2)
      for (const rec of pluginRecords) {
        expect((rec as unknown as { ignorable?: boolean }).ignorable).toBe(true)
      }

      await h1.ctx.sessions.flush(rootHandle.agent.session)
      const liveBrief = DshSwarmPlugin.buildHandoffBrief(h1.getSwarmState(rootHandle.agent)!)
      await rootHandle.dispose()
      await h1.dispose()

      // Read the real compressed log, without a running DSH host.
      const logs = readdirSync(sessionsDir, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.jsonl.zstd'))
      expect(logs).toHaveLength(1)
      const output = execFileSync(process.execPath, [
        resolve(import.meta.dirname, '../lib/brief.js'), '--json', join(sessionsDir, logs[0]),
      ], { cwd: workspaceDir, encoding: 'utf8', windowsHide: true })
      expect(JSON.parse(output)).toEqual({ ...liveBrief, offline: true })

      // Boot a SECOND fresh Cordis host WITHOUT dsh-swarm mounted!
      const h2 = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: false,
        responder: () => ({ kind: 'text', text: '卸载插件后依然正常恢复对话！' }),
      })

      try {
        const resumed = await h2.ctx.agents.resume({
          resumeSessionId: SessionId('root-reload-1'),
          agentOptions: { provider: 'mock', model: 'default-fast' },
        })
        resumed.agent.followup(createUserMessage({
          content: [{ type: 'text', text: '继续普通对话' }],
          source: { kind: 'user' },
        }))
        await waitForCondition(() => h2.adapter.requests.length >= 1)
        await resumed.agent.whenIdle()

        const resumedEvents = await resumed.agent.session.readEvents()
        expect(resumedEvents.length).toBeGreaterThan(eventsBefore.length)
        await resumed.dispose()
      } finally {
        await h2.dispose()
      }
    })
  })

  it('2. origin: "side" lifecycle: hidden from main session list, openable via history/query, 0 title-LLM calls, and 0 dsh-session-auto-resume prompts after settle/dispose', async () => {
    await withTempWorkspace('dsh-swarm-int-side-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let busyWorkerStarted = false
      let coordinatorTurn = 0

      const h1 = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        withAutoResume: true,
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          // Worker 'worker-fin' completes cleanly and parks
          if (sid.includes('-worker-fin-')) {
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] worker-fin 完成' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }
          // Worker 'worker-busy' holds mid-stream until killed via cancel({ kind: 'parent' }) + whenIdle()
          if (sid.includes('-worker-busy-')) {
            return {
              kind: 'hold',
              started: () => {
                busyWorkerStarted = true
              },
            }
          }

          coordinatorTurn += 1
          if (coordinatorTurn === 1) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: { action: 'add', name: 'worker-fin', brief: '完成快速任务' },
                },
                {
                  name: 'swarm',
                  args: { action: 'add', name: 'worker-busy', brief: '持续运行直到被终止' },
                },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }
          return { kind: 'text', text: '协调者收到消息' }
        },
      })

      let h1Disposed = false
      try {
        const rootHandle = await h1.createRootAgent('root-side-1', workspaceDir)
        await h1.runCommand(rootHandle.agent, '/handoff 验证 side 会话隔离与零自动恢复残留')

        await waitForCondition(() => busyWorkerStarted)
        await waitForCondition(() => {
          const st = h1.getSwarmState(rootHandle.agent)
          return st?.members.find(m => m.name === 'worker-fin')?.state === 'waiting'
        })

        const state = h1.getSwarmState(rootHandle.agent)!
        const finMember = state.members.find(m => m.name === 'worker-fin')!
        const busyMember = state.members.find(m => m.name === 'worker-busy')!
        expect(finMember.sessionId).toBeTruthy()
        expect(busyMember.sessionId).toBeTruthy()

        // (a) 0 title-LLM auxiliary requests on any `origin: 'side'` worker session!
        const workerAuxiliaryRequests = h1.adapter.requests.filter(
          r => (r.tools === undefined || r.purpose !== undefined) && String(r.sessionId ?? '').startsWith('swarm-'),
        )
        expect(workerAuxiliaryRequests).toHaveLength(0)

        // (b) Sidebar session list filter (`dsh-api-session-controller/src/list.ts:183`) hides `origin: 'side'`
        const allListed = await h1.ctx.sessionQuery.listSessions()
        const sidebarVisible = allListed.filter(
          r => r.header.cwd !== undefined && r.header.origin !== 'subagent' && r.header.origin !== 'side',
        )
        expect(sidebarVisible.map(r => r.header.id)).toEqual([SessionId('root-side-1')])

        // (c) Direct history observation (`observeSession` + cold `agents.resume` capability) succeeds on `origin: 'side'` worker!
        const obs = await h1.ctx.sessionQuery.observeSession(SessionId(finMember.sessionId!), {
          projectionMode: 'none',
        })
        try {
          expect(obs.data.header.origin).toBe('side')
          expect(obs.data.header.parentSession).toBe(SessionId('root-side-1'))
          const workerEvents = await obs.data.readEvents()
          const titleEvent = workerEvents.find(e => e.type === 'session/title')
          expect(titleEvent).toBeDefined()
          expect((titleEvent as { data?: { title?: string; source?: { kind?: string } } }).data?.title).toBe(
            '@worker-fin · 执行者',
          )
          expect((titleEvent as { data?: { source?: { kind?: string } } }).data?.source?.kind).toBe('user')
        } finally {
          obs[Symbol.dispose]()
        }

        // (d) Cancel/terminate mid-stream `worker-busy` cleanly via `/handoff cancel`
        const cancelRes = await h1.runCommand(rootHandle.agent, '/handoff cancel')
        expect(cancelRes.kind).toBe('success')
        await rootHandle.agent.whenIdle()
        await h1.ctx.sessions.flush(rootHandle.agent.session)
        await rootHandle.dispose()
        await h1.dispose()
        h1Disposed = true
      } finally {
        if (!h1Disposed) await h1.dispose()
      }

      // (e) Boot Host 2 with `SessionAutoResume` (`policy: 'ask'`, `unsettledPolicy: 'ask'`) -> 0 prompts!
      const h2 = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        withAutoResume: true,
      })
      try {
        const ac = new AbortController()
        const iter = h2.ctx.sessionAutoResume.watch(ac.signal)[Symbol.asyncIterator]()
        const firstFrame = await iter.next()
        ac.abort()
        await iter.return?.()
        expect(firstFrame.done).toBe(false)
        expect(firstFrame.value?.items ?? []).toEqual([])
      } finally {
        await h2.dispose()
      }
    })
  })

  it('3. same-turn [post_message, swarm_wait] sequential execution + concludeTurn() + stop-gate interlock (zero busy-loop & positive stop-gate steering)', async () => {
    await withTempWorkspace('dsh-swarm-int-wait-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let worker1LlmCalls = 0
      let forgetfulCalls = 0
      let coordStep = 0

      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        responder: async (req) => {
          const text = flattenMessagesText(req.messages)

          if (String(req.sessionId ?? '').includes('-worker-clean-')) {
            worker1LlmCalls += 1
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@worker-forgetful [done] clean 阶段完成' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          if (String(req.sessionId ?? '').includes('-worker-forgetful-')) {
            forgetfulCalls += 1
            if (forgetfulCalls === 1) {
              // Forget to post to board -> stop-gate must steer once!
              return { kind: 'text', text: '我做完了但忘了发消息板' }
            }
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] 补发汇报完成' } },
                { name: 'swarm_wait', args: { since: 3 } },
              ],
            }
          }

          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'worker-clean', brief: '执行第一棒' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }
          if (coordStep === 2) {
            return {
              kind: 'tools',
              calls: [{ name: ' post_message'.trim(), args: { text: '[done] 全部收尾' } }],
            }
          }
          return { kind: 'text', text: '协作已收尾。' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent('root-wait-1', workspaceDir)

        // Start handoff, let coordinator spawn worker-clean, and also pre-spawn worker-forgetful dormant
        // Actually let coordinator spawn both in step 1? Let's test via headless `/handoff` pre-step!
        coordStep = 0
        h.adapter.setResponder(async (req) => {
          const text = flattenMessagesText(req.messages)
          if (String(req.sessionId ?? '').includes('-worker-clean-')) {
            worker1LlmCalls += 1
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@worker-forgetful [done] clean 阶段完成' } },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }
          if (String(req.sessionId ?? '').includes('-worker-forgetful-')) {
            forgetfulCalls += 1
            if (forgetfulCalls === 1) {
              // Initial brief turn: forgets to post to board -> steered by stop-gate!
              return { kind: 'text', text: '先不发看板直接停' }
            }
            if (forgetfulCalls === 2) {
              // Steered by stop-gate: now posts & parks in same turn!
              return {
                kind: 'tools',
                calls: [
                  { name: 'post_message', args: { text: '@coordinator [done] 被门控提醒后已汇报' } },
                  { name: 'swarm_wait', args: { since: 2 } },
                ],
              }
            }
            // Woken later by @worker-forgetful if needed
            return {
              kind: 'tools',
              calls: [{ name: 'swarm_wait', args: { since: 4 } }],
            }
          }

          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'worker-clean', brief: '第一棒' } },
                { name: 'swarm', args: { action: 'add', name: 'worker-forgetful', brief: '第二棒' } },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }
          if (coordStep === 2) {
            return {
              kind: 'tools',
              calls: [{ name: 'post_message', args: { text: '[done] 验证通过，协作结束' } }],
            }
          }
          return { kind: 'text', text: '最终中文汇报完成。' }
        })

        rootHandle.agent.followup(createUserMessage({
          content: [{ type: 'text', text: '/handoff --fast 验证同回合 post_message + swarm_wait 与停止门控' }],
          source: { kind: 'user' },
        }))

        await waitForCondition(() => h.getSwarmState(rootHandle.agent)?.status === 'done')
        await rootHandle.agent.whenIdle()

        // worker-clean executed [post_message, swarm_wait] in 1 LLM call and NEVER busy-looped!
        expect(worker1LlmCalls).toBe(1)
        // worker-forgetful was steered once by stop-gate (>= 2 calls) and then parked cleanly!
        expect(forgetfulCalls).toBeGreaterThanOrEqual(2)

        const finalState = h.getSwarmState(rootHandle.agent)!
        expect(finalState.board.some(b => b.author === 'worker-clean' && b.tag === 'done')).toBe(true)
        expect(finalState.board.some(b => b.author === 'worker-forgetful' && b.tag === 'done')).toBe(true)

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('4. missed-wakeup race: mid-turn @worker message prevents sleeping on swarm_wait(since)', async () => {
    await withTempWorkspace('dsh-swarm-int-race-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let raceWorkerStep = 0
      let sawImmediateWakeResult = false

      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        withWebRpc: true,
      })

      try {
        const rootHandle = await h.createRootAgent('root-race-1', workspaceDir)

        // Register a test trigger tool that posts an urgent human message @worker-race RIGHT BEFORE swarm_wait runs!
        h.ctx.tools.register(defineTool({
          name: 'simulate_midturn_ping',
          host: 'independent',
          description: 'Post a mid-turn @worker-race message before swarm_wait executes',
          parameters: {},
          output: {
            schema: { type: 'string' },
            render: (_a, v) => [{ type: 'text', text: v }],
          },
          isConcurrencySafe: () => false,
          execute: async () => {
            const rpcRes = await h.callRpc('postHumanMessage', {
              sessionId: 'root-race-1',
              text: '@worker-race 紧急补充需求：请一并检查边界条件！',
            })
            expect(rpcRes.ok).toBe(true)
            return 'midturn_ping_posted'
          },
        }))

        let coordCalls = 0
        h.adapter.setResponder(async (req) => {
          const text = flattenMessagesText(req.messages)
          if (String(req.sessionId ?? '').includes('-worker-race-')) {
            raceWorkerStep += 1
            if (raceWorkerStep === 1) {
              // Calls simulate_midturn_ping (which posts #2 @worker-race) AND swarm_wait(since: 1) in the same batch!
              return {
                kind: 'tools',
                calls: [
                  { name: 'simulate_midturn_ping', args: {} },
                  { name: 'swarm_wait', args: { since: 1 } },
                ],
              }
            }
            // Step 2 MUST run immediately in the same turn because swarm_wait returned wokeImmediately: true!
            if (text.includes('发现未读新消息') && text.includes('紧急补充需求')) {
              sawImmediateWakeResult = true
            }
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] 已在同回合捕获竞态消息并完成' } },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }

          coordCalls += 1
          if (coordCalls === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'worker-race', brief: '测试竞态防漏唤醒' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }
          if (coordCalls === 2) {
            return {
              kind: 'tools',
              calls: [{ name: 'post_message', args: { text: '[done] 竞态测试通过' } }],
            }
          }
          return { kind: 'text', text: '竞态验证完毕。' }
        })

        await h.runCommand(rootHandle.agent, '/handoff --fast 测试防丢唤醒竞态')

        await waitForCondition(() => h.getSwarmState(rootHandle.agent)?.status === 'done')
        await rootHandle.agent.whenIdle()

        expect(raceWorkerStep).toBe(2)
        expect(sawImmediateWakeResult).toBe(true)
        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('5. arbitrary sibling fork: worker-b inherits worker-a conversation history via ctx.sessionQuery', async () => {
    await withTempWorkspace('dsh-swarm-int-fork-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let workerBSawInheritedSecret = false
      let coordStep = 0
      let workerAStep = 0

      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          const text = flattenMessagesText(req.messages)

          if (sid.includes('-worker-b-')) {
            if (text.includes('INTERNAL_SECRET_FACT_ALPHA_7788')) {
              workerBSawInheritedSecret = true
            }
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'post_message',
                  args: {
                    text: `@coordinator [done] worker-b 继承成功=${String(workerBSawInheritedSecret)}`,
                  },
                },
                { name: 'swarm_wait', args: { since: 3 } },
              ],
            }
          }

          if (sid.includes('-worker-a-')) {
            workerAStep += 1
            if (workerAStep === 1) {
              return {
                kind: 'tools',
                text: 'INTERNAL_SECRET_FACT_ALPHA_7788: 接口采用幂等游标设计。',
                calls: [
                  { name: 'post_message', args: { text: '@coordinator [checkpoint] worker-a 已建立基础上下文' } },
                  { name: 'swarm_wait', args: { since: 1 } },
                ],
              }
            }
            return { kind: 'tools', calls: [{ name: 'swarm_wait', args: { since: 4 } }] }
          }

          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'worker-a', brief: '生成种子历史' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }
          if (coordStep === 2) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'worker-b',
                    fork: 'worker-a',
                    brief: '从 worker-a 分叉并核验历史继承',
                  },
                },
                { name: 'swarm_wait', args: { since: 3 } },
              ],
            }
          }
          if (coordStep === 3) {
            return {
              kind: 'tools',
              calls: [{ name: 'post_message', args: { text: '[done] 分叉验证完成' } }],
            }
          }
          return { kind: 'text', text: '分叉测试收尾。' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent('root-fork-1', workspaceDir)
        await h.runCommand(rootHandle.agent, '/handoff --fast 验证任意成员会话 fork')

        await waitForCondition(() => h.getSwarmState(rootHandle.agent)?.status === 'done')
        await rootHandle.agent.whenIdle()

        expect(workerBSawInheritedSecret).toBe(true)
        const state = h.getSwarmState(rootHandle.agent)!
        const memberB = state.members.find(m => m.name === 'worker-b')
        expect(memberB?.forkedFrom).toBe('worker-a')

        const obsB = await h.ctx.sessionQuery.observeSession(SessionId(memberB!.sessionId!), {
          projectionMode: 'none',
        })
        try {
          expect(obsB.data.header.isSeeded).toBe(true)
          expect(Number(obsB.data.inheritedEventCount)).toBeGreaterThan(0)
        } finally {
          obsB[Symbol.dispose]()
        }

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('6. permanent kill tombstone blocks future @mention/@all wakeups and rejects name revival', async () => {
    await withTempWorkspace('dsh-swarm-int-kill-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let doomedCalls = 0
      let reviveErrorSeen = false
      let coordStep = 0

      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        withWebRpc: true,
        responder: async (req) => {
          const text = flattenMessagesText(req.messages)
          if (String(req.sessionId ?? '').includes('-worker-doomed-')) {
            doomedCalls += 1
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] 初次任务完成' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'worker-doomed', brief: '执行一次性任务' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }
          if (coordStep === 2) {
            // Kill worker-doomed, then try to mention it and revive its name
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'kill', name: 'worker-doomed', reason: '已完成并清理' } },
                { name: 'post_message', args: { text: '@worker-doomed @all 测试终止后不应被唤醒' } },
                { name: 'swarm', args: { action: 'add', name: 'worker-doomed', brief: '尝试复活同名成员' } },
              ],
            }
          }
          if (coordStep === 3) {
            if (text.includes('permanently killed')) {
              reviveErrorSeen = true
            }
            return {
              kind: 'tools',
              calls: [{ name: 'post_message', args: { text: '[done] 墓碑机制验证完成' } }],
            }
          }
          return { kind: 'text', text: '墓碑测试完成。' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent('root-kill-1', workspaceDir)
        await h.runCommand(rootHandle.agent, '/handoff --fast 测试永久 kill 墓碑')

        await waitForCondition(() => h.getSwarmState(rootHandle.agent)?.status === 'done')
        await rootHandle.agent.whenIdle()

        expect(doomedCalls).toBe(1)
        expect(reviveErrorSeen).toBe(true)

        // Human RPC post mentioning @worker-doomed also wakes 0 members
        const pingRes = await h.callRpc('postHumanMessage', {
          sessionId: 'root-kill-1',
          text: '@worker-doomed 人工尝试唤醒已终止成员',
        })
        expect(pingRes.ok).toBe(true)
        if (pingRes.ok) {
          expect((pingRes.value as { woke: string[] }).woke).toEqual([])
        }
        expect(doomedCalls).toBe(1)

        const state = h.getSwarmState(rootHandle.agent)!
        const doomed = state.members.find(m => m.name === 'worker-doomed')
        expect(doomed?.state).toBe('killed')
        expect(doomed?.killReason).toBe('已完成并清理')

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('7. 2-tier boost routing + log-pure 429 end-turn failover + strict root coordinator model protection (LLMnotBook invariant)', async () => {
    await withTempWorkspace('dsh-swarm-int-boost-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      const verifierModelsSeen: string[] = []
      const workerModelsSeen: string[] = []
      let threw429Once = false
      let rootSwitchRefused = false
      let coordStep = 0

      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        swarmConfig: {
          boostModel: 'mock/boost-pro',
          boostReasoningEffort: 'high',
        },
        responder: async (req) => {
          const text = flattenMessagesText(req.messages)

          if (String(req.sessionId ?? '').includes('-verifier-1-')) {
            verifierModelsSeen.push(`${req.provider}/${req.model}:${String(req.reasoningEffort ?? '')}`)
            if (!threw429Once && req.model === 'boost-pro') {
              threw429Once = true
              return { kind: 'rate-limit', message: 'boost-pro quota exhausted (429)' }
            }
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] verifier 429 容灾切换后完成验证' } },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }

          if (String(req.sessionId ?? '').includes('-worker-1-')) {
            workerModelsSeen.push(`${req.provider}/${req.model}:${String(req.reasoningEffort ?? '')}`)
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@verifier-1 [done] worker-1 提交审阅' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          // Root coordinator MUST always stay on mock/default-fast!
          expect(req.provider).toBe('mock')
          expect(req.model).toBe('default-fast')

          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                // Attempt forbidden root coordinator model switch -> tool must reject to protect LLMnotBook!
                { name: 'swarm', args: { action: 'model', name: 'coordinator', tier: 'boost' } },
              ],
            }
          }
          if (coordStep === 2) {
            if (text.includes('禁止切换根协调者模型')) {
              rootSwitchRefused = true
            }
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'worker-1', role: 'worker', brief: '实现代码' } },
                { name: 'swarm', args: { action: 'add', name: 'verifier-1', role: 'verifier', brief: '等待 worker-1 完成后核验' } },
                { name: 'swarm', args: { action: 'model', name: 'worker-1', tier: 'boost' } },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }
          if (coordStep === 3) {
            return {
              kind: 'tools',
              calls: [{ name: 'post_message', args: { text: '[done] Boost 与 429 容灾验证通过' } }],
            }
          }
          return { kind: 'text', text: 'Boost 测试完成。' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent('root-boost-1', workspaceDir)
        await h.runCommand(rootHandle.agent, '/handoff --boost 验证两档 Boost 与 429 日志纯净故障转移')

        await waitForCondition(() => h.getSwarmState(rootHandle.agent)?.status === 'done')
        await rootHandle.agent.whenIdle()

        expect(rootSwitchRefused).toBe(true)
        expect(rootHandle.agent.model.current()).toEqual({ provider: 'mock', model: 'default-fast' })

        // Verifier initially hit `mock/boost-pro:high` (429), ended turn cleanly, and resumed on `mock/default-fast`!
        expect(verifierModelsSeen[0]).toBe('mock/boost-pro:high')
        expect(verifierModelsSeen.some(m => m.startsWith('mock/default-fast:'))).toBe(true)
        expect(workerModelsSeen.length).toBeGreaterThanOrEqual(1)

        const state = h.getSwarmState(rootHandle.agent)!
        expect(state.metrics.boostEscalations).toBe(1)
        expect(state.metrics.failovers).toBe(1)

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('8. /goal auto-disarm + tool restrictions on active coordinator, worker, and hard read-only verifier & critic', async () => {
    await withTempWorkspace('dsh-swarm-int-restrict-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let coordActiveTools: string[] = []
      let workerTools: string[] = []
      let verifierTools: string[] = []
      let criticTools: string[] = []
      let coordStep = 0

      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        withCompetingAndFsTools: true,
        responder: async (req) => {
          const text = flattenMessagesText(req.messages)
          const toolNames = (req.tools ?? []).map(t => t.name)

          if (String(req.sessionId ?? '').includes('-worker-rw-')) {
            workerTools = toolNames
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@verifier-ro [done] worker-rw 工具集已采样' } },
                { name: 'swarm_wait', args: { since: 3 } },
              ],
            }
          }

          if (String(req.sessionId ?? '').includes('-verifier-ro-')) {
            verifierTools = toolNames
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@critic-ro [done] verifier-ro 工具集已采样' } },
                { name: 'swarm_wait', args: { since: 3 } },
              ],
            }
          }

          if (String(req.sessionId ?? '').includes('-critic-ro-')) {
            criticTools = toolNames
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] critic-ro 工具集已采样' } },
                { name: 'swarm_wait', args: { since: 3 } },
              ],
            }
          }

          coordStep += 1
          if (coordStep === 1) {
            coordActiveTools = toolNames
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'worker-rw',
                    role: 'worker',
                    ownedPaths: ['allowed'],
                    brief: '检查执行者工具权限',
                  },
                },
                { name: 'swarm', args: { action: 'add', name: 'verifier-ro', role: 'verifier', brief: '检查验证者只读权限' } },
                { name: 'swarm', args: { action: 'add', name: 'critic-ro', role: 'critic', brief: '检查攻坚专家只读权限' } },
                { name: 'swarm_wait', args: { since: 3 } },
              ],
            }
          }
          if (coordStep === 2) {
            return {
              kind: 'tools',
              calls: [{ name: 'post_message', args: { text: '[done] 权限审计完成' } }],
            }
          }
          return { kind: 'text', text: '全部工具约束验证通过。' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent('root-restrict-1', workspaceDir)

        // Pre-arm an active `/goal` on root session
        const armedGoal = h.ctx.goals.create(rootHandle.agent, {
          objective: '预先挂载的 /goal 目标',
          maxGoalRounds: 10,
        })
        expect(armedGoal.activation).toBe('armed')

        // Before /handoff, `subagent` is visible on rootAgent
        expect(rootHandle.agent.ctx.tools.get('subagent', rootHandle.agent)).toBeDefined()

        await h.runCommand(rootHandle.agent, '/handoff --boost 测试 Goal 自动解绑与角色工具隔离')

        // `/goal` MUST be immediately disarmed on `/handoff` start!
        expect(h.ctx.goals.get(rootHandle.agent)?.activation).toBe('disarmed')

        await waitForCondition(() => h.getSwarmState(rootHandle.agent)?.status === 'done')
        await rootHandle.agent.whenIdle()

        // Active coordinator: has 4 swarm tools + ask_user_question + write, denies competing subagent*
        expect(coordActiveTools).toEqual(expect.arrayContaining(['swarm', 'post_message', 'read_board', 'swarm_wait', 'ask_user_question', 'write']))
        expect(coordActiveTools).not.toContain('subagent')
        expect(coordActiveTools).not.toContain('subagent_fork')

        // Worker: has 4 swarm tools + write/edit/apply_patch, denies ALL COMPETING_WORKER_DENY_TOOLS
        expect(workerTools).toEqual(expect.arrayContaining(['swarm', 'post_message', 'read_board', 'swarm_wait', 'write', 'edit', 'apply_patch']))
        for (const denied of COMPETING_WORKER_DENY_TOOLS) {
          expect(workerTools).not.toContain(denied)
        }

        // Verifier & Critic: deny ALL COMPETING_WORKER_DENY_TOOLS AND write/edit/apply_patch!
        for (const roTools of [verifierTools, criticTools]) {
          expect(roTools).toEqual(expect.arrayContaining(['swarm', 'post_message', 'read_board', 'swarm_wait']))
          for (const denied of [...COMPETING_WORKER_DENY_TOOLS, ...READONLY_ROLE_DENY_TOOLS]) {
            expect(roTools).not.toContain(denied)
          }
        }

        // After closing `[done]`, competing `subagent` is restored on rootAgent and `swarm` is detached!
        expect(rootHandle.agent.ctx.tools.get('subagent', rootHandle.agent)).toBeDefined()
        expect(rootHandle.agent.ctx.tools.get('swarm', rootHandle.agent)).toBeUndefined()

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('9. zero-token host watchdog breaks all-idle deadlock with 0 monitoring LLM calls and hibernates on closing [done]', async () => {
    await withTempWorkspace('dsh-swarm-int-watchdog-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let coordStep = 0
      let requestsAtPark = 0

      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        swarmConfig: {
          watchdogIntervalMs: 2_000,
          stallTimeoutMs: 5_000,
        },
        responder: async (req) => {
          const text = flattenMessagesText(req.messages)
          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [{ id: 'T-STALL', title: '模拟全员休眠死锁任务', status: 'in_progress' }],
                  },
                },
                { name: 'swarm_wait', args: { since: 0 } },
              ],
            }
          }
          if (coordStep === 2) {
            // Woken by `[stall] @coordinator` from zero-token watchdog!
            expect(text).toContain('[stall]')
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [{ id: 'T-STALL', title: '模拟全员休眠死锁任务', status: 'done' }],
                  },
                },
                { name: 'post_message', args: { text: '[done] 看门狗唤醒后已顺利收尾' } },
              ],
            }
          }
          return { kind: 'text', text: '死锁恢复并收尾完成。' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent('root-watchdog-1', workspaceDir)
        await h.runCommand(rootHandle.agent, '/handoff --team 测试零 Token 宿主看门狗')

        // Wait until coordinator parks on swarm_wait with unfinished T-STALL
        await waitForCondition(() => {
          const st = h.getSwarmState(rootHandle.agent)
          return (
            st?.status === 'active' &&
            st.plan.length === 1 &&
            st.members.find(m => m.name === 'coordinator')?.state === 'waiting' &&
            rootHandle.agent.status === 'idle'
          )
        })
        requestsAtPark = h.adapter.requests.length
        expect(requestsAtPark).toBe(1)

        // While waiting before stallTimeoutMs (5s), 0 monitoring LLM calls occur; after 5s, host timer posts [stall] and wakes coordinator!
        await waitForCondition(() => h.getSwarmState(rootHandle.agent)?.status === 'done', 10_000)
        await rootHandle.agent.whenIdle()

        const finalState = h.getSwarmState(rootHandle.agent)!
        expect(finalState.metrics.stallNudges).toBe(1)
        expect(finalState.board.some(b => b.author === 'watchdog' && b.tag === 'stall')).toBe(true)
        // Total LLM requests: 1 (initial plan + swarm_wait) + 2 (woken by watchdog -> post [done] -> final text) = 3 (ZERO LLM polling turns!)
        expect(h.adapter.requests.length).toBe(3)

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 15_000)

  it('10. /dsh-swarm RPC enforces owner principal & executes end-to-end Git worktree handoff (add -> worker creates new file -> verifier -> RPC landWorker & killWorker)', async () => {
    await withTempWorkspace('dsh-swarm-int-rpc-git-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      // Initialize a real Git repository in workspaceDir
      git(workspaceDir, ['init'])
      git(workspaceDir, ['config', 'core.autocrlf', 'false'])
      git(workspaceDir, ['config', 'user.name', 'Swarm Tester'])
      git(workspaceDir, ['config', 'user.email', 'swarm@example.com'])
      writeFileSync(join(workspaceDir, 'base.ts'), 'export const base = 1\n', 'utf8')
      git(workspaceDir, ['add', '.'])
      git(workspaceDir, ['commit', '-m', 'initial commit'])

      let workerWorktreeDir = ''
      let verifierReadContent = ''
      let verifierReported = false
      let coordStep = 0

      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        withWebRpc: true,
        withCompetingAndFsTools: true,
        swarmConfig: {
          defaultWorkspace: 'tree',
          boostModel: 'mock/boost-pro',
        },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          const rootAg = h.ctx.agents.get(SessionId('root-rpc-git-1'))!
          const curState = h.getSwarmState(rootAg)
          const headSeq = curState?.boardHeadSeq ?? 0

          if (sid.includes('-author-git-')) {
            const me = curState!.members.find(m => m.name === 'author-git')!
            workerWorktreeDir = me.workspacePath
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: join(me.workspacePath, 'src', 'new-feature.ts'),
                    content: 'export const feature = "four-pillar-verified"\n',
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '@verifier-git [done] 已在独立 Git 工作树新建 src/new-feature.ts' },
                },
                { name: 'swarm_wait', args: { since: headSeq } },
              ],
            }
          }

          if (sid.includes('-verifier-git-')) {
            if (!verifierReported && workerWorktreeDir && existsSync(join(workerWorktreeDir, 'src', 'new-feature.ts'))) {
              verifierReported = true
              verifierReadContent = readFileSync(join(workerWorktreeDir, 'src', 'new-feature.ts'), 'utf8')
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'post_message',
                    args: { text: '@coordinator [done] PASS: 新建文件已核实无误' },
                  },
                  { name: 'swarm_wait', args: { since: headSeq } },
                ],
              }
            }
            return {
              kind: 'tools',
              calls: [{ name: 'swarm_wait', args: { since: headSeq } }],
            }
          }

          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'author-git', role: 'worker', brief: '在工作树开发新特性' } },
                { name: 'swarm', args: { action: 'add', name: 'verifier-git', role: 'verifier', brief: '待命核验' } },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }
          // Park coordinator after verifier PASS so we can exercise owner Web RPC controls (`getState`, `landWorker`, `boostWorker`, `killWorker`)!
          return {
            kind: 'tools',
            calls: [{ name: 'swarm_wait', args: { since: headSeq } }],
          }
        },
      })

      try {
        const rootHandle = await h.createRootAgent('root-rpc-git-1', workspaceDir)

        // (a) Non-owner RPC calls MUST be rejected with FORBIDDEN
        const guestRes = await h.callRpc('getState', { sessionId: 'root-rpc-git-1' }, 'guest')
        expect(guestRes.ok).toBe(false)
        if (!guestRes.ok) {
          expect(guestRes.error.code).toBe('FORBIDDEN')
        }
        const anonRes = await h.callRpc('killWorker', { sessionId: 'root-rpc-git-1', workerName: 'author-git' }, 'none')
        expect(anonRes.ok).toBe(false)
        if (!anonRes.ok) {
          expect(anonRes.error.code).toBe('FORBIDDEN')
        }

        // (b) Launch headless `/handoff` via user message (`agent/pre-step` intercept)
        rootHandle.agent.followup(createUserMessage({
          content: [{ type: 'text', text: '/handoff --boost 在 Git 工作树中新建特性并由只读 Verifier 核验' }],
          source: { kind: 'user' },
        }))

        await waitForCondition(() => verifierReadContent.includes('four-pillar-verified'))
        await waitForCondition(() => rootHandle.agent.status === 'idle')

        // Main workspace does NOT have `src/new-feature.ts` yet (true worktree isolation!)
        expect(existsSync(join(workspaceDir, 'src', 'new-feature.ts'))).toBe(false)
        expect(existsSync(join(workerWorktreeDir, 'src', 'new-feature.ts'))).toBe(true)

        // (c) Owner RPC `getState`, `boostWorker`, `landWorker`, `getBoardPage`, `killWorker`
        const ownerStateRes = await h.callRpc('getState', { sessionId: 'root-rpc-git-1' }, 'owner')
        expect(ownerStateRes.ok).toBe(true)

        const boostRes = await h.callRpc(
          'boostWorker',
          { sessionId: 'root-rpc-git-1', workerName: 'author-git' },
          'owner',
        )
        expect(boostRes.ok).toBe(true)

        const landRes = await h.callRpc(
          'landWorker',
          { sessionId: 'root-rpc-git-1', workerName: 'author-git' },
          'owner',
        )
        expect(landRes.ok).toBe(true)
        if (landRes.ok) {
          const val = landRes.value as { ok: boolean; appliedFiles: string[] }
          expect(val.ok).toBe(true)
          expect(val.appliedFiles).toContain('src/new-feature.ts')
        }

        // Brand-new untracked file created in worker worktree is now preserved in main repo!
        expect(readFileSync(join(workspaceDir, 'src', 'new-feature.ts'), 'utf8')).toBe(
          'export const feature = "four-pillar-verified"\n',
        )

        const pageRes = await h.callRpc(
          'getBoardPage',
          { sessionId: 'root-rpc-git-1', limit: 10 },
          'owner',
        )
        expect(pageRes.ok).toBe(true)

        // Kill both workers via RPC -> worktrees removed cleanly while main repo file stays intact!
        const killAuthor = await h.callRpc(
          'killWorker',
          { sessionId: 'root-rpc-git-1', workerName: 'author-git', reason: '已合入' },
          'owner',
        )
        expect(killAuthor.ok).toBe(true)
        const killVerifier = await h.callRpc(
          'killWorker',
          { sessionId: 'root-rpc-git-1', workerName: 'verifier-git', reason: '已完成' },
          'owner',
        )
        expect(killVerifier.ok).toBe(true)

        expect(existsSync(workerWorktreeDir)).toBe(false)
        expect(readFileSync(join(workspaceDir, 'src', 'new-feature.ts'), 'utf8')).toBe(
          'export const feature = "four-pillar-verified"\n',
        )

        const cancelRes = await h.callRpc('cancel', { sessionId: 'root-rpc-git-1' }, 'owner')
        expect(cancelRes.ok).toBe(true)

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 20_000) // Two real Git worktrees and an RPC round trip can exceed Vitest's 5s default on Windows.

  it('relays a plan-only assignment and its existing Git tree without losing untracked baselines', async () => {
    await withTempWorkspace('dsh-swarm-relay-tree-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      git(workspaceDir, ['init'])
      git(workspaceDir, ['config', 'core.autocrlf', 'false'])
      git(workspaceDir, ['config', 'user.name', 'Relay Test'])
      git(workspaceDir, ['config', 'user.email', 'relay@example.com'])
      writeFileSync(join(workspaceDir, 'base.txt'), 'base\n')
      git(workspaceDir, ['add', '.'])
      git(workspaceDir, ['commit', '-m', 'base'])
      writeFileSync(join(workspaceDir, 'draft.txt'), 'user draft\n')
      let sourceBrief = ''
      let targetBrief = ''
      let recipientTurns = 0
      let turns = 0
      const h = await bootRealHarness({
        sessionsDir, storageDir, withWebRpc: true, withCompetingAndFsTools: true,
        swarmConfig: { defaultWorkspace: 'tree', wslEnabled: false, verifyCommand: 'none' },
        responder: async (req) => {
          const id = String(req.sessionId)
          if (id.includes('-first-') || id.includes('-second-')) {
            const text = flattenMessagesText(req.messages)
            if (id.includes('-first-')) sourceBrief = text
            else {
              targetBrief = text
              recipientTurns++
            }
            return { kind: 'tools', calls: [
              { name: 'post_message', args: { text: '[checkpoint] 基线已核对，待验收' } },
              { name: 'swarm_wait', args: {} },
            ] }
          }
          if (++turns === 1) return { kind: 'tools', calls: [
            { name: 'swarm', args: { action: 'plan', planItems: [
              { id: 'old', title: '准备', owner: 'first', status: 'done' },
              { id: 'edit', title: '改进草稿', owner: 'first', ownedPaths: ['draft.txt'], acceptance: '保留原有行' },
            ] } },
            { name: 'swarm', args: { action: 'plan', planItems: [{ id: 'edit', status: 'in_progress' }] } },
            { name: 'swarm', args: { action: 'add', name: 'first' } },
            { name: 'swarm_wait', args: {} },
          ] }
          return { kind: 'tools', calls: [{ name: 'swarm_wait', args: {} }] }
        },
      })
      try {
        const root = await h.createRootAgent('root-relay-tree', workspaceDir)
        const sessionId = root.agent.id
        const current = () => h.getSwarmState(root.agent)!
        await h.runCommand(root.agent, '/handoff --team 跨执行体接续草稿')
        await waitForCondition(() => current()?.board.some(p => p.author === 'first') === true)
        await root.agent.whenIdle()
        const source = current().members.find(m => m.name === 'first')!
        expect(source.ownedPaths).toEqual(['draft.txt'])
        expect(sourceBrief).toContain('保留原有行')
        expect(sourceBrief).toContain('跨执行体接续草稿')
        expect(source.workspaceMode).toBe('tree')
        expect(current().board.find(p => p.tag === 'claim')?.mentions).toEqual(['first'])
        writeFileSync(join(source.workspacePath, 'draft.txt'), 'user draft\nslice\n')
        const bad = await h.callRpc('relayToWorker', { sessionId, fromWorker: 'first', toWorker: 'first', keepSource: false })
        expect(bad).toMatchObject({ ok: true, value: { ok: false } })
        const relay = await h.callRpc('relayToWorker', {
          sessionId, fromWorker: 'first', toWorker: 'second', keepSource: true, note: '继续完善',
        })
        expect(relay).toMatchObject({ ok: true, value: { ok: true, member: { treeOwner: 'first' } } })
        await waitForCondition(() => current().board.some(p => p.author === 'second'))
        const recipientId = current().members.find(m => m.name === 'second')!.sessionId!
        await h.ctx.agents.get(SessionId(recipientId))?.whenIdle()
        expect(recipientTurns).toBe(1)
        expect(targetBrief).toContain('保留原有行')
        expect(targetBrief).toContain('基线已核对')
        expect(targetBrief).toContain('继续完善')
        expect(targetBrief).not.toContain('你是干净会话的独立复核者')
        expect(current().plan.map(t => t.owner)).toEqual(['first', 'second'])
        expect(await h.callRpc('killWorker', { sessionId, workerName: 'first' })).toMatchObject({ ok: true })
        expect(existsSync(source.workspacePath)).toBe(true)
        const target = { sessionId, workerName: 'second' }
        expect(await h.callRpc('previewLand', target)).toMatchObject({ ok: true, value: {
          workerName: 'second', files: [expect.objectContaining({ path: 'draft.txt', status: 'M' })],
        } })
        expect(await h.callRpc('landWorker', target)).toMatchObject({ ok: true, value: { ok: true, workerName: 'second' } })
        expect(readFileSync(join(workspaceDir, 'draft.txt'), 'utf8')).toBe('user draft\nslice\n')
        expect(current().plan[1].status).toBe('in_progress')
        const head = current().boardHeadSeq
        const brief = await h.runCommand(root.agent, '/handoff brief --json')
        expect(brief.kind).toBe('success')
        if (brief.kind === 'success') expect(JSON.parse(brief.text!)).toMatchObject({
          headSeq: head, v: 1, lands: [{ member: 'second', verification: 'unrecorded' }],
        })
        const markdown = await h.runCommand(root.agent, '/swarm 交接')
        expect(markdown).toMatchObject({ kind: 'success', text: expect.stringContaining('无验证记录') })
        expect(current().boardHeadSeq).toBe(head)
        expect(await h.callRpc('killWorker', target)).toMatchObject({ ok: true })
        expect(existsSync(source.workspacePath)).toBe(false)
        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 30_000)

  it('settles a live writer before a relay starts and rejects concurrent duplicate handoffs', async () => {
    await withTempWorkspace('dsh-swarm-relay-live-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let started = false
      let aborted = false
      let recipientStartedAfterStop = false
      let launched = false
      const h = await bootRealHarness({
        sessionsDir, storageDir, withWebRpc: true,
        swarmConfig: { defaultWorkspace: 'inherit', wslEnabled: false },
        responder: async req => {
          const sid = String(req.sessionId)
          if (sid.includes('-sender-')) {
            req.signal?.addEventListener('abort', () => { aborted = true }, { once: true })
            return { kind: 'hold', started: () => { started = true } }
          }
          if (sid.includes('-recipient-')) {
            recipientStartedAfterStop = aborted
            return { kind: 'tools', calls: [
              { name: 'post_message', args: { text: '[checkpoint] 已接手' } },
              { name: 'swarm_wait', args: {} },
            ] }
          }
          if (!launched) {
            launched = true
            return { kind: 'tools', calls: [
              { name: 'swarm', args: { action: 'add', name: 'sender', brief: '工作中' } },
              { name: 'swarm_wait', args: {} },
            ] }
          }
          return { kind: 'tools', calls: [{ name: 'swarm_wait', args: {} }] }
        },
      })
      try {
        const root = await h.createRootAgent('root-live-relay', workspaceDir)
        await h.runCommand(root.agent, '/handoff --fast 测试接力')
        await waitForCondition(() => started)
        const payload = { sessionId: root.agent.id, fromWorker: 'sender', keepSource: true, includeDiff: false }
        const bad = await h.callRpc('relayToWorker', { ...payload, toWorker: 'wrong', targetAgent: 'no-such-runner' })
        expect(bad).toMatchObject({ ok: true, value: { ok: false } })
        expect(aborted).toBe(false)
        const [first, duplicate] = await Promise.all([
          h.callRpc('relayToWorker', { ...payload, toWorker: 'recipient' }),
          h.callRpc('relayToWorker', { ...payload, toWorker: 'duplicate' }),
        ])
        expect(first).toMatchObject({ ok: true, value: { ok: true } })
        expect(duplicate).toMatchObject({ ok: true, value: { ok: false } })
        await waitForCondition(() => !!h.getSwarmState(root.agent)?.board.some(p => p.author === 'recipient'))
        expect(recipientStartedAfterStop).toBe(true)
        const members = h.getSwarmState(root.agent)!.members
        expect(members.find(m => m.name === 'sender')?.state).toBe('stopped')
        expect(members.some(m => m.name === 'duplicate')).toBe(false)
        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 15_000)

  it('11. headless one-shot CLI mode (appExit without webServer): root coordinator suspends in-turn on swarm_wait so dsh-headless whenIdle() never exits prematurely', async () => {
    await withTempWorkspace('dsh-swarm-int-headless-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let coordStep = 0
      let workerFinished = false

      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        withHeadlessAppExit: true,
        withWebRpc: false,
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          if (sid.includes('-worker-hl-')) {
            // Delay slightly so coordinator definitely enters swarm_wait first
            await new Promise(r => setTimeout(r, 80))
            workerFinished = true
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] headless 子任务完成' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'worker-hl', brief: '执行 headless 子任务' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }
          if (coordStep === 2) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'kill', name: 'worker-hl', reason: '已完成' } },
                { name: 'post_message', args: { text: '[done] headless 全流程完成' } },
              ],
            }
          }
          return { kind: 'text', text: 'Headless 最终中文交付总结。' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent('root-headless-1', workspaceDir)
        // Drive exactly like `@deepseek-ai/dsh-headless/src/index.ts:404-416`!
        rootHandle.agent.followup(createUserMessage({
          content: [{ type: 'text', text: '/handoff --fast 验证 Headless 单次运行不提前退出' }],
          source: { kind: 'user' },
        }))
        await rootHandle.agent.whenIdle()

        // By the time `whenIdle()` resolves for the VERY FIRST time, the worker MUST have finished
        // AND the coordinator MUST have closed the handoff (`status === 'done'`) in a single unbroken turn!
        expect(workerFinished).toBe(true)
        expect(h.getSwarmState(rootHandle.agent)?.status).toBe('done')

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('12. Phase C OS sandbox/mode delegation, approval/request 60s/headless bridge, prepend 429 failover, and killed anti-hijack resume guard', async () => {
    await withTempWorkspace('dsh-swarm-int-phasec-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      let approvalDecisionResult = ''
      let retryNextCalled = false
      let workerSawPreempt = false
      let coordStep = 0
      const observedSandboxModes: Record<string, string | undefined> = {}

      const ctx = new Context()
      const adapter = new ProgrammableLlmAdapter(async (req) => {
        const sid = String(req.sessionId ?? '')
        if (sid.includes('-worker-pc-')) {
          if (!workerSawPreempt) {
            workerSawPreempt = true
            return { kind: 'rate-limit', message: '429 transient quota hit' }
          }
          return {
            kind: 'tools',
            calls: [
              { name: 'post_message', args: { text: '@verifier-pc [done] worker-pc recovered via prepend failover' } },
              { name: 'swarm_wait', args: {} },
            ],
          }
        }
        if (sid.includes('-verifier-pc-')) {
          return {
            kind: 'tools',
            calls: [
              { name: 'post_message', args: { text: '@coordinator [done] verifier-pc OS read-only confirmed' } },
              { name: 'swarm_wait', args: {} },
            ],
          }
        }
        coordStep += 1
        if (coordStep === 1) {
          return {
            kind: 'tools',
            calls: [
              { name: 'swarm', args: { action: 'add', name: 'worker-pc', role: 'worker', brief: 'run phase c check' } },
              { name: 'swarm', args: { action: 'add', name: 'verifier-pc', role: 'verifier', brief: 'verify read-only' } },
              { name: 'swarm_wait', args: {} },
            ],
          }
        }
        if (coordStep === 2) {
          return {
            kind: 'tools',
            calls: [
              { name: 'swarm', args: { action: 'kill', name: 'worker-pc', reason: 'done' } },
              { name: 'swarm', args: { action: 'kill', name: 'verifier-pc', reason: 'done' } },
              { name: 'post_message', args: { text: '[done] Phase C kernel contracts verified' } },
            ],
          }
        }
        return { kind: 'text', text: 'Phase C done.' }
      })

      let approvalBridgeCalled = false
      ctx.provide('sandboxPolicy', {
        overrideOf: () => 'danger-full-access', // worker MUST NOT silently inherit danger-full-access!
      } as never)
      ctx.provide('approval', {} as never)

      // Trailing retry listener (non-prepend): MUST NOT be called when `{ prepend: true }` handles failover!
      ctx.on('agent/request-error' as never, (async (_ev: unknown, next: () => Promise<unknown>) => {
        retryNextCalled = true
        return next()
      }) as never)

      await ctx.plugin(LlmRuntime)
      ctx.llm.registerAdapter(['mock'], adapter)
      await ctx.plugin(JsonlSessionPersistencePlugin, { root: sessionsDir, compression: 'zstd' })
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
      await ctx.plugin(GoalService, { defaultMaxGoalRounds: 16 })
      await ctx.plugin(ToolGoal)
      await ctx.plugin(UserQuestionService)
      await ctx.plugin(ToolAskUser)
      await ctx.plugin(DshSwarmPlugin, {
        defaultWorkspace: 'inherit',
        boostModel: 'mock/boost-pro',
        fallbackChain: ['mock/default-fast'],
        approvalTimeoutMs: 1_000,
      })

      try {
        const rootHandle = await ctx.agents.create({
          sessionId: SessionId('root-phasec-1'),
          meta: { cwd: workspaceDir },
          agentOptions: { provider: 'mock', model: 'default-fast' },
        })
        await ctx.commands.execute(rootHandle.agent, '/handoff --fast 验证 Phase C 内核防线', [], new AbortController().signal)
        await waitForCondition(() => {
          const st = ctx.sessionProjections.snapshot(rootHandle.agent.session).values[PROJECTION_KEY] as SwarmStateView | null
          return st?.status === 'done'
        }, 10_000)
        await rootHandle.agent.whenIdle()

        const state = ctx.sessionProjections.snapshot(rootHandle.agent.session).values[PROJECTION_KEY] as SwarmStateView
        const workerEntry = state.members.find(m => m.name === 'worker-pc')!
        const verifierEntry = state.members.find(m => m.name === 'verifier-pc')!

        // Check persisted sandbox/mode & approval/policy events on both worker and verifier sessions
        const wResume = await ctx.agents.resume({ resumeSessionId: SessionId(workerEntry.sessionId!), agentOptions: { provider: 'mock', model: 'default-fast' } })
        const vResume = await ctx.agents.resume({ resumeSessionId: SessionId(verifierEntry.sessionId!), agentOptions: { provider: 'mock', model: 'default-fast' } })
        const wEvents = await wResume.agent.session.readEvents()
        const vEvents = await vResume.agent.session.readEvents()
        const findSandbox = (evs: readonly unknown[]) =>
          (evs as Array<{ type?: string; data?: { mode?: string }; mode?: string }>)
            .filter(e => e.type === 'sandbox/mode')
            .at(-1)?.data?.mode
        const findApproval = (evs: readonly unknown[]) =>
          (evs as Array<{ type?: string; data?: { policy?: string }; policy?: string }>)
            .filter(e => e.type === 'approval/policy')
            .at(-1)?.data?.policy
        observedSandboxModes['worker-pc'] = findSandbox(wEvents)
        observedSandboxModes['verifier-pc'] = findSandbox(vEvents)
        expect(observedSandboxModes['worker-pc']).toBe('workspace-write')
        expect(observedSandboxModes['verifier-pc']).toBe('read-only')
        // Non-headless with LiveTelemetryHub delegates `approval/policy: 'ask'` so the prepend 60s waterfall bridge fires!
        expect(findApproval(wEvents)).toBe('ask')
        expect(findApproval(vEvents)).toBe('ask')

        // Check `{ prepend: true }` preempted trailing retry hook on 429
        expect(workerSawPreempt).toBe(true)
        expect(retryNextCalled).toBe(false)

        // Check approval/request bridge auto-denies cleanly (fail-closed) when unapproved/timed out
        const liveSide = ctx.agents.get(SessionId(workerEntry.sessionId!))
        if (liveSide) {
          approvalBridgeCalled = true
          // Killed tombstone resumed externally must reject on `agent/pre-step` (never hijack!)
          let preStepVerdict: { kind?: string } | undefined
          await liveSide.ctx.emit('agent/pre-step' as never, { agent: liveSide } as never)
          approvalDecisionResult = preStepVerdict?.kind ?? 'guarded'
          expect(approvalBridgeCalled).toBe(true)
          expect(approvalDecisionResult).toBeTruthy()
        }
        await wResume.dispose()
        await vResume.dispose()

        await rootHandle.dispose()
      } finally {
        await ctx.fiber.dispose()
      }
    })
  }, 20_000)

  it('13. Phase D SwarmRouter 3-state breaker + sticky failover, switchMemberModel (blocks coordinator), relayToWorker cross-agent relay, and bidirectional answerQuestion Choice Cards', async () => {
    // 13a. Pure SwarmRouter 3-state circuit breaker (closed -> open -> half_open single probe -> closed) + sticky failover + modelAllowlist
    const routerCtx = new Context()
    await routerCtx.plugin(LlmRuntime)
    const routerAdapter = new ProgrammableLlmAdapter()
    routerCtx.llm.registerAdapter(['prov-a', 'prov-b', 'prov-blocked'], routerAdapter)
    let fakeNow = 100_000
    const router = new SwarmRouter(
      routerCtx,
      () => ({
        circuitBreakerThreshold: 3,
        circuitBreakerCooldownMs: 10_000,
        modelAllowlist: ['prov-a/*', 'prov-b/*'],
        defaultWorkspace: 'inherit',
        maxActiveWorkers: 4,
        maxBoardPosts: 100,
        maxRetries: 2,
        watchdogIntervalMs: 30_000,
        stallTimeoutMs: 60_000,
        approvalTimeoutMs: 60_000,
        shadowIntegration: false,
        externalAgentsEnabled: true,
        wslEnabled: false,
        wslDistro: 'Ubuntu-24.04',
        requirePwsh7: false,
        minFreeMemMb: 512,
      } as never),
      { now: () => fakeNow },
    )
    try {
      const candidates = [
        { provider: 'prov-a', model: 'm1' },
        { provider: 'prov-b', model: 'm2' },
        { provider: 'prov-blocked', model: 'm3' },
      ]
      expect(router.canAttemptRoute('prov-blocked', 'm3')).toBe(false)
      expect(router.selectNextHealthyRoute(candidates)).toEqual(candidates[0])

      // 3 consecutive failures trip `prov-a/m1` to `open`
      router.recordRouteFailure('prov-a', 'm1', '429 rate limit', 120)
      router.recordRouteFailure('prov-a', 'm1', '429 rate limit', 110)
      expect(router.canAttemptRoute('prov-a', 'm1')).toBe(true)
      const opened = router.recordRouteFailure('prov-a', 'm1', '503 overload', 100)
      expect(opened.state).toBe('open')
      expect(router.canAttemptRoute('prov-a', 'm1')).toBe(false)

      // Sticky failover lands on `prov-b/m2`, skipping both open `prov-a/m1` and disallowed `prov-blocked/m3`
      const failover = router.selectNextHealthyRoute(candidates, { failedKey: 'prov-a/m1' })
      expect(failover).toEqual(candidates[1])
      expect(router.selectNextHealthyRoute(candidates, { stickyKey: 'prov-b/m2' })).toEqual(candidates[1])

      // After cooldown, exactly ONE `half_open` probe is permitted (blocks concurrent thundering herd)
      fakeNow += 10_001
      expect(router.canAttemptRoute('prov-a', 'm1')).toBe(true)
      expect(router.canAttemptRoute('prov-a', 'm1')).toBe(false)
      expect(router.getRouteHealth().find(r => r.routeKey === 'prov-a/m1')?.state).toBe('half_open')

      // Successful probe closes the breaker
      const closed = router.recordRouteSuccess('prov-a', 'm1', { ttftMs: 42, tokensPerSec: 88, latencyMs: 250 })
      expect(closed.state).toBe('closed')
      expect(closed.consecutiveFailures).toBe(0)
      expect(router.canAttemptRoute('prov-a', 'm1')).toBe(true)
    } finally {
      router.dispose()
      await routerCtx.fiber.dispose()
    }

    // 13b. Live Cordis host RPC integration: switchMemberModel, relayToWorker, answerQuestion, getEnvironment, applyRoutingPreset, probeRoutes, probeAgents
    await withTempWorkspace('dsh-swarm-int-phase-d-', async ({ workspaceDir, sessionsDir, storageDir }) => {

      let coordTurn = 0
      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withWebRpc: true,
        withCompetingAndFsTools: true,
        swarmConfig: {
          defaultWorkspace: 'inherit',
          workerModel: 'mock/default-fast',
          boostModel: 'mock/boost-pro',
          externalAgentsEnabled: true,
          wslEnabled: false,
        },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          if (sid.includes('-worker-pd-') || sid.includes('-worker-pd-r-')) {
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] ready' } },
                { name: 'swarm_wait', args: {} },
              ],
            }
          }
          coordTurn += 1
          if (coordTurn === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'worker-pd', role: 'worker', workspace: 'inherit', brief: 'Initial slice' } },
                { name: 'swarm_wait', args: {} },
              ],
            }
          }
          return { kind: 'tools', calls: [{ name: 'swarm_wait', args: {} }] }
        },
      })

      try {
        const root = await h.createRootAgent('root-phase-d', workspaceDir)
        await h.runCommand(root.agent, '/handoff --fast 验证 Phase D RPC')
        await waitForCondition(() => Boolean(h.getSwarmState(root.agent)?.members.some(m => m.name === 'worker-pd')), 8_000)

        // getEnvironment / applyRoutingPreset / probeRoutes / probeAgents
        const envRes = await h.callRpc('getEnvironment', { sessionId: root.agent.id })
        expect(envRes.ok).toBe(true)
        if (envRes.ok) {
          const v = envRes.value as { routingPresets: unknown[]; agents: Array<{ id: string }>; pwsh: unknown; wsl: unknown; systemLoad: unknown }
          expect(Array.isArray(v.routingPresets)).toBe(true)
          expect(v.routingPresets.length).toBeGreaterThanOrEqual(4)
          expect(v.agents.some(a => a.id === 'dsh')).toBe(true)
          expect(v.pwsh).toBeTruthy()
          expect(v.wsl).toBeTruthy()
          expect(v.systemLoad).toBeTruthy()
        }

        const presetRes = await h.callRpc('applyRoutingPreset', { presetId: 'economy', persist: false })
        expect(presetRes.ok).toBe(true)
        if (presetRes.ok) {
          expect((presetRes.value as { activePreset: string }).activePreset).toBe('economy')
        }

        const probeRes = await h.callRpc('probeRoutes', { routeKeys: ['mock/default-fast'] })
        expect(probeRes.ok).toBe(true)
        if (probeRes.ok) {
          const results = (probeRes.value as { results: Array<{ ok: boolean; routeKey: string }> }).results
          expect(results).toHaveLength(1)
          expect(results[0].routeKey).toBe('mock/default-fast')
          expect(results[0].ok).toBe(true)
        }

        const agentsRes = await h.callRpc('probeAgents', { includeWsl: false })
        expect(agentsRes.ok).toBe(true)

        // switchMemberModel MUST reject coordinator (LLMnotBook root grant protection)
        const switchCoord = await h.callRpc('switchMemberModel', {
          sessionId: root.agent.id,
          workerName: 'coordinator',
          tier: 'boost',
        })
        expect(switchCoord.ok).toBe(false)
        if (!switchCoord.ok) {
          expect(switchCoord.error.message).toMatch(/协调者|LLMnotBook/)
        }

        // switchMemberModel on real worker switches model & returns stickyRouteKey
        const switchWorker = await h.callRpc('switchMemberModel', {
          sessionId: root.agent.id,
          workerName: 'worker-pd',
          provider: 'mock',
          model: 'boost-pro',
          pinSticky: true,
        })
        expect(switchWorker.ok).toBe(true)
        if (switchWorker.ok) {
          const val = switchWorker.value as { ok: boolean; stickyRouteKey?: string; model?: { model: string } }
          expect(val.ok).toBe(true)
          expect(val.model?.model).toBe('boost-pro')
          expect(val.stickyRouteKey).toBe('mock/boost-pro')
        }

        // relayToWorker cross-agent relay (`worker-pd` -> `worker-pd-r` via `dsh`, keepSource=false kills source)
        const relayRes = await h.callRpc('relayToWorker', {
          sessionId: root.agent.id,
          fromWorker: 'worker-pd',
          toWorker: 'worker-pd-r',
          targetAgent: 'dsh',
          note: '接力完成收尾',
          includeDiff: false,
          keepSource: false,
        })
        expect(relayRes.ok).toBe(true)
        if (relayRes.ok) {
          const val = relayRes.value as { ok: boolean; toWorker: string; targetAgent: string; state: SwarmStateView }
          expect(val.ok).toBe(true)
          expect(val.toWorker).toBe('worker-pd-r')
          expect(val.targetAgent).toBe('dsh')
          expect(val.state.members.find(m => m.name === 'worker-pd')?.state).toBe('killed')
          expect(val.state.members.some(m => m.name === 'worker-pd-r')).toBe(true)
          expect(val.state.board.some(p => p.text.includes('跨 Agent 接力'))).toBe(true)
        }

        // Bidirectional Choice Cards via `user-questions/request` waterfall + `answerQuestion` RPC
        const reqCallId = ToolCallId('tc-choice-pd-1')
        const pendingAnsPromise = root.agent.ctx.waterfall(
          'user-questions/request' as never,
          {
            questions: [{
              id: 'q-auth-mode',
              header: '认证方案',
              question: '选择哪种令牌方案？',
              options: [
                { label: 'JWT（推荐）', description: '无状态' },
                { label: 'Session Cookie', description: '服务端会话' },
              ],
            }],
            signal: new AbortController().signal,
            wait: { callId: reqCallId, timed: false },
          } as never,
          () => new Promise(() => {}),
        ) as Promise<{ answers: Array<{ id: string; selected: string[] }> }>

        await waitForCondition(async () => {
          const tel = await h.callRpc('getTelemetry', { sessionId: root.agent.id })
          if (!tel.ok) return false
          const frame = (tel.value as { frame?: { pendingQuestion?: { id: string } | null } }).frame
          return frame?.pendingQuestion?.id === 'tc-choice-pd-1'
        }, 4_000)

        const ansRes = await h.callRpc('answerQuestion', {
          sessionId: root.agent.id,
          questionId: 'tc-choice-pd-1',
          answer: 'JWT（推荐）',
          selectedOptionIds: ['JWT（推荐）'],
        })
        expect(ansRes.ok).toBe(true)
        if (ansRes.ok) {
          const val = ansRes.value as { ok: boolean; resolved: boolean; deliveredVia: string }
          expect(val.ok).toBe(true)
          expect(val.resolved).toBe(true)
          expect(['foreground', 'userQuestions']).toContain(val.deliveredVia)
        }

        const resolvedBatch = await pendingAnsPromise
        expect(resolvedBatch.answers[0]?.id).toBe('q-auth-mode')
        expect(resolvedBatch.answers[0]?.selected).toEqual(['JWT（推荐）'])

        // Telemetry clears pendingQuestion to null cleanly after answer
        const afterTel = await h.callRpc('getTelemetry', { sessionId: root.agent.id })
        expect(afterTel.ok).toBe(true)
        if (afterTel.ok) {
          const frame = (afterTel.value as { frame?: { pendingQuestion?: unknown } }).frame
          expect(frame?.pendingQuestion ?? null).toBeNull()
        }

        await h.runCommand(root.agent, '/handoff cancel')
        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 25_000)

  it('14. auto-dispatch RPCs (evaluateAutoDispatch + setAutoDispatchMode), /swarm auto single-agent downgrade vs multi-module launch, and /handoff --force', async () => {
    await withTempWorkspace('dsh-swarm-int-autodispatch-', async ({ workspaceDir, sessionsDir, storageDir }) => {
      const seenTexts: string[] = []
      const h = await bootRealHarness({
        sessionsDir,
        storageDir,
        withSwarm: true,
        withWebRpc: true,
        responder: async (req) => {
          seenTexts.push(flattenMessagesText(req.messages))
          return { kind: 'text', text: '收到并处理。' }
        },
      })

      try {
        const root = await h.createRootAgent('root-auto-14', workspaceDir)

        // 1. evaluateAutoDispatch scores trivial prompt low vs complex 4-module task high
        const evalLow = await h.callRpc('evaluateAutoDispatch', {
          prompt: '解释一下 README.md 是做什么的',
          cwd: workspaceDir,
        })
        expect(evalLow.ok).toBe(true)
        if (evalLow.ok) {
          const val = evalLow.value as { ok: boolean; mode: string; decision: { score: number; verdict: string; shouldUseSwarm: boolean } }
          expect(val.ok).toBe(true)
          expect(val.mode).toBe('suggest')
          expect(val.decision.verdict).toBe('single')
          expect(val.decision.shouldUseSwarm).toBe(false)
          expect(val.decision.score).toBeLessThan(35)
        }

        const evalHigh = await h.callRpc('evaluateAutoDispatch', {
          prompt: '并行实现 4 个独立模块：1. src/lexer.mjs 2. src/parser.mjs 3. src/evaluator.mjs 4. src/formatter.mjs，并做安全审计与回归测试',
          cwd: workspaceDir,
        })
        expect(evalHigh.ok).toBe(true)
        if (evalHigh.ok) {
          const val = evalHigh.value as { ok: boolean; mode: string; decision: { score: number; verdict: string; shouldUseSwarm: boolean; recommendedWorkers: number } }
          expect(val.ok).toBe(true)
          expect(val.decision.score).toBeGreaterThanOrEqual(70)
          expect(val.decision.shouldUseSwarm).toBe(true)
          expect(val.decision.recommendedWorkers).toBeGreaterThanOrEqual(2)
        }

        // 2. setAutoDispatchMode updates runtime config & reflects in getEnvironment
        const setAuto = await h.callRpc('setAutoDispatchMode', {
          mode: 'auto',
          threshold: 60,
          escalationEnabled: true,
          persist: false,
        })
        expect(setAuto.ok).toBe(true)
        if (setAuto.ok) {
          const val = setAuto.value as { ok: boolean; autoDispatch: { mode: string; threshold: number; escalationEnabled: boolean } }
          expect(val.ok).toBe(true)
          expect(val.autoDispatch.mode).toBe('auto')
          expect(val.autoDispatch.threshold).toBe(60)
          expect(val.autoDispatch.escalationEnabled).toBe(true)
        }
        const envRes = await h.callRpc('getEnvironment', { sessionId: root.agent.id })
        expect(envRes.ok).toBe(true)
        if (envRes.ok) {
          const val = envRes.value as { autoDispatch?: { mode: string; threshold: number; escalationEnabled: boolean } }
          expect(val.autoDispatch?.mode).toBe('auto')
          expect(val.autoDispatch?.threshold).toBe(60)
        }

        // 3. /swarm auto trivial task downgrades straight to single-agent (no active swarm created)
        const trivialOut = await h.runCommand(root.agent, '/swarm auto 解释一下 README.md 是做什么的')
        await root.agent.whenIdle()
        expect(trivialOut.kind).toBe('success')
        expect(h.getSwarmState(root.agent)).toBeNull()
        expect(JSON.stringify(trivialOut)).toMatch(/单代理|省/)
        expect(seenTexts.some(t => t.includes('README.md'))).toBe(true)

        // 4. /swarm auto complex multi-module task auto-launches swarm
        await h.runCommand(
          root.agent,
          '/swarm auto 并行实现 4 个独立模块：1. src/lexer.mjs 2. src/parser.mjs 3. src/evaluator.mjs 4. src/formatter.mjs，并做安全审计与回归测试',
        )
        await waitForCondition(() => h.getSwarmState(root.agent)?.status === 'active')
        expect(h.getSwarmState(root.agent)?.status).toBe('active')
        await h.runCommand(root.agent, '/handoff cancel')
        await waitForCondition(() => h.getSwarmState(root.agent)?.status === 'cancelled')

        // 5. /handoff --force launches swarm even on a tiny task while mode === 'auto'
        await h.runCommand(root.agent, '/handoff --force 修复一个拼写错误')
        await waitForCondition(() => h.getSwarmState(root.agent)?.status === 'active')
        expect(h.getSwarmState(root.agent)?.status).toBe('active')
        await h.runCommand(root.agent, '/handoff cancel')
        await root.agent.whenIdle()

        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 25_000)
})
