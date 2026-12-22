/**
 * Pure CLI command builder, NDJSON stream event normalizer, and host/WSL2 Agent runtime prober.
 * Reuses all OS primitives exclusively from `src/modules/proc`.
 *
 * @module dsh-swarm/modules/runners/cli-command
 */

import { execFile } from 'node:child_process'
import type {
  AgentRuntimeInfo,
  ExternalAgentKind,
  ParsedAgentRuntime,
} from '../../protocol/index.js'
import {
  buildWslInvocation,
  resolveWin32Command,
  safeWslDistro,
  scrubExternalEnv,
  shellQuotePosix,
} from '../proc/index.js'
import type { CliCommandPlan, ParsedStreamEvent, ProbeAgentsOptions } from './types.js'

const DEFAULT_AGENT_PROBE_TTL_MS = 60_000

const AGENT_STRENGTHS_ZH: Record<Exclude<ExternalAgentKind, 'acp'>, string> = {
  dsh: '原生深度集成、共享 DSH 工具与零开销工作树',
  claude: '擅长复杂架构重构、长上下文与高质感 UI 实现',
  codex: '擅长算法排查、严谨单测编写与独立验收审校',
  gemini: '擅长多模态阅读、文档综合与大跨度检索',
  opencode: '轻量开源多模型 CLI 执行体',
}

export function buildCliCommand(
  rawSpec: ParsedAgentRuntime,
  options: {
    readonly prompt: string
    readonly readOnly: boolean
    readonly resumeId?: string
    readonly wslWorkspacePath?: string
    readonly wslDistro?: string
    readonly baseEnv?: NodeJS.ProcessEnv
  },
): CliCommandPlan {
  const env = scrubExternalEnv(rawSpec.kind, options.baseEnv)
  const useWsl = rawSpec.env === 'wsl' && process.platform === 'win32'

  let innerExecutable: string
  let innerArgs: string[]

  switch (rawSpec.kind) {
    case 'claude':
      innerExecutable = 'claude'
      innerArgs = [
        '-p', options.prompt,
        '--output-format', 'stream-json',
        '--verbose',
        ...(options.readOnly
          ? ['--permission-mode', 'plan', '--allowed-tools', 'Read,Grep,Glob,Bash(git diff *)']
          : ['--permission-mode', 'acceptEdits']),
        ...(options.resumeId ? ['--resume', options.resumeId] : []),
      ]
      break
    case 'codex':
      innerExecutable = 'codex'
      innerArgs = [
        'exec',
        '--json',
        '--sandbox', options.readOnly ? 'read-only' : 'workspace-write',
        ...(options.resumeId ? ['resume', options.resumeId, options.prompt] : [options.prompt]),
      ]
      break
    case 'gemini':
      innerExecutable = 'gemini'
      innerArgs = [
        '-p', options.prompt,
        '--output-format', 'stream-json',
        ...(options.resumeId ? ['--resume', options.resumeId] : []),
      ]
      break
    case 'opencode':
      innerExecutable = 'opencode'
      innerArgs = [
        'run',
        '--format', 'json',
        ...(options.resumeId ? ['--session', options.resumeId] : []),
        options.prompt,
      ]
      break
    case 'acp':
      innerExecutable = rawSpec.acpServerId ?? 'acp-agent'
      innerArgs = []
      break
    case 'dsh':
      innerExecutable = 'dsh'
      innerArgs = useWsl
        ? [
          '--profile', 'headless',
          '--json',
          '--permission-mode', options.readOnly ? 'read-only' : 'workspace-write',
          '--approval-policy', 'never',
          ...(options.resumeId ? ['--session-id', options.resumeId] : []),
          '--',
          options.prompt,
        ]
        : [options.prompt]
      break
  }

  if (useWsl) {
    const distro = safeWslDistro(options.wslDistro)
    const cdPath = options.wslWorkspacePath?.trim()
    const cleanRootExpr = '${LINGSHU_WSL_CLEAN_ROOT:-$HOME/.lingshu-swarm-clean}'
    const quotedArgs = innerArgs.map(shellQuotePosix).join(' ')
    const bashScript = rawSpec.kind === 'dsh'
      ? `clean="${cleanRootExpr}"; export PATH="$clean/node/bin:$PATH"; if [ -x "$clean/node/bin/node" ] && [ -f "$clean/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js" ]; then exec "$clean/node/bin/node" "$clean/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js" ${quotedArgs}; else exec dsh ${quotedArgs}; fi`
      : `export PATH="${cleanRootExpr}/node/bin:$PATH"; exec ${[innerExecutable, ...innerArgs].map(shellQuotePosix).join(' ')}`
    const inv = buildWslInvocation(distro, ['bash', '-lc', bashScript], cdPath ? { cwd: cdPath } : undefined)
    return { executable: inv.executable, args: inv.args, env, useWsl: true }
  }

  return { executable: innerExecutable, args: innerArgs, env, useWsl: false }
}

