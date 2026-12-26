/** Cordis entry for the optional Lingshu Web preset. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { PtcToolRegistry, type Config as PtcConfig } from '@deepseek-ai/dsh-tool-registry-ptc'
import { RUN_CODE_NAME } from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'

export const name = 'dsh-swarm-ptc'
export const inject = ['tools', 'systemPrompt', 'ptcRuntime']
export const Config = PtcToolRegistry.Config
const RECALL = 'notebook_recall'

function isRoot(scope?: object): boolean {
  const header = (scope as Agent | undefined)?.session?.header
  return !!header && !header.origin && !header.parentSession
}

/**
 * LLMnotBook accepts direct, model-declared calls only. Keep the original
 * definition, identity, approval pipeline and scope restrictions intact.
 * Its results never enter the persistent TypeScript environment automatically.
 */
export function apply(ctx: Context, config: PtcConfig): void {
  const registrations = new NativeToolRegistry('Lingshu preset')
  const program = new PtcToolRegistry(ctx, { name: RUN_CODE_NAME, host: 'bound', config })
  const allowDirectRecall = (scope?: object) => isRoot(scope) && ctx.get('lingshuMemory') !== undefined
  program.include({
    get: (name, scope) => name === RECALL ? undefined : registrations.get(name, scope),
    getAll: scope => registrations.getAll(scope).filter(entry => entry.name !== RECALL),
  })
  ctx.tools.setRoot({
    register: tool => registrations.register(tool),
    include: source => registrations.include(source),
    get: (name, scope) => name === RECALL && allowDirectRecall(scope)
      ? registrations.get(name, scope)
      : program.get(name),
    getAll: scope => {
      const recall = allowDirectRecall(scope) ? registrations.get(RECALL, scope) : undefined
      return recall ? [...program.getAll(), recall] : program.getAll()
    },
  })

  ctx.systemPrompt.section({
    name: 'dsh-swarm:program-tools',
    order: ctx.systemPrompt.getSectionOrder('PTC_ONLY'),
    interpolate: false,
    text: ({ toolStep }) => {
      if (!program.declaredBy(toolStep)) return ''
      return toolStep?.declarations.some(t => t.name === RECALL)
        ? 'SDK 工具通过 run_code 调用。notebook_recall 必须单独直接调用，不能放进程序。先读结果，再决定下一步。工具可见不代表已授权。'
        : '只直接调用 run_code。程序内使用本轮 SDK 声明的工具。'
    },
  })
  ctx.systemPrompt.section({
    name: 'tools:sdk',
    order: ctx.systemPrompt.getSectionOrder('TOOLS_SDK'),
    interpolate: false,
    text: ({ toolStep }) => toolStep && program.declaredBy(toolStep) ? program.renderSdk(toolStep) : '',
  })
}
