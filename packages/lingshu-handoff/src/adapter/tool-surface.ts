import type { Agent } from '@deepseek-ai/dsh-agent'
import { detectNotebookRecall } from '../modules/orchestrator/helpers.js'

/** A program registry may also expose an independent direct recall entry. */
export function usesProgramTools(agent: Agent): boolean {
  try {
    return agent.ctx.tools.get('run_code', agent) !== undefined
  } catch {
    return false
  }
}

export function coordinatorTools(agent: Agent) {
  return { ptc: usesProgramTools(agent), hasNotebookRecall: detectNotebookRecall(agent) }
}
