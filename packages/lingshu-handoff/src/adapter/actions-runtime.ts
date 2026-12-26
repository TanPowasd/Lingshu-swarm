/**
 * Unified `ActionRegistry` handlers for human-in-the-loop gates, CC Switch routing,
 * heterogeneous Agent probing, and cross-Agent relay (`resolveApproval`, `getEnvironment`,
 * `applyRoutingPreset`, `probeRoutes`, `switchMemberModel`, `importCcSwitch`,
 * `relayToWorker`, `answerQuestion`, `probeAgents`).
 *
 * @module dsh-swarm/adapter/actions-runtime
 */

import type {} from '@deepseek-ai/dsh-config-editor'
import { SwarmActionError, type ActionRegistry, type Disposer } from '../kernel/index.js'
import { validateSqliteDbPath } from '../modules/router/index.js'
import {
  DEFAULT_SWARM_CONFIG,
  routingPresetSchema,
  type ApprovalDecision,
  type AutoDispatchMode,
  type EnvironmentStatusReply,
  type EvaluateAutoDispatchReply,
  type ModelTier,
  type ProbeAgentsReply,
  type ProbeRoutesReply,
  type RoutingPreset,
  type SetAutoDispatchModeReply,
  type SwarmRpcPayloads,
} from '../protocol/index.js'
import { computeEffectiveDefaultEnv } from './env-probes.js'
import {
  asPayloadRecord,
  capText,
  parseOptionalWorkerName,
  parseSessionIdOpt,
  parseStringArrayOpt,
  requireLiveRootAgent,
  requireRootSession,
  requireSessionId,
  requireWorkerName,
  type SwarmActionDeps,
} from './actions-session.js'

