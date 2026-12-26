/**
 * `api-adapters` L4 microkernel module (`id: 'api-adapters'`).
 *
 * Composes configuration, cached environment probes, root/worker lifecycle hooks,
 * all 27 unified `ActionRegistry` RPC actions, slash commands, HTTP/SSE routes,
 * and scoped LLM tools cleanly onto `SwarmKernel`.
 *
 * @module dsh-swarm/adapter
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { createServiceToken, type SwarmKernelContext, type SwarmModule } from '../kernel/index.js'
import { AUTO_DISPATCH_TOKEN } from '../modules/auto-dispatch/index.js'
import { HUMAN_LOOP_TOKEN } from '../modules/human-loop/index.js'
import { ORCHESTRATOR_TOKEN, type WorkerHooks } from '../modules/orchestrator/index.js'
import { PROC_SHELL_TOKEN, PROC_SYSLOAD_TOKEN, PROC_WSL_TOKEN } from '../modules/proc/index.js'
import { PROMPT_TOKEN } from '../modules/prompt/index.js'
import { ROUTER_TOKEN } from '../modules/router/index.js'
import { SHADOW_VERIFY_TOKEN } from '../modules/shadow-verify/index.js'
import { BOARD_TOKEN, STORE_TOKEN, createSwarmDispatchMessage } from '../modules/store-board/index.js'
import { TELEMETRY_TOKEN } from '../modules/telemetry-sse/index.js'
import { WORKSPACE_TOKEN } from '../modules/workspace/index.js'
import type { LiveTelemetryFrame } from '../protocol/index.js'
import { registerRuntimeActions } from './actions-runtime.js'
import { registerSessionActions, type SwarmActionDeps } from './actions-session.js'
import { registerWorktreeActions } from './actions-worktree.js'
import { treeAllocation, uniqueTrees } from '../protocol/trees.js'
import { registerSwarmCommands, parseHandoffInput } from './command-adapter.js'
import { EnvironmentProbeCache } from './env-probes.js'
import { registerSwarmHttpRoutes } from './http-adapter.js'
import { installLifecycleHooks } from './lifecycle-hooks.js'
import { registerSwarmRpcTransport } from './rpc-adapter.js'

export * from './config.js'
export * from './command-adapter.js'
export * from './tool-adapter.js'
export { EnvironmentProbeCache, type EnvironmentSnapshot } from './env-probes.js'

export const API_ADAPTERS_TOKEN = createServiceToken<WorkerHooks>('swarm.apiAdapters.workerHooks')

export interface ApiAdaptersModuleOptions {
  /** Optional shared `WorkerHooks` sink wired into `createOrchestratorModule({ hooks })`. */
  readonly bindWorkerHooks?: (hooks: WorkerHooks) => void
}

