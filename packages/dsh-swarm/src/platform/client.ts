import type { ComponentType } from 'react'
import type { FeatureInfo } from './feature.js'

interface RpcResultEnvelope {
  readonly ok: true
  readonly value: unknown
}

interface RpcErrorEnvelope {
  readonly ok: false
  readonly error: { readonly message: string }
}

export interface ClientHost {
  on?(name: 'connection/reset', listener: () => void): unknown
  /** Cordis scopes own a feature's registrations, including listeners and injected slots. */
  plugin?(definition: { name: string; apply(scope: ClientHost): void }): PromiseLike<unknown> & {
    dispose(): Promise<void>
  }
  effect(fn: () => () => unknown, label: string): unknown
  inject(deps: readonly string[], ready: (scope: Record<string, unknown>) => void): void
  connection: {
    rpc: {
      call(
        channel: string,
        method: string,
        body: unknown,
        signal: AbortSignal,
      ): Promise<RpcResultEnvelope | RpcErrorEnvelope>
    }
  }
  sidebarRight: {
    openTabIn(sessionId: string, kind: string): void
  }
  sidebarRightTabs: {
    get?(kind: string): { readonly id: string } | undefined
    register(data: {
      readonly id: string
      readonly kind: string
      readonly priority?: 'extension' | 'builtin' | 'fallback'
      readonly title: (address: string) => string
      readonly guide?: readonly {
        readonly id: string
        readonly order: number
        readonly title: () => string
        readonly description?: () => string
        readonly icon?: ComponentType<{ readonly size?: number; readonly className?: string }>
      }[]
    }): () => void
  }
  slots: {
    inject(name: string, ready: () => unknown): unknown
    register(
      spec: { readonly name: string; readonly key?: string; readonly id?: string; readonly order?: number },
      render: ComponentType<Record<string, unknown>>,
    ): unknown
  }
}


export interface FeaturePanelProps {
  readonly feature: FeatureInfo
  readonly sessionId: string
  readonly request: <T>(method: string, payload?: Record<string, unknown>, signal?: AbortSignal) => Promise<T>
  readonly openTab: (kind: string) => void
  readonly hasTab: (kind: string, id?: string) => boolean
}

export interface ClientFeature {
  readonly default: ComponentType<FeaturePanelProps>
  /** Subscribe to optional peer changes without tearing down or remounting this module. */
  readonly mount?: (host: ClientHost, enabled: ReadonlySet<string>, subscribe: (listener: () => void) => () => void) => void
}

export type PlatformCall = <T = unknown>(name: string, body: unknown, signal?: AbortSignal) => Promise<T>
