/**
 * 3-tier model routing, capability-aware failover route selection, hot model switching,
 * and automatic Boost escalation after verification rejections.
 *
 * @module dsh-swarm/modules/orchestrator/failover
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  AUTO_BOOST_FAILURE_THRESHOLD,
  type ModelRoute,
  type ModelTier,
  type RosterMember,
  type SwitchMemberModelReply,
  type WorkerRole,
} from '../../protocol/index.js'
import { routeKeyOf } from '../router/index.js'
import {
  listAvailableModels,
  parseModelSpec,
  routesEqual,
  supportsToolCalling,
  toModelSelection,
} from './helpers.js'
import {
  REASONING_MODEL_RE,
  type FailureEscalationResult,
  type OrchestratorContext,
  type ResolvedModelResult,
} from './types.js'

export async function resolveModelForRoleWithMeta(
  oc: OrchestratorContext,
  rootAgent: Agent,
  role: WorkerRole,
  tier: ModelTier,
  explicitModel?: string,
): Promise<ResolvedModelResult> {
  const cfg = oc.getConfig()
  const router = oc.getRouter()
  const preset = router?.getActivePreset()
  const effectiveWorkerModel = preset?.workerModel ?? cfg.workerModel
  const effectiveWorkerProvider = preset?.workerProvider ?? cfg.workerProvider
  const effectiveWorkerEffort = preset?.workerReasoningEffort ?? cfg.workerReasoningEffort
  const effectiveBoostModel = preset?.boostModel ?? cfg.boostModel
  const effectiveBoostProvider = preset?.boostProvider ?? cfg.boostProvider
  const effectiveBoostEffort = preset?.boostReasoningEffort ?? cfg.boostReasoningEffort
  const baseline = oc.getRootBaselineRoute(rootAgent)
  const wantsBoost = tier === 'boost' || role === 'verifier' || role === 'critic'

  let workerBaseline = baseline
  if (effectiveWorkerModel !== undefined && effectiveWorkerModel.trim().length > 0) {
    const workerCandidate = parseModelSpec(
      effectiveWorkerModel,
      effectiveWorkerProvider ?? baseline.provider,
      effectiveWorkerEffort,
    )
    if (
      oc.isProviderRegistered(workerCandidate.provider)
      && (router === undefined || router.isAllowedByAllowlist(workerCandidate.provider, workerCandidate.model))
    ) {
      workerBaseline = workerCandidate
    }
  }

  if (explicitModel !== undefined && explicitModel.trim().length > 0) {
    const route = parseModelSpec(
      explicitModel,
      baseline.provider,
      wantsBoost ? effectiveBoostEffort : effectiveWorkerEffort ?? baseline.reasoningEffort,
    )
    const distinct = !routesEqual(route, workerBaseline)
      || (route.reasoningEffort !== undefined && route.reasoningEffort !== workerBaseline.reasoningEffort)
    return { route, boostEffective: wantsBoost ? distinct : false, routingTier: wantsBoost ? 'boost' : 'worker' }
  }

  if (!wantsBoost) {
    return { route: workerBaseline, boostEffective: false, routingTier: 'worker' }
  }

  if (effectiveBoostModel !== undefined && effectiveBoostModel.trim().length > 0) {
    const candidate = parseModelSpec(
      effectiveBoostModel,
      effectiveBoostProvider ?? baseline.provider,
      effectiveBoostEffort,
    )
    if (
      oc.isProviderRegistered(candidate.provider)
      && (router === undefined || router.isAllowedByAllowlist(candidate.provider, candidate.model))
    ) {
      const distinct = !routesEqual(candidate, workerBaseline)
        || (candidate.reasoningEffort !== undefined && candidate.reasoningEffort !== workerBaseline.reasoningEffort)
      return { route: candidate, boostEffective: distinct, routingTier: 'boost' }
    }
  }

  if (effectiveBoostEffort !== undefined && effectiveBoostEffort.length > 0) {
    const candidate: ModelRoute = { ...baseline, reasoningEffort: effectiveBoostEffort }
    const effective = effectiveBoostEffort !== workerBaseline.reasoningEffort || !routesEqual(baseline, workerBaseline)
    return { route: candidate, boostEffective: effective, routingTier: 'boost' }
  }

  try {
    const info = await oc.ctx.llm.resolveModelInfo(baseline.provider, baseline.model)
    const efforts = info.reasoning?.efforts
    if (efforts !== undefined && efforts.length > 0) {
      const highest = String(efforts[efforts.length - 1].id)
      if (highest !== baseline.reasoningEffort) {
        return { route: { ...baseline, reasoningEffort: highest }, boostEffective: true, routingTier: 'boost' }
      }
    }
  } catch {
    // Continue to same-provider reasoning model scan
  }

  try {
    const models = await oc.ctx.llm.listModels(baseline.provider)
    const stronger = models.find(m => m.id !== baseline.model && REASONING_MODEL_RE.test(`${m.id} ${m.name}`))
    if (stronger !== undefined) {
      return { route: { provider: baseline.provider, model: stronger.id }, boostEffective: true, routingTier: 'boost' }
    }
  } catch {
    // Fall through to baseline
  }

  return { route: baseline, boostEffective: !routesEqual(baseline, workerBaseline), routingTier: 'boost' }
}

export async function selectFailoverRoute(
  oc: OrchestratorContext,
  rootAgent: Agent,
  role: WorkerRole,
  failed: ModelRoute,
  minContextTokens = 0,
): Promise<ModelRoute | undefined> {
  const now = Date.now()
  const cfg = oc.getConfig()
  const router = oc.getRouter()
  const baseline = oc.getRootBaselineRoute(rootAgent)
  const checked = new Set<string>()

  const isEligible = async (candidate: ModelRoute): Promise<boolean> => {
    const k = routeKeyOf(candidate.provider, candidate.model)
    if (checked.has(k)) return false
    checked.add(k)
    if (candidate.provider === failed.provider && candidate.model === failed.model) return false
    const until = oc.cooldowns.get(k)
    if (until !== undefined && until > now) return false
    if (!oc.isProviderRegistered(candidate.provider)) return false
    if (router !== undefined && !router.canAttemptRoute(candidate.provider, candidate.model, now)) return false
    try {
      const info = await oc.ctx.llm.resolveModelInfo(candidate.provider, candidate.model)
      if (!supportsToolCalling(info)) return false
      if (minContextTokens > 0 && info.context?.contextWindow !== undefined && info.context.contextWindow < minContextTokens) {
        return false
      }
    } catch {
      // Optional metadata
    }
    return true
  }

  const presetChain = router?.getActivePreset()?.fallbackChain
  const activeFallbackChain = presetChain !== undefined && presetChain.length > 0 ? presetChain : cfg.fallbackChain
  if (activeFallbackChain !== undefined && activeFallbackChain.length > 0) {
    for (const spec of activeFallbackChain) {
      if (!spec.trim()) continue
      const candidate = parseModelSpec(spec, baseline.provider)
      if (await isEligible(candidate)) return candidate
    }
  }
  if (await isEligible(baseline)) return baseline
  const boostCandidate = (await resolveModelForRoleWithMeta(oc, rootAgent, role, 'boost')).route
  if (await isEligible(boostCandidate)) return boostCandidate
  const catalog = await listAvailableModels(oc.ctx)
  for (const entry of catalog) {
    const candidate: ModelRoute = { provider: entry.provider, model: entry.model }
    if (await isEligible(candidate)) return candidate
  }
  return undefined
}

export async function switchWorkerModelImpl(
  oc: OrchestratorContext,
  rootAgent: Agent,
  memberName: string,
  target: { tier?: ModelTier; model?: string; provider?: string; reasoningEffort?: string; pinSticky?: boolean },
): Promise<{ member: RosterMember; model: ModelRoute; boostEffective: boolean }> {
  const name = memberName.toLowerCase()
  if (name === 'coordinator' || name === String(rootAgent.id).toLowerCase()) {
    throw new Error('dsh-swarm: 禁止切换根协调者模型（以保护 LLMnotBook 的主代理模型路由授权）；仅可切换 worker/verifier/critic 成员模型。')
  }
  const state = oc.store.getState(rootAgent.session)
  if (state === null) throw new Error('dsh-swarm: no active handoff state')
  const member = state.members.find(m => m.name === name)
  if (member === undefined || member.role === 'coordinator') {
    throw new Error(`dsh-swarm: unknown worker "${memberName}"`)
  }
  if (member.state === 'killed') {
    throw new Error(`dsh-swarm: cannot switch model of permanently killed member "${name}"`)
  }

  const nextTier: ModelTier = target.tier ?? member.tier
  let nextRoute: ModelRoute
  let boostEffective = member.boostEffective ?? false

  if (target.model !== undefined && target.model.trim().length > 0) {
    const baseProvider = target.provider ?? member.model?.provider ?? oc.getRootBaselineRoute(rootAgent).provider
    nextRoute = parseModelSpec(target.model, baseProvider, target.reasoningEffort)
    boostEffective = nextTier === 'boost'
      ? (!routesEqual(nextRoute, member.model) || nextRoute.reasoningEffort !== member.model?.reasoningEffort)
      : false
  } else if (target.tier !== undefined) {
    const resolved = await resolveModelForRoleWithMeta(oc, rootAgent, member.role, nextTier)
    nextRoute = target.reasoningEffort !== undefined
      ? { ...resolved.route, reasoningEffort: target.reasoningEffort }
      : resolved.route
    boostEffective = nextTier === 'boost' ? resolved.boostEffective : false
  } else if (target.reasoningEffort !== undefined && member.model !== undefined) {
    nextRoute = { ...member.model, reasoningEffort: target.reasoningEffort }
    boostEffective = nextTier === 'boost' && target.reasoningEffort !== member.model.reasoningEffort
  } else {
    throw new Error('dsh-swarm: switchWorkerModel requires tier, model, or reasoningEffort')
  }

  const router = oc.getRouter()
  if (router !== undefined && !router.isAllowedByAllowlist(nextRoute.provider, nextRoute.model)) {
    throw new Error(`dsh-swarm: route "${nextRoute.provider}/${nextRoute.model}" is blocked by modelAllowlist`)
  }

  const liveAgent = oc.getLiveWorker(rootAgent.id, name)
  if (liveAgent !== undefined) liveAgent.model.select(toModelSelection(nextRoute))

  const now = Date.now()
  const stickyRouteKey = target.pinSticky !== false ? routeKeyOf(nextRoute.provider, nextRoute.model) : undefined
  const { stickyRouteKey: _prevSticky, ...memberWithoutSticky } = member
  const updated: RosterMember = {
    ...memberWithoutSticky,
    tier: nextTier,
    model: nextRoute,
    routeProvider: nextRoute.provider,
    routeModel: nextRoute.model,
    ...(stickyRouteKey !== undefined ? { stickyRouteKey } : {}),
    boostEffective,
    updatedAt: now,
  }
  const incrementBoost = nextTier === 'boost' && member.tier !== 'boost' ? 1 : 0
  oc.store.patchMember(
    rootAgent.session,
    state.handoffId,
    name,
    {
      tier: nextTier,
      model: nextRoute,
      routeProvider: nextRoute.provider,
      routeModel: nextRoute.model,
      stickyRouteKey: stickyRouteKey ?? '',
      boostEffective,
    },
    incrementBoost > 0 ? { boostEscalations: incrementBoost } : undefined,
    now,
  )
  return { member: updated, model: nextRoute, boostEffective }
}

export async function switchMemberModelImpl(
  oc: OrchestratorContext,
  rootAgent: Agent,
  memberName: string,
  target: { tier?: ModelTier; model?: string; provider?: string; reasoningEffort?: string; pinSticky?: boolean },
): Promise<SwitchMemberModelReply> {
  const name = memberName.toLowerCase()
  const prev = oc.store.getState(rootAgent.session)?.members.find(m => m.name === name)?.model
  try {
    const res = await switchWorkerModelImpl(oc, rootAgent, name, target)
    const stickyRouteKey = target.pinSticky === false ? undefined : routeKeyOf(res.model.provider, res.model.model)
    return {
      ok: true, workerName: name, member: res.member, model: res.model,
      ...(prev !== undefined ? { previousModel: prev } : {}),
      ...(stickyRouteKey !== undefined ? { stickyRouteKey } : {}),
    }
  } catch (err) {
    return { ok: false, workerName: name, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function recordFailureAndEscalateImpl(
  oc: OrchestratorContext,
  rootAgent: Agent,
  memberName: string,
  options?: { readonly taskId?: string; readonly forceBoost?: boolean },
): Promise<FailureEscalationResult> {
  const name = memberName.toLowerCase()
  const key = oc.keyOf(rootAgent.id, name)
  let attempts = (oc.memberFailureCounts.get(key) ?? 0) + 1
  oc.memberFailureCounts.set(key, attempts)
  if (options?.taskId !== undefined) {
    const taskResult = oc.store.recordTaskFailure(rootAgent.session, options.taskId)
    if (taskResult.task !== undefined) {
      attempts = Math.max(attempts, taskResult.task.attempts)
      oc.memberFailureCounts.set(key, attempts)
    }
  }
  const shouldBoost = options?.forceBoost === true || attempts >= AUTO_BOOST_FAILURE_THRESHOLD
  if (!shouldBoost || name === 'coordinator') return { attempts, shouldBoost, escalated: false }
  const state = oc.store.getState(rootAgent.session)
  const member = state?.members.find(m => m.name === name)
  if (member === undefined || member.role === 'coordinator' || member.state === 'killed') {
    return { attempts, shouldBoost, escalated: false }
  }
  if (member.tier === 'boost' && options?.forceBoost !== true) {
    return { attempts, shouldBoost: true, escalated: false, member, model: member.model, boostEffective: member.boostEffective }
  }
  const switched = await switchWorkerModelImpl(oc, rootAgent, name, { tier: 'boost' })
  return {
    attempts, shouldBoost: true, escalated: true,
    member: switched.member, model: switched.model, boostEffective: switched.boostEffective,
  }
}