export function registerRuntimeActions(actions: ActionRegistry, deps: SwarmActionDeps): Disposer[] {
  const disposers: Disposer[] = []
  const regOpts = { scope: deps.scope }

  disposers.push(actions.define({
    name: 'human.resolveApproval',
    auth: 'owner',
    bindings: { rpc: 'resolveApproval' },
    handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const approvalId = capText(args.approvalId, 64)
      const decision = args.decision
      if (approvalId === undefined || (decision !== 'allow' && decision !== 'deny')) {
        throw SwarmActionError.badRequest('approvalId 必须非空且 decision 必须为 allow 或 deny')
      }
      requireRootSession(deps, sessionId, 'resolveApproval')
      return deps.humanLoop.approvals.resolveApproval(sessionId, approvalId, decision as ApprovalDecision)
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'env.getEnvironment',
    auth: 'owner',
    bindings: { rpc: 'getEnvironment' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionIdOpt = parseSessionIdOpt(args.sessionId) ?? undefined
      const refresh = args.refresh === true
      const envState = await deps.envProbes.refresh({ forceRefresh: refresh })
      const systemLoad = deps.loadMonitor.sampleNow()
      const routing = deps.router.getRoutingState()
      const cfgNow = deps.getConfig()
      const defaultAgentEnv = cfgNow.defaultAgentEnv ?? DEFAULT_SWARM_CONFIG.defaultAgentEnv
      const effectiveDefaultEnv = computeEffectiveDefaultEnv(cfgNow, envState.wsl)
      const reply: EnvironmentStatusReply = {
        ok: true,
        activePreset: routing.activePreset,
        routingPresets: routing.presets,
        routeHealth: routing.routeHealth,
        providerLedger: deps.router.getLedgerSummary(sessionIdOpt),
        agents: envState.agents,
        wsl: envState.wsl,
        pwsh: envState.pwsh,
        systemLoad,
        modelAllowlist: routing.modelAllowlist,
        externalAgentsEnabled: cfgNow.externalAgentsEnabled !== false,
        defaultAgentEnv,
        effectiveDefaultEnv,
        autoDispatch: deps.autoDispatch.getEffectiveConfig(),
      }
      return reply
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'router.applyPreset',
    auth: 'owner',
    bindings: { rpc: 'applyRoutingPreset' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const presetId = capText(args.presetId, 64)
      if (presetId === undefined) {
        throw SwarmActionError.badRequest('presetId 必须为非空字符串')
      }
      let customPreset: RoutingPreset | undefined
      if (args.customPreset !== undefined) {
        const parsedPreset = routingPresetSchema.safeParse(args.customPreset)
        if (!parsedPreset.success) {
          throw SwarmActionError.badRequest(`customPreset 结构非法：${parsedPreset.error.issues[0]?.message ?? '校验失败'}`)
        }
        customPreset = parsedPreset.data
      }
      const persist = args.persist !== false
      const reply = await deps.router.applyRoutingPreset(presetId, customPreset, persist)
      deps.telemetry.updateRouteHealth(deps.router.getRouteHealth())
      return reply
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'router.probeRoutes',
    auth: 'owner',
    bindings: { rpc: 'probeRoutes' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const routeKeys = parseStringArrayOpt(args.routeKeys, 'routeKeys')
      const timeoutMs = typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs)
        ? Math.trunc(args.timeoutMs)
        : undefined
      const results = await deps.router.probeRoutes({
        ...(routeKeys !== undefined ? { routeKeys } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      })
      const reply: ProbeRoutesReply = {
        ok: true,
        results,
        routeHealth: deps.router.getRouteHealth(),
        probedAt: Date.now(),
      }
      return reply
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'member.switchModel',
    auth: 'owner',
    bindings: { rpc: 'switchMemberModel' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const workerName = requireWorkerName(args.workerName)
      if (workerName === 'coordinator' || workerName === sessionId.toLowerCase()) {
        throw SwarmActionError.badRequest('禁止切换协调者自身模型，以保护 LLMnotBook 主会话授权')
      }
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'switchMemberModel')
      const p = args as unknown as SwarmRpcPayloads['switchMemberModel']
      const tierVal: ModelTier | undefined = p.tier === 'boost' || p.tier === 'default' ? p.tier : undefined
      return await deps.sessions.switchMemberModel(liveAgent, workerName, {
        tier: tierVal,
        provider: capText(p.provider, 64),
        model: capText(p.model, 128),
        reasoningEffort: capText(p.reasoningEffort, 32),
        pinSticky: p.pinSticky,
      })
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'router.importCcSwitch',
    auth: 'owner',
    bindings: { rpc: 'importCcSwitch' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const dbPath = capText(args.dbPath, 1_024)
      if (dbPath !== undefined) {
        const pathErr = validateSqliteDbPath(dbPath)
        if (pathErr !== undefined) {
          throw SwarmActionError.badRequest(`dbPath 路径非法：${pathErr}`)
        }
      }
      const dryRun = args.dryRun !== false
      const selectedIds = parseStringArrayOpt(args.selectedIds, 'selectedIds')
      return await deps.router.importFromCcSwitchDb({
        ...(dbPath !== undefined ? { dbPath } : {}),
        dryRun,
        ...(selectedIds !== undefined ? { selectedIds } : {}),
      })
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'member.relay',
    auth: 'owner',
    bindings: { rpc: 'relayToWorker' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const fromWorker = requireWorkerName(args.fromWorker, 'fromWorker')
      const liveAgent = requireLiveRootAgent(deps, sessionId, 'relayToWorker')
      const p = args as unknown as SwarmRpcPayloads['relayToWorker']
      return await deps.sessions.relayToWorker(liveAgent, {
        fromWorker,
        toWorker: parseOptionalWorkerName(p.toWorker),
        targetAgent: capText(p.targetAgent, 64),
        targetModel: capText(p.targetModel, 128),
        targetProvider: capText(p.targetProvider, 64),
        note: capText(p.note, 8_192),
        includeDiff: p.includeDiff,
        keepSource: p.keepSource,
      })
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'human.answerQuestion',
    auth: 'owner',
    bindings: { rpc: 'answerQuestion' },
    handler(raw) {
      const args = asPayloadRecord(raw)
      const sessionId = requireSessionId(args.sessionId)
      const questionId = capText(args.questionId, 128)
      if (questionId === undefined) {
        throw SwarmActionError.badRequest('questionId 必须为非空字符串')
      }
      const rawAnswer = typeof args.answer === 'string' ? args.answer.trim().slice(0, 8_192) : ''
      const selectedOptionIds = parseStringArrayOpt(args.selectedOptionIds, 'selectedOptionIds')
      const effectiveAnswer = rawAnswer || (selectedOptionIds?.join(', ') ?? '')
      if (!effectiveAnswer) {
        throw SwarmActionError.badRequest('answer 或 selectedOptionIds 不能为空')
      }
      const { liveAgent } = requireRootSession(deps, sessionId, 'answerQuestion')
      return deps.humanLoop.questions.answerQuestion({
        ctx: deps.ctx,
        sessionId,
        liveAgent,
        questionId,
        rawAnswer,
        selectedOptionIds,
      })
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'env.probeAgents',
    auth: 'owner',
    bindings: { rpc: 'probeAgents' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const includeWsl = typeof args.includeWsl === 'boolean' ? args.includeWsl : undefined
      const forceRefresh = args.forceRefresh === true
      const envState = await deps.envProbes.refresh({ forceRefresh, includeWsl })
      const reply: ProbeAgentsReply = {
        ok: true,
        agents: envState.agents,
        wsl: envState.wsl,
        pwsh: envState.pwsh,
        probedAt: Date.now(),
      }
      return reply
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'autoDispatch.evaluate',
    auth: 'owner',
    bindings: { rpc: 'evaluateAutoDispatch' },
    handler(raw) {
      const args = asPayloadRecord(raw)
      const prompt = capText(args.prompt, 16_384)
      if (prompt === undefined) {
        throw SwarmActionError.badRequest('prompt 必须为非空字符串')
      }
      const modeArg = args.mode
      if (modeArg !== undefined && modeArg !== 'off' && modeArg !== 'suggest' && modeArg !== 'auto') {
        throw SwarmActionError.badRequest("mode 必须为 'off'、'suggest' 或 'auto'")
      }
      const thresholdArg = args.threshold
      if (
        thresholdArg !== undefined
        && (typeof thresholdArg !== 'number' || !Number.isFinite(thresholdArg) || thresholdArg < 0 || thresholdArg > 100)
      ) {
        throw SwarmActionError.badRequest('threshold 必须为 0–100 的有效数字')
      }
      const sessionIdOpt = parseSessionIdOpt(args.sessionId) ?? undefined
      const resolvedSession = sessionIdOpt !== undefined ? deps.resolveSession(sessionIdOpt).session : undefined
      let safeCwdArg: string | undefined
      if (args.cwd !== undefined) {
        if (typeof args.cwd !== 'string' || args.cwd.includes('\0')) {
          throw SwarmActionError.badRequest('cwd 必须为不含 NUL 字节的有效路径字符串')
        }
        const trimmedCwd = args.cwd.trim()
        if (trimmedCwd.length > 1_024) {
          throw SwarmActionError.badRequest('cwd 长度超出限制（<=1024）')
        }
        if (trimmedCwd.startsWith('\\\\') || trimmedCwd.startsWith('//')) {
          throw SwarmActionError.badRequest('cwd 禁止使用 UNC 网络路径')
        }
        if (trimmedCwd.length > 0) {
          safeCwdArg = trimmedCwd
        }
      }
      const cwd = resolvedSession?.header.cwd ?? safeCwdArg
      const force = args.force === true
      const fromHandoff = args.fromHandoff === true
      const effectiveMode: AutoDispatchMode = modeArg ?? deps.autoDispatch.getEffectiveConfig().mode
      const decision = deps.autoDispatch.evaluate({
        prompt,
        ...(sessionIdOpt !== undefined ? { sessionId: sessionIdOpt } : {}),
        ...(cwd !== undefined ? { cwd } : {}),
        ...(modeArg !== undefined ? { modeOverride: modeArg } : {}),
        ...(thresholdArg !== undefined ? { thresholdOverride: Math.round(thresholdArg) } : {}),
        force,
        fromHandoff,
        source: 'rpc',
      })
      const reply: EvaluateAutoDispatchReply = { ok: true, mode: effectiveMode, decision }
      return reply
    },
  }, regOpts))

  disposers.push(actions.define({
    name: 'autoDispatch.setMode',
    auth: 'owner',
    bindings: { rpc: 'setAutoDispatchMode' },
    async handler(raw) {
      const args = asPayloadRecord(raw)
      const modeArg = args.mode
      if (modeArg !== 'off' && modeArg !== 'suggest' && modeArg !== 'auto') {
        throw SwarmActionError.badRequest("mode 必须为 'off'、'suggest' 或 'auto'")
      }
      if (
        args.threshold !== undefined
        && (typeof args.threshold !== 'number' || !Number.isFinite(args.threshold) || args.threshold < 0 || args.threshold > 100)
      ) {
        throw SwarmActionError.badRequest('threshold 必须为 0–100 的有效数字')
      }
      if (args.escalationEnabled !== undefined && typeof args.escalationEnabled !== 'boolean') {
        throw SwarmActionError.badRequest('escalationEnabled 必须为布尔值')
      }
      if (
        args.escalationContextTokens !== undefined
        && (typeof args.escalationContextTokens !== 'number' || !Number.isFinite(args.escalationContextTokens) || args.escalationContextTokens < 0)
      ) {
        throw SwarmActionError.badRequest('escalationContextTokens 必须为非负整数')
      }
      if (
        args.escalationTestFailures !== undefined
        && (typeof args.escalationTestFailures !== 'number' || !Number.isFinite(args.escalationTestFailures) || args.escalationTestFailures < 1)
      ) {
        throw SwarmActionError.badRequest('escalationTestFailures 必须为 >= 1 的整数')
      }
      const autoDispatch = deps.autoDispatch.updateRuntimeConfig({
        mode: modeArg,
        ...(typeof args.threshold === 'number' ? { threshold: args.threshold } : {}),
        ...(typeof args.escalationEnabled === 'boolean' ? { escalationEnabled: args.escalationEnabled } : {}),
        ...(typeof args.escalationContextTokens === 'number' ? { escalationContextTokens: args.escalationContextTokens } : {}),
        ...(typeof args.escalationTestFailures === 'number' ? { escalationTestFailures: args.escalationTestFailures } : {}),
      })

      let persisted = false
      let warning: string | undefined
      if (args.persist !== false) {
        const editor = deps.ctx.get('configEditor')
        if (editor !== undefined) {
          try {
            const entry = editor.entries().find(
              e => e.options.id === 'dsh-swarm' || e.options.name === 'dsh-swarm',
            )
            if (entry !== undefined) {
              await editor.edit(entry, current => ({
                ...current,
                autoDispatchMode: autoDispatch.mode,
                autoDispatchThreshold: autoDispatch.threshold,
                autoEscalationEnabled: autoDispatch.escalationEnabled,
                autoEscalationContextTokens: autoDispatch.escalationContextTokens,
                autoEscalationTestFailures: autoDispatch.escalationTestFailures,
              }))
              persisted = true
            } else {
              warning = '未在当前 profile 中找到 dsh-swarm 配置项，已仅在运行时生效。'
            }
          } catch (err) {
            warning = `配置持久化失败（已在运行时生效）：${err instanceof Error ? err.message : String(err)}`
          }
        } else {
          warning = '当前环境未挂载 configEditor，已仅在运行时生效。'
        }
      }

      const reply: SetAutoDispatchModeReply = {
        ok: true,
        autoDispatch,
        persisted,
        ...(warning !== undefined ? { warning } : {}),
      }
      return reply
    },
  }, regOpts))

  return disposers
}
