/**
 * Live `dsh web` + real headless browser (Microsoft Edge via Python Playwright) E2E test suite
 * for `dsh-swarm`.
 *
 * Isolation guarantees:
 * - Creates an ephemeral `DSH_HOME` / `DSH_AGENTS_HOME` / `HOME` / `USERPROFILE` inside `os.tmpdir()`.
 * - NEVER reads or mutates `env/win/sandbox-home` or `C:\Users\TanPowasd\.dsh`.
 * - Always shuts down spawned `dsh web` child processes (including process tree on Windows via `taskkill /T /F`)
 *   and removes the ephemeral temp directory in `finally`.
 *
 * Screenshot output:
 * - Set `DSH_SWARM_SCREENSHOT_DIR` to persist dark/light PNG captures to a chosen directory;
 *   otherwise captures are saved inside the ephemeral temp dir and verified non-empty.
 */

import { spawn, spawnSync } from 'node:child_process'
import { deflateSync } from 'node:zlib'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentDefaultModel from '@deepseek-ai/dsh-agent-default-model'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { LlmAdapter, type LlmModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import * as JsonlSessionPersistencePlugin from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistryPlugin from '@deepseek-ai/dsh-tool-registry-native'
import ToolsService from '@deepseek-ai/dsh-tools'
import { SwarmStore } from '../../packages/lingshu-handoff/src/store.js'
import type { PlanTask, RosterMember } from '../../packages/lingshu-handoff/src/protocol.js'
import { ModuleStore, emptyRegistry } from '../../packages/dsh-swarm/src/platform/module-store.js'
import { decodePackage, fingerprint } from '../../packages/dsh-swarm/src/platform/packages.js'

const REPO_ROOT = resolve(import.meta.dirname, '../..')
const PKG_DIR = join(REPO_ROOT, 'packages/dsh-swarm')
const distribution = process.env.DSH_SWARM_TEST_RELEASE_DIR
const samplePackage = distribution ? resolve(distribution, 'modules/task-list.lingshu.json')
  : join(REPO_ROOT, 'examples/hot-modules/task-list.lingshu.json')
function releasePath(id: string) {
  if (distribution) return resolve(distribution, 'modules/' + id + '.lingshu.json')
  const dir = resolve(PKG_DIR, '../lingshu-' + id, 'dist')
  return join(dir, readFileSync(join(dir, 'current.txt'), 'utf8').trim())
}

/** Real packages in an isolated profile. No application sources are part of the installed host. */
async function provision(tempRoot: string, profile: string, modules: Record<string, boolean>) {
  const folder = join(tempRoot, '.dsh', 'profiles', profile, 'lingshu')
  const store = new ModuleStore(folder, profile)
  const state = emptyRegistry()
  mkdirSync(store.inbox!, { recursive: true })
  copyFileSync(samplePackage, join(store.inbox!, 'task-list.lingshu.json'))
  for (const [id, enabled] of Object.entries(modules)) {
    const path = releasePath(id)
    const data = decodePackage(readFileSync(path, 'utf8'))
    expect(data.id).toBe(id)
    copyFileSync(path, join(store.inbox!, id + '.lingshu.json'))
    state.packages.push({ data, digest: fingerprint(data) })
    state.preferences[id] = enabled ? 'on' : 'off'
  }
  state.revision++
  await store.save(state, async () => {})
}
function resolveRuntimePaths(): { nodeExe: string; dshBin: string; localBin: string; pnpmBin: string } {
  const candidates: Array<{ nodeExe: string; dshBin: string; localBin: string; pnpmBin: string }> = []
  if (process.env.LINGSHU_DSH_RUNTIME_DIR) {
    const rt = resolve(process.env.LINGSHU_DSH_RUNTIME_DIR)
    candidates.push({
      nodeExe: resolve(rt, '../node/bin/node'),
      dshBin: resolve(rt, 'node_modules/@deepseek-ai/dsh/lib/bin.js'),
      localBin: resolve(rt, 'node_modules/.bin'),
      pnpmBin: resolve(rt, '../tools/node_modules/.bin'),
    })
  }
  if (process.platform === 'win32') {
    candidates.push({
      nodeExe: resolve(REPO_ROOT, 'env/win/node/node.exe'),
      dshBin: resolve(REPO_ROOT, 'env/win/node_modules/@deepseek-ai/dsh/lib/bin.js'),
      localBin: resolve(REPO_ROOT, 'env/win/node_modules/.bin'),
      pnpmBin: resolve(REPO_ROOT, 'env/win/pnpm/node_modules/.bin'),
    })
  } else {
    candidates.push({
      nodeExe: resolve(REPO_ROOT, 'env/wsl/node/bin/node'),
      dshBin: resolve(REPO_ROOT, 'env/wsl/node_modules/@deepseek-ai/dsh/lib/bin.js'),
      localBin: resolve(REPO_ROOT, 'env/wsl/node_modules/.bin'),
      pnpmBin: resolve(REPO_ROOT, 'env/wsl/tools/node_modules/.bin'),
    })
    const cleanRoot = process.env.LINGSHU_WSL_CLEAN_ROOT || resolve(homedir(), '.lingshu-swarm-clean')
    candidates.push({
      nodeExe: resolve(cleanRoot, 'node/bin/node'),
      dshBin: resolve(cleanRoot, 'runtime/node_modules/@deepseek-ai/dsh/lib/bin.js'),
      localBin: resolve(cleanRoot, 'runtime/node_modules/.bin'),
      pnpmBin: resolve(cleanRoot, 'tools/node_modules/.bin'),
    })
  }
  const found = candidates.find(c => existsSync(c.nodeExe) && existsSync(c.dshBin))
  return found ?? candidates[0] ?? {
    nodeExe: resolve(REPO_ROOT, 'env/win/node/node.exe'),
    dshBin: resolve(REPO_ROOT, 'env/win/node_modules/@deepseek-ai/dsh/lib/bin.js'),
    localBin: resolve(REPO_ROOT, 'env/win/node_modules/.bin'),
    pnpmBin: resolve(REPO_ROOT, 'env/win/pnpm/node_modules/.bin'),
  }
}

const { nodeExe: NODE_EXE, dshBin: DSH_BIN, localBin: LOCAL_BIN, pnpmBin: PNPM_BIN } = resolveRuntimePaths()

// Pure-Node minimal valid PNG generator so ScreenshotReel renders real visible Before/After frames
function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const tag = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.concat([tag, data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(crcBuf), 0)
  return Buffer.concat([len, tag, data, crc])
}

function makeSamplePng(width: number, height: number, palette: 'before' | 'after'): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4)
    raw[rowStart] = 0 // filter none
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4
      const stripe = (x + y) % 24 < 6
      if (palette === 'before') {
        raw[px] = stripe ? 72 : 34
        raw[px + 1] = stripe ? 88 : 44
        raw[px + 2] = stripe ? 128 : 66
      } else {
        raw[px] = stripe ? 52 : 24
        raw[px + 1] = stripe ? 168 : 78
        raw[px + 2] = stripe ? 142 : 118
      }
      raw[px + 3] = 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

