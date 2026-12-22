/**
 * Zero-token watchdog & budget circuit-breaker evaluator for live telemetry sessions.
 *
 * @module dsh-swarm/modules/telemetry-sse/watchdog
 */

import {
  DEFAULT_MAX_WORKER_STEPS,
  DEFAULT_OSCILLATION_FAILURE_THRESHOLD,
  DEFAULT_WORKER_SILENCE_TIMEOUT_MS,
  DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS,
} from '../../protocol/index.js'
import { computeDerivedMetrics } from './metrics.js'
import type {
  InternalSessionState,
  WatchdogAlert,
  WatchdogInspectOptions,
} from './types.js'

/** Evaluate silent workers, single-turn step ceilings, oscillation loops, and budget limits. */
export function evaluateSessionWatchdog(
  st: InternalSessionState,
  options: WatchdogInspectOptions,
  now: number,
): WatchdogAlert[] {
  const alerts: WatchdogAlert[] = []
  const silenceMs = Math.max(5_000, options.workerSilenceTimeoutMs ?? DEFAULT_WORKER_SILENCE_TIMEOUT_MS)
  const softSteps = Math.max(1, options.softHeartbeatSteps ?? DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS)
  const hardSteps = Math.max(softSteps, options.maxWorkerSteps ?? DEFAULT_MAX_WORKER_STEPS)
  const oscThreshold = Math.max(2, options.oscillationThreshold ?? DEFAULT_OSCILLATION_FAILURE_THRESHOLD)

  for (const rawName of options.workingMembers) {
    const name = rawName.toLowerCase()
    const w = st.workers.get(name)
    if (w === undefined) continue

    const silentFor = Math.max(0, now - w.lastActivityAt)
    if (silentFor >= silenceMs) {
      alerts.push({
        kind: 'silent_worker',
        member: name,
        silentMs: silentFor,
        detail: `成员 @${name} 已连续静默 ${Math.round(silentFor / 1000)}s 未产生工具或流式输出${w.currentTool ? `（停留在 ${w.currentTool}）` : ''}。`,
      })
    }

    if (w.step >= hardSteps) {
      alerts.push({
        kind: 'step_hard_limit',
        member: name,
        steps: w.step,
        detail: `成员 @${name} 单轮步数达到上限（${w.step}/${hardSteps}），疑似陷入循环。`,
      })
    } else if (w.step >= softSteps && w.softHeartbeatFiredTurnAt !== w.turnStartedAt) {
      w.softHeartbeatFiredTurnAt = w.turnStartedAt
      alerts.push({
        kind: 'step_soft_heartbeat',
        member: name,
        steps: w.step,
        detail: `成员 @${name} 单轮已执行 ${w.step} 步，建议立即汇报阶段进展或收敛收尾。`,
      })
    }

    if (w.oscillationCount >= oscThreshold && w.oscillationAlertedAtCount < w.oscillationCount) {
      w.oscillationAlertedAtCount = w.oscillationCount
      alerts.push({
        kind: 'oscillation_loop',
        member: name,
        oscillationCount: w.oscillationCount,
        detail: `成员 @${name} 同一测试/构建命令连续失败 ${w.oscillationCount} 次，疑似陷入改错振荡循环。`,
      })
    }
  }

  const derived = computeDerivedMetrics(st)
  if (derived.budgetPct >= 1) {
    alerts.push({
      kind: 'budget_exceeded',
      budgetPct: derived.budgetPct,
      detail: `协作已达到预算上限（${Math.round(derived.budgetPct * 100)}%），触发安全熔断暂停并保留所有工作树现场。`,
    })
  } else if (derived.budgetPct >= st.budget.warnRatio && !st.budget.warnEmitted) {
    st.budget.warnEmitted = true
    alerts.push({
      kind: 'budget_warn',
      budgetPct: derived.budgetPct,
      detail: `协作预算消耗已达 ${Math.round(derived.budgetPct * 100)}%，请尽快收敛验证并合入结果。`,
    })
  }

  return alerts
}
