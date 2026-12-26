import { Context } from '@deepseek-ai/cordis'
import type { CommandDefinition, CommandInvocation } from '@deepseek-ai/dsh-commands'
import { describe, expect, it } from 'vitest'
import { startPlatform, type RegisteredFeature } from 'dsh-swarm/platform'
import { createConfigReader, parseHandoffSettings } from '../src/adapter/config.js'
const feature = (id: string, fields: Partial<RegisteredFeature> = {}): RegisteredFeature => ({
  id, title: id, description: id + ' module', defaultEnabled: true, setup() {}, ...fields,
})


function harness() {
  const host = new Context()
  let command: CommandDefinition
  host.provide('commands', {
    register(cmd: CommandDefinition) { command = cmd },
  } as never)
  return {
    host,
    run: (input: string) => command.handler({ rawInput: input, signal: new AbortController().signal } as CommandInvocation),
    dispose: () => host.fiber.dispose(),
  }
}

describe('independent module configuration', () => {
  it('checks feature options before setup, preserving live defaults and the legacy Handoff limits', async () => {
    const { host, run, dispose } = harness()
    let workers = 8
    const defaults = { example: { maxActiveWorkers: 2, maxWorkerSteps: { get: () => workers } } }
    try {
      const platform = await startPlatform(host, [
        feature('example', { parseSettings: parseHandoffSettings, setup({ settings, command }) {
          const read = createConfigReader(settings)
          command(() => ({ kind: 'success', text: read().maxActiveWorkers + '/' + read().maxWorkerSteps }))
        } }),
        feature('invalid', { parseSettings: parseHandoffSettings, setup() { throw new Error('should not run') } }),
      ], { featureOptions: { example: { maxActiveWorkers: 3 }, invalid: { maxActiveWorkers: 99 } } }, defaults)
      expect(await run('example')).toEqual({ kind: 'success', text: '3/8' })
      workers = 16
      expect(await run('example')).toEqual({ kind: 'success', text: '3/16' })
      expect(platform.list().map(item => item.status)).toEqual(['ready', 'failed'])
      expect(() => parseHandoffSettings({ maxActiveWorkers: 99 })).toThrow('Invalid featureOptions.handoff.maxActiveWorkers')
      expect(() => parseHandoffSettings({ routingPresets: [{ id: 'custom', name: 'probe', maxActiveWorkers: 99 }] })).toThrow('routingPresets')
      expect(() => parseHandoffSettings({ maxActiveWorker: 3 })).toThrow('Unknown')
      expect(() => parseHandoffSettings({ features: {} })).toThrow('Unknown')
    } finally { await dispose() }
  })

})
