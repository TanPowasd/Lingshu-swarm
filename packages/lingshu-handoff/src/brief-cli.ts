/** Standalone, read-only export from one explicitly selected DSH JSONL session log. */
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { createZstdDecompress } from 'node:zlib'
import { applySwarmRecord, type SwarmProjectionState } from './modules/store-board/ledger.js'
import { buildHandoffBrief, renderHandoffBrief } from './protocol/handoff.js'
import { renderNotebookDraft } from './protocol/memory.js'
import { BOARD_RECORD_TYPE, DELTA_RECORD_TYPE, ROSTER_RECORD_TYPE } from './protocol/types.js'

const usage = 'handoff-brief [--json | --memory] <session.jsonl | session.jsonl.zstd>'
const recordTypes = new Set<string>([BOARD_RECORD_TYPE, DELTA_RECORD_TYPE, ROSTER_RECORD_TYPE])

async function readSnapshot(file: string) {
  const info = await stat(file)
  if (!info.isFile()) throw new Error('请指定一个会话日志文件。')
  const source = createReadStream(file)
  const decoder = /\.zstd$/i.test(file) ? createZstdDecompress() : undefined
  const input = decoder ?? source
  if (decoder) {
    source.on('error', err => decoder.destroy(err))
    source.pipe(decoder)
  }
  let snapshot: SwarmProjectionState = null
  let number = 0
  try {
    for await (const raw of createInterface({ input, crlfDelay: Infinity })) {
      number++
      const line = raw.trim()
      if (!line) continue
      let event: unknown
      try {
        event = JSON.parse(line)
      } catch {
        throw new Error(`第 ${number} 行不是完整 JSON，请检查日志是否仍在写入。`)
      }
      if (!event || typeof event !== 'object') continue
      const { type, data, ignorable } = event as Record<string, unknown>
      if (typeof type !== 'string' || ignorable !== true || !recordTypes.has(type)) continue
      snapshot = applySwarmRecord(snapshot, { type, data })
    }
  } finally {
    input.destroy()
    source.destroy()
  }
  if (!snapshot) throw new Error('未找到有效的 dsh-swarm 记录。请使用根会话的 JSONL 日志。')
  return snapshot
}

async function main(args: string[]) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage + '\n只读解析指定日志，输出最近一次交接快照。--memory 生成待审核的项目记忆草稿。不会连接或唤醒会话。')
    return
  }
  const files = args.filter(arg => arg !== '--json' && arg !== '--memory')
  if (args.length > 2 || files.length !== 1 || files[0].startsWith('-')) throw new Error(usage)
  const state = await readSnapshot(files[0])
  if (args.includes('--memory')) {
    console.log(renderNotebookDraft(state))
    return
  }
  const brief = buildHandoffBrief(state)
  if (state.status === 'active') {
    brief.next = { action: 'review', instruction: '离线快照。先核对原会话和工作树是否仍在运行，避免重复派工。' }
  }
  if (args.includes('--json')) console.log(JSON.stringify({ ...brief, offline: true }))
  else console.log('离线快照 · 成员和进度以日志最后记录为准。\n\n' + renderHandoffBrief(brief))
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const message = error instanceof Error && !('code' in error) ? error.message : '无法读取日志，请检查路径、权限和压缩格式。'
  console.error('handoff-brief: ' + message)
  process.exitCode = 1
})
