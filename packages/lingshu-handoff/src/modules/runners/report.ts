import { parseBoardTag } from '../../protocol/tools.js'
import type { ExternalWorkerTurnResult } from './types.js'

/** A successful process may still report a blocker or only a checkpoint. */
export function externalTurnReport(runtime: string | undefined, result: ExternalWorkerTurnResult) {
  const summary = result.summaryText.trim()
  const marker = parseBoardTag(summary)
  const tag = !result.ok || result.readOnlyViolation || !summary || marker === 'blocked' ? 'blocked' as const
    : marker === 'checkpoint' ? 'checkpoint' as const : 'done' as const
  const files = result.changedFiles
  const detail = !result.ok ? result.error || summary || '外部执行体执行失败'
    : summary || '外部执行体未返回结果，请检查本轮输出。'
  const fileNote = files.length
    ? `\n变更文件：${files.slice(0, 12).join(', ')}${files.length > 12 ? ` 等 ${files.length} 个` : ''}`
    : ''
  // Quoted mentions from a CLI summary must not route additional work.
  const body = detail.replace(/^(?:@coordinator\s+)?\[(?:done|checkpoint|blocked)\]\s*/i, '')
  const text = `@coordinator [${tag}] (${runtime ?? 'cli'}) ${(body + fileNote).replace(/@/g, '＠')}`
  return {
    tag, text: text.slice(0, 3500),
    meta: { kind: 'external-turn', agentRuntime: runtime ?? 'cli', ...(files.length ? { changedFiles: files } : {}) },
  }
}
