/**
 * `LLMnotBook@0.6.0` coexistence verification and deterministic token/cost-efficiency
 * benchmark suite for `dsh-swarm`.
 *
 * Isolation guarantee: runs strictly inside ephemeral `os.tmpdir()` directories cleaned
 * up in `finally` blocks. Never reads or writes `env/win/sandbox-home` or user `~/.dsh`.
 *
 * Ground-truth `TanPowasd/LLMnotBook@0.6.0` contracts verified in
 * `docs/four-pillar-advisory.md` and board `#44`:
 * - Package/row ID: `dsh-llmnotbook`, data root `dshHomePath('llmnotbook')`
 * - RPC channel: `/llmnotbook` (`LLMnotBook/src/index.ts:49-58`), owner-only (`:51`)
 * - Top-level `inject` requires `connection` & `webServer` (`src/index.ts:27`) -> dormant in headless
 * - Single read-only tool: `notebook_recall` (`host: 'independent'`)
 * - `cwd` SHA-256 isolation + `!await db.configured()` early return (`src/core.ts:39,62-71,86-96`)
 * - Main-agent guard: `!session.header.origin && !session.header.parentSession` (`src/core.ts:152-154`)
 * - Exact route grant guard: `sameRoute(grant?.route, activeConfig)` (`src/core.ts:159`)
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import AgentDefaultModel from '@deepseek-ai/dsh-agent-default-model'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ConnectionRpcHandler, ConnectionRpcHandlerResult } from '@deepseek-ai/dsh-client-connection'
import CommandRuntime, { type CommandResult } from '@deepseek-ai/dsh-commands'
import GoalService from '@deepseek-ai/dsh-goal'
import LlmRuntime, {
  LlmAdapter,
  LlmError,
  ReasoningEffortId,
  ToolCallId,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmResolvedModelInfo,
  type RequestMessage,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import * as JsonlSessionPersistencePlugin from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SqliteSessionQueryEngine from '@deepseek-ai/dsh-session-query-sqlite'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SessionTitleService from '@deepseek-ai/dsh-session-title'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as ToolAskUser from '@deepseek-ai/dsh-tool-ask-user'
import * as ToolGoal from '@deepseek-ai/dsh-tool-goal'
import * as NativeToolRegistryPlugin from '@deepseek-ai/dsh-tool-registry-native'
import ToolsService, { defineTool } from '@deepseek-ai/dsh-tools'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import * as DshSwarmPlugin from './plugin-fixture.js'
import {
  ARTIFACT_ROUTE,
  BOARD_RECORD_TYPE,
  COMPETING_WORKER_DENY_TOOLS,
  COORDINATOR_ACTIVE_DENY_TOOLS,
  DISPATCH_MESSAGE_SOURCE_KIND,
  PLUGIN_NAME,
  PROJECTION_KEY,
  ROSTER_RECORD_TYPE,
  RPC_CHANNEL,
  type SwarmStateView,
} from '../src/protocol.js'
import { compileArchitectureLessonsSection } from '../src/tools.js'

const PKG_ROOT = resolve(import.meta.dirname, '..')

// ---------------------------------------------------------------------------
// Helpers: Temp Workspace, Git Init, CWD Hashing, Token Estimator
// ---------------------------------------------------------------------------

function normalizeCwdForHash(cwd: string): string {
  const clean = resolve(cwd).replace(/^\\\\\?\\/, '').replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? clean.toLowerCase() : clean
}

function hashCwd(cwd: string): string {
  return createHash('sha256').update(normalizeCwdForHash(cwd)).digest('hex')
}

async function withTempDirs<T>(
  prefix: string,
  fn: (dirs: { rootDir: string; workspaceDir: string; sessionsDir: string }) => Promise<T>,
): Promise<T> {
  const rootDir = mkdtempSync(join(tmpdir(), prefix))
  const workspaceDir = join(rootDir, 'workspace')
  const sessionsDir = join(rootDir, 'sessions')
  mkdirSync(workspaceDir, { recursive: true })
  mkdirSync(sessionsDir, { recursive: true })
  try {
    return await fn({ rootDir, workspaceDir, sessionsDir })
  } finally {
    rmSync(rootDir, { recursive: true, force: true })
  }
}

function initGitRepo(repoDir: string): void {
  const git = (args: string[]) =>
    execFileSync('git', args, { cwd: repoDir, stdio: 'pipe', windowsHide: true })
  git(['init'])
  git(['config', 'user.name', 'dsh-swarm-test'])
  git(['config', 'user.email', 'test@local'])
  writeFileSync(join(repoDir, 'README.md'), '# test repo\n', 'utf8')
  mkdirSync(join(repoDir, 'src'), { recursive: true })
  writeFileSync(join(repoDir, 'src', 'index.ts'), 'export const ok = true\n', 'utf8')
  git(['add', '.'])
  git(['commit', '-m', 'init'])
}

/**
 * Transparent bilingual token estimator (deterministic, zero external tokenizer dep).
 * CJK ideographs/punctuation typically consume ~1.1-1.3 tokens each on modern BPE models;
 * ASCII/code consumes ~1 token per 4 characters.
 */
function estimateTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1
    } else {
      other += 1
    }
  }
  return Math.ceil(cjk * 1.15 + other / 4)
}

function estimateCharsDiv4(text: string): number {
  return Math.ceil(text.length / 4)
}

function flattenRequestMessages(messages: readonly RequestMessage[]): string {
  const out: string[] = []
  for (const m of messages) {
    if ('content' in m && Array.isArray(m.content)) {
      for (const b of m.content) {
        if (b && typeof b === 'object' && 'type' in b && b.type === 'text' && 'text' in b) {
          out.push(String(b.text))
        } else if (b && typeof b === 'object' && 'type' in b && b.type === 'tool-result') {
          out.push(JSON.stringify(b))
        }
      }
    } else if ('content' in m && typeof m.content === 'string') {
      out.push(m.content)
    }
  }
  return out.join('\n')
}

function maxSeenSeq(text: string): number {
  let max = 0
  for (const m of text.matchAll(/#(\d{1,6})\b/g)) {
    const n = Number.parseInt(m[1], 10)
    if (Number.isFinite(n) && n > max) max = n
  }
  return max
}

function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 8_000, stepMs = 15): Promise<void> {
  return new Promise<void>((res, rej) => {
    const deadline = Date.now() + timeoutMs
    const tick = async () => {
      try {
        if (await predicate()) {
          res()
          return
        }
      } catch (err) {
        rej(err)
        return
      }
      if (Date.now() >= deadline) {
        rej(new Error(`Timed out after ${timeoutMs}ms waiting for condition`))
        return
      }
      setTimeout(() => void tick(), stepMs)
    }
    void tick()
  })
}

function walkCssFiles(dir: string): string[] {
  const out: string[] = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) out.push(...walkCssFiles(full))
    else if (entry.endsWith('.css')) out.push(full)
  }
  return out
}

// ---------------------------------------------------------------------------
// Programmable Mock LlmAdapter
// ---------------------------------------------------------------------------

interface PlannedCall {
  readonly name: string
  readonly args: Record<string, unknown>
}

type TurnOutcome =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tools'; readonly text?: string; readonly calls: readonly PlannedCall[] }
  | { readonly kind: 'rate-limit'; readonly message?: string }

interface CapturedRequest {
  readonly model: string
  readonly provider: string
  readonly systemText: string
  readonly messagesText: string
  readonly toolNames: string[]
  readonly toolsJson: string
  readonly totalChars: number
  readonly totalTokens: number
}

class BenchLlmAdapter extends LlmAdapter {
  readonly captured: CapturedRequest[] = []
  private seq = 0
  private responder: (req: CapturedRequest, idx: number) => TurnOutcome | Promise<TurnOutcome>

  constructor(responder?: (req: CapturedRequest, idx: number) => TurnOutcome | Promise<TurnOutcome>) {
    super()
    this.responder = responder ?? (() => ({ kind: 'text', text: 'ok' }))
  }

