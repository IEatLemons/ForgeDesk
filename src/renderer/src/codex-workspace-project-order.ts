import type { CodexWorkspaceProject } from '../../shared/codex-workspace'

export type CodexProjectSection = 'pinned' | 'projects'
export type CodexProjectDropSide = 'before' | 'after'
export type CodexProjectOrders = Record<CodexProjectSection, string[]>

export const codexProjectOrderKey = 'forgedesk.codex-project-order.v1'

export function readCodexProjectOrders(storage: Pick<Storage, 'getItem'>): CodexProjectOrders {
  const read = (section: CodexProjectSection): string[] => {
    try {
      const value: unknown = JSON.parse(storage.getItem(`${codexProjectOrderKey}.${section}`) ?? '[]')
      if (Array.isArray(value)) return value.filter((id): id is string => typeof id === 'string')
    } catch {
      // Treat an unreadable preference as the native order.
    }
    return []
  }
  return { pinned: read('pinned'), projects: read('projects') }
}

export function orderCodexProjects(projects: CodexWorkspaceProject[], order: string[]): CodexWorkspaceProject[] {
  if (!order.length) return projects
  const byId = new Map(projects.map(project => [project.id, project]))
  const ordered = [...new Set(order)].flatMap(id => {
    const project = byId.get(id)
    return project ? [project] : []
  })
  const orderedIds = new Set(ordered.map(project => project.id))
  let index = 0
  // Keep projects that arrived from Codex since the last move in their native slots.
  return projects.map(project => orderedIds.has(project.id) ? ordered[index++] : project)
}

export function moveCodexProject(
  ids: string[], id: string, targetId: string, side: CodexProjectDropSide
): string[] | null {
  if (id === targetId || !ids.includes(id) || !ids.includes(targetId)) return null
  const order = ids.filter(projectId => projectId !== id)
  const target = order.indexOf(targetId)
  order.splice(target + Number(side === 'after'), 0, id)
  return order.every((projectId, index) => projectId === ids[index]) ? null : order
}