class SeedNoopAdapter extends LlmAdapter {
  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve([{ provider, id: 'default-fast', name: 'Default Fast' }])
  }

  override async *stream(): AsyncIterable<StreamChunk> {
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

function buildIsolatedEnv(tempRoot: string): NodeJS.ProcessEnv {
  const dshHome = join(tempRoot, '.dsh')
  const agentsHome = join(tempRoot, '.agents')
  const appData = join(tempRoot, 'AppData', 'Roaming')
  const localAppData = join(tempRoot, 'AppData', 'Local')
  const xdgConfig = join(tempRoot, '.config')
  const xdgData = join(tempRoot, '.local', 'share')
  const xdgState = join(tempRoot, '.local', 'state')
  const xdgCache = join(tempRoot, '.cache')
  const tmpDir = join(tempRoot, 'Temp')

  for (const dir of [dshHome, agentsHome, appData, localAppData, xdgConfig, xdgData, xdgState, xdgCache, tmpDir]) {
    mkdirSync(dir, { recursive: true })
  }

  const sep = process.platform === 'win32' ? ';' : ':'
  const prepended = [dirname(NODE_EXE), LOCAL_BIN, PNPM_BIN]
  const rawPath = process.env.PATH ?? ''
  const pathVal = [...prepended, rawPath].filter(Boolean).join(sep)

  return {
    SystemRoot: process.env.SystemRoot,
    WINDIR: process.env.WINDIR,
    COMSPEC: process.env.COMSPEC,
    PATHEXT: process.env.PATHEXT,
    PROCESSOR_ARCHITECTURE: process.env.PROCESSOR_ARCHITECTURE,
    NUMBER_OF_PROCESSORS: process.env.NUMBER_OF_PROCESSORS,
    OS: process.env.OS,
    HOME: tempRoot,
    USERPROFILE: tempRoot,
    APPDATA: appData,
    LOCALAPPDATA: localAppData,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_DATA_HOME: xdgData,
    XDG_STATE_HOME: xdgState,
    XDG_CACHE_HOME: xdgCache,
    TEMP: tmpDir,
    TMP: tmpDir,
    DSH_HOME: dshHome,
    DSH_AGENTS_HOME: agentsHome,
    DSH_TELEMETRY_DISABLED: '1',
    PATH: pathVal,
  }
}

async function seedShowcaseSession(sessionsDir: string, workspaceDir: string): Promise<string> {
  mkdirSync(join(workspaceDir, 'docs'), { recursive: true })
  const shotBefore = join(workspaceDir, 'docs', 'before.png')
  const shotAfter = join(workspaceDir, 'docs', 'after.png')
  writeFileSync(shotBefore, makeSamplePng(320, 200, 'before'))
  writeFileSync(shotAfter, makeSamplePng(320, 200, 'after'))

  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  ctx.llm.registerAdapter(['mock'], new SeedNoopAdapter())
  await ctx.plugin(JsonlSessionPersistencePlugin, { root: sessionsDir, compression: 'zstd' })
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolsService)
  await ctx.plugin(NativeToolRegistryPlugin)
  await ctx.plugin(AgentDefaultModel, { provider: 'mock', model: 'default-fast' })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop)

  const store = new SwarmStore(ctx)
  await store.init()

  const sessionId = 'e2e-swarm-showcase'
  const handoffId = 'handoff-e2e-demo'
  const now = Date.now()

  try {
    const handle = await ctx.agents.create({
      sessionId: SessionId(sessionId),
      meta: { cwd: workspaceDir },
      agentOptions: { provider: 'mock', model: 'default-fast' },
    })

    handle.agent.session.append('session/title', {
      title: 'Lingshu-swarm 全链路协作演示',
      messageSeqs: [],
      source: { kind: 'user' },
    })

    const plan: PlanTask[] = [
      {
        id: 'T1',
        title: '设计共享协议与消息板 Schema',
        owner: 'worker-api',
        ownedPaths: ['src/protocol.ts', 'src/store.ts'],
        acceptance: 'Zod schema 校验与投影引用稳定',
        status: 'done',
        attempts: 1,
        updatedAt: now - 300_000,
      },
      {
        id: 'T2',
        title: '实现 Git Worktree 隔离与合入',
        owner: 'worker-wt',
        blockedBy: ['T1'],
        ownedPaths: ['src/worktree.ts'],
        acceptance: '保留未跟踪文件并清理 NTFS 联接',
        status: 'done',
        attempts: 1,
        updatedAt: now - 240_000,
      },
      {
        id: 'T3',
        title: '打磨右侧栏蜂群协作看板 UI',
        owner: 'worker-ui',
        blockedBy: ['T1'],
        ownedPaths: ['src/client.tsx', 'src/style.css'],
        acceptance: '深浅双色主题零溢出且中文清晰',
        status: 'in_progress',
        attempts: 1,
        updatedAt: now - 120_000,
      },
      {
        id: 'T4',
        title: '并发背压与竞态对抗质询',
        owner: 'critic',
        blockedBy: ['T2'],
        ownedPaths: ['src/sessions.ts'],
        acceptance: 'maxActiveWorkers 严格有界且无漏唤醒',
        status: 'verifying',
        attempts: 2,
        boosted: true,
        updatedAt: now - 60_000,
      },
      {
        id: 'T5',
        title: '全契约 E2E 回归验收与合入',
        owner: 'verifier',
        blockedBy: ['T3', 'T4'],
        acceptance: '所有单测/集成/压测/E2E 全绿',
        status: 'blocked',
        attempts: 0,
        updatedAt: now - 20_000,
      },
    ]

    const members: RosterMember[] = [
      {
        name: 'coordinator',
        role: 'coordinator',
        state: 'working',
        sessionId,
        spawnedBy: 'human',
        workspaceMode: 'inherit',
        workspacePath: workspaceDir,
        tier: 'default',
        model: { provider: 'deepseek', model: 'deepseek-chat' },
        updatedAt: now - 10_000,
      },
      {
        name: 'worker-api',
        role: 'worker',
        state: 'waiting',
        sessionId: 'swarm-demo-api-01',
        spawnedBy: 'coordinator',
        workspaceMode: 'tree',
        workspacePath: join(workspaceDir, '.dsh-swarm', 'worktrees', 'worker-api'),
        tier: 'default',
        agentRuntime: 'dsh',
        agentEnv: 'host',
        routeProvider: 'deepseek',
        routeModel: 'deepseek-chat',
        model: { provider: 'deepseek', model: 'deepseek-chat' },
        landed: true,
        lastLandId: 'land-demo-api-01',
        landHistory: [
          {
            landId: 'land-demo-api-01',
            member: 'worker-api',
            landedAt: now - 245_000,
            files: ['src/protocol.ts', 'src/store.ts'],
          },
        ],
        updatedAt: now - 250_000,
      },
      {
        name: 'worker-wt',
        role: 'worker',
        state: 'waiting',
        sessionId: 'swarm-demo-wt-02',
        spawnedBy: 'coordinator',
        workspaceMode: 'tree',
        workspacePath: join(workspaceDir, '.dsh-swarm', 'worktrees', 'worker-wt'),
        tier: 'default',
        agentRuntime: 'wsl:codex',
        agentEnv: 'wsl',
        routeProvider: 'openai',
        routeModel: 'codex-mini',
        model: { provider: 'openai', model: 'codex-mini' },
        updatedAt: now - 180_000,
      },
      {
        name: 'worker-ui',
        role: 'worker',
        state: 'working',
        sessionId: 'swarm-demo-ui-03',
        spawnedBy: 'coordinator',
        workspaceMode: 'tree',
        workspacePath: join(workspaceDir, '.dsh-swarm', 'worktrees', 'worker-ui'),
        tier: 'default',
        agentRuntime: 'claude',
        agentEnv: 'host',
        routeProvider: 'anthropic',
        routeModel: 'claude-sonnet-4',
        model: { provider: 'anthropic', model: 'claude-sonnet-4' },
        updatedAt: now - 30_000,
      },
      {
        name: 'critic',
        role: 'critic',
        state: 'working',
        sessionId: 'swarm-demo-critic-04',
        spawnedBy: 'coordinator',
        forkedFrom: 'worker-wt',
        workspaceMode: 'inherit',
        workspacePath: workspaceDir,
        tier: 'boost',
        boostEffective: true,
        contextMode: 'diff',
        model: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
        updatedAt: now - 15_000,
      },
      {
        name: 'verifier',
        role: 'verifier',
        state: 'waiting',
        sessionId: 'swarm-demo-verifier-05',
        spawnedBy: 'coordinator',
        workspaceMode: 'inherit',
        workspacePath: workspaceDir,
        tier: 'boost',
        boostEffective: true,
        model: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
        updatedAt: now - 90_000,
      },
    ]

    store.saveRoster(handle.agent.session, {
      handoffId,
      status: 'active',
      mode: 'teamwork',
      title: '构建 Lingshu-swarm 旗舰插件',
      objective: '完成四支柱架构硬化、深浅双色主题 UI 打磨与全量 E2E 回归验证。',
      members,
      plan,
      metrics: {
        turnsUsed: 12,
        boostEscalations: 1,
        failovers: 0,
        stallNudges: 1,
        tokenUsage: { input: 24_800, cachedInput: 18_900, output: 4_200, reasoning: 1_900, estimatedCostUsd: 0.0184 },
        cacheHitRate: 0.762,
        boostShare: 0.24,
        budgetPct: 0.31,
      },
      updatedAt: now,
    })

    store.appendDelta(handle.agent.session, {
      v: 1, handoffId, op: 'notebook_check', ts: now, check: { status: 'evidence', count: 2, partial: true },
    })
    const posts = [
      { author: 'coordinator', authorRole: 'coordinator' as const, text: '[decision] @all 启动 Teamwork 协作模式，先完成协议冻结 #1 并并行推进工作树与 UI 看板。' },
      { author: 'worker-api', authorRole: 'worker' as const, text: '[done] @coordinator T1 协议与投影归约已完成并通过校验，请审阅并准备合入。' },
      { author: 'worker-wt', authorRole: 'worker' as const, text: '[checkpoint] @verifier T2 可运行工作树入口已就绪，已验证 NTFS junction 卸载不伤根 node_modules。' },
      { author: 'worker-ui', authorRole: 'worker' as const, text: `[claim] 正在更新深浅色看板样式与消息筛选条，基线截图 Screenshot: ${shotBefore}` },
      { author: 'critic', authorRole: 'critic' as const, text: '[blocked] @worker-wt 检查 #3 发现并发 createTree 需加互斥锁避免 index.lock 竞态，已升档 Boost 复核。' },
      { author: 'worker-ui', authorRole: 'worker' as const, text: `[checkpoint] @verifier 看板新版渲染就绪，参见 #4 对比 Screenshot: ${shotAfter}` },
      { author: 'worker-ui', authorRole: 'worker' as const, channel: 'ui', text: '[checkpoint] #ui 渐进式频道筛选条与运行来源微标（claude / wsl:codex）已就绪。' },
      { author: 'watchdog', authorRole: 'system' as const, text: '[stall] @coordinator 检测到成员停驻巡检已触发（零 token 宿主看门狗）。' },
    ]
    for (const p of posts) {
      store.appendBoardPost(handle.agent.session, {
        handoffId,
        author: p.author,
        authorRole: p.authorRole,
        ...('channel' in p && p.channel ? { channel: p.channel } : {}),
        text: p.text,
      })
    }

    await ctx.sessions.flush(handle.agent.session)
    await handle.dispose()
  } finally {
    await store.dispose()
    await ctx.fiber.dispose()
  }

  return sessionId
}

