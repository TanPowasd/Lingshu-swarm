import type { PlanTask } from './types.js'

/** One dependency index per snapshot. Missing tasks remain unmet on old or partial logs. */
export function inspectPlan(plan: readonly PlanTask[]) {
  const byId = new Map(plan.map(task => [task.id, task]))
  const unmet = new Map<string, string[]>()
  const dependents = new Map<string, string[]>()
  const degrees = new Map<string, number>()
  const roots: string[] = []
  let problem: string | undefined

  for (const task of plan) {
    const deps = task.blockedBy ?? []
    unmet.set(task.id, deps.filter(id => byId.get(id)?.status !== 'done'))
    degrees.set(task.id, deps.length)
    if (!deps.length) roots.push(task.id)
    for (const id of deps) {
      if (!byId.has(id)) problem ??= `任务 "${task.id}" 引用了不存在的依赖 "${id}"`
      const children = dependents.get(id) ?? []
      children.push(task.id)
      dependents.set(id, children)
    }
  }
  // Iterative topological walk also handles very long chains without recursion.
  for (const id of roots) {
    for (const child of dependents.get(id) ?? []) {
      const degree = degrees.get(child)! - 1
      degrees.set(child, degree)
      if (!degree) roots.push(child)
    }
  }
  if (!problem && roots.length !== plan.length) {
    const stuck = plan.filter(t => degrees.get(t.id)).slice(0, 5).map(t => t.id)
    problem = `任务存在循环依赖，受影响的任务包括 ${stuck.join(', ')}`
  }
  const isReady = (task: PlanTask) => unmet.get(task.id)?.length === 0
  const rank = (task: PlanTask) => {
    if (task.status === 'done') return 5
    if (task.status === 'blocked') return 0
    if (!isReady(task)) return 4
    if (task.status === 'verifying') return 1
    if (task.status === 'in_progress') return 2
    return 3
  }
  const prioritized = [...plan].sort((a, b) => rank(a) - rank(b))
  return { byId, unmet, isReady, prioritized, problem }
}
