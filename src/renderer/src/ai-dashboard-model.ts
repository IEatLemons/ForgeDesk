import { filterCodexMonitorSnapshot } from './codex-session-view.js'
import type { CodexProjectMonitorSnapshot, CodexUncommittedAlert, Project } from './data'

export type DashboardRun = {
  key: string
  id: string
  source: 'session' | 'task' | 'cursor'
  count: number
  title: string
  project: string
  projectId?: string
  updatedAt: string
}

function projectLabel(name: string, path: string): string {
  return name.trim() || path.split(/[\\/]/).filter(Boolean).pop() || '未关联项目'
}

function timestamp(value: string): number {
  return Date.parse(value) || 0
}

export function buildAiDashboard(snapshot: CodexProjectMonitorSnapshot, projects: Pick<Project, 'id' | 'archivedAt'>[], projectFilter?: string) {
  const visible = filterCodexMonitorSnapshot(snapshot, projects, { projectId: projectFilter, showArchivedProjects: false })
  const cursorProjects = visible.cursor?.projects ?? []
  const running: DashboardRun[] = []
  const names = new Map<string, string>()

  for (const item of visible.projects) {
    const project = projectLabel(item.forgeProjectName, item.cwd || item.key)
    const projectId = item.forgeProjectId ?? undefined
    names.set('codex:' + item.key, item.forgeProjectName)
    for (const session of item.sessions) {
      if (session.archived || session.status !== 'running') continue
      running.push({
        source: 'session', key: 'session:' + session.id, id: session.id, count: 1,
        title: session.title.trim() || 'Codex 会话', project, projectId, updatedAt: session.updatedAt || session.createdAt
      })
    }
    for (const task of item.tasks) {
      if (task.status !== 'running') continue
      running.push({
        source: 'task', key: 'task:' + task.id, id: task.id, count: 1,
        title: task.title.trim() || 'Codex 编程对话', project, projectId, updatedAt: task.updatedAt || task.createdAt
      })
    }
  }
  // Cursor reports an agent count per directory, without individual titles or timestamps.
  for (const item of cursorProjects) {
    names.set('cursor:' + item.key, item.forgeProjectName)
    if (!item.runningCount) continue
    const project = projectLabel(item.forgeProjectName, item.cwd || item.key)
    running.push({
      source: 'cursor', key: 'cursor:' + item.key, id: item.key, count: item.runningCount,
      title: project, project, projectId: item.forgeProjectId ?? undefined, updatedAt: ''
    })
  }
  running.sort((a, b) => timestamp(b.updatedAt) - timestamp(a.updatedAt))

  // The top-level alert list already contains both providers. A directory may have
  // several completion alerts, including multiple detections in one monitor pass.
  const alerts = visible.alerts.filter(alert => alert.status === 'open' && !alert.resolvedAt)
    .sort((a, b) => timestamp(b.detectedAt) - timestamp(a.detectedAt) || timestamp(b.completedAt) - timestamp(a.completedAt))
  const changes: { alert: CodexUncommittedAlert; project: string }[] = []
  const seen = new Set<string>()
  for (const alert of alerts) {
    const key = (alert.providerId || 'codex') + ':' + alert.codexKey
    if (seen.has(key)) continue
    seen.add(key)
    changes.push({ alert, project: projectLabel(names.get(key) || alert.projectName, alert.cwd || alert.codexKey) })
  }
  return { running, changes, codexCount: visible.projects.length, cursorCount: cursorProjects.length }
}