export function asJsonRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined
}

function readNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : undefined
}

function extractTargetFromInput(obj: Record<string, unknown> | undefined): string {
  if (!obj) return ''
  for (const key of ['command', 'cmd', 'path', 'file_path', 'pattern', 'query', 'description']) {
    const v = obj[key]
    if (typeof v === 'string' && v.trim().length > 0) return v.trim().slice(0, 160)
  }
  return ''
}

export function parseCliStreamEvent(kind: ExternalAgentKind, rawLine: string): ParsedStreamEvent | null {
  const trimmed = rawLine.trim()
  if (!trimmed || !trimmed.startsWith('{')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  const obj = asJsonRecord(parsed)
  if (!obj) return null

  const externalSessionId = typeof obj.session_id === 'string'
    ? obj.session_id
    : (typeof obj.thread_id === 'string'
      ? obj.thread_id
      : (typeof obj.sessionId === 'string' ? obj.sessionId : undefined))
  const type = String(obj.type ?? '').toLowerCase()

  if (kind === 'claude') {
    if (type === 'assistant') {
      const msg = asJsonRecord(obj.message)
      const content = Array.isArray(msg?.content) ? msg.content : []
      let textDelta: string | undefined
      let toolStart: ParsedStreamEvent['toolStart']
      for (const block of content) {
        const b = asJsonRecord(block)
        if (!b) continue
        if (b.type === 'text' && typeof b.text === 'string') textDelta = (textDelta ?? '') + b.text
        else if (b.type === 'tool_use' && typeof b.name === 'string') {
          toolStart = { name: b.name, targetSummary: extractTargetFromInput(asJsonRecord(b.input)) }
        }
      }
      const usageObj = asJsonRecord(msg?.usage)
      const usage = usageObj && readNum(usageObj.input_tokens) !== undefined
        ? {
          inputTokens: readNum(usageObj.input_tokens) ?? 0,
          outputTokens: readNum(usageObj.output_tokens) ?? 0,
          ...(readNum(usageObj.cache_read_input_tokens) !== undefined
            ? { cacheReadTokens: readNum(usageObj.cache_read_input_tokens) }
            : {}),
        }
        : undefined
      return { externalSessionId, textDelta, toolStart, usage }
    }
    if (type === 'result') {
      const usageObj = asJsonRecord(obj.usage)
      const usage = usageObj
        ? {
          inputTokens: readNum(usageObj.input_tokens) ?? 0,
          outputTokens: readNum(usageObj.output_tokens) ?? 0,
          ...(readNum(usageObj.cache_read_input_tokens) !== undefined
            ? { cacheReadTokens: readNum(usageObj.cache_read_input_tokens) }
            : {}),
        }
        : undefined
      const isErr = obj.is_error === true
      return {
        externalSessionId,
        textDelta: typeof obj.result === 'string' ? obj.result : undefined,
        usage,
        finished: true,
        ...(isErr ? { error: typeof obj.result === 'string' ? obj.result : 'claude returned error' } : {}),
      }
    }
    if (type === 'user') {
      const msg = asJsonRecord(obj.message)
      const content = Array.isArray(msg?.content) ? msg.content : []
      for (const block of content) {
        const b = asJsonRecord(block)
        if (b?.type === 'tool_result') return { externalSessionId, toolEnd: { name: 'tool', ok: b.is_error !== true } }
      }
    }
  }

  if (kind === 'codex') {
    if (type === 'thread.started') return { externalSessionId }
    if (type === 'item.started' || type === 'item.completed') {
      const item = asJsonRecord(obj.item)
      const itemType = String(item?.type ?? '').toLowerCase()
      if (itemType === 'command_execution') {
        const cmd = typeof item?.command === 'string' ? item.command.slice(0, 160) : ''
        if (type === 'item.started') return { externalSessionId, toolStart: { name: 'shell', targetSummary: cmd } }
        return { externalSessionId, toolEnd: { name: 'shell', ok: item?.exit_code === undefined || item.exit_code === 0 } }
      }
      if (itemType === 'agent_message' && typeof item?.text === 'string') return { externalSessionId, textDelta: item.text }
      if (itemType === 'reasoning' && typeof item?.text === 'string') return { externalSessionId, reasoningDelta: item.text }
    }
    if (type === 'turn.completed') {
      const usageObj = asJsonRecord(obj.usage)
      const usage = usageObj
        ? {
          inputTokens: readNum(usageObj.input_tokens) ?? 0,
          outputTokens: readNum(usageObj.output_tokens) ?? 0,
          ...(readNum(usageObj.cached_input_tokens) !== undefined
            ? { cacheReadTokens: readNum(usageObj.cached_input_tokens) }
            : {}),
        }
        : undefined
      return { externalSessionId, usage, finished: true }
    }
    if (type === 'turn.failed' || type === 'error') {
      const errObj = asJsonRecord(obj.error)
      return {
        externalSessionId,
        error: typeof errObj?.message === 'string' ? errObj.message : String(obj.message ?? 'codex failed'),
        finished: true,
      }
    }
  }

  if (kind === 'dsh') {
    if (type === 'session') return externalSessionId !== undefined ? { externalSessionId } : null
    if (type === 'status') {
      const phase = String(obj.phase ?? '').toLowerCase()
      if (phase === 'step_end') {
        const usageObj = asJsonRecord(obj.usage)
        const inputTokens = readNum(usageObj?.inputTokens ?? usageObj?.input_tokens)
        const outputTokens = readNum(usageObj?.outputTokens ?? usageObj?.output_tokens)
        if (usageObj !== undefined && inputTokens !== undefined && outputTokens !== undefined) {
          const cacheReadTokens = readNum(usageObj.cacheReadTokens ?? usageObj.cache_read_input_tokens)
          const reasoningTokens = readNum(usageObj.reasoningTokens ?? usageObj.reasoning_tokens)
          return {
            externalSessionId,
            usage: {
              inputTokens,
              outputTokens,
              ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
              ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
            },
          }
        }
      }
      return externalSessionId !== undefined ? { externalSessionId } : null
    }
    if (type === 'thinking') {
      return typeof obj.text === 'string' ? { externalSessionId, reasoningDelta: obj.text } : null
    }
    if (type === 'text') {
      return typeof obj.text === 'string' ? { externalSessionId, textDelta: obj.text } : null
    }
    if (type === 'tool_call') {
      const name = String(obj.tool ?? obj.tool_name ?? obj.name ?? 'tool')
      const target = extractTargetFromInput(asJsonRecord(obj.input ?? obj.parameters ?? obj.arguments))
      return { externalSessionId, toolStart: { name, targetSummary: target } }
    }
    if (type === 'tool_result') {
      const ok = obj.status !== 'error' && obj.is_error !== true && obj.error === undefined
      return { externalSessionId, toolEnd: { name: 'tool', ok } }
    }
    if (type === 'final') {
      const reasonObj = asJsonRecord(obj.reason)
      const reasonKind = String(reasonObj?.kind ?? '').toLowerCase()
      const errObj = asJsonRecord(reasonObj?.error)
      const isErr = reasonKind === 'error' || reasonKind === 'aborted'
      const finalText = typeof obj.text === 'string' && obj.text.length > 0 ? obj.text : undefined
      return {
        externalSessionId,
        ...(finalText !== undefined ? { finalText } : {}),
        finished: true,
        ...(isErr ? { error: typeof errObj?.message === 'string' ? errObj.message : `dsh headless ${reasonKind}` } : {}),
      }
    }
    if (type === 'error') {
      return {
        externalSessionId,
        finished: true,
        error: typeof obj.message === 'string' ? obj.message : 'dsh headless error',
      }
    }
  }

  if (type === 'tool_use' || type === 'tool_call') {
    const name = String(obj.tool_name ?? obj.name ?? 'tool')
    const target = extractTargetFromInput(asJsonRecord(obj.parameters ?? obj.arguments ?? obj.input))
    return { externalSessionId, toolStart: { name, targetSummary: target } }
  }
  if (type === 'tool_result') {
    const name = String(obj.tool_name ?? obj.name ?? 'tool')
    return { externalSessionId, toolEnd: { name, ok: obj.status !== 'error' && obj.is_error !== true } }
  }
  if (type === 'message' || type === 'text') {
    const content = typeof obj.content === 'string' ? obj.content : (typeof obj.text === 'string' ? obj.text : undefined)
    if (content !== undefined) return { externalSessionId, textDelta: content }
  }
  if (type === 'result' || type === 'done') {
    const stats = asJsonRecord(obj.stats ?? obj.usage)
    const usage = stats
      ? {
        inputTokens: readNum(stats.input_tokens ?? stats.inputTokens) ?? 0,
        outputTokens: readNum(stats.output_tokens ?? stats.outputTokens) ?? 0,
        ...(readNum(stats.cached ?? stats.cache_read_input_tokens) !== undefined
          ? { cacheReadTokens: readNum(stats.cached ?? stats.cache_read_input_tokens) }
          : {}),
      }
      : undefined
    return { externalSessionId, usage, finished: true }
  }

  return externalSessionId !== undefined ? { externalSessionId } : null
}

function defaultProbeExec(
  executable: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const resolved = resolveWin32Command(executable, args)
  return new Promise((resolvePromise) => {
    try {
      execFile(
        resolved.executable,
        resolved.args,
        { windowsHide: true, timeout: timeoutMs, encoding: 'utf8', maxBuffer: 512 * 1024 },
        (err, stdout, stderr) => {
          if (err) resolvePromise({ ok: false, stdout: stdout ?? '', stderr: stderr || err.message })
          else resolvePromise({ ok: true, stdout: stdout ?? '', stderr: stderr ?? '' })
        },
      )
    } catch (err) {
      resolvePromise({ ok: false, stdout: '', stderr: err instanceof Error ? err.message : String(err) })
    }
  })
}

let cachedProbes: { ts: number; key: string; items: AgentRuntimeInfo[] } | null = null

export async function probeAvailableAgents(options: ProbeAgentsOptions = {}): Promise<AgentRuntimeInfo[]> {
  const wslEnabled = options.wslEnabled !== false
  const wslDistro = safeWslDistro(options.wslDistro)
  const timeoutMs = Math.max(500, options.timeoutMs ?? 3_000)
  const cacheKey = `${wslEnabled ? '1' : '0'}:${wslDistro}`
  const now = Date.now()

  if (
    !options.forceRefresh
    && options.execCommand === undefined
    && cachedProbes !== null
    && cachedProbes.key === cacheKey
    && now - cachedProbes.ts < DEFAULT_AGENT_PROBE_TTL_MS
  ) {
    return cachedProbes.items.map(i => ({ ...i }))
  }

  const runExec = options.execCommand ?? defaultProbeExec
  const cliKinds: Array<{ kind: Exclude<ExternalAgentKind, 'dsh' | 'acp'>; display: string; supportsResume: boolean; supportsReadOnly: boolean }> = [
    { kind: 'claude', display: 'Claude Code', supportsResume: true, supportsReadOnly: true },
    { kind: 'codex', display: 'Codex CLI', supportsResume: true, supportsReadOnly: true },
    { kind: 'gemini', display: 'Gemini CLI', supportsResume: true, supportsReadOnly: false },
    { kind: 'opencode', display: 'OpenCode', supportsResume: true, supportsReadOnly: false },
  ]

  const results: AgentRuntimeInfo[] = [{
    id: 'dsh', kind: 'dsh', env: 'host', displayName: 'DSH 原生',
    available: true, supportsResume: true, supportsReadOnly: true, supportsStreaming: true,
    strengths: AGENT_STRENGTHS_ZH.dsh, probedAt: now,
  }]

  const hostProbes = await Promise.all(cliKinds.map(async (entry): Promise<AgentRuntimeInfo> => {
    const res = await runExec(entry.kind, ['--version'], timeoutMs)
    const verLine = res.stdout.trim().split(/\r?\n/)[0]?.slice(0, 64)
    return {
      id: entry.kind, kind: entry.kind, env: 'host', displayName: entry.display,
      available: res.ok, ...(res.ok && verLine ? { version: verLine } : {}),
      supportsResume: entry.supportsResume, supportsReadOnly: entry.supportsReadOnly, supportsStreaming: true,
      strengths: AGENT_STRENGTHS_ZH[entry.kind],
      ...(!res.ok ? { error: res.stderr.trim().slice(0, 120) || '未检测到可执行文件' } : {}),
      probedAt: now,
    }
  }))
  results.push(...hostProbes)

  if (wslEnabled && process.platform === 'win32') {
    const inv = buildWslInvocation(wslDistro, [
      'bash', '-lc',
      'clean="${LINGSHU_WSL_CLEAN_ROOT:-$HOME/.lingshu-swarm-clean}"; export PATH="$clean/node/bin:$PATH"; for c in dsh claude codex gemini opencode; do if command -v "$c" >/dev/null 2>&1; then v="$("$c" --version 2>/dev/null | head -n1)"; echo "$c|1|$v"; else echo "$c|0|"; fi; done',
    ])
    const wslBatch = await runExec(inv.executable, inv.args, Math.max(timeoutMs, 5_000))
    if (wslBatch.ok) {
      const seenWsl = new Map<string, { ok: boolean; ver: string }>()
      for (const line of wslBatch.stdout.split(/\r?\n/)) {
        const [cmd, okFlag, ver] = line.split('|')
        if (cmd) seenWsl.set(cmd.trim(), { ok: okFlag === '1', ver: (ver ?? '').trim().slice(0, 64) })
      }
      const dshInfo = seenWsl.get('dsh')
      if (dshInfo?.ok) {
        results.push({
          id: 'wsl:dsh', kind: 'dsh', env: 'wsl', displayName: 'DSH (WSL2)',
          available: true, ...(dshInfo.ver ? { version: dshInfo.ver } : {}),
          supportsResume: true, supportsReadOnly: true, supportsStreaming: true,
          strengths: 'WSL2 ext4 原生 bash 与高 I/O 速度', probedAt: now,
        })
      }
      for (const entry of cliKinds) {
        const info = seenWsl.get(entry.kind)
        if (!info?.ok) continue
        results.push({
          id: `wsl:${entry.kind}`, kind: entry.kind, env: 'wsl', displayName: `${entry.display} (WSL2)`,
          available: true, ...(info.ver ? { version: info.ver } : {}),
          supportsResume: entry.supportsResume, supportsReadOnly: entry.supportsReadOnly, supportsStreaming: true,
          strengths: `${AGENT_STRENGTHS_ZH[entry.kind]}（WSL2 ext4）`, probedAt: now,
        })
      }
    }
  }

  if (options.execCommand === undefined) {
    cachedProbes = { ts: now, key: cacheKey, items: results }
  }
  return results.map(i => ({ ...i }))
}