async function runCmd(
  exe: string,
  args: string[],
  opts: { env: NodeJS.ProcessEnv; cwd: string; timeoutMs?: number },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((res, rej) => {
    const child = spawn(exe, args, {
      env: opts.env,
      cwd: opts.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          killProcessTree(child.pid)
          rej(new Error(`Command timed out after ${opts.timeoutMs}ms: ${exe} ${args.join(' ')}\n${stdout}\n${stderr}`))
        }, opts.timeoutMs)
      : undefined
    child.stdout.on('data', d => { stdout += d.toString('utf8') })
    child.stderr.on('data', d => { stderr += d.toString('utf8') })
    child.on('error', (err) => {
      if (timer) clearTimeout(timer)
      rej(err)
    })
    child.on('exit', (code) => {
      if (timer) clearTimeout(timer)
      res({ code: code ?? 1, stdout, stderr })
    })
  })
}

function killProcessTree(pid: number | undefined): void {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
    } else {
      try {
        process.kill(-pid, 'SIGTERM')
      } catch {
        process.kill(pid, 'SIGTERM')
      }
    }
  } catch {
    // process already exited
  }
}

function detectBrowserEnvironment(): { pythonExe: string; browserPath: string } | null {
  const browserCandidates = process.platform === 'win32'
    ? [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      ]
    : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']

  const browserPath = browserCandidates.find(p => existsSync(p))
  if (!browserPath) return null

  const pyCandidates = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']
  for (const py of pyCandidates) {
    const probe = spawnSync(py, ['-c', 'import playwright.sync_api; print("ok")'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5_000,
    })
    if (probe.status === 0 && probe.stdout.includes('ok')) {
      return { pythonExe: py, browserPath }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Live `dsh web` + Browser E2E Test Suite
// ---------------------------------------------------------------------------

/** These packs are built independently, after the host plugin is already installed. */
function makeTestModule(temp: string, env: NodeJS.ProcessEnv, native: boolean) {
  const id = native ? 'native-probe' : 'clean-text'
  const title = native ? '本机文本转换' : '整理文本'
  const command = (...args: string[]) => {
    const result = spawnSync(NODE_EXE, [join(PKG_DIR, 'scripts/modules.mjs'), ...args], {
      cwd: PKG_DIR, env, encoding: 'utf8', windowsHide: true,
    })
    expect(result.status, result.stdout + result.stderr).toBe(0)
  }
  const parent = join(temp, 'extensions')
  command('new', id, title, '--dir', parent, '--skill', '--tool', ...(native ? ['--native', '--web'] : []))
  const dir = join(parent, id)
  command('pack', dir, ...(native ? ['--stage', 'web'] : []))
  const files = readdirSync(join(dir, 'dist')).filter(f => f.endsWith('.lingshu.json'))
  expect(files).toHaveLength(1)
  return join(dir, 'dist', files[0])
}

describe('dsh-swarm live hosts', () => {
  it.each(['empty', 'headless', 'web', 'standalone', 'handoff-only'])('loads external modules in %s using the real program registry', async mode => {
    const profile = mode === 'headless' ? 'headless' : 'web'
    const empty = mode === 'empty'
    const standalone = mode === 'standalone'
    const demo = standalone && process.env.DSH_SWARM_TEST_DEMO === '1'
    const flags = { handoff: !standalone, memory: mode !== 'handoff-only' }
    const tempRoot = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-swarm-e2e-ptc-')))
    const cwd = join(tempRoot, 'workspace')
    mkdirSync(cwd)
    const env = {
      ...buildIsolatedEnv(tempRoot),
      SWARM_PTC_TEST: cwd, SWARM_TEST_DSH_BIN: DSH_BIN,
      SWARM_EMPTY_CORE: empty ? '1' : '',
      SWARM_NO_HANDOFF: standalone ? '1' : '', SWARM_PTC_DEMO: demo ? '1' : '',
      SWARM_NO_MEMORY: flags.memory ? '' : '1',
      npm_config_offline: 'true', pnpm_config_offline: 'true',
    }
    try {
      const bundle = process.env.DSH_SWARM_TEST_TGZ || PKG_DIR
      const install = await runCmd(NODE_EXE, [DSH_BIN, 'plugin', '--profile', profile, 'add', bundle], { env, cwd, timeoutMs: 45_000 })
      expect(install.code, install.stdout + install.stderr).toBe(0)
      if (empty) {
        copyFileSync(join(import.meta.dirname, 'fixtures', 'empty-probe.mjs'), join(cwd, 'empty-probe.mjs'))
        for (const id of ['handoff', 'memory', 'ptc']) copyFileSync(releasePath(id), join(cwd, id + '.lingshu.json'))
      } else if (profile === 'headless') {
        // Exercise the exact offline command shipped to CLI users.
        if (!distribution) {
          const build = await runCmd(NODE_EXE, [join(PKG_DIR, 'scripts/build-installer.mjs'), tempRoot], { env, cwd, timeoutMs: 15_000 })
          expect(build.code, build.stderr).toBe(0)
        }
        const activate = await runCmd(NODE_EXE, [
          resolve(distribution || tempRoot, 'stage-modules.mjs'), '--profile', profile, '--trust-and-enable', releasePath('handoff'),
        ], { env, cwd, timeoutMs: 15_000 })
        expect(activate.code, activate.stderr).toBe(0)
      } else await provision(tempRoot, profile, { ...flags, ptc: true })
      if (standalone) makeTestModule(tempRoot, env, true)
      // Optional integration with an independently built LLMnotBook. Never use a personal profile.
      if (!empty && profile === 'web' && process.env.DSH_SWARM_TEST_NOTEBOOK) {
        const source = resolve(process.env.DSH_SWARM_TEST_NOTEBOOK)
        const installBook = await runCmd(NODE_EXE, [DSH_BIN, 'plugin', '--profile', profile, 'add', source], { env, cwd, timeoutMs: 45_000 })
        expect(installBook.code, installBook.stdout + installBook.stderr).toBe(0)
        copyFileSync(join(import.meta.dirname, 'fixtures', 'notebook-probe.mjs'), join(cwd, 'notebook-probe.mjs'))
      }
      writeFileSync(join(cwd, 'README.md'), 'read-fixture')
      writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'fixture', scripts: { 'test:api': 'node verify.mjs' } }))
      mkdirSync(join(cwd, 'src'))
      writeFileSync(join(cwd, 'src', 'orders.ts'), 'export const items = []\n')
      writeFileSync(join(cwd, 'verify.mjs'), `
        import { existsSync, readFileSync } from 'node:fs'
        import assert from 'node:assert/strict'
        assert.match(readFileSync('src/orders.ts', 'utf8'), /nextCursor/)
        if (existsSync('src/list.tsx')) assert.match(readFileSync('src/list.tsx', 'utf8'), /disabled/)
      `)
      for (const args of [['init', '-q'], ['add', 'README.md', 'package.json', 'src', 'verify.mjs'],
        ['-c', 'user.name=PTC test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture']]) {
        const git = spawnSync('git', args, { env, cwd, encoding: 'utf8', windowsHide: true })
        expect(git.status, git.stderr).toBe(0)
      }
      copyFileSync(join(import.meta.dirname, 'fixtures', 'ptc-probe.mjs'), join(cwd, 'ptc-probe.mjs'))
      copyFileSync(join(import.meta.dirname, 'fixtures', 'owner-rpc.mjs'), join(cwd, 'owner-rpc.mjs'))
      const patch = join(cwd, 'probe.patch.yml')
      writeFileSync(patch, `- id: agent-default-model
  config: {provider: mock, model: ptc-test}
- id: dsh-swarm
  config:
    features: ${JSON.stringify(flags)}
    defaultAgentEnv: host
    wslEnabled: false
    defaultWorkspace: tree
    autoDispatchMode: 'off'
    verifyCommand: 'node unused-legacy-command.mjs'
    featureOptions:
      handoff:
        verifyCommand: 'node verify.mjs'
- insert:
    - id: swarm-ptc-probe
      name: './ptc-probe.mjs'
`)
      if (profile === 'headless') {
        const overlay = distribution ? resolve(distribution, 'headless-ptc.patch.yml') : join(PKG_DIR, '../lingshu-ptc/headless-ptc.patch.yml')
        const launch = await runCmd(NODE_EXE, [
          DSH_BIN, '--profile', profile, '--patch', overlay, '--patch', patch, '/handoff --fast [headless] Check CLI',
        ], { env: { ...env, SWARM_PTC_HEADLESS: '1' }, cwd, timeoutMs: 35_000 })
        expect(launch.code, launch.stderr).toBe(0)
        expect(launch.stdout, launch.stderr).toContain('done:lingshu-handoff')
        return
      }
      const probe = await runCmd(NODE_EXE, [
        DSH_BIN, '--profile', 'web', '--patch', patch, '--no-open', '--host', '127.0.0.1', '--port', '0',
      ], { env: { ...env, SWARM_PTC_BOOK: process.env.DSH_SWARM_TEST_NOTEBOOK ? '1' : '' }, cwd, timeoutMs: 80_000 })
      const report = join(cwd, 'probe-result.txt')
      const result = existsSync(report) ? readFileSync(report, 'utf8') : ''
      const diagnostics = [result, probe.stdout, probe.stderr].join('\n')
        .replace(/([?&]token=)[^\s&]+/g, '$1[redacted]').replace(/data:text\/javascript;base64,[\w+/=]+/g, '[native entry]').slice(-5000)
      expect(probe.code, diagnostics).toBe(0)
      expect(result).toBe('PTC probe passed')
      if (standalone) {
        writeFileSync(report, '', 'utf8')
        const restarted = await runCmd(NODE_EXE, [
          DSH_BIN, '--profile', 'web', '--patch', patch, '--no-open', '--host', '127.0.0.1', '--port', '0',
        ], { env: { ...env, SWARM_REOPEN: '1' }, cwd, timeoutMs: 45_000 })
        const confirmation = readFileSync(report, 'utf8')
        expect(restarted.code, confirmation || restarted.stderr.slice(-900)).toBe(0)
        expect(confirmation).toBe('PTC probe passed')
      }
    } finally {
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
    }
  }, 175_000)

  it('installs into ephemeral temp DSH_HOME, serves client.js with __ModuleLoader__.load, renders Chinese UI in dark & light themes, and shuts down cleanly', async () => {
    const tempRoot = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-swarm-e2e-web-')))
    const workspaceDir = join(tempRoot, 'workspace')
    const sessionsDir = join(tempRoot, '.dsh', 'sessions')
    const shotDir = process.env.DSH_SWARM_SCREENSHOT_DIR
      ? resolve(process.env.DSH_SWARM_SCREENSHOT_DIR)
      : join(tempRoot, 'screenshots')
    mkdirSync(workspaceDir, { recursive: true })
    mkdirSync(sessionsDir, { recursive: true })
    mkdirSync(shotDir, { recursive: true })

    const env = buildIsolatedEnv(tempRoot)
    let webChild: ReturnType<typeof spawn> | undefined

    try {
      // 1. Seed a rich Teamwork session into the ephemeral DSH_HOME/sessions dir
      const seededSessionId = await seedShowcaseSession(sessionsDir, workspaceDir)
      expect(seededSessionId).toBe('e2e-swarm-showcase')

      // 2. Install ./packages/dsh-swarm into the ephemeral `web` profile (ZERO touch on sandbox-home or ~/.dsh!)
      const installRes = await runCmd(
        NODE_EXE,
        [DSH_BIN, 'plugin', '--profile', 'web', 'add', process.env.DSH_SWARM_TEST_TGZ || PKG_DIR],
        { env, cwd: workspaceDir, timeoutMs: 45_000 },
      )
      expect(installRes.code, `plugin add failed:\n${installRes.stdout}\n${installRes.stderr}`).toBe(0)
      if (process.env.DSH_SWARM_TEST_NOTEBOOK) {
        const installed = await runCmd(NODE_EXE, [
          DSH_BIN, 'plugin', '--profile', 'web', 'add', resolve(process.env.DSH_SWARM_TEST_NOTEBOOK),
        ], { env, cwd: workspaceDir, timeoutMs: 45_000 })
        expect(installed.code, installed.stderr).toBe(0)
      }

      const profilePkg = JSON.parse(
        readFileSync(join(tempRoot, '.dsh', 'profiles', 'web', 'package.json'), 'utf8'),
      ) as { dsh?: { profile?: { bundles?: string[] } } }
      expect(profilePkg.dsh?.profile?.bundles).toContain('dsh-swarm')
      await provision(tempRoot, 'web', { handoff: true, memory: true, ptc: true })
      makeTestModule(tempRoot, env, true)
      const cleanModule = makeTestModule(tempRoot, env, false)

      // 3. Boot real `dsh web` on loopback with random OS-assigned port (`--port 0`)
      webChild = spawn(
        NODE_EXE,
        [DSH_BIN, '--profile', 'web', '--no-open', '--host', '127.0.0.1', '--port', '0'],
        {
          env,
          cwd: workspaceDir,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          detached: process.platform !== 'win32',
        },
      )

      let serverLogs = ''
      const entryUrl = await new Promise<string>((res, rej) => {
        const timer = setTimeout(() => {
          rej(new Error(`Timed out waiting for dsh web URL.\nLogs:\n${serverLogs}`))
        }, 30_000)
        const onData = (chunk: Buffer) => {
          serverLogs += chunk.toString('utf8')
          const match = /https?:\/\/127\.0\.0\.1:\d+\S*/.exec(serverLogs)
          if (match) {
            clearTimeout(timer)
            res(match[0])
          }
        }
        webChild!.stdout?.on('data', onData)
        webChild!.stderr?.on('data', onData)
        webChild!.once('exit', (code) => {
          clearTimeout(timer)
          rej(new Error(`dsh web exited prematurely with code=${code}.\nLogs:\n${serverLogs}`))
        })
      })

      const origin = new URL(entryUrl).origin

      // 4. Authenticate via entry URL token cookie & verify HTML + combo client.js serving
      const authResp = await fetch(entryUrl, { redirect: 'manual' })
      expect([200, 302, 303]).toContain(authResp.status)
      const cookie = authResp.headers.get('set-cookie')?.split(';')[0] ?? ''
      expect(cookie.length).toBeGreaterThan(0)

      const htmlResp = await fetch(`${origin}/`, { headers: { cookie } })
      expect(htmlResp.status).toBe(200)
      const html = await htmlResp.text()
      expect(html).toContain('dsh-swarm/client.js')

      // Find standalone `plugins/??dsh-swarm/client.js&rev=...` entry in boot HTML
      const swarmBundleUrls = [...html.matchAll(/plugins\/\?\?dsh-swarm\/client\.js[^"'&\s<>]*(?:&(?:amp;)?rev=[a-f0-9]+)?/g)]
        .map(m => m[0].replace(/&amp;/g, '&'))
      expect(swarmBundleUrls.length).toBeGreaterThan(0)

      const clientBundleResp = await fetch(`${origin}/${swarmBundleUrls[0]}`, { headers: { cookie } })
      expect(clientBundleResp.status).toBe(200)
      const clientJs = await clientBundleResp.text()
      expect(clientJs).toContain('window.__ModuleLoader__.load')
      expect(clientJs).toContain('"dsh-swarm"')
      expect(clientJs).toContain('灵枢功能中心')
      expect(clientJs).not.toContain('蜂群协作')
      expect(clientJs).not.toContain('项目记忆')

      // Verify live /api/dsh-swarm/events SSE endpoint (unauthenticated rejected, authenticated streams initial frame!)
      const sseUnauth = await fetch(`${origin}/api/dsh-swarm/events?sessionId=e2e-swarm-showcase`)
      expect(sseUnauth.status).toBe(401)
      const sseAbort = new AbortController()
      const sseResp = await fetch(`${origin}/api/dsh-swarm/events?sessionId=e2e-swarm-showcase`, {
        headers: { cookie },
        signal: sseAbort.signal,
      })
      expect(sseResp.status).toBe(200)
      expect(sseResp.headers.get('content-type')).toContain('text/event-stream')
      const sseReader = sseResp.body?.getReader()
      let sseChunkText = ''
      if (sseReader) {
        const { value } = await sseReader.read()
        sseChunkText = new TextDecoder().decode(value ?? new Uint8Array())
      }
      sseAbort.abort()
      expect(sseChunkText.length).toBeGreaterThan(0)

      // Verify zero fatal startup errors in server logs
      expect(serverLogs).not.toMatch(/skipping profile bundle "dsh-swarm"/i)
      expect(serverLogs).not.toMatch(/ERR_MODULE_NOT_FOUND/i)

      // 5. Real Headless Browser E2E via Python Playwright + Microsoft Edge (when available)
      const browserEnv = detectBrowserEnvironment()
      if (browserEnv !== null) {
        const pyScriptPath = join(tempRoot, 'e2e_edge_driver.py')
        const darkShot = join(shotDir, 'e2e-swarm-dark.png')
        const lightShot = join(shotDir, 'e2e-swarm-light.png')
        const hiveDarkShot = join(shotDir, 'e2e-swarm-hive-dark.png')
        const boardLightShot = join(shotDir, 'e2e-swarm-board-light.png')
        const membersDarkShot = join(shotDir, 'e2e-swarm-members-dark.png')
        const membersMenuDarkShot = join(shotDir, 'e2e-swarm-members-menu-dark.png')
        const envDrawerDarkShot = join(shotDir, 'e2e-swarm-env-drawer-dark.png')
        const ptcShot = join(shotDir, 'e2e-swarm-ptc.png')
        const reportPath = join(tempRoot, 'browser-report.json')

        const pyScript = [
          'import json, sys',
          'from playwright.sync_api import sync_playwright',
          readFileSync(join(import.meta.dirname, 'fixtures/hot-center.py'), 'utf8'),
          '',
          'entry_url, browser_path, dark_shot, light_shot, hive_dark_shot, board_light_shot, members_dark_shot, members_menu_dark_shot, env_drawer_dark_shot, report_path = sys.argv[1:11]',
          'console_errors = []',
          'page_errors = []',
          'failed_requests = []',
          'modal_texts = []',
          '',
          'def dismiss_modals(page):',
          '    # Sequence on fresh ephemeral DSH_HOME:',
          '    # 1) "预览版说明" -> "继续"',
          '    # 2) "开始使用" -> "添加 API Key" -> "稍后配置"',
          '    page.wait_for_timeout(1200)',
          '    keywords = ["继续", "稍后配置", "添加 API Key", "稍后设置", "稍后", "Configure later"]',
          '    for _ in range(10):',
          '        clicked = False',
          '        for kw in keywords:',
          '            loc = page.get_by_role("button", name=kw).first',
          '            if loc.count() > 0 and loc.is_visible() and loc.is_enabled():',
          '                try:',
          '                    txt = (loc.inner_text() or "").strip()',
          '                    if txt not in modal_texts:',
          '                        modal_texts.append(txt)',
          '                    loc.click(timeout=3000)',
          '                    page.wait_for_timeout(900)',
          '                    clicked = True',
          '                    break',
          '                except Exception:',
          '                    pass',
          '        if not clicked:',
          '            for kw in ["继续", "稍后配置", "添加 API Key", "稍后"]:',
          '                loc = page.get_by_text(kw, exact=True).first',
          '                if loc.count() > 0 and loc.is_visible():',
          '                    try:',
          '                        loc.click(timeout=3000)',
          '                        page.wait_for_timeout(900)',
          '                        clicked = True',
          '                        break',
          '                    except Exception:',
          '                        pass',
          '        if not clicked:',
          '            break',
          '',
          'def set_theme(page, mode):',
          '    if mode == "dark":',
          '        page.evaluate("""() => {',
          '            document.body.setAttribute("data-ds-dark-theme", "true");',
          '            document.documentElement.style.colorScheme = "dark";',
          '        }""")',
          '    else:',
          '        page.evaluate("""() => {',
          '            document.body.removeAttribute("data-ds-dark-theme");',
          '            document.documentElement.style.colorScheme = "light";',
          '        }""")',
          '    page.wait_for_timeout(450)',
          '',
          'with sync_playwright() as p:',
          '    browser = p.chromium.launch(executable_path=browser_path, headless=True, args=["--no-sandbox", "--disable-gpu"])',
          '    context = browser.new_context(viewport={"width": 1440, "height": 900}, color_scheme="dark")',
          '    page = context.new_page()',
          '    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)',
          '    page.on("pageerror", lambda e: page_errors.append(str(e)))',
          '    page.on("response", lambda r: failed_requests.append(f"{r.status} {r.url}") if r.status >= 400 and "favicon" not in r.url else None)',
          '',
          '    page.goto(entry_url, wait_until="networkidle", timeout=30000)',
          '    page.wait_for_timeout(2000)',
          '    dismiss_modals(page)',
          '',
          '    # Open the seeded showcase session under workspace sidebar (do NOT re-run dismiss_modals or it clicks SwarmDock "继续"!)',
          '    seeded_opened = False',
          '    for candidate in ["Lingshu-swarm 全链路协作演示", "未命名"]:',
          '        loc = page.get_by_text(candidate).first',
          '        if loc.count() > 0 and loc.is_visible():',
          '            try:',
          '                loc.click(timeout=5000)',
          '                page.wait_for_timeout(1600)',
          '                seeded_opened = True',
          '                break',
          '            except Exception:',
          '                pass',
          '',
          '    # Verify live /dsh-swarm/getState RPC returns HTTP 200 ok=True inside authenticated browser context',
          '    rpc_probe = page.evaluate("""async () => {',
          '        const resp = await fetch("dsh-swarm/getState", {',
          '            method: "POST",',
          '            headers: { "content-type": "application/json" },',
          '            body: JSON.stringify({ type: "client-request", rpcId: "e2e-probe-1", method: "getState", payload: { sessionId: "e2e-swarm-showcase" } })',
          '        });',
          '        const text = await resp.text();',
          '        return { status: resp.status, body: text.slice(0, 300) };',
          '    }""")',
          '',
          '    # Open the dsh-swarm right-sidebar tab (may already be auto-opened by checkAutoOpen!)',
          '    tab_opened = False',
          '    panel_loc = page.locator(".sw-panel").first',
          '    if panel_loc.count() > 0 and panel_loc.is_visible():',
          '        tab_opened = True',
          '    else:',
          '        swarm_header_btn = page.locator(\'button[aria-label="蜂群协作"]\').first',
          '        if swarm_header_btn.count() > 0 and swarm_header_btn.is_visible():',
          '            swarm_header_btn.click(timeout=5000)',
          '            page.wait_for_timeout(1200)',
          '            tab_opened = True',
          '        else:',
          '            tab_text = page.get_by_text("蜂群协作").first',
          '            if tab_text.count() > 0 and tab_text.is_visible():',
          '                tab_text.click(force=True, timeout=5000)',
          '                page.wait_for_timeout(1200)',
          '                tab_opened = True',
          '',
          '    # Verify live /api/dsh-swarm/artifact route serves workspace PNG safely with nosniff',
          '    artifact_probe = page.evaluate("""async () => {',
          '        const resp = await fetch("api/dsh-swarm/artifact?sessionId=e2e-swarm-showcase&path=docs%2Fbefore.png");',
          '        return { status: resp.status, contentType: resp.headers.get("content-type"), nosniff: resp.headers.get("x-content-type-options") };',
          '    }""")',
          '',
          '    # Verify live /api/dsh-swarm/events SSE opens with HTTP 200 and emits initial snapshot frame',
          '    sse_probe = page.evaluate("""async () => {',
          '        return await new Promise((resolve) => {',
          '            const es = new EventSource("api/dsh-swarm/events?sessionId=e2e-swarm-showcase");',
          '            const timer = setTimeout(() => { es.close(); resolve({ ok: false, reason: "timeout" }); }, 4000);',
          '            es.addEventListener("telemetry", (ev) => { clearTimeout(timer); es.close(); resolve({ ok: true, data: String(ev.data).slice(0, 220) }); });',
          '            es.onmessage = (ev) => { clearTimeout(timer); es.close(); resolve({ ok: true, data: String(ev.data).slice(0, 220) }); };',
          '            es.onerror = () => { clearTimeout(timer); es.close(); resolve({ ok: false, reason: "error" }); };',
          '        });',
          '    }""")',
          '',
          '    body_text = page.locator("body").inner_text()',
          '    has_module_loader = page.evaluate("() => typeof window.__ModuleLoader__ !== \'undefined\'")',
          '    has_swarm_loaded = page.evaluate("() => document.documentElement.innerHTML.includes(\'dsh-swarm\')")',
          '    has_swarm_style = page.evaluate("() => Boolean(document.querySelector(\'style[data-plugin=\\"dsh-swarm\\"]\'))")',
          '',
          '    # 1. DARK theme overview capture (verify TriageInbox "Needs you" + closed EnvDrawer zero dialog)',
          '    set_theme(page, "dark")',
          '    triage_visible = page.locator("section.sw-triage").first.is_visible() if page.locator("section.sw-triage").count() > 0 else False',
          '    drawer_closed_before = (page.locator("aside.sw-drawer").count() == 0)',
          '    page.screenshot(path=dark_shot, full_page=False)',
          '',
          '    # Test preview, both transfer formats, and the manual fallback without touching the system clipboard.',
          '    brief = panel_loc.locator(".sw-brief").first',
          '    brief.get_by_role("button", name="AI 交接简报").click(timeout=5000)',
          '    preview = brief.get_by_label("交接内容")',
          '    assert "下一步" in preview.input_value() and "AI 交接简报" in preview.input_value()',
          '    assert brief.evaluate("el => el.scrollWidth <= el.clientWidth + 1")',
          '    panel_loc.locator(".sw-goal-card").first.screenshot(path=dark_shot.replace("-dark.png", "-brief.png"))',
          '    page.evaluate("""() => { Object.defineProperty(navigator, "clipboard", {configurable:true, value: { writeText: async text => {window.copiedBrief = text} }}) }""")',
          '    brief.get_by_role("button", name="复制给 AI").click()',
          '    assert page.evaluate("() => window.copiedBrief") == preview.input_value()',
          '    brief.get_by_role("button", name="JSON", exact=True).click()',
          '    brief.get_by_role("button", name="复制 JSON").click()',
          '    brief_json = json.loads(page.evaluate("() => window.copiedBrief"))',
          '    assert brief_json["v"] == 1 and brief_json["progress"]["total"] > 0',
          '    assert "sessionId" not in preview.input_value()',
          '    assert brief_json["lastNotebookCheck"]["check"]["count"] == 2',
          '    brief.get_by_role("button", name="记忆草稿", exact=True).click()',
          '    draft = brief.get_by_label("记忆草稿内容")',
          '    assert "项目记忆草稿" in draft.input_value() and "决策 #1" in draft.input_value()',
          '    assert brief.evaluate("el => el.scrollWidth <= el.clientWidth + 1")',
          '    brief.get_by_role("button", name="复制草稿").click()',
          '    assert page.evaluate("() => window.copiedBrief") == draft.input_value()',
          '    brief.get_by_text("草稿已复制，尚未写入笔记本").wait_for(timeout=3000)',
          '    panel_loc.locator(".sw-goal-card").first.screenshot(path=dark_shot.replace("-dark.png", "-memory.png"))',
          '    original = draft.input_value()',
          '    draft.fill("已审核的项目约束")',
          '    brief.get_by_role("button", name="复制草稿").click()',
          '    assert page.evaluate("() => window.copiedBrief") == "已审核的项目约束"',
          '    brief.get_by_role("button", name="恢复生成稿").click()',
          '    assert draft.input_value() == original',
          '    brief.get_by_role("button", name="JSON", exact=True).click()',
          '    page.evaluate("""() => { navigator.clipboard.writeText = async () => {throw Error("denied")}; document.execCommand = () => false }""")',
          '    brief.get_by_role("button", name="复制 JSON").click()',
          '    brief.get_by_text("请手动复制所选内容").wait_for(timeout=3000)',
          '    page.wait_for_function("() => { const el = document.querySelector(\'.sw-brief textarea\'); return el.selectionEnd === el.value.length && el.selectionStart === 0 }")',
          '    brief.get_by_role("button", name="Markdown").click()',
          '    brief.get_by_role("button", name="AI 交接简报").click()',
          '    assert preview.count() == 0',
          '',
          '    # 1b. Open "算力与环境" EnvDrawer, inspect 3 tabs, capture DARK shot, close on Escape',
          '    env_drawer_probe = {"closed_before": drawer_closed_before, "opened": False, "tab_count": 0, "closed_on_esc": False}',
          '    env_btn = page.locator(\'button[aria-label="打开算力与环境"]\').first',
          '    if env_btn.count() > 0 and env_btn.is_visible():',
          '        env_btn.click(timeout=5000)',
          '        page.wait_for_timeout(800)',
          '        drawer = page.locator(\'aside.sw-drawer[role="dialog"]\').first',
          '        if drawer.count() > 0 and drawer.is_visible():',
          '            env_drawer_probe["opened"] = True',
          '            env_drawer_probe["tab_count"] = drawer.locator(\'[role="tablist"] [role="tab"]\').count()',
          '            page.screenshot(path=env_drawer_dark_shot, full_page=False)',
          '            page.keyboard.press("Escape")',
          '            page.wait_for_timeout(300)',
          '            env_drawer_probe["closed_on_esc"] = (page.locator("aside.sw-drawer").count() == 0)',
          '',
          '    def click_tab(label):',
          '        loc = page.locator(f".sw-panel [role=tab]:has-text(\'{label}\')").first',
          '        if loc.count() > 0 and loc.is_visible():',
          '            loc.click(timeout=5000)',
          '            page.wait_for_timeout(700)',
          '            # Verify aria-selected updated',
          '            selected = page.locator(".sw-panel [role=tab][aria-selected=true]").first',
          '            sel_text = (selected.inner_text() or "").strip() if selected.count() > 0 else ""',
          '            if label in sel_text:',
          '                tabs_clicked.append(label)',
          '                return True',
          '        return False',
          '',
          '    # 2. Switch to Hive/DAG tab and capture DARK',
          '    tabs_clicked = []',
          '    click_tab("蜂巢图")',
          '    page.wait_for_timeout(400)',
          '    page.screenshot(path=hive_dark_shot, full_page=False)',
          '',
          '    # 3. Switch to Members tab and capture DARK (collapsed cards + open overflow menu + Escape close)',
          '    click_tab("成员与树")',
          '    page.screenshot(path=members_dark_shot, full_page=False)',
          '    menu_probe = {"opened": False, "closed_on_esc": False, "visible_menu_items": 0}',
          '    menu_btn = page.locator(".sw-member .sw-menu-trigger").first',
          '    if menu_btn.count() > 0 and menu_btn.is_visible():',
          '        menu_btn.click(timeout=5000)',
          '        page.wait_for_timeout(300)',
          '        open_menu = page.locator(".sw-member .sw-menu-popover:not([hidden])").first',
          '        if open_menu.count() > 0 and open_menu.is_visible():',
          '            menu_probe["opened"] = True',
          '            menu_probe["visible_menu_items"] = open_menu.locator("[role=menuitem]").count()',
          '            page.screenshot(path=members_menu_dark_shot, full_page=False)',
          '            page.keyboard.press("Escape")',
          '            page.wait_for_timeout(250)',
          '            menu_probe["closed_on_esc"] = (page.locator(".sw-member .sw-menu-popover:not([hidden])").count() == 0)',
          '',
          '    # 4. LIGHT theme overview capture',
          '    click_tab("总览")',
          '    set_theme(page, "light")',
          '    page.wait_for_timeout(400)',
          '    page.screenshot(path=light_shot, full_page=False)',
          '',
          '    # 5. LIGHT theme board tab capture (wait for filter bar "全部" and progressive #ui channel bar)',
          '    channels_visible = False',
          '    if click_tab("消息板"):',
          '        try:',
          '            page.get_by_text("在公共板插话", exact=False).first.wait_for(state="visible", timeout=3000)',
          '        except Exception:',
          '            pass',
          '        channels_loc = page.locator(".sw-channels").first',
          '        channels_visible = channels_loc.count() > 0 and channels_loc.is_visible()',
          '    page.wait_for_timeout(400)',
          '    page.screenshot(path=board_light_shot, full_page=False)',
          '',
          '    # The platform mounts its own launcher beside the legacy Handoff tab.',
          '    page.get_by_role("button", name="新标签页", exact=True).first.click(timeout=5000)',
          '    page.get_by_text("灵枢", exact=True).first.click(timeout=5000)',
          '    center = page.locator(".sw-center").first',
          '    catalog = center.get_by_role("searchbox", name="搜索灵枢功能")',
          '    catalog.wait_for(state="visible", timeout=5000)',
          '    assert center.evaluate("el => el.scrollWidth <= el.clientWidth + 1")',
          '    page.screenshot(path=light_shot.replace("-light.png", "-center.png"), animations="disabled")',
          '    exercise_hot_center(page, center, light_shot)',
          '    catalog.fill("/lingshu-memory")',
          '    assert center.locator("button.sw-center-card").count() == 1',
          '    center.locator("button.sw-center-card").first.click()',
          '    center.get_by_role("button", name="刷新状态（新版）").click(timeout=5000)',
          '    center.get_by_text("当前会话没有直接检索入口", exact=False).or_(center.get_by_text("会话尚未运行", exact=False)).or_(center.get_by_text("已接入只读检索", exact=False)).first.wait_for(timeout=5000)',
          '    book_btn = center.get_by_role("button", name="打开项目笔记本")',
          '    if sys.argv[12] == "book":',
          '        book_btn.wait_for(state="visible", timeout=5000)',
          '        page.screenshot(path=light_shot.replace("-light.png", "-notebook.png"), animations="disabled")',
          '        await_book = page.locator(".ln-book").first',
          '        book_btn.click()',
          '        await_book.wait_for(state="visible", timeout=5000)',
          '        page.locator("[data-dockkit-tab-title]").filter(has_text="灵枢").first.click(timeout=5000)',
          '        center.wait_for(state="visible", timeout=5000)',
          '    else:',
          '        assert book_btn.count() == 0',
          '    if not catalog.is_visible():',
          '        center.get_by_role("button", name="功能目录").click(timeout=5000)',
          '    catalog.wait_for(state="visible", timeout=5000)',
          '    catalog.fill("/lingshu-handoff")',
          '    center.locator("button.sw-center-card").first.click()',
          '    center.get_by_role("button", name="打开协作面板").click()',
          '    page.locator(".sw-panel").first.wait_for(state="visible", timeout=5000)',
          '    page.locator(".sw-header .sw-menu-trigger").first.click(timeout=3000)',
          '    page.get_by_text("灵枢功能中心", exact=True).first.click(timeout=5000)',
          '    center.wait_for(state="visible", timeout=5000)',
          '',
          '    # A new session should offer the packaged preset while keeping Standard selected initially.',
          '    page.get_by_text("新会话", exact=True).first.click(timeout=5000)',
          '    try:',
          '        # The startup dialog can appear after the session switch in an empty profile.',
          '        startup = page.get_by_role("button", name="添加 API Key").first',
          '        page.add_locator_handler(startup, lambda: page.keyboard.press("Escape"))',
          '        page.get_by_text("标准模式", exact=True).last.click(timeout=6000)',
          '        chosen = page.get_by_text("灵枢 · PTC", exact=True).last',
          '        chosen.wait_for(state="visible", timeout=5000)',
          '        page.screenshot(path=sys.argv[11].replace(".png", "-menu.png"), full_page=False, animations="disabled")',
          '        chosen.click(timeout=5000)',
          '        page.get_by_role("button", name="灵枢 · PTC").first.wait_for(timeout=5000)',
          '    finally:',
          '        page.screenshot(path=sys.argv[11], full_page=False)',
          '',
          '    browser.close()',
          '',
          'with open(report_path, "w", encoding="utf-8") as f:',
          '    json.dump({',
          '        "console_errors": console_errors,',
          '        "page_errors": page_errors,',
          '        "failed_requests": failed_requests,',
          '        "modal_texts": modal_texts,',
          '        "tabs_clicked": tabs_clicked,',
          '        "seeded_opened": seeded_opened,',
          '        "tab_opened": tab_opened,',
          '        "has_module_loader": has_module_loader,',
          '        "has_swarm_loaded": has_swarm_loaded,',
          '        "has_swarm_style": has_swarm_style,',
          '        "rpc_probe": rpc_probe,',
          '        "artifact_probe": artifact_probe,',
          '        "sse_probe": sse_probe,',
          '        "menu_probe": menu_probe,',
          '        "triage_visible": triage_visible,',
          '        "channels_visible": channels_visible,',
          '        "env_drawer_probe": env_drawer_probe,',
          '        "body_snippet": body_text[:1500],',
          '    }, f, ensure_ascii=False, indent=2)',
          '',
        ].join('\n')
        writeFileSync(pyScriptPath, pyScript, 'utf8')

        const pyRes = await runCmd(
          browserEnv.pythonExe,
          [pyScriptPath, entryUrl, browserEnv.browserPath, darkShot, lightShot, hiveDarkShot, boardLightShot, membersDarkShot, membersMenuDarkShot, envDrawerDarkShot, reportPath, ptcShot, process.env.DSH_SWARM_TEST_NOTEBOOK ? 'book' : 'none', samplePackage, cleanModule],
          { env: { ...process.env, PYTHONUTF8: '1' }, cwd: tempRoot, timeoutMs: 105_000 },
        )
        expect(pyRes.code, `Playwright Edge runner failed:\n${pyRes.stdout}\n${pyRes.stderr}`).toBe(0)

        const report = JSON.parse(readFileSync(reportPath, 'utf8')) as {
          console_errors: string[]
          page_errors: string[]
          failed_requests: string[]
          modal_texts: string[]
          tabs_clicked: string[]
          seeded_opened: boolean
          tab_opened: boolean
          has_module_loader: boolean
          has_swarm_loaded: boolean
          has_swarm_style: boolean
          rpc_probe: { status: number; body: string }
          artifact_probe: { status: number; contentType: string | null; nosniff: string | null }
          sse_probe: { ok: boolean; data?: string; reason?: string }
          menu_probe: { opened: boolean; closed_on_esc: boolean; visible_menu_items: number }
          triage_visible: boolean
          channels_visible: boolean
          env_drawer_probe: { closed_before: boolean; opened: boolean; tab_count: number; closed_on_esc: boolean }
          body_snippet: string
        }
        expect(report.channels_visible, 'Expected progressive .sw-channels bar to be visible when non-main channel post exists').toBe(true)
        expect(report.env_drawer_probe.closed_before, 'EnvDrawer must render 0 dialogs when closed').toBe(true)
        expect(report.env_drawer_probe.opened, `Expected EnvDrawer to open: ${JSON.stringify(report.env_drawer_probe)}`).toBe(true)
        expect(report.env_drawer_probe.tab_count).toBe(3)
        expect(report.env_drawer_probe.closed_on_esc, `Expected EnvDrawer to close on Escape: ${JSON.stringify(report.env_drawer_probe)}`).toBe(true)
        expect(report.triage_visible, 'Expected Needs You TriageInbox to be visible for blocked/unlanded showcase state').toBe(true)
        expect(existsSync(envDrawerDarkShot) && statSync(envDrawerDarkShot).size > 5_000).toBe(true)
        expect(report.menu_probe.opened, `Expected member overflow menu to open: ${JSON.stringify(report.menu_probe)}`).toBe(true)
        expect(report.menu_probe.visible_menu_items).toBeGreaterThanOrEqual(4)
        expect(report.menu_probe.closed_on_esc, `Expected member overflow menu to close on Escape: ${JSON.stringify(report.menu_probe)}`).toBe(true)
        expect(report.sse_probe.ok, `SSE probe failed: ${JSON.stringify(report.sse_probe)}`).toBe(true)
        expect(report.sse_probe.data ?? '').toContain('"v":1')

        expect(report.has_module_loader).toBe(true)
        expect(report.has_swarm_loaded).toBe(true)
        expect(report.has_swarm_style, 'Expected <style data-plugin="dsh-swarm"> to be mounted by DocumentStyles').toBe(true)
        expect(report.rpc_probe.status, `Expected POST /dsh-swarm/getState 200, got ${report.rpc_probe.status}: ${report.rpc_probe.body}`).toBe(200)
        expect(report.rpc_probe.body).toContain('"ok":true')
        expect(report.artifact_probe.status, `Expected GET /api/dsh-swarm/artifact 200, got ${report.artifact_probe.status}`).toBe(200)
        expect(report.artifact_probe.contentType).toBe('image/png')
        expect(report.artifact_probe.nosniff).toBe('nosniff')
        expect(report.seeded_opened, 'Expected seeded showcase session to open').toBe(true)
        expect(report.tab_opened, 'Expected 蜂群协作 right-sidebar tab to open').toBe(true)
        expect(report.failed_requests, `Failed HTTP requests:\n${report.failed_requests.join('\n')}`).toEqual([])
        expect(report.page_errors, `Uncaught page errors:\n${report.page_errors.join('\n')}`).toEqual([])
        expect(report.console_errors, `Console errors:\n${report.console_errors.join('\n')}`).toEqual([])
        expect(existsSync(darkShot) && statSync(darkShot).size > 5_000).toBe(true)
        expect(existsSync(lightShot) && statSync(lightShot).size > 5_000).toBe(true)
        expect(existsSync(ptcShot) && statSync(ptcShot).size > 5_000).toBe(true)

        // Emit structured diagnostics for live inspection
        console.log('[e2e-web] browser report:', JSON.stringify({
          seeded_opened: report.seeded_opened,
          tab_opened: report.tab_opened,
          tabs_clicked: report.tabs_clicked,
          modal_texts: report.modal_texts,
          has_swarm_style: report.has_swarm_style,
          darkShot,
          lightShot,
          hiveDarkShot,
          boardLightShot,
          membersDarkShot,
          membersMenuDarkShot,
          envDrawerDarkShot,
          ptcShot,
          menu_probe: report.menu_probe,
          triage_visible: report.triage_visible,
          channels_visible: report.channels_visible,
          env_drawer_probe: report.env_drawer_probe,
          body_snippet: report.body_snippet.slice(0, 500),
        }))
      } else {
        // Fallback: verify bundle executes in strict stubbed `window.__ModuleLoader__` context
        const vm = await import('node:vm')
        let loadedId = ''
        let exportedKeys: string[] = []
        const sandbox = {
          window: {
            __ModuleLoader__: {
              load(spec: { id: string; factory: (req: (name: string) => unknown) => { exports?: Record<string, unknown> } | unknown }) {
                loadedId = spec.id
                const fakeReact = {
                  Component: class {},
                  useEffect: () => {},
                  useMemo: (fn: () => unknown) => fn(),
                  useRef: (v: unknown) => ({ current: v }),
                  useState: (v: unknown) => [v, () => {}],
                  useSyncExternalStore: () => null,
                }
                const mod = spec.factory((n: string) => (n === 'react' ? fakeReact : {}))
                if (mod && typeof mod === 'object') {
                  const exportsObj = 'exports' in mod && mod.exports && typeof mod.exports === 'object'
                    ? (mod.exports as Record<string, unknown>)
                    : (mod as Record<string, unknown>)
                  exportedKeys = Object.keys(exportsObj)
                }
              },
            },
          },
          console,
          setTimeout,
          clearTimeout,
        }
        vm.runInNewContext(clientJs, sandbox)
        expect(loadedId).toBe('dsh-swarm')
        expect(exportedKeys).toContain('apply')
        expect(exportedKeys).toContain('inject')
      }

      // 6. Clean shutdown check: terminate server & ensure port/process exits cleanly
      const pid = webChild.pid
      killProcessTree(pid)
      webChild = undefined

      // Verify origin stops accepting connections shortly after shutdown
      let stillAlive = false
      try {
        await fetch(`${origin}/`, { signal: AbortSignal.timeout(800) })
        stillAlive = true
      } catch {
        stillAlive = false
      }
      expect(stillAlive).toBe(false)
    } finally {
      if (webChild?.pid) {
        killProcessTree(webChild.pid)
      }
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
    }
  }, 145_000)
})
