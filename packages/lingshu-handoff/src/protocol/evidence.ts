import type { BoardMessage, HandoffEvidence } from './types.js'

/** Compact one data field for a portable brief. No access to environment or session services. */
export function excerpt(raw: string, limit: number): string {
  const text = raw
    .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/gi, '[redacted]')
    .replace(/(\b(?:bearer|basic)\s+)[\w.+/_~=-]+/gi, '$1[redacted]')
    .replace(/((?:[\w-]{0,64}(?:api[_-]?key|token|password|secret|authorization|cookie))["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[redacted]')
    .replace(/\b(?:sk-[\w-]{10,}|gh[pousr]_[\w-]{12,}|github_pat_[\w-]{12,})\b/g, '[redacted]')
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[redacted]@')
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\s]+/gu, ' ').trim()
  return clip(text, limit)
}

export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  return text.slice(0, limit - 1).replace(/[\ud800-\udbff]$/, '') + '…'
}

export function boardEvidence(post: BoardMessage): HandoffEvidence | undefined {
  const { seq, author, authorRole, tag, meta } = post
  if (tag === 'stall' || (tag === 'note' && authorRole !== 'human')) return
  if (tag === 'note' && (meta?.kind === 'pause' || meta?.kind === 'unland')) return
  const taskId = typeof meta?.taskId === 'string' ? excerpt(meta.taskId, 64) : undefined
  const target = post.mentions.find(name => name !== 'coordinator' && name !== 'all')
  return {
    seq, author: excerpt(author, 32), authorRole, tag, text: excerpt(post.text, 220),
    ...(taskId ? { taskId } : {}), ...(target ? { target: excerpt(target, 32) } : {}),
  }
}

/** Keep independent slots for decisions, instructions and each member's recent progress.
 * A noisy worker cannot replace all the other members' checkpoints. Latest first. */
export function retainEvidence(items: readonly HandoffEvidence[]): HandoffEvidence[] {
  const slots = { human: 3, decision: 4, claim: 5, progress: 8 }
  const seen = new Set<string>()
  const kept: HandoffEvidence[] = []
  for (const item of [...items].sort((a, b) => b.seq - a.seq)) {
    const kind = item.authorRole === 'human' ? 'human'
      : item.tag === 'decision' ? 'decision' : item.tag === 'claim' ? 'claim' : 'progress'
    if (slots[kind] === 0) continue
    const key = kind === 'progress' ? 'progress/' + item.author + '/' + (item.taskId ?? '')
      : kind === 'claim' ? 'claim/' + (item.target ?? item.author) : String(item.seq)
    if (seen.has(key)) continue
    seen.add(key)
    slots[kind]--
    kept.push(item)
  }
  return kept
}
