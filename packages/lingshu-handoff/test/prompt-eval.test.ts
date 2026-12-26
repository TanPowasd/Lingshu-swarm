/**
 * Deterministic Prompt Contract, Token-Budget & Multi-Turn Scenario Evaluation Suite
 * for `dsh-swarm` (`/handoff` = Antigravity `swarm` + `boost` + `teamwork` + `grill-me` + `LLMnotBook`).
 *
 * Part A: Deterministic prompt contract, KV-prefix cache stability (`SystemPrompt.assemble` +
 *         `systemUpdates`), role specialization (`coordinator`, `worker`, `verifier`, `critic`),
 *         mode overlays (`auto`/`swarm`, `fast`, `boost`, `team`/`teamwork`), and token budgets.
 * Part B: 5 realistic end-to-end multi-turn scripted Cordis + Mock-LLM scenarios against real
 *         `@deepseek-ai/*` runtime services and temporary Git repositories.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent, type AgentHandle } from '@deepseek-ai/dsh-agent'
import AgentDefaultModel from '@deepseek-ai/dsh-agent-default-model'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { brandString } from '@deepseek-ai/dsh-brand'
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
import SessionStore, { Session } from '@deepseek-ai/dsh-session-store'
import SessionTitleService from '@deepseek-ai/dsh-session-title'
import SystemPrompt, { renderContextSnapshot, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import * as ToolAskUser from '@deepseek-ai/dsh-tool-ask-user'
import * as NativeToolRegistryPlugin from '@deepseek-ai/dsh-tool-registry-native'
import ToolsService, { defineTool } from '@deepseek-ai/dsh-tools'
import UserQuestionService, { type AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import * as DshSwarmPlugin from './plugin-fixture.js'
import {
  COORDINATOR_PROTOCOL,
  buildCoordinatorProtocol,
  buildModeOverlay,
  buildWorkerProtocol,
  formatStateContext,
  installCoordinatorPrompt,
  installWorkerPrompt,
  normalizePromptMode,
  type PromptModeInput,
} from '../src/prompt.js'
import {
  COORDINATOR_ACTIVE_DENY_TOOLS,
  COMPETING_WORKER_DENY_TOOLS,
  PROJECTION_KEY,
  READONLY_ROLE_DENY_TOOLS,
  type RosterMember,
  type SwarmStateView,
} from '../src/protocol.js'

// ---------------------------------------------------------------------------
// Token Estimator & Prompt Inspection Helpers
// ---------------------------------------------------------------------------

/**
 * Deterministic BPE token upper-bound estimator calibrated for Chinese + ASCII code prompts
 * (DeepSeek V3 / cl100k_base: ~0.68 tokens per CJK Unified Ideograph/punctuation, ~0.28 per ASCII byte).
 */
function estimateBpeTokens(text: string): number {
  let cjkCount = 0
  let asciiCount = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp > 0x7f) cjkCount += 1
    else asciiCount += 1
  }
  return Math.ceil(cjkCount * 0.68 + asciiCount * 0.28)
}

function makeSampleMember(overrides: Partial<RosterMember> = {}): RosterMember {
  return {
    name: 'w-core',
    role: 'worker',
    state: 'working',
    spawnedBy: 'coordinator',
    workspaceMode: 'tree',
    workspacePath: '/repo/.dsh-swarm/worktrees/w-core',
    tier: 'default',
    updatedAt: 1_000,
    ...overrides,
  }
}

function makeSampleState(overrides: Partial<SwarmStateView> = {}): SwarmStateView {
  return {
    handoffId: 'handoff-eval01',
    status: 'active',
    mode: 'swarm',
    title: '构建四支柱协作评测套件',
    objective: '按最高质量实现多智能体提示词与五类端到端工作流验证',
    members: [
      makeSampleMember({
        name: 'coordinator',
        role: 'coordinator',
        state: 'working',
        spawnedBy: 'human',
        workspaceMode: 'inherit',
        workspacePath: '/repo',
      }),
    ],
    plan: [],
    boardHeadSeq: 0,
    truncatedBeforeSeq: 0,
    board: [],
    metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
    updatedAt: 1_000,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Scripted Cordis + Mock-LLM Scenario Harness
// ---------------------------------------------------------------------------

interface PlannedToolCall {
  readonly name: string
  readonly args: Record<string, unknown>
}

type PlannedTurnOutcome =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tools'; readonly text?: string; readonly calls: readonly PlannedToolCall[] }

type ResponderFn = (
  req: GenerateOptions<string>,
  callIndex: number,
) => PlannedTurnOutcome | Promise<PlannedTurnOutcome>

class ScriptedEvalAdapter extends LlmAdapter {
  readonly requests: GenerateOptions<string>[] = []
  readonly callTrace: string[] = []
  private callCounter = 0

  constructor(private responder: ResponderFn) {
    super()
  }

  setResponder(fn: ResponderFn): void {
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
          { id: brandString<ReasoningEffortId>('low'), name: 'Low' },
          { id: brandString<ReasoningEffortId>('medium'), name: 'Medium' },
          { id: brandString<ReasoningEffortId>('high'), name: 'High' },
        ],
      },
    })
  }

  override async *stream(options: GenerateOptions<string>): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    if (options.tools === undefined) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: '评测会话' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '评测会话' } }
      yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }

    const idx = ++this.callCounter
    if (idx > 25) {
      throw new Error(`ScriptedEvalAdapter exceeded 25 LLM calls! Trace:\n${this.callTrace.join('\n')}`)
    }
    const outcome = await this.responder(options, idx)
    this.callTrace.push(
      `#${idx} sid=${String(options.sessionId ?? '')} model=${options.model} -> ${outcome.kind === 'tools' ? outcome.calls.map(c => `${c.name}(${JSON.stringify(c.args).slice(0, 80)})`).join(', ') : `text:${outcome.text.slice(0, 40)}`}`,
    )

    if (outcome.kind === 'text') {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      if (outcome.text.length > 0) {
        yield { type: 'text-delta', index: 0, text: outcome.text }
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: outcome.text } }
      yield { type: 'usage', usage: { inputTokens: 24, outputTokens: 12, totalTokens: 36 } }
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
      const id = ToolCallId(`eval-tc-${idx}-${blockIdx}`)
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

    yield { type: 'usage', usage: { inputTokens: 36, outputTokens: 18, totalTokens: 54 } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

interface EvalHarnessOptions {
  readonly sessionsDir: string
  readonly swarmConfig?: Partial<DshSwarmPlugin.Config>
  readonly withUserQuestions?: boolean
  readonly withHeadlessAppExit?: boolean
  readonly withNotebookRecallForRoot?: {
    readonly rootCwd: string
    readonly authorizedProvider: string
    readonly authorizedModel: string
    readonly onRecall?: (callerInfo: {
      sessionId: string
      origin: string | undefined
      cwd: string | undefined
      provider: string | undefined
      model: string | undefined
      query: string
      allowed: boolean
    }) => void
  }
  readonly responder: ResponderFn
}

interface EvalHarness {
  readonly ctx: Context
  readonly adapter: ScriptedEvalAdapter
  readonly askedQuestions: AskUserQuestionItem[][]
  readonly createRootAgent: (id: string, cwd: string) => Promise<AgentHandle>
  readonly runCommand: (agent: Agent, line: string) => Promise<CommandResult>
  readonly getSwarmState: (agent: Agent) => SwarmStateView | null
  readonly dispose: () => Promise<void>
}

function flattenRequestText(req: GenerateOptions<string>): string {
  const sys = String(req.system ?? '')
  return `${sys}\n${JSON.stringify(req.messages)}`
}

function isWorkerSession(req: GenerateOptions<string>, workerName: string): boolean {
  const sid = String(req.sessionId ?? '')
  return sid.startsWith('swarm-') && sid.includes(`-${workerName}-`)
}

/** Extract the highest board `#seq` actually delivered to this agent via brief/wakeup notices or `read_board` JSON. */
function highestDeliveredSeq(text: string, fallback = 1): number {
  const clean = text.replace(/<dsh_swarm_state[\s\S]*?<\/dsh_swarm_state>/g, '')
  let max = fallback
  for (const m of clean.matchAll(/(?:公共板(?:任务简报|新消息) #(\d+)|\\"seq\\":\s*(\d+)|"seq":\s*(\d+))/g)) {
    const val = Number(m[1] ?? m[2] ?? m[3])
    if (Number.isFinite(val) && val > max) max = val
  }
  return max
}

function normalizeCanonicalDir(dir: string): string {
  try {
    return realpathSync.native(dir).replace(/\\/g, '/').toLowerCase()
  } catch {
    return dir.replace(/\\/g, '/').toLowerCase()
  }
}

function cwdProjectHash(dir: string): string {
  return createHash('sha256').update(normalizeCanonicalDir(dir)).digest('hex')
}

function registerWorkspaceFsTools(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'read',
    host: 'independent',
    description: 'Read UTF-8 file from disk',
    parameters: {
      file_path: { type: 'string', required: true },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, val) => [{ type: 'text', text: val }],
    },
    isConcurrencySafe: () => true,
    execute: async (args) => {
      return readFileSync(String(args.file_path), 'utf8')
    },
  }))

  for (const mutTool of READONLY_ROLE_DENY_TOOLS) {
    ctx.tools.register(defineTool({
      name: mutTool,
      host: 'independent',
      description: `Mutating file tool ${mutTool}`,
      parameters: {
        file_path: { type: 'string' },
        content: { type: 'string' },
        input: { type: 'string' },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, val) => [{ type: 'text', text: val }],
      },
      execute: async (args, exec) => {
        if (typeof args.file_path === 'string' && typeof args.content === 'string') {
          const baseCwd = exec.agent?.session.header.cwd ?? process.cwd()
          const target = args.file_path.includes(':') || args.file_path.startsWith('/')
            ? args.file_path
            : join(baseCwd, args.file_path)
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, args.content, 'utf8')
          return `wrote:${target}`
        }
        return `ok:${mutTool}`
      },
    }))
  }
}

