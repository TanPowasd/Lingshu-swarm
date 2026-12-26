import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { NativeModuleSetup } from 'dsh-swarm/platform'
import { notebookCheckLabel, summarizeNotebookCheck } from './notebook.js'
import type { NotebookCheck } from './notebook.js'

export interface NotebookReceipt {
  readonly check: NotebookCheck
  readonly at: number
}
type Listener = (agent: Agent, receipt: NotebookReceipt) => void
export interface MemoryService {
  readonly apiVersion: 1
  subscribe(listener: Listener): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    lingshuMemory: MemoryService
  }
}

const setup: NativeModuleSetup = ({ host, hooks, command, rpc, signal, onDispose }) => {
  const recent = new WeakMap<Agent, NotebookReceipt>()
  const listeners = new Set<Listener>()
  const inspect = (agent?: Agent) => {
    if (!agent) return { access: 'idle', message: '会话尚未运行。打开项目主会话后再查看。' }
    if (agent.session.header.origin || agent.session.header.parentSession) {
      return { access: 'side', message: '成员会话不提供记忆检索。请由主会话核实必要约束。' }
    }
    const available = !!agent.ctx.tools.get('notebook_recall', agent)
    const last = recent.get(agent)
    return {
      access: available ? 'direct' : 'absent',
      message: available
        ? '已接入只读检索。可见工具不代表已授权。请在项目笔记本中核对当前模型与来源。'
        : '当前会话没有直接检索入口。请检查同一 Web 配置中的 LLMnotBook 和会话预设。',
      ...(last ? { at: last.at, summary: notebookCheckLabel(last.check) } : {}),
    }
  }
  const service: MemoryService = {
    apiVersion: 1,
    subscribe(listener) {
      signal.throwIfAborted()
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  host.provide('lingshuMemory', service)
  onDispose(() => listeners.clear())
  hooks.on('tools/result', (exec, result) => {
    const agent = exec.agent
    if (exec.name !== 'notebook_recall' || !agent || !exec.toolStep || exec.parent || exec.host) return
    if (agent.session.header.origin || agent.session.header.parentSession) return
    const check = result.isError ? { status: 'unavailable' as const } : summarizeNotebookCheck(result.value)
    const receipt = Object.freeze({ check: Object.freeze(check), at: Date.now() })
    recent.set(agent, receipt)
    for (const listener of [...listeners]) {
      try { listener(agent, receipt) }
      catch { host.logger.warn('项目记忆回执处理失败，已跳过该订阅者。') }
    }
  }, { phase: 'bridge', label: 'memory:direct-recall' })

  command(({ agent }) => {
    const view = inspect(agent)
    return { kind: 'success', text: [view.message, 'summary' in view && view.summary].filter(Boolean).join('\n') }
  })
  rpc('status', payload => {
    const id = (payload as { sessionId?: unknown } | null)?.sessionId
    return inspect(typeof id === 'string' && id ? host.agents.get(SessionId(id)) : undefined)
  })
}

export default setup
