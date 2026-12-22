/**
 * Solo-session dynamic escalation monitor (`AutoEscalationMonitor`).
 * Subscribes strictly through `DshHookGateway` (`phase: 'telemetry'`) and emits
 * deduplicated, cooldown-gated `AutoEscalationSignal` alerts when a solo session
 * bloats past `autoEscalationContextTokens` or oscillates on repeated test failures.
 *
 * @module dsh-swarm/modules/auto-dispatch/escalation
 */

import type { DshHookGateway, ScopeId } from '../../kernel/index.js'
import type { AutoDispatchConfigSummary, AutoEscalationSignal, AutoEscalationTrigger } from '../../protocol/index.js'
import { isLikelyTestToolCall } from '../telemetry-sse/index.js'

const ESCALATION_COOLDOWN_MS = 15 * 60_000
const EXTRA_TEST_CMD_RE = /\b(?:node\s+--test|npm\s+run\s+(?:test|build|typecheck|check|lint)|pnpm\s+(?:test|build|typecheck|check|lint))\b/i
const SHELL_TOOL_NAMES = new Set(['bash', 'pwsh', 'run_command', 'shell'])

export interface AutoEscalationMonitorOptions {
  readonly hooks: DshHookGateway
  readonly scope: ScopeId
  readonly getConfig: () => AutoDispatchConfigSummary
  readonly isSwarmActive: (sessionId: string) => boolean
  readonly onSignal: (signal: AutoEscalationSignal) => void
  readonly now?: () => number
}

function extractCommandString(args: unknown): string {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return ''
  const rec = args as Record<string, unknown>
  for (const key of ['command', 'CommandLine', 'cmd']) {
    const val = rec[key]
    if (typeof val === 'string' && val.trim().length > 0) return val.trim().slice(0, 160)
  }
  return ''
}

function isVerificationCommand(toolName: string, command: string): boolean {
  if (isLikelyTestToolCall(toolName, command)) return true
  return SHELL_TOOL_NAMES.has(toolName.toLowerCase()) && EXTRA_TEST_CMD_RE.test(command)
}

function readContextTokensFromUsage(usage: unknown): number | undefined {
  if (typeof usage !== 'object' || usage === null || Array.isArray(usage)) return undefined
  const u = usage as Record<string, unknown>
  const input = typeof u.inputTokens === 'number' && Number.isFinite(u.inputTokens) ? Math.max(0, Math.trunc(u.inputTokens)) : undefined
  if (input === undefined) return undefined
  const cacheRead = typeof u.cacheReadTokens === 'number' && Number.isFinite(u.cacheReadTokens) ? Math.max(0, Math.trunc(u.cacheReadTokens)) : 0
  const cacheWrite = typeof u.cacheWriteTokens === 'number' && Number.isFinite(u.cacheWriteTokens) ? Math.max(0, Math.trunc(u.cacheWriteTokens)) : 0
  return input + cacheRead + cacheWrite
}

/** Observes non-swarm root sessions for context bloat and repeated test-failure oscillation. */
export class AutoEscalationMonitor {
  private readonly disposers: Array<() => void> = []
  private readonly failCounts = new Map<string, Map<string, number>>()
  private readonly lastFiredAt = new Map<string, number>()
  private readonly now: () => number

  constructor(private readonly options: AutoEscalationMonitorOptions) {
    this.now = options.now ?? (() => Date.now())
    this.install()
  }

  private cooldownKey(sessionId: string, trigger: AutoEscalationTrigger): string {
    return `${sessionId}::${trigger}`
  }

  private canFire(sessionId: string, trigger: AutoEscalationTrigger, ts: number): boolean {
    const prev = this.lastFiredAt.get(this.cooldownKey(sessionId, trigger))
    if (prev !== undefined && ts - prev < ESCALATION_COOLDOWN_MS) return false
    return true
  }

