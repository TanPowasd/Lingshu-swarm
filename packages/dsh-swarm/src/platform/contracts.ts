import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { DshHookGateway } from '../kernel/hook-gateway.js'
import type { FeatureManifest } from './feature.js'

type Cleanup = () => unknown
export type CommandHandler = (invocation: CommandInvocation) => CommandResult | Promise<CommandResult>
export type RpcHandler = (payload: unknown, signal: AbortSignal) => unknown | Promise<unknown>
export type FeatureSettings = Readonly<Record<string, unknown>>

export interface FeatureContext {
  readonly id: string
  /** A dedicated Cordis child. Its native registrations live only as long as this feature. */
  readonly host: Context
  readonly settings: FeatureSettings
  /** Read a former top-level option when migrating an older installation. */
  legacyOption(key: string): unknown
  readonly hooks: DshHookGateway
  /** Aborted when the module activation is withdrawn. */
  readonly signal: AbortSignal
  readonly active: (id: string) => boolean
  /** Attach an implementation to /lingshu <id> [input]. */
  command(handler: CommandHandler): void
  /** Owner-only RPC. The browser calls this method under its own feature id. */
  rpc(method: string, handler: RpcHandler): void
  /** Reject a user-initiated unload that would interrupt real work. */
  beforeDisable(check: () => string | undefined): void
  onDispose(cleanup: Cleanup): void
}

export interface FeatureDefinition extends FeatureManifest {
  readonly inject?: readonly string[]
  /** Validate only this feature's explicit options. An error prevents just this activation. */
  parseSettings?(input: FeatureSettings): FeatureSettings
  setup(ctx: FeatureContext): void | Promise<void>
}
export type RegisteredFeature = FeatureDefinition & { readonly id: string }

export function defineFeature(definition: FeatureDefinition): FeatureDefinition {
  return definition
}

export interface PlatformConfig {
  readonly legacy?: FeatureSettings
  readonly features?: Readonly<Record<string, boolean>>
  readonly featureOptions?: Readonly<Record<string, FeatureSettings>>
}
