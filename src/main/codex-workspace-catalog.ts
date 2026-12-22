import { execFile } from 'node:child_process'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import Database from 'better-sqlite3'
import type { CodexWorkspaceProject, CodexWorkspaceThread } from '../shared/codex-workspace.js'

const run = promisify(execFile)
export const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
export const asString = (value: unknown): string => typeof value === 'string' ? value : ''
export const asArray = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const strings = (value: unknown): string[] => asArray(value).map(asString).filter(Boolean)
const values = (value: unknown): Record<string, string> => Object.fromEntries(
  Object.entries(asRecord(value)).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
)

export function parseCodexDesktopState(value: unknown, home: string) {
  const state = asRecord(value)
  const signedOwners = Object.keys(state).filter(key => key.startsWith('electron-owner-atoms:') && !key.endsWith(':signed-out'))
  const owner = signedOwners.length === 1 ? signedOwners[0].slice('electron-owner-atoms:'.length) : 'signed-out'
  const atoms = asRecord(state[`electron-owner-atoms:${owner}`])
  const preferences = asRecord(atoms['flat-project-sidebar-preferences-v1'])
  const mappings = asRecord(state['app-server-project-id-by-legacy-project-id-by-host'])
  const aliases = { ...values(mappings.local), ...values(mappings[`local:${home}`]) }
  const hostByThread = values(state['thread-project-membership-host-ids'])
  const localMembership = (host: string): boolean => !host || host === 'local' || host === `local:${home}`
  const assignments = Object.fromEntries(Object.entries(asRecord(state['thread-project-assignments'])).flatMap(([threadId, raw]) => {
    const assignment = asRecord(raw)
    const id = asString(assignment.projectId)
    if (!id || (assignment.projectKind && !['codex', 'local'].includes(String(assignment.projectKind))) || !localMembership(hostByThread[threadId])) return []
    return [[threadId, aliases[id] || id]]
  }))
  const normalizeProjectId = (id: string) => aliases[id] || id
  const projectKeys = (value: unknown): string[] => strings(value).flatMap(key => {
    const prefix = 'codex:project:'
    return key.startsWith(prefix) ? [normalizeProjectId(key.slice(prefix.length))] : []
  })
  const pinned = strings(state['pinned-project-ids']).map(normalizeProjectId)
  const orderedPins = projectKeys(atoms['unified-sidebar-pinned-order-v1']).filter(id => pinned.includes(id))
  const pinnedProjectIds = [...new Set([...orderedPins, ...pinned])]
  const sidebarProjectOrder = projectKeys(atoms['unified-sidebar-project-order-v1'])
  const threadOrder = asRecord(state['sidebar-project-thread-orders'])
  const pinnedOrder = atoms['app-server-pinned-thread-order-v1']
  return {
    aliases,
    assignments,
    projectless: new Set(strings(state['projectless-thread-ids'])),
    hints: values(state[`electron-owner-value:thread-workspace-root-hints:${owner}`]),
    projectOrder: strings(state['project-order']).map(normalizeProjectId),
    sidebarProjectOrder,
    pinnedProjectIds,
    pinnedThreadIds: Array.isArray(pinnedOrder) ? strings(pinnedOrder) : strings(state['pinned-thread-ids']),
    projectSort: preferences.projectSortMode === 'manual' ? 'manual' : 'updated_at',
    chatSort: preferences.chatSortMode === 'manual' ? 'manual' : 'updated_at',
    expanded: (projectId: string) => {
      const legacyId = Object.keys(aliases).find(id => aliases[id] === projectId)
      const setting = atoms[`sidebar-project-expanded-v1-codex:${projectId}`]
        ?? (legacyId && atoms[`sidebar-project-expanded-v1-codex:${legacyId}`])
      return typeof setting === 'boolean' ? setting : true
    },
    threadOrder: (projectId: string) => {
      const legacyId = Object.keys(aliases).find(id => aliases[id] === projectId)
      return strings(threadOrder[projectId] ?? threadOrder[`codex:${projectId}`] ?? (legacyId && threadOrder[legacyId]))
    }
  }
}

export type CodexDesktopState = ReturnType<typeof parseCodexDesktopState>

function readCodexDesktopDatabase(home: string): Record<string, unknown> | null {
  try {
    const db = new Database(join(home, '.codex-global-state.sqlite'), { readonly: true, fileMustExist: true, timeout: 250 })
    try {
      const rows = db.prepare(`
        SELECT scope, key, value FROM settings
        WHERE (scope = 'global' AND (
          key IN ('app-server-project-id-by-legacy-project-id-by-host', 'thread-project-membership-host-ids',
                  'thread-project-assignments', 'projectless-thread-ids', 'pinned-project-ids',
                  'pinned-thread-ids', 'project-order', 'sidebar-project-thread-orders')
          OR key GLOB 'electron-owner-atoms:*'
          OR key GLOB 'electron-owner-value:thread-workspace-root-hints:*'
        )) OR (scope GLOB 'electron-owner-atoms:*' AND (
          key IN ('flat-project-sidebar-preferences-v1', 'app-server-pinned-thread-order-v1',
                  'unified-sidebar-project-order-v1', 'unified-sidebar-pinned-order-v1')
          OR key GLOB 'sidebar-project-expanded-v1-codex:*'
        ))
        ORDER BY scope = 'global' DESC
      `).all() as { scope: string; key: string; value: string }[]
      const state: Record<string, unknown> = {}
      for (const { scope, key, value } of rows) {
        let decoded: unknown
        try { decoded = JSON.parse(value) } catch { continue }
        if (scope === 'global') state[key] = decoded
        else state[scope] = { ...asRecord(state[scope]), [key]: decoded }
      }
      return state
    } finally {
      db.close()
    }
  } catch {
    return null
  }
}

