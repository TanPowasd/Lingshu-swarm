import { Worker } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { mountSkill } from './skill.js'
import type {} from '@deepseek-ai/dsh-skill'
import type { FeatureContext, RegisteredFeature } from './host.js'
import { ModuleError, describePackage, type ModulePackage, type Native, type Portable } from './packages.js'

const workerURL = new URL(import.meta.url.endsWith('.ts') ? '../../lib/module-worker.js' : './module-worker.js', import.meta.url)
type Inputs = Record<string, string>

/** DSH links source plugins outside the profile tree. Resolve additional host
 * services from the same SDK installation as the declared tools peer. */
function resolvePeer(name: string) {
  try { return import.meta.resolve(name) } catch (error) {
    if (!/^@deepseek-ai\/[a-z0-9-]+(?:\/[a-z0-9.-]+)*$/.test(name)) throw error
    try {
      const sdk = createRequire(import.meta.resolve('@deepseek-ai/dsh-tools'))
      return pathToFileURL(sdk.resolve(name)).href
    } catch {
      throw new ModuleError('MISSING_PEER', '当前 DSH 缺少模块需要的宿主接口 ' + name + '。')
    }
  }
}

/** ESM data URLs cannot resolve package names. Link imports at activation time. */
function linkPeers(source: string) {
  return source.replace(/"lingshu-peer:((?:@deepseek-ai\/[a-z0-9-]+(?:\/[a-z0-9.-]+)*)|zod|dsh-swarm\/(?:hooks|platform))"/g,
    (_match, name: string) => JSON.stringify(resolvePeer(name)))
}

/** Limit concurrent workers across all portable modules within one platform. */
export class ModuleRunner {
  private running = 0
  constructor(private readonly nativeDeadlineMs = 10_000) {}

  /** A trusted async entry that never settles must not hold the whole manager's write queue. */
  async native(ctx: FeatureContext, pkg: Native) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const activate = async () => {
      const source = linkPeers(pkg.server) + '\n//# sourceURL=lingshu://module/' + pkg.id + '/' + pkg.version + '/server.mjs'
      const exported = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
      if (typeof exported.default !== 'function') throw new ModuleError('BAD_ENTRY', '服务端模块须默认导出 setup 函数。')
      const { defineTool } = await import('@deepseek-ai/dsh-tools')
      ctx.signal.throwIfAborted()
      await exported.default(ctx, { defineTool, resolvePeer })
    }
    try {
      await Promise.race([activate(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ModuleError('START_TIMEOUT', '原生模块启动超时。')), this.nativeDeadlineMs)
      })])
    } finally { clearTimeout(timer) }
  }

  async execute(program: string, fields: Inputs | undefined, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    if (this.running >= 4) throw new ModuleError('BUSY', '已有 4 个模块任务正在运行，请稍后重试。')
    const worker = new Worker(workerURL, {
      workerData: { program, fields }, env: {}, execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
    })
    this.running++
    try {
      const stop = AbortSignal.any([signal, AbortSignal.timeout(5000)])
      return await new Promise<string>((resolve, reject) => {
        const fail = () => reject(new ModuleError('EXECUTION_FAILED', '模块执行中断或超时。'))
        worker.once('error', fail)
        worker.once('exit', fail)
        worker.once('message', (result: { text?: string; error?: string }) => {
          if (typeof result.text === 'string') resolve(result.text)
          else reject(new ModuleError('EXECUTION_FAILED', result.error || '模块执行失败。'))
        })
        stop.addEventListener('abort', fail, { once: true })
        if (stop.aborted) fail()
      })
    } finally {
      try { await worker.terminate() } finally { this.running-- }
    }
  }
}

function readFields(pkg: Portable, input: unknown): Inputs {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ModuleError('BAD_INPUT', '请输入字段。')
  const row = input as Record<string, unknown>
  const result: Inputs = {}
  let total = 0
  for (const field of pkg.form.fields) {
    const value = row[field.name] ?? field.initial ?? field.choices?.[0] ?? ''
    if (typeof value !== 'string' || (field.required && !value.trim())
      || (field.choices && !field.choices.includes(value))) throw new ModuleError('BAD_INPUT', '请检查「' + field.label + '」。')
    total += value.length
    if (total > 65536) throw new ModuleError('BAD_INPUT', '总输入不能超过 65,536 个字符。')
    result[field.name] = value
  }
  return result
}

async function loadPortable(context: FeatureContext, pkg: Portable, pool: ModuleRunner) {
  const lifetime = new AbortController()
  context.onDispose(() => lifetime.abort())
  await pool.execute(pkg.program, undefined, lifetime.signal)
  const run = (values: unknown, signal: AbortSignal) =>
    pool.execute(pkg.program, readFields(pkg, values), AbortSignal.any([signal, lifetime.signal]))
  context.command(async ({ rawInput, signal }) => {
    try {
      const key = pkg.form.fields[0].name
      const text = await run(rawInput ? { [key]: rawInput } : {}, signal)
      return { kind: 'success', text }
    } catch (error) {
      return { kind: 'error', text: error instanceof ModuleError ? error.message : '模块任务已中断。' }
    }
  })
  context.rpc('run', async (payload, signal) => {
    const fields = (payload as { fields?: unknown } | null)?.fields
    return { text: await run(fields, signal) }
  })
  if (pkg.tool) {
    const { defineTool } = await import('@deepseek-ai/dsh-tools')
    const parameters = Object.fromEntries(pkg.form.fields.map(field => [field.name, {
      type: 'string' as const, description: field.label,
      ...(field.choices ? { enum: field.choices } : {}),
      ...(field.required && field.initial === undefined ? { required: true as const } : {}),
    }]))
    context.host.tools.register(defineTool({
      name: describePackage(pkg).tool!,
      description: pkg.description, host: 'independent', parameters,
      output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
      isConcurrencySafe: () => true,
      execute: (args, exec) => run(args, exec.signal),
    }))
  }
}

/** Local inbox modules are trusted host extensions, never a sandbox for uploads. */
export function externalFeature(pkg: ModulePackage, pool: ModuleRunner): RegisteredFeature {
  const inject = pkg.kind === 'native' ? pkg.inject ?? [] : pkg.tool ? ['tools'] : []
  return {
    id: pkg.id, title: pkg.title, description: pkg.description,
    requires: pkg.requires, skill: pkg.skill ? 'lingshu-' + pkg.id : undefined,
    after: pkg.kind === 'native' ? pkg.after : undefined,
    inject: [...new Set([...inject, ...(pkg.skill ? ['skills'] : [])])],
    async setup(ctx) {
      if (pkg.kind === 'portable') await loadPortable(ctx, pkg, pool)
      else await pool.native(ctx, pkg)
      await mountSkill(ctx, pkg)
    },
  }
}
