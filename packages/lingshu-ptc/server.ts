import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type { NativeModuleSetup } from 'dsh-swarm/platform'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import preset from './src/preset.json'
import * as registry from './src/ptc.js'

const setup: NativeModuleSetup = async ({ host, onDispose, beforeDisable, command }, { resolvePeer }) => {
  const presets = host.agentPresets
  const plugins = structuredClone(preset.plugins).filter(plugin =>
    plugin.id !== (process.platform === 'win32' ? 'tool-bash' : 'tool-pwsh'))
  const skills = plugins.find(p => p.id === 'skill-filesystem')!
  const folder = dirname(fileURLToPath(resolvePeer('@deepseek-ai/dsh-agent-preset/package.json')))
  skills.config = { customSkillDirs: [join(folder, 'skills')] } as typeof skills.config
  host.provide('lingshu.entry.ptc.registry', registry)
  const remove = await presets.register({ ...preset, plugins } as Parameters<typeof presets.register>[0])
  onDispose(remove)
  beforeDisable(() => {
    if (host.agents.list().some(agent => presets.composedPreset(agent.ctx) === preset.id)) {
      return '仍有会话使用灵枢 PTC，请切换到其他预设或关闭这些会话后再操作。'
    }
  })
  command(() => ({ kind: 'success', text: '新建会话时选择「灵枢 · PTC」。当前默认预设未改变。' }))
}
export default setup
