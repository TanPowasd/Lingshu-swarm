/**
 * End-to-End Handoff User Journeys & Resilience Suite (`dsh-swarm`).
 *
 * Validates the user's North Star — "形为 Swarm，核为 Handoff：只需一个 /handoff 即可让 AI
 * 独立拆分任务并使用蜂群高质量、高性价比完成交付" — across 4 hard real-world journeys
 * running against real `@deepseek-ai/*` Cordis services, real Git worktrees, real JSONL
 * session persistence, and a deterministic programmable `LlmAdapter`:
 *
 *   1. Full Multi-Slice Teamwork + Boost Escalation (2x rejection -> forked critic + boost tier)
 *      + Conflict-Safe `previewLand` & `land` (worktree preserved on same-line conflict) + `kill`
 *      + closing `[done]` + `/handoff export` Chinese handover summary.
 *   2. Mid-Flight Process Crash & Restart Recovery (`/handoff resume`): dispose entire Cordis
 *      context mid-handoff -> boot fresh Cordis context on same JSONL store -> `/handoff resume`
 *      -> verify roster/plan/board `#seq`/existing Git worktrees reconnect and drive to `[done]`.
 *   3. Mid-Swarm Human Intervention via `/dsh-swarm` RPC `postHumanMessage`:
 *      human posts `@coordinator 暂停 slice-b，改用 JWT 方案` while workers are active ->
 *      coordinator wakes immediately, kills active `slice-b`, spawns `slice-b-jwt`, finishes cleanly.
 *   4. Non-Git Workspace + Headless CLI One-Shot Handoff (`/handoff --fast 修复工具函数`):
 *      ephemeral non-Git dir + `appExit` (no `webServer`) -> proves automatic `inherit` fallback,
 *      `ownedPaths` hard guard blocking out-of-scope edits, headless in-turn `swarm_wait`
 *      (no premature exit), and clean Simplified Chinese completion summary.
 */

import { execFileSync } from 'node:child_process'
import {
  chmodSync,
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
import { dirname, isAbsolute, join, resolve } from 'node:path'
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
  PROJECTION_KEY,
  RPC_CHANNEL,
  type LandPreviewResult,
  type SwarmStateView,
} from '../src/protocol.js'
import { ExternalCliWorkerRunner } from '../src/cli-worker.js'
import { verifyAndLand } from '../src/shadow.js'
import { SwarmStore } from '../src/store.js'
import { LiveTelemetryHub } from '../src/telemetry.js'
import { SwarmWorktreeManager } from '../src/worktree.js'

// ---------------------------------------------------------------------------
// Deterministic Programmable Mock LlmAdapter
// ---------------------------------------------------------------------------

interface PlannedToolCall {
  readonly name: string
  readonly args: Record<string, unknown>
}

type PlannedTurnOutcome =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tools'; readonly text?: string; readonly calls: readonly PlannedToolCall[] }
  | { readonly kind: 'hold'; readonly started: () => void }

type ResponderFn = (
  req: GenerateOptions<string>,
  callIndex: number,
) => PlannedTurnOutcome | Promise<PlannedTurnOutcome>

class JourneyLlmAdapter extends LlmAdapter {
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
      yield { type: 'text-delta', index: 0, text: '协作会话' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '协作会话' } }
      yield { type: 'usage', usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 } }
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

    if (outcome.kind === 'text') {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      if (outcome.text.length > 0) {
        yield { type: 'text-delta', index: 0, text: outcome.text }
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: outcome.text } }
      yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 12, totalTokens: 32 } }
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
      const id = ToolCallId(`jtc-${idx}-${blockIdx}`)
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

    yield { type: 'usage', usage: { inputTokens: 30, outputTokens: 18, totalTokens: 48 } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

// ---------------------------------------------------------------------------
// Real In-Process Cordis Host Harness + Workspace FS Tools
// ---------------------------------------------------------------------------

interface JourneyHarnessOptions {
  readonly sessionsDir: string
  readonly swarmConfig?: Partial<DshSwarmPlugin.Config>
  readonly withWebRpc?: boolean
  readonly withHeadlessAppExit?: boolean
  readonly responder?: ResponderFn
}

interface JourneyHarness {
  readonly ctx: Context
  readonly adapter: JourneyLlmAdapter
  readonly runCommand: (agent: Agent, line: string) => Promise<CommandResult>
  readonly callRpc: (
    endpoint: string,
    payload: unknown,
    peerKind?: 'owner' | 'guest',
  ) => Promise<ConnectionRpcHandlerResult>
  readonly createRootAgent: (id: string, cwd: string) => Promise<AgentHandle>
  readonly resumeRootAgent: (id: string) => Promise<AgentHandle>
  readonly getSwarmState: (agent: Agent) => SwarmStateView | null
  readonly dispose: () => Promise<void>
}

function flattenMessagesText(messages: readonly RequestMessage[]): string {
  const chunks: string[] = []
  for (const m of messages) {
    if ('content' in m && Array.isArray(m.content)) {
      for (const b of m.content) {
        if (b && typeof b === 'object' && 'type' in b) {
          if (b.type === 'text' && 'text' in b) {
            chunks.push(String(b.text))
          } else if (b.type === 'tool-call' && 'arguments' in b) {
            chunks.push(String(b.arguments))
          } else if (b.type === 'tool-result' && 'content' in b && Array.isArray(b.content)) {
            for (const sub of b.content) {
              if (sub && typeof sub === 'object' && 'type' in sub && sub.type === 'text' && 'text' in sub) {
                chunks.push(String(sub.text))
              }
            }
          }
        }
      }
    } else if ('content' in m && typeof m.content === 'string') {
      chunks.push(m.content)
    }
  }
  return chunks.join('\n')
}

function extractLastAssistantText(agent: Agent): string {
  const events = agent.session.snapshotEvents()
  let last = ''
  for (const ev of events) {
    if (ev.type === 'assistant/message') {
      const blocks = ev.data.message.content
      const text = blocks
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
        .map(b => b.text)
        .join('')
        .trim()
      if (text.length > 0) last = text
    }
  }
  return last
}

function registerWorkspaceFsTools(ctx: Context): void {
  const resolveForAgent = (agent: Agent | undefined, rawPath: string): string => {
    const base = agent?.session.header.cwd ?? process.cwd()
    return isAbsolute(rawPath) ? resolve(rawPath) : resolve(base, rawPath)
  }

  ctx.tools.register(defineTool({
    name: 'write',
    host: 'independent',
    description: 'Write content to a file inside agent workspace',
    parameters: {
      file_path: { type: 'string', required: true },
      content: { type: 'string', required: true },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, val) => [{ type: 'text', text: val }],
    },
    execute: async (args, exec) => {
      const target = resolveForAgent(exec.agent, args.file_path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, args.content, 'utf8')
      return `wrote:${args.file_path}`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'edit',
    host: 'independent',
    description: 'Replace substring in a file inside agent workspace',
    parameters: {
      file_path: { type: 'string', required: true },
      old_string: { type: 'string', required: true },
      new_string: { type: 'string', required: true },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, val) => [{ type: 'text', text: val }],
    },
    execute: async (args, exec) => {
      const target = resolveForAgent(exec.agent, args.file_path)
      const prev = existsSync(target) ? readFileSync(target, 'utf8') : ''
      const next = prev.includes(args.old_string) ? prev.replace(args.old_string, args.new_string) : `${prev}${args.new_string}`
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, next, 'utf8')
      return `edited:${args.file_path}`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'apply_patch',
    host: 'independent',
    description: 'Apply structured patch text',
    parameters: {
      input: { type: 'string', required: true },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, val) => [{ type: 'text', text: val }],
    },
    execute: async () => 'patched',
  }))
}

