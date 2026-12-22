/**
 * Swarm tool execution handlers, `LLMnotBook` architecture lesson compiler, and transactional
 * land finalization shared across LLM tools, `/handoff` slash commands, and `/dsh-swarm` RPCs.
 *
 * @module dsh-swarm/adapter/tool-handlers
 */

import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { listAvailableModels, type SwarmSessionManager } from '../modules/orchestrator/index.js'
import { verifyAndLand } from '../modules/shadow-verify/index.js'
import type { SwarmBoardRuntime, SwarmStore } from '../modules/store-board/index.js'
import type { LiveTelemetryHub } from '../modules/telemetry-sse/index.js'
import type { SwarmWorktreeManager } from '../modules/workspace/index.js'
import {
  DEFAULT_CHANNEL,
  isTaskReady,
  isValidMemberName,
  mergePlanTasks,
  parseAgentRuntimeSpec,
  type AgentRuntimeInfo,
  type DshSwarmConfig,
  type LandResult,
  type MemberRole,
  type ModelTier,
  type PlanTask,
  type TaskStatus,
  type WorkerContextMode,
  type WorkerRole,
  type WorkspaceMode,
} from '../protocol/index.js'
import {
  compileArchitectureLessonsSection,
  finalizeSuccessfulLand,
  formatRosterText,
} from './tool-lessons.js'

export interface SwarmToolsDeps {
  readonly store: SwarmStore
  readonly sessions: SwarmSessionManager
  readonly worktrees: SwarmWorktreeManager
  readonly board: SwarmBoardRuntime
  readonly getConfig: () => DshSwarmConfig
  readonly telemetry?: LiveTelemetryHub
  readonly getAvailableAgents?: () => readonly AgentRuntimeInfo[] | undefined
}

export interface PlanTaskInput {
  id: string
  title: string
  owner?: string
  blockedBy?: string[]
  ownedPaths?: string[]
  acceptance?: string
  status?: TaskStatus
  attempts?: number
  boosted?: boolean
}

export interface SwarmExecuteArgs {
  action: string
  title?: string
  planItems?: readonly PlanTaskInput[]
  name?: string
  role?: string
  brief?: string
  workspace?: string
  ownedPaths?: readonly string[]
  fork?: string
  tier?: string
  model?: string
  agent?: string
  n?: number
  tasks?: readonly string[]
  reason?: string
  force?: boolean
}

export { compileArchitectureLessonsSection, finalizeSuccessfulLand, formatRosterText }