async function bootEvalHarness(opts: EvalHarnessOptions): Promise<EvalHarness> {
  const ctx = new Context()
  const adapter = new ScriptedEvalAdapter(opts.responder)
  const askedQuestions: AskUserQuestionItem[][] = []

  if (opts.withHeadlessAppExit) {
    ctx.provide('appExit', (() => {}) as never)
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
  await ctx.plugin(SessionTitleService, {
    fallbackMaxWords: 5,
    fallbackMaxBytes: 40,
    maxTitleBytes: 80,
  })

  registerWorkspaceFsTools(ctx)

  if (opts.withUserQuestions) {
    await ctx.plugin(UserQuestionService)
    await ctx.plugin(ToolAskUser)
    ctx.on(
      'user-questions/request',
      async (request) => {
        askedQuestions.push([...request.questions])
        return {
          answers: request.questions.map(q => ({
            id: q.id,
            selected: [q.options?.[0]?.label ?? ''],
          })),
        }
      },
      { global: true },
    )
  }

  if (opts.withNotebookRecallForRoot !== undefined) {
    const nb = opts.withNotebookRecallForRoot
    const mainHash = cwdProjectHash(nb.rootCwd)

    ctx.tools.register(defineTool({
      name: 'notebook_recall',
      host: 'independent',
      description: 'LLMnotBook@0.6.0 compatible project memory recall tool (root-only + exact route grant)',
      parameters: {
        query: { type: 'string', required: true },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, val) => [{ type: 'text', text: val }],
      },
      isConcurrencySafe: () => true,
      execute: async (args, exec) => {
        const caller = exec.agent
        const header = caller?.session.header
        const sel = caller?.model.current()
        const isMainAgent = !header?.origin && !header?.parentSession
        const sameProjectCwd = header?.cwd !== undefined && cwdProjectHash(header.cwd) === mainHash
        const routeAuthorized =
          sel?.provider === nb.authorizedProvider && sel?.model === nb.authorizedModel

        const allowed = !!exec.toolStep && !exec.parent && !exec.host && isMainAgent && sameProjectCwd && routeAuthorized
        nb.onRecall?.({
          sessionId: String(caller?.id ?? ''),
          origin: header?.origin,
          cwd: header?.cwd,
          provider: sel?.provider,
          model: sel?.model,
          query: String(args.query),
          allowed,
        })

        if (!allowed) return JSON.stringify({ status: 'unavailable' })
        return JSON.stringify({
          status: 'evidence',
          evidence: [{
            citation: '[aabbccddeeff001122334455#12 · 0123456789abcdef01234567:L18]', role: 'document',
            text: '缓存层统一采用 LRU + TTL 双淘汰策略，默认容量 256 项。',
          }],
        })
      },
    }))
  }

  await ctx.plugin(DshSwarmPlugin, {
    defaultWorkspace: 'tree',
    ...opts.swarmConfig,
  })

  return {
    ctx,
    adapter,
    askedQuestions,
    createRootAgent: (id: string, cwd: string) =>
      ctx.agents.create({
        sessionId: SessionId(id),
        meta: { cwd },
        agentOptions: { provider: 'mock', model: 'default-fast' },
      }),
    runCommand: async (agent: Agent, line: string) => {
      const exec = await ctx.commands.execute(agent, line, [], new AbortController().signal)
      if (exec === undefined) throw new Error(`Command failed to resolve: ${line}`)
      return exec.result
    },
    getSwarmState: (agent: Agent) => {
      const snap = ctx.sessionProjections.getProjections(agent.session, [PROJECTION_KEY])
      return (snap.values[PROJECTION_KEY] as SwarmStateView | null | undefined) ?? null
    },
    dispose: async () => {
      await ctx.fiber.dispose()
    },
  }
}

async function waitForCondition(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 10_000,
  stepMs = 15,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise(r => setTimeout(r, stepMs))
  }
  if (!(await predicate())) {
    throw new Error(`Timed out after ${timeoutMs}ms waiting for scenario condition`)
  }
}

async function waitForHandoffDone(
  h: EvalHarness,
  rootAgent: Agent,
  timeoutMs = 7_000,
): Promise<void> {
  try {
    await waitForCondition(() => h.getSwarmState(rootAgent)?.status === 'done', timeoutMs)
  } catch (err) {
    const st = h.getSwarmState(rootAgent)
    const diag = st
      ? `status=${st.status} head=#${st.boardHeadSeq} members=[${st.members.map(m => `${m.name}:${m.state}(wait=${m.waitSince ?? '-'})`).join(', ')}] board=\n${st.board.map(b => `  #${b.seq} @${b.author} [${b.tag}]: ${b.text}`).join('\n')}`
      : 'state=null'
    console.error(`[WAIT_TIMEOUT_DIAG]\n${diag}`)
    throw new Error(`${err instanceof Error ? err.message : String(err)}\nDIAG:\n${diag}`)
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

function initGitRepo(repoDir: string, files: Record<string, string>): void {
  git(repoDir, ['init'])
  git(repoDir, ['config', 'core.autocrlf', 'false'])
  git(repoDir, ['config', 'user.name', 'Eval Runner'])
  git(repoDir, ['config', 'user.email', 'eval@lingshu.local'])
  writeFileSync(join(repoDir, '.gitignore'), 'node_modules/\n', 'utf8')
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(repoDir, rel)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content, 'utf8')
  }
  git(repoDir, ['add', '.'])
  git(repoDir, ['commit', '-m', 'initial fixture'])
}

