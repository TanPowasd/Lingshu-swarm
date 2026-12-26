/**
 * Durable Host JSONL record writers (`appendPluginRecord` with `ignorable: true`),
 * `PluginRecordMap` / `MessageSourceMap` augmentations, and `createSwarmDispatchMessage`.
 *
 * @module dsh-swarm/modules/store-board/jsonl
 */

import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import {
  BOARD_RECORD_TYPE,
  DEFAULT_CHANNEL,
  DELTA_RECORD_TYPE,
  DISPATCH_MESSAGE_SOURCE_KIND,
  ROSTER_RECORD_TYPE,
  extractScreenshots,
  parseBoardTag,
  parseMentions,
  type AuthorRole,
  type AwaitingHumanState,
  type BoardRecord,
  type BoardTag,
  type HandoffMode,
  type HandoffStatus,
  type PlanTask,
  type RollbackEntry,
  type RosterMember,
  type RosterSnapshotRecord,
  type SwarmDeltaRecord,
  type SwarmMetrics,
} from '../../protocol/index.js'

export type DispatchReason =
  | 'brief'
  | 'board-wake'
  | 'failover-continue'
  | 'watchdog-nudge'
  | 'stop-gate'
  | 'steer'
  | 'reject-retry'
  | 'budget-warn'
  | 'step-heartbeat'

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    'plugin:dsh-swarm/board': BoardRecord
    'plugin:dsh-swarm/roster': RosterSnapshotRecord
    'plugin:dsh-swarm/delta': SwarmDeltaRecord
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'dsh-swarm-dispatch': {
      kind: typeof DISPATCH_MESSAGE_SOURCE_KIND
      handoffId: string
      reason: DispatchReason
      fromSeq?: number
      toSeq?: number
    }
  }
}

/** Build a non-`'user'` dispatch `UserMessage` so `dsh-session-title` never triggers title-LLM calls. */
export function createSwarmDispatchMessage(input: {
  handoffId: string
  reason: DispatchReason
  text: string
  fromSeq?: number
  toSeq?: number
}): UserMessage {
  return createUserMessage({
    content: [{ type: 'text', text: input.text }],
    source: {
      kind: DISPATCH_MESSAGE_SOURCE_KIND,
      handoffId: input.handoffId,
      reason: input.reason,
      ...(input.fromSeq !== undefined ? { fromSeq: input.fromSeq } : {}),
      ...(input.toSeq !== undefined ? { toSeq: input.toSeq } : {}),
    },
  })
}

export interface AppendBoardInput {
  readonly handoffId: string
  readonly seq: number
  readonly author: string
  readonly authorRole: AuthorRole
  /** A directed brief can quote mentions without addressing those other members. */
  readonly recipient?: string | null
  readonly text: string
  readonly tag?: BoardTag
  readonly channel?: string
  readonly meta?: Record<string, unknown>
  readonly ts?: number
}

export interface AppendRosterInput {
  readonly handoffId: string
  readonly status: HandoffStatus
  readonly mode: HandoffMode
  readonly title: string
  readonly objective: string
  readonly members: readonly RosterMember[]
  readonly plan: readonly PlanTask[]
  readonly metrics: SwarmMetrics
  readonly landHistory?: readonly RollbackEntry[]
  readonly awaitingHuman?: AwaitingHumanState | null
  readonly updatedAt?: number
}

/**
 * Append a durable board message using `appendPluginRecord()` (`ignorable: true`).
 * NEVER call synchronously inside a `session/event` listener.
 */
export function writeBoardRecord(
  session: Session,
  input: AppendBoardInput,
): { readonly eventSeq: SessionSeq; readonly record: BoardRecord } {
  const record: BoardRecord = {
    v: 1,
    handoffId: input.handoffId,
    seq: input.seq,
    author: input.author,
    authorRole: input.authorRole,
    text: input.text,
    mentions: input.recipient === null ? [] : input.recipient ? [input.recipient] : parseMentions(input.text),
    tag: input.tag ?? parseBoardTag(input.text),
    screenshots: extractScreenshots(input.text),
    channel: input.channel ?? DEFAULT_CHANNEL,
    ...(input.meta !== undefined ? { meta: input.meta } : {}),
    ts: input.ts ?? Date.now(),
  }
  const eventSeq = appendPluginRecord(session, BOARD_RECORD_TYPE, record)
  return { eventSeq, record }
}

/**
 * Append a whole-value roster + plan snapshot (`ignorable: true`).
 * Used primarily at handoff initialization; subsequent transitions prefer `writeDeltaRecord()`.
 */
export function writeRosterSnapshot(
  session: Session,
  input: AppendRosterInput,
): { readonly eventSeq: SessionSeq; readonly record: RosterSnapshotRecord } {
  const record: RosterSnapshotRecord = {
    v: 1,
    handoffId: input.handoffId,
    status: input.status,
    mode: input.mode,
    title: input.title,
    objective: input.objective,
    members: [...input.members],
    plan: [...input.plan],
    metrics: { ...input.metrics },
    ...(input.landHistory !== undefined ? { landHistory: [...input.landHistory] } : {}),
    ...(input.awaitingHuman !== undefined ? { awaitingHuman: input.awaitingHuman } : {}),
    updatedAt: input.updatedAt ?? Date.now(),
  }
  const eventSeq = appendPluginRecord(session, ROSTER_RECORD_TYPE, record)
  return { eventSeq, record }
}

/** Append a compact event-sourced durable delta record (~100B, `ignorable: true`). */
export function writeDeltaRecord(
  session: Session,
  delta: SwarmDeltaRecord,
): { readonly eventSeq: SessionSeq; readonly record: SwarmDeltaRecord } {
  const eventSeq = appendPluginRecord(session, DELTA_RECORD_TYPE, delta)
  return { eventSeq, record: delta }
}
