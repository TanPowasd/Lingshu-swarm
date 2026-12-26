/** For service-level tests only. Distribution tests install the real packages in a clean DSH profile. */
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { startPlatform, type NativeModuleSetup, type PlatformConfig, type RegisteredFeature } from 'dsh-swarm/platform'
import type { Config, VolatileConfig } from '../src/adapter/config.js'
import collaboration from '../server.js'
import handoff from '../module.json'
import notebook from '../../lingshu-memory/server.js'
import memory from '../../lingshu-memory/module.json'

export * from '../src/index.js'
export const name = 'dsh-swarm-integration'
export const inject = ['commands'] as const

function moduleFixture(manifest: typeof handoff | typeof memory, activate: NativeModuleSetup): RegisteredFeature {
  return { ...manifest, defaultEnabled: true, skill: 'lingshu-' + manifest.id,
    setup: scope => activate(scope, { defineTool, resolvePeer: specifier => import.meta.resolve(specifier) }) }
}

export async function apply(ctx: Context, config: (Partial<Config> | Partial<VolatileConfig>) & PlatformConfig = {}) {
  const { features, featureOptions, ...legacy } = config
  await startPlatform(ctx, [moduleFixture(handoff, collaboration), moduleFixture(memory, notebook)],
    { features, featureOptions, legacy })
}
