import type { NativeModuleSetup } from 'dsh-swarm/platform'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { notebookCheckSchema } from '../../protocol/types.js'
import { STORE_TOKEN } from '../../modules/store-board/index.js'
import {
  createApiAdaptersModule,
  createConfigReader,
  parseHandoffSettings,
  Config,
  type VolatileConfig,
} from '../../adapter/index.js'
import { SwarmKernel } from '../../kernel/index.js'
import { createAutoDispatchModule } from '../../modules/auto-dispatch/index.js'
import { createHumanLoopModule } from '../../modules/human-loop/index.js'
import {
  ORCHESTRATOR_TOKEN,
  createOrchestratorModule,
  type WorkerHooks,
} from '../../modules/orchestrator/index.js'
import { createProcModule } from '../../modules/proc/index.js'
import { createPromptModule } from '../../modules/prompt/index.js'
import { createRouterModule } from '../../modules/router/index.js'
import { createRunnersModule } from '../../modules/runners/index.js'
import { createShadowVerifyModule } from '../../modules/shadow-verify/index.js'
import { createStoreBoardModule } from '../../modules/store-board/index.js'
import { createTelemetrySseModule } from '../../modules/telemetry-sse/index.js'
import { createWorkspaceModule } from '../../modules/workspace/index.js'

const setup: NativeModuleSetup = async ({ host: ctx, settings, legacyOption, command, onDispose, beforeDisable }) => {
  const legacy: Record<string, unknown> = {}
  for (const key of Object.keys(Config.dict ?? {})) {
    const value = legacyOption(key)
    if (value !== undefined) legacy[key] = value
  }
  const rawConfig = { ...legacy, ...parseHandoffSettings(settings) } as Partial<Config> | Partial<VolatileConfig>
  const getConfig = createConfigReader(rawConfig)
  const kernel = new SwarmKernel({ ctx, getConfig })

  let liveWorkerHooks: WorkerHooks | undefined
  let resolveActiveWorkers = (): number => 0
  const workerHooksBridge: WorkerHooks = {
    setupWorker: (wCtx, wAgent, info) => liveWorkerHooks?.setupWorker?.(wCtx, wAgent, info),
    onWorkerIdle: (sid, member, agent) => { liveWorkerHooks?.onWorkerIdle?.(sid, member, agent) },
    onWorkerError: (sid, member, err) => { liveWorkerHooks?.onWorkerError?.(sid, member, err) },
    onInitialBriefDelivered: (sid, seq) => { liveWorkerHooks?.onInitialBriefDelivered?.(sid, seq) },
    onBudgetAlert: (root, kind, pct) => liveWorkerHooks?.onBudgetAlert?.(root, kind, pct),
    onExternalTurnComplete: (root, member, res) => liveWorkerHooks?.onExternalTurnComplete?.(root, member, res),
  }

  kernel
    .use(createProcModule({ getActiveWorkers: () => resolveActiveWorkers() }))
    .use(createPromptModule())
    .use(createStoreBoardModule())
    .use(createRouterModule())
    .use(createWorkspaceModule())
    .use(createRunnersModule())
    .use(createTelemetrySseModule())
    .use(createShadowVerifyModule())
    .use(createHumanLoopModule())
    .use(createAutoDispatchModule())
    .use(createOrchestratorModule({ hooks: workerHooksBridge }))
    .use(createApiAdaptersModule({ bindWorkerHooks: (h) => { liveWorkerHooks = h } }))

  await kernel.boot()
  const orchestrator = kernel.require(ORCHESTRATOR_TOKEN)
  resolveActiveWorkers = () => orchestrator.getActiveWorkerCount()
  onDispose(() => kernel.dispose())
  const store = kernel.require(STORE_TOKEN)
  beforeDisable(() => {
    if (resolveActiveWorkers()) return '仍有成员正在运行，请先暂停协作并等待成员停下。'
    for (const agent of ctx.agents.list()) {
      if (agent.session.header.origin || agent.session.header.parentSession) continue
      if (store.isReady() && store.getState(agent.session)?.status === 'active') {
        return '仍有协作在进行。请在对应主会话输入 /handoff pause，暂停后再关闭功能。'
      }
    }
  })
  ctx.inject(['lingshuMemory'], scope => {
    const service = scope.get('lingshuMemory') as unknown as {
      readonly apiVersion?: number
      subscribe(listener: (agent: Agent, receipt: { at: number; check: unknown }) => void): () => void
    }
    // An incompatible optional provider cannot prevent normal collaboration.
    if (typeof service?.subscribe !== 'function' || (service.apiVersion ?? 1) !== 1) return
    scope.effect(() => service.subscribe((agent, receipt) => {
      const result = notebookCheckSchema.safeParse(receipt.check)
      if (!result.success || !Number.isFinite(receipt.at)) return
      if (!store.isReady()) return
      const live = store.getState(agent.session)
      if (live?.status !== 'active') return
      store.appendDelta(agent.session, {
        v: 1, handoffId: live.handoffId, op: 'notebook_check', check: result.data, ts: receipt.at,
      })
    }), 'lingshu: handoff notebook receipts')
  })
  command(({ agent }) => {
    const state = store.getState(agent.session)
    return { kind: 'success', text: state
      ? `${state.title} · ${state.status} · 使用 /handoff brief 查看交接简报。`
      : '输入 /handoff <任务目标> 启动协作。用 /handoff help 查看可用命令。' }
  })
}

export default setup
