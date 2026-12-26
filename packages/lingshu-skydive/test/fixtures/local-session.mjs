// Integration fixture only. The DSH session provider forwards the real one-shot to an explicitly chosen LM Studio model.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

export const name = 'skydive-fixture'
export const inject = ['agentPresets', 'agents', 'llm', 'webServer', 'lingshu.platform']
export async function apply(ctx) {
  const model = process.env.SKYDIVE_TEST_MODEL
  assert.ok(model && process.env.SKYDIVE_FIXTURE === process.cwd())
  assert.equal(process.env.DSH_HOME, join(process.cwd(), '..', '.dsh'))
  // Exercise the optional speech boundary without a microphone, audio storage or a cloud service.
  if (process.env.SKYDIVE_TEST_SPEECH === '1' && !ctx.get('speechController')) ctx.provide('speechController', {
    catalog: () => ({
      selection: { providerId: 'test-only' },
      providers: [{ id: 'test-only', name: 'Test WAV', location: 'host-local', preparation: { phase: 'ready' } }],
    }),
    async transcribe({ audioBase64, providerId }) {
      const bytes = Buffer.from(audioBase64, 'base64')
      assert.equal(providerId, 'test-only')
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
      assert.equal(bytes.readUInt32LE(24), 16000)
      assert.equal(bytes.readUInt16LE(34), 16)
      assert.equal(bytes.readUInt32LE(40), bytes.length - 44)
      assert.ok(bytes.length > 1600 && bytes.length <= 480044)
      appendFileSync('transcribed.txt', 'ok')
      return { text: '测试转写的草稿指令' }
    },
  })
  const sdk = createRequire(process.env.SKYDIVE_HOST)
  const { LlmAdapter, createUserMessage } = await import(pathToFileURL(sdk.resolve('@deepseek-ai/dsh-llm')).href)
  ctx.llm.registerAdapter(['sky-local'], new class extends LlmAdapter {
    async listModels(provider) { return [{ provider, id: model, name: model }] }
    async resolveModel(provider, id) { return { provider, id, name: id } }
    async *stream(options) {
      // Make one blank test session visible to the sidebar. This branch never handles module calls.
      if (options.purpose !== 'lingshu-skydive') {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Ready' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      assert.equal(options.model, model)
      assert.equal(options.tools, undefined)
      assert.equal(options.messages.length, 1)
      const ollama = process.env.SKYDIVE_TEST_PROVIDER === 'ollama'
      const messages = [{ role: 'system', content: options.system }, { role: 'user', content: options.messages[0].content[0].text }]
      const reply = await fetch(ollama ? 'http://127.0.0.1:11434/api/chat' : 'http://127.0.0.1:1234/v1/chat/completions', {
        signal: options.signal, method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ollama ? {
          model, messages, stream: false, think: false, options: { temperature: 0, num_predict: 2048 },
        } : { model, messages, reasoning_effort: 'none', temperature: options.temperature, max_tokens: options.maxTokens }),
      })
      assert.ok(reply.ok)
      const result = await reply.json()
      const usage = ollama ? { prompt_tokens: result.prompt_eval_count, completion_tokens: result.eval_count,
        total_tokens: result.prompt_eval_count + result.eval_count } : result.usage
      assert.equal(ollama ? result.done_reason : result.choices[0].finish_reason, 'stop')
      const text = ollama ? result.message.content : result.choices[0].message.content
      appendFileSync('inference-count.txt', String(usage.completion_tokens) + '\n')
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens, totalTokens: usage.total_tokens } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }())
  const ready = setTimeout(async () => {
    const handle = await ctx.agents.create({
      sessionId: 'skydive-test', meta: { cwd: process.cwd() }, agentOptions: { provider: 'sky-local', model },
      setup: async scope => { await ctx.agentPresets.mount(scope) },
    })
    handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Skydive session' }], source: { kind: 'user' } }))
    await handle.agent.whenIdle()
    handle.agent.session.append('session/title', { title: 'Skydive session', messageSeqs: [], source: { kind: 'user' } })
    appendFileSync('created.txt','ready')
    ctx.effect(() => () => handle.dispose())
  }, 350)
  ctx.effect(() => () => clearTimeout(ready))
}
