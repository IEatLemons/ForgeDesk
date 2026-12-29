import { taskBlockingDependencies } from '../../shared/project-directory.js'
import { taskDateInZone, taskOverdue, type TaskWorkspaceSnapshot, type WorkspaceTask } from '../../shared/task-workspace.js'
import type { WorkAssistantContext } from '../../shared/work-assistant.js'
import type { Project } from './data.js'
import { workProjectField } from './task-project-view.js'
import { isFresh, summarizeMonitoredProjects, type MonitorCache } from './work-monitor-model.js'
import { buildWorkOverview, type WorkItem } from './work-overview-model.js'

type Input = {
  snapshot: TaskWorkspaceSnapshot | null
  projects: Pick<Project, 'id' | 'name' | 'archivedAt'>[]
  cache?: MonitorCache
  now?: Date
  projectFilter?: string
}

const label = (value: string) => value.trim().slice(0, 60)
const title = (task: WorkspaceTask) => task.title.trim().slice(0, 120)
const localDate = (date: Date) => taskDateInZone(date.toISOString(), Intl.DateTimeFormat().resolvedOptions().timeZone)

export function matchesWorkAssistantScope(task: WorkspaceTask, snapshot: TaskWorkspaceSnapshot, projectFilter?: string): boolean {
  if (!projectFilter) return true
  if (!projectFilter.startsWith('work:')) return task.projectIds.includes(projectFilter)
  const work = workProjectField(snapshot.fields)
  const id = projectFilter.slice(5)
  return !!work && !!id && task.values[work.id] === id && work.options.some(option => option.id === id)
}

function urgency(item: WorkItem) {
  if (item.overdue) return 0
  if (item.dueToday) return 1
  if (item.dueSoon || item.task.starred || item.task.priority === 'high') return 2
  return item.blockers.length ? 3 : 4
}

function percent(value: number, total = 100): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0 || value < 0 || value > total) return null
  return Math.round(value / total * 100)
}

function monitoring(cache: MonitorCache | undefined, names: Map<string, string>, filtered: boolean, now: number) {
  const targets = (cache?.targets ?? []).filter(({ binding }) => !filtered || names.has(binding.projectId))
  const hostIds = new Set(targets.map(({ binding }) => binding.hostId))
  const deployments = summarizeMonitoredProjects(targets, now).slice(0, 20).map(row => ({
    project: names.get(row.projectId) ?? '未识别项目', count: row.count, issues: row.issues,
    failed: row.failed, stale: row.stale, missing: row.missing, at: row.at ?? null
  }))
  const servers = (cache?.servers ?? []).filter(({ host }) => !filtered || hostIds.has(host.id))
    .map<WorkAssistantContext['servers'][number]>(({ host, snapshot: { sample, error } }) => {
      const state = error ? 'failed' : !sample ? 'missing' : isFresh(sample.at, now) ? 'fresh' : 'stale'
      const current = state === 'fresh' && sample
      return {
        name: label(host.name), at: sample?.at ?? null, state,
        cpu: current ? percent(current.cpuPercent) : null,
        memory: current ? percent(current.memoryUsedBytes, current.memoryTotalBytes) : null,
        disk: current ? percent(current.rootUsedBytes, current.rootTotalBytes) : null
      }
    })
  const risk = (row: typeof servers[number]) => row.state === 'failed' ? 101 : Math.max(row.cpu ?? 0, row.memory ?? 0, row.disk ?? 0)
  return { monitorAvailable: !!cache && !cache.error, deployments, servers: servers.sort((a, b) => risk(b) - risk(a)).slice(0, 15) }
}

