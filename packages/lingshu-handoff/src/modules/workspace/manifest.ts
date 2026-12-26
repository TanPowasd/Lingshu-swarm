/**
 * Persistence helpers for untracked-file manifests, base snapshots, Windows slot pool
 * registry, and transactional rollback bundle manifests.
 *
 * @module dsh-swarm/modules/workspace/manifest
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { RollbackEntry } from '../../protocol/index.js'
import { assertSafeLandId, assertSafeWorktreeName, lstatExists, writeFileAtomic } from './lock.js'
import {
  ROLLBACKS_SUBDIR,
  SAFE_LAND_ID_RE,
  SAFE_SLOT_NAME_RE,
  SAFE_WORKTREE_NAME_RE,
  SLOT_REGISTRY_FILE,
  SWARM_WORKTREE_DIR,
  UNTRACKED_BASE_PREFIX,
  UNTRACKED_MANIFEST_PREFIX,
  type RollbackBundleManifest,
  type SlotRegistry,
  type UntrackedManifest,
} from './types.js'

export function manifestPath(rootCwd: string, workerName: string): string {
  assertSafeWorktreeName(workerName)
  return join(rootCwd, SWARM_WORKTREE_DIR, `${UNTRACKED_MANIFEST_PREFIX}${workerName}.json`)
}

export function baseSnapshotDir(rootCwd: string, workerName: string): string {
  assertSafeWorktreeName(workerName)
  return join(rootCwd, SWARM_WORKTREE_DIR, `${UNTRACKED_BASE_PREFIX}${workerName}`)
}

export function baseSnapshotFile(rootCwd: string, workerName: string, sha256: string): string {
  return join(baseSnapshotDir(rootCwd, workerName), sha256)
}

export function slotRegistryPath(rootCwd: string): string {
  return join(rootCwd, SWARM_WORKTREE_DIR, SLOT_REGISTRY_FILE)
}

export function rollbacksDir(rootCwd: string): string {
  return join(rootCwd, SWARM_WORKTREE_DIR, ROLLBACKS_SUBDIR)
}

export function rollbackBundleDir(rootCwd: string, landId: string): string {
  assertSafeLandId(landId)
  return join(rollbacksDir(rootCwd), landId)
}

export function readUntrackedManifest(rootCwd: string, workerName: string): UntrackedManifest | undefined {
  if (!SAFE_WORKTREE_NAME_RE.test(workerName)) return undefined
  const file = manifestPath(rootCwd, workerName)
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as UntrackedManifest
  } catch {
    return undefined
  }
}

export function writeUntrackedManifest(rootCwd: string, workerName: string, manifest: UntrackedManifest): void {
  const file = manifestPath(rootCwd, workerName)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(manifest, null, 2), 'utf8')
}

export function removeUntrackedManifest(rootCwd: string, workerName: string): void {
  if (!SAFE_WORKTREE_NAME_RE.test(workerName)) return
  const file = manifestPath(rootCwd, workerName)
  try {
    if (lstatExists(file)) rmSync(file, { force: true })
  } catch {
    // ignore cleanup error
  }
  const snapDir = baseSnapshotDir(rootCwd, workerName)
  try {
    if (lstatExists(snapDir)) rmSync(snapDir, { recursive: true, force: true })
  } catch {
    // ignore cleanup error
  }
}

export function readSlotRegistry(rootCwd: string): SlotRegistry {
  const file = slotRegistryPath(rootCwd)
  if (!existsSync(file)) return { slots: {} }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<SlotRegistry>
    if (parsed && typeof parsed.slots === 'object' && parsed.slots !== null) {
      return { slots: { ...parsed.slots } }
    }
  } catch {
    // fall through to empty registry
  }
  return { slots: {} }
}

function writeSlotRegistry(rootCwd: string, registry: SlotRegistry): void {
  const file = slotRegistryPath(rootCwd)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(registry, null, 2), 'utf8')
}

export function findWorkerForSlot(rootCwd: string, slotName: string): string | undefined {
  const owner = readSlotRegistry(rootCwd).slots[slotName]
  return typeof owner === 'string' && owner.length > 0 ? owner : undefined
}

export function findSlotForWorker(rootCwd: string, workerName: string): string | undefined {
  for (const [slot, owner] of Object.entries(readSlotRegistry(rootCwd).slots)) {
    if (owner === workerName) return slot
  }
  return undefined
}

export function allocateSlot(rootCwd: string, workerName: string, maxSlots: number): string | null {
  const slots = { ...readSlotRegistry(rootCwd).slots }
  for (const [slot, owner] of Object.entries(slots)) {
    if (owner === workerName && SAFE_SLOT_NAME_RE.test(slot)) return slot
  }
  for (let i = 1; i <= maxSlots; i += 1) {
    const candidate = `slot-${i}`
    const owner = slots[candidate]
    if (owner === undefined || owner === null) {
      slots[candidate] = workerName
      writeSlotRegistry(rootCwd, { slots })
      return candidate
    }
  }
  return null
}

export function releaseSlot(rootCwd: string, slotName: string, workerName?: string): void {
  if (!SAFE_SLOT_NAME_RE.test(slotName)) return
  const reg = readSlotRegistry(rootCwd)
  if (!Object.hasOwn(reg.slots, slotName)) return
  const currentOwner = reg.slots[slotName]
  if (workerName !== undefined && currentOwner !== workerName && currentOwner !== null) return
  writeSlotRegistry(rootCwd, { slots: { ...reg.slots, [slotName]: null } })
}

export function deleteSlotEntry(rootCwd: string, slotName: string): void {
  if (!SAFE_SLOT_NAME_RE.test(slotName)) return
  const reg = readSlotRegistry(rootCwd)
  if (!Object.hasOwn(reg.slots, slotName)) return
  const slots = { ...reg.slots }
  delete slots[slotName]
  writeSlotRegistry(rootCwd, { slots })
}

export function readRollbackManifest(rootCwd: string, landId: string): RollbackBundleManifest | undefined {
  if (!SAFE_LAND_ID_RE.test(landId)) return undefined
  const file = join(rollbackBundleDir(rootCwd, landId), 'manifest.json')
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as RollbackBundleManifest
  } catch {
    return undefined
  }
}

export function writeRollbackManifest(rootCwd: string, manifest: RollbackBundleManifest): void {
  const dir = rollbackBundleDir(rootCwd, manifest.landId)
  mkdirSync(dir, { recursive: true })
  writeFileAtomic(join(dir, 'manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'))
}

function toRollbackEntry(manifest: RollbackBundleManifest): RollbackEntry {
  return {
    landId: manifest.landId,
    member: manifest.member,
    landedAt: manifest.landedAt,
    files: [...manifest.files],
    ...(manifest.rolledBack ? { rolledBack: true } : {}),
    ...(manifest.rolledBackAt !== undefined ? { rolledBackAt: manifest.rolledBackAt } : {}),
  }
}

/** List persisted rollback entries for `rootCwd` (newest first). */
export function listRollbackEntries(rootCwd: string): RollbackEntry[] {
  const base = rollbacksDir(rootCwd)
  if (!existsSync(base)) return []
  const out: RollbackEntry[] = []
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || !SAFE_LAND_ID_RE.test(entry.name)) continue
    const manifest = readRollbackManifest(rootCwd, entry.name)
    if (manifest !== undefined) out.push(toRollbackEntry(manifest))
  }
  out.sort((a, b) => b.landedAt - a.landedAt)
  return out
}

/** Read a single persisted rollback entry by `landId`. */
export function readRollbackEntry(rootCwd: string, landId: string): RollbackEntry | undefined {
  const manifest = readRollbackManifest(rootCwd, landId)
  return manifest !== undefined ? toRollbackEntry(manifest) : undefined
}
