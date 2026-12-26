import type { RosterMember } from './types.js'

/** Use the allocation's original name and native path for manifests, base snapshots and cleanup.
 * A killed creator remains in the roster as a tombstone for the lifetime of the handoff. */
export function treeAllocation(member: RosterMember, members: readonly RosterMember[]): RosterMember {
  if (!member.treeOwner || member.workspaceMode !== 'tree') return member
  const origin = members.find(m => m.name === member.treeOwner && m.workspaceMode === 'tree')
  if (!origin) throw new Error(`dsh-swarm: @${member.name} 的原工作树 @${member.treeOwner} 不存在`)
  return { ...member, name: origin.name, workspacePath: origin.workspacePath, agentEnv: origin.agentEnv }
}

export function sharesTree(a: RosterMember, b: RosterMember): boolean {
  return a.workspaceMode === 'tree' && b.workspaceMode === 'tree'
    && (a.treeOwner ?? a.name) === (b.treeOwner ?? b.name)
}

export function hasTreePeer(member: RosterMember, members: readonly RosterMember[]): boolean {
  return members.some(m => m.name !== member.name && m.state !== 'killed' && sharesTree(m, member))
}

/** Latest relay represents a shared tree for batch land and cancel. */
export function uniqueTrees(members: readonly RosterMember[]): RosterMember[] {
  const unique = new Map<string, RosterMember>()
  for (const m of members) unique.set(m.treeOwner ?? m.name, m)
  return [...unique.values()]
}

/** An idle relay peer never makes an active writer's worktree ready for landing. */
export function pendingTrees(members: readonly RosterMember[]): RosterMember[] {
  const candidates = members.filter(m => m.role !== 'coordinator' && m.state !== 'killed'
    && m.workspaceMode === 'tree' && !m.landed)
  const pending = new Map(uniqueTrees(candidates).map(m => [m.treeOwner ?? m.name, m]))
  for (const member of members) {
    const key = member.treeOwner ?? member.name
    if (member.state === 'working' && pending.has(key)) pending.set(key, member)
  }
  return [...pending.values()]
}
