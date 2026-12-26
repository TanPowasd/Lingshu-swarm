/**
 * Pure model, context-trimming, diff-brief, cross-env path, and sandbox/approval delegation helpers.
 * Reuses `execGitText` from `runners` and WSL helpers from `proc` (zero duplicate OS primitives).
 *
 * @module dsh-swarm/modules/orchestrator/helpers
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-cmdline'
import type { LlmFailure, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-user-approval'
import {
  DEFAULT_WSL_DISTRO,
  type ModelRoute,
  type RosterMember,
} from '../../protocol/index.js'
import { safeWslDistro, windowsPathToWslPath, wslPathToWindowsPath } from '../proc/index.js'
import { execGitText } from '../runners/index.js'
import type { LiveTelemetryHub } from '../telemetry-sse/index.js'
import { MAX_DIFF_BRIEF_BYTES, SAFE_GIT_SHA_RE, type AvailableModelEntry } from './types.js'

/** Trim a raw Session event prefix to the last balanced turn boundary for safe worker forking. */
export function trimToBalancedTurnBoundary(
  events: readonly SessionEvent[],
  maxCount?: number,
): SessionEvent[] {
  const limit = Math.min(events.length, maxCount ?? events.length)
  let inTurn = false
  let lastBalanced = 0
  for (let i = 0; i < limit; i++) {
    const ev = events[i]
    if (ev.type === 'turn/start') inTurn = true
    else if (ev.type === 'turn/end') {
      inTurn = false
      lastBalanced = i + 1
    } else if (!inTurn) lastBalanced = i + 1
  }
  return events.slice(0, lastBalanced)
}

/** Discover registered providers & catalog models from `ctx.llm`. */
export async function listAvailableModels(ctx: Context): Promise<AvailableModelEntry[]> {
  const providers = ctx.llm.listProviders()
  const entries: AvailableModelEntry[] = []
  for (const p of providers) {
    let models
    try {
      models = await ctx.llm.listModels(p.id)
    } catch {
      continue
    }
    for (const m of models) {
      let reasoningEfforts: readonly string[] | undefined
      let contextWindow: number | undefined
      try {
        const info = await ctx.llm.resolveModelInfo(p.id, m.id)
        if (info.reasoning?.efforts.length) reasoningEfforts = info.reasoning.efforts.map(e => String(e.id))
        if (info.context?.contextWindow !== undefined) contextWindow = info.context.contextWindow
      } catch {
        // Optional metadata
      }
      entries.push({
        provider: p.id, model: m.id, name: m.name,
        ...(reasoningEfforts !== undefined ? { reasoningEfforts } : {}),
        ...(contextWindow !== undefined ? { contextWindow } : {}),
      })
    }
  }
  return entries
}

export function toModelSelection(route: ModelRoute): ModelSelection {
  return {
    provider: route.provider,
    model: route.model,
    ...(route.reasoningEffort !== undefined && route.reasoningEffort.length > 0
      ? { reasoningEffort: brandString<ReasoningEffortId>(route.reasoningEffort) }
      : {}),
  }
}

export function fromModelSelection(sel: Readonly<ModelSelection>): ModelRoute {
  return {
    provider: sel.provider,
    model: sel.model,
    ...(sel.reasoningEffort !== undefined ? { reasoningEffort: String(sel.reasoningEffort) } : {}),
  }
}

export function routesEqual(a: ModelRoute | undefined, b: ModelRoute | undefined): boolean {
  if (a === undefined || b === undefined) return false
  return a.provider === b.provider && a.model === b.model
}

export function isFailoverEligibleFailure(failure: LlmFailure): boolean {
  if (failure.status === 429 || failure.status === 502 || failure.status === 503 || failure.status === 529) {
    return true
  }
  const code = failure.code.toUpperCase()
  return (
    code === 'RATE_LIMIT'
    || code === 'QUOTA_EXCEEDED'
    || code === 'QUOTA'
    || code === 'OVERLOADED'
    || code === 'SERVICE_UNAVAILABLE'
    || code === 'BAD_GATEWAY'
    || code === 'GATEWAY_TIMEOUT'
    || code.includes('QUOTA')
    || code.includes('OVERLOAD')
    || code.includes('429')
  )
}

