/**
 * Swarm tool execution handlers, `LLMnotBook` architecture lesson compiler, and transactional
 * land finalization shared across LLM tools, `/handoff` slash commands, and `/dsh-swarm` RPCs.
 *
 * @module dsh-swarm/adapter/tool-handlers
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { listAvailableModels, type SwarmSessionManager } from '../modules/orchestrator/index.js'
import { taskContract } from '../modules/prompt/assignment.js'
import { excerpt } from '../protocol/evidence.js'
import { verifyAndLand, verifyAndLandBatch } from '../modules/shadow-verify/index.js'
import { preparePlanUpdate, type SwarmBoardRuntime, type SwarmStore } from '../modules/store-board/index.js'
import type { LiveTelemetryHub } from '../modules/telemetry-sse/index.js'
import type { SwarmWorktreeManager } from '../modules/workspace/index.js'
import {
  DEFAULT_CHANNEL,
  buildHandoffBrief,
  hasTreePeer,
  inspectPlan,
  isValidMemberName,
  mergePlanTasks,
  parseAgentRuntimeSpec,
  renderHandoffBrief,
  treeAllocation,
  type AgentRuntimeInfo,
  type DshSwarmConfig,
  type MemberRole,
  type ModelTier,
  type SwarmPlanInputItem,
  type WorkerContextMode,
  type WorkerRole,
  type WorkspaceMode,
  type WslEnvironmentStatus,
} from '../protocol/index.js'
import { isDefaultWslAllowedByHost } from './env-probes.js'
import {
  compileArchitectureLessonsSection,
  executeSwarmLandAction,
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
  readonly ensureWslStatus?: () => Promise<WslEnvironmentStatus>
}

export type PlanTaskInput = SwarmPlanInputItem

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

/** Execute the scoped `swarm` LLM tool. */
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
    case 'brief': {
      const name = isCoordinator ? args.name?.trim().replace(/^@/, '').toLowerCase() : lowerCaller
      const focus = name && name !== 'coordinator' ? name : undefined
      if (focus && !state.members.some(m => m.name === focus) && !state.plan.some(t => t.owner === focus)) {
        throw new Error(`dsh-swarm: 未找到成员或任务负责人 "${focus}"`)
      }
      return renderHandoffBrief(buildHandoffBrief(state, focus))
    }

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
      const now = Date.now()
      const prevMap = new Map(state.plan.map(t => [t.id, t]))
      const incomingTasks = preparePlanUpdate(state.plan, args.planItems ?? [], now)
      deps.store.upsertPlan(rootAgent.session, state.handoffId, incomingTasks, false, now)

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
      const latest = deps.store.getState(rootAgent.session)
      if (latest && latest.handoffId !== state.handoffId) throw new Error('dsh-swarm: 协作已切换，停止更新原计划')
      const nextPlan = latest?.plan ?? mergePlanTasks(state.plan, incomingTasks)
      // The changed IDs are enough for a receipt. Never echo the entire plan on each status update.
      const { byId, unmet } = inspectPlan(nextPlan)
      const updated = incomingTasks.map(({ id }) => {
        const task = byId.get(id)
        if (!task) return { id, status: 'removed' }
        return {
          id, status: task.status, ...(task.owner ? { owner: task.owner } : {}),
          ...(unmet.get(id)?.length ? { unmet: unmet.get(id) } : {}),
          ...(task.attempts ? { attempts: task.attempts } : {}),
          ...(task.boosted ? { boosted: true } : {}),
        }
      })
      return { ok: true, count: nextPlan.length, updated } as unknown as JsonValue
    }

    case 'add': {
      const baseName = (args.name ?? '').trim().toLowerCase()
      const brief = (args.brief ?? '').trim()
      if (!baseName) throw new Error('dsh-swarm: add 需要提供 name')
      if (args.n !== undefined && (!Number.isInteger(args.n) || args.n < 1 || args.n > 16)) {
        throw new Error('dsh-swarm: 参数 n 须为 1–16 之间的整数')
      }
      if (Array.isArray(args.tasks) && args.tasks.length > 16) {
        throw new Error('dsh-swarm: 单次分片数量 tasks 不得超过 16')
      }

      const cfg = deps.getConfig()
      const rawAgent = typeof args.agent === 'string' && args.agent.trim().length > 0 ? args.agent.trim() : undefined
      const role: WorkerRole = (args.role as WorkerRole | undefined) ?? 'worker'
      const requestedWs: WorkspaceMode = (args.workspace as WorkspaceMode | undefined) ?? cfg.defaultWorkspace
      const hasFork = args.fork !== undefined && args.fork.trim().length > 0

      let autoSelectedWsl = false
      let autoEnvFallbackReason: string | undefined
      let runtimeSpec = parseAgentRuntimeSpec(rawAgent)
      if (runtimeSpec === null) {
        const avail = deps.getAvailableAgents?.()?.filter(a => a.available).map(a => a.id) ?? ['dsh']
        throw new Error(`dsh-swarm: invalid agent "${args.agent}" (available: ${avail.join(', ')})`)
      }
      if (rawAgent === undefined || rawAgent.toLowerCase() === 'dsh') {
        const allowAutoByHost = isDefaultWslAllowedByHost(cfg, {
          model: rootAgent.model,
          ctx: targetCtx as { get(name: string): unknown },
        })
        if (requestedWs === 'tree' && !hasFork && allowAutoByHost) {
          const wslStatus = await deps.ensureWslStatus?.()
          if (wslStatus?.available && wslStatus.isolatedEnvReady) {
            const wslDsh = parseAgentRuntimeSpec('wsl:dsh')
            if (wslDsh !== null) {
              runtimeSpec = wslDsh
              autoSelectedWsl = true
            }
          } else {
            autoEnvFallbackReason = `WSL2 隔离环境未就绪（${wslStatus?.error ?? 'isolatedEnvReady=false'}），已自动回退宿主机 dsh`
          }
        }
      }
      if (runtimeSpec.kind !== 'dsh' && cfg.externalAgentsEnabled === false) {
        throw new Error(`dsh-swarm: external agent "${runtimeSpec.id}" is disabled by config (available: dsh)`)
      }
      if (runtimeSpec.env === 'wsl' && cfg.wslEnabled === false) {
        const avail = deps.getAvailableAgents?.()?.filter(a => a.available && a.env !== 'wsl').map(a => a.id) ?? ['dsh']
        throw new Error(`dsh-swarm: WSL runtime "${runtimeSpec.id}" is disabled by config (available: ${avail.join(', ')})`)
      }
      if (rawAgent !== undefined && !autoSelectedWsl && runtimeSpec.kind !== 'acp') {
        const catalog = deps.getAvailableAgents?.()
        if (catalog && catalog.length > 0) {
          const match = catalog.find(a => a.id === runtimeSpec.id)
          if ((match !== undefined && !match.available) || (match === undefined && runtimeSpec.env === 'wsl')) {
            const avail = catalog.filter(a => a.available).map(a => a.id)
            throw new Error(`dsh-swarm: agent "${runtimeSpec.id}" is unavailable (${match?.error ?? 'not detected'}; available: ${avail.join(', ') || 'dsh'})`)
          }
        }
      }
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
          throw new Error(`dsh-swarm: 成员 "${s.name}" 已存在，请通过 post_message({text:"@${s.name} ..."}) 唤醒复用`)
        }
      }

      if (args.fork !== undefined && args.fork.trim().length > 0) {
        const forkName = args.fork.trim().toLowerCase()
        const validFork = forkName === 'coordinator' || state.members.some(m => m.name === forkName && m.sessionId)
        if (!validFork) {
          throw new Error(`dsh-swarm: fork 来源 "${args.fork}" 不存在或无关联会话`)
        }
      }

      const plan = inspectPlan(state.plan)
      const dependencyWarnings: string[] = []
      const assignments = shards.map(s => {
        const ownedTasks = plan.prioritized.filter(t => t.owner?.toLowerCase() === s.name && t.status !== 'done')
        const ready = ownedTasks.filter(t => t.status !== 'blocked' && plan.isReady(t))
        const instructions = [brief, s.slice && `你的分片目标：${s.slice}`].filter(Boolean).join('\n\n')
        if (!instructions && (!isCoordinator || !ready.length || ownedTasks.length > 6)) {
          throw new Error(`dsh-swarm: @${s.name} 需要提供 brief，或先在 plan 中分配可执行的任务`)
        }
        for (const task of ownedTasks) {
          if (!plan.isReady(task)) {
            const unmet = plan.unmet.get(task.id) ?? []
            dependencyWarnings.push(
              `任务 "${task.id}"（@${s.name}）存在未完成前置依赖 [${unmet.join(', ')}]，建议等待前置任务合入验证通过后再正式推进。`,
            )
          }
        }
        const plannedPaths = isCoordinator ? [...new Set(ownedTasks.flatMap(t => t.ownedPaths ?? []))] : []
        const ownedPaths = args.ownedPaths ?? (plannedPaths.length ? plannedPaths : undefined)
        const contract = taskContract(ownedTasks, plan)
        return { ...s, ownedPaths, instructions, contract }
      })
      const startedTaskIds: string[] = []

      const spawned: Array<{
        name: string
        role: WorkerRole
        agent?: string
        workspaceMode: WorkspaceMode
        workspacePath: string
        model?: unknown
        boostEffective?: boolean
        contextMode?: WorkerContextMode
        contextNotice?: string
        briefSeq: number
        fallbackReason?: string
      }> = []

      for (const s of assignments) {
        let effectiveSpec = runtimeSpec
        let wsMode: WorkspaceMode = requestedWs
        let wsPath = rootCwd
        let baseSha: string | undefined
        let wslWorkspacePath: string | undefined
        let fallbackReason: string | undefined

        if (requestedWs === 'tree') {
          const tree = await deps.worktrees.createTree(
            rootCwd,
            s.name,
            effectiveSpec.env === 'wsl'
              ? { agentEnv: 'wsl', wslDistro: cfg.wslDistro }
              : {},
          )
          wsMode = tree.workspaceMode
          wsPath = tree.workspacePath
          baseSha = tree.baseSha
          if (tree.agentEnv === 'wsl') {
            wslWorkspacePath = tree.workspacePath
          } else if (autoSelectedWsl) {
            effectiveSpec = parseAgentRuntimeSpec('dsh') ?? effectiveSpec
          }
          fallbackReason = [autoEnvFallbackReason, tree.fallbackReason].filter(Boolean).join('；') || undefined
        } else if (autoEnvFallbackReason) {
          fallbackReason = autoEnvFallbackReason
        }

        try {
          const fullBrief = s.instructions || s.contract
          const boardEntry = deps.store.appendBoardPost(rootAgent.session, {
            handoffId: state.handoffId,
            author: lowerCaller,
            authorRole: callerRole,
            text: `@${s.name} ${fullBrief}`,
            recipient: s.name,
            tag: 'claim',
            channel: DEFAULT_CHANNEL,
          })
          deps.board.touchActivity(rootAgent.id)

          const dispatchText = [
            `[公共板任务简报 #${boardEntry.seq}] @${lowerCaller}: @${s.name} ${fullBrief}`,
            `项目目标（仅作背景）：${excerpt(state.objective || state.title, 240)}`,
            s.instructions && s.contract ? `计划与验收：\n${s.contract}` : '',
          ].filter(Boolean).join('\n\n')
          const { member, agent: child } = await deps.sessions.spawnWorker({
            rootAgent,
            handoffId: state.handoffId,
            name: s.name,
            role,
            spawnedBy: lowerCaller,
            workspaceMode: wsMode,
            workspacePath: wsPath,
            baseSha,
            ownedPaths: s.ownedPaths,
            fork: args.fork,
            tier: args.tier as ModelTier | undefined,
            model: args.model,
            agent: effectiveSpec.id,
            ...(wslWorkspacePath ? { wslWorkspacePath } : {}),
            ...(effectiveSpec.env === 'wsl' ? { wslDistro: cfg.wslDistro } : {}),
            initialBrief: dispatchText,
            initialBriefFromSeq: boardEntry.seq,
            signal: exec.signal,
          })

          spawned.push({
            name: member.name,
            role,
            agent: member.agentRuntime ?? effectiveSpec.id,
            ...(member.agentEnv ? { agentEnv: member.agentEnv } : {}),
            workspaceMode: member.workspaceMode,
            workspacePath: member.workspacePath,
            model: member.model,
            ...(member.boostEffective !== undefined ? { boostEffective: member.boostEffective } : {}),
            ...(member.contextMode !== undefined ? { contextMode: member.contextMode } : {}),
            ...(args.fork && child && member.contextMode === 'fresh'
              ? { contextNotice: '源会话有笔记检索记录，已使用独立上下文。请仅提供必要的任务约束。' } : {}),
            briefSeq: boardEntry.seq,
            ...(fallbackReason ? { fallbackReason } : {}),
          })
        } catch (err) {
          if (wsMode === 'tree' && wsPath && wsPath !== rootCwd) {
            await deps.worktrees.removeTree(rootCwd, wsPath, s.name).catch(() => {})
          }
          throw err
        }
        // A previous shard can finish during the next spawn. Never overwrite its newer status.
        const latest = deps.store.getState(rootAgent.session)
        if (latest?.handoffId === state.handoffId && latest.status === 'active' && cfg.autoAdvanceDag !== false) {
          const current = inspectPlan(latest.plan)
          const now = Date.now()
          const started = latest.plan.filter(t => t.owner === s.name && t.status === 'pending' && current.isReady(t))
            .map(t => ({ ...t, status: 'in_progress' as const, updatedAt: now }))
          if (started.length) {
            deps.store.upsertPlan(rootAgent.session, state.handoffId, started, false, now)
            startedTaskIds.push(...started.map(t => t.id))
          }
        }
      }

      return {
        ok: true,
        spawned,
        ...(startedTaskIds.length ? { startedTaskIds } : {}),
        ...(dependencyWarnings.length > 0 ? { warnings: dependencyWarnings } : {}),
      } as unknown as JsonValue
    }

    case 'land': {
      return await executeSwarmLandAction({
        rawName: args.name ?? '',
        state,
        rootAgent,
        isCoordinator,
        lowerCaller,
        callerRole,
        store: deps.store,
        board: deps.board,
        worktrees: deps.worktrees,
        cfg: deps.getConfig(),
        telemetry: deps.telemetry,
        ensureWslStatus: deps.ensureWslStatus,
        signal: exec.signal,
        verifyAndLandFn: verifyAndLand,
        verifyAndLandBatchFn: verifyAndLandBatch,
      })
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

      const remaining = state.members.filter(m => !targets.includes(m))
      for (const t of targets) {
        if (!isCoordinator && t.spawnedBy !== lowerCaller) {
          throw new Error(`dsh-swarm: 无权终止非自己生成的成员 "${t.name}"`)
        }
        if (t.workspaceMode === 'tree' && t.workspacePath && args.force !== true && !hasTreePeer(t, remaining)) {
          const tree = treeAllocation(t, state.members)
          const unlanded = await deps.worktrees.hasUnlandedChanges(rootCwd, tree.name, tree.workspacePath, tree.baseSha)
          if (unlanded.error || unlanded.hasChanges) {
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
        const latest = deps.store.getState(rootAgent.session)
        if (t.workspaceMode === 'tree' && t.workspacePath && latest?.handoffId === state.handoffId && !hasTreePeer(t, latest.members)) {
          const tree = treeAllocation(t, state.members)
          await deps.worktrees.removeTree(rootCwd, tree.workspacePath, tree.name)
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