function withTempEvalDirs<T>(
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

// ===========================================================================
// PART A: Deterministic Prompt Contract, Prefix Cache Stability & Token Budget
// ===========================================================================

describe('Part A: dsh-swarm prompt contracts, KV-cache stability & token budgets', () => {
  it('A1. maintains 100% static prefix-cache stability across turns (0 systemUpdates delta on Turns 2..4) while dynamic <dsh_swarm_state> updates cleanly', async () => {
    const ctx = new Context()
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '' })

    try {
      const data = await ctx.sessionData.create({
        id: SessionId('cache-stability-1'),
        version: 4,
        createdAt: Date.now(),
        cwd: process.cwd(),
        isSeeded: false,
      })
      const session = Session.fromData(data, { mode: 'create' })
      let liveState: SwarmStateView | null = makeSampleState({
        mode: 'teamwork',
        boardHeadSeq: 0,
      })

      const disposeCoordPrompt = installCoordinatorPrompt(
        ctx,
        { mode: 'teamwork', hasUserQuestions: true, hasNotebookRecall: true },
        () => liveState,
      )

      // Turn 1: Initial admission -> exactly 1 system/message committed
      const turn1 = await ctx.systemPrompt.assemble({ session })
      const renderedTurn1Prompt = renderPrompt(turn1)
      const updates1 = turn1.systemUpdates(false)
      expect(updates1).toHaveLength(1)
      for (const u of updates1) {
        session.append('system/message', { turn: 1, step: 1, message: u.message }, u.intent)
      }

      // Turn 2: 3 teamwork slices planned + 4 members active + board moves to #7
      liveState = makeSampleState({
        mode: 'teamwork',
        boardHeadSeq: 7,
        members: [
          makeSampleMember({ name: 'coordinator', role: 'coordinator', workspaceMode: 'inherit' }),
          makeSampleMember({ name: 'w-core', role: 'worker', state: 'working', workspaceMode: 'tree' }),
          makeSampleMember({ name: 'w-api', role: 'worker', state: 'waiting', workspaceMode: 'tree' }),
          makeSampleMember({ name: 'verifier', role: 'verifier', state: 'waiting', workspaceMode: 'inherit', tier: 'boost' }),
        ],
        plan: [
          { id: 'T1', title: '核心可运行入口', owner: 'w-core', status: 'done', attempts: 0 },
          { id: 'T2', title: 'API 路由切片', owner: 'w-api', blockedBy: ['T1'], status: 'verifying', attempts: 0 },
        ],
      })
      const turn2 = await ctx.systemPrompt.assemble({ session })
      expect(renderPrompt(turn2)).toBe(renderedTurn1Prompt)
      expect(turn2.systemUpdates(false)).toEqual([])
      const snap2 = renderContextSnapshot(turn2)
      expect(snap2).not.toContain('board_head_seq')
      expect(snap2).not.toContain('/working')
      expect(snap2).not.toContain('/waiting')
      expect(snap2).toContain('[依赖:T1]')

      // Turn 3: T2 fails verification twice -> boosted + critic spawned
      liveState = makeSampleState({
        mode: 'teamwork',
        boardHeadSeq: 14,
        members: [
          ...liveState.members,
          makeSampleMember({ name: 'critic-api', role: 'critic', state: 'working', workspaceMode: 'inherit', tier: 'boost' }),
        ],
        plan: [
          { id: 'T1', title: '核心可运行入口', owner: 'w-core', status: 'done', attempts: 0 },
          { id: 'T2', title: 'API 路由切片', owner: 'w-api', blockedBy: ['T1'], status: 'in_progress', attempts: 2, boosted: true },
        ],
      })
      const turn3 = await ctx.systemPrompt.assemble({ session })
      expect(renderPrompt(turn3)).toBe(renderedTurn1Prompt)
      expect(turn3.systemUpdates(false)).toEqual([])
      expect(renderContextSnapshot(turn3)).toContain('[Boost] [失败2次]')

      // Turn 4: Worktrees landed and workers killed -> killed members collapsed to count
      liveState = makeSampleState({
        mode: 'teamwork',
        boardHeadSeq: 19,
        members: [
          makeSampleMember({ name: 'coordinator', role: 'coordinator', workspaceMode: 'inherit' }),
          makeSampleMember({ name: 'w-core', role: 'worker', state: 'killed', landed: true }),
          makeSampleMember({ name: 'w-api', role: 'worker', state: 'waiting', landed: true }),
          makeSampleMember({ name: 'critic-api', role: 'critic', state: 'killed' }),
        ],
        plan: [
          { id: 'T1', title: '核心可运行入口', status: 'done', attempts: 0 },
          { id: 'T2', title: 'API 路由切片', status: 'done', attempts: 2, boosted: true },
        ],
      })
      const turn4 = await ctx.systemPrompt.assemble({ session })
      expect(renderPrompt(turn4)).toBe(renderedTurn1Prompt)
      expect(turn4.systemUpdates(false)).toEqual([])
      const snap4 = renderContextSnapshot(turn4)
      expect(snap4).toContain('w-api(worker/tree/已合入)')
      expect(snap4).not.toContain('/waiting')
      expect(snap4).not.toContain('board_head_seq')
      expect(snap4).toContain('已终止:2')
      expect(snap4).not.toContain('w-core(worker/killed')

      // Disposal emits clean retirement update once
      disposeCoordPrompt()
      const afterDispose = await ctx.systemPrompt.assemble({ session })
      const retireUpdates = afterDispose.systemUpdates(false)
      expect(retireUpdates).toHaveLength(1)
      expect(JSON.stringify(retireUpdates[0].message)).toContain('本次 /handoff 协作已结束')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('A2. enforces complete Antigravity + 4-pillar invariants across coordinator, worker, verifier, and critic roles', () => {
    const coord = buildCoordinatorProtocol({
      mode: 'swarm',
      hasUserQuestions: true,
      hasNotebookRecall: true,
    })

    // Coordinator critical invariants
    expect(coord).toContain('notebook_recall')
    expect(coord).toContain('严禁切换协调者自身模型')
    expect(coord).toContain('ask_user_question')
    expect(coord).toContain('最多 3 个')
    expect(coord).toContain('(推荐)')
    expect(coord).toContain('1 / 2 / 3+')
    expect(coord).toMatch(/explorer.*scout/)
    expect(coord).toContain('[checkpoint]')
    expect(coord).toContain("swarm{action:'plan'}")
    expect(coord).toContain("role:'critic'")
    expect(coord).toContain("tier:'boost'")
    expect(coord).toContain('fork')
    expect(coord).toContain('attempts >= 2')
    expect(coord).toContain("swarm{action:'land'")
    expect(coord).toContain('#seq')
    expect(coord).toContain('read_board{seqs:')
    expect(coord).toContain('禁抄送 CC')
    expect(coord).toContain('内核自动按你实际已读最大 `#seq` 钳制游标')
    expect(coord).not.toContain('board_head_seq')
    // Phase C grill-me repo-probe-first & bidirectional LLMnotBook flywheel
    expect(coord).toContain('提问前**必先快速探查**')
    expect(coord).toContain('代码可查事实禁问')
    expect(coord).toContain('## 架构决策与避坑记录')
    expect(coord).toContain('内核自动注入 `diff`')
    expect(coord).toContain('增量 upsert')
    expect(coord).toContain('force:true')
    expect(coord).toContain('/handoff 撤销合入')
    // Anti-regression lock: removed human-only / redundant LLM tool params must not leak back into prompt
    expect(coord).not.toContain('replaceAll')
    expect(coord).not.toContain('unland')
    expect(coord).not.toContain('discardUnlanded')
    expect(coord).not.toContain("contextMode:'diff'")
    expect(coord).toContain('不带 `@` 的 `[done]')

    // Worker (`tree` + `default` vs `inherit` + `boost`)
    const treeWorker = buildWorkerProtocol({
      name: 'slice-api',
      role: 'worker',
      workspaceMode: 'tree',
      workspacePath: 'F:/repo/.dsh-swarm/worktrees/slice-api',
      ownedPaths: ['src/api/'],
      tier: 'default',
    })
    expect(treeWorker).toContain('执行者 (@slice-api)')
    expect(treeWorker).toContain('node_modules')
    expect(treeWorker).toContain('install')
    expect(treeWorker).toContain('零寒暄')
    expect(treeWorker).toContain('#seq')
    expect(treeWorker).toContain('禁 CC `@coordinator`')
    expect(treeWorker).toContain('同一轮')
    expect(treeWorker).toContain('swarm_wait')
    expect(treeWorker).toContain('`src/api/`')
    expect(treeWorker).toContain('Screenshot:')
    expect(treeWorker).toContain('@slice-api')

    const inheritBoostWorker = buildWorkerProtocol({
      name: 'slice-core',
      role: 'worker',
      workspaceMode: 'inherit',
      workspacePath: 'F:/repo',
      ownedPaths: ['src/core.ts', 'src/types.ts'],
      tier: 'boost',
    })
    expect(inheritBoostWorker).toContain('Boost 高推理自检')
    expect(inheritBoostWorker).toContain('`src/core.ts`, `src/types.ts`')

    // Verifier (`role: 'verifier'`)
    const verifier = buildWorkerProtocol({
      name: 'verifier',
      role: 'verifier',
      workspaceMode: 'inherit',
      workspacePath: 'F:/repo',
      tier: 'boost',
    })
    expect(verifier).toContain('独立验证者 (@verifier)')
    expect(verifier).toContain('硬只读')
    expect(verifier).toContain('全契约验收')
    expect(verifier).toContain('happy-path')
    expect(verifier).toContain('重跑完整测试集')
    expect(verifier).toContain('@coordinator [done] PASS')
    expect(verifier).toContain('禁抄送 `@coordinator`')

    // Critic (`role: 'critic'` — both `contextMode: 'diff'` anti-rubber-stamp & `fork` de-biasing)
    const criticDiff = buildWorkerProtocol({
      name: 'critic-1',
      role: 'critic',
      workspaceMode: 'inherit',
      workspacePath: 'F:/repo',
      tier: 'boost',
      contextMode: 'diff',
      baseSha: '1234567890abcdef',
    })
    expect(criticDiff).toContain('Boost 对抗评审专家 (@critic-1)')
    expect(criticDiff).toContain('contextMode:"diff"')
    expect(criticDiff).toContain('git diff 1234567890ab')
    expect(criticDiff).toContain('禁止橡皮图章')
    expect(criticDiff).toContain('并发竞态')
    expect(criticDiff).toContain('file:line')
    expect(criticDiff).toContain('NO_BLOCKING_DEFECTS')
    expect(criticDiff).toContain('禁止挑剔纯代码风格')

    const criticFork = buildWorkerProtocol({
      name: 'critic-2',
      role: 'critic',
      workspaceMode: 'inherit',
      workspacePath: 'F:/repo',
      tier: 'boost',
      contextMode: 'fork',
    })
    expect(criticFork).toContain('第一人称自证偏见')
    expect(criticFork).toContain('fork')
  })

  it('A3. provides distinct, conflict-free mode overlays for auto/swarm, fast, boost, and team/teamwork across interactive & headless hosts', () => {
    expect(normalizePromptMode('auto')).toBe('swarm')
    expect(normalizePromptMode('team')).toBe('teamwork')
    expect(normalizePromptMode('fast')).toBe('fast')
    expect(normalizePromptMode('boost')).toBe('boost')

    const modes: PromptModeInput[] = ['auto', 'fast', 'boost', 'team']
    const overlays = modes.map(m =>
      buildModeOverlay(m, { hasUserQuestions: m !== 'fast', hasNotebookRecall: true }),
    )

    // Every mode produces a distinct directive
    expect(new Set(overlays).size).toBe(4)
    expect(overlays[0]).toContain('1 / 2 / 3+')
    expect(overlays[1]).toContain('--fast')
    expect(overlays[1]).toContain('跳过 `grill-me`')
    expect(overlays[2]).toContain('--boost')
    expect(overlays[2]).toContain('Critic 对抗找茬')
    expect(overlays[2]).toContain('内核自动注入 `diff`')
    expect(overlays[3]).toContain('--teamwork')
    expect(overlays[3]).toContain('blockedBy')

    // Headless / non-interactive host explicitly disables grill-me clarification
    const headlessOverlay = buildModeOverlay('swarm', {
      hasUserQuestions: false,
      hasNotebookRecall: false,
    })
    expect(headlessOverlay).toContain('非交互模式')
    expect(headlessOverlay).toContain('无 `notebook_recall`')
  })

  it('A4. enforces strict token-footprint ceilings (>75% leaner than raw Antigravity skills) and zero CR/bloat', () => {
    const coordFull = buildCoordinatorProtocol({
      mode: 'boost',
      hasUserQuestions: true,
      hasNotebookRecall: true,
    })
    const workerPrompt = buildWorkerProtocol({
      name: 'worker-1',
      role: 'worker',
      workspaceMode: 'tree',
      workspacePath: '/workspace/.dsh-swarm/worktrees/worker-1',
      tier: 'boost',
    })
    const verifierPrompt = buildWorkerProtocol({
      name: 'verifier',
      role: 'verifier',
      workspaceMode: 'inherit',
      workspacePath: '/workspace',
      tier: 'boost',
    })
    const criticPrompt = buildWorkerProtocol({
      name: 'critic',
      role: 'critic',
      workspaceMode: 'inherit',
      workspacePath: '/workspace',
      tier: 'boost',
    })

    // Crowded mid-flight state: 8 tasks + 4 live members + 6 killed members
    const crowdedState = formatStateContext(
      makeSampleState({
        boardHeadSeq: 42,
        members: [
          makeSampleMember({ name: 'coordinator', role: 'coordinator', workspaceMode: 'inherit' }),
          makeSampleMember({ name: 'w-1', role: 'worker', state: 'working' }),
          makeSampleMember({ name: 'w-2', role: 'worker', state: 'waiting', landed: true }),
          makeSampleMember({ name: 'verifier', role: 'verifier', state: 'waiting', tier: 'boost', workspaceMode: 'inherit' }),
          ...Array.from({ length: 6 }, (_, i) =>
            makeSampleMember({ name: `old-${i + 1}`, state: 'killed', landed: true }),
          ),
        ],
        plan: Array.from({ length: 8 }, (_, i) => ({
          id: `T${i + 1}`,
          title: `模块分片任务 ${i + 1}`,
          owner: i % 2 === 0 ? 'w-1' : 'w-2',
          ...(i > 0 ? { blockedBy: [`T${i}`] } : {}),
          status: i < 5 ? ('done' as const) : ('in_progress' as const),
          attempts: i === 5 ? 2 : 0,
          ...(i === 5 ? { boosted: true } : {}),
        })),
      }),
      'coordinator',
    )

    // Strict LF hygiene (CR = 0) across all generated prompt blocks
    for (const block of [COORDINATOR_PROTOCOL, coordFull, workerPrompt, verifierPrompt, criticPrompt, crowdedState]) {
      expect(block.includes('\r')).toBe(false)
    }

    const coordTokens = estimateBpeTokens(coordFull)
    const workerTokens = estimateBpeTokens(workerPrompt)
    const verifierTokens = estimateBpeTokens(verifierPrompt)
    const criticTokens = estimateBpeTokens(criticPrompt)
    const stateTokens = estimateBpeTokens(crowdedState)

    // Token & character ceilings:
    // Raw Antigravity `native_swarm_coordination` (~4,300 tokens) + `<swarm_worker>` (~1,900 tokens)
    expect(coordFull.length).toBeLessThanOrEqual(2_400)
    expect(coordTokens).toBeLessThanOrEqual(1_050)
    expect(workerPrompt.length).toBeLessThanOrEqual(1_600)
    expect(workerTokens).toBeLessThanOrEqual(700)
    expect(verifierTokens).toBeLessThanOrEqual(700)
    expect(criticTokens).toBeLessThanOrEqual(700)
    expect(crowdedState.length).toBeLessThanOrEqual(900)
    expect(stateTokens).toBeLessThanOrEqual(340)
    expect(crowdedState).toContain('已终止:6')
  })

  it('A5. installs 100% static worker prompt (ZERO dsh-swarm:state <system-reminder> bloat) without leaking into root scope', async () => {
    const ctx = new Context()
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '' })

    try {
      const disposeWorker = installWorkerPrompt(
        ctx,
        {
          name: 'verifier-main',
          role: 'verifier',
          workspaceMode: 'inherit',
          workspacePath: '/repo',
          ownedPaths: ['src/core.ts'],
          tier: 'boost',
        },
        () => makeSampleState({ boardHeadSeq: 5 }),
      )

      const assembled = await ctx.systemPrompt.assemble()
      const promptText = renderPrompt(assembled)
      const ctxText = renderContextSnapshot(assembled)

      expect(promptText).toContain('独立验证者 (@verifier-main)')
      expect(promptText).toContain('`src/core.ts`')
      // Phase C: workers MUST emit ZERO `dsh-swarm:state` runtime context snapshots!
      expect(ctxText).toBe('')

      disposeWorker()
      const after = await ctx.systemPrompt.assemble()
      expect(renderPrompt(after)).not.toContain('独立验证者 (@verifier-main)')
      expect(renderContextSnapshot(after)).toBe('')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('A6. enforces Phase C tool schema trimming (COORDINATOR_ACTIVE_DENY_TOOLS blocks team_task_* + workflow + disarmed /goal; worker blocks get_goal)', () => {
    const coordDeny = COORDINATOR_ACTIVE_DENY_TOOLS as readonly string[]
    for (const tool of ['workflow', 'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update', 'create_goal', 'update_goal', 'get_goal']) {
      expect(coordDeny).toContain(tool)
    }
    expect(coordDeny).not.toContain('notebook_recall')
    expect(coordDeny).not.toContain('ask_user_question')

    const workerDeny = COMPETING_WORKER_DENY_TOOLS as readonly string[]
    expect(workerDeny).toContain('get_goal')
    expect(workerDeny).toContain('notebook_recall')
    expect(workerDeny).toContain('workflow')
    expect(workerDeny).toContain('team_task_create')

    // Confirm contextMode:'diff' avoids full history token inflation compared to naive fork copy
    const diffCriticPrompt = buildWorkerProtocol({
      name: 'critic-diff',
      role: 'critic',
      workspaceMode: 'inherit',
      workspacePath: '/repo',
      tier: 'boost',
      contextMode: 'diff',
      baseSha: 'deadbeef123456',
    })
    const simulatedForkHistoryTokens = estimateBpeTokens('author step history... '.repeat(400))
    const diffPromptTokens = estimateBpeTokens(diffCriticPrompt)
    expect(diffPromptTokens).toBeLessThan(700)
    expect(diffPromptTokens).toBeLessThan(simulatedForkHistoryTokens * 0.35)
  })

  it('A7. injects static availableAgents inside buildModeOverlay with 0 Turn 2+ systemUpdates delta and <=2,400 char ceiling', async () => {
    const agents = [
      { id: 'dsh', kind: 'dsh' as const, env: 'host' as const, displayName: 'DSH', available: true, supportsResume: true, supportsReadOnly: true, supportsStreaming: true, strengths: '内置主引擎' },
      { id: 'claude', kind: 'claude' as const, env: 'host' as const, displayName: 'Claude', available: true, supportsResume: true, supportsReadOnly: true, supportsStreaming: true, strengths: 'UI/重构' },
      { id: 'wsl:codex', kind: 'codex' as const, env: 'wsl' as const, displayName: 'Codex WSL', available: true, supportsResume: true, supportsReadOnly: true, supportsStreaming: true, strengths: '算法/单测' },
    ]
    const coordFull = buildCoordinatorProtocol({
      mode: 'swarm',
      hasUserQuestions: true,
      hasNotebookRecall: true,
      availableAgents: agents,
    })
    expect(coordFull).toContain('`claude`')
    expect(coordFull).toContain('`wsl:codex`')
    expect(coordFull.length).toBeLessThanOrEqual(2_400)
    expect(coordFull).not.toContain('tools.swarm(')
    for (const mode of ['teamwork', 'fast', 'swarm', 'boost'] as const) {
      const program = buildCoordinatorProtocol({
        mode, ptc: true, hasUserQuestions: true, hasNotebookRecall: false,
        availableAgents: Array.from({ length: 6 }, (_, i) => ({
          ...agents[2], id: 'wsl:runner-' + i, strengths: '多模块分析与代码质量复核',
        })),
      })
      expect(program.length).toBeLessThanOrEqual(2_400)
      expect(program).toContain('tools.swarm(')
      expect(program).not.toContain('无 `notebook_recall`')
    }

    const ctx = new Context()
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '' })
    try {
      const data = await ctx.sessionData.create({
        id: SessionId('cache-agents-1'),
        version: 4,
        createdAt: Date.now(),
        cwd: process.cwd(),
        isSeeded: false,
      })
      const session = Session.fromData(data, { mode: 'create' })
      const liveState = makeSampleState({ boardHeadSeq: 1 })
      installCoordinatorPrompt(
        ctx,
        { mode: 'swarm', hasUserQuestions: true, hasNotebookRecall: true, availableAgents: agents },
        () => liveState,
      )
      const turn1 = await ctx.systemPrompt.assemble({ session })
      const updates1 = turn1.systemUpdates(false)
      expect(updates1).toHaveLength(1)
      for (const u of updates1) {
        session.append('system/message', { turn: 1, step: 1, message: u.message }, u.intent)
      }
      const turn2 = await ctx.systemPrompt.assemble({ session })
      expect(turn2.systemUpdates(false)).toEqual([])
      expect(renderPrompt(turn2)).toContain('`wsl:codex`')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

// ===========================================================================
// PART B: 5 End-to-End Multi-Turn Scripted Cordis + Mock-LLM Scenario Evals
// ===========================================================================

describe('Part B: 5 signature multi-turn /handoff scenario evaluations', () => {
  it('Scenario 1 (1-file trivial fast-path): executes inline with 0 spawned workers and minimal turns', async () => {
    await withTempEvalDirs('dsh-eval-s1-fastpath-', async ({ workspaceDir, sessionsDir }) => {
      mkdirSync(join(workspaceDir, 'src'), { recursive: true })
      const targetFile = join(workspaceDir, 'src', 'version.ts')
      writeFileSync(targetFile, 'export const VERSION = "1.0.0"\n', 'utf8')

      let coordStep = 0
      let observedFastPathRule = false

      const h = await bootEvalHarness({
        sessionsDir,
        responder: async (req) => {
          const allText = flattenRequestText(req)
          if (allText.includes('1 / 2 / 3+ 自适应规模')) {
            observedFastPathRule = true
          }
          coordStep += 1
          if (coordStep === 1) {
            // Follow 1-file fast-path rule: edit directly without spawning any worker, then close [done]
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: targetFile,
                    content: 'export const VERSION = "1.0.1"\n',
                  },
                },
                {
                  name: 'post_message',
                  args: {
                    text: '[done] 单文件 src/version.ts 版本号已直改更新为 1.0.1 并完成自检。',
                  },
                },
              ],
            }
          }
          return {
            kind: 'text',
            text: '已完成 `src/version.ts` 版本号更新（`1.0.0` -> `1.0.1`），无需额外生成子代理。',
          }
        },
      })

      try {
        const root = await h.createRootAgent('eval-root-s1', workspaceDir)
        const res = await h.runCommand(root.agent, '/handoff 将 src/version.ts 中的 VERSION 更新为 1.0.1')
        expect(res.kind).toBe('success')

        await waitForCondition(() => h.getSwarmState(root.agent)?.status === 'done')
        await root.agent.whenIdle()

        const state = h.getSwarmState(root.agent)!
        expect(observedFastPathRule).toBe(true)
        // Zero unnecessary worker fan-out!
        expect(state.members).toHaveLength(1)
        expect(state.members[0].name).toBe('coordinator')
        expect(readFileSync(targetFile, 'utf8')).toBe('export const VERSION = "1.0.1"\n')
        expect(coordStep).toBe(2)

        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it(
    'Scenario 2 (3-slice teamwork + [checkpoint] + read-only verifier + land + kill): orchestrates parallel Git worktrees with 0 coordinator CC wakeups',
    async () => {
      await withTempEvalDirs('dsh-eval-s2-teamwork-', async ({ workspaceDir, sessionsDir }) => {
        initGitRepo(workspaceDir, {
          'src/index.ts': 'export const placeholder = true\n',
        })

        let coordStep = 0
        let verifierSawReadOnlyTools = false
        let verifierDereferencedSeqs = false
        let verifierReadBoardFull = false
        let verifierActuallyReadSeq = 1
        const workerSteps: Record<string, number> = {}

      const h = await bootEvalHarness({
        sessionsDir,
        swarmConfig: {
          defaultWorkspace: 'tree',
          boostModel: 'mock/boost-pro',
          maxActiveWorkers: 4,
        },
        responder: async (req) => {
          const text = flattenRequestText(req)
          const toolNames = (req.tools ?? []).map(t => t.name)

          // 1. Entrypoint slice worker (`w-core`) -> emits [checkpoint] then [done] to @verifier
          if (isWorkerSession(req, 'w-core')) {
            workerSteps['w-core'] = (workerSteps['w-core'] ?? 0) + 1
            const mySince = highestDeliveredSeq(text, 1)
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/index.ts',
                    content: 'export { add } from "./add.js"\nexport { mul } from "./mul.js"\n',
                  },
                },
                {
                  name: 'post_message',
                  args: {
                    text: '[checkpoint] 入口契约 src/index.ts 已落盘（导出 add/mul 签名）',
                  },
                },
                {
                  name: 'post_message',
                  args: {
                    text: '@verifier [done] T1 入口模块已完成并自检通过',
                  },
                },
                { name: 'swarm_wait', args: { since: mySince } },
              ],
            }
          }

          // 2. Parallel slice `w-add` -> writes brand-new file in isolated worktree -> peer handoff to @verifier only!
          if (isWorkerSession(req, 'w-add')) {
            workerSteps['w-add'] = (workerSteps['w-add'] ?? 0) + 1
            const mySince = highestDeliveredSeq(text, 1)
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/add.ts',
                    content: 'export function add(a: number, b: number): number {\n  return a + b\n}\n',
                  },
                },
                {
                  name: 'post_message',
                  args: {
                    text: '@verifier [done] T2 src/add.ts 实现与单测通过',
                  },
                },
                { name: 'swarm_wait', args: { since: mySince } },
              ],
            }
          }

          // 3. Parallel slice `w-mul` -> writes brand-new file in isolated worktree -> peer handoff to @verifier only!
          if (isWorkerSession(req, 'w-mul')) {
            workerSteps['w-mul'] = (workerSteps['w-mul'] ?? 0) + 1
            const mySince = highestDeliveredSeq(text, 1)
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/mul.ts',
                    content: 'export function mul(a: number, b: number): number {\n  return a * b\n}\n',
                  },
                },
                {
                  name: 'post_message',
                  args: {
                    text: '@verifier [done] T3 src/mul.ts 实现与单测通过',
                  },
                },
                { name: 'swarm_wait', args: { since: mySince } },
              ],
            }
          }

          // 4. Independent Read-Only `verifier` -> tracks actual read #seq (never blind board_head_seq!), verifies 0 write tools, dereferences #seq pointers, posts PASS
          if (isWorkerSession(req, 'verifier')) {
            workerSteps.verifier = (workerSteps.verifier ?? 0) + 1
            verifierSawReadOnlyTools = READONLY_ROLE_DENY_TOOLS.every(t => !toolNames.includes(t))
            verifierActuallyReadSeq = Math.max(verifierActuallyReadSeq, highestDeliveredSeq(text, 1))

            const withoutStateTag = text.replace(/<dsh_swarm_state[\s\S]*?<\/dsh_swarm_state>/g, '')
            const hasAllThree =
              withoutStateTag.includes('T1 入口模块已完成') &&
              withoutStateTag.includes('T2 src/add.ts') &&
              withoutStateTag.includes('T3 src/mul.ts')

            if (!hasAllThree) {
              if (!verifierReadBoardFull && workerSteps.verifier > 1) {
                verifierReadBoardFull = true
                return {
                  kind: 'tools',
                  calls: [{ name: 'read_board', args: { since: 0 } }],
                }
              }
              verifierReadBoardFull = false
              return {
                kind: 'tools',
                calls: [{ name: 'swarm_wait', args: { since: verifierActuallyReadSeq } }],
              }
            }

            if (!verifierDereferencedSeqs) {
              verifierDereferencedSeqs = true
              return {
                kind: 'tools',
                calls: [{ name: 'read_board', args: { seqs: [3, 4, 6] } }],
              }
            }

            return {
              kind: 'tools',
              calls: [
                {
                  name: 'post_message',
                  args: {
                    text: '@coordinator [done] PASS 已按全契约核查 #3 #4 #6，三切片接口与边界测试 100% 通过',
                  },
                },
                { name: 'swarm_wait', args: { since: verifierActuallyReadSeq } },
              ],
            }
          }

          // 5. Root Coordinator
          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      {
                        id: 'T1',
                        title: '核心入口与导出契约',
                        owner: 'w-core',
                        ownedPaths: ['src/index.ts'],
                        acceptance: '导出 add 与 mul 并发布 [checkpoint]',
                        status: 'in_progress',
                      },
                      {
                        id: 'T2',
                        title: '加法模块切片',
                        owner: 'w-add',
                        blockedBy: ['T1'],
                        ownedPaths: ['src/add.ts'],
                        acceptance: 'add(a,b) 精确返回 a+b',
                        status: 'in_progress',
                      },
                      {
                        id: 'T3',
                        title: '乘法模块切片',
                        owner: 'w-mul',
                        blockedBy: ['T1'],
                        ownedPaths: ['src/mul.ts'],
                        acceptance: 'mul(a,b) 精确返回 a*b',
                        status: 'in_progress',
                      },
                    ],
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'verifier',
                    role: 'verifier',
                    workspace: 'inherit',
                    brief: '全契约核查 w-core / w-add / w-mul 的工作树产出，全部通过后 @coordinator [done] PASS。',
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'w-core',
                    workspace: 'tree',
                    ownedPaths: ['src/index.ts'],
                    brief: '负责 src/index.ts 入口契约，先发 [checkpoint] 再 @verifier [done]。',
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'w-add',
                    workspace: 'tree',
                    ownedPaths: ['src/add.ts'],
                    brief: '负责新建 src/add.ts，完成后 @verifier [done]。',
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'w-mul',
                    workspace: 'tree',
                    ownedPaths: ['src/mul.ts'],
                    brief: '负责新建 src/mul.ts，完成后 @verifier [done]。',
                  },
                },
                { name: 'swarm_wait', args: { since: 0 } },
              ],
            }
          }

          if (coordStep === 2) {
            // Woken ONLY once by @verifier [done] PASS! Land all 3 worktrees BEFORE killing, update plan, close [done]
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'land', name: 'w-core' } },
                { name: 'swarm', args: { action: 'land', name: 'w-add' } },
                { name: 'swarm', args: { action: 'land', name: 'w-mul' } },
                { name: 'swarm', args: { action: 'kill', name: 'w-core' } },
                { name: 'swarm', args: { action: 'kill', name: 'w-add' } },
                { name: 'swarm', args: { action: 'kill', name: 'w-mul' } },
                { name: 'swarm', args: { action: 'kill', name: 'verifier' } },
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      { id: 'T1', title: '核心入口与导出契约', status: 'done' },
                      { id: 'T2', title: '加法模块切片', status: 'done' },
                      { id: 'T3', title: '乘法模块切片', status: 'done' },
                    ],
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '[done] 三切片 Teamwork 并行研发、Verifier 验收与工作树合入全部完成。' },
                },
              ],
            }
          }

          return {
            kind: 'text',
            text: '三模块计算引擎已并行构建、独立验收并合入主工作树（`src/index.ts`, `src/add.ts`, `src/mul.ts`）。',
          }
        },
      })

        let root: AgentHandle | undefined
        try {
          root = await h.createRootAgent('eval-root-s2', workspaceDir)
          const res = await h.runCommand(root.agent, '/handoff --team 并行构建三模块计算引擎')
          expect(res.kind).toBe('success')

          await waitForHandoffDone(h, root.agent, 20_000)
          await root.agent.whenIdle()

        const state = h.getSwarmState(root.agent)!
        expect(verifierSawReadOnlyTools).toBe(true)
        expect(verifierDereferencedSeqs).toBe(true)
        expect(state.plan.every(t => t.status === 'done')).toBe(true)
        expect(state.board.some(b => b.tag === 'checkpoint')).toBe(true)

        // Strict zero-CC proof: excluding coordinator's own brief text, ONLY @verifier's final [done] PASS ever mentioned @coordinator!
        const coordMentions = state.board.filter(b => b.author !== 'coordinator' && b.mentions.includes('coordinator'))
        expect(coordMentions).toHaveLength(1)
        expect(coordMentions[0]?.author).toBe('verifier')
        // Coordinator takes 3 steps normally (kickoff + land/kill/close + summary), or 4 if `@verifier`'s
        // wakeup `followup` raced right behind `swarm_wait` returning `wokeImmediately: true` under heavy CPU load.
        expect(coordStep).toBeGreaterThanOrEqual(3)
        expect(coordStep).toBeLessThanOrEqual(4)

        // All 3 files (1 modified + 2 brand-new untracked files) landed into main repo BEFORE worktrees were removed!
        expect(readFileSync(join(workspaceDir, 'src', 'index.ts'), 'utf8')).toContain('export { add }')
        expect(readFileSync(join(workspaceDir, 'src', 'add.ts'), 'utf8')).toContain('return a + b')
        expect(readFileSync(join(workspaceDir, 'src', 'mul.ts'), 'utf8')).toContain('return a * b')

        // All worker worktree directories pruned cleanly on kill
        for (const wtName of ['w-core', 'w-add', 'w-mul']) {
          expect(existsSync(join(workspaceDir, '.dsh-swarm', 'worktrees', wtName))).toBe(false)
        }

        } finally {
          if (root !== undefined) {
            await h.runCommand(root.agent, '/handoff cancel').catch(() => {})
            await root.dispose().catch(() => {})
          }
          await h.dispose()
        }
      })
    },
    30_000,
  )

  it(
    'Scenario 3 (boost deep-dive): 2x verification failure -> escalates to forked boost critic + boost model -> fix -> verifier PASS',
    async () => {
    await withTempEvalDirs('dsh-eval-s3-boost-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir, {
        'src/bucket.ts': 'export function clampTokens(n: number): number { return n }\n',
      })

      let coordStep = 0
      let workerRound = 0
      let verifierRound = 0
      let criticSawReadOnly = false
      let criticModelUsed = ''
      const workerModelsByRound: string[] = []

      const h = await bootEvalHarness({
        sessionsDir,
        swarmConfig: {
          defaultWorkspace: 'tree',
          boostModel: 'mock/boost-pro',
          boostReasoningEffort: 'high',
        },
        responder: async (req) => {
          const text = flattenRequestText(req)
          const toolNames = (req.tools ?? []).map(t => t.name)

          // 1. Author `w-bucket` across 3 rounds (v1 buggy -> v2 still buggy -> v3 fixed after forked critic challenge)
          if (isWorkerSession(req, 'w-bucket')) {
            workerRound += 1
            workerModelsByRound.push(`${req.provider}/${req.model}`)
            const mySince = highestDeliveredSeq(text, 1)

            if (workerRound === 1) {
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'write',
                    args: {
                      file_path: 'src/bucket.ts',
                      content: 'export function clampTokens(n: number, max = 100): number { return Math.min(n, max) }\n',
                    },
                  },
                  { name: 'post_message', args: { text: '@verifier [done] v1 已限制上限 max' } },
                  { name: 'swarm_wait', args: { since: mySince } },
                ],
              }
            }

            if (workerRound === 2) {
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'write',
                    args: {
                      file_path: 'src/bucket.ts',
                      content: 'export function clampTokens(n: number, max = 100): number { return Math.max(0, Math.min(n, max)) }\n',
                    },
                  },
                  { name: 'post_message', args: { text: '@verifier [done] v2 已补齐负数下界 0' } },
                  { name: 'swarm_wait', args: { since: mySince } },
                ],
              }
            }

            // Round 3: Boosted model + Critic's NaN/Infinity root-cause prescription!
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/bucket.ts',
                    content:
                      'export function clampTokens(n: number, max = 100): number {\n  if (!Number.isFinite(n)) return 0\n  return Math.max(0, Math.min(Math.trunc(n), max))\n}\n',
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '@verifier [done] v3 已按 critic-bucket 根因修复 NaN/Infinity 与浮点截断' },
                },
                { name: 'swarm_wait', args: { since: mySince } },
              ],
            }
          }

          // 2. Forked Read-Only `critic-bucket` (`role: 'critic', tier: 'boost', fork: 'w-bucket'`)
          if (isWorkerSession(req, 'critic-bucket')) {
            criticSawReadOnly = READONLY_ROLE_DENY_TOOLS.every(t => !toolNames.includes(t))
            criticModelUsed = `${req.provider}/${req.model}`
            const mySince = highestDeliveredSeq(text, 1)
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'post_message',
                  args: {
                    text: '@w-bucket [blocked] 根因诊断 src/bucket.ts:L1 (#5 #6)：`Math.min(NaN, max)` 返回 `NaN` 且未做整数截断，需先判断 `!Number.isFinite(n)` 返回 0 再 `Math.trunc(n)`。',
                  },
                },
                { name: 'swarm_wait', args: { since: mySince } },
              ],
            }
          }

          // 3. Full-Contract `verifier` (fails Round 1 -> peer @w-bucket; fails Round 2 -> escalates @coordinator; passes Round 3!)
          if (isWorkerSession(req, 'verifier')) {
            verifierRound += 1
            const mySince = highestDeliveredSeq(text, 1)
            if (verifierRound === 1) {
              // Startup brief turn: park waiting for w-bucket's first [done]
              if (!text.includes('v1 已限制上限')) {
                return { kind: 'tools', calls: [{ name: 'swarm_wait', args: { since: mySince } }] }
              }
            }

            if (text.includes('v3 已按 critic-bucket 根因修复')) {
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'post_message',
                    args: {
                      text: '@coordinator [done] PASS 全量契约测试（上界/负数/NaN/Infinity/浮点截断）全部通过',
                    },
                  },
                  { name: 'swarm_wait', args: { since: mySince } },
                ],
              }
            }

            if (text.includes('v2 已补齐负数下界')) {
              // 2nd failure -> escalate to @coordinator for Boost + Critic loop!
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'post_message',
                    args: {
                      text: '@coordinator [blocked] T1 连续第 2 次验证失败（`clampTokens(NaN)` 返回 `NaN` 且浮点未截断），请求启动 Boost Critic 攻坚。',
                    },
                  },
                  { name: 'swarm_wait', args: { since: mySince } },
                ],
              }
            }

            // 1st failure -> direct peer feedback to @w-bucket (no @coordinator CC!)
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'post_message',
                  args: { text: '@w-bucket [blocked] 第 1 次验收未通过：`clampTokens(-5)` 返回 -5，未夹断负数边界。' },
                },
                { name: 'swarm_wait', args: { since: mySince } },
              ],
            }
          }

          // 4. Root Coordinator
          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      {
                        id: 'T1',
                        title: '修复令牌桶边界夹断函数',
                        owner: 'w-bucket',
                        ownedPaths: ['src/bucket.ts'],
                        acceptance: '覆盖上下界、负数、NaN/Infinity 与整数截断',
                        status: 'in_progress',
                        attempts: 0,
                      },
                    ],
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'verifier',
                    role: 'verifier',
                    workspace: 'inherit',
                    brief: '全契约核查 src/bucket.ts 边界条件；若连续失败 2 次请 @coordinator 升级 Boost。',
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'w-bucket',
                    workspace: 'tree',
                    tier: 'default',
                    ownedPaths: ['src/bucket.ts'],
                    brief: '修复 src/bucket.ts 的 clampTokens 边界逻辑并交 @verifier 验收。',
                  },
                },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }

          if (coordStep === 2) {
            // Escalate after 2x failure: record attempts=2 (auto boosted), switch w-bucket to tier:'boost', spawn forked critic!
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      {
                        id: 'T1',
                        title: '修复令牌桶边界夹断函数',
                        owner: 'w-bucket',
                        status: 'in_progress',
                        attempts: 2,
                      },
                    ],
                  },
                },
                {
                  name: 'swarm',
                  args: { action: 'model', name: 'w-bucket', tier: 'boost' },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'critic-bucket',
                    role: 'critic',
                    tier: 'boost',
                    workspace: 'inherit',
                    fork: 'w-bucket',
                    brief: '分叉自 w-bucket 历史，对抗性定位连续 2 次失败根因并直接 @w-bucket 给出最小修复方案。',
                  },
                },
                { name: 'swarm_wait', args: { since: highestDeliveredSeq(text, 6) } },
              ],
            }
          }

          if (coordStep === 3) {
            // Verifier PASS -> land w-bucket, kill workers, mark plan done, post closing [done]
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'land', name: 'w-bucket' } },
                { name: 'swarm', args: { action: 'kill', name: 'w-bucket' } },
                { name: 'swarm', args: { action: 'kill', name: 'critic-bucket' } },
                { name: 'swarm', args: { action: 'kill', name: 'verifier' } },
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      { id: 'T1', title: '修复令牌桶边界夹断函数', status: 'done', attempts: 2, boosted: true },
                    ],
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '[done] Boost 四步攻坚闭环完成，clampTokens 全契约验收通过并合入主树。' },
                },
              ],
            }
          }

          return {
            kind: 'text',
            text: '通过 Boost 分叉质询（`@critic-bucket`）定位并修复了 `NaN/Infinity` 与浮点截断边界，现已合入 `src/bucket.ts`。',
          }
        },
      })

      let root: AgentHandle | undefined
      try {
        root = await h.createRootAgent('eval-root-s3', workspaceDir)
        const res = await h.runCommand(root.agent, '/handoff --boost 修复高并发令牌桶边界计算')
        expect(res.kind).toBe('success')

        await waitForHandoffDone(h, root.agent, 8_000)
        await root.agent.whenIdle()

        const state = h.getSwarmState(root.agent)!
        expect(criticSawReadOnly).toBe(true)
        expect(criticModelUsed).toBe('mock/boost-pro')
        // Round 1 & 2 ran on default-fast; Round 3 after 2x failure escalated to boost-pro!
        expect(workerModelsByRound).toEqual(['mock/default-fast', 'mock/default-fast', 'mock/boost-pro'])
        expect(state.metrics.boostEscalations).toBeGreaterThanOrEqual(1)
        expect(state.plan[0].boosted).toBe(true)
        expect(state.plan[0].status).toBe('done')

        // Verify critic-bucket was genuinely forked (`isSeeded: true`, `parentSession === wBucket.sessionId`)
        const wBucket = state.members.find(m => m.name === 'w-bucket')!
        const critic = state.members.find(m => m.name === 'critic-bucket')!
        expect(critic.forkedFrom).toBe('w-bucket')
        const obsCritic = await h.ctx.sessionQuery.observeSession(SessionId(critic.sessionId!), {
          projectionMode: 'none',
        })
        try {
          expect(obsCritic.data.header.isSeeded).toBe(true)
          expect(obsCritic.data.header.parentSession).toBe(SessionId(wBucket.sessionId!))
        } finally {
          obsCritic[Symbol.dispose]()
        }

        // Root coordinator stayed on mock/default-fast the entire time
        expect(root.agent.model.current()?.model).toBe('default-fast')
        expect(readFileSync(join(workspaceDir, 'src', 'bucket.ts'), 'utf8')).toContain('Number.isFinite(n)')

      } finally {
        if (root !== undefined) {
          await h.runCommand(root.agent, '/handoff cancel').catch(() => {})
          await root.dispose().catch(() => {})
        }
        await h.dispose()
      }
    })
    },
    20_000,
  )

  it(
    'Scenario 4 (ambiguous prompt grill-me gate): asks <=3 (推荐) choices on interactive root and skips cleanly on --fast & headless',
    async () => {
    // 4A: Interactive Root -> calls ask_user_question with <=3 questions & (推荐) top option; side workers have ask_user_question denied!
    await withTempEvalDirs('dsh-eval-s4a-grill-', async ({ workspaceDir, sessionsDir }) => {
      let coordStep = 0
      let workerHadAskTool = true

      const h = await bootEvalHarness({
        sessionsDir,
        withUserQuestions: true,
        swarmConfig: { defaultWorkspace: 'inherit' },
        responder: async (req) => {
          const text = flattenRequestText(req)
          const toolNames = (req.tools ?? []).map(t => t.name)

          if (isWorkerSession(req, 'w-auth')) {
            workerHadAskTool = toolNames.includes('ask_user_question')
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: join(workspaceDir, 'auth-config.json'),
                    content: '{"strategy":"jwt-http-only","refresh":true}\n',
                  },
                },
                { name: 'post_message', args: { text: '@coordinator [done] 已按澄清锁定的 JWT HttpOnly 方案落盘' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          coordStep += 1
          if (coordStep === 1) {
            expect(toolNames).toContain('ask_user_question')
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'ask_user_question',
                  args: {
                    questions: [
                      {
                        id: 'token_storage',
                        header: '凭证存储',
                        question: '鉴权重构采用哪种会话存储方案？',
                        options: [
                          { label: '(推荐) JWT + HttpOnly Cookie', description: '防 XSS 且无服务端有状态锁' },
                          { label: 'Redis Session ID', description: '需额外维护 Redis 连接' },
                        ],
                      },
                      {
                        id: 'refresh_rotation',
                        header: '刷新策略',
                        question: '是否启用 Refresh Token 滚动刷新？',
                        options: [
                          { label: '(推荐) 启用滚动刷新', description: '安全性更高' },
                          { label: '仅固定过期时间', description: '实现最简' },
                        ],
                      },
                    ],
                  },
                },
              ],
            }
          }

          if (coordStep === 2) {
            // User's selected answers arrived in tool result -> lock spec & dispatch worker
            expect(text).toContain('(推荐) JWT + HttpOnly Cookie')
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'w-auth',
                    workspace: 'inherit',
                    ownedPaths: ['auth-config.json'],
                    brief: '用户已确认采用 JWT + HttpOnly Cookie + 滚动刷新，写入 auth-config.json 后 @coordinator [done]。',
                  },
                },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          if (coordStep === 3) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'kill', name: 'w-auth' } },
                { name: 'post_message', args: { text: '[done] 鉴权配置已按用户澄清边界完成落盘。' } },
              ],
            }
          }

          return { kind: 'text', text: '鉴权模块已按您确认的 JWT + HttpOnly 方案完成配置。' }
        },
      })

      try {
        const root = await h.createRootAgent('eval-root-s4a', workspaceDir)
        await h.runCommand(root.agent, '/handoff 重构鉴权模块')

        await waitForCondition(() => h.getSwarmState(root.agent)?.status === 'done')
        await root.agent.whenIdle()

        expect(h.askedQuestions).toHaveLength(1)
        expect(h.askedQuestions[0].length).toBeLessThanOrEqual(3)
        expect(h.askedQuestions[0][0].options?.[0]?.label.startsWith('(推荐)')).toBe(true)
        expect(workerHadAskTool).toBe(false)
        expect(JSON.parse(readFileSync(join(workspaceDir, 'auth-config.json'), 'utf8')).strategy).toBe('jwt-http-only')

        await root.dispose()
      } finally {
        await h.dispose()
      }
    })

    // 4B: `--fast` & Headless One-Shot -> skips grill-me (0 ask_user_question calls) and finishes cleanly
    await withTempEvalDirs('dsh-eval-s4b-headless-', async ({ workspaceDir, sessionsDir }) => {
      let step = 0
      let sawSkipGrillDirective = false

      const h = await bootEvalHarness({
        sessionsDir,
        withUserQuestions: false,
        withHeadlessAppExit: true,
        swarmConfig: { defaultWorkspace: 'inherit' },
        responder: async (req) => {
          const sysText = flattenRequestText(req)
          if (sysText.includes('非交互模式') && sysText.includes('--fast')) {
            sawSkipGrillDirective = true
          }
          step += 1
          if (step === 1) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: join(workspaceDir, 'fast-auth.json'),
                    content: '{"assumed":"jwt-default"}\n',
                  },
                },
                { name: 'post_message', args: { text: '[done] Headless --fast 自动锁定默认假设并完成交付。' } },
              ],
            }
          }
          return { kind: 'text', text: 'Headless 极速模式已完成。' }
        },
      })

      let root: AgentHandle | undefined
      try {
        const createdRoot = await h.createRootAgent('eval-root-s4b', workspaceDir)
        root = createdRoot
        // Drive via raw user message `/handoff --fast ...` to verify headless `agent/inbox/claimed` + `agent/pre-step` path!
        createdRoot.agent.followup(
          createUserMessage({
            content: [{ type: 'text', text: '/handoff --fast 重构鉴权模块' }],
            source: { kind: 'user' },
          }),
        )

        await waitForCondition(() => h.getSwarmState(createdRoot.agent)?.status === 'done')
        await createdRoot.agent.whenIdle()

        expect(sawSkipGrillDirective).toBe(true)
        expect(h.askedQuestions).toHaveLength(0)
        expect(existsSync(join(workspaceDir, 'fast-auth.json'))).toBe(true)

      } finally {
        if (root !== undefined) {
          await h.runCommand(root.agent, '/handoff cancel').catch(() => {})
          await root.dispose().catch(() => {})
        }
        await h.dispose()
      }
    })
    },
    20_000,
  )

  it(
    'Scenario 5 (LLMnotBook coexistence contract): root stays on default model + main CWD keeping notebook_recall grant valid while workers use isolated worktrees + boost model',
    async () => {
    await withTempEvalDirs('dsh-eval-s5-llmnotbook-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir, {
        'src/cache.ts': 'export const placeholder = null\n',
      })

      const recallAuditLog: Array<{
        sessionId: string
        origin: string | undefined
        cwd: string | undefined
        provider: string | undefined
        model: string | undefined
        query: string
        allowed: boolean
      }> = []

      let coordStep = 0
      let rootModelSwitchRejected = false
      let workerSawNotebookTool = true
      let workerCwd = ''
      let workerModel = ''

      const h = await bootEvalHarness({
        sessionsDir,
        swarmConfig: {
          defaultWorkspace: 'tree',
          boostModel: 'mock/boost-pro',
        },
        withNotebookRecallForRoot: {
          rootCwd: workspaceDir,
          authorizedProvider: 'mock',
          authorizedModel: 'default-fast',
          onRecall: entry => recallAuditLog.push(entry),
        },
        responder: async (req) => {
          const text = flattenRequestText(req)
          const toolNames = (req.tools ?? []).map(t => t.name)

          // Worktree worker (`origin: 'side'`, `tier: 'boost'`)
          if (isWorkerSession(req, 'w-cache')) {
            workerSawNotebookTool = toolNames.includes('notebook_recall')
            workerModel = `${req.provider}/${req.model}`
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/cache.ts',
                    content:
                      '// Grounded in [aabbccddeeff001122334455#12 · 0123456789abcdef01234567:L18]\nexport const CACHE_POLICY = { eviction: "LRU+TTL", maxItems: 256 } as const\n',
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '@coordinator [done] 已按任务约束在隔离工作树实现 LRU+TTL 缓存层' },
                },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          coordStep += 1
          if (coordStep === 1) {
            // Pre-plan: recall project memory on Root Coordinator AND test guard against switching coordinator's own model
            expect(toolNames).toContain('notebook_recall')
            return {
              kind: 'tools',
              calls: [
                { name: 'notebook_recall', args: { query: '缓存层策略' } },
                { name: 'swarm', args: { action: 'model', name: 'coordinator', tier: 'boost' } },
              ],
            }
          }

          if (coordStep === 2) {
            if (text.includes('禁止切换根协调者模型')) {
              rootModelSwitchRejected = true
            }
            expect(text).toContain('[aabbccddeeff001122334455#12 · 0123456789abcdef01234567:L18]')
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'w-cache',
                    workspace: 'tree',
                    tier: 'boost',
                    ownedPaths: ['src/cache.ts'],
                    brief:
                      '依据项目记忆 [aabbccddeeff001122334455#12 · 0123456789abcdef01234567:L18]（LRU + TTL 双淘汰，容量 256）实现 src/cache.ts，完成后 @coordinator [done]。',
                  },
                },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          if (coordStep === 3) {
            // Post-swarm: land worktree, kill worker, verify `notebook_recall` grant is STILL 100% intact on root, then close [done]!
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'land', name: 'w-cache' } },
                { name: 'swarm', args: { action: 'kill', name: 'w-cache' } },
                { name: 'notebook_recall', args: { query: '@due' } },
                {
                  name: 'post_message',
                  args: { text: '[done] 缓存层已按 LLMnotBook 历史决策验收并合入主仓库工作区。' },
                },
              ],
            }
          }

          return {
            kind: 'text',
            text: '已依据历史决策 `[aabbccddeeff001122334455#12 · 0123456789abcdef01234567:L18]` 完成 `src/cache.ts`（LRU+TTL，容量 256）并合入主工作区。',
          }
        },
      })

      let root: AgentHandle | undefined
      try {
        const createdRoot = await h.createRootAgent('eval-root-s5', workspaceDir)
        root = createdRoot
        const res = await h.runCommand(createdRoot.agent, '/handoff --boost 延续历史架构决策实现缓存层')
        expect(res.kind).toBe('success')

        await waitForCondition(() => h.getSwarmState(createdRoot.agent)?.status === 'done', 15_000)
        await createdRoot.agent.whenIdle()

        const state = h.getSwarmState(createdRoot.agent)!
        const wCache = state.members.find(m => m.name === 'w-cache')!
        workerCwd = wCache.workspacePath

        // 1. Root coordinator never mutated model or cwd -> BOTH pre-swarm and post-swarm `notebook_recall` succeeded!
        expect(rootModelSwitchRejected).toBe(true)
        expect(root.agent.model.current()).toMatchObject({ provider: 'mock', model: 'default-fast' })
        expect(root.agent.session.header.origin).toBeUndefined()
        expect(root.agent.session.header.parentSession).toBeUndefined()
        expect(recallAuditLog).toHaveLength(2)
        expect(recallAuditLog.every(r => r.allowed)).toBe(true)

        // 2. Worker ran on `mock/boost-pro` inside an isolated worktree whose SHA-256 project hash differs from main repo
        //    (preventing writer.lock contention & notebook noise), and `notebook_recall` was hidden from worker tools!
        expect(workerSawNotebookTool).toBe(false)
        expect(workerModel).toBe('mock/boost-pro')
        expect(cwdProjectHash(workerCwd)).not.toBe(cwdProjectHash(workspaceDir))

        // 3. Verified code with verbatim citation landed into main repo CWD for natural LLMnotBook archiving
        const landedCode = readFileSync(join(workspaceDir, 'src', 'cache.ts'), 'utf8')
        expect(landedCode).toContain('[aabbccddeeff001122334455#12 · 0123456789abcdef01234567:L18]')
        expect(landedCode).toContain('LRU+TTL')

      } finally {
        if (root !== undefined) {
          await h.runCommand(root.agent, '/handoff cancel').catch(() => {})
          await root.dispose().catch(() => {})
        }
        await h.dispose()
      }
    })
    },
    20_000,
  )
})
