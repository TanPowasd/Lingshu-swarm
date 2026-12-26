import { describe, expect, it, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { FeatureContext, NativeModuleSetup, RpcHandler } from 'dsh-swarm/platform'
import setup from '../src/server.js'
import { sessionBinding } from '../src/model.js'
import { wav } from '../src/ui/voice.js'
import { parsePlan } from '../src/plan.js'

const signal = () => new AbortController().signal
const sample = { task: '指给我看', mode: 'guide' as const, fields: [
  { id: 1, value: '示例', type: 'text' as const, name: '主题', rect: [0, .1, .4, .3] as [number, number, number, number] },
] }
const raw = JSON.stringify({ steps: [{ id: 1, value: '' }], note: '说明' })
const valid: StreamChunk[] = [
  { type: 'block-start', index: 0, blockType: 'text' }, { type: 'text-delta', index: 0, text: raw },
  { type: 'block-end', index: 0, block: { type: 'text', text: raw } }, { type: 'finish', reason: { kind: 'stop' } },
]
function fake(chunks: StreamChunk[]) {
  let model = 'local-test'
  const seen: GenerateOptions[] = []
  const agent = {
    session: { id: 'owner', header: {} },
    model: { current: () => ({ provider: 'target', model }) },
    ctx: { llm: { async *stream(options: GenerateOptions) { seen.push(options); yield* chunks } } },
  } as unknown as Agent
  return { agent, seen, switch: () => { model = 'changed' } }
}

describe('Skydive / server boundaries', () => {
  it('requests one structured response from the actual session route without history, tools or geometry', async () => {
    const fixture = fake(valid)
    const binding = sessionBinding(fixture.agent)
    const answer = await binding.plan(sample, signal())
    expect(parsePlan(answer, sample.fields, 'guide').steps[0].id).toBe(1)
    expect(fixture.seen).toHaveLength(1)
    expect(fixture.seen[0]).toMatchObject({ provider: 'target', model: 'local-test', purpose: 'lingshu-skydive', sessionId: 'owner' })
    expect(fixture.seen[0].messages).toHaveLength(1)
    expect(JSON.stringify(fixture.seen[0].messages)).not.toContain('rect')
    expect(fixture.seen[0].tools).toBeUndefined()
    fixture.switch()
    expect(binding.valid()).toBe(false)
  })
  it('rejects truncated, post-terminal, tool-bearing or aborted completions', async () => {
    for (const chunks of [valid.slice(0, -1), [...valid, ...valid], [{ type: 'finish', reason: { kind: 'tool-calls' } } as StreamChunk]]) {
      const { agent } = fake(chunks)
      await expect(sessionBinding(agent).plan(sample, signal())).rejects.toThrow()
    }
    const fixture = fake(valid)
    await expect(sessionBinding(fixture.agent).plan(sample, AbortSignal.abort())).rejects.toThrow()
    expect(fixture.seen).toHaveLength(0)
  })
  it('rejects idle and member sessions, disabled access and arbitrary payloads before creating a workspace', async () => {
    const { agent } = fake(valid)
    const methods = new Map<string, RpcHandler>()
    const dispose: (() => unknown)[] = []
    const host = {
      inject: vi.fn(),
      agents: { get: (id: string) => id === 'owner' ? agent :
        id === 'child' ? { session: { header: { parentSession: 'owner' } } } : undefined },
    }
    const target = {
      host, settings: { windowsApps: [], localModels: false }, signal: signal(), command: vi.fn(),
      rpc: (name: string, method: RpcHandler) => methods.set(name, method),
      onDispose: (callback: () => unknown) => dispose.push(callback),
    } as unknown as FeatureContext
    await setup(target, {} as Parameters<NativeModuleSetup>[1])
    const call = (name: string, payload: Record<string, unknown>) =>
      methods.get(name)!({ client: 'test-skydive-tab', sessionId: 'owner', ...payload }, signal())
    for (const sessionId of ['', 'child', 'unknown']) expect(await call('status', { sessionId })).toHaveProperty('error')
    expect(await call('status', {})).toMatchObject({ result: { capabilities: { session: 'target / local-test', local: false } } })
    expect(await call('models', { via: 'studio' })).toHaveProperty('error')
    expect(await call('open', { target: { kind: 'window', token: '1'.repeat(32) }, revision: 0 })).toHaveProperty('error')
    expect(await call('open', { target: { kind: 'report', code: 'doIt()' }, revision: 0 })).toHaveProperty('error')
    expect(await call('start', { mode: 'edit', task: 'any', auto: true, pace: 0, route: { via: 'ollama', model: 'x' },
      revision: 0 })).toHaveProperty('error')
    expect(await call('transcribe', { audio: 'a'.repeat(90), revision: 0, provider: 'test' })).toHaveProperty('error')
    await Promise.all(dispose.map(fn => fn()))
  })
  it('encodes canonical mono PCM without playback', () => {
    const bytes = Buffer.from(wav(new Float32Array([-1, 0, 1])))
    expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
    expect(bytes.readUInt32LE(24)).toBe(16000)
    expect(bytes.readUInt32LE(40)).toBe(6)
    expect([44, 46, 48].map(offset => bytes.readInt16LE(offset))).toEqual([-32768, 0, 32767])
  })
})
