/**
 * Named routing preset manager with runtime override and atomic `configEditor` persistence.
 *
 * @module dsh-swarm/modules/router/presets
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-config-editor'
import {
  BUILTIN_ROUTING_PRESETS,
  type ApplyRoutingPresetReply,
  type DshSwarmConfig,
  type RoutingPreset,
} from '../../protocol/index.js'

export class RoutingPresetManager {
  private activePresetOverride: RoutingPreset | null = null
  private customImportedPresets: RoutingPreset[] = []

  constructor(
    private readonly ctx: Context,
    private readonly getConfig: () => DshSwarmConfig,
    private readonly onPresetApplied?: (presetId: string) => void,
  ) {}

  getPresets(): RoutingPreset[] {
    const byId = new Map<string, RoutingPreset>()
    for (const p of BUILTIN_ROUTING_PRESETS) byId.set(p.id, { ...p })
    for (const p of this.getConfig().routingPresets ?? []) byId.set(p.id, { ...p })
    for (const p of this.customImportedPresets) byId.set(p.id, { ...p })
    return [...byId.values()]
  }

  getActivePresetId(): string {
    return this.activePresetOverride?.id ?? this.getConfig().activePreset ?? 'balanced'
  }

  getActivePreset(): RoutingPreset {
    const id = this.getActivePresetId()
    return this.getPresets().find(p => p.id === id) ?? BUILTIN_ROUTING_PRESETS[0]
  }

  upsertCustomPreset(preset: RoutingPreset): void {
    const idx = this.customImportedPresets.findIndex(p => p.id === preset.id)
    if (idx === -1) this.customImportedPresets.push(preset)
    else this.customImportedPresets[idx] = preset
  }

  async applyPreset(
    presetId: string,
    customPreset?: RoutingPreset,
    persist = true,
  ): Promise<ApplyRoutingPresetReply> {
    const targetPreset = customPreset
      ? { ...customPreset, id: customPreset.id || presetId }
      : this.getPresets().find(p => p.id === presetId)
    if (targetPreset === undefined) {
      throw new Error(`dsh-swarm: unknown routing preset "${presetId}"`)
    }
    if (customPreset !== undefined) {
      this.upsertCustomPreset(targetPreset)
    }
    this.activePresetOverride = targetPreset

    let persisted = false
    let warning: string | undefined
    if (persist) {
      const editor = this.ctx.get('configEditor')
      if (editor !== undefined) {
        try {
          const entry = editor.entries().find(
            e => e.options.id === 'dsh-swarm' || e.options.name === 'dsh-swarm',
          )
          if (entry !== undefined) {
            await editor.edit(entry, current => ({
              ...current,
              activePreset: targetPreset.id,
              ...(targetPreset.workerModel !== undefined ? { workerModel: targetPreset.workerModel } : {}),
              ...(targetPreset.workerProvider !== undefined ? { workerProvider: targetPreset.workerProvider } : {}),
              ...(targetPreset.workerReasoningEffort !== undefined ? { workerReasoningEffort: targetPreset.workerReasoningEffort } : {}),
              ...(targetPreset.boostModel !== undefined ? { boostModel: targetPreset.boostModel } : {}),
              ...(targetPreset.boostProvider !== undefined ? { boostProvider: targetPreset.boostProvider } : {}),
              ...(targetPreset.boostReasoningEffort !== undefined ? { boostReasoningEffort: targetPreset.boostReasoningEffort } : {}),
              ...(targetPreset.fallbackChain !== undefined ? { fallbackChain: [...targetPreset.fallbackChain] } : {}),
              ...(targetPreset.maxActiveWorkers !== undefined ? { maxActiveWorkers: targetPreset.maxActiveWorkers } : {}),
              ...(targetPreset.circuitBreakerThreshold !== undefined ? { circuitBreakerThreshold: targetPreset.circuitBreakerThreshold } : {}),
              ...(targetPreset.circuitBreakerCooldownMs !== undefined ? { circuitBreakerCooldownMs: targetPreset.circuitBreakerCooldownMs } : {}),
            }))
            persisted = true
          } else {
            warning = '未在当前 profile 中找到 dsh-swarm 配置项，已仅在运行时生效。'
          }
        } catch (err) {
          warning = `配置持久化失败（已在运行时生效）：${err instanceof Error ? err.message : String(err)}`
        }
      } else {
        warning = '当前环境未挂载 configEditor，已仅在运行时生效。'
      }
    }

    this.onPresetApplied?.(targetPreset.id)
    return {
      ok: true,
      activePreset: targetPreset.id,
      applied: targetPreset,
      persisted,
      ...(warning !== undefined ? { warning } : {}),
    }
  }
}