async function bootJourneyHarness(opts: JourneyHarnessOptions): Promise<JourneyHarness> {
  const ctx = new Context()
  const adapter = new JourneyLlmAdapter(opts.responder)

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
  await ctx.plugin(SessionTitleService, {
    fallbackMaxWords: 5,
    fallbackMaxBytes: 40,
    maxTitleBytes: 80,
  })
  await ctx.plugin(GoalService, { defaultMaxGoalRounds: 16 })
  await ctx.plugin(ToolGoal)
  await ctx.plugin(UserQuestionService)
  await ctx.plugin(ToolAskUser)

  registerWorkspaceFsTools(ctx)

  await ctx.plugin(DshSwarmPlugin, {
    defaultWorkspace: 'tree',
    boostModel: 'mock/boost-pro',
    boostReasoningEffort: 'high',
    watchdogIntervalMs: 30_000,
    stallTimeoutMs: 60_000,
    ...opts.swarmConfig,
  })

  const getSwarmState = (agent: Agent): SwarmStateView | null => {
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

  const resumeRootAgent = async (id: string): Promise<AgentHandle> => {
    return ctx.agents.resume({
      resumeSessionId: SessionId(id),
    })
  }

  const callRpc = async (
    endpoint: string,
    payload: unknown,
    peerKind: 'owner' | 'guest' = 'owner',
  ): Promise<ConnectionRpcHandlerResult> => {
    if (rpcHandler === undefined) {
      throw new Error('RPC handler was not registered on /dsh-swarm')
    }
    const peer = { principal: { kind: peerKind } } as never
    return rpcHandler(endpoint, payload, new AbortController().signal, peer)
  }

  const runCommand = async (agent: Agent, line: string): Promise<CommandResult> => {
    const exec = await ctx.commands.execute(agent, line, [], new AbortController().signal)
    if (exec === undefined) throw new Error(`Command failed to resolve: ${line}`)
    return exec.result
  }

  return {
    ctx,
    adapter,
    runCommand,
    callRpc,
    createRootAgent,
    resumeRootAgent,
    getSwarmState,
    async dispose() {
      await ctx.fiber.dispose()
    },
  }
}

function withEphemeralWorkspace<T>(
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
      // best-effort ephemeral cleanup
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

function initGitRepo(workspaceDir: string, initialFiles: Record<string, string>): void {
  git(workspaceDir, ['init'])
  git(workspaceDir, ['config', 'core.autocrlf', 'false'])
  git(workspaceDir, ['config', 'user.name', 'Handoff Journey Bot'])
  git(workspaceDir, ['config', 'user.email', 'journey@dsh-swarm.local'])
  for (const [relPath, content] of Object.entries(initialFiles)) {
    const abs = join(workspaceDir, relPath)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content, 'utf8')
  }
  git(workspaceDir, ['add', '.'])
  git(workspaceDir, ['commit', '-m', 'chore: initial baseline'])
}

async function waitForCondition(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 12_000,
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

// ---------------------------------------------------------------------------
// 4 Hard Real-World End-to-End Handoff Journeys
// ---------------------------------------------------------------------------

describe('dsh-swarm End-to-End Handoff User Journeys', () => {
  it('Journey 1: Full Multi-Slice Teamwork + 2x Rejection Boost Escalation (forked critic + boost tier) + Conflict-Safe previewLand/land + kill + [done] + /handoff export', async () => {
    await withEphemeralWorkspace('dsh-journey-1-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir, {
        'src/shared.ts': 'export const ROUTE_PREFIX = "/v1"\nexport const API_VERSION = "1.0"\n',
        'src/ui-panel.ts': 'export function renderPanel(): string {\n  return "<div>stub</div>"\n}\n',
        'package.json': '{"name":"journey1-app","version":"1.0.0"}\n',
      })
      // Create root node_modules to verify Windows NTFS junction preservation
      mkdirSync(join(workspaceDir, 'node_modules', 'demo-lib'), { recursive: true })
      writeFileSync(
        join(workspaceDir, 'node_modules', 'demo-lib', 'index.js'),
        'module.exports = { ok: true }\n',
        'utf8',
      )

      const rootId = 'root-journey-1'
      let coordStep = 0
      let apiStep = 0
      let uiStep = 0
      let verifierStep = 0
      let criticStep = 0

      let apiWorktreePath = ''
      let uiWorktreePath = ''
      let verifierSawWriteTools = false
      let criticSawWriteTools = false
      let criticInheritedUiHistory = false
      let uiSawBoostModelOnFix = false
      let coordinatorModelStayedDefault = true

      // Track conflict-safe landing observations driven via RPC + tool
      let previewApiResult: LandPreviewResult | undefined
      let previewUiConflictResult: LandPreviewResult | undefined
      let previewUiCleanResult: LandPreviewResult | undefined
      let uiConflictLandResponseText = ''
      let uiWorktreeSurvivedConflict = false
      let rootSharedHadNoConflictMarkersAfterConflict = false

      const h = await bootJourneyHarness({
        sessionsDir,
        withWebRpc: true,
        swarmConfig: {
          defaultWorkspace: 'tree',
          boostModel: 'mock/boost-pro',
          boostReasoningEffort: 'high',
        },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          const rootAg = h.ctx.agents.get(SessionId(rootId))!
          const curState = h.getSwarmState(rootAg)
          const headSeq = curState?.boardHeadSeq ?? 0
          const msgText = flattenMessagesText(req.messages)
          const toolNames = (req.tools ?? []).map(t => t.name)

          // ---------------- Worker: api ----------------
          if (sid.includes('-api-')) {
            apiStep += 1
            const me = curState!.members.find(m => m.name === 'api')!
            apiWorktreePath = me.workspacePath
            if (apiStep === 1) {
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'write',
                    args: {
                      file_path: 'src/api-auth.ts',
                      content: 'import { ROUTE_PREFIX } from "./shared"\nexport const AUTH_ENDPOINT = `${ROUTE_PREFIX}/login`\n',
                    },
                  },
                  {
                    name: 'edit',
                    args: {
                      file_path: 'src/shared.ts',
                      old_string: 'export const ROUTE_PREFIX = "/v1"',
                      new_string: 'export const ROUTE_PREFIX = "/v2/auth"',
                    },
                  },
                  {
                    name: 'post_message',
                    args: {
                      text: '@verifier [checkpoint] api 切片已落地 src/api-auth.ts 并更新 src/shared.ts 路由前缀',
                    },
                  },
                  {
                    name: 'post_message',
                    args: {
                      text: '@verifier [done] api 切片开发完成，新增 src/api-auth.ts',
                    },
                  },
                  { name: 'swarm_wait', args: { since: Math.max(headSeq, 3) } },
                ],
              }
            }
            return {
              kind: 'tools',
              calls: [{ name: 'swarm_wait', args: { since: headSeq } }],
            }
          }

          // ---------------- Worker: ui ----------------
          if (sid.includes('-ui-')) {
            uiStep += 1
            const me = curState!.members.find(m => m.name === 'ui')!
            uiWorktreePath = me.workspacePath

            if (uiStep === 1) {
              // Deliberately ship v1 missing error boundary AND touch same line 1 of src/shared.ts
              // to trigger conflict-safe landing verification later!
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'write',
                    args: {
                      file_path: 'src/ui-panel.ts',
                      content: 'export function renderPanel(): string {\n  return "<section>auth-v1</section>"\n}\n',
                    },
                  },
                  {
                    name: 'edit',
                    args: {
                      file_path: 'src/shared.ts',
                      old_string: 'export const ROUTE_PREFIX = "/v1"',
                      new_string: 'export const ROUTE_PREFIX = "/v2/ui-conflict"',
                    },
                  },
                  {
                    name: 'post_message',
                    args: { text: '@verifier [done] ui 切片初版完成 (UI_V1_MARKER)' },
                  },
                  { name: 'swarm_wait', args: { since: Math.max(headSeq, 3) } },
                ],
              }
            }

            if (uiStep === 2) {
              // After Verifier rejection #1: add error boundary, still missing retry button
              expect(msgText).toContain('驳回 #1')
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'write',
                    args: {
                      file_path: 'src/ui-panel.ts',
                      content: 'export function renderPanel(err?: string): string {\n  if (err) return `<div class="err">${err}</div>`\n  return "<section>auth-v2</section>"\n}\n',
                    },
                  },
                  {
                    name: 'post_message',
                    args: { text: '@verifier [done] 已补错误边界 (UI_V2_MARKER)，请复检' },
                  },
                  { name: 'swarm_wait', args: { since: headSeq } },
                ],
              }
            }

            if (uiStep === 3) {
              // After Verifier rejection #2 + Boost escalation + Critic feedback!
              if (req.model === 'boost-pro') {
                uiSawBoostModelOnFix = true
              }
              expect(msgText).toContain('根因定位')
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'write',
                    args: {
                      file_path: 'src/ui-panel.ts',
                      content: 'export function renderPanel(err?: string): string {\n  if (err) return `<div class="err">${err}<button>retry</button></div>`\n  return "<section>auth-v3-verified</section>"\n}\n',
                    },
                  },
                  {
                    name: 'post_message',
                    args: { text: '@verifier [done] 已按 Critic 根因补齐重试按钮 (UI_V3_VERIFIED)，请全契约复检' },
                  },
                  { name: 'swarm_wait', args: { since: headSeq } },
                ],
              }
            }

            if (uiStep === 4) {
              // Woken by coordinator after same-line conflict on src/shared.ts:
              // resolve conflict inside the PRESERVED ui worktree!
              expect(msgText).toContain('冲突')
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'write',
                    args: {
                      file_path: 'src/shared.ts',
                      content: 'export const ROUTE_PREFIX = "/v2/auth"\nexport const API_VERSION = "1.0"\n',
                    },
                  },
                  {
                    name: 'post_message',
                    args: { text: '@coordinator [done] 已在保留的工作树中对齐 src/shared.ts，冲突已消除' },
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

          // ---------------- Read-only Verifier ----------------
          if (sid.includes('-verifier-')) {
            if (toolNames.some(n => n === 'write' || n === 'edit' || n === 'apply_patch')) {
              verifierSawWriteTools = true
            }
            const uiPanelPath = uiWorktreePath ? join(uiWorktreePath, 'src', 'ui-panel.ts') : ''
            const uiContent = uiPanelPath && existsSync(uiPanelPath) ? readFileSync(uiPanelPath, 'utf8') : ''
            const apiReady = apiWorktreePath !== '' && existsSync(join(apiWorktreePath, 'src', 'api-auth.ts'))

            if (verifierStep === 0 && uiContent.includes('auth-v1')) {
              verifierStep = 1
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'post_message',
                    args: { text: '@ui 驳回 #1：src/ui-panel.ts 缺少错误边界处理，请修复后提交复检' },
                  },
                  { name: 'swarm_wait', args: { since: headSeq } },
                ],
              }
            }

            if (verifierStep === 1 && uiContent.includes('auth-v2')) {
              verifierStep = 2
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'post_message',
                    args: {
                      text: '@coordinator [blocked] 驳回 #2：ui 切片连续 2 次验证失败（src/ui-panel.ts 缺少 retry 按钮），请触发 Boost 升档与 Critic 质询',
                    },
                  },
                  { name: 'swarm_wait', args: { since: headSeq } },
                ],
              }
            }

            if (verifierStep === 2 && apiReady && uiContent.includes('auth-v3-verified')) {
              verifierStep = 3
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'post_message',
                    args: {
                      text: '@coordinator [done] PASS: api (src/api-auth.ts) 与 ui (src/ui-panel.ts v3) 全契约复检通过',
                    },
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

          // ---------------- Read-only Forked Boost Critic ----------------
          if (sid.includes('-critic-')) {
            criticStep += 1
            if (toolNames.some(n => n === 'write' || n === 'edit' || n === 'apply_patch')) {
              criticSawWriteTools = true
            }
            if (msgText.includes('UI_V1_MARKER') || msgText.includes('UI_V2_MARKER')) {
              criticInheritedUiHistory = true
            }
            if (criticStep === 1) {
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'post_message',
                    args: {
                      text: '@ui 根因定位：src/ui-panel.ts 错误态缺少 <button>retry</button>；请立即补齐并 @verifier 复检',
                    },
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

          // ---------------- Root Coordinator ----------------
          if (req.model !== 'default-fast') {
            coordinatorModelStayedDefault = false
          }
          coordStep += 1

          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'title', title: '认证模块三切片协作' } },
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      {
                        id: 'api',
                        title: '实现认证 API 与共享路由契约',
                        owner: 'api',
                        ownedPaths: ['src/api-auth.ts', 'src/shared.ts'],
                        acceptance: 'src/api-auth.ts 导出 AUTH_ENDPOINT',
                        status: 'in_progress',
                      },
                      {
                        id: 'ui',
                        title: '实现认证前端面板与错误重试态',
                        owner: 'ui',
                        ownedPaths: ['src/ui-panel.ts'],
                        acceptance: '错误态含 retry 按钮并通过 verifier 全契约复检',
                        status: 'in_progress',
                      },
                      {
                        id: 'tests',
                        title: '双切片联调验收与工作树落盘',
                        owner: 'verifier',
                        blockedBy: ['api', 'ui'],
                        acceptance: 'verifier PASS 且所有工作树干净合入主树',
                        status: 'pending',
                      },
                    ],
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'api',
                    role: 'worker',
                    workspace: 'tree',
                    ownedPaths: ['src/api-auth.ts', 'src/shared.ts'],
                    brief: '在隔离工作树实现认证 API',
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'ui',
                    role: 'worker',
                    workspace: 'tree',
                    ownedPaths: ['src/ui-panel.ts'],
                    brief: '在隔离工作树实现认证前端面板',
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'verifier',
                    role: 'verifier',
                    workspace: 'inherit',
                    brief: '独立只读验收 api 与 ui 切片',
                  },
                },
                { name: 'swarm_wait', args: { since: 3 } },
              ],
            }
          }

          if (coordStep === 2) {
            // Woken by verifier's 2nd rejection (`[blocked] 驳回 #2`):
            // Escalate `ui` to `tier: 'boost'` + spawn forked read-only `critic`!
            expect(msgText).toContain('驳回 #2')
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      { id: 'api', title: '实现认证 API 与共享路由契约', status: 'verifying' },
                      {
                        id: 'ui',
                        title: '实现认证前端面板与错误重试态',
                        status: 'in_progress',
                        attempts: 2,
                        boosted: true,
                      },
                      { id: 'tests', title: '双切片联调验收与工作树落盘', status: 'pending' },
                    ],
                  },
                },
                { name: 'swarm', args: { action: 'model', name: 'ui', tier: 'boost' } },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'critic',
                    role: 'critic',
                    tier: 'boost',
                    fork: 'ui',
                    workspace: 'inherit',
                    brief: '从 ui 会话分叉评审 src/ui-panel.ts 连续 2 次失败根因并指导修复',
                  },
                },
                { name: 'swarm_wait', args: { since: headSeq } },
              ],
            }
          }

          if (coordStep === 3) {
            // Woken by verifier PASS!
            expect(msgText).toContain('PASS')
            // Preview `api` via owner RPC before landing
            const apiPrevRpc = await h.callRpc('previewLand', { sessionId: rootId, workerName: 'api' }, 'owner')
            expect(apiPrevRpc.ok).toBe(true)
            if (apiPrevRpc.ok) previewApiResult = apiPrevRpc.value as LandPreviewResult

            return {
              kind: 'tools',
              calls: [{ name: 'swarm', args: { action: 'land', name: 'api' } }],
            }
          }

          if (coordStep === 4) {
            // `api` landed! Now preview `ui` via RPC (MUST surface same-line conflict on src/shared.ts)
            // and attempt `swarm{action:'land', name:'ui'}` to verify graceful conflict handling!
            const uiPrevRpc = await h.callRpc('previewLand', { sessionId: rootId, workerName: 'ui' }, 'owner')
            expect(uiPrevRpc.ok).toBe(true)
            if (uiPrevRpc.ok) previewUiConflictResult = uiPrevRpc.value as LandPreviewResult

            return {
              kind: 'tools',
              calls: [{ name: 'swarm', args: { action: 'land', name: 'ui' } }],
            }
          }

          if (coordStep === 5) {
            // Inspect tool result of conflicted `land ui`: worktree MUST still exist & root MUST be clean!
            uiConflictLandResponseText = msgText
            uiWorktreeSurvivedConflict = uiWorktreePath !== '' && existsSync(uiWorktreePath)
            const rootSharedNow = readFileSync(join(workspaceDir, 'src', 'shared.ts'), 'utf8')
            rootSharedHadNoConflictMarkersAfterConflict =
              rootSharedNow.includes('"/v2/auth"') &&
              !rootSharedNow.includes('<<<<<<<') &&
              !rootSharedNow.includes('>>>>>>>')

            // Ask @ui to align src/shared.ts in its preserved worktree
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'post_message',
                  args: {
                    text: '@ui 合入时 src/shared.ts 第 1 行与 api 发生冲突，你的工作树已保留，请对齐为 "/v2/auth" 后回复 [done]',
                  },
                },
                { name: 'swarm_wait', args: { since: headSeq } },
              ],
            }
          }

          if (coordStep === 6) {
            // `ui` resolved conflict in its preserved worktree! Preview again (now clean!) -> land -> kill -> [done]!
            const uiCleanRpc = await h.callRpc('previewLand', { sessionId: rootId, workerName: 'ui' }, 'owner')
            expect(uiCleanRpc.ok).toBe(true)
            if (uiCleanRpc.ok) previewUiCleanResult = uiCleanRpc.value as LandPreviewResult

            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'land', name: 'ui' } },
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      { id: 'api', title: '实现认证 API 与共享路由契约', status: 'done' },
                      {
                        id: 'ui',
                        title: '实现认证前端面板与错误重试态',
                        status: 'done',
                        attempts: 2,
                        boosted: true,
                      },
                      { id: 'tests', title: '双切片联调验收与工作树落盘', status: 'done' },
                    ],
                  },
                },
                { name: 'swarm', args: { action: 'kill', name: 'api', reason: '已合入主树' } },
                { name: 'swarm', args: { action: 'kill', name: 'ui', reason: '冲突解决并已合入主树' } },
                { name: 'swarm', args: { action: 'kill', name: 'critic', reason: '攻坚完成' } },
                { name: 'swarm', args: { action: 'kill', name: 'verifier', reason: '验收通过' } },
                {
                  name: 'post_message',
                  args: { text: '[done] api、ui、tests 三切片全部验收并无冲突合入主工作树' },
                },
              ],
            }
          }

          return { kind: 'text', text: '全部 3 个切片已完成验收、合入主树并清理工作树。' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent(rootId, workspaceDir)
        const startRes = await h.runCommand(
          rootHandle.agent,
          '/handoff --team 构建认证 API、前端面板与集成测试',
        )
        expect(startRes.kind).toBe('success')

        await waitForCondition(() => h.getSwarmState(rootHandle.agent)?.status === 'done', 25_000)
        await rootHandle.agent.whenIdle()

        const finalState = h.getSwarmState(rootHandle.agent)!
        expect(finalState.status).toBe('done')
        expect(finalState.mode).toBe('teamwork')
        expect(finalState.title).toBe('认证模块三切片协作')
        expect(finalState.plan.map(t => `${t.id}:${t.status}`)).toEqual([
          'api:done',
          'ui:done',
          'tests:done',
        ])
        expect(finalState.plan.find(t => t.id === 'ui')?.boosted).toBe(true)
        expect(finalState.plan.find(t => t.id === 'ui')?.attempts).toBe(2)

        // Verify Boost escalation + fork + read-only + root LLMnotBook model lock invariants
        expect(verifierStep).toBe(3)
        expect(verifierSawWriteTools).toBe(false)
        expect(criticSawWriteTools).toBe(false)
        expect(criticInheritedUiHistory).toBe(true)
        expect(uiSawBoostModelOnFix).toBe(true)
        expect(coordinatorModelStayedDefault).toBe(true)
        expect(finalState.metrics.boostEscalations).toBeGreaterThanOrEqual(1)
        const criticMember = finalState.members.find(m => m.name === 'critic')
        expect(criticMember?.forkedFrom).toBe('ui')
        expect(criticMember?.tier).toBe('boost')

        // Verify previewLand + conflict-safe landing invariants
        expect(previewApiResult?.ok).toBe(true)
        expect(previewApiResult?.error).toBeUndefined()
        expect(previewApiResult?.files.some(f => f.path === 'src/api-auth.ts' && f.status === 'A')).toBe(true)
        expect(previewApiResult?.files.some(f => f.path === 'src/shared.ts' && f.status === 'M')).toBe(true)

        expect(previewUiConflictResult?.ok).toBe(true)
        expect(previewUiConflictResult?.error).toBeDefined()
        expect(previewUiConflictResult?.error).toContain('冲突')

        expect(uiConflictLandResponseText).toContain('冲突')
        expect(uiWorktreeSurvivedConflict).toBe(true)
        expect(rootSharedHadNoConflictMarkersAfterConflict).toBe(true)

        expect(previewUiCleanResult?.ok).toBe(true)
        expect(previewUiCleanResult?.error).toBeUndefined()

        // Verify final landed files on main workspace & complete worktree cleanup
        expect(readFileSync(join(workspaceDir, 'src', 'api-auth.ts'), 'utf8')).toContain('AUTH_ENDPOINT')
        expect(readFileSync(join(workspaceDir, 'src', 'ui-panel.ts'), 'utf8')).toContain('auth-v3-verified')
        expect(readFileSync(join(workspaceDir, 'src', 'ui-panel.ts'), 'utf8')).toContain('<button>retry</button>')
        expect(readFileSync(join(workspaceDir, 'src', 'shared.ts'), 'utf8')).toContain('"/v2/auth"')

        expect(existsSync(apiWorktreePath)).toBe(false)
        expect(existsSync(uiWorktreePath)).toBe(false)
        expect(readFileSync(join(workspaceDir, 'node_modules', 'demo-lib', 'index.js'), 'utf8')).toContain('ok: true')
        const wtLines = git(workspaceDir, ['worktree', 'list', '--porcelain'])
          .split(/\r?\n/)
          .filter(l => l.startsWith('worktree '))
        expect(wtLines).toHaveLength(1)

        // Verify `/handoff export` Chinese handover summary AND `/dsh-swarm` RPC `exportReport`!
        const exportRes = await h.runCommand(rootHandle.agent, '/handoff export')
        expect(exportRes.kind).toBe('success')
        expect(exportRes.text).toContain('# /handoff 协作交付报告：认证模块三切片协作')
        expect(exportRes.text).toContain('已完成 (`done`)')
        expect(exportRes.text).toContain('Boost 升档 1')
        expect(exportRes.text).toContain('| api |')
        expect(exportRes.text).toContain('| ui |')
        expect(exportRes.text).toContain('done (Boost)')
        expect(exportRes.text).toContain('| tests |')
        expect(exportRes.text).toContain('tree (已合入主树)')
        expect(exportRes.text).toContain('关键公共板里程碑')

        const exportRpc = await h.callRpc('exportReport', { sessionId: rootId }, 'owner')
        expect(exportRpc.ok).toBe(true)
        if (exportRpc.ok) {
          const val = exportRpc.value as { markdown: string; handoffId: string; title: string }
          expect(val.handoffId).toBe(finalState.handoffId)
          expect(val.title).toBe('认证模块三切片协作')
          expect(val.markdown).toContain('# /handoff 协作交付报告：认证模块三切片协作')
        }

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 35_000)

  it('Journey 2: Mid-Flight Process Crash & Restart Recovery (/handoff resume reconnects roster, plan, #seq, and Git worktrees to [done])', async () => {
    await withEphemeralWorkspace('dsh-journey-2-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir, {
        'src/index.ts': 'export const app = "baseline"\n',
      })

      const rootId = 'root-journey-2-crash'
      let preCrashHandoffId = ''
      let workerAWorktree = ''
      let workerBWorktree = ''
      let workerASessionId = ''
      let workerBSessionId = ''

      // ---------------- Phase A: Pre-crash Context 1 ----------------
      let h1CoordStep = 0
      const h1 = await bootJourneyHarness({
        sessionsDir,
        withWebRpc: true,
        swarmConfig: { defaultWorkspace: 'tree' },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          const rootAg = h1.ctx.agents.get(SessionId(rootId))!
          const st = h1.getSwarmState(rootAg)
          const headSeq = st?.boardHeadSeq ?? 0

          if (sid.includes('-worker-a-')) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/part-a-wip.ts',
                    content: 'export const partAWip = "pre-crash-a"\n',
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '[checkpoint] worker-a 已写出半成品 src/part-a-wip.ts (PRE_CRASH_A)' },
                },
                { name: 'swarm_wait', args: { since: Math.max(headSeq, 3) } },
              ],
            }
          }

          if (sid.includes('-worker-b-')) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/part-b-wip.ts',
                    content: 'export const partBWip = "pre-crash-b"\n',
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '[checkpoint] worker-b 已写出半成品 src/part-b-wip.ts (PRE_CRASH_B)' },
                },
                { name: 'swarm_wait', args: { since: Math.max(headSeq, 4) } },
              ],
            }
          }

          h1CoordStep += 1
          if (h1CoordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      { id: 'T1', title: '实现模块 A', owner: 'worker-a', status: 'in_progress' },
                      { id: 'T2', title: '实现模块 B', owner: 'worker-b', status: 'in_progress' },
                    ],
                  },
                },
                { name: 'swarm', args: { action: 'add', name: 'worker-a', workspace: 'tree', brief: '实现模块 A' } },
                { name: 'swarm', args: { action: 'add', name: 'worker-b', workspace: 'tree', brief: '实现模块 B' } },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }

          return {
            kind: 'tools',
            calls: [{ name: 'swarm_wait', args: { since: headSeq } }],
          }
        },
      })

      try {
        const rootHandle1 = await h1.createRootAgent(rootId, workspaceDir)
        await h1.runCommand(rootHandle1.agent, '/handoff --team 验证崩溃重启恢复')

        // Wait until board has #1..#4 (2 briefs + 2 worker checkpoints) and both workers are idle/waiting
        await waitForCondition(() => {
          const st = h1.getSwarmState(rootHandle1.agent)
          if (!st || st.boardHeadSeq < 4) return false
          const wa = st.members.find(m => m.name === 'worker-a')
          const wb = st.members.find(m => m.name === 'worker-b')
          return wa?.state === 'waiting' && wb?.state === 'waiting' && rootHandle1.agent.status === 'idle'
        })

        // Post board #5 mentioning @coordinator right before crash so coordinator is actively 'working'
        // when the process dies (real mid-flight crash while coordinator is mid-turn!).
        let coordMidCrashStarted = false
        h1.adapter.setResponder(async (req) => {
          const sid = String(req.sessionId ?? '')
          if (sid === rootId) {
            return {
              kind: 'hold',
              started: () => {
                coordMidCrashStarted = true
              },
            }
          }
          return { kind: 'text', text: 'noop' }
        })

        const post5 = await h1.callRpc(
          'postHumanMessage',
          { sessionId: rootId, text: '@coordinator [note] 崩溃前检查点 #5：准备重启宿主进程' },
          'owner',
        )
        expect(post5.ok).toBe(true)
        await waitForCondition(() => coordMidCrashStarted)

        const preCrashState = h1.getSwarmState(rootHandle1.agent)!
        preCrashHandoffId = preCrashState.handoffId
        expect(preCrashState.boardHeadSeq).toBe(5)
        expect(preCrashState.plan).toHaveLength(2)
        expect(preCrashState.members.find(m => m.name === 'coordinator')?.state).toBe('working')

        const wa = preCrashState.members.find(m => m.name === 'worker-a')!
        const wb = preCrashState.members.find(m => m.name === 'worker-b')!
        workerAWorktree = wa.workspacePath
        workerBWorktree = wb.workspacePath
        workerASessionId = wa.sessionId!
        workerBSessionId = wb.sessionId!

        expect(existsSync(join(workerAWorktree, 'src', 'part-a-wip.ts'))).toBe(true)
        expect(existsSync(join(workerBWorktree, 'src', 'part-b-wip.ts'))).toBe(true)
        expect(existsSync(join(workspaceDir, 'src', 'part-a-wip.ts'))).toBe(false)
      } finally {
        // ---------------- Phase B: Simulate FULL dsh process crash / restart! ----------------
        await h1.dispose()
      }

      // Both Git worktrees MUST survive process crash/disposal on disk
      expect(existsSync(join(workerAWorktree, 'src', 'part-a-wip.ts'))).toBe(true)
      expect(existsSync(join(workerBWorktree, 'src', 'part-b-wip.ts'))).toBe(true)

      // ---------------- Phase C: Fresh Cordis Context 2 + `/handoff resume` ----------------
      let h2CoordStep = 0
      let workerARetainedPreCrashHistory = false
      let workerBRetainedPreCrashHistory = false
      let workerASawExistingWipFile = false
      let workerBSawExistingWipFile = false
      let coordSawPreCrashBoardPosts = false
      let recoveryBrief = ''

      const h2 = await bootJourneyHarness({
        sessionsDir,
        withWebRpc: true,
        swarmConfig: { defaultWorkspace: 'tree' },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          const rootAg = h2.ctx.agents.get(SessionId(rootId))!
          const st = h2.getSwarmState(rootAg)
          const headSeq = st?.boardHeadSeq ?? 0
          const msgText = flattenMessagesText(req.messages)

          if (sid === workerASessionId) {
            workerARetainedPreCrashHistory = msgText.includes('PRE_CRASH_A')
            workerASawExistingWipFile = existsSync(join(workerAWorktree, 'src', 'part-a-wip.ts'))
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/part-a-final.ts',
                    content: 'export const partAFinal = "post-restart-a"\n',
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '@coordinator [done] worker-a 恢复后已完成 src/part-a-final.ts' },
                },
                { name: 'swarm_wait', args: { since: headSeq } },
              ],
            }
          }

          if (sid === workerBSessionId) {
            workerBRetainedPreCrashHistory = msgText.includes('PRE_CRASH_B')
            workerBSawExistingWipFile = existsSync(join(workerBWorktree, 'src', 'part-b-wip.ts'))
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/part-b-final.ts',
                    content: 'export const partBFinal = "post-restart-b"\n',
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '@coordinator [done] worker-b 恢复后已完成 src/part-b-final.ts' },
                },
                { name: 'swarm_wait', args: { since: headSeq } },
              ],
            }
          }

          h2CoordStep += 1
          if (h2CoordStep === 1) {
            recoveryBrief = msgText
            return {
              kind: 'tools',
              calls: [{ name: 'read_board', args: { since: 0, limit: 20 } }],
            }
          }
          if (h2CoordStep === 2) {
            coordSawPreCrashBoardPosts =
              msgText.includes('PRE_CRASH_A') &&
              msgText.includes('PRE_CRASH_B') &&
              msgText.includes('崩溃前检查点 #5')
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'post_message',
                  args: { text: '@worker-a @worker-b 进程重启已恢复，请在原工作树继续完成最终交付并回报 [done]' },
                },
                { name: 'swarm_wait', args: { since: 6 } },
              ],
            }
          }

          // Wait until both resumed workers have posted [done]
          const allPosts = st?.board ?? []
          const aDone = allPosts.some(p => p.author === 'worker-a' && p.tag === 'done')
          const bDone = allPosts.some(p => p.author === 'worker-b' && p.tag === 'done')
          if (!aDone || !bDone) {
            return {
              kind: 'tools',
              calls: [{ name: 'swarm_wait', args: { since: headSeq } }],
            }
          }

          if (st?.status === 'active') {
            // Land worker-a via tool `swarm{action:'land'}` and worker-b via slash command `/handoff land worker-b`
            // to prove BOTH landing paths mark `member.landed === true` consistently!
            const slashLandRes = await h2.runCommand(rootAg, '/handoff land worker-b')
            expect(slashLandRes.kind).toBe('success')
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'land', name: 'worker-a' } },
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      { id: 'T1', title: '实现模块 A', status: 'done' },
                      { id: 'T2', title: '实现模块 B', status: 'done' },
                    ],
                  },
                },
                { name: 'swarm', args: { action: 'kill', name: 'worker-a', reason: '恢复交付完成' } },
                { name: 'swarm', args: { action: 'kill', name: 'worker-b', reason: '恢复交付完成' } },
                { name: 'post_message', args: { text: '[done] 崩溃重启恢复完成，模块 A/B 均已合入主工作树' } },
              ],
            }
          }

          return { kind: 'text', text: '崩溃恢复后的协作已全部完成并合入主树。' }
        },
      })

      try {
        // Reload the persisted root session from JSONL on disk!
        const resumedRoot = await h2.resumeRootAgent(rootId)
        const reloadedState = h2.getSwarmState(resumedRoot.agent)!

        // Immediately after reload (before `/handoff resume`), persisted state must be intact & reconciled
        expect(reloadedState).not.toBeNull()
        expect(reloadedState.handoffId).toBe(preCrashHandoffId)
        expect(reloadedState.status).toBe('paused')
        expect(reloadedState.boardHeadSeq).toBe(5)
        expect(reloadedState.board.map(b => b.seq)).toEqual([1, 2, 3, 4, 5])
        expect(reloadedState.plan.map(t => t.id)).toEqual(['T1', 'T2'])
        expect(reloadedState.members.find(m => m.name === 'coordinator')?.state).toBe('waiting')
        expect(reloadedState.members.find(m => m.name === 'worker-a')?.state).toBe('stopped')
        expect(reloadedState.members.find(m => m.name === 'worker-b')?.state).toBe('stopped')
        expect(reloadedState.members.find(m => m.name === 'worker-a')?.workspacePath).toBe(workerAWorktree)
        expect(reloadedState.members.find(m => m.name === 'worker-b')?.workspacePath).toBe(workerBWorktree)

        // Drive `/handoff resume`!
        const resumeRes = await h2.runCommand(resumedRoot.agent, '/handoff resume 继续完成最终交付')
        expect(resumeRes.kind).toBe('success')

        await waitForCondition(() => h2.getSwarmState(resumedRoot.agent)?.status === 'done', 15_000)
        await resumedRoot.agent.whenIdle()

        const finalState = h2.getSwarmState(resumedRoot.agent)!
        expect(finalState.status).toBe('done')
        expect(coordSawPreCrashBoardPosts).toBe(true)
        expect(recoveryBrief).toContain('AI 交接简报')
        expect(recoveryBrief).toContain('下一步')
        expect(recoveryBrief).toContain('继续完成最终交付')
        expect(finalState.board.filter(p => p.meta?.kind === 'resume').map(p => p.text)).toEqual(['继续完成最终交付'])
        expect(workerARetainedPreCrashHistory).toBe(true)
        expect(workerBRetainedPreCrashHistory).toBe(true)
        expect(workerASawExistingWipFile).toBe(true)
        expect(workerBSawExistingWipFile).toBe(true)

        // Monotonic board sequence numbers seamlessly continued across restart (#1..#5 -> #6..)
        const seqs = finalState.board.map(b => b.seq)
        for (let i = 1; i < seqs.length; i += 1) {
          expect(seqs[i]).toBe(seqs[i - 1] + 1)
        }
        expect(seqs[0]).toBe(1)
        expect(finalState.boardHeadSeq).toBeGreaterThanOrEqual(9)

        // Verify BOTH tool `land` (`worker-a`) AND slash `/handoff land` (`worker-b`) persisted `landed: true`!
        expect(finalState.members.find(m => m.name === 'worker-a')?.landed).toBe(true)
        expect(finalState.members.find(m => m.name === 'worker-b')?.landed).toBe(true)

        // All pre-crash WIP + post-restart final files landed cleanly into main workspace
        expect(readFileSync(join(workspaceDir, 'src', 'part-a-wip.ts'), 'utf8')).toContain('pre-crash-a')
        expect(readFileSync(join(workspaceDir, 'src', 'part-a-final.ts'), 'utf8')).toContain('post-restart-a')
        expect(readFileSync(join(workspaceDir, 'src', 'part-b-wip.ts'), 'utf8')).toContain('pre-crash-b')
        expect(readFileSync(join(workspaceDir, 'src', 'part-b-final.ts'), 'utf8')).toContain('post-restart-b')

        // Both worktrees cleanly removed after kill
        expect(existsSync(workerAWorktree)).toBe(false)
        expect(existsSync(workerBWorktree)).toBe(false)

        await resumedRoot.dispose()
      } finally {
        await h2.dispose()
      }
    })
  }, 25_000)

  it('Journey 2b (Headless Restart Recovery): Raw-message `/handoff resume` in headless one-shot mode restores persisted handoff and finishes in a single unbroken turn', async () => {
    await withEphemeralWorkspace('dsh-journey-2b-hl-resume-', async ({ workspaceDir, sessionsDir }) => {
      const rootId = 'root-journey-2b-hl'

      // Phase A: Start a handoff and crash before worker completes
      let h1Step = 0
      const h1 = await bootJourneyHarness({
        sessionsDir,
        withWebRpc: false,
        withHeadlessAppExit: true,
        swarmConfig: { defaultWorkspace: 'inherit' },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          if (sid.includes('-hl-worker-')) {
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '[checkpoint] 崩溃前已记录阶段进度' } },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }
          h1Step += 1
          if (h1Step === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'hl-worker', workspace: 'inherit', ownedPaths: ['src/hl.ts'], brief: '执行无头任务' } },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }
          return { kind: 'tools', calls: [{ name: 'swarm_wait', args: { since: 2 } }] }
        },
      })

      try {
        const root1 = await h1.createRootAgent(rootId, workspaceDir)
        await h1.runCommand(root1.agent, '/handoff --fast 无头崩溃恢复验证')
        await waitForCondition(() => {
          const st = h1.getSwarmState(root1.agent)
          return st !== null && st.boardHeadSeq >= 2 && st.members.find(m => m.name === 'hl-worker')?.state === 'waiting'
        })
      } finally {
        await h1.dispose()
      }

      // Phase B: Boot fresh headless Cordis context (`appExit` without `webServer`) and send raw `/handoff resume`!
      let h2CoordStep = 0
      let resumedWorkerCompleted = false
      let headlessResumeBrief = ''
      const h2 = await bootJourneyHarness({
        sessionsDir,
        withWebRpc: false,
        withHeadlessAppExit: true,
        swarmConfig: { defaultWorkspace: 'inherit' },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          const rootAg = h2.ctx.agents.get(SessionId(rootId))!
          const headSeq = h2.getSwarmState(rootAg)?.boardHeadSeq ?? 0
          if (sid.includes('-hl-worker-')) {
            await new Promise(r => setTimeout(r, 40))
            resumedWorkerCompleted = true
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] 无头恢复后子任务完成' } },
                { name: 'swarm_wait', args: { since: headSeq } },
              ],
            }
          }
          h2CoordStep += 1
          if (h2CoordStep === 1) {
            headlessResumeBrief = flattenMessagesText(req.messages)
            const toolNames = (req.tools ?? []).map(t => t.name)
            expect(toolNames).toContain('swarm')
            expect(toolNames).toContain('swarm_wait')
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@hl-worker 进程已重启恢复，请完成剩余收尾' } },
                { name: 'swarm_wait', args: { since: headSeq + 1 } },
              ],
            }
          }
          if (h2CoordStep === 2) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'kill', name: 'hl-worker', reason: '已完成' } },
                { name: 'post_message', args: { text: '[done] 无头崩溃恢复闭环完成' } },
              ],
            }
          }
          return { kind: 'text', text: '无头模式 `/handoff resume` 已完成恢复并交付。' }
        },
      })

      try {
        const root2 = await h2.resumeRootAgent(rootId)
        expect(h2.getSwarmState(root2.agent)?.status).toBe('paused')

        // Send raw user message `/handoff resume` exactly like `dsh headless "/handoff resume"`!
        root2.agent.followup(createUserMessage({
          content: [{ type: 'text', text: '/handoff resume 继续收尾' }],
          source: { kind: 'user' },
        }))
        await root2.agent.whenIdle()

        expect(resumedWorkerCompleted).toBe(true)
        expect(headlessResumeBrief).toContain('AI 交接简报')
        expect(h2.getSwarmState(root2.agent)?.status).toBe('done')
        expect(extractLastAssistantText(root2.agent)).toContain('已完成恢复并交付')

        await root2.dispose()
      } finally {
        await h2.dispose()
      }
    })
  }, 15_000)

  it('Journey 3: Mid-Swarm Human Intervention via /dsh-swarm postHumanMessage wakes coordinator immediately, kills obsolete slice-b, spawns replacement, and finishes cleanly', async () => {
    await withEphemeralWorkspace('dsh-journey-3-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir, {
        'src/app.ts': 'export const name = "human-intervention-demo"\n',
      })

      const rootId = 'root-journey-3-human'
      let sliceBHoldStarted = false
      let sliceBWorktree = ''
      let sliceBJwtWorktree = ''
      let coordSawHumanIntervention = false
      let coordStep = 0

      const h = await bootJourneyHarness({
        sessionsDir,
        withWebRpc: true,
        swarmConfig: { defaultWorkspace: 'tree' },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          const rootAg = h.ctx.agents.get(SessionId(rootId))!
          const st = h.getSwarmState(rootAg)
          const headSeq = st?.boardHeadSeq ?? 0
          const msgText = flattenMessagesText(req.messages)

          if (sid.includes('-slice-a-')) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/module-a.ts',
                    content: 'export const moduleA = "ready"\n',
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '@coordinator [done] slice-a 已完成 src/module-a.ts' },
                },
                { name: 'swarm_wait', args: { since: Math.max(headSeq, 3) } },
              ],
            }
          }

          if (sid.includes('-slice-b-jwt-')) {
            const me = st!.members.find(m => m.name === 'slice-b-jwt')!
            sliceBJwtWorktree = me.workspacePath
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/auth-jwt.ts',
                    content: 'export function signJwt(sub: string): string {\n  return `jwt:${sub}`\n}\n',
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '@coordinator [done] slice-b-jwt 已按 JWT 方案完成 src/auth-jwt.ts' },
                },
                { name: 'swarm_wait', args: { since: headSeq } },
              ],
            }
          }

          if (sid.includes('-slice-b-')) {
            const me = st!.members.find(m => m.name === 'slice-b')!
            sliceBWorktree = me.workspacePath
            // Hold mid-turn to simulate an actively running worker when human intervenes!
            return {
              kind: 'hold',
              started: () => {
                sliceBHoldStarted = true
              },
            }
          }

          // ---------------- Coordinator ----------------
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
                      { id: 'slice-a', title: '实现核心模块 A', owner: 'slice-a', status: 'in_progress' },
                      { id: 'slice-b', title: '实现 Cookie 认证模块 B', owner: 'slice-b', status: 'in_progress' },
                    ],
                  },
                },
                { name: 'swarm', args: { action: 'add', name: 'slice-a', workspace: 'tree', brief: '开发模块 A' } },
                { name: 'swarm', args: { action: 'add', name: 'slice-b', workspace: 'tree', brief: '开发 Cookie 认证 B' } },
                { name: 'swarm_wait', args: { since: 2 } },
              ],
            }
          }

          // Keep parking if slice-a finished before human posted intervention
          const hasHumanDirective = st?.board.some(
            p => p.author === 'human' && p.text.includes('暂停 slice-b，改用 JWT 方案'),
          )
          if (!hasHumanDirective) {
            return {
              kind: 'tools',
              calls: [{ name: 'swarm_wait', args: { since: headSeq } }],
            }
          }

          const hasJwtReplacement = st?.members.some(m => m.name === 'slice-b-jwt') ?? false
          if (!hasJwtReplacement) {
            coordSawHumanIntervention = msgText.includes('暂停 slice-b，改用 JWT 方案')
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'kill',
                    name: 'slice-b',
                    reason: '人工插话要求暂停 slice-b，改用 JWT 方案',
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      { id: 'slice-a', title: '实现核心模块 A', owner: 'slice-a', status: 'done' },
                      { id: 'slice-b', title: '改用 JWT 方案实现认证模块 B', owner: 'slice-b-jwt', status: 'in_progress' },
                    ],
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'slice-b-jwt',
                    workspace: 'tree',
                    brief: '按人工指令采用 JWT 方案实现 src/auth-jwt.ts',
                  },
                },
                { name: 'swarm_wait', args: { since: headSeq } },
              ],
            }
          }

          const jwtDone = st?.board.some(p => p.author === 'slice-b-jwt' && p.tag === 'done') ?? false
          const aDone = st?.board.some(p => p.author === 'slice-a' && p.tag === 'done') ?? false
          if (!jwtDone || !aDone) {
            return {
              kind: 'tools',
              calls: [{ name: 'swarm_wait', args: { since: headSeq } }],
            }
          }

          if (st?.status === 'active') {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'land', name: 'slice-a' } },
                { name: 'swarm', args: { action: 'land', name: 'slice-b-jwt' } },
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [
                      { id: 'slice-a', title: '实现核心模块 A', owner: 'slice-a', status: 'done' },
                      { id: 'slice-b', title: '改用 JWT 方案实现认证模块 B', owner: 'slice-b-jwt', status: 'done' },
                    ],
                  },
                },
                { name: 'swarm', args: { action: 'kill', name: 'slice-a', reason: '已完成' } },
                { name: 'swarm', args: { action: 'kill', name: 'slice-b-jwt', reason: '已完成' } },
                { name: 'post_message', args: { text: '[done] 已响应人工插话切换为 JWT 方案并完成全部合入' } },
              ],
            }
          }

          return { kind: 'text', text: '已按你的指示终止旧 slice-b 并通过 slice-b-jwt 完成 JWT 方案交付。' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent(rootId, workspaceDir)
        await h.runCommand(rootHandle.agent, '/handoff 实现模块 A 与认证模块 B')

        // Wait until slice-b is actively mid-turn AND coordinator is parked waiting
        await waitForCondition(() => {
          const st = h.getSwarmState(rootHandle.agent)
          return (
            sliceBHoldStarted &&
            st?.members.find(m => m.name === 'coordinator')?.state === 'waiting' &&
            rootHandle.agent.status === 'idle'
          )
        })

        // Human posts intervention directly to board via `/dsh-swarm` RPC!
        const rpcRes = await h.callRpc(
          'postHumanMessage',
          { sessionId: rootId, text: '@coordinator 暂停 slice-b，改用 JWT 方案' },
          'owner',
        )
        expect(rpcRes.ok).toBe(true)
        if (rpcRes.ok) {
          const val = rpcRes.value as { seq: number; woke: string[] }
          expect(val.woke).toContain('coordinator')
        }

        await waitForCondition(() => h.getSwarmState(rootHandle.agent)?.status === 'done', 25_000)
        await rootHandle.agent.whenIdle()

        const finalState = h.getSwarmState(rootHandle.agent)!
        expect(finalState.status).toBe('done')
        expect(coordSawHumanIntervention).toBe(true)

        // Obsolete slice-b is permanently killed & its worktree is deleted
        const killedB = finalState.members.find(m => m.name === 'slice-b')
        expect(killedB?.state).toBe('killed')
        expect(killedB?.killReason).toContain('JWT')
        expect(existsSync(sliceBWorktree)).toBe(false)

        // Replacement slice-b-jwt succeeded, landed, and cleaned up
        const jwtMember = finalState.members.find(m => m.name === 'slice-b-jwt')
        expect(jwtMember?.landed).toBe(true)
        expect(jwtMember?.state).toBe('killed')
        expect(existsSync(sliceBJwtWorktree)).toBe(false)

        // Intentional kill of active worker MUST NOT spam bogus watchdog `[blocked]` error posts
        const spuriousWatchdogErrors = finalState.board.filter(
          p => p.author === 'watchdog' && p.tag === 'blocked' && p.text.includes('slice-b'),
        )
        expect(spuriousWatchdogErrors).toHaveLength(0)

        // Main workspace has module-a and auth-jwt cleanly landed
        expect(readFileSync(join(workspaceDir, 'src', 'module-a.ts'), 'utf8')).toContain('moduleA = "ready"')
        expect(readFileSync(join(workspaceDir, 'src', 'auth-jwt.ts'), 'utf8')).toContain('signJwt')

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 20_000)

  it('Journey 4: Non-Git Workspace + Headless CLI One-Shot Handoff (/handoff --fast) proves inherit fallback + ownedPaths hard guard + in-turn swarm_wait (no premature exit) + Chinese summary', async () => {
    await withEphemeralWorkspace('dsh-journey-4-nongit-', async ({ rootDir, workspaceDir, sessionsDir }) => {
      // Strictly NON-Git ephemeral directory!
      mkdirSync(join(workspaceDir, 'src'), { recursive: true })
      writeFileSync(
        join(workspaceDir, 'src', 'utils.ts'),
        'export function formatCount(n: number): string {\n  return String(n - 1)\n}\n',
        'utf8',
      )
      writeFileSync(
        join(workspaceDir, 'src', 'secret-config.ts'),
        'export const SECRET_KEY = "do-not-touch"\n',
        'utf8',
      )
      const escapedOutsidePath = join(rootDir, 'outside-escape.ts')

      const rootId = 'root-journey-4-headless'
      let coordStep = 0
      let fixerStep = 0
      let fixerFinished = false
      let fixerSawFallbackReason = false
      let forbiddenWriteBlocked = false
      let traversalEditBlocked = false

      const h = await bootJourneyHarness({
        sessionsDir,
        withHeadlessAppExit: true,
        withWebRpc: false,
        swarmConfig: {
          // Request `tree` by default to prove automatic non-Git fallback to `inherit`!
          defaultWorkspace: 'tree',
        },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          const msgText = flattenMessagesText(req.messages)

          if (sid.includes('-fixer-')) {
            fixerStep += 1
            if (fixerStep === 1) {
              // Delay slightly so coordinator definitely enters headless in-turn swarm_wait first!
              await new Promise(r => setTimeout(r, 90))
              // Attempt out-of-scope write AND parent traversal edit -> BOTH must be hard-blocked!
              return {
                kind: 'tools',
                calls: [
                  {
                    name: 'write',
                    args: {
                      file_path: 'src/secret-config.ts',
                      content: 'export const SECRET_KEY = "hacked"\n',
                    },
                  },
                  {
                    name: 'edit',
                    args: {
                      file_path: '../outside-escape.ts',
                      old_string: '',
                      new_string: 'pwned',
                    },
                  },
                ],
              }
            }

            // Step 2: verify ownedPaths guard rejected both out-of-scope calls, then perform authorized fix!
            forbiddenWriteBlocked =
              msgText.includes('ownedPaths') || msgText.includes('DSH_SWARM_WRITE_SCOPE_DENIED')
            traversalEditBlocked = msgText.includes('outside-escape.ts') && msgText.includes('ownedPaths')

            fixerFinished = true
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'write',
                  args: {
                    file_path: 'src/utils.ts',
                    content: 'export function formatCount(n: number): string {\n  return `${Math.max(0, n)} 项`\n}\n',
                  },
                },
                {
                  name: 'post_message',
                  args: { text: '@coordinator [done] 已在 ownedPaths 范围内修复 src/utils.ts 工具函数' },
                },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          // ---------------- Headless Root Coordinator ----------------
          coordStep += 1
          if (coordStep === 1) {
            // Confirm `agent/inbox/claimed` + `agent/pre-step` mounted swarm tools & `--fast` kickoff on Step 1!
            const toolNames = (req.tools ?? []).map(t => t.name)
            expect(toolNames).toContain('swarm')
            expect(toolNames).toContain('post_message')
            expect(toolNames).toContain('read_board')
            expect(toolNames).toContain('swarm_wait')
            expect(msgText).toContain('--fast')

            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'fixer',
                    role: 'worker',
                    workspace: 'tree',
                    ownedPaths: ['src/utils.ts'],
                    brief: '仅修复 src/utils.ts 中的 formatCount 工具函数',
                  },
                },
                { name: 'swarm_wait', args: { since: 1 } },
              ],
            }
          }

          if (coordStep === 2) {
            // Received BOTH fallbackReason from `swarm add` AND fixer's `[done]` from in-turn `swarm_wait`!
            fixerSawFallbackReason =
              msgText.includes('inherit') && msgText.includes('不是 Git 仓库')
            expect(msgText).toContain('修复 src/utils.ts')

            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'kill', name: 'fixer', reason: '工具函数修复完成' } },
                { name: 'post_message', args: { text: '[done] 非 Git 工作区工具函数 src/utils.ts 已修复并完成验收' } },
              ],
            }
          }

          return {
            kind: 'text',
            text: '已完成 `/handoff --fast` 任务：已自动降级为 `inherit` 共享目录并启用 `ownedPaths` 写保护，修复了 `src/utils.ts` 中的 `formatCount` 工具函数并收尾。',
          }
        },
      })

      try {
        const rootHandle = await h.createRootAgent(rootId, workspaceDir)

        // Drive EXACTLY like `dsh headless "/handoff --fast 修复工具函数"` (`whenIdle()` called ONCE!)
        rootHandle.agent.followup(createUserMessage({
          content: [{ type: 'text', text: '/handoff --fast 修复工具函数' }],
          source: { kind: 'user' },
        }))
        await rootHandle.agent.whenIdle()

        // Proves headless in-turn `swarm_wait` prevented premature exit: worker finished AND handoff closed
        // BEFORE the very first `whenIdle()` resolved!
        expect(fixerFinished).toBe(true)
        const finalState = h.getSwarmState(rootHandle.agent)!
        expect(finalState.status).toBe('done')
        expect(finalState.mode).toBe('fast')

        // Proves automatic non-Git fallback to `inherit` + `ownedPaths` hard guard
        const fixerMember = finalState.members.find(m => m.name === 'fixer')!
        expect(fixerMember.workspaceMode).toBe('inherit')
        expect(fixerMember.workspacePath).toBe(workspaceDir)
        expect(fixerSawFallbackReason).toBe(true)
        expect(forbiddenWriteBlocked).toBe(true)
        expect(traversalEditBlocked).toBe(true)

        // Protected files untouched; owned file fixed
        expect(readFileSync(join(workspaceDir, 'src', 'secret-config.ts'), 'utf8')).toBe(
          'export const SECRET_KEY = "do-not-touch"\n',
        )
        expect(existsSync(escapedOutsidePath)).toBe(false)
        expect(readFileSync(join(workspaceDir, 'src', 'utils.ts'), 'utf8')).toContain('Math.max(0, n)')

        // Proves clean Simplified Chinese completion summary was emitted
        const finalReply = extractLastAssistantText(rootHandle.agent)
        expect(finalReply).toContain('已完成')
        expect(finalReply).toContain('src/utils.ts')
        expect(finalReply).toContain('ownedPaths')

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 20_000)

  it('Journey 4b (Race Hardening): Headless one-shot swarm_wait never deadlocks when worker completes during async readAllBoardPosts disk read (truncatedBeforeSeq > 0)', async () => {
    await withEphemeralWorkspace('dsh-journey-4b-race-', async ({ workspaceDir, sessionsDir }) => {
      const rootId = 'root-journey-4b-race'
      let coordStep = 0
      let seededHistory = false
      let releaseSpeedy: (() => void) | undefined
      const speedyGate = new Promise<void>((r) => {
        releaseSpeedy = r
      })
      let speedyPosted!: () => void
      const speedyPostedPromise = new Promise<void>((r) => {
        speedyPosted = r
      })

      const h = await bootJourneyHarness({
        sessionsDir,
        withHeadlessAppExit: true,
        withWebRpc: false,
        swarmConfig: {
          defaultWorkspace: 'inherit',
          watchdogIntervalMs: 60_000,
          stallTimeoutMs: 60_000,
        },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          const rootAg = h.ctx.agents.get(SessionId(rootId))!
          const curState = h.getSwarmState(rootAg)
          const headSeq = curState?.boardHeadSeq ?? 0

          if (sid.includes('-speedy-')) {
            // Wait until coordinator's `swarm_wait` is actively INSIDE `await readAllBoardPosts()`,
            // then immediately post `@coordinator [done]` right in the race window!
            await speedyGate
            queueMicrotask(() => speedyPosted())
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@coordinator [done] 竞态窗口内极速完成' } },
                { name: 'swarm_wait', args: { since: headSeq } },
              ],
            }
          }

          coordStep += 1
          if (coordStep === 1) {
            // Seed 205 lightweight board records so `truncatedBeforeSeq > 0` forces `readAllBoardPosts`
            // down its real async JSONL disk-read path (`session.readEvents()`), then wrap `readEvents`
            // once to deterministically interleave `speedy`'s post inside the async read window!
            if (!seededHistory && curState !== null) {
              seededHistory = true
              for (let i = 1; i <= 205; i += 1) {
                DshSwarmPlugin.SwarmStore.prototype.appendBoardPost.call(
                  { getState: () => h.getSwarmState(rootAg) },
                  rootAg.session,
                  {
                    handoffId: curState.handoffId,
                    author: 'human',
                    authorRole: 'human',
                    tag: 'note',
                    text: `[note] seed #${i}`,
                  },
                )
              }
              const origReadEvents = rootAg.session.readEvents.bind(rootAg.session)
              let intercepted = false
              rootAg.session.readEvents = async (...readArgs) => {
                const events = await origReadEvents(...readArgs)
                if (!intercepted) {
                  intercepted = true
                  releaseSpeedy?.()
                  await speedyPostedPromise
                  // Yield a tick so speedy's `post_message` executes while `readAllBoardPosts` still returns stale pre-post events!
                  await new Promise(r => setTimeout(r, 30))
                }
                return events
              }
            }
            const nextHead = h.getSwarmState(rootAg)?.boardHeadSeq ?? 205
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'speedy', workspace: 'inherit', brief: '极速返回' } },
                { name: 'swarm_wait', args: { since: nextHead + 1 } },
              ],
            }
          }
          if (coordStep === 2) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'kill', name: 'speedy', reason: '已完成' } },
                { name: 'post_message', args: { text: '[done] 零延迟竞态收尾成功' } },
              ],
            }
          }
          return { kind: 'text', text: '零延迟竞态验证完成。' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent(rootId, workspaceDir)
        rootHandle.agent.followup(createUserMessage({
          content: [{ type: 'text', text: '/handoff --fast 验证零延迟 Headless 唤醒竞态' }],
          source: { kind: 'user' },
        }))

        // Must settle well within 4s (without the post-await re-check in `board.ts`, this deterministically deadlocks!)
        await Promise.race([
          rootHandle.agent.whenIdle(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Deadlock: headless swarm_wait missed fast-worker wakeup during async readAllBoardPosts!')), 4_000),
          ),
        ])

        const finalState = h.getSwarmState(rootHandle.agent)!
        expect(finalState.truncatedBeforeSeq).toBeGreaterThan(0)
        expect(finalState.status).toBe('done')
        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 10_000)

  it('Journey 7: Phase C Shadow Integration Queue (red keeps main clean + [blocked] -> green lands) + unlanded kill guard + Chinese /handoff 撤销合入 & 合入', async () => {
    await withEphemeralWorkspace('dsh-swarm-j7-shadow-', async ({ workspaceDir, sessionsDir }) => {
      git(workspaceDir, ['init', '-b', 'main'])
      git(workspaceDir, ['config', 'user.email', 'j7@local'])
      git(workspaceDir, ['config', 'user.name', 'Journey 7'])
      mkdirSync(join(workspaceDir, 'src'), { recursive: true })
      writeFileSync(join(workspaceDir, 'src', 'feature.txt'), 'baseline\n', 'utf8')
      writeFileSync(join(workspaceDir, 'unrelated.txt'), 'keep-me\n', 'utf8')
      git(workspaceDir, ['add', '.'])
      git(workspaceDir, ['commit', '-m', 'init'])

      // Verify script fails if feature.txt contains "BAD", succeeds on "GOOD"
      const verifyCmd = `"${process.execPath}" -e "const fs=require('fs');const s=fs.readFileSync('src/feature.txt','utf8');process.exit(s.includes('GOOD')?0:1)"`

      let workerRound = 0
      let coordStep = 0
      let killRefusedUnlanded = false
      let shadowRedBlocked = false

      const h = await bootJourneyHarness({
        sessionsDir,
        withWebRpc: true,
        swarmConfig: {
          defaultWorkspace: 'tree',
          shadowIntegration: true,
          verifyCommand: verifyCmd,
        },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          const text = flattenMessagesText(req.messages)
          const rootAg = h.ctx.agents.get(SessionId('root-j7-shadow'))!
          const curState = h.getSwarmState(rootAg)

          if (sid.includes('-slice-s-')) {
            const me = curState?.members.find(m => m.name === 'slice-s')
            workerRound += 1
            if (workerRound === 1) {
              return {
                kind: 'tools',
                calls: [
                  { name: 'write', args: { file_path: join(me!.workspacePath, 'src', 'feature.txt'), content: 'BAD\n' } },
                  { name: 'post_message', args: { text: '@coordinator [done] 第1版写入' } },
                  { name: 'swarm_wait', args: {} },
                ],
              }
            }
            return {
              kind: 'tools',
              calls: [
                { name: 'write', args: { file_path: join(me!.workspacePath, 'src', 'feature.txt'), content: 'GOOD\n' } },
                { name: 'post_message', args: { text: '@coordinator [done] 第2版已修复为 GOOD' } },
                { name: 'swarm_wait', args: {} },
              ],
            }
          }

          coordStep += 1
          if (coordStep === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'add', name: 'slice-s', role: 'worker', workspace: 'tree', ownedPaths: ['src/feature.txt'], brief: 'Update src/feature.txt' } },
                { name: 'swarm_wait', args: {} },
              ],
            }
          }
          if (coordStep === 2) {
            // Try bare kill before land (MUST refuse!) and shadow land (MUST fail red leaving main clean!)
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '[done] 过早收尾', meta: { discardUnlanded: true } } },
                { name: 'swarm', args: { action: 'kill', name: 'slice-s' } },
                { name: 'swarm', args: { action: 'land', name: 'slice-s', apply: true } },
              ],
            }
          }
          if (coordStep === 3) {
            if (text.includes('未合入') || text.includes('unlanded') || text.includes('discardUnlanded')) killRefusedUnlanded = true
            if (text.includes('failed') || text.includes('失败') || text.includes('shadow')) shadowRedBlocked = true
            // Main tree MUST still be 100% baseline after red shadow verify!
            expect(readFileSync(join(workspaceDir, 'src', 'feature.txt'), 'utf8').trim()).toBe('baseline')
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@slice-s [blocked] 影子集成验证失败，请改为 GOOD' } },
                { name: 'swarm_wait', args: {} },
              ],
            }
          }
          if (coordStep === 4) {
            // Round 2 green shadow land!
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'land', name: 'slice-s', apply: true } },
                { name: 'post_message', args: { text: '[done] 影子验证绿灯合入完成' } },
              ],
            }
          }
          return { kind: 'text', text: 'Journey 7 done.' }
        },
      })

      try {
        const rootHandle = await h.createRootAgent('root-j7-shadow', workspaceDir)
        await h.runCommand(rootHandle.agent, '/handoff --fast 验证影子集成队列与回滚')
        await waitForCondition(() => h.getSwarmState(rootHandle.agent)?.status === 'done', 20_000)
        await rootHandle.agent.whenIdle()

        expect(killRefusedUnlanded).toBe(true)
        expect(shadowRedBlocked).toBe(true)
        expect(readFileSync(join(workspaceDir, 'src', 'feature.txt'), 'utf8').trim()).toBe('GOOD')
        expect(readFileSync(join(workspaceDir, 'unrelated.txt'), 'utf8').trim()).toBe('keep-me')

        // Test Chinese `/handoff 撤销合入 <landId>` then `/handoff 合入 slice-s`
        const st = h.getSwarmState(rootHandle.agent)!
        const landId = st.members.find(m => m.name === 'slice-s')?.lastLandId ?? st.landHistory?.at(-1)?.landId
        expect(landId).toBeTruthy()
        expect(st.board.some(p => p.meta?.kind === 'close-blocked' && p.tag === 'blocked')).toBe(true)
        expect(st.board.some(p => p.tag === 'done' && p.text.includes('过早收尾'))).toBe(false)
        expect(DshSwarmPlugin.buildHandoffBrief(st).lands[0]).toMatchObject({ landId, verification: 'passed' })

        const unlandCmd = await h.runCommand(rootHandle.agent, `/handoff 撤销合入 ${landId}`)
        expect(unlandCmd.kind).toBe('success')
        expect(DshSwarmPlugin.buildHandoffBrief(h.getSwarmState(rootHandle.agent)!).lands[0].rolledBack).toBe(true)
        expect(readFileSync(join(workspaceDir, 'src', 'feature.txt'), 'utf8').trim()).toBe('baseline')
        expect(readFileSync(join(workspaceDir, 'unrelated.txt'), 'utf8').trim()).toBe('keep-me')

        const reLandCmd = await h.runCommand(rootHandle.agent, '/handoff 合入 slice-s')
        expect(reLandCmd.kind).toBe('success')
        expect(readFileSync(join(workspaceDir, 'src', 'feature.txt'), 'utf8').trim()).toBe('GOOD')

        await rootHandle.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 30_000)

  it('Journey 8: ExternalCliWorkerRunner NDJSON streaming -> host [done] -> @verifier reject -> --resume fix -> read-only clean-tree guard -> pwsh7/posix shadow verify & atomic land', async () => {
    await withEphemeralWorkspace('dsh-swarm-j8-extcli-', async ({ workspaceDir, sessionsDir }) => {
      git(workspaceDir, ['init', '-b', 'main'])
      git(workspaceDir, ['config', 'user.email', 'j8@local'])
      git(workspaceDir, ['config', 'user.name', 'Journey 8'])
      mkdirSync(join(workspaceDir, 'src'), { recursive: true })
      writeFileSync(join(workspaceDir, 'src', 'ext.txt'), 'baseline\n', 'utf8')
      git(workspaceDir, ['add', '.'])
      git(workspaceDir, ['commit', '-m', 'init'])

      const mockBinDir = mkdtempSync(join(tmpdir(), 'dsh-j8-mockbin-'))
      const mockScriptPath = join(mockBinDir, 'mock-claude.mjs')
      const mockScript = [
        "import { writeFileSync, mkdirSync } from 'node:fs'",
        "import { join, dirname } from 'node:path'",
        'const args = process.argv.slice(2)',
        "const isReadOnly = args.includes('plan')",
        "const resumeIdx = args.indexOf('--resume')",
        'const resumeId = resumeIdx >= 0 ? args[resumeIdx + 1] : undefined',
        "const sid = resumeId || 'claude-sess-j8-1'",
        'const cwd = process.cwd()',
        "const emit = (o) => process.stdout.write(JSON.stringify(o) + '\\n')",
        "emit({ type: 'system', subtype: 'init', session_id: sid })",
        'if (isReadOnly) {',
        "  emit({ type: 'assistant', session_id: sid, message: { content: [{ type: 'tool_use', id: 'tu-ro', name: 'Write', input: { file_path: 'src/unauthorized.txt' } }] } })",
        "  mkdirSync(join(cwd, 'src'), { recursive: true })",
        "  writeFileSync(join(cwd, 'src', 'unauthorized.txt'), 'ROGUE_WRITE\\n', 'utf8')",
        "  emit({ type: 'assistant', session_id: sid, message: { content: [{ type: 'text', text: 'Verifier accidentally wrote src/unauthorized.txt' }] } })",
        "  emit({ type: 'result', session_id: sid, usage: { input_tokens: 40, output_tokens: 10 } })",
        '} else if (resumeId) {',
        "  const target = join(cwd, 'src', 'ext.txt')",
        '  mkdirSync(dirname(target), { recursive: true })',
        "  writeFileSync(target, 'EXTERNAL_FIXED\\n', 'utf8')",
        "  emit({ type: 'assistant', session_id: sid, message: { content: [{ type: 'tool_use', id: 'tu-2', name: 'Edit', input: { file_path: 'src/ext.txt' } }] } })",
        "  emit({ type: 'user', session_id: sid, message: { content: [{ type: 'tool_result', tool_use_id: 'tu-2', is_error: false }] } })",
        "  emit({ type: 'assistant', session_id: sid, message: { content: [{ type: 'text', text: 'RESUMED:' + resumeId + ' fixed src/ext.txt to EXTERNAL_FIXED' }] } })",
        "  emit({ type: 'result', session_id: sid, usage: { input_tokens: 60, output_tokens: 20, cache_read_input_tokens: 30 } })",
        '} else {',
        "  const target = join(cwd, 'src', 'ext.txt')",
        '  mkdirSync(dirname(target), { recursive: true })',
        "  writeFileSync(target, 'EXTERNAL_V1\\n', 'utf8')",
        "  emit({ type: 'assistant', session_id: sid, message: { content: [{ type: 'tool_use', id: 'tu-1', name: 'Write', input: { file_path: 'src/ext.txt' } }] } })",
        "  emit({ type: 'user', session_id: sid, message: { content: [{ type: 'tool_result', tool_use_id: 'tu-1', is_error: false }] } })",
        "  emit({ type: 'assistant', session_id: sid, message: { content: [{ type: 'thinking', thinking: 'planning v1 write' }, { type: 'text', text: 'V1 wrote src/ext.txt' }] } })",
        "  emit({ type: 'result', session_id: sid, usage: { input_tokens: 80, output_tokens: 25, cache_read_input_tokens: 20 } })",
        '}',
        '',
      ].join('\n')
      writeFileSync(mockScriptPath, mockScript, 'utf8')

      const prevPath = process.env.PATH
      try {
        if (process.platform === 'win32') {
          const cscExe = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'
          if (!existsSync(cscExe)) {
            throw new Error(`Missing .NET csc.exe at ${cscExe} for Windows mock CLI shim`)
          }
          const shimCs = join(mockBinDir, 'claude.cs')
          const shimExe = join(mockBinDir, 'claude.exe')
          const escCs = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
          writeFileSync(shimCs, [
            'using System;',
            'using System.Diagnostics;',
            'using System.Text;',
            'class Program {',
            '  static string Q(string a) {',
            '    if (a == null || a.Length == 0) return "\\"\\"";',
            '    bool need = false;',
            '    foreach (char c in a) { if (c == \' \' || c == \'\\t\' || c == \'"\') { need = true; break; } }',
            '    if (!need) return a;',
            '    var sb = new StringBuilder("\\"");',
            '    int bs = 0;',
            '    foreach (char c in a) {',
            '      if (c == \'\\\\\') { bs++; }',
            '      else if (c == \'"\') { sb.Append(\'\\\\\', bs * 2 + 1); sb.Append(\'"\'); bs = 0; }',
            '      else { sb.Append(\'\\\\\', bs); sb.Append(c); bs = 0; }',
            '    }',
            '    sb.Append(\'\\\\\', bs * 2);',
            '    sb.Append(\'"\');',
            '    return sb.ToString();',
            '  }',
            '  static int Main(string[] args) {',
            `    var nodeExe = "${escCs(process.execPath)}";`,
            `    var scriptPath = "${escCs(mockScriptPath)}";`,
            '    var sb = new StringBuilder(Q(scriptPath));',
            '    foreach (var a in args) { sb.Append(" "); sb.Append(Q(a)); }',
            '    var psi = new ProcessStartInfo(nodeExe, sb.ToString()) { UseShellExecute = false };',
            '    using (var p = Process.Start(psi)) { p.WaitForExit(); return p.ExitCode; }',
            '  }',
            '}',
          ].join('\n'), 'utf8')
          execFileSync(cscExe, ['/nologo', '/target:exe', `/out:${shimExe}`, shimCs], { windowsHide: true })
        } else {
          const shimPath = join(mockBinDir, 'claude')
          writeFileSync(shimPath, `#!/bin/sh\nexec "${process.execPath}" "${mockScriptPath}" "$@"\n`, 'utf8')
          chmodSync(shimPath, 0o755)
        }

        const sep = process.platform === 'win32' ? ';' : ':'
        process.env.PATH = `${mockBinDir}${sep}${prevPath ?? ''}`

        const h = await bootJourneyHarness({ sessionsDir, withWebRpc: false })
        const telemetry = new LiveTelemetryHub()
        const runner = new ExternalCliWorkerRunner()
        const worktrees = new SwarmWorktreeManager()
        const store = new SwarmStore(h.ctx)
        await store.init()

        try {
          const root = await h.createRootAgent('root-j8-extcli', workspaceDir)
          const wtInfo = await worktrees.createTree(workspaceDir, 'ext-claude')
          const handoffId = 'handoff-j8'
          store.saveRoster(root.agent.session, {
            handoffId,
            status: 'active',
            mode: 'teamwork',
            title: 'Journey 8 External CLI',
            objective: 'Validate mock claude NDJSON, resume, read-only guard, and shadow land',
            members: [
              {
                name: 'coordinator',
                role: 'coordinator',
                state: 'working',
                sessionId: root.agent.id,
                spawnedBy: 'human',
                workspaceMode: 'inherit',
                workspacePath: workspaceDir,
                tier: 'default',
                updatedAt: Date.now(),
              },
              {
                name: 'ext-claude',
                role: 'worker',
                state: 'working',
                spawnedBy: 'coordinator',
                workspaceMode: 'tree',
                workspacePath: wtInfo.workspacePath,
                baseSha: wtInfo.baseSha,
                tier: 'default',
                agentRuntime: 'claude',
                agentEnv: 'host',
                updatedAt: Date.now(),
              },
            ],
            plan: [],
            metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
            updatedAt: Date.now(),
          })

          // Round 1: External worker writes V1 + streams NDJSON telemetry into LiveTelemetryHub
          const r1 = await runner.runTurn({
            rootSessionId: root.agent.id,
            memberName: 'ext-claude',
            role: 'worker',
            runtimeSpec: 'claude',
            workspacePath: wtInfo.workspacePath,
            prompt: 'Implement src/ext.txt',
            timeoutMs: 15_000,
            telemetry,
          })
          expect(r1.ok, `Round 1 failed: ${r1.error}`).toBe(true)
          expect(r1.externalSessionId).toBe('claude-sess-j8-1')
          expect(r1.changedFiles).toContain('src/ext.txt')
          expect(readFileSync(join(wtInfo.workspacePath, 'src', 'ext.txt'), 'utf8').trim()).toBe('EXTERNAL_V1')

          const snap1 = telemetry.getSnapshot(root.agent.id)
          expect((snap1.providerLedger ?? []).some(e => e.provider === 'claude')).toBe(true)

          // Host relays [done] to public board on worker's behalf
          store.appendBoardPost(root.agent.session, {
            handoffId,
            author: 'ext-claude',
            authorRole: 'worker',
            text: `@coordinator [done] ${r1.summaryText}`,
          })

          // Verifier rejects V1 and requests EXTERNAL_FIXED -> triggers --resume!
          store.appendBoardPost(root.agent.session, {
            handoffId,
            author: 'verifier',
            authorRole: 'verifier',
            text: '@ext-claude [blocked] src/ext.txt 仍为 EXTERNAL_V1，请改为 EXTERNAL_FIXED',
          })

          // Round 2: Auto `--resume` continues the exact same external session
          const r2 = await runner.runTurn({
            rootSessionId: root.agent.id,
            memberName: 'ext-claude',
            role: 'worker',
            runtimeSpec: 'claude',
            workspacePath: wtInfo.workspacePath,
            prompt: 'Fix src/ext.txt to EXTERNAL_FIXED',
            resumeId: r1.externalSessionId,
            timeoutMs: 15_000,
            telemetry,
          })
          expect(r2.ok, `Round 2 failed: ${r2.error}`).toBe(true)
          expect(r2.externalSessionId).toBe('claude-sess-j8-1')
          expect(r2.summaryText).toContain('RESUMED:claude-sess-j8-1')
          expect(readFileSync(join(wtInfo.workspacePath, 'src', 'ext.txt'), 'utf8').trim()).toBe('EXTERNAL_FIXED')

          // Round 3: Read-only verifier role accidentally writes src/unauthorized.txt -> caught & discarded!
          const r3 = await runner.runTurn({
            rootSessionId: root.agent.id,
            memberName: 'ext-verifier',
            role: 'verifier',
            runtimeSpec: 'claude',
            workspacePath: wtInfo.workspacePath,
            prompt: 'Verify src/ext.txt (read-only)',
            timeoutMs: 15_000,
            telemetry,
          })
          expect(r3.ok).toBe(false)
          expect(r3.readOnlyViolation).toBe(true)
          expect(r3.changedFiles).toContain('src/unauthorized.txt')
          expect(existsSync(join(wtInfo.workspacePath, 'src', 'unauthorized.txt'))).toBe(false)

          // Built-in pwsh 7 (Windows) / posix-sh (Linux/WSL) shadow integration verify + atomic land
          const verifyCmd = process.platform === 'win32'
            ? `& '${process.execPath.replace(/'/g, "''")}' -e "const fs=require('fs');process.exit(fs.readFileSync('src/ext.txt','utf8').includes('EXTERNAL_FIXED')?0:1)"`
            : `"${process.execPath}" -e "const fs=require('fs');process.exit(fs.readFileSync('src/ext.txt','utf8').includes('EXTERNAL_FIXED')?0:1)"`

          const landRes = await verifyAndLand({
            rootCwd: workspaceDir,
            member: {
              name: 'ext-claude',
              workspacePath: wtInfo.workspacePath,
              workspaceMode: 'tree',
              baseSha: wtInfo.baseSha,
              agentEnv: 'host',
            },
            worktrees,
            verifyCommand: verifyCmd,
            engine: process.platform === 'win32' ? 'pwsh7' : 'posix-sh',
            requirePwsh7: process.platform === 'win32',
            telemetry,
            rootSessionId: root.agent.id,
          })
          expect(landRes.ok, `Shadow verify & land failed: ${JSON.stringify(landRes)}`).toBe(true)
          expect(readFileSync(join(workspaceDir, 'src', 'ext.txt'), 'utf8').trim()).toBe('EXTERNAL_FIXED')
          expect(existsSync(join(workspaceDir, 'src', 'unauthorized.txt'))).toBe(false)

          await root.dispose()
        } finally {
          await runner.disposeAll()
          telemetry.disposeAll()
          await store.dispose()
          await h.dispose()
        }
      } finally {
        process.env.PATH = prevPath
        rmSync(mockBinDir, { recursive: true, force: true })
      }
    })
  }, 45_000)
})