/** Execute the scoped `swarm` LLM tool across all 8 coordinator / 6 worker actions. */
export async function executeSwarmToolAction(params: {
  readonly targetCtx: Context
  readonly rootAgent: Agent
  readonly lowerCaller: string
  readonly callerRole: MemberRole
  readonly isCoordinator: boolean
  readonly deps: SwarmToolsDeps
  readonly args: SwarmExecuteArgs
  readonly exec: ToolRunContext
}): Promise<JsonValue> {
  const { targetCtx, rootAgent, lowerCaller, callerRole, isCoordinator, deps, args, exec } = params
  const state = deps.store.getState(rootAgent.session)
  if (state === null) {
    throw new Error('dsh-swarm: 当前会话没有活跃的 /handoff 协作')
  }
  const rootCwd = rootAgent.session.header.cwd ?? process.cwd()

  switch (args.action) {
    case 'status': {
      return {
        handoffId: state.handoffId,
        status: state.status,
        mode: state.mode,
        title: state.title,
        boardHeadSeq: state.boardHeadSeq,
        summary: formatRosterText(state.members, state.plan, state.boardHeadSeq),
      } as unknown as JsonValue
    }

    case 'models': {
      const catalog = await listAvailableModels(targetCtx)
      const cfg = deps.getConfig()
      return {
        boostConfig: {
          workerProvider: cfg.workerProvider ?? null,
          workerModel: cfg.workerModel ?? null,
          workerReasoningEffort: cfg.workerReasoningEffort ?? null,
          boostProvider: cfg.boostProvider ?? null,
          boostModel: cfg.boostModel ?? null,
          boostReasoningEffort: cfg.boostReasoningEffort ?? null,
        },
        models: catalog.slice(0, 30),
      } as unknown as JsonValue
    }

    case 'title': {
      if (!isCoordinator) {
        throw new Error('dsh-swarm: 仅协调者可设置协作标题')
      }
      const title = (args.title ?? '').trim()
      if (!title) throw new Error('dsh-swarm: title 不能为空')
      deps.store.updateStatus(rootAgent.session, state.handoffId, state.status, { title })
      return { ok: true, title } as unknown as JsonValue
    }

    case 'plan': {
      if (!isCoordinator) {
        throw new Error('dsh-swarm: 仅协调者可更新 Teamwork 任务清单')
      }
      const rawItems = (args.planItems ?? []) as readonly PlanTaskInput[]
      if (rawItems.length === 0) {
        throw new Error('dsh-swarm: planItems 不能为空')
      }
      const now = Date.now()
      const prevMap = new Map(state.plan.map(t => [t.id, t]))
      const incomingTasks: PlanTask[] = rawItems.map((item) => {
        const prev = prevMap.get(item.id)
        const status: TaskStatus = item.status ?? prev?.status ?? 'pending'
        const attempts = item.attempts ?? prev?.attempts ?? 0
        const boosted = item.boosted ?? prev?.boosted ?? (attempts >= 2 ? true : undefined)
        return {
          id: item.id,
          title: item.title,
          ...(item.owner !== undefined ? { owner: item.owner.toLowerCase() } : prev?.owner ? { owner: prev.owner } : {}),
          ...(item.blockedBy !== undefined ? { blockedBy: item.blockedBy } : prev?.blockedBy ? { blockedBy: prev.blockedBy } : {}),
          ...(item.ownedPaths !== undefined ? { ownedPaths: item.ownedPaths } : prev?.ownedPaths ? { ownedPaths: prev.ownedPaths } : {}),
          ...(item.acceptance !== undefined ? { acceptance: item.acceptance } : prev?.acceptance ? { acceptance: prev.acceptance } : {}),
          status,
          attempts,
          ...(boosted !== undefined ? { boosted } : {}),
          updatedAt: now,
        }
      })
      deps.store.upsertPlan(rootAgent.session, state.handoffId, incomingTasks, false, now)
      const nextPlan = deps.store.getState(rootAgent.session)?.plan ?? mergePlanTasks(state.plan, incomingTasks, false)

      for (const t of incomingTasks) {
        const prev = prevMap.get(t.id)
        if (t.status === 'blocked' && prev?.status !== 'blocked' && t.owner) {
          try {
            await deps.sessions.recordFailureAndEscalateIfNeeded(rootAgent, t.owner, { taskId: t.id })
          } catch {
            // Non-fatal auto-boost check
          }
        }
      }
      deps.board.touchActivity(rootAgent.id)
      return { ok: true, count: nextPlan.length, plan: nextPlan } as unknown as JsonValue
    }

    case 'add': {
      const baseName = (args.name ?? '').trim().toLowerCase()
      const brief = (args.brief ?? '').trim()
      if (!baseName) throw new Error('dsh-swarm: add 需要提供 name')
      if (!brief) throw new Error('dsh-swarm: add 需要提供 brief')
      if (args.n !== undefined && (!Number.isInteger(args.n) || args.n < 1 || args.n > 16)) {
        throw new Error('dsh-swarm: 参数 n 须为 1–16 之间的整数')
      }
      if (Array.isArray(args.tasks) && args.tasks.length > 16) {
        throw new Error('dsh-swarm: 单次分片数量 tasks 不得超过 16')
      }

      const cfg = deps.getConfig()
      const rawAgent = typeof args.agent === 'string' && args.agent.trim().length > 0 ? args.agent.trim() : undefined
      const runtimeSpec = parseAgentRuntimeSpec(rawAgent)
      if (runtimeSpec === null) {
        const avail = deps.getAvailableAgents?.()?.filter(a => a.available).map(a => a.id) ?? ['dsh']
        throw new Error(`dsh-swarm: invalid agent "${args.agent}" (available: ${avail.join(', ')})`)
      }
      if (runtimeSpec.kind !== 'dsh' && cfg.externalAgentsEnabled === false) {
        throw new Error(`dsh-swarm: external agent "${runtimeSpec.id}" is disabled by config (available: dsh)`)
      }
      if (runtimeSpec.env === 'wsl' && cfg.wslEnabled === false) {
        const avail = deps.getAvailableAgents?.()?.filter(a => a.available && a.env !== 'wsl').map(a => a.id) ?? ['dsh']
        throw new Error(`dsh-swarm: WSL runtime "${runtimeSpec.id}" is disabled by config (available: ${avail.join(', ')})`)
      }
      if (rawAgent !== undefined && runtimeSpec.kind !== 'acp') {
        const catalog = deps.getAvailableAgents?.()
        if (catalog && catalog.length > 0) {
          const match = catalog.find(a => a.id === runtimeSpec.id)
          if ((match !== undefined && !match.available) || (match === undefined && runtimeSpec.env === 'wsl')) {
            const avail = catalog.filter(a => a.available).map(a => a.id)
            throw new Error(`dsh-swarm: agent "${runtimeSpec.id}" is unavailable (${match?.error ?? 'not detected'}; available: ${avail.join(', ') || 'dsh'})`)
          }
        }
      }

      const role: WorkerRole = (args.role as WorkerRole | undefined) ?? 'worker'
      const requestedWs: WorkspaceMode = (args.workspace as WorkspaceMode | undefined) ?? cfg.defaultWorkspace
      const shards = Array.isArray(args.tasks) && args.tasks.length > 0
        ? args.tasks.map((t, idx) => ({ name: `${baseName}-${idx + 1}`, slice: t }))
        : args.n !== undefined && args.n > 1
          ? Array.from({ length: args.n }, (_, idx) => ({ name: `${baseName}-${idx + 1}`, slice: '' }))
          : [{ name: baseName, slice: '' }]

      if (shards.length > 16) {
        throw new Error('dsh-swarm: 单次 add 最多生成 16 个分片成员')
      }

      const seenShardNames = new Set<string>()
      for (const s of shards) {
        if (!isValidMemberName(s.name)) {
          throw new Error(`dsh-swarm: 非法成员名称 "${s.name}"（须为小写字母/数字开头，最多24字符，且不可为保留字）`)
        }
        if (seenShardNames.has(s.name)) {
          throw new Error(`dsh-swarm: 重复分片名称 "${s.name}"`)
        }
        seenShardNames.add(s.name)

        const existing = state.members.find(m => m.name === s.name)
        if (existing !== undefined) {
          if (existing.state === 'killed') {
            throw new Error(`dsh-swarm: member "${s.name}" was permanently killed and cannot be revived (成员已被永久终止，无法复用同名)`)
          }
          throw new Error(`dsh-swarm: 成员 "${s.name}" 已存在，请通过 post_message("@${s.name} ...") 唤醒复用`)
        }
      }

      if (args.fork !== undefined && args.fork.trim().length > 0) {
        const forkName = args.fork.trim().toLowerCase()
        const validFork = forkName === 'coordinator' || state.members.some(m => m.name === forkName && m.sessionId)
        if (!validFork) {
          throw new Error(`dsh-swarm: fork 来源 "${args.fork}" 不存在或无关联会话`)
        }
      }

      const statusById = new Map(state.plan.map(t => [t.id, t.status]))
      const dependencyWarnings: string[] = []
      const readyPendingToStart: PlanTask[] = []
      const nowTs = Date.now()
      for (const s of shards) {
        const ownedTasks = state.plan.filter(t => t.owner?.toLowerCase() === s.name && t.status !== 'done')
        for (const task of ownedTasks) {
          if (!isTaskReady(task, state.plan)) {
            const unmet = (task.blockedBy ?? []).filter(depId => statusById.get(depId) !== 'done')
            dependencyWarnings.push(
              `任务 "${task.id}"（@${s.name}）存在未完成前置依赖 [${unmet.join(', ')}]，建议等待前置任务合入验证通过后再正式推进。`,
            )
          } else if (task.status === 'pending') {
            readyPendingToStart.push({ ...task, status: 'in_progress', updatedAt: nowTs })
          }
        }
      }

      const spawned: Array<{
        name: string
        role: WorkerRole
        agent?: string
        workspaceMode: WorkspaceMode
        workspacePath: string
        model?: unknown
        boostEffective?: boolean
        contextMode?: WorkerContextMode
        briefSeq: number
        fallbackReason?: string
      }> = []

      for (const s of shards) {
        let wsMode: WorkspaceMode = requestedWs
        let wsPath = rootCwd
        let baseSha: string | undefined
        let wslWorkspacePath: string | undefined
        let fallbackReason: string | undefined

        if (requestedWs === 'tree') {
          const tree = await deps.worktrees.createTree(
            rootCwd,
            s.name,
            runtimeSpec.env === 'wsl'
              ? { agentEnv: 'wsl', wslDistro: cfg.wslDistro }
              : {},
          )
          wsMode = tree.workspaceMode
          wsPath = tree.workspacePath
          baseSha = tree.baseSha
          if (tree.agentEnv === 'wsl') {
            wslWorkspacePath = tree.workspacePath
          }
          fallbackReason = tree.fallbackReason
        }

        try {
          const fullBrief = s.slice ? `${brief}\n\n你的分片目标：${s.slice}` : brief
          const boardEntry = deps.store.appendBoardPost(rootAgent.session, {
            handoffId: state.handoffId,
            author: lowerCaller,
            authorRole: callerRole,
            text: `@${s.name} ${fullBrief}`,
            tag: 'claim',
            channel: DEFAULT_CHANNEL,
          })
          deps.board.touchActivity(rootAgent.id)

          const dispatchText = `[公共板任务简报 #${boardEntry.seq}] @${lowerCaller}: @${s.name} ${fullBrief}`
          const { member } = await deps.sessions.spawnWorker({
            rootAgent,
            handoffId: state.handoffId,
            name: s.name,
            role,
            spawnedBy: lowerCaller,
            workspaceMode: wsMode,
            workspacePath: wsPath,
            baseSha,
            ownedPaths: args.ownedPaths,
            fork: args.fork,
            tier: args.tier as ModelTier | undefined,
            model: args.model,
            agent: runtimeSpec.id,
            ...(wslWorkspacePath ? { wslWorkspacePath } : {}),
            ...(runtimeSpec.env === 'wsl' ? { wslDistro: cfg.wslDistro } : {}),
            initialBrief: dispatchText,
            initialBriefFromSeq: boardEntry.seq,
            signal: exec.signal,
          })

          spawned.push({
            name: member.name,
            role,
            ...(member.agentRuntime && member.agentRuntime !== 'dsh' ? { agent: member.agentRuntime } : {}),
            workspaceMode: member.workspaceMode,
            workspacePath: member.workspacePath,
            model: member.model,
            ...(member.boostEffective !== undefined ? { boostEffective: member.boostEffective } : {}),
            ...(member.contextMode !== undefined ? { contextMode: member.contextMode } : {}),
            briefSeq: boardEntry.seq,
            ...(fallbackReason ? { fallbackReason } : {}),
          })
        } catch (err) {
          if (wsMode === 'tree' && wsPath && wsPath !== rootCwd) {
            await deps.worktrees.removeTree(rootCwd, wsPath, s.name).catch(() => {})
          }
          throw err
        }
      }

      if (readyPendingToStart.length > 0 && deps.getConfig().autoAdvanceDag !== false) {
        deps.store.upsertPlan(rootAgent.session, state.handoffId, readyPendingToStart, false, nowTs)
      }

      return {
        ok: true,
        spawned,
        ...(readyPendingToStart.length > 0 ? { startedTaskIds: readyPendingToStart.map(t => t.id) } : {}),
        ...(dependencyWarnings.length > 0 ? { warnings: dependencyWarnings } : {}),
      } as unknown as JsonValue
    }

    case 'land': {
      const targetName = (args.name ?? '').trim().toLowerCase()
      if (!targetName) throw new Error('dsh-swarm: land 需要提供成员 name')
      const member = state.members.find(m => m.name === targetName)
      if (member === undefined) throw new Error(`dsh-swarm: 未找到成员 "${args.name}"`)
      if (!isCoordinator && member.spawnedBy !== lowerCaller) {
        throw new Error(`dsh-swarm: 无权合入非自己生成的成员 "${targetName}"`)
      }

      const cfg = deps.getConfig()
      const res: LandResult = cfg.shadowIntegration !== false
        ? await verifyAndLand({
            rootCwd,
            member,
            worktrees: deps.worktrees,
            verifyCommand: cfg.verifyCommand,
            skipVerify: false,
            telemetry: deps.telemetry,
            rootSessionId: rootAgent.id,
            signal: exec.signal,
            wslDistro: cfg.wslDistro,
            ...(cfg.pwsh7Path ? { pwsh7Path: cfg.pwsh7Path } : {}),
            requirePwsh7: cfg.requirePwsh7,
            logDir: join(rootCwd, '.dsh-swarm', 'logs'),
          })
        : await deps.worktrees.landTree(
            rootCwd,
            member.name,
            member.workspacePath,
            member.baseSha,
          )

      if (res.ok) {
        const finalized = await finalizeSuccessfulLand({
          store: deps.store,
          board: deps.board,
          worktrees: deps.worktrees,
          rootAgent,
          member,
          res,
          author: lowerCaller,
          authorRole: callerRole,
        })
        return {
          ...res,
          fullyLanded: finalized.fullyLanded,
          ...(finalized.remainingFiles.length > 0 ? { remainingUnlandedFiles: finalized.remainingFiles } : {}),
          dagAdvance: finalized.dagAdvance,
        } as unknown as JsonValue
      }

      if (res.shadowVerify?.phase === 'failed') {
        const tail = res.shadowVerify.tailLines?.slice(-10).join('\n') || res.conflict || res.summary
        await deps.board.postMessage(rootAgent, {
          author: lowerCaller,
          authorRole: callerRole,
          tag: 'blocked',
          text: `@${member.name} [blocked] 影子集成验证未通过（主工作树保持洁净未修改）：${res.shadowVerify.summary ?? res.summary}\n${tail}`.slice(0, 2_000),
          meta: { kind: 'shadow-verify-failed', member: member.name },
        }).catch(() => {})
      }
      return res as unknown as JsonValue
    }

    case 'model': {
      const targetName = (args.name ?? lowerCaller).trim().toLowerCase()
      if (targetName === 'coordinator') {
        throw new Error('dsh-swarm: 禁止切换根协调者模型（以保护 LLMnotBook 的主代理模型路由授权）；仅可切换 worker/verifier/critic 成员模型。')
      }
      const member = state.members.find(m => m.name === targetName)
      if (member === undefined) throw new Error(`dsh-swarm: 未找到成员 "${targetName}"`)
      if (!isCoordinator && targetName !== lowerCaller && member.spawnedBy !== lowerCaller) {
        throw new Error(`dsh-swarm: 无权切换成员 "${targetName}" 的模型`)
      }
      const switched = await deps.sessions.switchWorkerModel(rootAgent, targetName, {
        tier: args.tier as ModelTier | undefined,
        model: args.model,
      })
      return {
        ok: true,
        member: switched.member.name,
        tier: switched.member.tier,
        boostEffective: switched.member.boostEffective,
        model: switched.model,
      } as unknown as JsonValue
    }

    case 'kill': {
      const targetName = (args.name ?? '').trim().toLowerCase()
      if (!targetName) throw new Error('dsh-swarm: kill 需要提供 name')
      if (targetName === 'coordinator') throw new Error('dsh-swarm: 不能终止协调者')

      const exact = state.members.find(m => m.name === targetName)
      const targets = exact !== undefined
        ? [exact]
        : state.members.filter(m => m.name.startsWith(`${targetName}-`) && /^\d+$/.test(m.name.slice(targetName.length + 1)) && m.state !== 'killed')

      if (targets.length === 0) {
        throw new Error(`dsh-swarm: 未找到可终止的成员 "${targetName}"`)
      }

      for (const t of targets) {
        if (!isCoordinator && t.spawnedBy !== lowerCaller) {
          throw new Error(`dsh-swarm: 无权终止非自己生成的成员 "${t.name}"`)
        }
        if (t.workspaceMode === 'tree' && t.workspacePath && args.force !== true) {
          const unlanded = await deps.worktrees.hasUnlandedChanges(rootCwd, t.name, t.workspacePath, t.baseSha)
          if (unlanded.hasChanges) {
            const fileList = unlanded.files.slice(0, 5).join(', ')
            const suffix = unlanded.files.length > 5 ? ` 等 ${unlanded.files.length} 个文件` : ''
            throw new Error(
              `dsh-swarm: 成员 "${t.name}" 的工作树仍有未合入变更 (${fileList}${suffix})。请先执行 swarm{action:"land", name:"${t.name}"} 合入，或确认放弃修改后传入 force: true。`,
            )
          }
        }
      }

      const killed: string[] = []
      for (const t of targets) {
        await deps.sessions.killWorker(rootAgent, t.name, args.reason)
        if (t.workspaceMode === 'tree' && t.workspacePath) {
          await deps.worktrees.removeTree(rootCwd, t.workspacePath, t.name)
        }
        deps.telemetry?.clearWorkerActivity(rootAgent.id, t.name)
        killed.push(t.name)
      }
      return { ok: true, killed } as unknown as JsonValue
    }

    default:
      throw new Error(`dsh-swarm: 不支持的 swarm action: ${String(args.action)}`)
  }
}
