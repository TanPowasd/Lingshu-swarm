/**
 * Exactly 4 scoped `host: 'independent'` tools (`swarm`, `post_message`, `read_board`, `swarm_wait`)
 * mounted ONLY on active `/handoff` coordinator & worker `agent.ctx` scopes.
 *
 * @module dsh-swarm/adapter/tool-adapter
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import {
  DEFAULT_CHANNEL,
  SWARM_TOOL_DESCRIPTIONS,
  memberMatchesMention,
  swarmActionSchema,
  workerSwarmActionSchema,
  type BoardTag,
  type MemberRole,
} from '../protocol/index.js'
import {
  compileArchitectureLessonsSection,
  executeSwarmToolAction,
  finalizeSuccessfulLand,
  formatRosterText,
  type SwarmExecuteArgs,
  type SwarmToolsDeps,
} from './tool-handlers.js'

export { compileArchitectureLessonsSection, finalizeSuccessfulLand, type SwarmToolsDeps }

const SHARED_SWARM_PARAM_PROPS = {
  name: { type: 'string', description: 'Member name' },
  role: { type: 'string', enum: ['worker', 'verifier', 'critic'], description: 'Member role' },
  brief: { type: 'string', description: 'Task brief' },
  workspace: { type: 'string', enum: ['tree', 'inherit'], description: 'tree or inherit' },
  ownedPaths: { type: 'array', items: { type: 'string' }, description: 'Owned paths' },
  fork: { type: 'string', description: 'Fork source' },
  tier: { type: 'string', enum: ['default', 'boost'], description: 'Model tier' },
  model: { type: 'string', description: 'Model id or provider/model' },
  agent: { type: 'string', description: 'Runner id (e.g. dsh, claude, codex, wsl:claude)' },
  n: { type: 'integer', description: 'Replica count' },
  tasks: { type: 'array', items: { type: 'string' }, description: 'Shard targets' },
  reason: { type: 'string', description: 'Kill reason' },
  force: { type: 'boolean', description: 'Force kill unlanded WIP' },
} as const

/**
 * Register the 4 scoped `dsh-swarm` tools onto `targetCtx` (coordinator or worker).
 * Returns a synchronous disposer that removes all 4 tools when the handoff/worker ends.
 */