/** Create the L4 `api-adapters` module connecting all transport surfaces to `SwarmKernel`. */
export function createApiAdaptersModule(options: ApiAdaptersModuleOptions = {}): SwarmModule {
  return {
    id: 'api-adapters',
    dependsOn: [
      'proc',
      'workspace',
      'shadow-verify',
      'prompt',
      'store-board',
      'router',
      'runners',
      'telemetry-sse',
      'human-loop',
      'auto-dispatch',
      'orchestrator',
    ],
    description: 'Unified 29-RPC ActionRegistry actions, slash commands, HTTP/SSE/artifact adapter, and lifecycle hooks',
    setup(kctx: SwarmKernelContext): void {
      const ctx = kctx.ctx
      const getConfig = () => kctx.getConfig()
      const store = kctx.require(STORE_TOKEN)
      const board = kctx.require(BOARD_TOKEN)
      const worktrees = kctx.require(WORKSPACE_TOKEN)
      const shadowVerify = kctx.require(SHADOW_VERIFY_TOKEN)
      const promptSvc = kctx.require(PROMPT_TOKEN)
      const router = kctx.require(ROUTER_TOKEN)
      const telemetry = kctx.require(TELEMETRY_TOKEN)
      const loadMonitor = kctx.require(PROC_SYSLOAD_TOKEN)
      const shellSvc = kctx.require(PROC_SHELL_TOKEN)
      const wslSvc = kctx.require(PROC_WSL_TOKEN)
      const humanLoop = kctx.require(HUMAN_LOOP_TOKEN)
      const autoDispatch = kctx.require(AUTO_DISPATCH_TOKEN)
      const sessions = kctx.require(ORCHESTRATOR_TOKEN)

      board.attachTelemetry(telemetry)
      board.bindUnlandedTreeChecker(async (rAgent, st) => {
        const rootCwd = rAgent.session.header.cwd ?? process.cwd()
        const unlanded: string[] = []
        for (const m of uniqueTrees(st.members.filter(m => m.workspaceMode === 'tree' && m.state !== 'killed'))) {
          const tree = treeAllocation(m, st.members)
          const res = await worktrees.hasUnlandedChanges(rootCwd, tree.name, tree.workspacePath, tree.baseSha)
          if (res.error || res.hasChanges) unlanded.push(m.name)
        }
        return unlanded
      })
      const disposeWatchdog = board.startWatchdog()

      const envProbes = new EnvironmentProbeCache(getConfig, shellSvc, wslSvc)
      envProbes.warmUp()

      const resolveSession = (sessionIdStr: string) => {
        const sid = brandString<SessionId>(sessionIdStr)
        const liveAgent = ctx.agents.get(sid)
        const session = liveAgent?.session ?? ctx.sessions.get(sid)
        return { sid, liveAgent, session }
      }

      const withPersistedMetricsFallback = (
        frame: LiveTelemetryFrame,
        session: Agent['session'] | undefined,
      ): LiveTelemetryFrame => {
        if (
          session === undefined
          || frame.seq !== 0
          || frame.tokenTotals.input !== 0
          || frame.tokenTotals.cachedInput !== 0
          || frame.tokenTotals.output !== 0
          || !store.isReady()
        ) {
          return frame
        }
        const st = store.getState(session)
        if (st === null) return frame
        const tu = st.metrics.tokenUsage
        return {
          ...frame,
          ...(frame.handoffId === undefined ? { handoffId: st.handoffId } : {}),
          ...(tu !== undefined
            ? {
                tokenTotals: tu,
                cacheHitRate: st.metrics.cacheHitRate ?? 0,
                boostShare: st.metrics.boostShare ?? 0,
                budgetPct: st.metrics.budgetPct ?? 0,
              }
            : {}),
          ...(frame.awaitingHuman === null && st.awaitingHuman ? { awaitingHuman: st.awaitingHuman } : {}),
        }
      }

      const lifecycle = installLifecycleHooks({
        kctx, ctx, getConfig, store, board, worktrees, shadowVerify,
        promptSvc, router, telemetry, humanLoop, sessions, envProbes,
      })
      autoDispatch.bindStarter(async (rootAgent, objective, decision) => {
        const existing = store.getState(rootAgent.session)
        if (existing !== null && (existing.status === 'active' || existing.status === 'paused')) return
        const cmdMatch = /^\/(?:handoff|swarm)\s+(.+)$/is.exec(objective.trim())
        const parsedCmd = cmdMatch !== null ? parseHandoffInput(cmdMatch[1]) : null
        const cleanObjective = parsedCmd?.argument || objective
        const effectiveMode = parsedCmd !== null && parsedCmd.mode !== 'swarm'
          ? parsedCmd.mode
          : decision.recommendedMode
        await lifecycle.prepareWslProbe(rootAgent)
        const { handoffId, kickoffPrompt } = lifecycle.startNewHandoff(
          rootAgent,
          cleanObjective,
          effectiveMode,
          parsedCmd !== null
            ? {
                ...(parsedCmd.preset !== undefined ? { preset: parsedCmd.preset } : {}),
                ...(parsedCmd.agent !== undefined ? { agent: parsedCmd.agent } : {}),
              }
            : undefined,
        )
        const dispatchMsg = createSwarmDispatchMessage({
          handoffId,
          reason: 'brief',
          text: kickoffPrompt,
        })
        queueMicrotask(() => {
          try {
            if (rootAgent.status === 'running') rootAgent.steer(dispatchMsg)
            else rootAgent.followup(dispatchMsg)
          } catch {
            rootAgent.followup(dispatchMsg)
          }
        })
      })
      options.bindWorkerHooks?.(lifecycle.workerHooks)
      kctx.provide(API_ADAPTERS_TOKEN, lifecycle.workerHooks)

      const actionDeps: SwarmActionDeps = {
        ctx,
        scope: kctx.scope,
        getConfig,
        store,
        board,
        worktrees,
        sessions,
        router,
        telemetry,
        loadMonitor,
        humanLoop,
        autoDispatch,
        envProbes,
        lifecycle,
        resolveSession,
        withPersistedMetricsFallback,
      }

      registerSessionActions(kctx.actions, actionDeps)
      registerWorktreeActions(kctx.actions, actionDeps)
      registerRuntimeActions(kctx.actions, actionDeps)

      const disposeCommands = registerSwarmCommands(ctx, {
        get memoryEnabled() { return ctx.get('lingshuMemory') !== undefined },
        store,
        router,
        startNewHandoff: lifecycle.startNewHandoff,
        prepareWslProbe: lifecycle.prepareWslProbe,
        evaluateAutoDispatch: req => ({
          mode: req.modeOverride ?? autoDispatch.getEffectiveConfig().mode,
          decision: autoDispatch.evaluate({ ...req, source: 'handoff' }),
        }),
        suppressNextChatCheck: sid => autoDispatch.suppressNextChatCheck(sid),
        pauseHandoff: lifecycle.pauseHandoff,
        resumeHandoff: lifecycle.resumeHandoff,
        cancelHandoff: lifecycle.cancelHandoff,
        landMemberUnified: lifecycle.landMemberUnified,
        unlandByIdUnified: lifecycle.unlandByIdUnified,
      })
      const disposeRpc = registerSwarmRpcTransport(ctx, kctx.actions)
      const disposeHttp = registerSwarmHttpRoutes(ctx, {
        telemetry,
        resolveSession,
        withPersistedMetricsFallback,
      })

      kctx.onDispose(async () => {
        autoDispatch.bindStarter(null)
        disposeHttp()
        disposeRpc()
        disposeCommands()
        disposeWatchdog()
        await lifecycle.disposeAll()
        envProbes.dispose()
      })
    },
  }
}