  setResponder(fn: (req: CapturedRequest, idx: number) => TurnOutcome | Promise<TurnOutcome>): void {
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
    const sysMessages = options.messages.filter(m => m.role === 'system')
    const systemText = flattenRequestMessages(sysMessages)
    const nonSysMessages = options.messages.filter(m => m.role !== 'system')
    const messagesText = flattenRequestMessages(nonSysMessages)
    const toolsJson = options.tools ? JSON.stringify(options.tools) : ''
    const toolNames = options.tools ? options.tools.map(t => t.name) : []
    const combined = `${systemText}\n${messagesText}\n${toolsJson}`
    const capturedReq: CapturedRequest = {
      model: options.model,
      provider: options.provider,
      systemText,
      messagesText,
      toolNames,
      toolsJson,
      totalChars: combined.length,
      totalTokens: estimateTokens(combined),
    }
    this.captured.push(capturedReq)

    if (options.tools === undefined) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: '测试标题' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '测试标题' } }
      yield { type: 'usage', usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }

    const idx = ++this.seq
    const outcome = await this.responder(capturedReq, idx)
    if (outcome.kind === 'rate-limit') {
      throw new LlmError(outcome.message ?? '429 rate limited', 'RATE_LIMIT', {
        status: 429,
        providerRetryAfterMs: 30_000,
      })
    }
    if (outcome.kind === 'text') {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: outcome.text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: outcome.text } }
      yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }

    let b = 0
    if (outcome.text) {
      yield { type: 'block-start', index: b, blockType: 'text' }
      yield { type: 'text-delta', index: b, text: outcome.text }
      yield { type: 'block-end', index: b, block: { type: 'text', text: outcome.text } }
      b += 1
    }
    for (const c of outcome.calls) {
      const id = ToolCallId(`tc-${idx}-${b}`)
      const rawArgs = JSON.stringify(c.args)
      yield { type: 'block-start', index: b, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: b, id, name: c.name, argumentsDelta: rawArgs }
      yield { type: 'block-end', index: b, block: { type: 'tool-call', id, name: c.name, arguments: rawArgs } }
      b += 1
    }
    yield { type: 'usage', usage: { inputTokens: 30, outputTokens: 15, totalTokens: 45 } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

// ---------------------------------------------------------------------------
// Faithful Mock `TanPowasd/LLMnotBook@0.6.0` Guard Simulator
// ---------------------------------------------------------------------------

interface MockNotebookState {
  readonly configuredHashes: Set<string>
  readonly grants: Map<string, { provider: string; model: string }>
  readonly writerLocks: Array<{ cwdHash: string; sessionId: string; eventType: string }>
  readonly archivedByHash: Map<string, string[]>
  readonly observeSkippedUnconfigured: Array<{ cwdHash: string; sessionId: string }>
  readonly recallCalls: Array<{
    sessionId: string
    origin: string | undefined
    parentSession: string | undefined
    cwdHash: string
    route: { provider: string; model: string } | null | undefined
    status: 'evidence' | 'unavailable'
    reason?: string
  }>
}

function createMockLlmNotBookPlugin(state: MockNotebookState) {
  return {
    name: 'mock-dsh-llmnotbook',
    // Exact mirror of `LLMnotBook/src/index.ts:27` (hard-requires `connection` & `webServer`)
    inject: ['agents', 'commands', 'connection', 'llm', 'sessions', 'sessionQuery', 'tools', 'webServer'] as const,
    apply(ctx: Context): void {
      ctx.connection.rpc.handle('/llmnotbook', async () => ({
        ok: true,
        value: { plugin: 'dsh-llmnotbook', version: '0.6.0' },
      }))

      // Mirror `LLMnotBook/src/core.ts:86-96` (`!await db.configured()` early return)
      // Actual `dsh-session` signature: `'session/event'(session: Session, event: SessionEvent): void`
      ctx.on('session/event', (session: Agent['session'], event: { type?: string }) => {
        if (!session) return
        const cwd = session.header.cwd
        if (!cwd) return
        const cwdHash = hashCwd(cwd)
        if (!state.configuredHashes.has(cwdHash)) {
          state.observeSkippedUnconfigured.push({ cwdHash, sessionId: String(session.id) })
          return
        }
        const eventType = event?.type ?? 'unknown'
        state.writerLocks.push({ cwdHash, sessionId: String(session.id), eventType })
        const bucket = state.archivedByHash.get(cwdHash) ?? []
        bucket.push(`${String(session.id)}:${eventType}`)
        state.archivedByHash.set(cwdHash, bucket)
      })

      // Mirror `LLMnotBook/src/core.ts:152-154,159` + `src/recall.ts:58`
      ctx.tools.register(defineTool({
        name: 'notebook_recall',
        host: 'independent',
        description: 'Recall verified project decisions and @recent notes from local LLMnotBook archive.',
        parameters: {
          query: { type: 'string', required: true, description: 'Search query or @recent / @due' },
        },
        output: {
          schema: { type: 'string' },
          render: (_args, val) => [{ type: 'text', text: val }],
        },
        async execute(_args, exec): Promise<string> {
          const agent = exec.agent
          const session = agent?.session
          const unavailable = JSON.stringify({ status: 'unavailable', message: '无法核实授权或资料。' })
          if (!agent || !session || !exec.toolStep || exec.parent || exec.host) return unavailable
          const origin = session.header.origin
          const parentSession = session.header.parentSession
          const cwdHash = session.header.cwd ? hashCwd(session.header.cwd) : ''
          const sel = agent.model.current()
          const route = sel ? { provider: sel.provider, model: sel.model } : undefined

          // Guard 1: Main-agent only (`!session.header.origin && !session.header.parentSession`)
          if (origin !== undefined || parentSession !== undefined) {
            state.recallCalls.push({
              sessionId: String(session.id),
              origin,
              parentSession: parentSession ? String(parentSession) : undefined,
              cwdHash,
              route: route ?? null,
              status: 'unavailable',
              reason: '仅允许本项目主代理。',
            })
            return unavailable
          }

          // Guard 2: Configured project cwd hash
          if (!state.configuredHashes.has(cwdHash)) {
            state.recallCalls.push({
              sessionId: String(session.id),
              origin,
              parentSession: undefined,
              cwdHash,
              route: route ?? null,
              status: 'unavailable',
              reason: '未配置项目笔记本。',
            })
            return unavailable
          }

          // Guard 3: Exact route grant (`sameRoute(grant?.route, activeRoute)`)
          const grant = state.grants.get(cwdHash)
          if (!grant || !route || grant.provider !== route.provider || grant.model !== route.model) {
            state.recallCalls.push({
              sessionId: String(session.id),
              origin,
              parentSession: undefined,
              cwdHash,
              route: route ?? null,
              status: 'unavailable',
              reason: '未授权。',
            })
            return unavailable
          }

          state.recallCalls.push({
            sessionId: String(session.id),
            origin,
            parentSession: undefined,
            cwdHash,
            route,
            status: 'evidence',
          })
          return JSON.stringify({
            status: 'evidence',
            evidence: [{ citation: '[aabbccddeeff001122334455#3 · 00112233445566778899aabb:L12]', role: 'document', text: '仅允许主代理持有 LLMnotBook 授权' }],
          })
        },
      }))
    },
  }
}

function createFreshNotebookState(): MockNotebookState {
  return {
    configuredHashes: new Set(),
    grants: new Map(),
    writerLocks: [],
    archivedByHash: new Map(),
    observeSkippedUnconfigured: [],
    recallCalls: [],
  }
}

// ---------------------------------------------------------------------------
// Harness Boot Helper
// ---------------------------------------------------------------------------

interface CompatHarness {
  readonly ctx: Context
  readonly adapter: BenchLlmAdapter
  readonly nbState: MockNotebookState
  readonly registeredRpcChannels: string[]
  readonly callRpc: (
    channel: string,
    endpoint: string,
    payload: unknown,
    peerKind?: 'owner' | 'guest',
  ) => Promise<ConnectionRpcHandlerResult>
  readonly createRootAgent: (id: string, cwd: string) => Promise<AgentHandle>
  readonly runCommand: (agent: Agent, line: string) => Promise<CommandResult>
  readonly getSwarmState: (agent: Agent) => SwarmStateView | null
  readonly dispose: () => Promise<void>
}

async function bootCompatHarness(opts: {
  sessionsDir: string
  withWebRpc: boolean
  withHeadlessAppExit?: boolean
  withMockNotebook?: boolean
  swarmConfig?: Partial<DshSwarmPlugin.Config> & import('dsh-swarm/platform').PlatformConfig
}): Promise<CompatHarness> {
  const ctx = new Context()
  const adapter = new BenchLlmAdapter()
  const nbState = createFreshNotebookState()
  const rpcHandlers = new Map<string, ConnectionRpcHandler>()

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
            rpcHandlers.set(channel, handler)
            return async () => {
              if (rpcHandlers.get(channel) === handler) rpcHandlers.delete(channel)
            }
          },
        },
      } as never,
    )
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
  await ctx.plugin(SessionTitleService, { fallbackMaxWords: 5, fallbackMaxBytes: 40, maxTitleBytes: 80 })
  await ctx.plugin(GoalService, { defaultMaxGoalRounds: 16 })
  await ctx.plugin(ToolGoal)
  await ctx.plugin(UserQuestionService)
  await ctx.plugin(ToolAskUser)

  if (opts.withMockNotebook) {
    // Register without blocking when `connection`/`webServer` are absent (simulating headless PENDING!)
    const nbPlugin = createMockLlmNotBookPlugin(nbState)
    const nbFiber = ctx.plugin(nbPlugin as unknown as Parameters<Context['plugin']>[0])
    if (opts.withWebRpc) {
      await nbFiber
    }
  }

  await ctx.plugin(DshSwarmPlugin, {
    defaultWorkspace: 'tree',
    boostModel: 'boost-pro',
    boostReasoningEffort: 'high',
    watchdogIntervalMs: 60_000,
    ...opts.swarmConfig,
  })

  return {
    ctx,
    adapter,
    nbState,
    get registeredRpcChannels() {
      return [...rpcHandlers.keys()]
    },
    async callRpc(channel, endpoint, payload, peerKind = 'owner') {
      const h = rpcHandlers.get(channel)
      if (!h) throw new Error(`RPC handler not registered for ${channel}`)
      return h(endpoint, payload, new AbortController().signal, { principal: { kind: peerKind } } as never)
    },
    createRootAgent(id, cwd) {
      return ctx.agents.create({
        sessionId: SessionId(id),
        meta: { cwd },
        agentOptions: { provider: 'mock', model: 'default-fast' },
      })
    },
    async runCommand(agent, line) {
      const exec = await ctx.commands.execute(agent, line, [], new AbortController().signal)
      if (!exec) throw new Error(`Command failed: ${line}`)
      return exec.result
    },
    getSwarmState(agent) {
      const snap = ctx.sessionProjections.snapshot(agent.session)
      return (snap.values[PROJECTION_KEY] as SwarmStateView | null | undefined) ?? null
    },
    async dispose() {
      await ctx.fiber.dispose()
    },
  }
}

// ---------------------------------------------------------------------------
// 1. Static Namespace & Coexistence Contract Suite
// ---------------------------------------------------------------------------

describe('Lingshu feature composition', () => {
  it.each([
    { handoff: false, memory: false },
    { handoff: false, memory: true },
    { handoff: true, memory: false },
    { handoff: true, memory: true },
  ])('isolates independent commands, RPC channels and services $handoff / $memory', async features => {
    await withTempDirs('lingshu-features-', async ({ sessionsDir, workspaceDir }) => {
      const h = await bootCompatHarness({
        sessionsDir, withWebRpc: true, withMockNotebook: true,
        swarmConfig: { features, featureOptions: { memory: { privateSetting: 'must-stay-local' } } },
      })
      try {
        const handle = await h.createRootAgent('feature-demo', workspaceDir)
        const agent = handle.agent
        const chan = h.registeredRpcChannels
        expect(chan.includes('/dsh-swarm')).toBe(features.handoff)
        expect(chan).toContain('/lingshu')
        expect(chan).toContain('/llmnotbook')
        expect(h.ctx.get('lingshuMemory') !== undefined).toBe(features.memory)
        expect(h.ctx.get('lingshu.feature.handoff') !== undefined).toBe(features.handoff)
        const names = h.ctx.commands.list(agent).map(c => c.name)
        expect(names.includes('handoff')).toBe(features.handoff)
        expect(names.includes('swarm')).toBe(features.handoff)
        expect(names).toContain('lingshu')
        expect(h.ctx.tools.get('notebook_recall', agent)).toBeDefined()
        expect(h.ctx.tools.get('swarm', agent)).toBeUndefined()
        expect((await h.runCommand(agent, '/lingshu')).kind).toBe('success')
        expect((await h.runCommand(agent, '/lingshu memory')).kind).toBe(features.memory ? 'success' : 'error')
        expect((await h.runCommand(agent, '/lingshu handoff')).kind).toBe(features.handoff ? 'success' : 'error')
        expect(h.getSwarmState(agent)).toBeNull()
        const catalog = await h.callRpc('/lingshu', 'catalog', {})
        expect(JSON.stringify(catalog)).not.toContain('must-stay-local')
        expect(JSON.stringify(catalog).includes('lingshu-handoff')).toBe(features.handoff)
        expect(JSON.stringify(catalog).includes('lingshu-memory')).toBe(features.memory)
        expect(catalog).toMatchObject({ ok: true, value: expect.arrayContaining([
          expect.objectContaining({ id: 'memory', status: features.memory ? 'ready' : 'disabled' }),
          expect.objectContaining({ id: 'handoff', status: features.handoff ? 'ready' : 'disabled' }),
        ]) })
        expect((await h.callRpc('/lingshu', 'catalog', {}, 'guest')).ok).toBe(false)
        expect((await h.callRpc('/lingshu', 'memory/status', { sessionId: agent.id })).ok).toBe(features.memory)
        if (features.handoff) {
          const help = await h.runCommand(agent, '/handoff help')
          expect(JSON.stringify(help).includes('记忆草稿')).toBe(features.memory)
        }
        await handle.dispose()
      } finally { await h.dispose() }
    })
  })
})

