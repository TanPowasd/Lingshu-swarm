/**
 * Minimal standard ACP JSON-RPC 2.0 client over stdio (zero external dependency bloat).
 * Reuses `killChildProcessTree` and `resolveWin32Command` exclusively from `src/modules/proc`.
 *
 * @module dsh-swarm/modules/runners/acp-runner
 */

import { spawn, type ChildProcess } from 'node:child_process'
import type { ParsedAgentRuntime } from '../../protocol/index.js'
import { killChildProcessTree, resolveWin32Command } from '../proc/index.js'
import { collectChangedFilesAfterTurn } from './clean-tree.js'
import { asJsonRecord } from './cli-command.js'
import type {
  CliCommandPlan,
  ExternalWorkerTurnInput,
  ExternalWorkerTurnResult,
  WslGitTarget,
} from './types.js'

const MAX_SUMMARY_CHARS = 4_000
const MAX_LINE_BUFFER_CHARS = 2 * 1024 * 1024 // 2 MiB JSON-RPC line cap

export interface ActiveExternalEntry {
  readonly child: ChildProcess
  readonly markCancelled: () => void
}

export function runAcpTurn(params: {
  readonly activeProcs: Map<string, ActiveExternalEntry>
  readonly key: string
  readonly spec: ParsedAgentRuntime
  readonly plan: CliCommandPlan
  readonly input: ExternalWorkerTurnInput
  readonly readOnly: boolean
  readonly beforeDirty: Map<string, string>
  readonly wslTarget: WslGitTarget | undefined
  readonly startedAt: number
  readonly timeoutMs: number
}): Promise<ExternalWorkerTurnResult> {
  const { activeProcs, key, spec, plan, input, readOnly, beforeDirty, wslTarget, startedAt, timeoutMs } = params
  const resolvedCmd = plan.useWsl
    ? { executable: plan.executable, args: plan.args }
    : resolveWin32Command(plan.executable, plan.args, plan.env)
  const acpCwd = spec.env === 'wsl'
    ? (input.wslWorkspacePath ?? input.workspacePath)
    : input.workspacePath

  return new Promise<ExternalWorkerTurnResult>((resolvePromise) => {
    let child: ChildProcess
    try {
      child = spawn(resolvedCmd.executable, resolvedCmd.args, {
        cwd: spec.env === 'wsl' ? undefined : input.workspacePath,
        env: plan.env,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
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

    let nextId = 1
    let buf = ''
    let bufOverflow = false
    let summaryText = ''
    let sessionId = input.resumeId
    let settled = false
    let cancelled = false
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

    const activeEntry: ActiveExternalEntry = {
      child,
      markCancelled: () => {
        cancelled = true
      },
    }
    activeProcs.set(key, activeEntry)

    const send = (payload: Record<string, unknown>): void => {
      if (!child.stdin || child.stdin.destroyed) return
      child.stdin.write(`${JSON.stringify(payload)}\n`, 'utf8')
    }

    const rpc = (method: string, rpcParams: Record<string, unknown>): Promise<unknown> => {
      const id = nextId++
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        send({ jsonrpc: '2.0', id, method, params: rpcParams })
      })
    }

    const finish = async (ok: boolean, exitCode: number | null, errMsg?: string): Promise<void> => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
      if (activeProcs.get(key) === activeEntry) activeProcs.delete(key)
      for (const p of pending.values()) p.reject(new Error(errMsg ?? 'ACP process closed'))
      pending.clear()
      await killChildProcessTree(child)
      input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName)

      const { changedFiles, readOnlyViolation } = await collectChangedFilesAfterTurn(
        input.workspacePath, beforeDirty, readOnly, wslTarget,
      )
      resolvePromise({
        ok: !cancelled && ok && !readOnlyViolation,
        exitCode,
        ...(sessionId ? { externalSessionId: sessionId } : {}),
        summaryText: summaryText.trim().slice(-MAX_SUMMARY_CHARS),
        changedFiles,
        readOnlyViolation,
        ...(cancelled ? { cancelled: true } : {}),
        ...(readOnlyViolation
          ? { error: `只读角色 ${input.role} 违规修改文件，已丢弃：${changedFiles.join(', ')}` }
          : (errMsg ? { error: errMsg } : {})),
        durationMs: Math.max(0, Date.now() - startedAt),
      })
    }

    const timer = setTimeout(() => {
      void finish(false, null, `ACP 执行体超时（${timeoutMs}ms）`)
    }, timeoutMs)
    timer.unref?.()

    const onAbort = () => {
      cancelled = true
      void finish(false, null, 'ACP 任务被取消')
    }
    input.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      let pos = 0
      while (pos < text.length) {
        const nl = text.indexOf('\n', pos)
        if (nl === -1) {
          if (!bufOverflow) {
            const tail = text.slice(pos)
            if (buf.length + tail.length > MAX_LINE_BUFFER_CHARS) {
              buf = ''
              bufOverflow = true
            } else buf += tail
          }
          break
        }
        const segment = text.slice(pos, nl)
        pos = nl + 1
        if (bufOverflow) {
          bufOverflow = false
          buf = ''
          continue
        }
        const line = (buf + segment).trim()
        buf = ''
        if (line.length <= MAX_LINE_BUFFER_CHARS && line.startsWith('{')) {
          try {
            const msg = JSON.parse(line) as Record<string, unknown>
            if (typeof msg.id === 'number' && !('method' in msg)) {
              const waiter = pending.get(msg.id)
              if (waiter) {
                pending.delete(msg.id)
                if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)))
                else waiter.resolve(msg.result)
              }
            } else if (msg.method === 'session/request_permission' && typeof msg.id === 'number') {
              const decision = readOnly
                ? { outcome: { outcome: 'cancelled' } }
                : { outcome: { outcome: 'selected', optionId: 'allow_once' } }
              send({ jsonrpc: '2.0', id: msg.id, result: decision })
            } else if (msg.method === 'session/update') {
              const content = asJsonRecord(asJsonRecord(asJsonRecord(msg.params)?.update)?.content)
              if (typeof content?.text === 'string') {
                summaryText += content.text
                if (summaryText.length > MAX_SUMMARY_CHARS * 2) summaryText = summaryText.slice(-MAX_SUMMARY_CHARS)
                input.telemetry?.recordStreamActivity(input.rootSessionId, input.memberName, 'streaming')
              }
            }
          } catch {
            // Ignore malformed line
          }
        }
      }
    })

    child.on('error', (err) => {
      void finish(false, null, err.message)
    })
    child.on('close', (code) => {
      if (!settled) void finish(code === 0, code)
    })

    void (async () => {
      try {
        await rpc('initialize', { protocolVersion: 1, clientCapabilities: {} })
        if (sessionId) {
          try {
            await rpc('session/load', { sessionId, cwd: acpCwd, mcpServers: [] })
          } catch {
            const created = asJsonRecord(await rpc('session/new', { cwd: acpCwd, mcpServers: [] }))
            sessionId = typeof created?.sessionId === 'string' ? created.sessionId : undefined
          }
        } else {
          const created = asJsonRecord(await rpc('session/new', { cwd: acpCwd, mcpServers: [] }))
          if (typeof created?.sessionId === 'string') sessionId = created.sessionId
        }
        await rpc('session/prompt', {
          sessionId: sessionId ?? 'default',
          prompt: [{ type: 'text', text: input.prompt }],
        })
        await finish(true, 0)
      } catch (err) {
        await finish(false, null, err instanceof Error ? err.message : String(err))
      }
    })()
  })
}
