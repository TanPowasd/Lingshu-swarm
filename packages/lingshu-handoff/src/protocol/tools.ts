/**
 * Slim LLM tool parameter schemas and pure validation, mention/tag/screenshot parsing,
 * teamwork DAG, summary derivation, and worktree path helpers for `dsh-swarm`.
 *
 * @module dsh-swarm/protocol/tools
 */

import { z } from 'zod'
import {
  AUTO_BOOST_FAILURE_THRESHOLD,
  EMPTY_TOKEN_TOTALS,
  MEMBER_NAME_RE,
  RESERVED_MEMBER_NAMES,
  boardTagSchema,
  modelTierSchema,
  taskStatusSchema,
  workerRoleSchema,
  workspaceModeSchema,
  type AgentEnv,
  type AwaitingHumanState,
  type BoardMessage,
  type BoardTag,
  type ExternalAgentKind,
  type PlanTask,
  type RosterMember,
  type SwarmStateView,
  type SwarmSummaryView,
  type TokenTotals,
} from './types.js'

// ---------------------------------------------------------------------------
// Slim LLM Tool Parameter Contracts (Shared Single Source of Truth)
// Human-only escape valves (`rollbackLand`, `includeFiles`, `skipVerify`,
// `discardUnlanded`, `replaceAll`, `contextMode`, `provider`, `reasoningEffort`,
// `channel`) remain 100% intact on `/dsh-swarm` RPCs, `/handoff` slash commands,
// and internal kernel APIs while staying off the LLM's per-turn tool schema.
// ---------------------------------------------------------------------------

/** Crisp single-line LLM tool descriptions (behavioral rules live solely in `prompt.ts`). */
export const SWARM_TOOL_DESCRIPTIONS = Object.freeze({
  swarm: 'Manage plan and workers. brief shows next steps and evidence.',
  workerSwarm: 'Manage helpers. brief shows your tasks and evidence.',
  post_message: 'Post to board and wake @mentioned members.',
  read_board: 'Read board posts or roster status.',
  swarm_wait: 'Sleep at zero tokens until matching board post.',
})

export const swarmActionSchema = z.enum([
  'status',
  'brief',
  'models',
  'title',
  'plan',
  'add',
  'land',
  'model',
  'kill',
]).describe('Action')
export type SwarmAction = z.infer<typeof swarmActionSchema>

export const workerSwarmActionSchema = z.enum([
  'status',
  'brief',
  'models',
  'add',
  'land',
  'model',
  'kill',
]).describe('Action')
export type WorkerSwarmAction = z.infer<typeof workerSwarmActionSchema>

export const swarmPlanInputItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).optional(),
  owner: z.string().optional(),
  blockedBy: z.array(z.string()).optional(),
  ownedPaths: z.array(z.string()).optional(),
  acceptance: z.string().optional(),
  status: taskStatusSchema.optional(),
  attempts: z.number().int().nonnegative().optional(),
  boosted: z.boolean().optional(),
})
export type SwarmPlanInputItem = z.infer<typeof swarmPlanInputItemSchema>

export const swarmToolArgsSchema = z.object({
  action: swarmActionSchema,
  title: z.string().optional().describe('Handoff title'),
  planItems: z.array(swarmPlanInputItemSchema).optional().describe('Upsert by id. Title for new tasks'),
  name: z.string().optional().describe('Member name'),
  role: workerRoleSchema.optional().describe('Member role'),
  brief: z.string().optional().describe('Task brief'),
  workspace: workspaceModeSchema.optional().describe('tree or inherit'),
  ownedPaths: z.array(z.string()).optional().describe('Owned paths'),
  fork: z.string().optional().describe('Fork source'),
  tier: modelTierSchema.optional().describe('Model tier'),
  model: z.string().optional().describe('Model id or provider/model'),
  agent: z.string().min(1).max(64).optional().describe('Runner id (e.g. dsh, claude, codex, wsl:claude)'),
  n: z.number().int().min(1).max(16).optional().describe('Replica count'),
  tasks: z.array(z.string()).max(16).optional().describe('Shard targets'),
  reason: z.string().optional().describe('Kill reason'),
  force: z.boolean().optional().describe('Force kill unlanded WIP'),
})
export type SwarmToolArgs = z.infer<typeof swarmToolArgsSchema>

