import {
  AUTO_BOOST_FAILURE_THRESHOLD, inspectPlan, isValidMemberName, mergePlanTasks, swarmPlanInputItemSchema,
  isPathOutsideOwnedPaths, sharesTree,
  type BoardMessage, type PlanTask, type SwarmPlanInputItem, type SwarmStateView,
} from '../../protocol/index.js'

/** Validate the complete candidate DAG before writing any delta or triggering escalations. */
export function preparePlanUpdate(
  existing: readonly PlanTask[],
  edits: readonly SwarmPlanInputItem[],
  now: number,
): PlanTask[] {
  if (!edits.length) throw new Error('dsh-swarm: planItems 不能为空')
  const previous = new Map(existing.map(t => [t.id, t]))
  const seen = new Set<string>()
  const items = edits.map(raw => {
    const edit = swarmPlanInputItemSchema.parse(raw)
    const id = edit.id.trim()
    if (!id || id === '__proto__' || seen.has(id)) throw new Error(`dsh-swarm: 任务 id 为空、保留或重复 "${id}"`)
    seen.add(id)
    const prev = previous.get(id)
    const title = (edit.title ?? prev?.title)?.trim()
    if (!title) throw new Error(`dsh-swarm: 任务 "${id}" 需要非空 title`)
    const owner = edit.owner?.trim().replace(/^@/, '').toLowerCase() ?? prev?.owner
    if (owner && owner !== 'coordinator' && !isValidMemberName(owner)) {
      throw new Error(`dsh-swarm: 任务 "${id}" 的 owner "${owner}" 不是合法成员名`)
    }
    const attempts = edit.attempts ?? prev?.attempts ?? 0
    const task: PlanTask = {
      ...prev, id, title, status: edit.status ?? prev?.status ?? 'pending', attempts, updatedAt: now,
    }
    if (owner) task.owner = owner
    else delete task.owner
    if (edit.blockedBy !== undefined) task.blockedBy = [...new Set(edit.blockedBy.map(s => s.trim()))]
    if (edit.ownedPaths !== undefined) {
      task.ownedPaths = [...new Set(edit.ownedPaths.map(s => s.trim()))]
      if (task.ownedPaths.includes('')) throw new Error(`dsh-swarm: 任务 "${id}" 的 ownedPaths 含空路径`)
    }
    if (edit.acceptance !== undefined) task.acceptance = edit.acceptance.trim()
    if (edit.boosted !== undefined) task.boosted = edit.boosted
    else if (attempts >= AUTO_BOOST_FAILURE_THRESHOLD) task.boosted = true
    return task
  })
  const { problem } = inspectPlan(mergePlanTasks(existing, items))
  if (problem) throw new Error(`dsh-swarm: ${problem}。请在同一次 plan 中修正依赖。`)
  return items
}

/** A worker's report can request review or signal a blocker. Only the owner can
 * change its own task, and an ambiguous report must not block unrelated slices. */
export function planUpdatesForReport(
  tasks: readonly PlanTask[],
  post: BoardMessage,
  addressedReviewer: boolean,
  now: number,
): PlanTask[] {
  const explicit = typeof post.meta?.taskId === 'string' ? post.meta.taskId : undefined
  const author = post.author.toLowerCase()
  const matches = tasks.filter(t => t.status !== 'done' && (explicit === undefined || explicit === t.id)
    && (t.owner?.toLowerCase() === author || (author === 'coordinator' && explicit !== undefined)))
  if (post.authorRole === 'worker' && post.tag === 'blocked') {
    const task = matches.length === 1 ? matches[0] : undefined
    return task && task.status !== 'blocked' ? [{ ...task, status: 'blocked', updatedAt: now }] : []
  }
  if (!addressedReviewer && !(post.authorRole === 'worker' && post.tag === 'done')) return []
  if (matches.length > 1 && !explicit) return []
  return matches.filter(t => t.status === 'in_progress' || (t.status === 'blocked' && post.tag === 'done'))
    .map(t => ({ ...t, status: 'verifying', updatedAt: now }))
}

/** Compute completion and dependency unlocks against the same snapshot for one atomic plan delta. */
export function planUpdatesForLand(state: SwarmStateView, name: string, now: number, files?: readonly string[]) {
  const plan = inspectPlan(state.plan)
  const owner = state.members.find(m => m.name === name)
  const live = state.members.filter(m => m.state !== 'killed')
  const owners = new Set([name])
  if (owner) for (const peer of live) {
    if (sharesTree(owner, peer)) owners.add(peer.name)
  }
  const completed = state.plan
    .filter(t => t.owner && owners.has(t.owner.toLowerCase()) && plan.isReady(t)
      && (t.status === 'in_progress' || t.status === 'verifying')
      && (!files || files.some(path => !isPathOutsideOwnedPaths(path, t.ownedPaths))))
    .map(t => ({ ...t, status: 'done' as const, updatedAt: now }))
  const finished = new Set(completed.map(t => t.id))
  const available = new Set(live.map(m => m.name))
  const unlocked = state.plan.filter(t => t.status === 'pending' && !plan.isReady(t)
    && t.owner && available.has(t.owner.toLowerCase()) && plan.unmet.get(t.id)?.every(id => finished.has(id)))
    .map(t => ({ ...t, status: 'in_progress' as const, updatedAt: now }))
  return { completed, unlocked }
}