export function buildWorkAssistantContext({ snapshot, projects, cache, now = new Date(), projectFilter }: Input) {
  const taskIds: Record<string, string> = {}
  const projectIds: Record<string, string> = {}
  const today = localDate(now)
  const firstDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime()
  const work = workProjectField(snapshot?.fields ?? [])
  const business = new Map(work?.options.map(option => [option.id, label(option.label)]))

  // Resolve dependencies before narrowing the scope. A completed prerequisite in
  // another project must not become a missing blocker or reveal its title.
  const all = snapshot?.tasks ?? []
  const byId = new Map(all.map(task => [task.id, task]))
  const tasks = projectFilter && snapshot ? all.filter(task => matchesWorkAssistantScope(task, snapshot, projectFilter))
    .map(task => ({ ...task, dependencyIds: taskBlockingDependencies(task, byId) })) : all
  const businessId = projectFilter?.startsWith('work:') ? projectFilter.slice(5) : undefined
  const linkedProjects = businessId !== undefined ? new Set(tasks.flatMap(task => task.projectIds)) : undefined
  const scoped = projects.filter(project => linkedProjects ? linkedProjects.has(project.id)
    : projectFilter ? project.id === projectFilter : !project.archivedAt)
  const names = new Map(scoped.map(project => [project.id, label(project.name)]))
  const scope = businessId !== undefined ? business.get(businessId) ?? '当前工作项目'
    : projectFilter ? names.get(projectFilter) ?? '当前项目' : '全部项目'
  const groups = (task: WorkspaceTask) => {
    const value = work && task.values[work.id]
    const group = typeof value === 'string' && business.get(value)
    const linked = task.projectIds.flatMap(id => names.get(id) ?? [])
    return [...new Set(group ? [group, ...linked] : linked)].slice(0, 5)
  }

  const visible = new Map(tasks.map(task => [task.id, task]))
  const overview = buildWorkOverview(tasks, now)
  const actions = [...overview.focus, ...overview.later, ...overview.waiting].sort((a, b) => urgency(a) - urgency(b))
  const counts = new Map(scoped.map(({ id }) => [id, { open: 0, blocked: 0, overdue: 0, completed: 0 }]))
  let blockedCount = 0, overdueCount = 0
  const completed: { task: WorkspaceTask; at: number }[] = []
  for (const task of tasks) {
    const blocked = !task.done && taskBlockingDependencies(task, byId).length > 0
    const overdue = taskOverdue(task, now)
    if (blocked) blockedCount++
    if (overdue) overdueCount++
    for (const id of task.projectIds) {
      const summary = counts.get(id)
      if (!summary) continue
      if (task.done) summary.completed++
      else summary.open++
      if (blocked) summary.blocked++
      if (overdue) summary.overdue++
    }
    if (task.done && task.completedAt) {
      const at = Date.parse(task.completedAt)
      if (at >= firstDay && at <= now.getTime()) completed.push({ task, at })
    }
  }
  const context: WorkAssistantContext = {
    today, scope,
    tasksAvailable: !!snapshot, openCount: overview.activeCount, blockedCount, overdueCount,
    tasks: actions.slice(0, 40).map(({ task, blockers, parent, overdue, upcomingStart, closingParent }, index) => {
      const ref = 'T' + (index + 1)
      taskIds[ref] = task.id
      return {
        ref, title: title(task), projects: groups(task), priority: task.priority,
        start: task.startDate && taskDateInZone(task.startDate, task.timezone),
        due: task.dueDate && taskDateInZone(task.dueDate, task.timezone), overdue,
        status: blockers.length ? 'blocked' : upcomingStart ? 'planned' : closingParent ? 'closing' : 'ready',
        blockers: blockers.slice(0, 5).map(id => visible.has(id) ? title(visible.get(id)!) : '其他前置任务'),
        ...(parent && { parent: title(parent) }), ...(task.starred && { starred: true })
      }
    }),
    completed: completed.sort((a, b) => b.at - a.at).slice(0, 30)
      .map(({ task, at }) => ({ date: localDate(new Date(at)), title: title(task), projects: groups(task) })),
    projects: [...counts].sort(([, a], [, b]) => b.overdue - a.overdue || b.blocked - a.blocked || b.open - a.open || b.completed - a.completed)
      .slice(0, 40).map(([id, summary], index) => {
        const ref = 'P' + (index + 1)
        projectIds[ref] = id
        return { ref, name: names.get(id)!, ...summary }
      }),
    ...monitoring(cache, names, !!projectFilter, now.getTime())
  }
  return { context, taskIds, projectIds }
}