  private emitSignal(signal: AutoEscalationSignal): void {
    this.lastFiredAt.set(this.cooldownKey(signal.sessionId, signal.trigger), signal.triggeredAt)
    this.options.onSignal(signal)
  }

  private isEligibleSession(sessionId: string, origin: string | undefined): boolean {
    if (origin === 'side' || origin === 'subagent') return false
    const cfg = this.options.getConfig()
    if (!cfg.escalationEnabled || cfg.mode === 'off') return false
    if (this.options.isSwarmActive(sessionId)) return false
    return true
  }

  private install(): void {
    this.disposers.push(
      this.options.hooks.on('session/event', (session, event) => {
        if (event.type !== 'assistant/message') return
        if (!this.isEligibleSession(session.id, session.header.origin)) return
        const ctxTokens = readContextTokensFromUsage(event.data.usage)
        if (ctxTokens === undefined) return
        const cfg = this.options.getConfig()
        const ts = this.now()
        if (ctxTokens >= cfg.escalationContextTokens && this.canFire(session.id, 'context_bloat', ts)) {
          this.emitSignal({
            sessionId: session.id,
            trigger: 'context_bloat',
            reason: `单代理当前请求上下文已达 ${ctxTokens.toLocaleString('en-US')} tokens（阈值 ${cfg.escalationContextTokens.toLocaleString('en-US')}），建议切换 Swarm 隔离工作树降低上下文污染。`,
            contextTokens: ctxTokens,
            recommendedMode: 'teamwork',
            recommendedWorkers: 3,
            suggestedCommand: '/handoff --team 继续完成当前任务并隔离验证',
            triggeredAt: ts,
          })
        }
      }, { phase: 'telemetry', scope: this.options.scope, label: 'auto-dispatch:session-tokens' }),
    )

    this.disposers.push(
      this.options.hooks.on('tools/result', (exec, result) => {
        const agent = exec.agent
        if (agent === undefined) return
        if (!this.isEligibleSession(agent.id, agent.session.header.origin)) return
        const command = extractCommandString(exec.arguments)
        if (!isVerificationCommand(exec.name, command)) return
        const sig = `${exec.name.toLowerCase()}:${command.slice(0, 120)}`
        let map = this.failCounts.get(agent.id)
        if (!result.isError) {
          map?.delete(sig)
          if (map !== undefined && map.size === 0) this.failCounts.delete(agent.id)
          return
        }
        if (map === undefined) {
          map = new Map()
          this.failCounts.set(agent.id, map)
        }
        const count = (map.get(sig) ?? 0) + 1
        map.set(sig, count)
        const cfg = this.options.getConfig()
        const ts = this.now()
        if (count >= cfg.escalationTestFailures && this.canFire(agent.id, 'test_oscillation', ts)) {
          this.emitSignal({
            sessionId: agent.id,
            trigger: 'test_oscillation',
            reason: `验证命令连续失败 ${count} 次（\`${command.slice(0, 80)}\`），建议升级 Swarm 启动独立只读审查与隔离修复。`,
            consecutiveTestFailures: count,
            failingCommand: command.slice(0, 160),
            recommendedMode: 'boost',
            recommendedWorkers: 2,
            suggestedCommand: '/handoff --boost 独立排查并修复连续失败的验证命令',
            triggeredAt: ts,
          })
        }
      }, { phase: 'telemetry', scope: this.options.scope, label: 'auto-dispatch:tool-result' }),
    )
  }

  clearSession(sessionId: string): void {
    this.failCounts.delete(sessionId)
    this.lastFiredAt.delete(this.cooldownKey(sessionId, 'context_bloat'))
    this.lastFiredAt.delete(this.cooldownKey(sessionId, 'test_oscillation'))
  }

  dispose(): void {
    for (const d of this.disposers.reverse()) {
      try { d() } catch { /* ignore */ }
    }
    this.disposers.length = 0
    this.failCounts.clear()
    this.lastFiredAt.clear()
  }
}
