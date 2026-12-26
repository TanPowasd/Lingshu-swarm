import { request } from 'node:http'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { BlockAssembler } from '@deepseek-ai/dsh-llm'
import type { Planner, Route } from './types.js'
import { Notice, requireThat } from './types.js'
import { messages, schema } from './plan.js'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap { 'lingshu-skydive': true }
}
type Local = Exclude<Route, { via: 'session' }>
type Provider = Local['via']
export interface Binding { name: string; plan: Planner; valid(): boolean; timeout?: number }

export function selected(agent: Agent) {
  try {
    const { provider, model } = agent.model.current() ?? {}
    if (provider && model) return { provider, model, name: provider + ' / ' + model }
  } catch { /* No route configured yet. */ }
}

export function sessionBinding(agent: Agent): Binding {
  const choice = selected(agent)
  requireThat(choice, '主会话还没有可用模型，请先选择模型或改用本机模型。')
  const valid = () => {
    const current = selected(agent)
    return current?.provider === choice.provider && current.model === choice.model
  }
  return {
    name: choice.name, valid,
    async plan(input, signal) {
      const { system, user } = messages(input)
      signal.throwIfAborted()
      const assembler = new BlockAssembler()
      let size = 0
      let ended = false
      for await (const chunk of agent.ctx.llm.stream({
        provider: choice.provider, model: choice.model,
        // DSH's provider-neutral stream has no response_format field. Supply the same closed grammar in-band.
        system: system + 'note只能在最外层出现。严格遵循以下JSON Schema：' + JSON.stringify(schema),
        messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
        temperature: 0, maxTokens: 2048, sessionId: agent.session.id, purpose: 'lingshu-skydive', signal,
      })) {
        signal.throwIfAborted()
        requireThat(!ended, '会话模型返回了异常的结束信号。')
        if (chunk.type === 'text-delta') size += chunk.text.length
        requireThat(size <= 24_000 && chunk.type !== 'tool-call-delta', '不接受工具调用或过长的操作计划。')
        assembler.push(chunk)
        if (chunk.type === 'finish') {
          ended = true
          requireThat(chunk.reason.kind === 'stop', '会话模型未正常完成，没有执行操作。')
        }
      }
      signal.throwIfAborted()
      const blocks = assembler.blocks().filter(block => block.type !== 'reasoning')
      const result = blocks[0]
      requireThat(ended && blocks.length === 1 && result?.type === 'text', '没有收到完整的模型回答。')
      return result.text
    },
  }
}

// Two fixed, loopback-only protocols. No supplied URL, credentials, cookies, proxy, redirects or retries.
function localRequest(via: Provider, signal: AbortSignal, data?: unknown): Promise<unknown> {
  signal.throwIfAborted()
  const studio = via === 'studio'
  const label = studio ? 'LM Studio' : 'Ollama'
  const body = data ? Buffer.from(JSON.stringify(data)) : undefined
  return new Promise((resolve, reject) => {
    const failed = () => reject(new Notice(label + ' 连接失败，请检查本机服务与模型。'))
    const req = request({
      host: '127.0.0.1', port: studio ? 1234 : 11434, signal, agent: false,
      path: studio ? (body ? '/v1/chat/completions' : '/v1/models') : (body ? '/api/chat' : '/api/tags'),
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {},
    }, response => {
      response.on('error', failed)
      if (response.statusCode !== 200) {
        reject(new Notice(label + ' 返回 HTTP ' + response.statusCode + '，请检查所选模型和结构化输出支持。'))
        response.destroy()
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (piece: Buffer) => {
        size += piece.length
        if (size > 512 * 1024) { response.destroy(); failed(); return }
        chunks.push(piece)
      })
      response.once('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { failed() }
      })
    })
    req.once('error', failed)
    req.end(body)
  })
}

export async function models(via: Provider, signal: AbortSignal): Promise<string[]> {
  const body = await localRequest(via, AbortSignal.any([signal, AbortSignal.timeout(4000)])) as {
    data?: { id?: unknown }[]; models?: { name?: unknown }[]
  }
  const names = via === 'studio' ? body?.data?.map(row => row.id) : body?.models?.map(row => row.name)
  const usable = names?.filter((name): name is string =>
    typeof name === 'string' && name.length > 0 && name.length <= 180 && !/embed|rerank|[\r\n]/i.test(name))
  requireThat(usable?.length, '本机服务未列出可用的对话模型。')
  return [...new Set(usable)].slice(0, 128)
}

export function localBinding({ via, model }: Local): Binding {
  const studio = via === 'studio'
  return {
    name: (studio ? 'LM Studio' : 'Ollama') + ' / ' + model,
    timeout: 120_000,
    valid: () => true,
    async plan(input, signal) {
      const { system, user } = messages(input)
      const common = {
        model, stream: false,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }
      const result = await localRequest(via, signal, studio ? {
        ...common, max_tokens: 2048, temperature: 0, reasoning_effort: 'none',
        response_format: { type: 'json_schema', json_schema: { name: 'skydive', strict: true, schema } },
      } : {
        ...common, think: false, options: { temperature: 0, num_predict: 2048 }, format: schema,
      }) as {
        choices?: { message?: { content?: unknown }; finish_reason?: string }[]
        done?: boolean; done_reason?: string; message?: { content?: unknown }
      }
      signal.throwIfAborted()
      const first = result?.choices?.[0]
      const text = studio ? first?.message?.content : result?.message?.content
      const complete = studio ? first?.finish_reason === 'stop' : result?.done && result.done_reason === 'stop'
      requireThat(complete && typeof text === 'string', '本机模型没有返回完整的操作计划。')
      return text
    },
  }
}