export function parseModelSpec(spec: string, fallbackProvider: string, defaultEffort?: string): ModelRoute {
  const trimmed = spec.trim()
  const slash = trimmed.indexOf('/')
  if (slash > 0 && slash < trimmed.length - 1) {
    return {
      provider: trimmed.slice(0, slash),
      model: trimmed.slice(slash + 1),
      ...(defaultEffort ? { reasoningEffort: defaultEffort } : {}),
    }
  }
  return {
    provider: fallbackProvider,
    model: trimmed,
    ...(defaultEffort ? { reasoningEffort: defaultEffort } : {}),
  }
}

export function supportsToolCalling(info: unknown): boolean {
  if (typeof info !== 'object' || info === null) return true
  if ('toolCalling' in info && info.toolCalling === false) return false
  if ('supportsTools' in info && info.supportsTools === false) return false
  if ('tools' in info && info.tools === false) return false
  if ('capabilities' in info && typeof info.capabilities === 'object' && info.capabilities !== null) {
    const caps = info.capabilities
    if ('toolCalling' in caps && caps.toolCalling === false) return false
    if ('tools' in caps && caps.tools === false) return false
  }
  return true
}

export function extractToolTargetSummary(rawArgs: unknown): string {
  if (rawArgs === undefined || rawArgs === null) return ''
  let parsed: unknown = rawArgs
  if (typeof rawArgs === 'string') {
    if (!rawArgs) return ''
    try {
      parsed = JSON.parse(rawArgs)
    } catch {
      return rawArgs.slice(0, 120)
    }
  }
  if (typeof parsed === 'string') return parsed.slice(0, 120)
  if (typeof parsed !== 'object' || parsed === null) return ''
  const obj = parsed as Record<string, unknown>
  for (const key of ['command', 'CommandLine', 'cmd', 'path', 'Path', 'file_path', 'filePath', 'pattern', 'query', 'action', 'name', 'url', 'text']) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim().length > 0) return val.trim().slice(0, 160)
  }
  return ''
}

export async function buildReadOnlyDiffBrief(
  sourceMember: RosterMember,
  explicitSummary?: string,
  wslDistro?: string,
): Promise<string> {
  return buildDiffBrief(sourceMember, 'review', wslDistro, explicitSummary)
}

export async function buildDiffBrief(
  sourceMember: RosterMember,
  purpose: 'review' | 'relay',
  wslDistro?: string,
  explicitSummary?: string,
): Promise<string> {
  const parts: string[] = purpose === 'relay' ? [
    `[接力改动快照 · 来源 @${sourceMember.name}] 以下仅供核对，先检查工作树现状，保留已有改动。`,
  ] : [
    `[独立只读 Diff 复核上下文 · 来源 @${sourceMember.name}]`,
    '你是干净会话的独立复核者（未继承原作者第一人称历史），请以对抗视角独立审查变更是否存在缺陷、边界漏洞、安全隐患或违背契约之处。',
  ]
  if (sourceMember.ownedPaths && sourceMember.ownedPaths.length > 0) {
    parts.push(`职责路径契约：${sourceMember.ownedPaths.join(', ')}`)
  }
  if (explicitSummary !== undefined && explicitSummary.trim().length > 0) {
    parts.push(explicitSummary.trim().slice(0, MAX_DIFF_BRIEF_BYTES))
    return parts.join('\n\n')
  }
  if (sourceMember.workspacePath.length > 0) {
    const wslTarget = sourceMember.agentEnv === 'wsl' && process.platform === 'win32'
      ? { distro: wslDistro, workspacePath: sourceMember.workspacePath }
      : undefined
    const statusRes = await execGitText(sourceMember.workspacePath, ['status', '--short'], wslTarget)
    const diffArgs = sourceMember.baseSha && SAFE_GIT_SHA_RE.test(sourceMember.baseSha)
      ? ['diff', sourceMember.baseSha]
      : ['diff']
    const diffRes = await execGitText(sourceMember.workspacePath, diffArgs, wslTarget)
    if (statusRes.code === 0 && statusRes.stdout.trim().length > 0) {
      parts.push(`变更文件列表：\n\`\`\`\n${statusRes.stdout.trim().slice(0, 4_096)}\n\`\`\``)
    }
    if (diffRes.code === 0 && diffRes.stdout.trim().length > 0) {
      const capped = diffRes.stdout.length > MAX_DIFF_BRIEF_BYTES
        ? `${diffRes.stdout.slice(0, MAX_DIFF_BRIEF_BYTES)}\n…（diff 已截断，如需全文请自行只读检查工作树 ${sourceMember.workspacePath}）`
        : diffRes.stdout
      parts.push(`Git Diff：\n\`\`\`diff\n${capped}\n\`\`\``)
    }
  }
  return parts.join('\n\n')
}

