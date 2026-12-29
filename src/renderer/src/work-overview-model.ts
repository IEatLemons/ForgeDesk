import { taskBlockingDependencies, taskHasStarted } from '../../shared/project-directory.js'
import { taskDateInZone, taskOverdue, type WorkspaceTask } from '../../shared/task-workspace.js'

export type WorkItem = {
  task: WorkspaceTask
  parent?: WorkspaceTask
  blockers: string[]
  upcomingStart: boolean
  overdue: boolean
  dueToday: boolean
  dueSoon: boolean
  childCount: number
  closingParent: boolean
}

const priorities = { high: 0, medium: 1, low: 2 }

function rank(item: WorkItem) {
  if (item.overdue) return 0
  if (item.dueToday) return 1
  if (item.dueSoon) return 2
  if (item.task.starred) return 3
  return item.task.priority === 'high' ? 4 : 5
}

function compare(a: WorkItem, b: WorkItem) {
  const urgency = rank(a) - rank(b)
  if (urgency) return urgency
  if (a.overdue || a.dueToday || a.dueSoon) {
    const deadline = Date.parse(a.task.dueDate!) - Date.parse(b.task.dueDate!)
    if (deadline) return deadline
  }
  return Number(b.task.starred) - Number(a.task.starred)
    || priorities[a.task.priority] - priorities[b.task.priority]
    // When urgency and priority match, show the next action before a parent awaiting closeout.
    || Number(a.closingParent) - Number(b.closingParent)
    || a.task.order - b.task.order
}

function isScheduleSummary(parent: WorkspaceTask, children: WorkspaceTask[]) {
  if (!parent.startDate || !parent.dueDate) return false
  let first = '', last = ''
  for (const child of children) {
    if (!child.startDate || !child.dueDate) return false
    if (!first || child.startDate < first) first = child.startDate
    if (child.dueDate > last) last = child.dueDate
  }
  return parent.startDate === first && parent.dueDate === last
}

export function buildWorkOverview(tasks: WorkspaceTask[], now = new Date()) {
  const byId = new Map(tasks.map(task => [task.id, task]))
  const open = tasks.filter(task => !task.done)
  const children = new Map<string, WorkspaceTask[]>()
  for (const task of tasks) {
    if (!task.parentId) continue
    if (!children.has(task.parentId)) children.set(task.parentId, [])
    children.get(task.parentId)!.push(task)
  }

  const ready: WorkItem[] = [], waiting: WorkItem[] = []
  for (const task of open) {
    const parts = children.get(task.id) ?? []
    const remaining = parts.filter(child => !child.done)
    const childCount = remaining.length
    const closingParent = parts.length > 0 && !childCount
    // Completing one child should not duplicate the parent and its remaining actions.
    if (childCount && !task.starred && (isScheduleSummary(task, remaining) ||
      (childCount < parts.length && isScheduleSummary(task, parts)))) continue
    const overdue = taskOverdue(task, now)
    // Subtract local calendar dates, so DST changes don't shift the three-day window.
    const days = task.dueDate && !overdue
      ? (Date.parse(taskDateInZone(task.dueDate, task.timezone)) - Date.parse(taskDateInZone(now.toISOString(), task.timezone))) / 86_400_000
      : null
    const dueToday = days === 0
    const dueSoon = days !== null && days > 0 && days <= 3
    // Keep groups as context unless the parent has its own urgent signal.
    if (childCount && !task.starred && !overdue && !dueToday && !dueSoon) continue

    const parent = task.parentId ? byId.get(task.parentId) : undefined
    const blockers = taskBlockingDependencies(task, byId)
    const upcomingStart = !!task.startDate && !taskHasStarted(task, now)
    const bucket = blockers.length || upcomingStart ? waiting : ready
    bucket.push({ task, parent: parent?.done ? undefined : parent, blockers, upcomingStart, overdue, dueToday, dueSoon, childCount, closingParent })
  }

  ready.sort(compare)
  waiting.sort(compare)
  const important = ready.filter(item => rank(item) < 5)
  const limit = important.length ? Math.min(5, important.length) : 3
  return { focus: ready.slice(0, limit), later: ready.slice(limit), waiting, activeCount: open.length }
}