export function registerSwarmTools(
  targetCtx: Context,
  rootAgent: Agent,
  callerName: string,
  callerRole: MemberRole,
  deps: SwarmToolsDeps,
): () => void {
  const lowerCaller = callerName.toLowerCase()
  const isCoordinator = callerRole === 'coordinator'

  const executeSwarm = async (args: SwarmExecuteArgs, exec: ToolRunContext): Promise<JsonValue> =>
    executeSwarmToolAction({
      targetCtx,
      rootAgent,
      lowerCaller,
      callerRole,
      isCoordinator,
      deps,
      args,
      exec,
    })

  const disposeSwarm = isCoordinator
    ? targetCtx.tools.register(defineTool({
        name: 'swarm',
        host: 'independent',
        description: SWARM_TOOL_DESCRIPTIONS.swarm,
        parameters: {
          action: {
            type: 'string',
            required: true,
            enum: swarmActionSchema.options,
            description: 'Action',
          },
          title: { type: 'string', description: 'Handoff title' },
          planItems: {
            type: 'array',
            description: 'Upsert by id. Title for new tasks',
            items: {
              type: 'object',
              additionalProperties: true,
              properties: {
                id: { type: 'string', required: true },
                title: { type: 'string' },
                owner: { type: 'string' },
                blockedBy: { type: 'array', items: { type: 'string' } },
                ownedPaths: { type: 'array', items: { type: 'string' } },
                acceptance: { type: 'string' },
                status: { type: 'string', enum: ['pending', 'in_progress', 'verifying', 'done', 'blocked'] },
                attempts: { type: 'integer' },
                boosted: { type: 'boolean' },
              },
            },
          },
          ...SHARED_SWARM_PARAM_PROPS,
        },
        output: {
          schema: { type: 'json' },
          render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
        },
        isConcurrencySafe: args => args.action === 'status' || args.action === 'models' || args.action === 'brief',
        execute: executeSwarm,
      }))
    : targetCtx.tools.register(defineTool({
        name: 'swarm',
        host: 'independent',
        description: SWARM_TOOL_DESCRIPTIONS.workerSwarm,
        parameters: {
          action: {
            type: 'string',
            required: true,
            enum: workerSwarmActionSchema.options,
            description: 'Action',
          },
          ...SHARED_SWARM_PARAM_PROPS,
        },
        output: {
          schema: { type: 'json' },
          render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
        },
        isConcurrencySafe: args => args.action === 'status' || args.action === 'models' || args.action === 'brief',
        execute: executeSwarm,
      }))

  const disposePost = targetCtx.tools.register(defineTool({
    name: 'post_message',
    host: 'independent',
    description: SWARM_TOOL_DESCRIPTIONS.post_message,
    parameters: {
      text: { type: 'string', required: true, description: 'Message text' },
      tag: {
        type: 'string',
        enum: ['note', 'done', 'checkpoint', 'blocked', 'stall', 'claim', 'decision'],
        description: 'Optional tag',
      },
      meta: { type: 'object', additionalProperties: true, description: 'Optional metadata' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          seq: { type: 'integer' },
          tag: { type: 'string' },
          woke: { type: 'array', items: { type: 'string' } },
          blockedClose: { type: 'boolean' },
          unlandedMembers: { type: 'array', items: { type: 'string' } },
          warning: { type: 'string' },
          architectureLessons: { type: 'string' },
        },
      },
      render: (_args, value) => {
        if (value.blockedClose === true && typeof value.warning === 'string') {
          return [{ type: 'text', text: `⚠️ 收尾被拦截（#${String(value.seq)}）：${value.warning}` }]
        }
        const wokeText = Array.isArray(value.woke) && value.woke.length > 0
          ? `，已唤醒：${value.woke.map(w => `@${String(w)}`).join(', ')}`
          : ''
        const lessonsText = typeof value.architectureLessons === 'string' && value.architectureLessons.length > 0
          ? `\n\n${value.architectureLessons}`
          : ''
        return [{
          type: 'text',
          text: `已发布到公共板 #${String(value.seq)} [${String(value.tag)}]${wokeText}${lessonsText}`,
        }]
      },
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const res = await deps.board.postMessage(rootAgent, {
        author: lowerCaller,
        authorRole: callerRole,
        text: args.text,
        tag: args.tag as BoardTag | undefined,
        channel: DEFAULT_CHANNEL,
        meta: args.meta as Record<string, unknown> | undefined,
      })

      if (res.blockedClose === true) {
        return {
          seq: res.record.seq,
          tag: res.record.tag,
          woke: res.woke,
          blockedClose: true,
          ...(res.unlandedMembers !== undefined ? { unlandedMembers: [...res.unlandedMembers] } : {}),
          ...(res.warning !== undefined ? { warning: res.warning } : {}),
        }
      }

      let architectureLessons: string | undefined
      if (isCoordinator && res.record.tag === 'done' && res.record.mentions.length === 0) {
        const latest = deps.store.getState(rootAgent.session)
        if (latest !== null) {
          const allPosts = await deps.store.readAllBoardPosts(rootAgent.session, latest.handoffId)
          architectureLessons = compileArchitectureLessonsSection(latest, allPosts)
        }
      }

      return {
        seq: res.record.seq,
        tag: res.record.tag,
        woke: res.woke,
        ...(architectureLessons !== undefined ? { architectureLessons } : {}),
      }
    },
  }))

  const disposeRead = targetCtx.tools.register(defineTool({
    name: 'read_board',
    host: 'independent',
    description: SWARM_TOOL_DESCRIPTIONS.read_board,
    parameters: {
      since: { type: 'integer', description: 'After seq' },
      limit: { type: 'integer', description: 'Max posts' },
      seqs: { type: 'array', items: { type: 'integer' }, description: 'Exact seqs' },
      status: { type: 'boolean', description: 'Roster summary' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const state = deps.store.getState(rootAgent.session)
      if (state === null) {
        throw new Error('dsh-swarm: 当前会话没有活跃的 /handoff 协作')
      }

      if (args.status === true) {
        return {
          headSeq: state.boardHeadSeq,
          status: state.status,
          summary: formatRosterText(state.members, state.plan, state.boardHeadSeq),
        } as unknown as JsonValue
      }

      const cap = Math.max(1, Math.min(args.limit ?? 20, 100))
      const effectiveSince = typeof args.since === 'number' && Number.isFinite(args.since)
        ? Math.max(0, Math.trunc(args.since))
        : null

      const isTargetedSeqs = Array.isArray(args.seqs) && args.seqs.length > 0
      const floor = state.truncatedBeforeSeq
      const inWindow = state.board && (!floor || (isTargetedSeqs
        ? args.seqs!.every(n => n >= floor)
        : effectiveSince === null ? cap <= state.board.length : effectiveSince >= floor - 1))
      const all = inWindow ? state.board : await deps.store.readAllBoardPosts(rootAgent.session, state.handoffId)
      let posts = all
      let hasMore = false
      if (isTargetedSeqs) {
        const wanted = new Set(args.seqs!)
        posts = all.filter(p => wanted.has(p.seq))
      } else if (effectiveSince !== null) {
        const matching = all.filter(p => p.seq > effectiveSince)
        hasMore = matching.length > cap
        posts = matching.slice(0, cap)
      } else {
        hasMore = all.length > cap || (!!inWindow && floor > 0)
        posts = all.slice(-cap)
      }

      if (exec.agent !== undefined && !isTargetedSeqs) {
        const cursor = deps.board.getDeliveredCursor?.(exec.agent.id) ?? 0
        const target = posts.at(-1)?.seq ?? Math.min(effectiveSince ?? 0, state.boardHeadSeq)
        const skippedThrough = posts.length ? posts[0].seq - 1 : target
        const unknownGap = inWindow && cursor < floor - 1
        const skippedMention = all.some(p => p.seq > cursor && p.seq <= skippedThrough
          && p.author !== lowerCaller && p.mentions.some(name => memberMatchesMention(lowerCaller, name)))
        if (target > cursor && !unknownGap && !skippedMention) {
          deps.board.recordDeliveredSeq(exec.agent.id, target)
        }
      }

      const mappedPosts = posts.map(p => ({
        seq: p.seq,
        author: p.author,
        tag: p.tag,
        text: p.text,
        mentions: p.mentions,
        screenshots: p.screenshots,
      }))
      const nextSince = isTargetedSeqs
        ? state.boardHeadSeq
        : (hasMore && posts.length > 0 ? posts[posts.length - 1].seq : state.boardHeadSeq)

      return {
        head: state.boardHeadSeq,
        headSeq: state.boardHeadSeq,
        since: effectiveSince,
        nextSince,
        count: mappedPosts.length,
        hasMore,
        posts: mappedPosts,
      } as unknown as JsonValue
    },
  }))

  const disposeWait = targetCtx.tools.register(defineTool({
    name: 'swarm_wait',
    host: 'independent',
    description: SWARM_TOOL_DESCRIPTIONS.swarm_wait,
    parameters: {
      since: { type: 'integer', description: 'Last seen seq' },
      mentions_only: { type: 'boolean', description: 'Wake on @mentions only' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          wokeImmediately: { type: 'boolean' },
          headSeq: { type: 'integer' },
          posts: { type: 'array' },
        },
      },
      render: (args, value) => {
        if (!value.wokeImmediately) {
          const sinceLabel = args.since !== undefined ? `since=#${String(args.since)}` : 'auto-cursor'
          return [{ type: 'text', text: `DONE: 已进入零成本休眠等待（${sinceLabel}），有新消息时将自动唤醒。` }]
        }
        return [{
          type: 'text',
          text: `发现未读新消息（当前 head=#${String(value.headSeq)}），未进入休眠：\n${JSON.stringify(value.posts)}`,
        }]
      },
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new Error('dsh-swarm: swarm_wait 需要活跃的 Agent 上下文')
      }
      const res = await deps.board.swarmWait(
        rootAgent,
        exec.agent,
        lowerCaller,
        args.since,
        args.mentions_only ?? true,
        exec,
      )
      return {
        wokeImmediately: res.wokeImmediately,
        headSeq: res.headSeq,
        posts: res.posts.map(p => ({
          seq: p.seq,
          author: p.author,
          tag: p.tag,
          text: p.text,
        })),
      }
    },
  }))

  return () => {
    disposeWait()
    disposeRead()
    disposePost()
    disposeSwarm()
  }
}