export async function readCodexDesktopState(home: string): Promise<CodexDesktopState> {
  // Current desktop clients migrate global and owner-scoped settings to SQLite.
  const database = readCodexDesktopDatabase(home)
  const state = database ?? await readFile(join(home, '.codex-global-state.json'), 'utf8')
    .then(raw => JSON.parse(raw) as unknown)
    .catch(() => null)
  return parseCodexDesktopState(state, home)
}

export async function canonicalPath(path: string): Promise<string> {
  return isAbsolute(path) ? realpath(path).catch(() => normalize(path)) : ''
}

export async function existingDirectory(path: string): Promise<string> {
  if (!isAbsolute(path) || !(await stat(path).catch(() => null))?.isDirectory()) throw new Error('请选择存在的本机目录')
  return normalize(path)
}

export async function listCodexWorkspaceWorktrees(root: string): Promise<string[]> {
  try {
    const { stdout } = await run('git', ['-C', root, 'worktree', 'list', '--porcelain', '-z'], {
      timeout: 3_000, maxBuffer: 1024 * 1024, windowsHide: true
    })
    return stdout.split('\0').filter(line => line.startsWith('worktree ')).slice(1).map(line => line.slice(9))
  } catch {
    return []
  }
}

type MembershipRoot = { path: string; projectId: string; worktree: boolean }

function contains(root: string, cwd: string): boolean {
  const suffix = relative(root, cwd)
  return suffix === '' || (suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix))
}

function matchPath(path: string, roots: MembershipRoot[]): string | null {
  if (!path) return null
  let winner: MembershipRoot | undefined
  for (const root of roots) {
    if (!contains(root.path, path)) continue
    if (!winner) {
      winner = root
      continue
    }
    if (root.path.length < winner.path.length) break
    if (root.worktree === winner.worktree && root.projectId !== winner.projectId) return null
  }
  return winner?.projectId ?? null
}

function position(order: Map<string, number>, id: string): number {
  return order.get(id) ?? Number.MAX_SAFE_INTEGER
}

export function organizeCodexWorkspace(
  projects: CodexWorkspaceProject[],
  threads: CodexWorkspaceThread[],
  preferences: CodexDesktopState,
  canonicalPaths: Map<string, string>
): { projects: CodexWorkspaceProject[]; threads: CodexWorkspaceThread[] } {
  const ids = new Set(projects.map(project => project.id))
  const roots = projects.flatMap(project => project.roots.map(root => ({
    path: canonicalPaths.get(root.path) ?? '',
    worktree: root.worktree,
    projectId: project.id
  }))).filter(root => root.path).sort((a, b) => b.path.length - a.path.length || Number(a.worktree) - Number(b.worktree))
  const recency = new Map<string, number>()
  const pinnedThreadIds = new Map(preferences.pinnedThreadIds.map((id, index) => [id, index]))
  const sortedThreads = threads.map(thread => {
    const explicit = thread.projectId
    const legacy = preferences.assignments[thread.id]
    const hint = preferences.hints[thread.id]
    const projectId = explicit && ids.has(explicit) ? explicit
      : preferences.projectless.has(thread.id) ? null
      : legacy ? (ids.has(legacy) ? legacy : null)
      : matchPath(canonicalPaths.get(hint) ?? '', roots) ?? matchPath(canonicalPaths.get(thread.cwd) ?? '', roots)
    if (projectId && !thread.archived) recency.set(projectId, Math.max(recency.get(projectId) ?? 0, thread.updatedAt))
    return { ...thread, projectId, pinned: pinnedThreadIds.has(thread.id) }
  })
  const pinnedProjectIds = new Map(preferences.pinnedProjectIds.map((id, index) => [id, index]))
  const order = new Map(preferences.projectOrder.map((id, index) => [id, index]))
  const nativeOrder = new Map(preferences.sidebarProjectOrder.map((id, index) => [id, index]))
  const conversationOrder = new Map(projects.map(project => [
    project.id, new Map(preferences.threadOrder(project.id).map((id, index) => [id, index]))
  ]))
  const sortedProjects = projects.map(project => ({
    ...project, pinned: pinnedProjectIds.has(project.id), expanded: preferences.expanded(project.id)
  })).sort((left, right) =>
    position(pinnedProjectIds, left.id) - position(pinnedProjectIds, right.id)
    || position(nativeOrder, left.id) - position(nativeOrder, right.id)
    || (preferences.projectSort === 'manual'
      ? position(order, left.id) - position(order, right.id)
      : (recency.get(right.id) ?? 0) - (recency.get(left.id) ?? 0))
  )
  const projectPositions = new Map(sortedProjects.map((project, index) => [project.id, index]))
  sortedThreads.sort((left, right) => {
    const groupDifference = position(projectPositions, left.projectId ?? '') - position(projectPositions, right.projectId ?? '')
    if (groupDifference) return groupDifference
    const manual = preferences.chatSort === 'manual' && left.projectId ? conversationOrder.get(left.projectId) : undefined
    return position(pinnedThreadIds, left.id) - position(pinnedThreadIds, right.id)
      || (manual ? position(manual, left.id) - position(manual, right.id) : 0)
      || right.updatedAt - left.updatedAt
  })
  return { projects: sortedProjects, threads: sortedThreads }
}
