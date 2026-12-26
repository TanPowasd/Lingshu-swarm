import type { ReactNode } from 'react'
import { NOTEBOOK_ANCHOR } from '../../protocol/notebook.js'

// ---------------------------------------------------------------------------
// Message Text Tokenizer (`file:line` code pills, `LLMnotBook` citations, `@mention`, `#seq`)
// ---------------------------------------------------------------------------

const FILE_LINE_RE = /^(?:[A-Za-z]:[\\/])?[A-Za-z0-9_.\-/\\]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|css|scss|md|yml|yaml|sh|ps1|py|rs|go|java|sql|html|svg):\d+(?:-\d+)?$/i
const INLINE_TOKEN_RE = new RegExp(/`([^`\r\n]{1,160})`|\[(LLMnotBook|notebook|记忆)(?::([^\]\r\n]{1,80}))?\]|(?:(?<![A-Za-z0-9._-])@([a-z0-9][a-z0-9_-]{0,23})(?![A-Za-z0-9_-]|\.[A-Za-z]))|(?<![A-Za-z0-9])#(\d{1,6})(?![A-Za-z0-9])/gi.source + '|(' + NOTEBOOK_ANCHOR + ')', 'gi')

export function renderRichMessage(text: string, onJumpSeq: (seq: number) => void): ReactNode[] {
  const nodes: ReactNode[] = []
  let lastIndex = 0
  INLINE_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  let keyIdx = 0

  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    if (match[1] !== undefined) {
      const code = match[1]
      const isFileRef = FILE_LINE_RE.test(code.trim())
      nodes.push(
        <code
          key={`c-${keyIdx++}`}
          className={isFileRef ? 'sw-code-ref sw-file-ref' : 'sw-code-ref'}
          title={isFileRef ? `代码位置引用：${code}` : undefined}
        >
          {code}
        </code>,
      )
    } else if (match[6] !== undefined) {
      nodes.push(
        <span key={`anchor-${keyIdx++}`} className="sw-nb-cite sw-nb-anchor" title="笔记本原文定位符。请在已授权的主会话中回读核对。">
          {match[6]}
        </span>,
      )
    } else if (match[2] !== undefined) {
      const label = match[3] ? `${match[2]}: ${match[3]}` : match[2]
      nodes.push(
        <span key={`nb-${keyIdx++}`} className="sw-nb-cite" title={`LLMnotBook 记忆引用：${label}`}>
          {label}
        </span>,
      )
    } else if (match[4] !== undefined) {
      nodes.push(
        <span key={`m-${keyIdx++}`} className="sw-mention">
          @{match[4]}
        </span>,
      )
    } else if (match[5] !== undefined) {
      const seqNum = Number.parseInt(match[5], 10)
      nodes.push(
        <button
          key={`s-${keyIdx++}`}
          type="button"
          className="sw-seq-ref"
          title={`跳转到消息 #${seqNum}`}
          onClick={() => onJumpSeq(seqNum)}
        >
          #{seqNum}
        </button>,
      )
    }
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}