export const workerSwarmToolArgsSchema = swarmToolArgsSchema
  .omit({ title: true, planItems: true })
  .extend({ action: workerSwarmActionSchema })
export type WorkerSwarmToolArgs = z.infer<typeof workerSwarmToolArgsSchema>

export const postMessageArgsSchema = z.object({
  text: z.string().min(1).describe('Message text'),
  tag: boardTagSchema.optional().describe('Optional tag'),
  meta: z.record(z.string(), z.unknown()).optional().describe('Optional metadata'),
})
export type PostMessageArgs = z.infer<typeof postMessageArgsSchema>

export const readBoardArgsSchema = z.object({
  since: z.number().int().nonnegative().optional().describe('After seq'),
  limit: z.number().int().min(1).max(100).optional().describe('Max posts'),
  seqs: z.array(z.number().int().positive()).optional().describe('Exact seqs'),
  status: z.boolean().optional().describe('Roster summary'),
})
export type ReadBoardArgs = z.infer<typeof readBoardArgsSchema>

export const swarmWaitArgsSchema = z.object({
  since: z.number().int().nonnegative().optional().describe('Last seen seq'),
  mentions_only: z.boolean().optional().describe('Wake on @mentions only'),
})
export type SwarmWaitArgs = z.infer<typeof swarmWaitArgsSchema>

// ---------------------------------------------------------------------------
// Pure Validation & Parsing Helpers (Antigravity channels.mjs Semantics)
// ---------------------------------------------------------------------------

/** Validate a roster member name (lowercase a-z0-9 start, <=24 chars, not reserved or coordinator-*). */
export function isValidMemberName(name: string): boolean {
  if (!MEMBER_NAME_RE.test(name)) return false
  if (RESERVED_MEMBER_NAMES.has(name)) return false
  if (name.startsWith('coordinator-')) return false
  return true
}

export interface ParsedAgentRuntime {
  readonly id: string
  readonly kind: ExternalAgentKind
  readonly env: AgentEnv
  readonly acpServerId?: string
}

const ACP_SERVER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/

/**
 * Pure parser normalizing an `agent` runner spec (e.g. `'dsh'`, `'host:dsh'`, `'claude'`,
 * `'codex'`, `'gemini'`, `'opencode'`, `'acp:<id>'`, `'wsl:dsh'`, `'wsl:claude'`,
 * `'wsl:codex'`, `'wsl:gemini'`, `'wsl:opencode'`, `'wsl:acp:<id>'`).
 * Optional `'host:'` prefix explicitly pins the host environment without changing the canonical `id`.
 * Returns `{ id: 'dsh', kind: 'dsh', env: 'host' }` when omitted/empty, or `null` when invalid.
 */
