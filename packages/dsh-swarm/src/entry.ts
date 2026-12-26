/** Bridge a DSH composition row to an already activated, local native module.
 * No URLs or JavaScript are accepted in row configuration. */
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { FEATURE_ID } from './platform/feature.js'

export const name = 'lingshu-entry'
export function apply(ctx: Context, row: { owner: string; slot: string; options?: Record<string, unknown> }) {
  if (!row || ![row.owner, row.slot].every(key => typeof key === 'string' && FEATURE_ID.test(key))) {
    throw new Error('Invalid Lingshu entry point')
  }
  const key = 'lingshu.entry.' + row.owner + '.' + row.slot
  ctx.inject([key], async child => {
    const plugin = child.get(key) as Plugin
    await child.plugin(plugin, row.options ?? {})
  })
}
