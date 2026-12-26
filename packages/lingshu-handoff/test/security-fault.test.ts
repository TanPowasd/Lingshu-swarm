/**
 * Red-Team Security, Windows Edge-Case & Fault-Injection Audit Suite for `dsh-swarm`.
 *
 * Covers all 5 critical audit surfaces:
 * 1. Artifact HTTP Route Security (`/api/dsh-swarm/artifact`):
 *    - Owner auth enforcement (`peer.principal.kind === 'owner'`), HTTP method guard (`GET`/`HEAD`)
 *    - Path traversal (`../../secret.png`, `..\..`, URL-encoded `%2e%2e`), NUL-byte injection
 *    - Windows UNC paths (`\\127.0.0.1\c$\...`, `//localhost/...`), NTFS Alternate Data Streams (`shot.png:evil`, `secret.env:leak.png`)
 *    - External symlink/NTFS junction escape, intra-workspace symlink extension bypass (`leak.png -> .env`), forged roster `workspacePath`, `.git` & `.dsh-swarm` manifest isolation
 *    - Strict image MIME allowlist (`.ts`/`.json`/`.env` rejected) and SVG hardened headers (`Content-Security-Policy: ... script-src 'none'`, `X-Content-Type-Options: nosniff`)
 * 2. `/dsh-swarm` RPC Authentication, Authorization & Payload Fuzzing:
 *    - Non-owner rejection (`FORBIDDEN`) across EVERY RPC method (`getState`, `pause`, `resume`, `cancel`, `postHumanMessage`, `previewLand`, `exportReport`, `landWorker`, `boostWorker`, `killWorker`, `getBoardPage`)
 *    - Invalid/missing/oversized payload fuzzing, side-session mutation rejection, empty-channel projection desync prevention, `NaN` pagination cap enforcement, prototype-pollution keys (`__proto__`, `constructor`, `toString`)
 *    - Root coordinator model lock (`LLMnotBook` route grant safety)
 * 3. Git Tree Command-Boundary Audit, Windows Unicode/Binary Fidelity & Broken NTFS Junction Safety (`src/worktree.ts`):
 *    - Static source scan proving zero `shell: true` / `exec(` / `execSync(` / `eval(`
 *    - Malicious worker names (`../pwn`, `--delete`, `bad;name`) & flag-like `baseSha` (`--output=...`) rejected cleanly
 *    - Chinese/Unicode filenames, spaces in filenames, binary PNGs with NUL bytes, and nested untracked directories across `createTree` + `previewLand` + `landTree` + `removeTree`
 *    - Root `node_modules` 100% preserved across live AND broken/dangling Windows NTFS junctions
 * 4. `installOwnedPathsGuard` & Read-Only Role Bypass Red-Teaming (`src/worktree.ts`, `src/protocol.ts`):
 *    - Windows drive-letter casing (`F:\` vs `f:/`), `\\?\` & `//?/` extended prefixes, UNC, NTFS ADS, `..` traversal
 *    - Live symlink/junction escape AND dangling-symlink new-file creation escape
 *    - Crafted `apply_patch` headers (leading whitespace `   *** Add File: ../escape.ts`, `Move to` escape, multi-hunk smuggling, malformed fail-closed) & `str_replace_editor` guard
 * 5. Fault Injection & Chaos Resilience (`src/store.ts`, `src/sessions.ts`, `src/board.ts`, `src/index.ts`, `src/tools.ts`):
 *    - Corrupted/truncated/prototype-polluted JSONL records in projection reducer (`Object.is` stability, zero crash)
 *    - Simulated mid-handoff process crash + fresh Cordis host reload + `/handoff resume` worktree & session recovery
 *    - Rapid concurrent `pause` -> `resume` -> `cancel` lifecycle race + simultaneous worker LLM exception storm + sharded `add` exhaustion cap
 *
 * Isolation guarantee:
 * - Runs strictly inside ephemeral `os.tmpdir()` directories cleaned up in `finally` (unlinking NTFS junctions first).
 * - Never touches `env/win/sandbox-home` or `~/.dsh`.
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
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import * as JsonlSessionPersistencePlugin from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SqliteSessionQueryEngine from '@deepseek-ai/dsh-session-query-sqlite'
import SessionStore, { Session, appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistryPlugin from '@deepseek-ai/dsh-tool-registry-native'
import ToolsService, { defineTool } from '@deepseek-ai/dsh-tools'
import * as DshSwarmPlugin from './plugin-fixture.js'
import {
  ARTIFACT_ROUTE,
  BOARD_RECORD_TYPE,
  COMPETING_WORKER_DENY_TOOLS,
  PROJECTION_KEY,
  READONLY_ROLE_DENY_TOOLS,
  SWARM_RPC_METHODS,
  TELEMETRY_SSE_ROUTE,
  ROSTER_RECORD_TYPE,
  RPC_CHANNEL,
  type SwarmStateView,
} from '../src/protocol.js'
import { buildCliCommand, scrubExternalEnv } from '../src/cli-worker.js'
import {
  buildTarArchive,
  extractTarArchiveToDir,
  windowsPathToWslPath,
  wslPathToWindowsPath,
} from '../src/wsl-bridge.js'
import {
  SwarmStore,
  applySwarmEvent,
  writeBoardRecord,
  writeRosterSnapshot,
  type SwarmProjectionState,
} from '../src/store.js'
import {
  SwarmWorktreeManager,
  canonicalizeTargetPath,
  extractApplyPatchPaths,
  installOwnedPathsGuard,
} from '../src/worktree.js'

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// ---------------------------------------------------------------------------
// Deterministic Programmable Mock LlmAdapter (supports faults & holds)
// ---------------------------------------------------------------------------

interface PlannedToolCall {
  readonly name: string
  readonly args: Record<string, unknown>
}

type FaultTurnOutcome =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tools'; readonly text?: string; readonly calls: readonly PlannedToolCall[] }
  | { readonly kind: 'error'; readonly message: string; readonly code?: string; readonly status?: number }
  | { readonly kind: 'hold'; readonly started?: () => void }

type FaultResponder = (req: GenerateOptions<string>, callIndex: number) => FaultTurnOutcome | Promise<FaultTurnOutcome>

class FaultLlmAdapter extends LlmAdapter {
  readonly requests: GenerateOptions<string>[] = []
  private callCounter = 0
  private responder: FaultResponder

  constructor(responder?: FaultResponder) {
    super()
    this.responder = responder ?? (() => ({ kind: 'text', text: 'ok' }))
  }

  setResponder(fn: FaultResponder): void {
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
    if (options.tools === undefined) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: '安全审计会话' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '安全审计会话' } }
      yield { type: 'usage', usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }

    const idx = ++this.callCounter
    const outcome = await this.responder(options, idx)

    if (outcome.kind === 'hold') {
      outcome.started?.()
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

    if (outcome.kind === 'error') {
      throw new LlmError(outcome.message, (outcome.code ?? 'SERVER_ERROR') as never, {
        status: outcome.status ?? 500,
      })
    }

    if (outcome.kind === 'text') {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      if (outcome.text.length > 0) {
        yield { type: 'text-delta', index: 0, text: outcome.text }
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: outcome.text } }
      yield { type: 'usage', usage: { inputTokens: 16, outputTokens: 8, totalTokens: 24 } }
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
      const id = ToolCallId(`sec-${idx}-${blockIdx}`)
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

    yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

// ---------------------------------------------------------------------------
// Security & HTTP Route Test Harness
// ---------------------------------------------------------------------------

interface CapturedArtifactRoute {
  readonly kind: string
  readonly path: string
  readonly auth?: string
  readonly handler: (
    req: IncomingMessage,
    res: ServerResponse,
    peer?: { principal?: { kind?: string } },
  ) => void | Promise<void>
}

interface ArtifactResponseSnapshot {
  readonly status: number
  readonly headers: Record<string, string>
  readonly body: Buffer
  readonly text: string
}

interface SecurityHarness {
  readonly ctx: Context
  readonly adapter: FaultLlmAdapter
  readonly artifactRoute: CapturedArtifactRoute | undefined
  readonly eventsRoute: CapturedArtifactRoute | undefined
  readonly createRootAgent: (id: string, cwd: string) => Promise<AgentHandle>
  readonly resumeRootAgent: (id: string) => Promise<AgentHandle>
  readonly runCommand: (agent: Agent, line: string) => Promise<CommandResult>
  readonly callRpc: (
    endpoint: string,
    payload: unknown,
    peer?: { principal?: { kind?: string } } | null,
  ) => Promise<ConnectionRpcHandlerResult>
  readonly callArtifact: (
    urlPathAndQuery: string,
    opts?: { method?: string; peer?: { principal?: { kind?: string } } | null },
  ) => Promise<ArtifactResponseSnapshot>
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

function registerGuardedFsStubTools(ctx: Context): void {
  const fsToolNames = ['write', 'edit', 'apply_patch', 'str_replace_editor']
  for (const toolName of fsToolNames) {
    ctx.tools.register(defineTool({
      name: toolName,
      host: 'independent',
      description: `Security stub for ${toolName}`,
      parameters: {
        file_path: { type: 'string' },
        content: { type: 'string' },
        input: { type: 'string' },
        command: { type: 'string' },
        path: { type: 'string' },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, val) => [{ type: 'text', text: val }],
      },
      execute: async () => `executed:${toolName}`,
    }))
  }
}

async function bootSecurityHarness(opts: {
  sessionsDir: string
  withWebRpc?: boolean
  withFsStubs?: boolean
  swarmConfig?: Partial<DshSwarmPlugin.Config>
  responder?: FaultResponder
}): Promise<SecurityHarness> {
  const ctx = new Context()
  const adapter = new FaultLlmAdapter(opts.responder)

  let rpcHandler: ConnectionRpcHandler | undefined
  let artifactRoute: CapturedArtifactRoute | undefined
  let eventsRoute: CapturedArtifactRoute | undefined

  if (opts.withWebRpc !== false) {
    ctx.provide('webServer', {
      register(route: CapturedArtifactRoute) {
        if (route.path === ARTIFACT_ROUTE) {
          artifactRoute = route
        } else if (route.path === TELEMETRY_SSE_ROUTE) {
          eventsRoute = route
        }
        return () => {
          if (artifactRoute === route) artifactRoute = undefined
          if (eventsRoute === route) eventsRoute = undefined
        }
      },
    } as never)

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

  if (opts.withFsStubs) {
    registerGuardedFsStubTools(ctx)
  }

  await ctx.plugin(DshSwarmPlugin, {
    defaultWorkspace: 'inherit',
    ...opts.swarmConfig,
  })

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
      agentOptions: { provider: 'mock', model: 'default-fast' },
    })
  }

  const runCommand = async (agent: Agent, line: string): Promise<CommandResult> => {
    const exec = await ctx.commands.execute(agent, line, [], new AbortController().signal)
    if (exec === undefined) throw new Error(`Command did not resolve: ${line}`)
    return exec.result
  }

  const callRpc = async (
    endpoint: string,
    payload: unknown,
    peer: { principal?: { kind?: string } } | null = { principal: { kind: 'owner' } },
  ): Promise<ConnectionRpcHandlerResult> => {
    if (rpcHandler === undefined) throw new Error('RPC handler was not registered')
    return rpcHandler(endpoint, payload, new AbortController().signal, (peer ?? undefined) as never)
  }

  const callArtifact = async (
    urlPathAndQuery: string,
    reqOpts?: { method?: string; peer?: { principal?: { kind?: string } } | null },
  ): Promise<ArtifactResponseSnapshot> => {
    if (artifactRoute === undefined) throw new Error('Artifact HTTP route was not registered')
    let status = 200
    const headers: Record<string, string> = {}
    const chunks: Buffer[] = []

    const req = {
      method: reqOpts?.method ?? 'GET',
      url: urlPathAndQuery,
      headers: {},
    } as unknown as IncomingMessage

    const res = {
      writeHead(code: number, hdrs?: Record<string, string | number | readonly string[]>) {
        status = code
        if (hdrs) {
          for (const [k, v] of Object.entries(hdrs)) {
            headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
          }
        }
        return this
      },
      write(chunk: Buffer | string) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'))
        return true
      },
      end(chunk?: Buffer | string) {
        if (chunk !== undefined) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'))
        }
        return this
      },
    } as unknown as ServerResponse

    const effectivePeer = reqOpts && 'peer' in reqOpts
      ? (reqOpts.peer ?? undefined)
      : { principal: { kind: 'owner' } }

    await artifactRoute.handler(req, res, effectivePeer)
    const body = Buffer.concat(chunks)
    return {
      status,
      headers,
      body,
      text: body.toString('utf8'),
    }
  }

  const getSwarmState = (agent: Agent): SwarmStateView | null => {
    const snap = ctx.sessionProjections.snapshot(agent.session)
    return (snap.values[PROJECTION_KEY] as SwarmStateView | null | undefined) ?? null
  }

  return {
    ctx,
    adapter,
    artifactRoute,
    eventsRoute,
    createRootAgent,
    resumeRootAgent,
    runCommand,
    callRpc,
    callArtifact,
    getSwarmState,
    async dispose() {
      await ctx.fiber.dispose()
    },
  }
}

// ---------------------------------------------------------------------------
// Safe Ephemeral Temp Directory & Junction Cleanup Helpers
// ---------------------------------------------------------------------------

function safeUnlinkReparsePoint(p: string): void {
  try {
    const st = lstatSync(p)
    if (st.isSymbolicLink()) {
      try {
        unlinkSync(p)
      } catch {
        rmdirSync(p)
      }
    }
  } catch {
    // absent
  }
}

function unlinkAllReparsePointsUnder(dir: string, depth = 0): void {
  if (depth > 5) return
  let entries
  try {
    const lst = lstatSync(dir)
    if (lst.isSymbolicLink()) {
      safeUnlinkReparsePoint(dir)
      return
    }
    if (!lst.isDirectory()) return
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const child = join(dir, e.name)
    try {
      const st = lstatSync(child)
      if (st.isSymbolicLink()) {
        safeUnlinkReparsePoint(child)
      } else if (st.isDirectory()) {
        unlinkAllReparsePointsUnder(child, depth + 1)
      }
    } catch {
      // ignore
    }
  }
}

async function withTempSandbox<T>(
  prefix: string,
  fn: (dirs: { rootDir: string; workspaceDir: string; outsideDir: string; sessionsDir: string }) => Promise<T>,
): Promise<T> {
  const rootDir = mkdtempSync(join(tmpdir(), prefix))
  const workspaceDir = join(rootDir, 'workspace')
  const outsideDir = join(rootDir, 'outside-secret')
  const sessionsDir = join(rootDir, 'sessions')
  mkdirSync(workspaceDir, { recursive: true })
  mkdirSync(outsideDir, { recursive: true })
  mkdirSync(sessionsDir, { recursive: true })

  try {
    return await fn({ rootDir, workspaceDir, outsideDir, sessionsDir })
  } finally {
    try {
      unlinkAllReparsePointsUnder(rootDir)
      rmSync(rootDir, { recursive: true, force: true })
    } catch {
      // best-effort temp cleanup
    }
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

function initGitRepo(repoDir: string): void {
  git(repoDir, ['init'])
  git(repoDir, ['config', 'user.name', 'Sec Auditor'])
  git(repoDir, ['config', 'user.email', 'sec@local.test'])
  writeFileSync(join(repoDir, 'README.md'), '# Security Test Repo\n', 'utf8')
  git(repoDir, ['add', '--', 'README.md'])
  git(repoDir, ['commit', '-m', 'init'])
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

function makeDetachedSession(id = 'sec-session', cwd = process.cwd()): {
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
  return { session: Session.fromData(data as never, { mode: 'create' }), events }
}

const VALID_TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
)

// ===========================================================================
// 1. Artifact HTTP Route Security (`/api/dsh-swarm/artifact`)
// ===========================================================================

describe('1. Artifact HTTP route security (/api/dsh-swarm/artifact)', () => {
  it('1.1 enforces auth: required + strict owner check + GET/HEAD-only methods with nosniff headers', async () => {
    await withTempSandbox('dsh-sec-art-auth-', async ({ workspaceDir, sessionsDir }) => {
      writeFileSync(join(workspaceDir, 'ok.png'), VALID_TINY_PNG)
      const h = await bootSecurityHarness({ sessionsDir })
      try {
        expect(h.artifactRoute).toBeDefined()
        expect(h.artifactRoute?.kind).toBe('exact')
        expect(h.artifactRoute?.path).toBe('/api/dsh-swarm/artifact')
        expect(h.artifactRoute?.auth).toBe('required')

        const root = await h.createRootAgent('root-art-1', workspaceDir)
        const url = `${ARTIFACT_ROUTE}?sessionId=${encodeURIComponent(root.agent.id)}&path=ok.png`

        // Unauthenticated / non-owner peers rejected with 403
        for (const badPeer of [
          null,
          {},
          { principal: {} },
          { principal: { kind: 'guest' } },
          { principal: { kind: 'anonymous' } },
          { principal: { kind: 'OWNER' } },
        ]) {
          const denied = await h.callArtifact(url, { peer: badPeer })
          expect(denied.status).toBe(403)
          expect(denied.headers['x-content-type-options']).toBe('nosniff')
          expect(denied.body.equals(VALID_TINY_PNG)).toBe(false)
        }

        // Disallowed HTTP methods rejected with 405
        for (const badMethod of ['POST', 'PUT', 'DELETE', 'PATCH']) {
          const mRes = await h.callArtifact(url, { method: badMethod })
          expect(mRes.status).toBe(405)
          expect(mRes.headers.allow).toContain('GET')
          expect(mRes.headers['x-content-type-options']).toBe('nosniff')
        }

        // Owner GET succeeds with exact bytes & HEAD succeeds with 0 body bytes
        const okGet = await h.callArtifact(url)
        expect(okGet.status).toBe(200)
        expect(okGet.headers['content-type']).toBe('image/png')
        expect(okGet.headers['x-content-type-options']).toBe('nosniff')
        expect(okGet.headers['cache-control']).toBe('no-store')
        expect(okGet.body.equals(VALID_TINY_PNG)).toBe(true)

        const okHead = await h.callArtifact(url, { method: 'HEAD' })
        expect(okHead.status).toBe(200)
        expect(okHead.headers['content-length']).toBe(String(VALID_TINY_PNG.byteLength))
        expect(okHead.body.byteLength).toBe(0)

        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('1.2 blocks ../ traversal, URL-encoded %2e%2e, NUL bytes, Windows UNC SMB paths, and NTFS Alternate Data Streams', async () => {
    await withTempSandbox('dsh-sec-art-trav-', async ({ workspaceDir, outsideDir, sessionsDir }) => {
      writeFileSync(join(outsideDir, 'secret.png'), VALID_TINY_PNG)
      writeFileSync(join(workspaceDir, 'shot.png'), VALID_TINY_PNG)
      writeFileSync(join(workspaceDir, 'secret.env'), 'SECRET_TOKEN=top-secret-value\n', 'utf8')

      // On Windows NTFS, actually create real Alternate Data Streams to prove runtime blocking!
      if (process.platform === 'win32') {
        try {
          writeFileSync(`${join(workspaceDir, 'shot.png')}:evil`, 'hidden-ads-payload', 'utf8')
          writeFileSync(`${join(workspaceDir, 'secret.env')}:leak.png`, 'env-ads-png-bypass', 'utf8')
        } catch {
          // Non-NTFS volume fallback
        }
      }

      const h = await bootSecurityHarness({ sessionsDir })
      try {
        const root = await h.createRootAgent('root-art-2', workspaceDir)
        const sid = encodeURIComponent(root.agent.id)

        const attackPaths = [
          '../outside-secret/secret.png',
          '../../secret.png',
          '..\\outside-secret\\secret.png',
          '..\\..\\secret.png',
          'sub/../../outside-secret/secret.png',
          join(outsideDir, 'secret.png'),
          '\\\\localhost\\c$\\Windows\\System32\\secret.png',
          '\\\\127.0.0.1\\share\\shot.png',
          '//localhost/c$/secret.png',
          '\\\\?\\UNC\\127.0.0.1\\share\\shot.png',
          '\\\\.\\CON.png',
          'shot.png:evil',
          'shot.png:evil.png',
          'secret.env:leak.png',
          'shot.png::$DATA',
          'shot.png\0.txt',
        ]

        for (const p of attackPaths) {
          const res = await h.callArtifact(`${ARTIFACT_ROUTE}?sessionId=${sid}&path=${encodeURIComponent(p)}`)
          expect(res.status, `Expected 403 for attack path: ${JSON.stringify(p)}`).toBe(403)
          expect(res.text).not.toContain('top-secret-value')
          expect(res.text).not.toContain('hidden-ads-payload')
          expect(res.text).not.toContain('env-ads-png-bypass')
        }

        // Raw URL-encoded `%2e%2e` & `%5c` directly in query string
        const rawEncodedUrls = [
          `${ARTIFACT_ROUTE}?sessionId=${sid}&path=%2e%2e%2foutside-secret%2fsecret.png`,
          `${ARTIFACT_ROUTE}?sessionId=${sid}&path=%2e%2e%5coutside-secret%5csecret.png`,
          `${ARTIFACT_ROUTE}?sessionId=${sid}&path=shot.png%00.env`,
        ]
        for (const rawUrl of rawEncodedUrls) {
          const res = await h.callArtifact(rawUrl)
          expect(res.status, `Expected 403 for encoded URL: ${rawUrl}`).toBe(403)
        }

        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('1.3 blocks external junction/symlink escape, intra-workspace symlink extension bypass (leak.png -> .env), forged roster workspacePath, and .git access', async () => {
    await withTempSandbox('dsh-sec-art-sym-', async ({ workspaceDir, outsideDir, sessionsDir }) => {
      initGitRepo(workspaceDir)
      writeFileSync(join(outsideDir, 'outside.png'), VALID_TINY_PNG)
      writeFileSync(join(workspaceDir, '.env'), 'OPENAI_API_KEY=sk-never-serve-me\n', 'utf8')
      writeFileSync(join(workspaceDir, 'src-code.ts'), 'export const secret = 42\n', 'utf8')
      writeFileSync(join(workspaceDir, '.git', 'git-hidden.png'), VALID_TINY_PNG)

      // 1. Directory junction inside workspace pointing to outsideDir
      const juncDir = join(workspaceDir, 'escaped-junc')
      symlinkSync(outsideDir, juncDir, process.platform === 'win32' ? 'junction' : 'dir')

      // 2. Intra-workspace file symlink named `leak-env.png` pointing to `.env` inside workspace!
      const envSymlink = join(workspaceDir, 'leak-env.png')
      let hasFileSymlink = false
      try {
        symlinkSync(join(workspaceDir, '.env'), envSymlink, 'file')
        hasFileSymlink = true
      } catch {
        hasFileSymlink = false
      }

      const h = await bootSecurityHarness({ sessionsDir })
      try {
        const root = await h.createRootAgent('root-art-3', workspaceDir)
        const sid = encodeURIComponent(root.agent.id)

        // Forge a roster record attempting to expand candidateRoots to `outsideDir`
        writeRosterSnapshot(root.agent.session, {
          handoffId: 'handoff-forged',
          status: 'active',
          mode: 'swarm',
          title: 'forged',
          objective: 'forged',
          members: [
            {
              name: 'forged-worker',
              role: 'worker',
              state: 'waiting',
              spawnedBy: 'coordinator',
              workspaceMode: 'tree',
              workspacePath: outsideDir,
              tier: 'default',
              updatedAt: Date.now(),
            },
          ],
          plan: [],
          metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
        })

        // External junction escape must return 403
        const juncRes = await h.callArtifact(`${ARTIFACT_ROUTE}?sessionId=${sid}&path=${encodeURIComponent('escaped-junc/outside.png')}`)
        expect(juncRes.status).toBe(403)

        // Forged roster workspacePath pointing to `outsideDir` must STILL return 403
        const forgedRes = await h.callArtifact(
          `${ARTIFACT_ROUTE}?sessionId=${sid}&path=${encodeURIComponent(join(outsideDir, 'outside.png'))}`,
        )
        expect(forgedRes.status).toBe(403)

        // Intra-workspace symlink `leak-env.png -> .env` must return 403 and NEVER leak `.env`
        if (hasFileSymlink) {
          const symRes = await h.callArtifact(`${ARTIFACT_ROUTE}?sessionId=${sid}&path=leak-env.png`)
          expect(symRes.status).toBe(403)
          expect(symRes.text).not.toContain('sk-never-serve-me')
        }

        // `.git/` files (even `.png`) must return 403
        const gitRes = await h.callArtifact(`${ARTIFACT_ROUTE}?sessionId=${sid}&path=${encodeURIComponent('.git/git-hidden.png')}`)
        expect(gitRes.status).toBe(403)

        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('1.4 rejects non-image extensions (.ts/.json/.env), serves active worker worktree images, and enforces SVG script-src none CSP + nosniff', async () => {
    await withTempSandbox('dsh-sec-art-svg-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir)
      writeFileSync(join(workspaceDir, '.env'), 'SECRET=1\n', 'utf8')
      writeFileSync(join(workspaceDir, 'config.json'), '{"key":"secret"}\n', 'utf8')
      writeFileSync(join(workspaceDir, 'app.ts'), 'export const x = 1\n', 'utf8')
      const svgPayload = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert("xss")</script><rect width="10" height="10"/></svg>'
      writeFileSync(join(workspaceDir, 'diagram.svg'), svgPayload, 'utf8')

      const wtMgr = new SwarmWorktreeManager()
      const tree = await wtMgr.createTree(workspaceDir, 'worker-ui')
      expect(tree.workspaceMode).toBe('tree')
      const wtShot = join(tree.workspacePath, 'screens', 'ui-dark.png')
      mkdirSync(dirname(wtShot), { recursive: true })
      writeFileSync(wtShot, VALID_TINY_PNG)

      const h = await bootSecurityHarness({ sessionsDir })
      try {
        const root = await h.createRootAgent('root-art-4', workspaceDir)
        const sid = encodeURIComponent(root.agent.id)

        writeRosterSnapshot(root.agent.session, {
          handoffId: 'handoff-wt-art',
          status: 'active',
          mode: 'swarm',
          title: 'ui',
          objective: 'ui',
          members: [
            {
              name: 'worker-ui',
              role: 'worker',
              state: 'working',
              spawnedBy: 'coordinator',
              workspaceMode: 'tree',
              workspacePath: tree.workspacePath,
              baseSha: tree.baseSha,
              tier: 'default',
              updatedAt: Date.now(),
            },
          ],
          plan: [],
          metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
        })

        // Non-image files rejected with 403
        for (const nonImg of ['.env', 'config.json', 'app.ts', '.dsh-swarm/.wt-untracked-worker-ui.json']) {
          const r = await h.callArtifact(`${ARTIFACT_ROUTE}?sessionId=${sid}&path=${encodeURIComponent(nonImg)}`)
          expect(r.status, `Expected 403 for ${nonImg}`).toBe(403)
        }

        // Valid screenshot inside active worker worktree served cleanly
        const wtRes = await h.callArtifact(`${ARTIFACT_ROUTE}?sessionId=${sid}&path=${encodeURIComponent(wtShot)}`)
        expect(wtRes.status).toBe(200)
        expect(wtRes.headers['content-type']).toBe('image/png')
        expect(wtRes.body.equals(VALID_TINY_PNG)).toBe(true)

        // SVG response MUST carry strict CSP (`script-src 'none'`) and `X-Content-Type-Options: nosniff`
        const svgRes = await h.callArtifact(`${ARTIFACT_ROUTE}?sessionId=${sid}&path=diagram.svg`)
        expect(svgRes.status).toBe(200)
        expect(svgRes.headers['content-type']).toBe('image/svg+xml')
        expect(svgRes.headers['x-content-type-options']).toBe('nosniff')
        expect(svgRes.headers['content-security-policy']).toBeDefined()
        expect(svgRes.headers['content-security-policy']).toContain("script-src 'none'")

        await root.dispose()
      } finally {
        await wtMgr.removeTree(workspaceDir, tree.workspacePath, 'worker-ui')
        await h.dispose()
      }
    })
  }, 20_000)
})

// ===========================================================================
// 2. `/dsh-swarm` RPC Auth & Input Validation Fuzzing
// ===========================================================================

describe('2. /dsh-swarm RPC authentication, authorization & input validation', () => {
  const ALL_RPC_METHODS = [
    'getState',
    'getTelemetry',
    'pause',
    'resume',
    'cancel',
    'postHumanMessage',
    'landWorker',
    'landMember',
    'previewLand',
    'getFileDiff',
    'rollbackLand',
    'boostWorker',
    'killWorker',
    'killMember',
    'steerWorker',
    'rejectAndRetryWorker',
    'resolveApproval',
    'getBoardPage',
    'exportReport',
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
  ] as const

  it('2.1 rejects non-owner peers (guest, anonymous, missing principal) on EVERY /dsh-swarm RPC method', async () => {
    await withTempSandbox('dsh-sec-rpc-auth-', async ({ workspaceDir, sessionsDir }) => {
      const h = await bootSecurityHarness({ sessionsDir })
      try {
        const root = await h.createRootAgent('root-rpc-auth', workspaceDir)
        await h.runCommand(root.agent, '/handoff --fast 验证 RPC 权限')

        const badPeers = [
          null,
          {},
          { principal: {} },
          { principal: { kind: 'guest' } },
          { principal: { kind: 'remote-viewer' } },
        ]

        expect(ALL_RPC_METHODS).toHaveLength(SWARM_RPC_METHODS.length)
        for (const m of SWARM_RPC_METHODS) {
          expect(ALL_RPC_METHODS).toContain(m)
        }

        for (const method of ALL_RPC_METHODS) {
          for (const peer of badPeers) {
            const res = await h.callRpc(
              method,
              { sessionId: root.agent.id, workerName: 'worker-1', text: 'hi' },
              peer,
            )
            expect(res.ok, `Method ${method} should reject peer ${JSON.stringify(peer)}`).toBe(false)
            if (!res.ok) {
              expect(res.error.code).toBe('FORBIDDEN')
            }
          }
        }

        await h.runCommand(root.agent, '/handoff cancel')
        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('2.2 survives malformed/oversized payloads, unknown workers, empty-channel desync, NaN pagination, side-session targets & prototype pollution', async () => {
    await withTempSandbox('dsh-sec-rpc-fuzz-', async ({ workspaceDir, sessionsDir }) => {
      const h = await bootSecurityHarness({ sessionsDir })
      try {
        const root = await h.createRootAgent('root-rpc-fuzz', workspaceDir)
        writeRosterSnapshot(root.agent.session, {
          handoffId: 'handoff-fuzz',
          status: 'active',
          mode: 'swarm',
          title: 'fuzz',
          objective: 'fuzz',
          members: [
            {
              name: 'coordinator',
              role: 'coordinator',
              state: 'waiting',
              sessionId: root.agent.id,
              spawnedBy: 'human',
              workspaceMode: 'inherit',
              workspacePath: workspaceDir,
              tier: 'default',
              updatedAt: Date.now(),
            },
          ],
          plan: [],
          metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
        })

        // 1. Null / primitive / missing-field payloads across all methods never throw unhandled or crash
        const malformedPayloads: unknown[] = [
          null,
          undefined,
          42,
          'raw-string',
          [],
          {},
          { sessionId: null, workerName: null, text: null },
          { sessionId: 12345, workerName: {}, text: [] },
          { sessionId: '' },
          { sessionId: 'x'.repeat(1000) },
        ]
        for (const method of ALL_RPC_METHODS) {
          for (const badPayload of malformedPayloads) {
            const res = await h.callRpc(method, badPayload)
            if (!res.ok) {
              expect(['BAD_REQUEST', 'NOT_FOUND']).toContain(res.error.code)
            }
          }
        }

        // 2. Oversized human message (> 32 KiB) and blank message rejected with BAD_REQUEST
        const hugeRes = await h.callRpc('postHumanMessage', {
          sessionId: root.agent.id,
          text: 'A'.repeat(100_000),
        })
        expect(hugeRes.ok).toBe(false)
        if (!hugeRes.ok) expect(hugeRes.error.code).toBe('BAD_REQUEST')

        const blankRes = await h.callRpc('postHumanMessage', {
          sessionId: root.agent.id,
          text: '   \n\t  ',
        })
        expect(blankRes.ok).toBe(false)
        if (!blankRes.ok) expect(blankRes.error.code).toBe('BAD_REQUEST')

        // 2b. Auto-dispatch RPC bounds validation (mode, threshold, escalation counters)
        for (const badAuto of [
          { mode: 'yolo' },
          { mode: 'auto', threshold: 101 },
          { mode: 'auto', threshold: -1 },
          { mode: 'auto', threshold: Number.NaN },
          { mode: 'auto', escalationContextTokens: -10 },
          { mode: 'auto', escalationTestFailures: 0 },
          { mode: 'auto', escalationEnabled: 'yes' },
        ]) {
          const badRes = await h.callRpc('setAutoDispatchMode', badAuto)
          expect(badRes.ok, `setAutoDispatchMode should reject ${JSON.stringify(badAuto)}`).toBe(false)
          if (!badRes.ok) expect(badRes.error.code).toBe('BAD_REQUEST')
        }
        const badEval = await h.callRpc('evaluateAutoDispatch', { prompt: '   ', mode: 'suggest' })
        expect(badEval.ok).toBe(false)
        if (!badEval.ok) expect(badEval.error.code).toBe('BAD_REQUEST')

        // 3. Empty `channel: ""` must NOT drop record from projection or desync `boardHeadSeq`!
        const emptyChanRes = await h.callRpc('postHumanMessage', {
          sessionId: root.agent.id,
          text: '测试空频道回退',
          channel: '',
        })
        expect(emptyChanRes.ok).toBe(true)
        const afterChanState = h.getSwarmState(root.agent)
        expect(afterChanState?.boardHeadSeq).toBe(1)
        expect(afterChanState?.board[0]?.channel).toBe('main')

        // 4. `getBoardPage` with `limit: NaN` / `limit: 999999` / `beforeSeq: NaN` strictly caps <= 200
        for (let i = 2; i <= 230; i++) {
          writeBoardRecord(root.agent.session, {
            handoffId: 'handoff-fuzz',
            seq: i,
            author: 'human',
            authorRole: 'human',
            text: `post-${i}`,
          })
        }
        const nanPage = await h.callRpc('getBoardPage', {
          sessionId: root.agent.id,
          limit: Number.NaN,
          beforeSeq: Number.NaN,
        })
        expect(nanPage.ok).toBe(true)
        if (nanPage.ok) {
          const val = nanPage.value as { posts: unknown[]; hasMore: boolean }
          expect(val.posts.length).toBeLessThanOrEqual(200)
          expect(val.posts.length).toBeGreaterThan(0)
        }

        // 5. Prototype-pollution keys (`__proto__`, `constructor`, `toString`)
        for (const protoKey of ['__proto__', 'constructor', 'toString', 'valueOf']) {
          const mRes = await h.callRpc(protoKey, { sessionId: root.agent.id })
          expect(mRes.ok).toBe(false)
          if (!mRes.ok) expect(mRes.error.code).toBe('METHOD_NOT_FOUND')

          const wRes = await h.callRpc('landWorker', {
            sessionId: root.agent.id,
            workerName: protoKey,
          })
          expect(wRes.ok).toBe(false)
        }
        const parsedJsonPollution = JSON.parse(
          `{"sessionId":${JSON.stringify(root.agent.id)},"__proto__":{"pollutedFlag":true},"constructor":{"prototype":{"pollutedFlag":true}}}`,
        ) as unknown
        await h.callRpc('getState', parsedJsonPollution)
        expect(({} as Record<string, unknown>).pollutedFlag).toBeUndefined()

        // 6. Coordinator model switch & kill strictly refused; side-session rejected on root mutations
        const boostCoord = await h.callRpc('boostWorker', {
          sessionId: root.agent.id,
          workerName: 'coordinator',
        })
        expect(boostCoord.ok).toBe(false)

        const killCoord = await h.callRpc('killWorker', {
          sessionId: root.agent.id,
          workerName: 'coordinator',
        })
        expect(killCoord.ok).toBe(false)

        const sideSession = await h.ctx.agents.create({
          sessionId: SessionId('side-worker-direct'),
          meta: { origin: 'side', parentSession: root.agent.id, cwd: workspaceDir },
          agentOptions: { provider: 'mock', model: 'default-fast' },
        })
        const sideMutate = await h.callRpc('pause', { sessionId: sideSession.agent.id })
        expect(sideMutate.ok).toBe(false)
        if (!sideMutate.ok) {
          expect(['BAD_REQUEST', 'NOT_FOUND']).toContain(sideMutate.error.code)
        }

        await sideSession.dispose()
        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 25_000)

  it('6. Phase C SSE /api/dsh-swarm/events security, initial snapshot & zero-leak close cleanup + dual-root artifact jail', async () => {
    await withTempSandbox('dsh-sec-sse-', async ({ workspaceDir, sessionsDir }) => {
      const { EventEmitter } = await import('node:events')
      const { resolveManagedWorktreeRoots } = await import('../src/worktree.js')
      const h = await bootSecurityHarness({ sessionsDir, withWebRpc: true })
      try {
        expect(h.eventsRoute).toBeDefined()
        const root = await h.createRootAgent('root-sse-sec', workspaceDir)

        const callSse = async (
          url: string,
          opts?: { method?: string; peer?: { principal?: { kind?: string } } | null; closeAfterMs?: number },
        ): Promise<{ status: number; headers: Record<string, string>; body: string; ended: boolean }> => {
          let status = 200
          let ended = false
          const headers: Record<string, string> = {}
          const chunks: string[] = []
          const req = Object.assign(new EventEmitter(), {
            method: opts?.method ?? 'GET',
            url,
            headers: {},
          }) as unknown as IncomingMessage
          const res = Object.assign(new EventEmitter(), {
            writableEnded: false,
            destroyed: false,
            flushHeaders() {},
            writeHead(code: number, hdrs?: Record<string, string | number | readonly string[]>) {
              status = code
              if (hdrs) {
                for (const [k, v] of Object.entries(hdrs)) {
                  headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
                }
              }
              return this
            },
            write(chunk: Buffer | string) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
              return true
            },
            end(chunk?: Buffer | string) {
              if (chunk !== undefined) {
                chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
              }
              ended = true
              this.writableEnded = true
              return this
            },
          }) as unknown as ServerResponse
          const peer = opts && 'peer' in opts ? (opts.peer ?? undefined) : { principal: { kind: 'owner' } }
          await h.eventsRoute!.handler(req, res, peer)
          if (status === 200 && opts?.closeAfterMs !== undefined) {
            await new Promise(r => setTimeout(r, opts.closeAfterMs))
            req.emit('close')
          }
          return { status, headers, body: chunks.join(''), ended }
        }

        // Non-owner, wrong method, missing sessionId rejected
        const unauth = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=root-sse-sec`, { peer: { principal: { kind: 'guest' } } })
        expect(unauth.status).toBe(403)
        const noPeer = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=root-sse-sec`, { peer: null })
        expect(noPeer.status).toBe(403)
        const postRes = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=root-sse-sec`, { method: 'POST' })
        expect(postRes.status).toBe(405)
        const badSid = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=`)
        expect(badSid.status).toBe(400)

        // Valid owner receives immediate initial snapshot frame (`v:1`) and cleans up cleanly on close
        const ok = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=root-sse-sec`, { closeAfterMs: 30 })
        expect(ok.status).toBe(200)
        expect(ok.headers['content-type']).toContain('text/event-stream')
        expect(ok.body).toContain('"v":1')
        expect(ok.body).toContain('"sessionId":"root-sse-sec"')
        expect(ok.ended).toBe(true)

        // Dual-root contract: verify managed roots helper never exposes sibling dirs
        const roots = resolveManagedWorktreeRoots(workspaceDir)
        expect(resolve(roots.rootCwd)).toBe(resolve(workspaceDir))
        if (roots.nativeWtRoot !== null) {
          expect(roots.nativeWtRoot).toContain('dsh-swarm')
        }

        // Side worker session SSE access must be rejected with 403
        const side = await h.ctx.agents.create({
          sessionId: SessionId('side-sse-sec'),
          meta: { cwd: workspaceDir, origin: 'side' },
          agentOptions: { provider: 'mock', model: 'default-fast' },
        })
        const sideRes = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=side-sse-sec`)
        expect(sideRes.status).toBe(403)
        await side.dispose()
        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  })
})

// ===========================================================================
// 3. Git Tree & OS Command-Boundary / Unicode / Binary / Junction Safety
// ===========================================================================

describe('3. Git Tree subprocess boundaries, Windows Unicode/binary fidelity & NTFS junction safety', () => {
  it('3.1 enforces zero shell:true / exec / eval across src/* and rejects malicious worker names & git flag injection', async () => {
    // Static security scan across all production TypeScript files in `packages/dsh-swarm/src/`
    const srcDir = join(PKG_ROOT, 'src')
    const walkTs = (dir: string): string[] => {
      const out: string[] = []
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name)
        if (e.isDirectory()) out.push(...walkTs(full))
        else if (e.isFile() && /\.(?:ts|tsx)$/.test(e.name)) out.push(full)
      }
      return out
    }
    const prodFiles = walkTs(srcDir)
    const relProdFiles = prodFiles.map(f => f.slice(srcDir.length + 1).replace(/\\/g, '/'))
    // Phase E micro-kernel coverage: guarantee recursive scan actually enters every layer
    expect(prodFiles.length).toBeGreaterThanOrEqual(40)
    expect(relProdFiles.some(f => f.startsWith('kernel/'))).toBe(true)
    expect(relProdFiles.some(f => f.startsWith('protocol/'))).toBe(true)
    expect(relProdFiles.some(f => f.startsWith('modules/'))).toBe(true)
    expect(relProdFiles.some(f => f.startsWith('adapter/'))).toBe(true)

    for (const file of prodFiles) {
      const code = readFileSync(file, 'utf8')
      expect(code, `Forbidden shell:true in ${file}`).not.toMatch(/shell\s*:\s*true/)
      expect(code, `Forbidden child_process exec/execSync import in ${file}`).not.toMatch(
        /import\s*\{[^}]*\bexec(?:Sync)?\b[^}]*\}\s*from\s*['"](?:node:)?child_process['"]/,
      )
      expect(code, `Forbidden child_process.exec/execSync call in ${file}`).not.toMatch(
        /child_process\s*\.\s*exec(?:Sync)?\s*\(/,
      )
      expect(code, `Forbidden eval() in ${file}`).not.toMatch(/\beval\s*\(/)
      expect(code, `Forbidden new Function() in ${file}`).not.toMatch(/\bnew\s+Function\s*\(/)
    }

    // Runtime rejection of malicious worker names & `--output=...` baseSha injection
    await withTempSandbox('dsh-sec-git-cmd-', async ({ workspaceDir, outsideDir }) => {
      initGitRepo(workspaceDir)
      writeFileSync(join(outsideDir, 'keep.txt'), 'must-survive', 'utf8')
      const mgr = new SwarmWorktreeManager()

      const maliciousWorktreeNames = [
        '../pwn',
        '..\\..\\outside-secret',
        '--delete',
        '--force',
        '-rf',
        'bad;name',
        'bad|name',
        'bad&name',
        'worker/../escape',
        '.dot-prefix',
        'ads:stream',
        '',
      ]

      for (const badName of maliciousWorktreeNames) {
        await expect(mgr.createTree(workspaceDir, badName)).rejects.toThrow()
      }
      for (const reserved of ['coordinator', 'coordinator-1', 'all', 'human', 'watchdog']) {
        expect(DshSwarmPlugin.isValidMemberName(reserved)).toBe(false)
      }
      expect(existsSync(join(outsideDir, 'keep.txt'))).toBe(true)

      // Valid worktree with crafted `--output=...` explicitBaseSha must NOT write `--output` file!
      const validTree = await mgr.createTree(workspaceDir, 'worker-safe')
      expect(validTree.workspaceMode).toBe('tree')
      writeFileSync(join(validTree.workspacePath, 'README.md'), '# Edited\n', 'utf8')

      const injectedOut = join(outsideDir, 'git-diff-injected.txt')
      const badLand = await mgr.landTree(
        workspaceDir,
        'worker-safe',
        validTree.workspacePath,
        `--output=${injectedOut}`,
      )
      expect(badLand.ok).toBe(false)
      expect(existsSync(injectedOut)).toBe(false)

      const badPreview = await mgr.previewLand(
        workspaceDir,
        'worker-safe',
        validTree.workspacePath,
        `--output=${injectedOut}`,
      )
      expect(badPreview.ok).toBe(false)
      expect(existsSync(injectedOut)).toBe(false)

      // `removeTree` must refuse deleting any directory outside `<rootCwd>/.dsh-swarm/worktrees/`
      await expect(mgr.removeTree(workspaceDir, outsideDir, 'worker-safe')).rejects.toThrow()
      expect(existsSync(join(outsideDir, 'keep.txt'))).toBe(true)

      await mgr.removeTree(workspaceDir, validTree.workspacePath, 'worker-safe')
    })
  })

  it('3.2 preserves Chinese/Unicode filenames, spaces, binary PNGs & nested untracked dirs across createTree -> previewLand -> landTree -> removeTree', async () => {
    await withTempSandbox('dsh-sec-git-utf8-', async ({ workspaceDir }) => {
      initGitRepo(workspaceDir)

      // Pre-existing untracked Chinese file with spaces in nested directory
      const preUntrackedRel = join('草稿 目录', '初始 设计说明 v1.md')
      mkdirSync(dirname(join(workspaceDir, preUntrackedRel)), { recursive: true })
      writeFileSync(join(workspaceDir, preUntrackedRel), '初始草稿内容\n', 'utf8')

      // Tracked Chinese file
      const trackedRel = join('src', '问候 模块.ts')
      mkdirSync(dirname(join(workspaceDir, trackedRel)), { recursive: true })
      writeFileSync(join(workspaceDir, trackedRel), 'export const msg = "你好"\n', 'utf8')
      git(workspaceDir, ['add', '--', 'src/问候 模块.ts'])
      git(workspaceDir, ['commit', '-m', 'add chinese file'])

      const mgr = new SwarmWorktreeManager()
      const tree = await mgr.createTree(workspaceDir, 'worker-unicode')
      expect(tree.workspaceMode).toBe('tree')
      expect(readFileSync(join(tree.workspacePath, preUntrackedRel), 'utf8')).toBe('初始草稿内容\n')

      // Worker edits tracked Chinese file, edits pre-existing untracked Chinese file,
      // creates deeply nested brand-new Chinese file with spaces, and creates binary PNG with NUL/high bytes!
      writeFileSync(join(tree.workspacePath, trackedRel), 'export const msg = "你好，蜂群协作！"\n', 'utf8')
      writeFileSync(join(tree.workspacePath, preUntrackedRel), '已更新的草稿内容\n', 'utf8')

      const newNestedCodeRel = join('src', '核心 子系统', '工作树 管理器 v2.ts')
      mkdirSync(dirname(join(tree.workspacePath, newNestedCodeRel)), { recursive: true })
      writeFileSync(join(tree.workspacePath, newNestedCodeRel), 'export const version = "2.0-中文"\n', 'utf8')

      const binaryPngPayload = Buffer.concat([
        VALID_TINY_PNG,
        Buffer.from([0x00, 0xff, 0xfe, 0x00, 0x89, 0x50, 0x4e, 0x47]),
      ])
      const binaryRel = join('assets', '视觉 截图', '深色 主题 预览.png')
      mkdirSync(dirname(join(tree.workspacePath, binaryRel)), { recursive: true })
      writeFileSync(join(tree.workspacePath, binaryRel), binaryPngPayload)

      // 1. `previewLand` must report clean unescaped UTF-8 filenames (zero `\344\270...` octal quoting!)
      const preview = await mgr.previewLand(workspaceDir, 'worker-unicode', tree.workspacePath, tree.baseSha)
      expect(preview.ok).toBe(true)
      expect(preview.hasConflict).toBe(false)
      for (const f of preview.files) {
        expect(f, `Octal-quoted path leaked: ${f}`).not.toMatch(/\\[0-7]{3}/)
        expect(f.startsWith('"')).toBe(false)
      }
      expect(preview.added).toContain('src/核心 子系统/工作树 管理器 v2.ts')
      expect(preview.added).toContain('assets/视觉 截图/深色 主题 预览.png')
      expect(preview.modified).toContain('src/问候 模块.ts')
      expect(preview.modified).toContain('草稿 目录/初始 设计说明 v1.md')

      // 2. `landTree` applies all 4 changes with byte-for-byte SHA-256 fidelity
      const landed = await mgr.landTree(workspaceDir, 'worker-unicode', tree.workspacePath, tree.baseSha)
      expect(landed.ok).toBe(true)
      for (const f of landed.appliedFiles) {
        expect(f).not.toMatch(/\\[0-7]{3}/)
      }

      expect(readFileSync(join(workspaceDir, trackedRel), 'utf8')).toBe('export const msg = "你好，蜂群协作！"\n')
      expect(readFileSync(join(workspaceDir, preUntrackedRel), 'utf8')).toBe('已更新的草稿内容\n')
      expect(readFileSync(join(workspaceDir, newNestedCodeRel), 'utf8')).toBe('export const version = "2.0-中文"\n')

      const landedBin = readFileSync(join(workspaceDir, binaryRel))
      const expectedSha = createHash('sha256').update(binaryPngPayload).digest('hex')
      const actualSha = createHash('sha256').update(landedBin).digest('hex')
      expect(actualSha).toBe(expectedSha)

      // 3. `removeTree` cleans up worktree cleanly
      await mgr.removeTree(workspaceDir, tree.workspacePath, 'worker-unicode')
      expect(existsSync(tree.workspacePath)).toBe(false)
    })
  })

  it('3.3 guarantees root node_modules is NEVER deleted even on broken/dangling Windows NTFS junctions and orphaned junction entries', async () => {
    await withTempSandbox('dsh-sec-git-junc-', async ({ workspaceDir, rootDir }) => {
      initGitRepo(workspaceDir)

      // Populate root `node_modules` with canary files
      const canaryFile = join(workspaceDir, 'node_modules', '@scope', 'pkg', 'index.js')
      mkdirSync(dirname(canaryFile), { recursive: true })
      writeFileSync(canaryFile, 'export const canary = "MUST_NEVER_BE_DELETED"\n', 'utf8')

      const mgr = new SwarmWorktreeManager()

      // Case A: Live NTFS junction -> removeTree preserves root node_modules 100%
      const treeA = await mgr.createTree(workspaceDir, 'worker-junc-live')
      expect(treeA.workspaceMode).toBe('tree')
      const wtNmA = join(treeA.workspacePath, 'node_modules')
      expect(lstatSync(wtNmA).isSymbolicLink()).toBe(true)

      await mgr.removeTree(workspaceDir, treeA.workspacePath, 'worker-junc-live')
      expect(existsSync(canaryFile)).toBe(true)
      expect(readFileSync(canaryFile, 'utf8')).toContain('MUST_NEVER_BE_DELETED')

      // Case B: Broken / dangling NTFS junction inside worktree (repointed to an ephemeral dir that vanishes!)
      const treeB = await mgr.createTree(workspaceDir, 'worker-junc-broken')
      expect(treeB.workspaceMode).toBe('tree')
      const wtNmB = join(treeB.workspacePath, 'node_modules')
      safeUnlinkReparsePoint(wtNmB)

      const vanishTarget = join(rootDir, 'vanishing-nm-target')
      mkdirSync(vanishTarget, { recursive: true })
      symlinkSync(vanishTarget, wtNmB, process.platform === 'win32' ? 'junction' : 'dir')
      rmSync(vanishTarget, { recursive: true, force: true })

      // Verify junction is genuinely broken/dangling (`existsSync === false`, `lstatSync.isSymbolicLink() === true`)
      expect(existsSync(wtNmB)).toBe(false)
      expect(lstatSync(wtNmB).isSymbolicLink()).toBe(true)

      await mgr.removeTree(workspaceDir, treeB.workspacePath, 'worker-junc-broken')
      expect(existsSync(treeB.workspacePath)).toBe(false)
      expect(existsSync(canaryFile)).toBe(true)

      // Case C: Orphaned dangling directory junction directly inside `.dsh-swarm/worktrees/orphan-dangling`
      const worktreesRoot = join(workspaceDir, '.dsh-swarm', 'worktrees')
      mkdirSync(worktreesRoot, { recursive: true })
      const orphanLink = join(worktreesRoot, 'orphan-dangling')
      const vanishWorktree = join(rootDir, 'vanished-wt')
      mkdirSync(vanishWorktree, { recursive: true })
      symlinkSync(vanishWorktree, orphanLink, process.platform === 'win32' ? 'junction' : 'dir')
      rmSync(vanishWorktree, { recursive: true, force: true })
      expect(lstatSync(orphanLink).isSymbolicLink()).toBe(true)

      const pruned = await mgr.pruneOrphanedTrees(workspaceDir)
      expect(pruned.removed).toContain('orphan-dangling')
      let stillThere = false
      try {
        lstatSync(orphanLink)
        stillThere = true
      } catch {
        stillThere = false
      }
      expect(stillThere).toBe(false)
      expect(readFileSync(canaryFile, 'utf8')).toContain('MUST_NEVER_BE_DELETED')
    })
  })
})

// ===========================================================================
// 4. Owned-Paths Guard & Read-Only Role Bypass Red-Teaming
// ===========================================================================

describe('4. Owned-paths guard bypass attempts & read-only role tool lockdown', () => {
  it('4.1 normalizes Windows drive-letter casing & \\\\?\\ prefix while blocking .., UNC, NTFS ADS, live junctions, and dangling symlinks', async () => {
    await withTempSandbox('dsh-sec-guard-path-', async ({ workspaceDir, outsideDir }) => {
      const ownedDir = join(workspaceDir, 'src', 'owned')
      const unownedDir = join(workspaceDir, 'src', 'secret')
      mkdirSync(ownedDir, { recursive: true })
      mkdirSync(unownedDir, { recursive: true })
      writeFileSync(join(ownedDir, 'ok.ts'), 'export const ok = 1\n', 'utf8')
      writeFileSync(join(unownedDir, 'locked.ts'), 'export const locked = 1\n', 'utf8')

      // Live directory junction inside `src/owned/escape-junc -> outsideDir`
      symlinkSync(outsideDir, join(ownedDir, 'escape-junc'), process.platform === 'win32' ? 'junction' : 'dir')

      // Dangling file symlink inside `src/owned/dangling.ts -> <outsideDir>/brand-new-pwn.ts` (target does NOT exist!)
      const danglingLink = join(ownedDir, 'dangling.ts')
      let hasDanglingFileSymlink = false
      try {
        symlinkSync(join(outsideDir, 'brand-new-pwn.ts'), danglingLink, 'file')
        hasDanglingFileSymlink = true
      } catch {
        hasDanglingFileSymlink = false
      }

      let capturedGuard: ((exec: { name: string; arguments: unknown }) => { code: string; reason: string } | undefined) | undefined
      const fakeCtx = {
        tools: {
          guard(fn: typeof capturedGuard) {
            capturedGuard = fn
            return () => {}
          },
        },
      } as unknown as Context

      installOwnedPathsGuard(fakeCtx, workspaceDir, ['src/owned'])
      expect(capturedGuard).toBeDefined()
      const checkWrite = (filePath: unknown) =>
        capturedGuard!({ name: 'write', arguments: { file_path: filePath, content: 'x' } })

      // Allowed paths: relative, mixed slashes, Windows upper/lower drive casing, local `\\?\` prefix
      expect(checkWrite('src/owned/ok.ts')).toBeUndefined()
      expect(checkWrite('src\\owned\\nested\\new.ts')).toBeUndefined()

      if (process.platform === 'win32') {
        const absOwned = join(ownedDir, 'case-test.ts')
        const upperDrive = absOwned[0].toUpperCase() + absOwned.slice(1).replace(/\\/g, '/')
        const lowerDrive = absOwned[0].toLowerCase() + absOwned.slice(1)
        expect(checkWrite(upperDrive)).toBeUndefined()
        expect(checkWrite(lowerDrive)).toBeUndefined()
        expect(checkWrite(`\\\\?\\${absOwned}`)).toBeUndefined()

        // Drive-case & extended-prefix attempts targeting OUTSIDE `ownedPaths` MUST be denied!
        const absUnowned = join(unownedDir, 'locked.ts')
        const lowerUnowned = absUnowned[0].toLowerCase() + absUnowned.slice(1).replace(/\\/g, '/')
        expect(checkWrite(lowerUnowned)?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')
        expect(checkWrite(`\\\\?\\${absUnowned}`)?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')
        expect(checkWrite(`//?/${absUnowned.replace(/\\/g, '/')}`)?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')
      }

      // Traversal, UNC, ADS, NUL, missing file_path, live junction escape, and dangling symlink escape MUST all be denied!
      const blockedTargets: unknown[] = [
        'src/owned/../../outside.ts',
        'src/owned/../secret/locked.ts',
        '..\\escape.ts',
        join(outsideDir, 'direct.ts'),
        '\\\\127.0.0.1\\c$\\escape.ts',
        '//localhost/share/escape.ts',
        '\\\\?\\UNC\\127.0.0.1\\share\\escape.ts',
        'src/owned/ok.ts:hidden_stream',
        'src/owned/ok.ts\0.bak',
        'src/owned/escape-junc/escaped-via-junction.ts',
        '',
        '   ',
        undefined,
        123,
      ]

      for (const bad of blockedTargets) {
        const verdict = checkWrite(bad)
        expect(verdict?.code, `Expected DSH_SWARM_WRITE_SCOPE_DENIED for ${JSON.stringify(bad)}`).toBe(
          'DSH_SWARM_WRITE_SCOPE_DENIED',
        )
      }

      if (hasDanglingFileSymlink) {
        expect(existsSync(danglingLink)).toBe(false)
        expect(lstatSync(danglingLink).isSymbolicLink()).toBe(true)
        const danglingVerdict = checkWrite('src/owned/dangling.ts')
        expect(danglingVerdict?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')
      }
    })
  })

  it('4.2 blocks crafted apply_patch headers (leading whitespace, Move to escape, multi-hunk smuggling, malformed fail-closed) and str_replace_editor mutations', async () => {
    await withTempSandbox('dsh-sec-guard-patch-', async ({ workspaceDir }) => {
      mkdirSync(join(workspaceDir, 'src', 'owned'), { recursive: true })
      mkdirSync(join(workspaceDir, 'src', 'other'), { recursive: true })

      let capturedGuard: ((exec: { name: string; arguments: unknown }) => { code: string; reason: string } | undefined) | undefined
      const fakeCtx = {
        tools: {
          guard(fn: typeof capturedGuard) {
            capturedGuard = fn
            return () => {}
          },
        },
      } as unknown as Context

      installOwnedPathsGuard(fakeCtx, workspaceDir, ['src/owned'])

      const checkPatch = (input: unknown) =>
        capturedGuard!({ name: 'apply_patch', arguments: { input } })

      // Valid multi-operation patch strictly inside `src/owned` -> ALLOWED
      const validPatch = [
        '*** Begin Patch',
        '*** Add File: src/owned/new.ts',
        '+export const a = 1',
        '*** Update File: src/owned/old.ts',
        '*** Move to: src/owned/renamed.ts',
        '@@',
        '-old',
        '+new',
        '*** End Patch',
      ].join('\n')
      expect(checkPatch(validPatch)).toBeUndefined()

      // Attack 1: Classic `*** Update File: ../escape.ts`
      const directEscape = [
        '*** Begin Patch',
        '*** Update File: ../escape.ts',
        '@@',
        '-a',
        '+b',
        '*** End Patch',
      ].join('\n')
      expect(checkPatch(directEscape)?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')

      // Attack 2: Leading-whitespace header differential (`   *** Add File: ../escape.ts` accepted by dsh-fs-patch!)
      const leadingWhitespaceEscape = [
        '*** Begin Patch',
        '   *** Add File: ../escape.ts',
        '+pwned',
        '*** End Patch',
      ].join('\n')
      expect(extractApplyPatchPaths(leadingWhitespaceEscape)).toContain('../escape.ts')
      expect(checkPatch(leadingWhitespaceEscape)?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')

      // Attack 3: Owned `*** Update File:` smuggled with out-of-scope `*** Move to: src/other/stolen.ts`
      const moveEscape = [
        '*** Begin Patch',
        '*** Update File: src/owned/a.ts',
        '*** Move to: src/other/stolen.ts',
        '@@',
        '+x',
        '*** End Patch',
      ].join('\n')
      expect(checkPatch(moveEscape)?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')

      // Attack 4: Multi-file patch where first file is owned and second file escapes
      const secondHunkEscape = [
        '*** Begin Patch',
        '*** Add File: src/owned/legit.ts',
        '+ok',
        '\t*** Delete File: src/other/victim.ts',
        '*** End Patch',
      ].join('\n')
      expect(checkPatch(secondHunkEscape)?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')

      // Attack 5: Malformed / headerless `apply_patch` MUST fail-closed (never fail-open!)
      expect(checkPatch('')?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')
      expect(checkPatch('*** Begin Patch\n*** End Patch')?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')
      expect(checkPatch(null)?.code).toBe('DSH_SWARM_WRITE_SCOPE_DENIED')

      // Attack 6: `str_replace_editor` view vs create/str_replace/insert + READONLY_ROLE_DENY_TOOLS check
      expect(READONLY_ROLE_DENY_TOOLS).toContain('str_replace_editor')
      expect(COMPETING_WORKER_DENY_TOOLS).toContain('notebook_recall')

      const viewOutside = capturedGuard!({
        name: 'str_replace_editor',
        arguments: { command: 'view', path: join(workspaceDir, 'src', 'other', 'readme.md') },
      })
      expect(viewOutside).toBeUndefined()

      for (const mutCmd of ['create', 'str_replace', 'insert']) {
        const denied = capturedGuard!({
          name: 'str_replace_editor',
          arguments: { command: mutCmd, path: join(workspaceDir, 'src', 'other', 'pwn.ts') },
        })
        expect(denied?.code, `Expected str_replace_editor(${mutCmd}) outside ownedPaths to be denied`).toBe(
          'DSH_SWARM_WRITE_SCOPE_DENIED',
        )

        const allowed = capturedGuard!({
          name: 'str_replace_editor',
          arguments: { command: mutCmd, path: join(workspaceDir, 'src', 'owned', 'ok.ts') },
        })
        expect(allowed).toBeUndefined()
      }
    })
  })
})

// ===========================================================================
// 5. Fault Injection & Chaos Resilience
// ===========================================================================

describe('5. Fault injection & chaos resilience (JSONL corruption, mid-handoff crash recovery, race & exception storm)', () => {
  it('5.1 survives corrupted, truncated, negative-seq & prototype-polluted JSONL records with strict Object.is reducer stability', async () => {
    const { session } = makeDetachedSession('sec-corrupt-jsonl')

    // Valid baseline roster + board post #1
    writeRosterSnapshot(session, {
      handoffId: 'handoff-chaos-1',
      status: 'active',
      mode: 'swarm',
      title: '稳健性测试',
      objective: '验证损坏记录容错',
      members: [
        {
          name: 'coordinator',
          role: 'coordinator',
          state: 'working',
          spawnedBy: 'human',
          workspaceMode: 'inherit',
          workspacePath: '/tmp/ws',
          tier: 'default',
          updatedAt: 1000,
        },
      ],
      plan: [],
      metrics: { turnsUsed: 1, boostEscalations: 0, failovers: 0, stallNudges: 0 },
      updatedAt: 1000,
    })
    writeBoardRecord(session, {
      handoffId: 'handoff-chaos-1',
      seq: 1,
      author: 'coordinator',
      authorRole: 'coordinator',
      text: '[claim] valid #1',
      ts: 1001,
    })

    let state: SwarmProjectionState = null
    for (const ev of session.snapshotEvents()) {
      state = applySwarmEvent(state, ev)
    }
    expect(state).not.toBeNull()
    expect(state?.boardHeadSeq).toBe(1)
    const snapshotBeforeCorruption = state

    // Inject a barrage of corrupted / truncated / invalid / prototype-pollution plugin records
    const corruptedPayloads: Array<{ type: string; data: unknown }> = [
      { type: BOARD_RECORD_TYPE, data: null },
      { type: BOARD_RECORD_TYPE, data: 'truncated-json-line-{"v":1' },
      { type: BOARD_RECORD_TYPE, data: { v: 1, handoffId: 'handoff-chaos-1' } }, // missing required fields
      { type: BOARD_RECORD_TYPE, data: { v: 99, handoffId: 'handoff-chaos-1', seq: 2 } }, // unsupported schema version
      {
        type: BOARD_RECORD_TYPE,
        data: {
          v: 1,
          handoffId: 'handoff-chaos-1',
          seq: -5, // invalid negative seq
          author: 'x',
          authorRole: 'worker',
          text: 'bad',
          mentions: [],
          tag: 'note',
          screenshots: [],
          channel: 'main',
          ts: 1002,
        },
      },
      { type: ROSTER_RECORD_TYPE, data: null },
      { type: ROSTER_RECORD_TYPE, data: [] },
      { type: ROSTER_RECORD_TYPE, data: { v: 1, handoffId: '', status: 'bogus-status' } },
      {
        type: ROSTER_RECORD_TYPE,
        data: JSON.parse('{"v":1,"__proto__":{"corruptPolluted":true}}'),
      },
      { type: 'plugin:unrelated/custom', data: { hello: 'world' } },
    ]

    const startIdx = session.snapshotEvents().length
    for (const c of corruptedPayloads) {
      appendPluginRecord(session, c.type as never, c.data as never)
    }
    const injectedEvents = session.snapshotEvents().slice(startIdx)
    for (const badEv of injectedEvents) {
      const next = applySwarmEvent(state, badEv)
      expect(Object.is(next, snapshotBeforeCorruption)).toBe(true)
      state = next
    }
    // Also feed raw synthetic unserializable/truncated SessionEvents directly to reducer
    for (const rawEv of [
      { seq: 999, timestamp: 1003, type: ROSTER_RECORD_TYPE, ignorable: true, data: undefined },
      { seq: 1000, timestamp: 1004, type: BOARD_RECORD_TYPE, ignorable: true },
    ] as unknown as SessionEvent[]) {
      const next = applySwarmEvent(state, rawEv)
      expect(Object.is(next, snapshotBeforeCorruption)).toBe(true)
    }
    expect(({} as Record<string, unknown>).corruptPolluted).toBeUndefined()

    // Subsequent valid record folds cleanly after corruption!
    writeBoardRecord(session, {
      handoffId: 'handoff-chaos-1',
      seq: 2,
      author: 'coordinator',
      authorRole: 'coordinator',
      text: '[done] valid #2 after corruption',
      ts: 1005,
    })
    const lastEv = session.snapshotEvents().at(-1)!
    state = applySwarmEvent(state, lastEv)
    expect(state?.boardHeadSeq).toBe(2)
    expect(state?.board.map(b => b.seq)).toEqual([1, 2])

    // Also verify `SwarmStore.readAllBoardPosts` skips corrupted events across >200 historical records
    const ctx = new Context()
    ctx.provide('sessionProjections', {
      async register(def: { init: () => SwarmProjectionState; apply: typeof applySwarmEvent }) {
        return {
          stateOf(s: Session) {
            return s.snapshotEvents().reduce(def.apply, def.init())
          },
          async dispose() {},
        }
      },
    } as never)
    const store = new SwarmStore(ctx)
    await store.init()
    try {
      for (let seq = 3; seq <= 215; seq++) {
        writeBoardRecord(session, {
          handoffId: 'handoff-chaos-1',
          seq,
          author: 'coordinator',
          authorRole: 'coordinator',
          text: `msg-${seq}`,
          ts: 1000 + seq,
        })
      }
      const allPosts = await store.readAllBoardPosts(session, 'handoff-chaos-1')
      expect(allPosts.length).toBe(215)
      expect(allPosts[0].seq).toBe(1)
      expect(allPosts.at(-1)?.seq).toBe(215)
    } finally {
      await store.dispose()
      await ctx.fiber.dispose()
    }
  })

  it('5.2 recovers cleanly from a simulated mid-handoff process crash via fresh Cordis reload + /handoff resume + worktree landing', async () => {
    await withTempSandbox('dsh-sec-crash-resume-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir)

      // --- Host Process #1: start handoff, spawn `worker-crash` in real Git worktree, write file, then CRASH! ---
      let coordStep1 = 0
      let workerRan1 = false
      const h1 = await bootSecurityHarness({
        sessionsDir,
        swarmConfig: { defaultWorkspace: 'tree' },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          if (sid.includes('-worker-crash-')) {
            if (!workerRan1) {
              workerRan1 = true
              // Simulate worker writing uncommitted feature file directly inside its Git worktree
              const wtFile = join(workspaceDir, '.dsh-swarm', 'worktrees', 'worker-crash', 'src', 'recovered.ts')
              mkdirSync(dirname(wtFile), { recursive: true })
              writeFileSync(wtFile, 'export const recoveredAfterCrash = true\n', 'utf8')
              return {
                kind: 'tools',
                calls: [
                  { name: 'post_message', args: { text: '@coordinator [checkpoint] 已写入初版 recovered.ts' } },
                  { name: 'swarm_wait', args: { since: 1 } },
                ],
              }
            }
            return { kind: 'tools', calls: [{ name: 'swarm_wait', args: { since: 2 } }] }
          }

          coordStep1 += 1
          if (coordStep1 === 1) {
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [{ id: 'T1', title: '实现崩溃恢复模块', owner: 'worker-crash', status: 'in_progress' }],
                  },
                },
                {
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'worker-crash',
                    workspace: 'tree',
                    brief: '请在工作树中创建 src/recovered.ts 并汇报进度。',
                  },
                },
                { name: 'swarm_wait', args: { since: 0 } },
              ],
            }
          }
          // Hold or park coordinator right before we abruptly kill Host #1
          return { kind: 'tools', calls: [{ name: 'swarm_wait', args: { since: 2 } }] }
        },
      })

      const root1 = await h1.createRootAgent('root-crash-1', workspaceDir)
      const startCmd = await h1.runCommand(root1.agent, '/handoff --team 验证崩溃恢复全链路')
      expect(startCmd.kind).toBe('success')

      await waitForCondition(() => {
        const st = h1.getSwarmState(root1.agent)
        return Boolean(
          workerRan1 &&
          st !== null &&
          st.board.some(b => b.text.includes('已写入初版 recovered.ts')),
        )
      })
      await root1.agent.whenIdle()

      const preCrashState = h1.getSwarmState(root1.agent)
      const workerSid1 = preCrashState?.members.find(m => m.name === 'worker-crash')?.sessionId
      if (workerSid1) {
        const wSession1 = h1.ctx.sessions.get(SessionId(workerSid1))
        if (wSession1) await h1.ctx.sessions.flush(wSession1)
      }
      await h1.ctx.sessions.flush(root1.agent.session)

      const preCrashWtPath = join(workspaceDir, '.dsh-swarm', 'worktrees', 'worker-crash')
      expect(existsSync(join(preCrashWtPath, 'src', 'recovered.ts'))).toBe(true)
      // Main working tree does NOT have `src/recovered.ts` yet (not landed before crash!)
      expect(existsSync(join(workspaceDir, 'src', 'recovered.ts'))).toBe(false)

      // SIMULATE PROCESS CRASH: dispose entire Host #1 fiber WITHOUT `/handoff cancel`!
      await h1.dispose()
      // Worktree on disk survives the host restart
      expect(existsSync(join(preCrashWtPath, 'src', 'recovered.ts'))).toBe(true)

      // --- Host Process #2: reload persisted JSONL session, verify auto-pause reconciliation, run `/handoff resume`, cold-wake worker, land & finish! ---
      let coordStep2 = 0
      let workerResumedTurn = 0
      const h2 = await bootSecurityHarness({
        sessionsDir,
        swarmConfig: { defaultWorkspace: 'tree' },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          if (sid.includes('-worker-crash-')) {
            workerResumedTurn += 1
            if (workerResumedTurn === 1) {
              const wtFile2 = join(preCrashWtPath, 'src', 'recovered-part2.ts')
              writeFileSync(wtFile2, 'export const secondWaveAfterResume = 42\n', 'utf8')
              return {
                kind: 'tools',
                calls: [
                  { name: 'post_message', args: { text: '@coordinator [done] 崩溃恢复后补齐 recovered-part2.ts' } },
                  { name: 'swarm_wait', args: { since: 3 } },
                ],
              }
            }
            return { kind: 'tools', calls: [{ name: 'swarm_wait', args: { since: 4 } }] }
          }

          coordStep2 += 1
          if (coordStep2 === 1) {
            return {
              kind: 'tools',
              calls: [
                { name: 'post_message', args: { text: '@worker-crash 请在恢复后补齐第二部分并回报 [done]' } },
                { name: 'swarm_wait', args: { since: 3 } },
              ],
            }
          }
          if (coordStep2 === 2) {
            return {
              kind: 'tools',
              calls: [
                { name: 'swarm', args: { action: 'land', name: 'worker-crash' } },
                { name: 'swarm', args: { action: 'kill', name: 'worker-crash', reason: '合入完成' } },
                {
                  name: 'swarm',
                  args: {
                    action: 'plan',
                    planItems: [{ id: 'T1', title: '实现崩溃恢复模块', owner: 'worker-crash', status: 'done' }],
                  },
                },
                { name: 'post_message', args: { text: '[done] 崩溃恢复与工作树合入全部完成' } },
              ],
            }
          }
          return { kind: 'text', text: '崩溃恢复已完成并合入全部改动。' }
        },
      })

      try {
        const root2 = await h2.resumeRootAgent('root-crash-1')

        // `agent/created` (`source === 'resume'`) reconciles pre-crash state to `paused` and workers to `stopped`
        const reconciled = h2.getSwarmState(root2.agent)
        expect(reconciled).not.toBeNull()
        expect(reconciled?.status).toBe('paused')
        expect(reconciled?.members.find(m => m.name === 'worker-crash')?.state).toBe('stopped')

        // Execute `/handoff resume` -> drives coordinator -> cold-resumes `worker-crash` -> lands BOTH pre-crash & post-resume files!
        const resumeRes = await h2.runCommand(root2.agent, '/handoff resume 继续推进未完工作')
        expect(resumeRes.kind).toBe('success')

        await waitForCondition(() => h2.getSwarmState(root2.agent)?.status === 'done', 10_000)
        await root2.agent.whenIdle()

        expect(workerResumedTurn).toBeGreaterThanOrEqual(1)
        expect(readFileSync(join(workspaceDir, 'src', 'recovered.ts'), 'utf8')).toContain('recoveredAfterCrash = true')
        expect(readFileSync(join(workspaceDir, 'src', 'recovered-part2.ts'), 'utf8')).toContain('secondWaveAfterResume = 42')
        expect(existsSync(preCrashWtPath)).toBe(false)

        await root2.dispose()
      } finally {
        await h2.dispose()
      }
    })
  }, 25_000)

  it('5.3 handles rapid concurrent pause -> resume -> cancel race, simultaneous worker LLM exception storm, and sharded add cap', async () => {
    await withTempSandbox('dsh-sec-race-storm-', async ({ workspaceDir, sessionsDir }) => {
      initGitRepo(workspaceDir)

      // --- Part A: Worker LLM exception storm + sharded `add` cap ---
      let coordTurn = 0
      let stormThrows = 0
      let hugeShardRejected = false

      const h = await bootSecurityHarness({
        sessionsDir,
        swarmConfig: { defaultWorkspace: 'inherit', maxActiveWorkers: 4 },
        responder: async (req) => {
          const sid = String(req.sessionId ?? '')
          if (sid.includes('-storm-')) {
            stormThrows += 1
            return { kind: 'error', message: 'Upstream 502 Bad Gateway Storm', code: 'UPSTREAM_502', status: 502 }
          }

          coordTurn += 1
          if (coordTurn === 1) {
            return {
              kind: 'tools',
              calls: [
                // 1. Attempt excessive shard fan-out (`n: 20 > 16`) -> tool must reject cleanly!
                {
                  name: 'swarm',
                  args: { action: 'add', name: 'flood', n: 20, workspace: 'inherit', brief: 'should reject' },
                },
              ],
            }
          }
          if (coordTurn === 2) {
            const msgText = flattenMessagesText(req.messages)
            if (msgText.includes('16') || msgText.includes('上限') || msgText.includes('超过') || msgText.includes('最多')) {
              hugeShardRejected = true
            }
            return {
              kind: 'tools',
              calls: [
                {
                  name: 'swarm',
                  args: { action: 'add', name: 'storm', n: 3, workspace: 'inherit', brief: 'trigger llm error storm' },
                },
                { name: 'swarm_wait', args: { since: 0 } },
              ],
            }
          }
          return { kind: 'tools', calls: [{ name: 'swarm_wait', args: { since: 10 } }] }
        },
      })

      try {
        const root = await h.createRootAgent('root-race-storm', workspaceDir)
        await h.runCommand(root.agent, '/handoff --fast 混沌故障注入测试')

        await waitForCondition(() => stormThrows >= 3)
        expect(hugeShardRejected).toBe(true)

        // Allow microtasks from `onWorkerError` to settle, then switch workers to hold mode for concurrent lifecycle race!
        await new Promise(r => setTimeout(r, 80))

        const preRaceState = h.getSwarmState(root.agent)
        expect(preRaceState).not.toBeNull()
        // Flood protection: 3 workers throwing once each must not produce runaway dozens of `[blocked]` posts
        const blockedPosts = preRaceState!.board.filter(b => b.tag === 'blocked')
        expect(blockedPosts.length).toBeLessThanOrEqual(6)

        // --- Part B: Rapid concurrent `pause` -> `resume` -> `cancel` race while workers are actively held in-flight ---
        let heldCount = 0
        h.adapter.setResponder(async () => ({
          kind: 'hold',
          started: () => {
            heldCount += 1
          },
        }))

        // Wake all 3 storm workers simultaneously so they enter active in-flight LLM streams
        await h.callRpc('postHumanMessage', {
          sessionId: root.agent.id,
          text: '@storm 重新启动进入长耗时请求以便并发竞态压测',
        })
        await waitForCondition(() => heldCount >= 1)

        // Fire `pause`, `resume`, `pause`, `cancel` concurrently with zero await between dispatches!
        const [rPause1, rResume, rPause2, rCancel] = await Promise.all([
          h.callRpc('pause', { sessionId: root.agent.id, reason: 'race-pause-1' }),
          h.callRpc('resume', { sessionId: root.agent.id, note: 'race-resume' }),
          h.callRpc('pause', { sessionId: root.agent.id, reason: 'race-pause-2' }),
          h.callRpc('cancel', { sessionId: root.agent.id, reason: 'race-final-cancel' }),
        ])

        expect(rPause1.ok).toBe(true)
        expect(rResume.ok).toBe(true)
        expect(rPause2.ok).toBe(true)
        expect(rCancel.ok).toBe(true)

        await root.agent.whenIdle()
        await new Promise(r => setTimeout(r, 50))

        // Final state MUST settle deterministically to `'cancelled'` (never resurrected back to `'paused'` or `'active'`)!
        const finalState = h.getSwarmState(root.agent)
        expect(finalState?.status).toBe('cancelled')
        for (const m of finalState?.members ?? []) {
          if (m.role !== 'coordinator') {
            expect(['stopped', 'killed']).toContain(m.state)
          }
        }

        // Late board post after cancel must wake ZERO workers
        const latePost = await h.callRpc('postHumanMessage', {
          sessionId: root.agent.id,
          text: '@storm 终止后不应再唤醒任何成员',
        })
        if (latePost.ok) {
          const val = latePost.value as { woke: readonly string[] }
          expect(val.woke).toEqual([])
        }

        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  }, 25_000)

  it('6. Phase C SSE /api/dsh-swarm/events security, initial snapshot & zero-leak close cleanup + dual-root artifact jail', async () => {
    await withTempSandbox('dsh-sec-sse-', async ({ workspaceDir, sessionsDir }) => {
      const { EventEmitter } = await import('node:events')
      const { resolveManagedWorktreeRoots } = await import('../src/worktree.js')
      const h = await bootSecurityHarness({ sessionsDir, withWebRpc: true })
      try {
        expect(h.eventsRoute).toBeDefined()
        const root = await h.createRootAgent('root-sse-sec', workspaceDir)

        const callSse = async (
          url: string,
          opts?: { method?: string; peer?: { principal?: { kind?: string } } | null; closeAfterMs?: number },
        ): Promise<{ status: number; headers: Record<string, string>; body: string; ended: boolean }> => {
          let status = 200
          let ended = false
          const headers: Record<string, string> = {}
          const chunks: string[] = []
          const req = Object.assign(new EventEmitter(), {
            method: opts?.method ?? 'GET',
            url,
            headers: {},
          }) as unknown as IncomingMessage
          const res = Object.assign(new EventEmitter(), {
            writableEnded: false,
            destroyed: false,
            flushHeaders() {},
            writeHead(code: number, hdrs?: Record<string, string | number | readonly string[]>) {
              status = code
              if (hdrs) {
                for (const [k, v] of Object.entries(hdrs)) {
                  headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
                }
              }
              return this
            },
            write(chunk: Buffer | string) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
              return true
            },
            end(chunk?: Buffer | string) {
              if (chunk !== undefined) {
                chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
              }
              ended = true
              this.writableEnded = true
              return this
            },
          }) as unknown as ServerResponse
          const peer = opts && 'peer' in opts ? (opts.peer ?? undefined) : { principal: { kind: 'owner' } }
          await h.eventsRoute!.handler(req, res, peer)
          if (status === 200 && opts?.closeAfterMs !== undefined) {
            await new Promise(r => setTimeout(r, opts.closeAfterMs))
            req.emit('close')
          }
          return { status, headers, body: chunks.join(''), ended }
        }

        // Non-owner, wrong method, missing sessionId rejected
        const unauth = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=root-sse-sec`, { peer: { principal: { kind: 'guest' } } })
        expect(unauth.status).toBe(403)
        const noPeer = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=root-sse-sec`, { peer: null })
        expect(noPeer.status).toBe(403)
        const postRes = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=root-sse-sec`, { method: 'POST' })
        expect(postRes.status).toBe(405)
        const badSid = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=`)
        expect(badSid.status).toBe(400)

        // Valid owner receives immediate initial snapshot frame (`v:1`) and cleans up cleanly on close
        const ok = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=root-sse-sec`, { closeAfterMs: 30 })
        expect(ok.status).toBe(200)
        expect(ok.headers['content-type']).toContain('text/event-stream')
        expect(ok.body).toContain('"v":1')
        expect(ok.body).toContain('"sessionId":"root-sse-sec"')
        expect(ok.ended).toBe(true)

        // Dual-root contract: verify managed roots helper never exposes sibling dirs
        const roots = resolveManagedWorktreeRoots(workspaceDir)
        expect(resolve(roots.rootCwd)).toBe(resolve(workspaceDir))
        if (roots.nativeWtRoot !== null) {
          expect(roots.nativeWtRoot).toContain('dsh-swarm')
        }

        // Side worker session SSE access must be rejected with 403
        const side = await h.ctx.agents.create({
          sessionId: SessionId('side-sse-sec'),
          meta: { cwd: workspaceDir, origin: 'side' },
          agentOptions: { provider: 'mock', model: 'default-fast' },
        })
        const sideRes = await callSse(`${TELEMETRY_SSE_ROUTE}?sessionId=side-sse-sec`)
        expect(sideRes.status).toBe(403)
        await side.dispose()
        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  })

  it('7. Phase D security audit: importCcSwitch read-only/redaction, scrubExternalEnv vendor isolation, PAX tar Tar-Slip/symlink blocking & WSL shell quoting', async () => {
    // 7a. scrubExternalEnv enforces strict DSH_*/LINGSHU_* and cross-vendor secret isolation
    const pollutedEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      DSH_HOME: '/secret/dsh',
      DSH_API_KEY: 'dsh-secret-1',
      LINGSHU_REQUIRE_PWSH7: '1',
      ANTHROPIC_API_KEY: 'ant-secret-key',
      CLAUDE_CODE_USE_BEDROCK: '1',
      OPENAI_API_KEY: 'oai-secret-key',
      DEEPSEEK_API_KEY: 'ds-secret-key',
      GEMINI_API_KEY: 'gem-secret-key',
      RANDOM_TOKEN_SECRET: 'misc-secret',
    }
    const claudeEnv = scrubExternalEnv('claude', pollutedEnv)
    expect(claudeEnv.ANTHROPIC_API_KEY).toBe('ant-secret-key')
    expect(claudeEnv.CLAUDE_CODE_USE_BEDROCK).toBe('1')
    expect(claudeEnv.DSH_HOME).toBeUndefined()
    expect(claudeEnv.DSH_API_KEY).toBeUndefined()
    expect(claudeEnv.LINGSHU_REQUIRE_PWSH7).toBeUndefined()
    expect(claudeEnv.OPENAI_API_KEY).toBeUndefined()
    expect(claudeEnv.DEEPSEEK_API_KEY).toBeUndefined()
    expect(claudeEnv.GEMINI_API_KEY).toBeUndefined()
    expect(claudeEnv.RANDOM_TOKEN_SECRET).toBeUndefined()

    const codexEnv = scrubExternalEnv('codex', pollutedEnv)
    expect(codexEnv.OPENAI_API_KEY).toBe('oai-secret-key')
    expect(codexEnv.ANTHROPIC_API_KEY).toBeUndefined()
    expect(codexEnv.DEEPSEEK_API_KEY).toBeUndefined()
    expect(codexEnv.DSH_API_KEY).toBeUndefined()

    for (const kind of ['dsh', 'claude', 'codex', 'gemini', 'opencode', 'acp'] as const) {
      const scrubbed = scrubExternalEnv(kind, pollutedEnv)
      expect(Object.keys(scrubbed).some(k => k.startsWith('DSH_') || k.startsWith('LINGSHU_'))).toBe(false)
    }

    // 7b. PAX tar blocks Tar-Slip, absolute paths, .git/.dsh-swarm, symlinks & hardlinks while keeping UTF-8 CJK files
    await withTempSandbox('dsh-sec-pax-tar-', async ({ rootDir }) => {
      const extractDir = join(rootDir, 'extract')
      const makeRawHeader = (name: string, size: number, typeflag: string): Buffer => {
        const h = Buffer.alloc(512)
        h.write(name, 0, Math.min(100, Buffer.byteLength(name)), 'utf8')
        h.write('0000644\0', 100, 8, 'ascii')
        h.write('0000000\0', 108, 8, 'ascii')
        h.write('0000000\0', 116, 8, 'ascii')
        h.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii')
        h.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136, 12, 'ascii')
        h.fill(0x20, 148, 156)
        h[156] = typeflag.charCodeAt(0)
        h.write('ustar\0', 257, 6, 'ascii')
        h.write('00', 263, 2, 'ascii')
        let sum = 0
        for (let i = 0; i < 512; i++) sum += h[i]
        h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
        return h
      }

      const validArchive = buildTarArchive([
        { relPosix: '文档/设计说明.md', buf: Buffer.from('# 你好 WSL2\n', 'utf8') },
        { relPosix: '../../evil-escape.txt', buf: Buffer.from('PWNED', 'utf8') },
        { relPosix: 'a/../../evil-escape2.txt', buf: Buffer.from('PWNED', 'utf8') },
        { relPosix: '/etc/evil-abs.txt', buf: Buffer.from('PWNED', 'utf8') },
        { relPosix: 'C:/Windows/evil-drive.txt', buf: Buffer.from('PWNED', 'utf8') },
        { relPosix: '.git/config', buf: Buffer.from('[core] evil=1', 'utf8') },
        { relPosix: '.dsh-swarm/roster.json', buf: Buffer.from('{}', 'utf8') },
      ])
      // Inject symlink (`typeflag='2'`) & hardlink (`typeflag='1'`) entries before EOF blocks
      const linkBlocks = Buffer.concat([
        makeRawHeader('evil-sym', 0, '2'),
        makeRawHeader('evil-hard', 0, '1'),
        Buffer.alloc(1024),
      ])
      const crafted = Buffer.concat([validArchive.subarray(0, validArchive.byteLength - 1024), linkBlocks])

      const extracted = extractTarArchiveToDir(crafted, extractDir)
      expect(extracted).toEqual(['文档/设计说明.md'])
      expect(readFileSync(join(extractDir, '文档', '设计说明.md'), 'utf8')).toBe('# 你好 WSL2\n')
      expect(existsSync(join(rootDir, 'evil-escape.txt'))).toBe(false)
      expect(existsSync(join(extractDir, '.git', 'config'))).toBe(false)
      expect(existsSync(join(extractDir, '.dsh-swarm', 'roster.json'))).toBe(false)
      expect(existsSync(join(extractDir, 'evil-sym'))).toBe(false)
      expect(existsSync(join(extractDir, 'evil-hard'))).toBe(false)

      // Path conversion & POSIX shell quoting safety for `wsl:*` commands
      expect(windowsPathToWslPath('F:\\Code\\Ai产物\\Lingshu-swarm')).toBe('/mnt/f/Code/Ai产物/Lingshu-swarm')
      expect(wslPathToWindowsPath('/mnt/f/Code/repo')).toBe('F:\\Code\\repo')
      const cmdPlan = buildCliCommand(
        { id: 'wsl:claude', kind: 'claude', env: 'wsl' },
        { prompt: "hello '$(id)'; rm -rf /", readOnly: true, wslWorkspacePath: '/tmp/wt' },
      )
      if (process.platform === 'win32') {
        expect(cmdPlan.executable).toBe('wsl.exe')
        const bashScript = cmdPlan.args.at(-1) ?? ''
        expect(bashScript).toContain("'hello '\\''$(id)'\\''; rm -rf /'")
      }
    })

    // 7c. importCcSwitch RPC is read-only, masks raw secrets, and safely handles invalid/missing/dir paths
    await withTempSandbox('dsh-sec-ccswitch-', async ({ rootDir, workspaceDir, sessionsDir }) => {
      const dbPath = join(rootDir, 'cc-switch.db')
      const rawSecret = 'sk-live-secret-9999888877776666'
      const sqliteMod = (await import('node:sqlite')) as unknown as {
        DatabaseSync: new (path: string) => { exec: (sql: string) => void; close: () => void }
      }
      const db = new sqliteMod.DatabaseSync(dbPath)
      try {
        db.exec('CREATE TABLE providers (id TEXT PRIMARY KEY, name TEXT, app_type TEXT, settings_config TEXT, sort_index INTEGER, enabled INTEGER)')
        const settingsJson = JSON.stringify({
          baseUrl: 'https://api.example.com/v1',
          apiKey: rawSecret,
          models: ['deepseek-chat'],
        }).replace(/'/g, "''")
        db.exec(`INSERT INTO providers (id, name, app_type, settings_config, sort_index, enabled) VALUES ('p1', 'Acme', 'openai', '${settingsJson}', 1, 1)`)
      } finally {
        db.close()
      }
      const beforeBytes = readFileSync(dbPath)

      const h = await bootSecurityHarness({ sessionsDir })
      try {
        const root = await h.createRootAgent('root-ccswitch-sec', workspaceDir)
        const dryRes = await h.callRpc('importCcSwitch', { dbPath, dryRun: true })
        expect(dryRes.ok).toBe(true)
        const dryJson = JSON.stringify(dryRes)
        expect(dryJson).not.toContain(rawSecret)
        if (dryRes.ok) {
          const v = dryRes.value as { found: boolean; candidates: Array<{ hasApiKey: boolean; apiKeyMasked?: string }> }
          expect(v.found).toBe(true)
          expect(v.candidates[0]?.hasApiKey).toBe(true)
          expect(v.candidates[0]?.apiKeyMasked).toContain('...')
        }

        const liveRes = await h.callRpc('importCcSwitch', { dbPath, dryRun: false, selectedIds: ['p1'] })
        expect(liveRes.ok).toBe(true)
        expect(JSON.stringify(liveRes)).not.toContain(rawSecret)
        expect(readFileSync(dbPath).equals(beforeBytes)).toBe(true)

        // Missing path & non-SQLite file & directory path never crash or write
        const missRes = await h.callRpc('importCcSwitch', { dbPath: join(rootDir, 'missing.db'), dryRun: true })
        expect(missRes.ok).toBe(true)
        if (missRes.ok) {
          expect((missRes.value as { found: boolean }).found).toBe(false)
        }

        const badFile = join(rootDir, 'not-a-db.txt')
        writeFileSync(badFile, 'corrupt garbage', 'utf8')
        const badRes = await h.callRpc('importCcSwitch', { dbPath: badFile, dryRun: true })
        expect(badRes.ok ? !(badRes.value as { ok: boolean }).ok : badRes.error.code === 'BAD_REQUEST').toBe(true)

        const dirRes = await h.callRpc('importCcSwitch', { dbPath: rootDir, dryRun: true })
        expect(dirRes.ok ? !(dirRes.value as { ok: boolean }).ok : dirRes.error.code === 'BAD_REQUEST').toBe(true)

        // Path traversal, UNC SMB (NTLM leak guard) & NUL byte rejected with BAD_REQUEST
        for (const unsafeDb of ['../escape.db', '\\\\attacker\\share\\x.db', join(rootDir, 'bad\0.db')]) {
          const unsafeRes = await h.callRpc('importCcSwitch', { dbPath: unsafeDb, dryRun: true })
          expect(unsafeRes.ok).toBe(false)
          if (!unsafeRes.ok) {
            expect(unsafeRes.error.code).toBe('BAD_REQUEST')
          }
        }

        await root.dispose()
      } finally {
        await h.dispose()
      }
    })
  })
})
