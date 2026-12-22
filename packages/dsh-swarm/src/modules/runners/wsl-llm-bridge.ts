/**
 * Zero-secret stdio-tunneled loopback LLM bridge runner for WSL2 `wsl:dsh` workers.
 * Reuses all OS primitives exclusively from `src/modules/proc`.
 *
 * @module dsh-swarm/modules/runners/wsl-llm-bridge
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import type { ModelRoute } from '../../protocol/index.js'
import {
  attachLineReader,
  buildWslInvocation,
  killChildProcessTree,
  safeWslDistro,
  scrubExternalEnv,
  WSL_CLEAN_ROOT_GUARD,
} from '../proc/index.js'
import { resolveRouteTariff } from '../router/index.js'
import type { ActiveExternalEntry } from './acp-runner.js'
import { collectChangedFilesAfterTurn } from './clean-tree.js'
import { asJsonRecord, parseCliStreamEvent } from './cli-command.js'
import {
  computeUsageCostUsd,
  type ExternalWorkerTurnInput,
  type ExternalWorkerTurnResult,
  type WslGitTarget,
} from './types.js'
import { buildWslBridgeProxySource, forwardHostLlmRequest } from './wsl-llm-wire.js'

export {
  buildWslBridgeProxySource,
  convertOpenAiChatBodyToGenerateOptions,
  createOpenAiSseState,
  forwardHostLlmRequest,
  streamChunkToOpenAiSseEvents,
  toOpenAiWireUsage,
  type OpenAiSseState,
  type OpenAiWireUsage,
} from './wsl-llm-wire.js'

const MAX_SUMMARY_CHARS = 4_000
const MAX_FRAME_LINE_CHARS = 18 * 1024 * 1024 // 18 MiB multiplexed frame cap

export function runWslBridgedDshTurn(params: {
  readonly activeProcs: Map<string, ActiveExternalEntry>
  readonly key: string
  readonly input: ExternalWorkerTurnInput
  readonly llm: Context['llm']
  readonly route: ModelRoute
  readonly readOnly: boolean
  readonly beforeDirty: Map<string, string>
  readonly wslTarget: WslGitTarget | undefined
  readonly startedAt: number
  readonly timeoutMs: number
}): Promise<ExternalWorkerTurnResult> {
  const { activeProcs, key, input, llm, route, readOnly, beforeDirty, wslTarget, startedAt, timeoutMs } = params
  const distro = safeWslDistro(input.wslDistro)
  const cdPath = (input.wslWorkspacePath ?? input.workspacePath)?.trim()
  const b64Proxy = Buffer.from(buildWslBridgeProxySource(), 'utf8').toString('base64')
  const innerBootstrap = [
    WSL_CLEAN_ROOT_GUARD,
    'export PATH="$CLEAN_ROOT/node/bin:$PATH"',
    'nb="$CLEAN_ROOT/node/bin/node"',
    '[ -x "$nb" ] || nb="$(command -v node)"',
    '[ -n "$nb" ] || { echo "node not found in WSL2" >&2; exit 127; }',
    'tmp_dir="$CLEAN_ROOT/runtime/tmp"',
    'mkdir -p "$tmp_dir" && chmod 700 "$tmp_dir"',
    'proxy_js="$(mktemp "$tmp_dir/bridge-proxy-XXXXXX.cjs")"',
    "trap 'rm -f -- \"$proxy_js\"' EXIT INT TERM",
    `chmod 600 "$proxy_js" && printf %s '${b64Proxy}' | base64 -d > "$proxy_js"`,
    'LINGSHU_WSL_CLEAN_ROOT="$CLEAN_ROOT" LINGSHU_WSL_PROXY_FILE="$proxy_js" "$nb" "$proxy_js"',
  ].join('\n')
  const b64Boot = Buffer.from(innerBootstrap, 'utf8').toString('base64')
  const inv = buildWslInvocation(
    distro,
    ['bash', '-lc', `source <(printf %s ${b64Boot} | base64 -d)`],
    cdPath ? { cwd: cdPath } : undefined,
  )
  const env = scrubExternalEnv('dsh')
  const nonce = randomBytes(32).toString('hex')

  return new Promise<ExternalWorkerTurnResult>((resolvePromise) => {
    let child: ChildProcess
    try {
      child = spawn(inv.executable, inv.args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (err) {
      input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName)
      resolvePromise({
        ok: false, exitCode: null, summaryText: '', changedFiles: [], readOnlyViolation: false,
        error: err instanceof Error ? err.message : String(err), durationMs: Math.max(0, Date.now() - startedAt),
      })
      return
    }

    let settled = false
    let cancelled = false
    let timedOut = false
    let stderrText = ''
    let summaryText = ''
    let finalText = ''
    let externalSessionId = input.resumeId
    let lastError: string | undefined
    let lastToolName: string | undefined
    const reqControllers = new Map<number, AbortController>()

    const writeFrame = (frame: Record<string, unknown>): void => {
      if (!child.stdin || child.stdin.destroyed) return
      try { child.stdin.write(`${JSON.stringify(frame)}\n`, 'utf8') } catch { /* ignore broken pipe */ }
    }
    const activeEntry: ActiveExternalEntry = { child, markCancelled: () => { cancelled = true } }
    activeProcs.set(key, activeEntry)
    const timer = setTimeout(() => { timedOut = true; void killChildProcessTree(child) }, timeoutMs)
    timer.unref?.()
    const onAbort = (): void => { cancelled = true; void killChildProcessTree(child) }
    input.signal?.addEventListener('abort', onAbort, { once: true })

    const reportUsage = (u: TokenUsage): void => {
      const tariff = resolveRouteTariff(route.provider, route.model, input.providerPricing)
      input.telemetry?.recordTokenUsage(
        input.rootSessionId, input.memberName, u, readOnly ? 'boost' : 'default',
        { provider: route.provider, model: route.model, agentRuntime: 'wsl:dsh', ...(tariff !== undefined ? { tariff } : {}) },
      )
      input.onUsage?.({
        provider: route.provider, model: route.model, agentRuntime: 'wsl:dsh',
        inputTokens: u.inputTokens, cachedInputTokens: u.cacheReadTokens ?? 0,
        outputTokens: u.outputTokens, reasoningTokens: u.reasoningTokens ?? 0,
        estimatedCostUsd: computeUsageCostUsd(u, tariff),
      })
    }

    const handleDshLine = (raw: string): void => {
      const ev = parseCliStreamEvent('dsh', raw)
      if (ev === null) return
      if (ev.externalSessionId) externalSessionId = ev.externalSessionId
      if (ev.toolStart) {
        lastToolName = ev.toolStart.name
        input.telemetry?.recordToolStart(input.rootSessionId, input.memberName, ev.toolStart.name, ev.toolStart.targetSummary)
      }
      if (ev.toolEnd) {
        input.telemetry?.recordToolEnd(
          input.rootSessionId, input.memberName,
          ev.toolEnd.name === 'tool' && lastToolName ? lastToolName : ev.toolEnd.name, ev.toolEnd.ok,
        )
      }
      if (ev.reasoningDelta) input.telemetry?.recordStreamActivity(input.rootSessionId, input.memberName, 'thinking')
      if (ev.textDelta) {
        summaryText += ev.textDelta
        if (summaryText.length > MAX_SUMMARY_CHARS * 2) summaryText = summaryText.slice(-MAX_SUMMARY_CHARS)
        input.telemetry?.recordStreamActivity(input.rootSessionId, input.memberName, 'streaming')
      }
      if (ev.finalText) finalText = ev.finalText
      if (ev.error) lastError = ev.error
    }

    const finalize = async (exitCode: number | null, spawnErr?: string): Promise<void> => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
      if (activeProcs.get(key) === activeEntry) activeProcs.delete(key)
      for (const ac of reqControllers.values()) ac.abort()
      reqControllers.clear()
      await killChildProcessTree(child)
      input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName)
      const { changedFiles, readOnlyViolation } = await collectChangedFilesAfterTurn(input.workspacePath, beforeDirty, readOnly, wslTarget)
      const error = cancelled ? '外部执行体任务已取消'
        : (spawnErr ?? (timedOut ? `外部执行体超时（${timeoutMs}ms）` : undefined)
          ?? (readOnlyViolation ? `只读角色 ${input.role} 发生违规文件修改，已自动丢弃：${changedFiles.join(', ')}` : undefined)
          ?? lastError ?? (exitCode !== 0 ? (stderrText.trim().slice(0, 400) || `进程退出码 ${String(exitCode)}`) : undefined))
      resolvePromise({
        ok: !cancelled && !spawnErr && !timedOut && !readOnlyViolation && exitCode === 0 && !lastError,
        exitCode, ...(externalSessionId ? { externalSessionId } : {}),
        summaryText: (finalText || summaryText).trim().slice(-MAX_SUMMARY_CHARS),
        changedFiles, readOnlyViolation, ...(cancelled ? { cancelled: true } : {}),
        ...(error ? { error } : {}), durationMs: Math.max(0, Date.now() - startedAt),
      })
    }

    attachLineReader(child.stdout, 'stdout', () => {}, (line) => {
      if (!line.trim().startsWith('{')) return
      let frame: Record<string, unknown> | undefined
      try { frame = asJsonRecord(JSON.parse(line)) } catch { return }
      if (!frame) return
      if (frame.t === 'ev' && typeof frame.line === 'string') handleDshLine(frame.line)
      else if (frame.t === 'err' && typeof frame.line === 'string') stderrText = (stderrText + frame.line + '\n').slice(-4_096)
      else if (frame.t === 'abort' && typeof frame.id === 'number') {
        reqControllers.get(frame.id)?.abort()
        reqControllers.delete(frame.id)
      } else if (frame.t === 'req' && typeof frame.id === 'number') {
        const id = frame.id
        const body = asJsonRecord(frame.body)
        if (!body) { writeFrame({ t: 'res_err', id, status: 400, message: 'invalid request body' }); return }
        const ac = new AbortController()
        reqControllers.set(id, ac)
        void forwardHostLlmRequest({ llm, route, body, signal: ac.signal, writeFrame, reqId: id, onUsage: reportUsage })
          .finally(() => { reqControllers.delete(id) })
      } else if (frame.t === 'exit') {
        void finalize(typeof frame.code === 'number' ? frame.code : 1, typeof frame.err === 'string' ? frame.err : undefined)
      }
    }, MAX_FRAME_LINE_CHARS)
    attachLineReader(child.stderr, 'stderr', (c) => { stderrText = (stderrText + c).slice(-4_096) })

    child.once('error', (err) => { void finalize(null, err.message) })
    child.once('close', (code) => { void finalize(code) })
    writeFrame({
      t: 'init', nonce, model: route.model, prompt: input.prompt, readOnly,
      ...(input.resumeId ? { resumeId: input.resumeId } : {}),
      contextWindow: 128_000, maxTokens: 16_384,
    })
  })
}
