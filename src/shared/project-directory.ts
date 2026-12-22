import type { ProjectOperations } from './project-operations'
import type { ProjectRuntimeSnapshot } from './project-runtime'
import { taskDateInZone, taskOverdue, type WorkspaceTask } from './task-workspace.js'

export const taskSummaryFilters = ['todo', 'doing', 'done', 'urgent', 'overdue', 'blocked', 'awaitingParentCompletion'] as const
export type TaskSummaryFilter = typeof taskSummaryFilters[number]
export const taskSummaryLabels: Record<TaskSummaryFilter, string> = { todo: '待办', doing: '已到开始时间', done: '已完成', urgent: '紧急', overdue: '逾期', blocked: '阻塞', awaitingParentCompletion: '待完成父任务' }
export type DirectoryTaskSummary = { active: boolean; counts: Record<TaskSummaryFilter, number> | null; updatedAt: string; error: string }
export type ProjectDirectorySummary = {
  projectId: string
  tasks: DirectoryTaskSummary
  operations: ProjectOperations | null
  operationsError: string
  servers: (ProjectRuntimeSnapshot & { name: string })[]
  serversError: string
}
export type ProjectDirectoryApi = {
  readProjectDirectorySummaries: (input: { projectIds: string[] }) => Promise<ProjectDirectorySummary[]>
}

export function taskBlockingDependencies(task: WorkspaceTask, tasksById: ReadonlyMap<string, WorkspaceTask>): string[] {
  const visited = new Set<string>()
  const pending = new Set<string>()
  let current: WorkspaceTask | undefined = task
  while (current && !visited.has(current.id)) {
    visited.add(current.id)
    for (const dependencyId of current.dependencyIds) {
      if (!tasksById.get(dependencyId)?.done) pending.add(dependencyId)
    }
    current = current.parentId ? tasksById.get(current.parentId) : undefined
  }
  return [...pending]
}

export function taskHasStarted(task: WorkspaceTask, now: Date): boolean {
  if (!task.startDate) return false
  return task.startDate.length === 10
    ? task.startDate <= taskDateInZone(now.toISOString(), task.timezone)
    : Date.parse(task.startDate) <= now.getTime()
}

// Summary badges and destination filters share the same membership rules.
export function summaryTaskSelection(items: WorkspaceTask[], filter?: TaskSummaryFilter, now = new Date(), context = items): WorkspaceTask[] {
  if (!filter) return items
  const byId = new Map(context.map(item => [item.id, item]))
  const children = new Map<string, WorkspaceTask[]>()
  for (const item of items) if (item.parentId) children.set(item.parentId, [...(children.get(item.parentId) ?? []), item])
  if (filter === 'awaitingParentCompletion') return items.filter(item => !item.done && children.has(item.id) && children.get(item.id)!.every(child => child.done))
  const leaves = items.filter(item => !children.has(item.id))
  return leaves.filter(item => {
    if (filter === 'done') return item.done
    if (item.done) return false
    if (filter === 'todo') return !taskHasStarted(item, now)
    if (filter === 'doing') return taskHasStarted(item, now)
    if (filter === 'urgent') return item.priority === 'high'
    if (filter === 'overdue') return taskOverdue(item, now)
    return taskBlockingDependencies(item, byId).length > 0
  })
}

export function directoryTaskSummary(items: WorkspaceTask[], active: boolean, asOf: string, timezone: string, context = items): DirectoryTaskSummary {
  const tasks = items.map(item => ({ ...item, timezone: item.timezone || timezone }))
  return { active, counts: active ? Object.fromEntries(taskSummaryFilters.map(key => [key, summaryTaskSelection(tasks, key, new Date(asOf), context).length])) as Record<TaskSummaryFilter, number> : null, updatedAt: asOf, error: '' }
}
