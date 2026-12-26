import { describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { NativeModuleSetup } from 'dsh-swarm/platform'
import setup, { type MemoryService } from '../src/server.js'
import { summarizeNotebookCheck } from '../src/notebook.js'

const row = { citation: '[' + 'a'.repeat(24) + '#42 · ' + 'b'.repeat(24) + ':L7]', text: 'private-source', partial: true }
const payload = JSON.stringify({
  status: 'evidence', query: 'never-export-this', evidence: [row], ambiguous: true, links: [{ kind: 'conflicts' }],
})

describe('project memory alone', () => {
  it('exports the standalone skill once and preserves an existing personal copy', () => {
    const temp = mkdtempSync(join(tmpdir(), 'memory-skill-'))
    try {
      const run = () => spawnSync(process.execPath, [join(import.meta.dirname, '../scripts/export-skill.mjs'), temp],
        { cwd: temp, encoding: 'utf8', windowsHide: true })
      const first = run()
      expect(first.status, first.stderr).toBe(0)
      const skill = join(temp, 'lingshu-memory/SKILL.md')
      expect(readFileSync(skill, 'utf8')).toContain('name: lingshu-memory')
      writeFileSync(skill, 'local changes')
      expect(run().status).not.toBe(0)
      expect(readFileSync(skill, 'utf8')).toBe('local changes')
    } finally { rmSync(temp, { recursive: true, force: true, maxRetries: 4 }) }
  })

  it('returns only validated status and flags even if raw data contains private fields', () => {
    expect(summarizeNotebookCheck(payload)).toEqual({
      status: 'evidence', count: 1, partial: true, conflict: true, ambiguous: true,
    })
    for (const evidence of [[], [row, null], [{ ...row, text: ' ' }], [{ ...row, citation: 'board #2' }]]) {
      expect(summarizeNotebookCheck({ status: 'evidence', evidence })).toEqual({ status: 'unknown' })
    }
  })

  it('isolates independent subscribers, ignores indirect calls and releases the service on disposal', async () => {
    const lifetime = new AbortController()
    let service!: MemoryService
    let clear!: () => void
    let event!: (execution: object, result: { value: string }) => void
    const warn = vi.fn()
    const host = { logger: { warn }, provide(key: string, value: MemoryService) {
      expect(key).toBe('lingshuMemory')
      service = value
    } }
    const ctx = {
      host, hooks: { on(name: string, fn: typeof event) { expect(name).toBe('tools/result'); event = fn } },
      command() {}, rpc() {}, onDispose(fn: typeof clear) { clear = fn }, signal: lifetime.signal,
    }
    await setup(ctx as unknown as Parameters<NativeModuleSetup>[0], {} as Parameters<NativeModuleSetup>[1])
    expect(service.apiVersion).toBe(1)
    const received = vi.fn()
    const stop = service.subscribe(() => { throw new Error('private subscriber data') })
    service.subscribe(received)
    const agent = { session: { header: {} } } as Agent
    const call = { name: 'notebook_recall', toolStep: {}, agent }
    for (const extra of [{ name: 'read' }, { parent: {} }, { host: {} }, { toolStep: null },
      { agent: { session: { header: { origin: {} } } } }, { agent: { session: { header: { parentSession: 'root' } } } }]) {
      event({ ...call, ...extra }, { value: payload })
    }
    expect(received).not.toHaveBeenCalled()
    event(call, { value: payload })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private')
    expect(received).toHaveBeenCalledTimes(1)
    const receipt = received.mock.calls[0][1]
    expect(receipt.check).toEqual(summarizeNotebookCheck(payload))
    expect(Object.isFrozen(receipt.check)).toBe(true)
    expect(JSON.stringify(receipt)).not.toMatch(/private-source|never-export-this|citation/)
    stop()
    lifetime.abort()
    clear()
    expect(() => service.subscribe(received)).toThrow()
    event(call, { value: payload })
    expect(received).toHaveBeenCalledTimes(1)
  })
})