export function parseAgentRuntimeSpec(raw?: string): ParsedAgentRuntime | null {
  if (raw === undefined) {
    return { id: 'dsh', kind: 'dsh', env: 'host' }
  }
  const trimmed = raw.trim().toLowerCase()
  if (trimmed.length === 0) {
    return { id: 'dsh', kind: 'dsh', env: 'host' }
  }
  if (trimmed.length > 64) return null

  let env: AgentEnv = 'host'
  let rest = trimmed
  if (rest.startsWith('wsl:')) {
    env = 'wsl'
    rest = rest.slice(4)
  } else if (rest.startsWith('host:')) {
    env = 'host'
    rest = rest.slice(5)
  }
  const prefix = env === 'wsl' ? 'wsl:' : ''

  if (rest === 'dsh') {
    return { id: `${prefix}dsh`, kind: 'dsh', env }
  }
  if (rest === 'claude' || rest === 'claude-code') {
    return { id: `${prefix}claude`, kind: 'claude', env }
  }
  if (rest === 'codex') {
    return { id: `${prefix}codex`, kind: 'codex', env }
  }
  if (rest === 'gemini' || rest === 'gemini-cli') {
    return { id: `${prefix}gemini`, kind: 'gemini', env }
  }
  if (rest === 'opencode') {
    return { id: `${prefix}opencode`, kind: 'opencode', env }
  }
  if (rest.startsWith('acp:')) {
    const serverId = rest.slice(4)
    if (!ACP_SERVER_ID_RE.test(serverId)) return null
    return { id: `${prefix}acp:${serverId}`, kind: 'acp', env, acpServerId: serverId }
  }
  return null
}

/**
 * Extract unique lowercase `@mentions` with strict identifier boundaries:
 * - Rejects email/handle substrings like `foo@bar.com` or `a_b@c` (preceded by ASCII `[A-Za-z0-9._-]`).
 * - Supports CJK/Unicode text directly adjacent to `@name` (e.g. `请@verifier检查`).
 * - Rejects domain tails like `@example.com` while preserving sentence punctuation like `ask @verifier.`.
 */
const MENTION_RE = /(?:^|(?<![A-Za-z0-9._-]))@([a-z0-9][a-z0-9_-]{0,23})(?![A-Za-z0-9_-]|\.[A-Za-z])/gi

export function parseMentions(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  MENTION_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = MENTION_RE.exec(text)) !== null) {
    const target = match[1].toLowerCase()
    if (!seen.has(target)) {
      seen.add(target)
      out.push(target)
    }
  }
  return out
}

/**
 * Check whether `memberName` is addressed by `mention`:
 * - Exact match (`verifier` === `verifier`)
 * - Broadcast (`mention === 'all'`)
 * - Numbered sharded group prefix (`worker-1`, `worker-12` match `worker`, NOT `worker-alpha` or `workers-1`).
 */
export function memberMatchesMention(memberName: string, mention: string): boolean {
  const name = memberName.toLowerCase()
  const target = mention.toLowerCase()
  if (target === 'all' || target === name) return true
  if (name.startsWith(`${target}-`)) {
    const suffix = name.slice(target.length + 1)
    return /^\d+$/.test(suffix)
  }
  return false
}

/** Determine whether a board post should wake a non-killed member. */
export function shouldWakeMember(
  member: Pick<RosterMember, 'name' | 'state' | 'wakeMode' | 'waitSince'>,
  msg: Pick<BoardMessage, 'seq' | 'author' | 'mentions'>,
): boolean {
  if (member.state === 'killed') return false
  if (msg.author.toLowerCase() === member.name.toLowerCase()) return false
  if (msg.seq <= (member.waitSince ?? 0)) return false
  if (member.wakeMode === 'all') return true
  return msg.mentions.some(m => memberMatchesMention(member.name, m))
}

/**
 * Infer a board tag from the leading `[tag]` token (optionally preceded by `@mentions` and whitespace).
 * Examples:
 * - `@coordinator [done] finished` -> `'done'`
 * - `[checkpoint] server running` -> `'checkpoint'`
 * - `@worker-1 [blocked] missing fixture` -> `'blocked'`
 * - `[stall] all workers asleep` -> `'stall'`
 */
const LEADING_TAG_RE = /^\s*(?:@[a-z0-9][a-z0-9_-]{0,23}[\s,;:]*)+\[(done|checkpoint|blocked|stall|claim|decision)\]|^\s*\[(done|checkpoint|blocked|stall|claim|decision)\]/i

