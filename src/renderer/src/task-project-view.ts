import { taskDateInZone, taskOverdue, type TaskField, type TaskProject, type WorkspaceTask } from '../../shared/task-workspace.js'

export type TaskPeriod = 'any' | 'today' | 'week' | 'overdue' | 'unscheduled'

export function matchesTaskPeriod(task: WorkspaceTask, period: TaskPeriod, now = new Date()): boolean {
  if (period === 'any') return true
  if (period === 'overdue') return taskOverdue(task, now)
  if (period === 'unscheduled') return !task.startDate && !task.dueDate
  if (!task.startDate && !task.dueDate) return false
  const today = taskDateInZone(now.toISOString(), task.timezone)
  const last = period === 'today' ? today : new Date(Date.parse(today) + 6 * 86400000).toISOString().slice(0, 10)
  const from = taskDateInZone((task.startDate ?? task.dueDate)!, task.timezone)
  const to = taskDateInZone((task.dueDate ?? task.startDate)!, task.timezone)
  return from <= last && to >= today
}

// Business work can be tracked before a corresponding local software project exists.
export function workProjectField(fields: TaskField[]) {
  return fields.find(field => field.type === 'single' && field.title === '工作项目')
}

export type ProjectChoice = { value: string; label: string; projectId?: string; workId?: string }

export function projectChoices(projects: TaskProject[], work?: TaskField): ProjectChoice[] {
  return [
    ...(work?.options ?? []).map(({ id, label }) => ({ value: 'work:' + id, label, workId: id })),
    ...projects.map(({ id, name, archivedAt }) => ({
      value: 'project:' + id, label: archivedAt ? name + '（已归档）' : name, projectId: id
    })),
    { value: 'none', label: '未归入项目' }
  ]
}

export function matchesTaskProject(task: WorkspaceTask, choice?: ProjectChoice, work?: TaskField) {
  if (!choice) return true
  if (choice.projectId) return task.projectIds.includes(choice.projectId)
  const workId = work && task.values[work.id]
  if (choice.workId) return workId === choice.workId
  return !task.projectIds.length && !workId
}

// Keep a single source task for bulk edits, even when several sections reference it.
export function linkedProjectSections(tasks: WorkspaceTask[], projects: TaskProject[], selectedId?: string) {
  const names = new Map(projects.map(project => [project.id, project.name]))
  const sections = new Map<string, { id: string; title: string; tasks: WorkspaceTask[] }>()
  for (const task of tasks) {
    for (const id of task.projectIds.length ? task.projectIds : ['']) {
      if (selectedId && id !== selectedId) continue
      if (!sections.has(id)) sections.set(id, { id, title: id ? names.get(id) ?? '项目不可用' : '未关联项目', tasks: [] })
      sections.get(id)!.tasks.push(task)
    }
  }
  return [...sections.values()]
}

export function projectDefaults(groupBy: string, groupId: string, choice?: ProjectChoice, work?: TaskField) {
  const projectId = groupBy === 'projectIds' && groupId ? groupId : choice?.projectId
  const workId = groupBy === work?.id && groupId ? groupId : choice?.workId
  return { projectIds: projectId ? [projectId] : [], workId }
}