export function resolveCrossEnvPaths(params: {
  readonly source: RosterMember
  readonly targetIsWsl: boolean
  readonly wslDistro?: string
  readonly explicitWorkspacePath?: string
  readonly explicitWslWorkspacePath?: string
}): { readonly targetHostPath: string; readonly targetWslPath?: string } {
  const sourceIsWsl = params.source.agentEnv === 'wsl'
  const distro = safeWslDistro(params.wslDistro)
  let targetHostPath = params.explicitWorkspacePath?.trim() || params.source.workspacePath
  if (!params.explicitWorkspacePath?.trim() && sourceIsWsl && !params.targetIsWsl && process.platform === 'win32') {
    const cleaned = params.source.workspacePath.trim().replace(/\\/g, '/')
    if (distro === DEFAULT_WSL_DISTRO || /^\/mnt\/[a-zA-Z](?:\/|$)/.test(cleaned)) {
      targetHostPath = wslPathToWindowsPath(params.source.workspacePath)
    } else if (cleaned.startsWith('/')) {
      targetHostPath = `\\\\wsl.localhost\\${distro}${cleaned.replace(/\//g, '\\')}`
    }
  }
  const targetWslPath = params.targetIsWsl
    ? (params.explicitWslWorkspacePath?.trim()
      || (sourceIsWsl
        ? params.source.workspacePath
        : (process.platform === 'win32' ? windowsPathToWslPath(params.source.workspacePath) : params.source.workspacePath)))
    : undefined
  return { targetHostPath, targetWslPath }
}

export function detectNotebookRecall(rootAgent: Agent): boolean {
  try {
    return rootAgent.ctx.tools.get('notebook_recall', rootAgent) !== undefined
  } catch {
    return false
  }
}

export function applyDelegatedSandboxAndApproval(
  ctx: Context,
  telemetry: LiveTelemetryHub | undefined,
  rootAgent: Agent,
  workerAgent: Agent,
  member: RosterMember,
): void {
  const sandboxPolicy = ctx.get('sandboxPolicy')
  if (sandboxPolicy !== undefined) {
    let targetMode: 'read-only' | 'workspace-write' = 'workspace-write'
    if (member.role === 'verifier' || member.role === 'critic') targetMode = 'read-only'
    else {
      try {
        if (sandboxPolicy.overrideOf(rootAgent.session) === 'read-only') targetMode = 'read-only'
      } catch {
        // Keep default 'workspace-write'
      }
    }
    try {
      workerAgent.session.append('sandbox/mode', { mode: targetMode, source: 'delegation' })
    } catch {
      // Graceful no-op in minimal mock tests
    }
  }
  const approval = ctx.get('approval')
  if (approval !== undefined) {
    const isHeadless = ctx.get('appExit') !== undefined && ctx.get('webServer') === undefined
    let rootPolicy: 'ask' | 'never' | undefined
    try {
      rootPolicy = approval.overrideOf(rootAgent.session)
    } catch {
      rootPolicy = undefined
    }
    const targetPolicy: 'ask' | 'never' = !isHeadless && telemetry !== undefined && rootPolicy !== 'never'
      ? 'ask'
      : 'never'
    try {
      workerAgent.session.append('approval/policy', { policy: targetPolicy, source: 'delegation' })
    } catch {
      // Graceful no-op in minimal mock tests
    }
  }
}