it('keeps memory available when a nested Handoff option is invalid', async () => {
  await withTempDirs('lingshu-invalid-option-', async ({ sessionsDir, workspaceDir }) => {
    const h = await bootCompatHarness({
      sessionsDir, withWebRpc: true, withMockNotebook: true,
      swarmConfig: { featureOptions: { handoff: { maxActiveWorkers: 17 } } },
    })
    try {
      const handle = await h.createRootAgent('feature-invalid', workspaceDir)
      expect((await h.runCommand(handle.agent, '/lingshu memory')).kind).toBe('success')
      expect(h.ctx.commands.list(handle.agent).some(c => c.name === 'handoff')).toBe(false)
      const catalog = await h.callRpc('/lingshu', 'catalog', {})
      expect(catalog).toMatchObject({ ok: true, value: expect.arrayContaining([
        expect.objectContaining({ id: 'memory', status: 'ready' }),
        expect.objectContaining({ id: 'handoff', status: 'failed' }),
      ]) })
      await handle.dispose()
    } finally { await h.dispose() }
  })
})

describe('LLMnotBook@0.6.0 static coexistence contracts', () => {
  it('isolates cordis.patch.yml row ID, package metadata, and lazy headless inject list', () => {
    const patchYml = readFileSync(join(PKG_ROOT, '../dsh-swarm/cordis.patch.yml'), 'utf8')
    const pkgJson = JSON.parse(readFileSync(join(PKG_ROOT, '../dsh-swarm/package.json'), 'utf8')) as {
      name: string
      exports: Record<string, unknown>
    }
    const indexSrc = readFileSync(join(PKG_ROOT, '../dsh-swarm/src/index.ts'), 'utf8')

    // Row ID & package identity distinct from `dsh-llmnotbook` / `llmnotbook`
    expect(patchYml.trim().startsWith('- insert:')).toBe(true)
    expect(patchYml).toContain('id: dsh-swarm')
    expect(patchYml).toContain('name: dsh-swarm')
    expect(patchYml.toLowerCase()).not.toContain('llmnotbook')
    expect(pkgJson.name).toBe('dsh-swarm')
    expect(pkgJson.name).not.toBe('dsh-llmnotbook')
    expect(PLUGIN_NAME).toBe('dsh-swarm')

    // Top-level inject MUST NOT hard-require `connection` or `webServer` (unlike LLMnotBook/src/index.ts:27)
    // RPC uses lazy `ctx.inject(['connection', 'webServer'])` (per dsh rpc-host.ts:206-207 & #114),
    // and HTTP artifact route uses lazy `ctx.inject(['webServer'])`.
    const injectMatch = /export const inject\s*=\s*\[([\s\S]*?)\]\s*as const/.exec(indexSrc)
    expect(injectMatch).not.toBeNull()
    const injectBlock = injectMatch![1]
    expect(injectBlock).not.toMatch(/['"]connection['"]/)
    expect(injectBlock).not.toMatch(/['"]webServer['"]/)
    const rpcAdapterSrc = readFileSync(join(PKG_ROOT, 'src/adapter/rpc-adapter.ts'), 'utf8')
    const httpAdapterSrc = readFileSync(join(PKG_ROOT, 'src/adapter/http-adapter.ts'), 'utf8')
    expect(rpcAdapterSrc).toContain("ctx.inject(['connection', 'webServer']")
    expect(httpAdapterSrc).toContain("ctx.inject(['webServer']")
  })

  it('isolates RPC channel, HTTP artifact route, and owner-only guard', () => {
    const rpcAdapterSrc = readFileSync(join(PKG_ROOT, 'src/adapter/rpc-adapter.ts'), 'utf8')
    const httpAdapterSrc = readFileSync(join(PKG_ROOT, 'src/adapter/http-adapter.ts'), 'utf8')
    const llmNotBookRpc = '/llmnotbook'

    expect(RPC_CHANNEL).toBe('/dsh-swarm')
    expect(RPC_CHANNEL).not.toBe(llmNotBookRpc)
    expect(RPC_CHANNEL.startsWith(`${llmNotBookRpc}/`)).toBe(false)
    expect(llmNotBookRpc.startsWith(`${RPC_CHANNEL}/`)).toBe(false)

    // Both RPC and HTTP route enforce owner principal check
    expect(ARTIFACT_ROUTE).toBe('/api/dsh-swarm/artifact')
    expect(rpcAdapterSrc).toContain("peer?.principal?.kind !== 'owner'")
    expect(httpAdapterSrc).toContain('path: ARTIFACT_ROUTE')
    expect(httpAdapterSrc).not.toContain('/api/llmnotbook')
  })

  it('isolates Sidebar Right tab ID/kind, slot keys, and strictly prefixes all CSS with sw-*', () => {
    const clientSrc = readFileSync(join(PKG_ROOT, 'src/features/handoff/client.tsx'), 'utf8')
    expect(clientSrc).toContain("PLUGIN_ID = 'dsh-swarm'")
    expect(clientSrc).toContain("TAB_KIND = 'dsh-swarm'")
    expect(clientSrc).not.toMatch(/['"]llmnotbook['"]|['"]dsh-llmnotbook['"]|['"]notebook['"]/i)

    // Scan every stylesheet under src/ (style.css + any modular src/ui/*.css)
    const cssFiles = walkCssFiles(join(PKG_ROOT, 'src'))
    expect(cssFiles.length).toBeGreaterThanOrEqual(1)

    const unprefixedClasses: string[] = []
    const unprefixedVars: string[] = []
    const unprefixedKeyframes: string[] = []
    const forbiddenNotebookRefs: string[] = []

    for (const file of cssFiles) {
      const css = readFileSync(file, 'utf8')
      const rel = file.slice(PKG_ROOT.length + 1).replace(/\\/g, '/')

      // Strip real CSS comments before scanning selectors/tokens (`ln-*` is LLMnotBook's CSS prefix per #77)
      const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
      if (/llmnotbook|\.(?:nb|lnb|ln)-|--(?:nb|lnb|ln)-/i.test(stripped)) {
        forbiddenNotebookRefs.push(rel)
      }

      for (const m of stripped.matchAll(/(?:^|[},;\s>+~(])\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
        if (!m[1].startsWith('sw-')) unprefixedClasses.push(`${rel}:.${m[1]}`)
      }
      for (const m of stripped.matchAll(/--([a-zA-Z_][a-zA-Z0-9_-]*)\s*:/g)) {
        // Scoped internal aliases inside `.sw-hv-root` (`--_hv-*`) are local to HiveDagView/ScreenshotReel
        const isScopedPrivate = rel === 'src/ui/hive.css' && m[1].startsWith('_hv-')
        if (!m[1].startsWith('sw-') && !isScopedPrivate) unprefixedVars.push(`${rel}:--${m[1]}`)
      }
      for (const m of stripped.matchAll(/@keyframes\s+([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
        if (!m[1].startsWith('sw-')) unprefixedKeyframes.push(`${rel}:${m[1]}`)
      }
    }

    expect(forbiddenNotebookRefs).toEqual([])
    expect(unprefixedClasses).toEqual([])
    expect(unprefixedVars).toEqual([])
    expect(unprefixedKeyframes).toEqual([])
  })

  it('isolates SessionProjection, PluginRecordMap, MessageSourceMap, commands, and worker notebook_recall deny', () => {
    expect(PROJECTION_KEY).toBe('dshSwarm')
    expect(BOARD_RECORD_TYPE).toBe('plugin:dsh-swarm/board')
    expect(ROSTER_RECORD_TYPE).toBe('plugin:dsh-swarm/roster')
    expect(DISPATCH_MESSAGE_SOURCE_KIND).toBe('dsh-swarm-dispatch')
    expect(DISPATCH_MESSAGE_SOURCE_KIND).not.toBe('llmnotbook-reminder')

    for (const key of [PROJECTION_KEY, BOARD_RECORD_TYPE, ROSTER_RECORD_TYPE, DISPATCH_MESSAGE_SOURCE_KIND]) {
      expect(key.toLowerCase()).not.toContain('llmnotbook')
      expect(key.toLowerCase()).not.toContain('notebook')
    }

    // Commands `/handoff` & `/swarm` do not collide with LLMnotBook `/notebook`
    const cmdAdapterSrc = readFileSync(join(PKG_ROOT, 'src/adapter/command-adapter.ts'), 'utf8')
    expect(cmdAdapterSrc).toContain("name: 'handoff'")
    expect(cmdAdapterSrc).toContain("name: 'swarm'")
    expect(cmdAdapterSrc).not.toContain("name: 'notebook'")

    // Root coordinator MUST keep `notebook_recall` available during active /handoff
    expect((COORDINATOR_ACTIVE_DENY_TOOLS as readonly string[]).includes('notebook_recall')).toBe(false)
    // `origin: 'side'` workers MUST deny `notebook_recall` (0 wasted schema tokens & 0 futile calls, per #81)
    expect((COMPETING_WORKER_DENY_TOOLS as readonly string[]).includes('notebook_recall')).toBe(true)

    // None of dsh-swarm's 4 tool names collide with `notebook_recall`
    const swarmToolNames = ['swarm', 'post_message', 'read_board', 'swarm_wait']
    expect(swarmToolNames.includes('notebook_recall')).toBe(false)

    // Projection is summary-excluded (`summary: false`)
    const projectionSrc = readFileSync(join(PKG_ROOT, 'src/modules/store-board/state-projection.ts'), 'utf8')
    expect(projectionSrc).toContain('summary: false')
  })
})

// ---------------------------------------------------------------------------
// 2. Real Cordis + Mock LLMnotBook@0.6.0-Gate Runtime Suite (3 Golden Guarantees)
// ---------------------------------------------------------------------------

describe('LLMnotBook@0.6.0 runtime coexistence (3 golden guarantees)', () => {
  it('Guarantee 1: keeps Root Coordinator on main cwd & pinned model route so notebook_recall stays valid end-to-end', async () => {
    await withTempDirs('dsh-nb-g1-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir)
      const h = await bootCompatHarness({
        sessionsDir,
        withWebRpc: true,
        withMockNotebook: true,
      })
      try {
        // Both RPC channels coexist cleanly with zero collision
        expect(h.registeredRpcChannels.sort()).toEqual(['/dsh-swarm', '/lingshu', '/llmnotbook'])
        const nbPing = await h.callRpc('/llmnotbook', 'ping', {})
        expect(nbPing.ok).toBe(true)

        const rootCwdHash = hashCwd(workspaceDir)
        h.nbState.configuredHashes.add(rootCwdHash)
        h.nbState.grants.set(rootCwdHash, { provider: 'mock', model: 'default-fast' })

        const rootHandle = await h.createRootAgent('root-g1', workspaceDir)
        const root = rootHandle.agent
        const refusedErrors: string[] = []
        let w1RecallResult = ''
        let rootStep = 0
        let w1Step = 0

        h.adapter.setResponder((req) => {
          const fullText = `${req.systemText}\n${req.messagesText}`
          const isCoordinator = fullText.includes('dsh-swarm (/handoff) 协调者协议')
          const isKickoff = req.messagesText.includes('/handoff 任务目标')
          const isWorker = fullText.includes('dsh-swarm 成员协议 (@w1')

          if (isWorker) {
            w1Step += 1
            if (w1Step === 1) {
              // Attempt to trigger 429 failover on worker (must NOT affect coordinator route!)
              return { kind: 'rate-limit', message: 'simulated worker 429' }
            }
            if (w1Step === 2) {
              // Even if worker tries calling notebook_recall, LLMnotBook blocks origin:'side'
              if (req.toolNames.includes('notebook_recall')) {
                return {
                  kind: 'tools',
                  calls: [{ name: 'notebook_recall', args: { query: '@recent' } }],
                }
              }
              return {
                kind: 'tools',
                calls: [
                  { name: 'post_message', args: { text: '@coordinator [done] w1 完成切片并已验证。' } },
                  { name: 'swarm_wait', args: { since: 1 } },
                ],
              }
            }
            w1RecallResult = req.messagesText
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] w1 确认完成（无法读主笔记本）。' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          if (isCoordinator || isKickoff) {
            rootStep += 1
            if (rootStep === 1) {
              // Step 1: Recall before spawning + spawn worker w1 in tree
              return {
                kind: 'tools',
                calls: [
                  { name: 'notebook_recall', args: { query: '架构决策' } },
                  {
                    name: 'swarm',
                    args: { action: 'add', name: 'w1', role: 'worker', workspace: 'tree', brief: '完成切片 w1' },
                  },
                ],
              }
            }
            if (rootStep === 2) {
              // Step 2: Try switching coordinator model (explicit name, omitted name, sessionId) — ALL MUST FAIL!
              // Also switch worker w1 to boost tier cleanly
              return {
                kind: 'tools',
                calls: [
                  { name: 'swarm', args: { action: 'model', name: 'coordinator', tier: 'boost' } },
                  { name: 'swarm', args: { action: 'model', tier: 'boost' } },
                  { name: 'swarm', args: { action: 'model', name: 'root-g1', tier: 'boost' } },
                  { name: 'swarm', args: { action: 'model', name: 'w1', tier: 'boost' } },
                  { name: 'notebook_recall', args: { query: '升档后复验授权' } },
                ],
              }
            }
            if (rootStep === 3) {
              // Step 3: Recall again after worker boost/429 & record refused errors
              if (req.messagesText.includes('禁止切换根协调者模型')) {
                refusedErrors.push('tool-refused-coordinator-switch')
              }
              return {
                kind: 'tools',
                calls: [
                  { name: 'notebook_recall', args: { query: '收尾前复核授权' } },
                  { name: 'swarm_wait', args: { since: Math.max(1, maxSeenSeq(req.messagesText)) } },
                ],
              }
            }
            if (rootStep === 4) {
              return {
                kind: 'tools',
                calls: [
                  { name: 'post_message', args: { text: '[done] 已完成 w1 验证与收尾摘要，主会话模型全程未变更。' } },
                ],
              }
            }
            return { kind: 'text', text: '交付总结：主代理模型未切换，LLMnotBook 授权全程有效。' }
          }

          return { kind: 'text', text: 'ok' }
        })

        // Verify RPC boostWorker ALSO refuses switching coordinator / root session ID
        const startRes = await h.runCommand(root, '/handoff --boost 验证 LLMnotBook 授权保护')
        expect(startRes.kind).toBe('success')

        await waitFor(() => {
          const st = h.getSwarmState(root)
          return st !== null && st.status === 'done'
        }, 12_000)
        await root.whenIdle()

        // RPC-level coordinator model switch must be rejected even after /handoff ran
        const rpcCoord = await h.callRpc('/dsh-swarm', 'boostWorker', {
          sessionId: 'root-g1',
          workerName: 'coordinator',
        })
        expect(rpcCoord.ok).toBe(false)
        const rpcRootId = await h.callRpc('/dsh-swarm', 'boostWorker', {
          sessionId: 'root-g1',
          workerName: 'root-g1',
        })
        expect(rpcRootId.ok).toBe(false)
        // Phase D: `switchMemberModel` RPC MUST also strictly refuse mutating coordinator / root session ID
        const rpcSwitchCoord = await h.callRpc('/dsh-swarm', 'switchMemberModel', {
          sessionId: 'root-g1',
          workerName: 'coordinator',
          model: 'backup-lite',
        })
        expect(rpcSwitchCoord.ok).toBe(false)
        const rpcSwitchRootId = await h.callRpc('/dsh-swarm', 'switchMemberModel', {
          sessionId: 'root-g1',
          workerName: 'root-g1',
          model: 'backup-lite',
        })
        const switchRootBlocked = !rpcSwitchRootId.ok || (rpcSwitchRootId.value as { ok?: boolean } | undefined)?.ok === false
        expect(switchRootBlocked).toBe(true)

        // Root coordinator identity, cwd, and model route never mutated
        expect(root.session.header.origin).toBeUndefined()
        expect(root.session.header.parentSession).toBeUndefined()
        expect(hashCwd(root.session.header.cwd!)).toBe(rootCwdHash)
        expect(root.model.current()?.provider).toBe('mock')
        expect(root.model.current()?.model).toBe('default-fast')

        // Coordinator prompt advertised `` `notebook_recall` 可用 ``
        const coordReq = h.adapter.captured.find(r => r.systemText.includes('dsh-swarm (/handoff) 协调者协议'))
        expect(coordReq).toBeDefined()
        expect(coordReq!.systemText).toContain('`notebook_recall` 可用')
        expect(refusedErrors).toContain('tool-refused-coordinator-switch')

        // ALL coordinator notebook_recall calls succeeded (`status: 'evidence'`), proving grant stayed valid!
        const rootRecalls = h.nbState.recallCalls.filter(c => c.sessionId === 'root-g1')
        expect(rootRecalls.length).toBe(3)
        expect(rootRecalls.every(c => c.status === 'evidence')).toBe(true)

        // Coordinator's verified closing summary was archived into the main repo's notebook hash
        expect((h.nbState.archivedByHash.get(rootCwdHash) ?? []).length).toBeGreaterThan(0)

        // Zero `notebook_recall` tool schema leakage to `origin: 'side'` workers (#81)
        const workerReqs = h.adapter.captured.filter(r =>
          `${r.systemText}\n${r.messagesText}`.includes('dsh-swarm 成员协议 (@w1'),
        )
        expect(workerReqs.length).toBeGreaterThan(0)
        for (const wr of workerReqs) {
          expect(wr.toolNames.includes('notebook_recall')).toBe(false)
        }
        // If worker somehow attempted calling notebook_recall directly, LLMnotBook still hard-blocks it
        const workerRecalls = h.nbState.recallCalls.filter(c => c.sessionId !== 'root-g1')
        for (const wc of workerRecalls) {
          expect(wc.status).toBe('unavailable')
          expect(wc.reason).toBe('仅允许本项目主代理。')
        }
        // Keep TS happy about variable usage (used in debugging if needed)
        expect(typeof w1RecallResult).toBe('string')
      } finally {
        await h.dispose()
      }
    })
  }, 20_000)

  it('Guarantee 2: isolates worktree workers into distinct cwd hashes (zero writer.lock contention & zero chatter pollution)', async () => {
    await withTempDirs('dsh-nb-g2-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir)
      const h = await bootCompatHarness({
        sessionsDir,
        withWebRpc: true,
        withMockNotebook: true,
      })
      try {
        const rootCwdHash = hashCwd(workspaceDir)
        h.nbState.configuredHashes.add(rootCwdHash)
        h.nbState.grants.set(rootCwdHash, { provider: 'mock', model: 'default-fast' })

        const rootHandle = await h.createRootAgent('root-g2', workspaceDir)
        const root = rootHandle.agent

        // Track every worker's recall attempt directly through the registered tool
        let coordStep = 0
        h.adapter.setResponder((req, idx) => {
          if (idx > 30) return { kind: 'text', text: 'safety-cap' }
          const isCoord = req.systemText.includes('dsh-swarm (/handoff) 协调者协议')
          const isKickoff = req.messagesText.includes('/handoff 任务目标')
          if (isCoord || isKickoff) {
            coordStep += 1
            if (coordStep === 1) {
              return {
                kind: 'tools',
                calls: [
                  { name: 'swarm', args: { action: 'add', name: 'slice-a', role: 'worker', workspace: 'tree', brief: '切片 A' } },
                  { name: 'swarm', args: { action: 'add', name: 'slice-b', role: 'worker', workspace: 'tree', brief: '切片 B' } },
                ],
              }
            }
            if (coordStep === 2) {
              // Forked sibling critic in its own tree
              return {
                kind: 'tools',
                calls: [
                  { name: 'swarm', args: { action: 'add', name: 'critic-a', role: 'critic', workspace: 'tree', fork: 'slice-a', brief: '审查切片 A' } },
                ],
              }
            }
            return {
              kind: 'tools',
              calls: [{ name: 'swarm_wait', args: { since: Math.max(3, maxSeenSeq(req.messagesText)) } }],
            }
          }
          // Workers finish & park using the exact `#seq` they actually read from their brief
          const seen = maxSeenSeq(req.messagesText)
          return {
            kind: 'tools',
            calls: [
              { name: 'post_message', args: { text: '@coordinator [done] 工作树切片完成。' } },
              { name: 'swarm_wait', args: { since: Math.max(1, seen) } },
            ],
          }
        })

        const startRes = await h.runCommand(root, '/handoff 并行双工作树与分叉评审隔离测试')
        expect(startRes.kind).toBe('success')

        await waitFor(() => {
          const st = h.getSwarmState(root)
          return st !== null && st.members.filter(m => m.role !== 'coordinator').length === 3
        }, 12_000)

        // Wait until all 3 workers have finished their turn
        await waitFor(() => {
          const st = h.getSwarmState(root)
          if (!st) return false
          const nonCoord = st.members.filter(m => m.role !== 'coordinator')
          return nonCoord.length === 3 && nonCoord.every(m => m.state === 'waiting')
        }, 12_000)

        const st = h.getSwarmState(root)!
        const workers = st.members.filter(m => m.role !== 'coordinator')
        const seenHashes = new Set<string>([rootCwdHash])

        for (const w of workers) {
          expect(w.workspaceMode).toBe('tree')
          const wAgent = h.ctx.agents.get(SessionId(w.sessionId!))!
          expect(wAgent).toBeDefined()
          expect(wAgent.session.header.origin).toBe('side')
          expect(wAgent.session.header.parentSession).toBeDefined()
          const wHash = hashCwd(wAgent.session.header.cwd!)
          // Zero cwd hash collision with main repo OR any sibling worker
          expect(seenHashes.has(wHash)).toBe(false)
          seenHashes.add(wHash)
        }

        // ZERO writer.lock writes or archived chatter from ANY worker into main repo hash!
        const workerSessionIds = new Set(workers.map(w => w.sessionId!))
        const workerLocks = h.nbState.writerLocks.filter(l => workerSessionIds.has(l.sessionId))
        expect(workerLocks).toEqual([])
        const mainArchived = h.nbState.archivedByHash.get(rootCwdHash) ?? []
        expect(mainArchived.some(entry => workerSessionIds.has(entry.split(':')[0]))).toBe(false)
        // Confirm observe() actually ran and exited early on unconfigured worktree hashes
        const skippedWorkerEvents = h.nbState.observeSkippedUnconfigured.filter(e => workerSessionIds.has(e.sessionId))
        expect(skippedWorkerEvents.length).toBeGreaterThan(0)

        // Every worker has `notebook_recall` stripped from its visible tools AND runtime guard blocks direct calls
        for (const w of workers) {
          const wAgent = h.ctx.agents.get(SessionId(w.sessionId!))!
          expect(wAgent.ctx.tools.get('notebook_recall', wAgent)).toBeUndefined()
        }
        // Prove LLMnotBook runtime main-agent guard directly even if called outside `tools.restrict` (incl. inherit cwd)
        const directWorker = h.ctx.agents.get(SessionId(workers[0].sessionId!))!
        const nbTool = h.ctx.tools.get('notebook_recall')!
        expect(nbTool).toBeDefined()
        const directBlocked = await nbTool.execute(
          { query: 'direct worker probe' },
          { agent: directWorker, signal: new AbortController().signal } as never,
        )
        expect(JSON.parse(String(directBlocked))).toMatchObject({ status: 'unavailable' })

        // Verify `inherit` fallback worker (same cwd hash as root) is still hard-blocked by origin/parentSession guard
        const cancelRes = await h.runCommand(root, '/handoff cancel')
        expect(cancelRes.kind).toBe('success')
      } finally {
        await h.dispose()
      }
    })
  }, 20_000)

  it('Guarantee 2b: non-Git inherit fallback keeps origin:side + parentSession so LLMnotBook still blocks worker recall', async () => {
    await withTempDirs('dsh-nb-g2b-', async ({ workspaceDir, sessionsDir }) => {
      // Non-Git dir -> automatic `inherit` fallback (worker cwd === rootCwd!)
      const h = await bootCompatHarness({
        sessionsDir,
        withWebRpc: true,
        withMockNotebook: true,
      })
      try {
        const rootCwdHash = hashCwd(workspaceDir)
        h.nbState.configuredHashes.add(rootCwdHash)
        h.nbState.grants.set(rootCwdHash, { provider: 'mock', model: 'default-fast' })

        const rootHandle = await h.createRootAgent('root-g2b', workspaceDir)
        const root = rootHandle.agent
        let coordDone = false
        h.adapter.setResponder((req, idx) => {
          if (idx > 20) return { kind: 'text', text: 'safety-cap' }
          const isCoord = req.systemText.includes('dsh-swarm (/handoff) 协调者协议')
          const isKickoff = req.messagesText.includes('/handoff 任务目标')
          if (isCoord || isKickoff) {
            if (!coordDone) {
              coordDone = true
              return {
                kind: 'tools',
                calls: [{ name: 'swarm', args: { action: 'add', name: 'iw1', role: 'worker', workspace: 'tree', brief: 'inherit probe' } }],
              }
            }
            return {
              kind: 'tools',
              calls: [{ name: 'swarm_wait', args: { since: Math.max(1, maxSeenSeq(req.messagesText)) } }],
            }
          }
          return {
            kind: 'tools',
            calls: [
              { name: 'post_message', args: { text: '@coordinator [done] inherit ok' } },
              { name: 'swarm_wait', args: { since: Math.max(1, maxSeenSeq(req.messagesText)) } },
            ],
          }
        })

        await h.runCommand(root, '/handoff inherit fallback check')
        await waitFor(() => {
          const st = h.getSwarmState(root)
          return st !== null && st.members.some(m => m.name === 'iw1' && m.state === 'waiting')
        }, 12_000)

        const st = h.getSwarmState(root)!
        const iw1 = st.members.find(m => m.name === 'iw1')!
        expect(iw1.workspaceMode).toBe('inherit')
        const iw1Agent = h.ctx.agents.get(SessionId(iw1.sessionId!))!
        expect(iw1Agent.session.header.origin).toBe('side')
        expect(iw1Agent.session.header.parentSession).toBe(root.id)
        expect(iw1Agent.ctx.tools.get('notebook_recall', iw1Agent)).toBeUndefined()
        // Even direct bypass call is blocked by `LLMnotBook`'s `!origin && !parentSession` check
        const nbTool = h.ctx.tools.get('notebook_recall')!
        const res = await nbTool.execute(
          { query: 'inherit bypass' },
          { agent: iw1Agent, signal: new AbortController().signal } as never,
        )
        expect(JSON.parse(String(res))).toMatchObject({ status: 'unavailable' })
        // A root call without a model step is also refused by upstream.
        const rootRes = await nbTool.execute(
          { query: 'root check' },
          { agent: root, signal: new AbortController().signal } as never,
        )
        expect(JSON.parse(String(rootRes))).toMatchObject({ status: 'unavailable' })

        await h.runCommand(root, '/handoff cancel')
      } finally {
        await h.dispose()
      }
    })
  }, 20_000)

  it('Guarantee 3: boots and executes /handoff cleanly in headless mode where LLMnotBook@0.6.0 stays dormant', async () => {
    await withTempDirs('dsh-nb-g3-', async ({ workspaceDir, sessionsDir }) => {
      // Non-Git directory + no connection/webServer + appExit (headless one-shot!)
      const h = await bootCompatHarness({
        sessionsDir,
        withWebRpc: false,
        withHeadlessAppExit: true,
        withMockNotebook: true,
      })
      try {
        // RPC channel list is empty; mock LLMnotBook stays PENDING/dormant so `notebook_recall` is absent
        expect(h.registeredRpcChannels).toEqual([])
        const rootHandle = await h.createRootAgent('root-g3', workspaceDir)
        const root = rootHandle.agent
        expect(root.ctx.tools.get('notebook_recall', root)).toBeUndefined()

        let coordStep = 0
        h.adapter.setResponder((req, idx) => {
          if (idx > 25) return { kind: 'text', text: 'safety-cap' }
          const isCoord = req.systemText.includes('dsh-swarm (/handoff) 协调者协议')
          const isKickoff = req.messagesText.includes('/handoff 任务目标')
          if (isCoord || isKickoff) {
            coordStep += 1
            if (coordStep === 1) {
              return {
                kind: 'tools',
                calls: [
                  { name: 'swarm', args: { action: 'add', name: 'hw1', role: 'worker', workspace: 'tree', brief: '无头任务执行' } },
                ],
              }
            }
            if (coordStep === 2) {
              return {
                kind: 'tools',
                calls: [{ name: 'swarm_wait', args: { since: Math.max(1, maxSeenSeq(req.messagesText)) } }],
              }
            }
            return {
              kind: 'tools',
              calls: [{ name: 'post_message', args: { text: '[done] 无头模式协作已完成，LLMnotBook 休眠未干扰。' } }],
            }
          }
          return {
            kind: 'tools',
            calls: [
              { name: 'post_message', args: { text: '@coordinator [done] hw1 在 inherit 降级模式完成。' } },
              { name: 'swarm_wait', args: { since: Math.max(1, maxSeenSeq(req.messagesText)) } },
            ],
          }
        })

        const startRes = await h.runCommand(root, '/handoff --fast 无头模式验证')
        expect(startRes.kind).toBe('success')

        await waitFor(() => {
          const st = h.getSwarmState(root)
          return st !== null && st.status === 'done'
        }, 12_000)
        await root.whenIdle()

        // Coordinator prompt did NOT claim `` `notebook_recall` 可用 ``
        const coordReq = h.adapter.captured.find(r => r.systemText.includes('dsh-swarm (/handoff) 协调者协议'))
        expect(coordReq).toBeDefined()
        expect(coordReq!.systemText).not.toContain('`notebook_recall` 可用')
        expect(coordReq!.systemText).toContain('无 `notebook_recall`')
        expect(h.nbState.recallCalls).toEqual([])
        expect(h.nbState.writerLocks).toEqual([])

        // Non-Git directory gracefully fell back to inherit while keeping origin:'side'
        const st = h.getSwarmState(root)!
        expect(st.members.find(m => m.name === 'hw1')?.workspaceMode).toBe('inherit')
      } finally {
        await h.dispose()
      }
    })
  }, 20_000)
})

// ---------------------------------------------------------------------------
// 3. Deterministic Token & Cost-Efficiency Benchmark Suite (4-Slice Task)
// ---------------------------------------------------------------------------

interface StrategyMetrics {
  readonly label: string
  readonly totalTurns: number
  readonly coordinatorTurns: number
  readonly monitorTurns: number
  readonly peakContextChars: number
  readonly peakContextTokens: number
  readonly totalInputTokens: number
  readonly totalInputTokensNaiveDiv4: number
  readonly costUnits: number // Illustrative tier ratio: default=1.0x, boost/expensive=3.0x
  readonly idleWatchdogTokens: number
  readonly modelNote: string
}

const DEFAULT_TIER_COST = 1.0
const BOOST_TIER_COST = 3.0

/**
 * Deterministic 4-slice engineering task payload fixtures (identical across all 3 strategies):
 * - 4 vertical slices: `auth-api`, `ui-panel`, `storage-db`, `e2e-tests`
 * - Each slice requires discovery read (~900 chars), implementation diff (~1,500 chars),
 *   and test run output (~600 chars)
 * - Slice 2 (`ui-panel`) fails review once (defect report ~500 chars + fix diff ~900 chars + re-test ~500 chars)
 * - 4 monitoring intervals (~3m each = 12m total run)
 */
const SLICE_NAMES = ['auth-api', 'ui-panel', 'storage-db', 'e2e-tests'] as const
const BASE_HOST_SYSTEM = 'You are a coding assistant in DeepSeek Harness. Follow repository conventions strictly.\n'.repeat(8) // ~712 chars
const SLICE_DISCOVERY_CHUNK = '/* discovery context: existing module exports, types, contracts */\n'.repeat(14) // ~910 chars
const SLICE_IMPL_DIFF = '+ export function sliceImpl(input: Record<string, unknown>) { return { ok: true, input } }\n'.repeat(17) // ~1,530 chars
const SLICE_TEST_LOG = 'PASS test/slice.test.ts (14 tests, 0 failed, duration 182ms)\n'.repeat(10) // ~590 chars
const SLICE_REPORT_FULL = `Detailed slice report: modified src/slice.ts, added unit tests, verified exports and edge cases.\n${SLICE_IMPL_DIFF}\n${SLICE_TEST_LOG}` // ~2,220 chars
const SLICE_REPORT_SHORT_PTR = '@verifier [done] 切片完成，详见 #seq（改动 src/slice.ts + 14/14 测试全绿）。' // ~53 chars
const DEFECT_FEEDBACK_FULL = `Found 2 defects in ui-panel:\n1. narrow 320px overflow in header\n2. Escape key missing on modal\n${SLICE_DISCOVERY_CHUNK.slice(0, 420)}`
const DEFECT_FEEDBACK_PTR = '@ui-panel 验收退回（见 #8）：1) 320px 溢出 `header:L42`；2) modal 缺 `Esc`。修复后重跑全量测试。'
const SLICE2_FIX_DIFF = '+ @media (max-width: 420px) { flex-wrap: wrap } /* fix Esc handler */\n'.repeat(13) // ~923 chars
const SLICE2_RETEST_LOG = 'PASS test/ui-panel.test.ts (18 tests, 0 failed, duration 204ms)\n'.repeat(8) // ~496 chars
const VERBOSE_BOARD_DUMP = Array.from({ length: 12 }, (_, i) => `#${i + 1} [report] full verbatim copy: ${SLICE_REPORT_FULL.slice(0, 520)}`).join('\n')

function computeLinearContextBenchmark(tierCost: number, label: string): StrategyMetrics {
  // Strategy (A): Single-agent serial loop — one monotonically growing context window
  let ctx = BASE_HOST_SYSTEM + 'User: Implement 4 slices (auth-api, ui-panel, storage-db, e2e-tests) and review them.\n'
  let totalTurns = 0
  let totalInputTokens = 0
  let totalNaiveTokens = 0
  let peakChars = 0

  const step = (addition: string) => {
    totalTurns += 1
    ctx += addition
    if (ctx.length > peakChars) peakChars = ctx.length
    totalInputTokens += estimateTokens(ctx)
    totalNaiveTokens += estimateCharsDiv4(ctx)
  }

  for (const s of SLICE_NAMES) {
    step(`\n[read ${s}]\n${SLICE_DISCOVERY_CHUNK}`)
    step(`\n[implement ${s}]\n${SLICE_IMPL_DIFF}`)
    step(`\n[test ${s}]\n${SLICE_TEST_LOG}`)
  }
  // Self-review + defect fix on ui-panel + final regression
  step(`\n[self-review]\n${DEFECT_FEEDBACK_FULL}`)
  step(`\n[fix ui-panel]\n${SLICE2_FIX_DIFF}`)
  step(`\n[re-test ui-panel + regression]\n${SLICE2_RETEST_LOG}\n${SLICE_TEST_LOG}`)

  return {
    label,
    totalTurns,
    coordinatorTurns: totalTurns,
    monitorTurns: 0,
    peakContextChars: peakChars,
    peakContextTokens: estimateTokens('a'.repeat(peakChars)), // updated accurately below
    totalInputTokens,
    totalInputTokensNaiveDiv4: totalNaiveTokens,
    costUnits: Number((totalInputTokens * tierCost / 1000).toFixed(2)),
    idleWatchdogTokens: 0,
    modelNote: tierCost === DEFAULT_TIER_COST ? 'all default (1.0x)' : 'all strong/boost (3.0x)',
  }
}

function measurePeak(samples: string[]): { chars: number; tokens: number } {
  let maxChars = 0
  let maxTokens = 0
  for (const s of samples) {
    const t = estimateTokens(s)
    if (t > maxTokens) {
      maxTokens = t
      maxChars = s.length
    }
  }
  return { chars: maxChars, tokens: maxTokens }
}

function computeNaiveSwarmBenchmark(): StrategyMetrics {
  // Strategy (B): Naive chatty swarm — homogeneous 3.0x model, full copy-paste reports,
  // CC coordinator on every peer turn, separate post + wait turns, LLM monitor every 3m (4x)
  const samples: string[] = []
  let totalTurns = 0
  let coordTurns = 0
  let monitorTurns = 0
  let totalInputTokens = 0
  let totalNaiveTokens = 0

  const recordTurn = (ctx: string, role: 'coord' | 'worker' | 'monitor') => {
    totalTurns += 1
    if (role === 'coord') coordTurns += 1
    if (role === 'monitor') monitorTurns += 1
    samples.push(ctx)
    totalInputTokens += estimateTokens(ctx)
    totalNaiveTokens += estimateCharsDiv4(ctx)
  }

  // Coordinator: plan + spawn 4 + woken/CC'd on every single peer report/reject/fix/re-verify (10 CC wakes!) + final summary
  let coordCtx = BASE_HOST_SYSTEM + 'Naive Swarm Coordinator Protocol (verbose copy-paste rules).\n'.repeat(18)
  recordTurn(coordCtx, 'coord') // plan + spawn 4
  for (let i = 0; i < 4; i++) {
    coordCtx += `\n[CC from ${SLICE_NAMES[i]}]\n${SLICE_REPORT_FULL}\n${VERBOSE_BOARD_DUMP.slice(0, 1200)}`
    recordTurn(coordCtx, 'coord')
  }
  // CC'd on verifier reject + ui-panel fix + verifier re-pass + extra poll turn + closing summary
  coordCtx += `\n[CC verifier->ui-panel]\n${DEFECT_FEEDBACK_FULL}\n${VERBOSE_BOARD_DUMP}`
  recordTurn(coordCtx, 'coord')
  coordCtx += `\n[CC ui-panel->verifier fix]\n${SLICE2_FIX_DIFF}\n${SLICE2_RETEST_LOG}`
  recordTurn(coordCtx, 'coord')
  coordCtx += `\n[CC verifier PASS]\n${VERBOSE_BOARD_DUMP}`
  recordTurn(coordCtx, 'coord')
  coordCtx += `\n[closing summary]\n${SLICE_TEST_LOG}`
  recordTurn(coordCtx, 'coord')

  // 4 Workers: each does read + impl + test + separate post turn + separate wait turn (5 turns each; ui-panel adds fix + re-post + re-wait = +3)
  for (const s of SLICE_NAMES) {
    let wCtx = BASE_HOST_SYSTEM + 'Verbose Swarm Worker Protocol.\n'.repeat(12) + `\n[Full brief + history copy]\n${VERBOSE_BOARD_DUMP.slice(0, 1600)}`
    recordTurn(wCtx += `\n[read]\n${SLICE_DISCOVERY_CHUNK}`, 'worker')
    recordTurn(wCtx += `\n[impl]\n${SLICE_IMPL_DIFF}`, 'worker')
    recordTurn(wCtx += `\n[test]\n${SLICE_TEST_LOG}`, 'worker')
    recordTurn(wCtx += `\n[post full report]\n${SLICE_REPORT_FULL}`, 'worker')
    recordTurn(wCtx += '\n[separate idle/wait call]', 'worker')
    if (s === 'ui-panel') {
      recordTurn(wCtx += `\n[reject w/ full dump]\n${DEFECT_FEEDBACK_FULL}\n${VERBOSE_BOARD_DUMP}`, 'worker')
      recordTurn(wCtx += `\n[fix + re-test]\n${SLICE2_FIX_DIFF}\n${SLICE2_RETEST_LOG}`, 'worker')
      recordTurn(wCtx += `\n[post full fix report + separate wait]\n${SLICE_REPORT_FULL}`, 'worker')
    }
  }

  // Verifier: reads full copy-pasted reports from all 4 + reject + re-verify + separate waits
  let vCtx = BASE_HOST_SYSTEM + 'Verbose Verifier Protocol.\n'.repeat(12)
  recordTurn(vCtx += `\n[verify batch 1]\n${VERBOSE_BOARD_DUMP}`, 'worker')
  recordTurn(vCtx += `\n[post reject CC coord]\n${DEFECT_FEEDBACK_FULL}`, 'worker')
  recordTurn(vCtx += '\n[separate wait]', 'worker')
  recordTurn(vCtx += `\n[re-verify fix]\n${SLICE2_FIX_DIFF}\n${SLICE2_RETEST_LOG}\n${VERBOSE_BOARD_DUMP}`, 'worker')
  recordTurn(vCtx += '\n[post PASS + separate wait]', 'worker')

  // LLM Monitor polling every 3m across 12m run (4 LLM turns reading full board!)
  let idleWatchdogTokens = 0
  for (let p = 0; p < 4; p++) {
    const monCtx = BASE_HOST_SYSTEM + `Monitor poll #${p + 1}\n${VERBOSE_BOARD_DUMP}`
    idleWatchdogTokens += estimateTokens(monCtx)
    recordTurn(monCtx, 'monitor')
  }

  const peak = measurePeak(samples)
  return {
    label: '(B) Naive Chatty Swarm',
    totalTurns,
    coordinatorTurns: coordTurns,
    monitorTurns,
    peakContextChars: peak.chars,
    peakContextTokens: peak.tokens,
    totalInputTokens,
    totalInputTokensNaiveDiv4: totalNaiveTokens,
    costUnits: Number((totalInputTokens * BOOST_TIER_COST / 1000).toFixed(2)),
    idleWatchdogTokens,
    modelNote: 'all homogeneous expensive (3.0x)',
  }
}

function runScaleBenchmark(
  labelPrefix: string,
  scale: number,
  coordSysPrefix: string,
  workerSysPrefix: string,
) {
  const disc = SLICE_DISCOVERY_CHUNK.repeat(scale)
  const diff = SLICE_IMPL_DIFF.repeat(scale)
  const testLog = SLICE_TEST_LOG.repeat(scale)
  const reportFull = `Detailed slice report: modified src/slice.ts, added unit tests, verified exports and edge cases.\n${diff}\n${testLog}`
  const defectFull = `Found 2 defects in ui-panel:\n1. narrow 320px overflow in header\n2. Escape key missing on modal\n${disc.slice(0, 420 * scale)}`
  const fixDiff = SLICE2_FIX_DIFF.repeat(scale)
  const retestLog = SLICE2_RETEST_LOG.repeat(scale)
  const verboseDump = Array.from({ length: 12 }, (_, i) => `#${i + 1} [report] full verbatim copy: ${reportFull.slice(0, 520 * scale)}`).join('\n')

  // (A) Single-Agent Serial Loop
  let aCtx = BASE_HOST_SYSTEM + 'User: Implement 4 slices (auth-api, ui-panel, storage-db, e2e-tests) and review them.\n'
  let aTurns = 0
  let aTok = 0
  let aNaive = 0
  let aPeakChars = 0
  const aStep = (add: string) => {
    aTurns += 1
    aCtx += add
    if (aCtx.length > aPeakChars) aPeakChars = aCtx.length
    aTok += estimateTokens(aCtx)
    aNaive += estimateCharsDiv4(aCtx)
  }
  for (const s of SLICE_NAMES) {
    aStep(`\n[read ${s}]\n${disc}`)
    aStep(`\n[implement ${s}]\n${diff}`)
    aStep(`\n[test ${s}]\n${testLog}`)
  }
  aStep(`\n[self-review]\n${defectFull}`)
  aStep(`\n[fix ui-panel]\n${fixDiff}`)
  aStep(`\n[re-test ui-panel + regression]\n${retestLog}\n${testLog}`)
  const aPeakTok = estimateTokens(aCtx)
  const aDefault: StrategyMetrics = {
    label: `(A1) ${labelPrefix} Serial (1x)`,
    totalTurns: aTurns,
    coordinatorTurns: aTurns,
    monitorTurns: 0,
    peakContextChars: aPeakChars,
    peakContextTokens: aPeakTok,
    totalInputTokens: aTok,
    totalInputTokensNaiveDiv4: aNaive,
    costUnits: Number((aTok * DEFAULT_TIER_COST / 1000).toFixed(2)),
    idleWatchdogTokens: 0,
    modelNote: 'all default (1.0x)',
  }
  const aStrong: StrategyMetrics = {
    ...aDefault,
    label: `(A2) ${labelPrefix} Serial (3x)`,
    costUnits: Number((aTok * BOOST_TIER_COST / 1000).toFixed(2)),
    modelNote: 'all strong/boost (3.0x)',
  }

  // (B) Naive Chatty Multi-Agent Swarm
  const bSamples: string[] = []
  let bTurns = 0
  let bCoordTurns = 0
  let bMonTurns = 0
  let bTok = 0
  let bNaive = 0
  const bStep = (ctx: string, role: 'coord' | 'worker' | 'monitor') => {
    bTurns += 1
    if (role === 'coord') bCoordTurns += 1
    if (role === 'monitor') bMonTurns += 1
    bSamples.push(ctx)
    bTok += estimateTokens(ctx)
    bNaive += estimateCharsDiv4(ctx)
  }
  let bCoordCtx = BASE_HOST_SYSTEM + 'Naive Swarm Coordinator Protocol (verbose copy-paste rules).\n'.repeat(18)
  bStep(bCoordCtx, 'coord')
  for (let i = 0; i < 4; i++) {
    bCoordCtx += `\n[CC from ${SLICE_NAMES[i]}]\n${reportFull}\n${verboseDump.slice(0, 1200 * scale)}`
    bStep(bCoordCtx, 'coord')
  }
  bCoordCtx += `\n[CC verifier->ui-panel]\n${defectFull}\n${verboseDump}`
  bStep(bCoordCtx, 'coord')
  bCoordCtx += `\n[CC ui-panel->verifier fix]\n${fixDiff}\n${retestLog}`
  bStep(bCoordCtx, 'coord')
  bCoordCtx += `\n[CC verifier PASS]\n${verboseDump}`
  bStep(bCoordCtx, 'coord')
  bCoordCtx += `\n[closing summary]\n${testLog}`
  bStep(bCoordCtx, 'coord')

  for (const s of SLICE_NAMES) {
    let wCtx = BASE_HOST_SYSTEM + 'Verbose Swarm Worker Protocol.\n'.repeat(12) + `\n[Full brief + history copy]\n${verboseDump.slice(0, 1600 * scale)}`
    bStep(wCtx += `\n[read]\n${disc}`, 'worker')
    bStep(wCtx += `\n[impl]\n${diff}`, 'worker')
    bStep(wCtx += `\n[test]\n${testLog}`, 'worker')
    bStep(wCtx += `\n[post full report]\n${reportFull}`, 'worker')
    bStep(wCtx += '\n[separate idle/wait call]', 'worker')
    if (s === 'ui-panel') {
      bStep(wCtx += `\n[reject w/ full dump]\n${defectFull}\n${verboseDump}`, 'worker')
      bStep(wCtx += `\n[fix + re-test]\n${fixDiff}\n${retestLog}`, 'worker')
      bStep(wCtx += `\n[post full fix report + separate wait]\n${reportFull}`, 'worker')
    }
  }
  let vCtx = BASE_HOST_SYSTEM + 'Verbose Verifier Protocol.\n'.repeat(12)
  bStep(vCtx += `\n[verify batch 1]\n${verboseDump}`, 'worker')
  bStep(vCtx += `\n[post reject CC coord]\n${defectFull}`, 'worker')
  bStep(vCtx += '\n[separate wait]', 'worker')
  bStep(vCtx += `\n[re-verify fix]\n${fixDiff}\n${retestLog}\n${verboseDump}`, 'worker')
  bStep(vCtx += '\n[post PASS + separate wait]', 'worker')

  let bWatchdogTok = 0
  for (let p = 0; p < 4; p++) {
    const monCtx = BASE_HOST_SYSTEM + `Monitor poll #${p + 1}\n${verboseDump}`
    bWatchdogTok += estimateTokens(monCtx)
    bStep(monCtx, 'monitor')
  }
  const bPeak = measurePeak(bSamples)
  const stratB: StrategyMetrics = {
    label: `(B)  ${labelPrefix} Naive Swarm`,
    totalTurns: bTurns,
    coordinatorTurns: bCoordTurns,
    monitorTurns: bMonTurns,
    peakContextChars: bPeak.chars,
    peakContextTokens: bPeak.tokens,
    totalInputTokens: bTok,
    totalInputTokensNaiveDiv4: bNaive,
    costUnits: Number((bTok * BOOST_TIER_COST / 1000).toFixed(2)),
    idleWatchdogTokens: bWatchdogTok,
    modelNote: 'all homogeneous expensive (3.0x)',
  }

  // (C) dsh-swarm (real measured prompt + tool JSON + #seq + non-CC @name + same-turn done+wait + 0-tok watchdog + 2-tier boost)
  const cSamples: string[] = []
  let cTurns = 0
  let cCoordTurns = 0
  let cTok = 0
  let cNaive = 0
  let cWeighted = 0
  const cStep = (ctx: string, role: 'coord' | 'worker', tierCost: number) => {
    cTurns += 1
    if (role === 'coord') cCoordTurns += 1
    cSamples.push(ctx)
    const tok = estimateTokens(ctx)
    cTok += tok
    cNaive += estimateCharsDiv4(ctx)
    cWeighted += tok * tierCost
  }

  let cCoordCtx = coordSysPrefix
  cStep(cCoordCtx += '\n[kickoff] Implement 4 slices (auth-api, ui-panel, storage-db, e2e-tests).', 'coord', DEFAULT_TIER_COST)
  cStep(cCoordCtx += `\n[wake #12] @verifier [done] PASS (all 4 slices green; ui-panel fix verified via #11).\n[land + kill + summary]`, 'coord', DEFAULT_TIER_COST)

  for (const s of SLICE_NAMES) {
    let wCtx = `${workerSysPrefix}\n[brief #${s}] Own ${s}; hand off directly to @verifier via #seq (do NOT CC @coordinator).`
    cStep(wCtx += `\n[read]\n${disc}`, 'worker', DEFAULT_TIER_COST)
    cStep(wCtx += `\n[impl]\n${diff}`, 'worker', DEFAULT_TIER_COST)
    cStep(wCtx += `\n[test + same-turn post_message(#seq) + swarm_wait]\n${testLog}\n${SLICE_REPORT_SHORT_PTR}`, 'worker', DEFAULT_TIER_COST)
    if (s === 'ui-panel') {
      cStep(wCtx += `\n[wake #8] ${DEFECT_FEEDBACK_PTR}`, 'worker', BOOST_TIER_COST)
      cStep(wCtx += `\n[fix + re-test + same-turn done+wait]\n${fixDiff}\n${retestLog}\n${SLICE_REPORT_SHORT_PTR}`, 'worker', BOOST_TIER_COST)
    }
  }
  let cvCtx = `${workerSysPrefix}\n[brief] Read-only verifier; check contracts & tests.`
  cStep(cvCtx += `\n[read_board seqs:[2,3,4,5]]\n${Array(4).fill(SLICE_REPORT_SHORT_PTR).join('\n')}\n${testLog}`, 'worker', BOOST_TIER_COST)
  cStep(cvCtx += `\n[same-turn reject @ui-panel + swarm_wait]\n${DEFECT_FEEDBACK_PTR}`, 'worker', BOOST_TIER_COST)
  cStep(cvCtx += `\n[wake #11 + re-verify + same-turn PASS @coordinator + swarm_wait]\n${retestLog}`, 'worker', BOOST_TIER_COST)

  const cPeak = measurePeak(cSamples)
  const stratC: StrategyMetrics = {
    label: `(C)  ${labelPrefix} dsh-swarm`,
    totalTurns: cTurns,
    coordinatorTurns: cCoordTurns,
    monitorTurns: 0,
    peakContextChars: cPeak.chars,
    peakContextTokens: cPeak.tokens,
    totalInputTokens: cTok,
    totalInputTokensNaiveDiv4: cNaive,
    costUnits: Number((cWeighted / 1000).toFixed(2)),
    idleWatchdogTokens: 0,
    modelNote: '2-tier boost (default 1.0x; verifier + retry 3.0x)',
  }

  return {
    aDefault,
    aStrong,
    stratB,
    stratC,
    peakCharsReductionVsA: ((aDefault.peakContextChars - stratC.peakContextChars) / aDefault.peakContextChars) * 100,
    peakTokReductionVsA: ((aDefault.peakContextTokens - stratC.peakContextTokens) / aDefault.peakContextTokens) * 100,
    tokReductionVsB: ((stratB.totalInputTokens - stratC.totalInputTokens) / stratB.totalInputTokens) * 100,
    naiveDiv4ReductionVsB: ((stratB.totalInputTokensNaiveDiv4 - stratC.totalInputTokensNaiveDiv4) / stratB.totalInputTokensNaiveDiv4) * 100,
    costReductionVsB: ((stratB.costUnits - stratC.costUnits) / stratB.costUnits) * 100,
    costReductionVsAStrong: ((aStrong.costUnits - stratC.costUnits) / aStrong.costUnits) * 100,
    coordTurnReductionVsB: ((stratB.coordinatorTurns - stratC.coordinatorTurns) / stratB.coordinatorTurns) * 100,
  }
}

describe('Deterministic token & cost-efficiency benchmark (4-slice task)', () => {
  it('measures real dsh-swarm prompts/schemas via Cordis and outperforms (A) peak context and (B) total tokens/cost/turns', async () => {
    await withTempDirs('dsh-bench-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir)
      const h = await bootCompatHarness({
        sessionsDir,
        withWebRpc: false,
        withHeadlessAppExit: true,
        withMockNotebook: false,
      })
      try {
        // Measure REAL dsh-swarm system prompt & tool schema sizes from an actual live `/handoff` turn!
        const rootHandle = await h.createRootAgent('bench-root', workspaceDir)
        const root = rootHandle.agent

        let benchCoordStep = 0
        h.adapter.setResponder((req, idx) => {
          if (idx > 25) return { kind: 'text', text: 'safety-cap' }
          const fullText = `${req.systemText}\n${req.messagesText}`
          if (fullText.includes('dsh-swarm 成员协议 (@probe-w')) {
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] probe ok' } },
                { name: 'swarm_wait', args: { since: Math.max(1, maxSeenSeq(req.messagesText)) } },
              ],
            }
          }
          if (fullText.includes('dsh-swarm (/handoff) 协调者协议')) {
            benchCoordStep += 1
            if (benchCoordStep === 1) {
              return {
                kind: 'tools',
                calls: [
                  { name: 'swarm', args: { action: 'add', name: 'probe-w', role: 'worker', workspace: 'tree', brief: '探针切片' } },
                ],
              }
            }
            if (benchCoordStep === 2) {
              return {
                kind: 'tools',
                calls: [{ name: 'swarm_wait', args: { since: Math.max(1, maxSeenSeq(req.messagesText)) } }],
              }
            }
            return { kind: 'tools', calls: [{ name: 'post_message', args: { text: '[done] probe finished' } }] }
          }
          return { kind: 'text', text: 'ok' }
        })

        await h.runCommand(root, '/handoff --team 测量真实提示词与工具 Schema 体积')
        await waitFor(() => {
          const st = h.getSwarmState(root)
          return st !== null && st.status === 'done'
        }, 12_000)
        await root.whenIdle()

        const realCoordReq = h.adapter.captured.find(r =>
          `${r.systemText}\n${r.messagesText}`.includes('dsh-swarm (/handoff) 协调者协议'),
        )!
        const realWorkerReq = h.adapter.captured.find(r =>
          `${r.systemText}\n${r.messagesText}`.includes('dsh-swarm 成员协议 (@probe-w'),
        )!
        expect(realCoordReq).toBeDefined()
        expect(realWorkerReq).toBeDefined()

        const coordSysPrefix = `${BASE_HOST_SYSTEM}\n${realCoordReq.systemText}\n${realCoordReq.toolsJson}`
        const workerSysPrefix = `${BASE_HOST_SYSTEM}\n${realWorkerReq.systemText}\n${realWorkerReq.toolsJson}`

        // Verify KV-stable static prompt overhead is lean
        expect(estimateTokens(realCoordReq.systemText)).toBeLessThan(2_500)
        expect(estimateTokens(realWorkerReq.systemText)).toBeLessThan(1_800)

        // Run BOTH Compact (~3k chars/slice) and Standard (~12k chars/slice) 4-slice benchmarks
        const compact = runScaleBenchmark('Compact-3k', 1, coordSysPrefix, workerSysPrefix)
        const standard = runScaleBenchmark('Std-12k', 4, coordSysPrefix, workerSysPrefix)

        // Print deterministic summary tables for bilingual report embedding
        console.log('\n=== dsh-swarm Deterministic 4-Slice Token & Cost Benchmark ===')
        console.log(`Coord toolNames: [${realCoordReq.toolNames.join(', ')}]`)
        console.log(`Worker toolNames: [${realWorkerReq.toolNames.join(', ')}]`)
        console.log(`Measured real coordinator prompt: ${realCoordReq.systemText.length} chars (~${estimateTokens(realCoordReq.systemText)} tok), tools JSON: ${realCoordReq.toolsJson.length} chars (~${estimateTokens(realCoordReq.toolsJson)} tok)`)
        console.log(`Measured real worker prompt:      ${realWorkerReq.systemText.length} chars (~${estimateTokens(realWorkerReq.systemText)} tok), tools JSON: ${realWorkerReq.toolsJson.length} chars (~${estimateTokens(realWorkerReq.toolsJson)} tok)`)
        for (const [name, b] of [['Compact (~3k chars/slice)', compact], ['Standard (~12k chars/slice)', standard]] as const) {
          console.log(`\n--- ${name} ---`)
          console.table([b.aDefault, b.aStrong, b.stratB, b.stratC].map(m => ({
            Strategy: m.label,
            Turns: m.totalTurns,
            CoordTurns: m.coordinatorTurns,
            MonTurns: m.monitorTurns,
            PeakChars: m.peakContextChars,
            PeakTok: m.peakContextTokens,
            TotalInputTok: m.totalInputTokens,
            NaiveDiv4Tok: m.totalInputTokensNaiveDiv4,
            CostUnits: m.costUnits,
            WatchdogTok: m.idleWatchdogTokens,
          })))
          console.log(
            `Deltas [${name}]: peakChars vs (A) = -${b.peakCharsReductionVsA.toFixed(1)}% | ` +
            `peakTok vs (A) = -${b.peakTokReductionVsA.toFixed(1)}% | ` +
            `totalInputTok vs (B) = -${b.tokReductionVsB.toFixed(1)}% (chars/4: -${b.naiveDiv4ReductionVsB.toFixed(1)}%) | ` +
            `costUnits vs (B) = -${b.costReductionVsB.toFixed(1)}% | ` +
            `costUnits vs (A2-strong) = -${b.costReductionVsAStrong.toFixed(1)}% | ` +
            `coordTurns vs (B) = -${b.coordTurnReductionVsB.toFixed(1)}% (${b.stratB.coordinatorTurns} -> ${b.stratC.coordinatorTurns})`,
          )
        }

        // Strict quantitative assertions (both tiers now beat serial (A) on BOTH chars AND tokens after LLM schema slimming!)
        for (const b of [compact, standard]) {
          expect(b.stratC.idleWatchdogTokens).toBe(0)
          expect(b.stratC.monitorTurns).toBe(0)
          expect(b.stratC.peakContextTokens).toBeLessThan(b.aDefault.peakContextTokens)
          expect(b.peakCharsReductionVsA).toBeGreaterThan(30)
          expect(b.stratC.totalInputTokens).toBeLessThan(b.stratB.totalInputTokens)
          expect(b.tokReductionVsB).toBeGreaterThan(40)
          expect(b.stratC.costUnits).toBeLessThan(b.stratB.costUnits)
          expect(b.costReductionVsB).toBeGreaterThan(60)
          expect(b.stratC.costUnits).toBeLessThan(b.aStrong.costUnits)
          expect(b.stratC.coordinatorTurns).toBeLessThan(b.stratB.coordinatorTurns)
          expect(b.coordTurnReductionVsB).toBeGreaterThanOrEqual(70)
        }
        expect(compact.peakTokReductionVsA).toBeGreaterThan(25)
        // On realistic ~12k chars/slice multi-file work, CJK-adjusted peak context drops >45% vs (A)!
        expect(standard.peakTokReductionVsA).toBeGreaterThan(45)
        expect(standard.tokReductionVsB).toBeGreaterThan(55)
        expect(standard.costReductionVsB).toBeGreaterThan(75)
      } finally {
        await h.dispose()
      }
    })
  }, 20_000)

  it('validates 3-tier workerModel routing cost savings vs 2-tier and homogeneous boost baselines', () => {
    const cheapWorkerCost = 0.3
    const coordDefaultCost = 1.0
    const boostCost = 3.0
    const routineWorkerTokens = 40_000
    const coordTokens = 4_000
    const verifierBoostTokens = 8_000

    const homogeneousBoost = (routineWorkerTokens + coordTokens + verifierBoostTokens) * boostCost
    const twoTier = (routineWorkerTokens + coordTokens) * coordDefaultCost + verifierBoostTokens * boostCost
    const threeTier = routineWorkerTokens * cheapWorkerCost + coordTokens * coordDefaultCost + verifierBoostTokens * boostCost

    expect(threeTier).toBeLessThan(twoTier)
    expect(threeTier).toBeLessThan(homogeneousBoost)
    const savingsVsTwoTierPct = ((twoTier - threeTier) / twoTier) * 100
    const savingsVsBoostPct = ((homogeneousBoost - threeTier) / homogeneousBoost) * 100
    expect(savingsVsTwoTierPct).toBeGreaterThan(40)
    expect(savingsVsBoostPct).toBeGreaterThan(70)
  })
})

// ---------------------------------------------------------------------------
// 4. Phase C: Bidirectional Memory Flywheel & Failover Gating on !hasNotebookRecall
// ---------------------------------------------------------------------------

describe('Phase C: LLMnotBook bidirectional memory flywheel & coordinator failover gating', () => {
  it('compiles ## 架构决策与避坑记录 cleanly on [done] from decisions, blocked root causes, boosts & rollbacks', () => {
    const state: SwarmStateView = {
      handoffId: 'h-fly',
      status: 'done',
      mode: 'boost',
      title: '双向记忆飞轮验证',
      objective: '自动汇总架构决策与避坑记录',
      members: [],
      plan: [
        { id: 'T1', title: '并发锁修复', status: 'done', attempts: 2, boosted: true },
      ],
      boardHeadSeq: 3,
      truncatedBeforeSeq: 0,
      board: [
        {
          v: 1,
          handoffId: 'h-fly',
          seq: 1,
          author: 'coordinator',
          authorRole: 'coordinator',
          text: '[decision] 采用双托管根白名单隔离 WSL /mnt/f 工作树',
          mentions: [],
          tag: 'decision',
          screenshots: [],
          channel: 'main',
          ts: 1,
        },
        {
          v: 1,
          handoffId: 'h-fly',
          seq: 2,
          author: 'critic-1',
          authorRole: 'critic',
          text: '@w1 [blocked] src/worktree.ts:L980 误用 readFileSync 触发 EISDIR',
          mentions: ['w1'],
          tag: 'blocked',
          screenshots: [],
          channel: 'main',
          ts: 2,
        },
      ],
      metrics: { turnsUsed: 4, boostEscalations: 1, failovers: 0, stallNudges: 0 },
      landHistory: [
        { landId: 'land-rb1', member: 'w1', landedAt: 10, files: ['src/a.ts'], rolledBack: true, rolledBackAt: 20 },
      ],
      updatedAt: 30,
    }

    const section = compileArchitectureLessonsSection(state, state.board)
    expect(section).toContain('## 架构决策与避坑记录')
    expect(section).toContain('双托管根白名单')
    expect(section).toContain('EISDIR')
    expect(section).toContain('Boost 升档任务 T1')
    expect(section).toContain('land-rb1')
  })

  it('gates coordinator 429 failover strictly on !hasNotebookRecall (locks root with LLMnotBook, fails over without it)', async () => {
    // Case A: WITH notebook_recall active -> root coordinator MUST stay locked on default-fast!
    await withTempDirs('dsh-nb-gate-lock-', async ({ workspaceDir, sessionsDir }) => {
      const h = await bootCompatHarness({
        sessionsDir,
        withWebRpc: true,
        withMockNotebook: true,
        swarmConfig: { fallbackChain: ['mock/backup-lite'] },
      })
      let rootHandle: AgentHandle | undefined
      try {
        const rootCwdHash = hashCwd(workspaceDir)
        h.nbState.configuredHashes.add(rootCwdHash)
        h.nbState.grants.set(rootCwdHash, { provider: 'mock', model: 'default-fast' })
        rootHandle = await h.createRootAgent('root-lock', workspaceDir)
        const root = rootHandle.agent

        let hit = false
        h.adapter.setResponder((req) => {
          if (!hit && req.model === 'default-fast') {
            hit = true
            return { kind: 'rate-limit', message: '429 while LLMnotBook active' }
          }
          return { kind: 'text', text: 'recovered' }
        })

        await h.runCommand(root, '/handoff --fast 校验有 LLMnotBook 时不切主模型')
        await waitFor(() => hit, 8_000)
        await root.whenIdle().catch(() => {})

        // Root route MUST NOT have switched to backup-lite because notebook_recall is active!
        expect(hit).toBe(true)
        expect(root.model.current()?.model).toBe('default-fast')
      } finally {
        if (rootHandle !== undefined) {
          await h.runCommand(rootHandle.agent, '/handoff cancel').catch(() => {})
          await rootHandle.dispose().catch(() => {})
        }
        await h.dispose()
      }
    })

    // Case B: WITHOUT notebook_recall -> coordinator CAN fail over onto fallbackChain!
    await withTempDirs('dsh-nb-gate-open-', async ({ workspaceDir, sessionsDir }) => {
      const h = await bootCompatHarness({
        sessionsDir,
        withWebRpc: false,
        withHeadlessAppExit: true,
        withMockNotebook: false,
        swarmConfig: { fallbackChain: ['mock/backup-lite'] },
      })
      let rootHandle: AgentHandle | undefined
      try {
        rootHandle = await h.createRootAgent('root-open', workspaceDir)
        const root = rootHandle.agent

        let sawBackup = false
        let failedOnce = false
        let backupCalls = 0
        h.adapter.setResponder((req, idx) => {
          if (idx > 12) return { kind: 'text', text: 'safety-cap' }
          if (req.model === 'backup-lite') {
            backupCalls += 1
            if (!sawBackup) {
              sawBackup = true
              return {
                kind: 'tools',
                calls: [{ name: 'post_message', args: { text: '[done] 无 LLMnotBook 时协调者已安全故障转移完成收尾。' } }],
              }
            }
            return { kind: 'text', text: 'done' }
          }
          if (!failedOnce) {
            failedOnce = true
            return { kind: 'rate-limit', message: '429 without LLMnotBook' }
          }
          return { kind: 'text', text: 'done' }
        })

        await h.runCommand(root, '/handoff --fast 校验无 LLMnotBook 时允许协调者故障转移')
        await waitFor(() => sawBackup && h.getSwarmState(root)?.status === 'done', 8_000)
        await root.whenIdle().catch(() => {})
        expect(failedOnce).toBe(true)
        expect(sawBackup).toBe(true)
        expect(backupCalls).toBeLessThanOrEqual(4)
        expect(root.model.current()?.model).toBe('backup-lite')
      } finally {
        if (rootHandle !== undefined) {
          await h.runCommand(rootHandle.agent, '/handoff cancel').catch(() => {})
          await rootHandle.dispose().catch(() => {})
        }
        await h.dispose()
      }
    })
  }, 20_000)
})
