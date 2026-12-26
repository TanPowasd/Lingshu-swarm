/**
 * AI-friendly command output distiller (`smartPruneCommandOutput`).
 * Strips ANSI escape sequences and `\r` progress noise, collapses duplicates, preserves
 * BOTH the first error stack (58%) and trailing summary (42%), and persists full raw logs
 * atomically under `.dsh-swarm/logs/` when truncated.
 *
 * @module dsh-swarm/modules/proc/prune
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ANSI_ESCAPE_RE = /\x1B\[[0-9;?]*[ -/]*[@-~]|\x1B\][^\x07]*(?:\x07|\x1B\\)|\x1B[@-Z\\-_]/g
const ERROR_SIGNAL_RE = /(?:^|\s)(?:error|fail(?:ed|ure)?|exception|assertionerror|typeerror|referenceerror|syntaxerror|traceback|panic|err!|ts\d{4}|enoent|eacces|ebusy|eperm|eisdir|killed|timeout|✗|×)/i
const SAFE_LOG_LABEL_RE = /[^a-zA-Z0-9_-]+/g
const DEFAULT_MAX_PRUNE_CHARS = 4_000
const DEFAULT_MAX_TAIL_LINES = 30
const DEFAULT_MAX_LINE_CHARS = 240

export interface SmartPruneOptions {
  readonly maxChars?: number
  readonly maxTailLines?: number
  readonly maxLineChars?: number
  readonly logDir?: string
  readonly label?: string
}

export interface SmartPruneResult {
  readonly text: string
  readonly tailLines: string[]
  readonly truncated: boolean
  readonly logPath?: string
  readonly originalChars: number
  readonly prunedChars: number
}

/** Strip ANSI codes, resolve `\r` overwrites, normalize tabs, and cap line length. */
export function normalizeTerminalLine(line: string, maxLineChars = DEFAULT_MAX_LINE_CHARS): string {
  const segs = line.split('\r')
  const latest = segs[segs.length - 1] ?? ''
  const stripped = latest.replace(ANSI_ESCAPE_RE, '').replace(/\t/g, '  ')
  if (stripped.length <= maxLineChars) return stripped
  return `${stripped.slice(0, Math.max(0, maxLineChars - 1))}…`
}

function collapseDuplicateLines(lines: readonly string[]): string[] {
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const cur = lines[i]
    let count = 1
    while (i + count < lines.length && lines[i + count] === cur) {
      count += 1
    }
    if (count >= 3 && cur.trim().length > 0) {
      out.push(`${cur} (×${count})`)
    } else {
      for (let k = 0; k < count; k += 1) out.push(cur)
    }
    i += count
  }
  return out
}

function persistRawLogAtomic(logDir: string, label: string, raw: string): string | undefined {
  const safeLabel = (label || 'verify').replace(SAFE_LOG_LABEL_RE, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'verify'
  const fileName = `${safeLabel}-${Date.now()}-${randomBytes(3).toString('hex')}.log`
  const targetPath = join(logDir, fileName)
  const tmpPath = `${targetPath}.tmp-${process.pid}`
  try {
    mkdirSync(logDir, { recursive: true })
    writeFileSync(tmpPath, raw.replace(/\r\n/g, '\n'), 'utf8')
    renameSync(tmpPath, targetPath)
    return targetPath
  } catch {
    try {
      rmSync(tmpPath, { force: true })
    } catch {
      // ignore cleanup error
    }
    return undefined
  }
}

/**
 * Distill noisy verification/build output for LLM & UI consumption.
 */
export function smartPruneCommandOutput(
  raw: string,
  options: SmartPruneOptions = {},
): SmartPruneResult {
  const maxChars = Math.max(256, Math.trunc(options.maxChars ?? DEFAULT_MAX_PRUNE_CHARS))
  const maxTailLines = Math.max(1, Math.trunc(options.maxTailLines ?? DEFAULT_MAX_TAIL_LINES))
  const maxLineChars = Math.max(40, Math.trunc(options.maxLineChars ?? DEFAULT_MAX_LINE_CHARS))

  const normalizedLines = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(l => normalizeTerminalLine(l, maxLineChars))
    .filter(l => l.trim().length > 0)

  const collapsed = collapseDuplicateLines(normalizedLines)
  const fullClean = collapsed.join('\n')

  if (fullClean.length <= maxChars) {
    return {
      text: fullClean,
      tailLines: collapsed.slice(-maxTailLines),
      truncated: false,
      originalChars: raw.length,
      prunedChars: fullClean.length,
    }
  }

  const logPath = options.logDir
    ? persistRawLogAtomic(options.logDir, options.label ?? 'verify', raw)
    : undefined

  const firstErrIdx = collapsed.findIndex(l => ERROR_SIGNAL_RE.test(l))
  const usedIndices = new Set<number>()
  let errText = ''

  if (firstErrIdx >= 0) {
    const start = Math.max(0, firstErrIdx - 2)
    const end = Math.min(collapsed.length, firstErrIdx + 22)
    const errBlock: string[] = []
    for (let i = start; i < end; i += 1) {
      usedIndices.add(i)
      errBlock.push(collapsed[i])
    }
    errText = errBlock.join('\n')
  }

  const tailStart = Math.max(0, collapsed.length - Math.min(18, maxTailLines))
  const tailBlock: string[] = []
  for (let i = tailStart; i < collapsed.length; i += 1) {
    if (!usedIndices.has(i)) tailBlock.push(collapsed[i])
  }
  const tailText = tailBlock.join('\n')

  const footer = logPath ? `\n[完整原始日志: ${logPath}]` : '\n[输出已智能截断以节省上下文]'
  const sep = '\n... [已智能折叠中间输出] ...\n'
  const budget = Math.max(128, maxChars - footer.length)

  let body: string
  if (errText && tailText) {
    const innerBudget = Math.max(64, budget - sep.length)
    const errCap = Math.max(64, Math.floor(innerBudget * 0.58))
    const tailCap = Math.max(64, innerBudget - Math.min(errText.length, errCap))
    const trimmedErr = errText.length > errCap ? `${errText.slice(0, Math.max(0, errCap - 1))}…` : errText
    const trimmedTail = tailText.length > tailCap ? `…${tailText.slice(tailText.length - Math.max(0, tailCap - 1))}` : tailText
    body = `${trimmedErr}${sep}${trimmedTail}`
  } else if (errText) {
    body = errText.length > budget ? `${errText.slice(0, Math.max(0, budget - 1))}…` : errText
  } else if (tailText) {
    body = tailText.length > budget ? `…${tailText.slice(tailText.length - Math.max(0, budget - 1))}` : tailText
  } else {
    body = fullClean.slice(0, budget)
  }
  const text = `${body}${footer}`

  const tailLines = collapsed.slice(-maxTailLines)
  if (logPath) {
    tailLines.push(`[完整日志] ${logPath}`)
  }

  return {
    text,
    tailLines: tailLines.slice(-maxTailLines),
    truncated: true,
    ...(logPath ? { logPath } : {}),
    originalChars: raw.length,
    prunedChars: text.length,
  }
}
