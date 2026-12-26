/** Core Cordis host. All application capabilities come from the profile's module registry. */
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { startPlatform } from './platform/host.js'

export * from './platform/host.js'
export const name = 'dsh-swarm'
export const inject = ['commands'] as const

// Preserve older flat fields without needing any module-specific settings in the core.
export const Config = z.looseObject({
  features: z.record(z.string(), z.boolean()).optional(),
  featureOptions: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
})
export type Config = z.infer<typeof Config>

export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  const { features, featureOptions, ...legacy } = config
  await startPlatform(ctx, [], { features, featureOptions, legacy })
}
