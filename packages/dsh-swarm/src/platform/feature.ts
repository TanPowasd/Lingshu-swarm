/** Shared wire types contain display metadata only. Never put service instances or settings here. */
export type FeatureStatus = 'ready' | 'disabled' | 'blocked' | 'failed' | 'pending'
export type ModuleOrigin = 'builtin' | 'portable' | 'native'
export const MAX_PACKAGE_BYTES = 1024 * 1024
export const MAX_NATIVE_BYTES = 8 * MAX_PACKAGE_BYTES

export interface InputField {
  readonly name: string
  readonly label: string
  readonly type: 'text' | 'textarea' | 'select'
  readonly placeholder?: string
  readonly choices?: readonly string[]
  readonly initial?: string
  readonly required?: boolean
}

export interface ModuleSummary {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly version?: string
  readonly origin?: ModuleOrigin
  readonly author?: string
  readonly digest?: string
  readonly requires: readonly string[]
  readonly skill?: string
  readonly tool?: string
  readonly customPanel?: boolean
  readonly form?: { readonly fields: readonly InputField[]; readonly action: string }
}

export interface FeatureInfo extends ModuleSummary {
  readonly command: string
  /** Desired state can differ from readiness while services are starting. */
  readonly enabled?: boolean
  readonly status: FeatureStatus
  readonly reason?: string
}

export interface Directory {
  readonly items: readonly FeatureInfo[]
  readonly revision: number
  readonly profile: string
  readonly warning?: string
}

export interface AvailableModules {
  readonly modules: readonly ModuleSummary[]
  readonly inbox?: string
  readonly rejected: number
}

export type PackageSource = { file: string } | { local: string }
export type Change = {
  readonly revision: number
} & (
  | { op: 'install'; source: PackageSource; digest: string }
  | { op: 'replace'; id: string; source: PackageSource; digest: string; previous: string; trust?: string }
  | { op: 'restore' | 'enable' | 'disable' | 'uninstall'; id: string; trust?: string }
)

export interface ClientBundle {
  readonly code: string
  readonly style?: string
  readonly digest: string
}

export interface FeatureManifest {
  readonly title: string
  readonly description: string
  /** Registered only for the lifetime of the module activation. */
  readonly skill?: string
  /** New features are opt-in unless deliberately shipped as a default. */
  readonly defaultEnabled?: boolean
  readonly requires?: readonly string[]
  /** Sort after installed peers, without requiring them to be enabled. */
  readonly after?: readonly string[]
}

export const PLATFORM_CHANNEL = '/lingshu'
export const FEATURE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
export const RESERVED_IDS = new Set(['help', 'list', 'features', 'catalog', 'modules', 'constructor'])

/** Stable dependency order. Reject invalid catalogs before registering host effects. */
export function orderFeatures<T extends FeatureManifest & { id: string }>(features: readonly T[], allowMissing = false): T[] {
  const all = new Map<string, T>()
  for (const feature of features) {
    if (!FEATURE_ID.test(feature.id) || RESERVED_IDS.has(feature.id)) throw new Error('Invalid feature id: ' + feature.id)
    if (feature.skill !== undefined && feature.skill !== 'lingshu-' + feature.id) {
      throw new Error('Unexpected skill name for feature: ' + feature.id)
    }
    if (all.has(feature.id)) throw new Error('Duplicate feature: ' + feature.id)
    all.set(feature.id, feature)
  }
  const ordered: T[] = []
  const done = new Set<string>()
  const visit = (id: string, path: string[]) => {
    if (done.has(id)) return
    const node = all.get(id)
    const chain = [...path, id]
    if (!node) throw new Error('Missing feature dependency: ' + chain.join(' -> '))
    if (path.includes(id)) throw new Error('Feature dependency cycle: ' + chain.join(' -> '))
    for (const dep of node.requires ?? []) if (!allowMissing || all.has(dep)) visit(dep, chain)
    for (const dep of node.after ?? []) if (all.has(dep)) visit(dep, chain)
    done.add(id)
    ordered.push(node)
  }
  for (const item of features) visit(item.id, [])
  return ordered
}
