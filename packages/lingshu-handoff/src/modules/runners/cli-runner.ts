/**
 * Heterogeneous external CLI/ACP worker runner (`ExternalCliWorkerRunner`).
 * Reuses `killChildProcessTree`, `resolveWin32Command`, and `safeWslDistro` from `src/modules/proc`.
 *
 * @module dsh-swarm/modules/runners/cli-runner
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { parseAgentRuntimeSpec, type ParsedAgentRuntime } from '../../protocol/index.js'
import { killChildProcessTree, resolveWin32Command, safeWslDistro } from '../proc/index.js'
import { resolveRouteTariff } from '../router/index.js'
import { runAcpTurn, type ActiveExternalEntry } from './acp-runner.js'
import { collectChangedFilesAfterTurn, snapshotDirtyFiles } from './clean-tree.js'
import { buildCliCommand, parseCliStreamEvent } from './cli-command.js'
import { runWslBridgedDshTurn } from './wsl-llm-bridge.js'
import {
  computeUsageCostUsd,
  type ExternalWorkerTurnInput,
  type ExternalWorkerTurnResult,
  type WorkerRunner,
  type WslGitTarget,
} from './types.js'

const DEFAULT_CLI_TURN_TIMEOUT_MS = 10 * 60_000
const MAX_SUMMARY_CHARS = 4_000
const MAX_LINE_BUFFER_CHARS = 2 * 1024 * 1024 // 2 MiB NDJSON line cap

export class ExternalCliWorkerRunner implements WorkerRunner {
  readonly id = 'external-cli-acp'
  private readonly activeProcs = new Map<string, ActiveExternalEntry>()

  supports(spec: ParsedAgentRuntime): boolean {
    const isWslDshOnWin = spec.kind === 'dsh' && spec.env === 'wsl' && process.platform === 'win32'
    return spec.kind !== 'dsh' || isWslDshOnWin
  }

  private keyOf(rootSessionId: string, memberName: string): string {
    return `${rootSessionId}::${memberName.toLowerCase()}`
  }

  async cancel(rootSessionId: string, memberName: string): Promise<void> {
    const key = this.keyOf(rootSessionId, memberName)
    const entry = this.activeProcs.get(key)
    if (entry === undefined) return
    this.activeProcs.delete(key)
    entry.markCancelled()
    await killChildProcessTree(entry.child)
  }

  async cancelAllForRoot(rootSessionId: string): Promise<void> {
    const prefix = `${rootSessionId}::`
    const targets = [...this.activeProcs.entries()].filter(([k]) => k.startsWith(prefix))
    await Promise.allSettled(targets.map(async ([k, entry]) => {
      this.activeProcs.delete(k)
      entry.markCancelled()
      await killChildProcessTree(entry.child)
    }))
  }

  async disposeAll(): Promise<void> {
    const targets = [...this.activeProcs.entries()]
    this.activeProcs.clear()
    await Promise.allSettled(targets.map(async ([, entry]) => {
      entry.markCancelled()
      await killChildProcessTree(entry.child)
    }))
  }

  async runTurn(input: ExternalWorkerTurnInput): Promise<ExternalWorkerTurnResult> {
    const spec = typeof input.runtimeSpec === 'string'
      ? parseAgentRuntimeSpec(input.runtimeSpec)
      : input.runtimeSpec
    if (spec === null || !this.supports(spec)) {
      return {
        ok: false, exitCode: null, summaryText: '', changedFiles: [], readOnlyViolation: false,
        error: `无效的外部执行体规格：${String(input.runtimeSpec)}`, durationMs: 0,
      }
    }

    const readOnly = input.role === 'verifier' || input.role === 'critic'
    const startedAt = Date.now()
    const key = this.keyOf(input.rootSessionId, input.memberName)
    const wslTarget: WslGitTarget | undefined = spec.env === 'wsl' && process.platform === 'win32'
      ? { distro: safeWslDistro(input.wslDistro), workspacePath: input.wslWorkspacePath ?? input.workspacePath }
      : undefined
    const beforeDirty = await snapshotDirtyFiles(input.workspacePath, wslTarget)
    const plan = buildCliCommand(spec, {
      prompt: input.prompt,
      readOnly,
      resumeId: input.resumeId,
      wslWorkspacePath: input.wslWorkspacePath,
      wslDistro: safeWslDistro(input.wslDistro),
    })
    const timeoutMs = Math.max(1_000, input.timeoutMs ?? DEFAULT_CLI_TURN_TIMEOUT_MS)

    input.telemetry?.recordTurnStart(input.rootSessionId, input.memberName)

    if (spec.kind === 'acp') {
      return runAcpTurn({
        activeProcs: this.activeProcs,
        key, spec, plan, input, readOnly, beforeDirty, wslTarget, startedAt, timeoutMs,
      })
    }

    if (
      spec.kind === 'dsh'
      && spec.env === 'wsl'
      && process.platform === 'win32'
      && input.llm !== undefined
      && input.route !== undefined
    ) {
      return runWslBridgedDshTurn({
        activeProcs: this.activeProcs,
        key, input, llm: input.llm, route: input.route, readOnly, beforeDirty, wslTarget, startedAt, timeoutMs,
      })
    }

    const resolvedCmd = plan.useWsl
      ? { executable: plan.executable, args: plan.args }
      : resolveWin32Command(plan.executable, plan.args, plan.env)

    return new Promise<ExternalWorkerTurnResult>((resolvePromise) => {
      let child: ChildProcess
      let settled = false
      let cancelled = false
      let timedOut = false
      let stdoutBuf = ''
      let stdoutOverflow = false
      let stderrText = ''
      let summaryText = ''
      let finalText = ''
      let externalSessionId = input.resumeId
      let lastError: string | undefined
      let lastToolName: string | undefined

      try {
        child = spawn(resolvedCmd.executable, resolvedCmd.args, {
          cwd: spec.env === 'wsl' ? undefined : input.workspacePath,
          env: plan.env,
          windowsHide: true,
          detached: process.platform !== 'win32',
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      } catch (err) {
        input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName)
        resolvePromise({
          ok: false, exitCode: null, summaryText: '', changedFiles: [], readOnlyViolation: false,
          error: err instanceof Error ? err.message : String(err),
          durationMs: Math.max(0, Date.now() - startedAt),
        })
        return
      }

      const activeEntry: ActiveExternalEntry = {
        child,
        markCancelled: () => {
          cancelled = true
        },
      }
      this.activeProcs.set(key, activeEntry)

      const timer = setTimeout(() => {
        timedOut = true
        void killChildProcessTree(child)
      }, timeoutMs)
      timer.unref?.()

      const onAbort = () => {
        cancelled = true
        void killChildProcessTree(child)
      }
      input.signal?.addEventListener('abort', onAbort, { once: true })

      const handleLine = (line: string): void => {
        const ev = parseCliStreamEvent(spec.kind, line)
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
        if (ev.usage) {
          const tariff = resolveRouteTariff(spec.kind, spec.id, input.providerPricing)
          input.telemetry?.recordTokenUsage(
            input.rootSessionId, input.memberName, ev.usage, readOnly ? 'boost' : 'default',
            { provider: spec.kind, model: spec.id, agentRuntime: spec.id, ...(tariff !== undefined ? { tariff } : {}) },
          )
          input.onUsage?.({
            provider: spec.kind, model: spec.id, agentRuntime: spec.id,
            inputTokens: ev.usage.inputTokens, cachedInputTokens: ev.usage.cacheReadTokens ?? 0,
            outputTokens: ev.usage.outputTokens, reasoningTokens: ev.usage.reasoningTokens ?? 0,
            estimatedCostUsd: computeUsageCostUsd(ev.usage, tariff),
          })
        }
        if (ev.error) lastError = ev.error
      }

      child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8')
        let pos = 0
        while (pos < text.length) {
          const nl = text.indexOf('\n', pos)
          if (nl === -1) {
            if (!stdoutOverflow) {
              const tail = text.slice(pos)
              if (stdoutBuf.length + tail.length > MAX_LINE_BUFFER_CHARS) {
                stdoutBuf = ''
                stdoutOverflow = true
              } else stdoutBuf += tail
            }
            break
          }
          const segment = text.slice(pos, nl)
          pos = nl + 1
          if (stdoutOverflow) {
            stdoutOverflow = false
            stdoutBuf = ''
            continue
          }
          const line = stdoutBuf + segment
          stdoutBuf = ''
          if (line.length <= MAX_LINE_BUFFER_CHARS) handleLine(line)
        }
      })

      child.stderr?.on('data', (chunk: Buffer) => {
        stderrText += chunk.toString('utf8')
        if (stderrText.length > 4_096) stderrText = stderrText.slice(-4_096)
      })

      const finalize = async (exitCode: number | null, spawnErr?: string): Promise<void> => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        input.signal?.removeEventListener('abort', onAbort)
        if (this.activeProcs.get(key) === activeEntry) this.activeProcs.delete(key)
        if (!stdoutOverflow && stdoutBuf.trim().length > 0 && stdoutBuf.length <= MAX_LINE_BUFFER_CHARS) {
          handleLine(stdoutBuf)
        }
        input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName)

        const { changedFiles, readOnlyViolation } = await collectChangedFilesAfterTurn(
          input.workspacePath, beforeDirty, readOnly, wslTarget,
        )
        const error = cancelled
          ? '外部执行体任务已取消'
          : (spawnErr
            ?? (timedOut ? `外部执行体超时（${timeoutMs}ms）` : undefined)
            ?? (readOnlyViolation ? `只读角色 ${input.role} 发生违规文件修改，已自动丢弃：${changedFiles.join(', ')}` : undefined)
            ?? lastError
            ?? (exitCode !== 0 ? (stderrText.trim().slice(0, 400) || `进程退出码 ${String(exitCode)}`) : undefined))

        resolvePromise({
          ok: !cancelled && !spawnErr && !timedOut && !readOnlyViolation && exitCode === 0 && !lastError,
          exitCode,
          ...(externalSessionId ? { externalSessionId } : {}),
          summaryText: (finalText || summaryText).trim().slice(-MAX_SUMMARY_CHARS),
          changedFiles,
          readOnlyViolation,
          ...(cancelled ? { cancelled: true } : {}),
          ...(error ? { error } : {}),
          durationMs: Math.max(0, Date.now() - startedAt),
        })
      }

      child.on('error', (err) => {
        void finalize(null, err.message)
      })
      child.on('close', (code) => {
        void finalize(code)
      })
    })
  }
}