export function parseBoardTag(text: string): BoardTag {
  const m = LEADING_TAG_RE.exec(text)
  const raw = (m?.[1] ?? m?.[2])?.toLowerCase()
  switch (raw) {
    case 'done':
    case 'checkpoint':
    case 'blocked':
    case 'stall':
    case 'claim':
    case 'decision':
      return raw
    default:
      return 'note'
  }
}

/**
 * Extract verified Windows (`F:\dir\a.png`, `f:/dir/a.webp`) and POSIX (`/abs/a.png`, `./rel/a.jpg`)
 * `Screenshot:` paths from a board message.
 */
const SCREENSHOT_RE = /(?:^|[\s(\["'`])Screenshot:\s*((?:[A-Za-z]:[\\/]|\/|\.\.?[\\/])[^\s"'`<>|]+?\.(?:png|jpe?g|webp|svg))(?=$|[\s,;:)\]"'`])/gim

export function extractScreenshots(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  SCREENSHOT_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = SCREENSHOT_RE.exec(text)) !== null) {
    const p = match[1]
    if (!seen.has(p)) {
      seen.add(p)
      out.push(p)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Pure Teamwork, Summary & Worktree Warning Helpers
// ---------------------------------------------------------------------------

/** Return true when all `blockedBy` task dependencies are `'done'` (or none declared). */
export function isTaskReady(
  task: Pick<PlanTask, 'blockedBy'>,
  plan: readonly Pick<PlanTask, 'id' | 'status'>[],
): boolean {
  if (!task.blockedBy || task.blockedBy.length === 0) return true
  const statusById = new Map(plan.map(t => [t.id, t.status]))
  return task.blockedBy.every(depId => statusById.get(depId) === 'done')
}

/** Return true once a task has reached the failure threshold (`attempts >= 2`) or is explicitly boosted. */
export function shouldAutoBoostTask(task: Pick<PlanTask, 'attempts' | 'boosted'>): boolean {
  return task.boosted === true || task.attempts >= AUTO_BOOST_FAILURE_THRESHOLD
}

/**
 * Purely increment a task's failure `attempts` counter and set `boosted: true` when
 * `attempts >= AUTO_BOOST_FAILURE_THRESHOLD` (`2`). Returns a new immutable plan array.
 */
export function applyTaskFailureAttempt(
  plan: readonly PlanTask[],
  taskId: string,
  now = Date.now(),
): { readonly plan: PlanTask[]; readonly task: PlanTask | undefined; readonly shouldEscalateBoost: boolean } {
  let updatedTask: PlanTask | undefined
  let shouldEscalateBoost = false
  const nextPlan = plan.map((item) => {
    if (item.id !== taskId) return item
    const nextAttempts = item.attempts + 1
    const nextBoosted = item.boosted === true || nextAttempts >= AUTO_BOOST_FAILURE_THRESHOLD
    shouldEscalateBoost = nextBoosted
    updatedTask = {
      ...item,
      attempts: nextAttempts,
      boosted: nextBoosted,
      updatedAt: now,
    }
    return updatedTask
  })
  return { plan: nextPlan, task: updatedTask, shouldEscalateBoost }
}

/**
 * Purely merge Teamwork plan items by `id` (default incremental upsert) or replace the whole list
 * when `replaceAll === true`. Preserves existing order for updated tasks and appends new tasks.
 */
export function mergePlanTasks(
  existing: readonly PlanTask[],
  incoming: readonly PlanTask[],
  replaceAll = false,
): PlanTask[] {
  if (replaceAll) {
    return incoming.map(item => ({ ...item }))
  }
  const byId = new Map<string, PlanTask>()
  const order: string[] = []
  for (const prev of existing) {
    byId.set(prev.id, prev)
    order.push(prev.id)
  }
  for (const next of incoming) {
    if (!byId.has(next.id)) order.push(next.id)
    byId.set(next.id, next)
  }
  return order.map(id => byId.get(id)!).filter(Boolean)
}

/** Derive the lightweight ~200B `SwarmSummaryView` from a full `SwarmStateView` + optional live overlays. */
export function computeSwarmSummaryView(
  state: SwarmStateView,
  overrides?: {
    readonly awaitingHuman?: AwaitingHumanState | null
    readonly tokenTotals?: TokenTotals
    readonly budgetPct?: number
  },
): SwarmSummaryView {
  let activeCount = 0
  let waitingCount = 0
  const unlanded = new Set<string>()
  for (const m of state.members) {
    if (m.state === 'killed') continue
    if (m.state === 'working') activeCount += 1
    else if (m.state === 'waiting') waitingCount += 1
    if (m.role !== 'coordinator' && m.workspaceMode === 'tree' && m.landed !== true) {
      unlanded.add(m.treeOwner ?? m.name)
    }
  }
  let blockedCount = 0
  let doneTasks = 0
  for (const t of state.plan) {
    if (t.status === 'blocked') blockedCount += 1
    if (t.status === 'done') doneTasks += 1
  }
  const awaitingHuman = overrides?.awaitingHuman !== undefined
    ? overrides.awaitingHuman
    : (state.awaitingHuman ?? null)
  const tokenTotals = overrides?.tokenTotals ?? state.metrics.tokenUsage ?? { ...EMPTY_TOKEN_TOTALS }
  const budgetPct = overrides?.budgetPct ?? state.metrics.budgetPct ?? 0

  return {
    handoffId: state.handoffId,
    status: state.status,
    mode: state.mode,
    title: state.title,
    activeCount,
    waitingCount,
    blockedCount,
    unlandedCount: unlanded.size,
    doneTasks,
    totalTasks: state.plan.length,
    awaitingHuman,
    tokenTotals,
    budgetPct,
    updatedAt: state.updatedAt,
  }
}

const BUILD_ARTIFACT_SEGMENT_RE = /^(?:dist|build|out|coverage|node_modules|\.vite|\.vite-temp|\.turbo|\.next|\.nuxt|\.cache|\.parcel-cache|__pycache__|\.pytest_cache|target)$/i
const BUILD_ARTIFACT_FILE_RE = /(?:\.tsbuildinfo|\.log|\.tmp|\.swp|\.bak|\.map|\.pyc|\.pyo|\.DS_Store|Thumbs\.db)$/i

/** Pure heuristic flagging suspected build/cache artifacts for `LandPreviewFile.buildArtifactWarning`. */
export function isBuildArtifactPath(relPosixPath: string): boolean {
  const norm = relPosixPath.replace(/\\/g, '/').replace(/^\.\//, '').trim()
  if (!norm) return false
  const parts = norm.split('/').filter(Boolean)
  for (const seg of parts.slice(0, -1)) {
    if (BUILD_ARTIFACT_SEGMENT_RE.test(seg)) return true
  }
  const last = parts[parts.length - 1] ?? ''
  if (BUILD_ARTIFACT_SEGMENT_RE.test(last)) return true
  return BUILD_ARTIFACT_FILE_RE.test(last)
}

function normalizePosixPrefix(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '')
    .trim()
}

/**
 * Pure lexical check for `LandPreviewFile.ownedPathWarning`.
 * Returns `false` when `ownedPaths` is empty/undefined (no restriction declared).
 * Supports exact file paths, directory prefixes (`src/ui`), and trailing `/**` or `/*` globs.
 */
export function isPathOutsideOwnedPaths(
  relPosixPath: string,
  ownedPaths?: readonly string[],
): boolean {
  if (!ownedPaths || ownedPaths.length === 0) return false
  const target = normalizePosixPrefix(relPosixPath)
  if (!target) return false

  for (const rawOwner of ownedPaths) {
    const cleaned = normalizePosixPrefix(rawOwner.replace(/\/\*+$/, ''))
    if (!cleaned || cleaned === '.' || cleaned === '*') return false
    if (target === cleaned || target.startsWith(`${cleaned}/`)) {
      return false
    }
  }
  return true
}
