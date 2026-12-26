/**
 * `WorkerHooks` bridge connecting `orchestrator` worker events (scope setup, idle,
 * throttled errors, brief delivery cursors, budget alerts, and external CLI turn completions)
 * cleanly to `adapter` tools, `prompt`, `workspace`, and `store-board`.
 *
 * @module dsh-swarm/adapter/worker-hooks
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SwarmSessionManager, WorkerHooks, WorkerSetupInfo } from '../modules/orchestrator/index.js'
import type { PromptService } from '../modules/prompt/index.js'
import { externalTurnReport } from '../modules/runners/report.js'
import type { SwarmBoardRuntime, SwarmStore } from '../modules/store-board/index.js'
import type { LiveTelemetryHub } from '../modules/telemetry-sse/index.js'
import { installOwnedPathsGuard, type SwarmWorktreeManager } from '../modules/workspace/index.js'
import type { DshSwarmConfig, MemberRole } from '../protocol/index.js'
import type { EnvironmentProbeCache } from './env-probes.js'
import { registerSwarmTools } from './tool-adapter.js'
import { usesProgramTools } from './tool-surface.js'

export interface WorkerHooksBridgeDeps {
  readonly ctx: Context
  readonly getConfig: () => DshSwarmConfig
  readonly store: SwarmStore
  readonly board: SwarmBoardRuntime
  readonly worktrees: SwarmWorktreeManager
  readonly promptSvc: PromptService
  readonly telemetry: LiveTelemetryHub
  readonly sessions: SwarmSessionManager
  readonly envProbes: EnvironmentProbeCache
  readonly workerErrorThrottle: Map<string, number>
}

export function createWorkerHooksBridge(deps: WorkerHooksBridgeDeps): WorkerHooks {
  const {
    ctx, getConfig, store, board, worktrees, promptSvc,
    telemetry, sessions, envProbes, workerErrorThrottle,
  } = deps

  return {
    setupWorker: async (workerCtx, workerAgent, info: WorkerSetupInfo) => {
      const disposeTools = registerSwarmTools(
        workerCtx,
        info.rootAgent,
        info.member.name,
        info.member.role,
        {
          store,
          sessions,
          worktrees,
          board,
          getConfig,
          telemetry,
          getAvailableAgents: () => envProbes.getCachedAgents(),
          ensureWslStatus: () => envProbes.waitForInitialWslProbe(),
        },
      )
      const disposePrompt = promptSvc.installWorker({
        sessionId: info.rootAgent.id,
        workerCtx,
        descriptor: {
          ptc: usesProgramTools(workerAgent),
          name: info.member.name,
          role: info.member.role as 'worker' | 'verifier' | 'critic',
          workspaceMode: info.member.workspaceMode,
          workspacePath: info.member.workspacePath,
          ownedPaths: info.member.ownedPaths,
          tier: info.member.tier,
          contextMode: info.member.contextMode,
          baseSha: info.member.baseSha,
        },
      })
      const disposeGuard = info.member.workspaceMode === 'inherit' && info.member.role === 'worker'
        ? installOwnedPathsGuard(workerCtx, info.member.workspacePath, info.member.ownedPaths ?? [])
        : () => {}
      const disposeStopGate = board.installStopGate(workerCtx, info.rootAgent, info.member.name)

      workerCtx.effect(() => () => {
        disposeStopGate()
        disposeGuard()
        disposePrompt()
        disposeTools()
      })
    },
    onWorkerIdle: (rootSessionId, memberName, agent) => {
      board.handleWorkerIdle(rootSessionId, memberName, agent)
    },
    onWorkerError: (rootSessionId, memberName, error) => {
      const rootAgent = ctx.agents.get(rootSessionId)
      if (rootAgent === undefined) return
      const st = store.getState(rootAgent.session)
      if (st === null || st.status !== 'active') return

      const throttleKey = `${rootSessionId}::${memberName.toLowerCase()}`
      const now = Date.now()
      const prevAt = workerErrorThrottle.get(throttleKey) ?? 0
      if (now - prevAt < 2_000) return
      workerErrorThrottle.set(throttleKey, now)

      const errText = (error instanceof Error ? error.message : String(error)).slice(0, 500)
      queueMicrotask(() => {
        if (!store.isReady()) return
        const latest = store.getState(rootAgent.session)
        if (latest === null || latest.status !== 'active') return
        void board.postMessage(rootAgent, {
          author: 'watchdog',
          authorRole: 'system',
          tag: 'blocked',
          text: `[blocked] @coordinator 成员 @${memberName} 发生运行错误：${errText}`,
        }).catch(() => {})
      })
    },
    onInitialBriefDelivered: (workerSessionId, seq) => {
      board.recordDeliveredSeq(workerSessionId, seq)
    },
    onBudgetAlert: (rootAgent, kind, budgetPct) => {
      if (!store.isReady()) return
      const st = store.getState(rootAgent.session)
      if (st === null || st.status !== 'active') return
      if (kind === 'exceeded') {
        void board.tickWatchdog().catch(() => {})
      } else if (kind === 'warn') {
        const pctLabel = Math.round(budgetPct * 100)
        void board.postMessage(rootAgent, {
          author: 'watchdog',
          authorRole: 'system',
          tag: 'checkpoint',
          text: `[checkpoint] @coordinator 协作预算消耗已达 ${pctLabel}%，请尽快收敛验证并合入结果。`,
        }).catch(() => {})
      }
    },
    onExternalTurnComplete: async (rootAgent, memberName, result) => {
      telemetry.recordTurnIdle(rootAgent.id, memberName)
      if (!store.isReady()) return
      const st = store.getState(rootAgent.session)
      if (st === null || st.status !== 'active') return
      const member = st.members.find(m => m.name === memberName.toLowerCase())
      if (member === undefined) return
      await board.postMessage(rootAgent, {
        author: member.name,
        authorRole: member.role as MemberRole,
        ...externalTurnReport(member.agentRuntime, result),
      }).catch(() => {})
    },
  }
}
