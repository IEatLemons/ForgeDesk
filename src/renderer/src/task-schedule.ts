import { taskBlockingDependencies } from '../../shared/project-directory.js'
import { taskDateInZone, type WorkspaceTask } from '../../shared/task-workspace.js'

export type TaskScheduleOptions = { startDay: string; dailyLimit: number; now?: Date; timezone?: string }
export type TaskScheduleChange = { task: WorkspaceTask; startDate: string; dueDate: string; summary: boolean }
export type TaskSchedule = { changes: TaskScheduleChange[]; skipped: { task: WorkspaceTask; reason: string }[] }

const priority = { high: 0, medium: 1, low: 2 }
const dayMs = 86_400_000
const dateKey = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10)
const dayOf = (date: string, zone: string) => Date.parse(taskDateInZone(date, zone)) / dayMs

// Calendar-day checkpoints, not duration estimates. Only leaves consume a daily slot.
export function buildTaskSchedule(allTasks: WorkspaceTask[], targets: WorkspaceTask[], options: TaskScheduleOptions): TaskSchedule {
  const { startDay, dailyLimit, now = new Date(), timezone = Intl.DateTimeFormat().resolvedOptions().timeZone } = options
  const changes: TaskScheduleChange[] = [], skipped: TaskSchedule['skipped'] = []
  const chosen = new Map(targets.map(task => [task.id, task]))
  const start = Date.parse(startDay) / dayMs
  if (!Number.isInteger(start) || dateKey(start) !== startDay || !Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 5) {
    return { changes, skipped: [...chosen.values()].map(task => ({ task, reason: '请选择有效日期和每天 1 至 5 项的上限' })) }
  }
  const today = dayOf(now.toISOString(), timezone)
  const first = Math.max(today, start), last = first + 365
  const byId = new Map(allTasks.map(task => [task.id, task]))
  const children = new Map<string, WorkspaceTask[]>()
  for (const task of allTasks) {
    if (!task.parentId || task.done) continue
    if (!children.has(task.parentId)) children.set(task.parentId, [])
    children.get(task.parentId)!.push(task)
  }

  const usage = new Map<string | null, Map<number, number>>()
  const spans = new Map<string, { start?: number; end?: number }>()
  for (const task of allTasks) {
    if (task.done) continue
    if (!usage.has(task.ownerId)) usage.set(task.ownerId, new Map())
    if (!task.startDate && !task.dueDate) continue
    const start = task.startDate ? dayOf(task.startDate, task.timezone) : undefined
    const end = task.dueDate ? dayOf(task.dueDate, task.timezone) : undefined
    spans.set(task.id, { start, end })
    if (children.has(task.id)) continue
    const slots = usage.get(task.ownerId)!
    // A one-sided date reserves only the known day.
    for (let day = Math.max(first, start ?? end!); day <= Math.min(last, end ?? start!); day++) {
      slots.set(day, (slots.get(day) ?? 0) + 1)
    }
  }

  const pending = new Map<string, { task: WorkspaceTask; deps: string[]; children: WorkspaceTask[] }>()
  const ordered = [...chosen.values()].sort((a, b) => priority[a.priority] - priority[b.priority] || a.order - b.order)
  for (const item of ordered) {
    const task = byId.get(item.id)
    if (!task) skipped.push({ task: item, reason: '任务不存在' })
    else if (task.done) skipped.push({ task, reason: '任务已完成' })
    else if (task.recurrence) skipped.push({ task, reason: '保留重复计划' })
    else if (spans.has(task.id)) skipped.push({ task, reason: '保留已有日期' })
    else pending.set(task.id, { task, deps: taskBlockingDependencies(task, byId), children: children.get(task.id) ?? [] })
  }

  // At each step take the highest-priority task whose prerequisites are resolved.
  while (pending.size) {
    const ready = [...pending.values()].find(item =>
      !item.deps.some(id => pending.has(id)) && !item.children.some(child => pending.has(child.id)))
    if (!ready) {
      for (const { task } of pending.values()) skipped.push({ task, reason: '父子任务或前置关系存在循环' })
      break
    }
    const { task, deps, children: parts } = ready
    pending.delete(task.id)
    let start = first, end = last
    const missing = deps.find(id => spans.get(id)?.end == null)
    if (missing) {
      skipped.push({ task, reason: `前置任务「${byId.get(missing)?.title ?? '未知任务'}」缺少截止日期` })
      continue
    }
    for (const id of deps) start = Math.max(start, spans.get(id)!.end! + 1)
    if (parts.length) {
      const childDates = parts.map(part => spans.get(part.id))
      if (childDates.some(span => span?.start == null || span.end == null)) {
        skipped.push({ task, reason: '部分未完成子任务缺少完整日期' })
        continue
      }
      const from = Math.min(...childDates.map(span => span!.start!))
      end = Math.max(...childDates.map(span => span!.end!))
      if (from < today || end > last || deps.some(id => spans.get(id)!.end! >= from)) {
        skipped.push({ task, reason: '子任务的现有日期超出可排期范围' })
        continue
      }
      start = from
    } else {
      const ancestors = new Set<string>()
      for (let parent = task.parentId; parent && !ancestors.has(parent); parent = byId.get(parent)?.parentId ?? null) {
        ancestors.add(parent)
        const range = spans.get(parent)
        start = Math.max(start, range?.start ?? first)
        end = Math.min(end, range?.end ?? last)
      }
      const slots = usage.get(task.ownerId)!
      for (; start <= end; start++) {
        const weekday = new Date(start * dayMs).getUTCDay()
        if (weekday !== 0 && weekday !== 6 && !dateKey(start).endsWith('-01-01') && (slots.get(start) ?? 0) < dailyLimit) break
      }
      if (start > end) {
        skipped.push({ task, reason: '父任务期限或未来一年内没有空闲工作日' })
        continue
      }
      end = start
      slots.set(start, (slots.get(start) ?? 0) + 1)
    }
    spans.set(task.id, { start, end })
    changes.push({ task, startDate: dateKey(start), dueDate: dateKey(end), summary: parts.length > 0 })
  }
  return { changes, skipped }
}
