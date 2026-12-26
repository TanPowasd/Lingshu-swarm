/** Generic hook ordering shared by host extensions. */
export type ScopeId = string
export type Disposer = () => boolean
export type HookPhase = 'guard' | 'policy' | 'bridge' | 'telemetry'
export const HOOK_PHASE_ORDER: Readonly<Record<HookPhase, number>> = Object.freeze({
  guard: 0, policy: 10, bridge: 20, telemetry: 30,
})
