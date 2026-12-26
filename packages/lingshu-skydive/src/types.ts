/** The only action language is a reference to a current control and, for edits, its desired value. */
export type Mode = 'guide' | 'edit'
export type Route = { via: 'session' } | { via: 'studio' | 'ollama'; model: string }
export type Target =
  | { kind: 'report' }
  | { kind: 'document'; text: string }
  | { kind: 'form'; html: string }
  | { kind: 'page'; index: number }
  | { kind: 'window'; token: string }
  | { kind: 'tab'; token: string }
export const isLive = (kind?: Target['kind']) => kind === 'window' || kind === 'tab'
export const fieldTypes = ['text', 'multiline', 'select', 'check', 'read', 'button', 'scroll', 'choice', 'expand'] as const
export interface Field {
  id: number
  name: string
  type: typeof fieldTypes[number]
  value: string
  choices?: string[]
  rect?: [number, number, number, number]
  limit?: number
}
export interface Observation {
  /** A private identity of the surface plus the current controls. Never supplied by the model. */
  key: string
  fields: Field[]
}
export interface Step { id: number; value: string }
export interface Plan { steps: Step[]; note: string }
export interface Approval {
  token: string
  expires: number
  items: { name: string; from: string; to: string; action?: string }[]
}
export interface Receipt {
  name: string
  state: 'marked' | 'verified' | 'unknown' | 'unchanged' | 'dispatched'
  ms: number
}
export type Phase = 'idle' | 'opening' | 'ready' | 'planning' | 'review' | 'applying' | 'done' | 'paused' | 'stopped' | 'error'
export interface Timings {
  open?: number
  model?: number
  action?: number
  preview?: number
  total?: number
}
export interface View {
  seq: number
  revision: number
  phase: Phase
  message: string
  title?: string
  target?: Target['kind']
  model?: string
  mode?: Mode
  approval?: Approval
  fields: Field[]
  selected: number[]
  receipts: Receipt[]
  time: Timings
  imageVersion: number
  canUndo: boolean
  busyElsewhere?: boolean
}
export interface Capabilities {
  session?: string
  speech?: { id: string; name: string; cloud: boolean }
  browser: boolean
  windows: boolean
  tabs: boolean
  apps: string[]
  temporary?: boolean
  accessUntil?: number
  pages: string[]
  local: boolean
}
export interface PickerItem { token: string; label: string }
export interface Pairing { code: string; token: string; expires: number }
export interface Status {
  capabilities: Capabilities
  view: View
}
export interface Reply<T> { result?: T; error?: string }

export interface Surface {
  readonly title: string
  readonly kind: Target['kind']
  connected?(): boolean
  observe(signal: AbortSignal): Promise<Observation>
  /** A live driver revalidates the exact control and describes what it can actually prove. */
  write(before: Observation, step: Step, signal: AbortSignal): Promise<Observation & { effect?: 'verified' | 'dispatched' }>
  preview?(ids: number[], signal: AbortSignal): Promise<string>
  export?(signal: AbortSignal): Promise<{ name: string; text: string }>
  close(): void | Promise<void>
}
export interface Prompt {
  task: string
  mode: Mode
  fields: Field[]
  live?: boolean
}
export type Planner = (prompt: Prompt, signal: AbortSignal) => Promise<string>

export class Notice extends Error {}
/** Only an executor that knows the side effect was never dispatched may use this. */
export class NotSubmitted extends Notice {}
export function requireThat(test: unknown, message: string): asserts test {
  if (!test) throw new Notice(message)
}
export const changed = '目标或内容已变化，旧计划已作废。请刷新后重新指示。'
export const same = (a: Observation, b: Observation) =>
  a.key === b.key && JSON.stringify(a.fields) === JSON.stringify(b.fields)
export const milliseconds = (start: number) => Math.round((performance.now() - start) * 10) / 10
export const asMessage = (error: unknown, fallback: string) => error instanceof Notice ? error.message : fallback
export const creating = (phase: Phase) => phase === 'opening' || phase === 'planning' || phase === 'applying'
export const active = (phase: Phase) => creating(phase) || phase === 'review'
