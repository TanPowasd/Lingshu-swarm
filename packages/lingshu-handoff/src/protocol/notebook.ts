import type { NotebookCheck } from './types.js'

// The pair of 24-hex identifiers distinguishes an upstream anchor from a board #seq.
export const NOTEBOOK_ANCHOR = String.raw`\[[a-f0-9]{24}#\d{1,16} · [a-f0-9]{24}(?::L[1-9]\d{0,9})?\]`

/** Always describes a past check. A later check still needs its own authorization. */
export function notebookCheckLabel(check: NotebookCheck): string {
  switch (check.status) {
    case 'insufficient': return '上次查证未命中。当前授权范围内缺少依据。'
    case 'unavailable': return '上次无法查证。需要历史依据时，请在主会话核对模型与来源授权。'
    case 'unknown': return '上次查证结果无法识别，不能确认历史结论。'
    case 'evidence': return [
      `上次查到 ${check.count} 条历史摘录`,
      check.partial && '含节选', check.ambiguous && '任务有歧义', check.conflict && '有冲突',
    ].filter(Boolean).join('，') + '。按需回读原文，核对当前项目。'
  }
}
