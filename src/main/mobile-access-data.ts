import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import { Parser } from 'htmlparser2'
import {
  mobileAccessRoutes as routes, mobileGitPageSize,
  type MobileGitBranch, type MobileGitHistory, type MobilePage, type MobileProject, type MobileProjectGitStatus, type MobileProjectPatch, type MobileRepositoryGitStatus,
  type MobileTask, type MobileTaskPatch
} from '../shared/mobile-access.js'
import { taskOverdue, type TaskPerson, type WorkspaceTask } from '../shared/task-workspace.js'
import type { TaskWorkspaceService } from './task-workspace.js'

export const mobileTokenPattern = /^[a-f0-9]{64}$/
const requestIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const textBlocks = new Set(['p', 'li', 'div', 'blockquote'])

export class MobileAccessError extends Error {
  constructor(readonly status: number, readonly code: string, message?: string) {
    super(message ?? code)
  }
}

export const mobileError = (code: string, status = 400, message?: string) => new MobileAccessError(status, code, message)
export const mobileDigest = (value: string) => createHash('sha256').update(value).digest('hex')

export function mobileInput(input: unknown, keys: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !keys.includes(key))) {
    throw mobileError('invalid_request')
  }
  return input as Record<string, unknown>
}

export function mobileString(value: unknown, max: number, required = false): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw mobileError('invalid_request')
  return value
}

type ProjectFields = Omit<MobileProject, 'archived' | 'version'> & { archivedAt?: string | null }
type ProjectRepository = { name: string; localPath: string }
type MobileDataDependencies = {
  db: () => Database.Database
  projects: () => ProjectFields[]
  repositories: (projectId: string) => ProjectRepository[]
  readGitStatus: (path: string) => Promise<MobileRepositoryGitStatus['status']>
  readGitBranches: (path: string) => Promise<MobileGitBranch[]>
  readGitHistory: (path: string, input: { ref: string; offset: number; revision: string }) => Promise<MobileGitHistory>
  tasks: () => TaskWorkspaceService
  updateProject: (patch: MobileProjectPatch & { id: string }) => void
  publishProjects: () => void
}

function readOffset(query: URLSearchParams): number {
  const offset = Number(query.get('offset') ?? 0)
  if (!Number.isSafeInteger(offset) || offset < 0) throw mobileError('invalid_request')
  return offset
}

function page<T>(rows: T[], query: URLSearchParams, limit = 50): MobilePage<T> {
  const offset = readOffset(query)
  const end = offset + limit
  return { items: rows.slice(offset, end), nextOffset: rows.length > end ? end : null }
}

function projectView(project: ProjectFields): MobileProject {
  const { id, name, description, owner, archivedAt } = project
  const fields = { id, name, description, owner, archived: Boolean(archivedAt) }
  return { ...fields, version: mobileDigest(JSON.stringify(fields)) }
}

function taskView(task: WorkspaceTask, now: Date): MobileTask {
  const { id, title, ownerId, priority, dueDate, timezone, projectIds, done, rowVersion } = task
  return { id, title, ownerId, priority, dueDate, timezone, projectIds, done, rowVersion, overdue: taskOverdue(task, now) }
}

function mobileTaskDescription(html: string): string {
  const parts: string[] = []
  let blocked = 0
  new Parser({
    onopentag(name) {
      if (name === 'script' || name === 'style') blocked++
      if (!blocked && name === 'br') parts.push('\n')
    },
    ontext(value) {
      if (!blocked) parts.push(value)
    },
    onclosetag(name) {
      if (name === 'script' || name === 'style') blocked--
      if (!blocked && textBlocks.has(name)) parts.push('\n')
    }
  }).end(html)
  return parts.join('').trim().slice(0, 32_000)
}

function parseTaskPatch(input: unknown): MobileTaskPatch {
  const values = mobileInput(input, ['title', 'ownerId', 'priority', 'dueDate', 'projectIds', 'done'])
  const patch: MobileTaskPatch = {}
  if ('title' in values) patch.title = mobileString(values.title, 300, true).trim()
  if ('ownerId' in values) patch.ownerId = values.ownerId === null ? null : mobileString(values.ownerId, 150, true)
  if ('priority' in values) {
    const priority = values.priority
    if (priority !== 'low' && priority !== 'medium' && priority !== 'high') throw mobileError('invalid_request')
    patch.priority = priority
  }
  if ('dueDate' in values) {
    const dueDate = values.dueDate
    if (dueDate !== null && (typeof dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}\.\d{3}Z)?$/.test(dueDate))) throw mobileError('invalid_request')
    patch.dueDate = dueDate
  }
  if ('projectIds' in values) {
    if (!Array.isArray(values.projectIds) || values.projectIds.length > 100) throw mobileError('invalid_request')
    patch.projectIds = values.projectIds.map(id => mobileString(id, 200, true))
  }
  if ('done' in values) {
    if (typeof values.done !== 'boolean') throw mobileError('invalid_request')
    patch.done = values.done
  }
  if (!Object.keys(patch).length) throw mobileError('invalid_request')
  return patch
}

function commandId(device: string, value: unknown): string {
  if (typeof value !== 'string' || !requestIdPattern.test(value)) throw mobileError('invalid_request')
  return 'mobile:' + device + ':' + value.toLowerCase()
}

export function createMobileDataHandler(deps: MobileDataDependencies) {
  function getProject(id: string): MobileProject {
    const project = deps.projects().find(item => item.id === id)
    if (!project) throw mobileError('not_found', 404)
    return projectView(project)
  }

  async function getProjectGit(id: string, query: URLSearchParams): Promise<MobileProjectGitStatus> {
    getProject(id)
    const repositories = page(deps.repositories(id), query, mobileGitPageSize)
    const items = await Promise.all(repositories.items.map(async ({ name, localPath }) => {
      const status = await deps.readGitStatus(localPath).catch(() => null)
      return { graphId: mobileDigest(JSON.stringify([id, localPath])), name,
        status: status && { branch: status.branch, changed: status.changed, ahead: status.ahead, behind: status.behind } }
    }))
    return { repositories: { items, nextOffset: repositories.nextOffset } }
  }

  async function getRepositoryHistory(id: string, query: URLSearchParams, branchesOnly: boolean): Promise<object> {
    getProject(id)
    const graphId = query.get('repo') ?? ''
    if (!mobileTokenPattern.test(graphId)) throw mobileError('invalid_request')
    const repository = deps.repositories(id).find(({ localPath }) => mobileDigest(JSON.stringify([id, localPath])) === graphId)
    if (!repository) throw mobileError('not_found', 404)

    if (branchesOnly) {
      const search = (query.get('q') ?? '').toLocaleLowerCase()
      const branches = await deps.readGitBranches(repository.localPath)
      return { branches: page(branches.filter(branch => branch.name.toLocaleLowerCase().includes(search)), query) }
    }
    const offset = readOffset(query)
    const ref = mobileString(query.get('ref') ?? '', 1024)
    const revision = query.get('revision') ?? ''
    if ((ref && !/^refs\/(heads|remotes)\/.+/.test(ref)) || (offset && !mobileTokenPattern.test(revision))) {
      throw mobileError('invalid_request')
    }
    return deps.readGitHistory(repository.localPath, { ref, offset, revision })
  }

  function saveProject(id: string, input: unknown, device: string) {
    const body = mobileInput(input, ['requestId', 'expectedVersion', 'patch'])
    const operationId = commandId(device, body.requestId)
    const values = mobileInput(body.patch, ['name', 'description', 'owner'])
    const patch: MobileProjectPatch = {}
    if ('name' in values) patch.name = mobileString(values.name, 150, true).trim()
    if ('description' in values) patch.description = mobileString(values.description, 16_000)
    if ('owner' in values) patch.owner = mobileString(values.owner, 150)
    if (!Object.keys(patch).length || typeof body.expectedVersion !== 'string' || !mobileTokenPattern.test(body.expectedVersion)) {
      throw mobileError('invalid_request')
    }

    const hash = mobileDigest(JSON.stringify([id, body.expectedVersion, patch]))
    const db = deps.db()
    const changed = db.transaction(() => {
      const previous = db.prepare('SELECT hash FROM mobile_project_commands WHERE id = ?').get(operationId) as { hash: string } | undefined
      if (previous) {
        if (previous.hash !== hash) throw mobileError('request_reused', 409)
        return false
      }
      if (getProject(id).version !== body.expectedVersion) throw mobileError('conflict', 409)
      deps.updateProject({ id, ...patch })
      db.prepare('INSERT INTO mobile_project_commands (id, hash) VALUES (?, ?)').run(operationId, hash)
      return true
    })()
    if (changed) deps.publishProjects()
    return { id }
  }

  function saveTask(service: TaskWorkspaceService, id: string | undefined, input: unknown, device: string) {
    const body = mobileInput(input, ['requestId', 'expectedVersion', 'patch', 'confirmIncompleteChildren'])
    const patch = parseTaskPatch(body.patch)
    const operationId = commandId(device, body.requestId)
    const expectedVersion = body.expectedVersion
    if (id) {
      if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw mobileError('invalid_request')
      if (patch.done === true && body.confirmIncompleteChildren !== true) {
        const current = service.all<WorkspaceTask>('task').find(task => task.id === id)
        if (current && !current.done && current.rowVersion === expectedVersion
          && service.all<WorkspaceTask>('task').some(task => task.parentId === id && !task.done)) {
          throw mobileError('incomplete_children', 409)
        }
      }
    } else if (!patch.title || 'done' in patch || expectedVersion !== undefined) {
      throw mobileError('invalid_request')
    }

    try {
      return service.command({
        type: 'save-task',
        input: id ? { ...patch, id } : patch,
        expectedVersion: typeof expectedVersion === 'number' ? expectedVersion : undefined,
        commandId: operationId
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message === '记录已被其他窗口修改，请刷新后重试') throw mobileError('conflict', 409)
      if (message === '相同命令 ID 的内容发生变化') throw mobileError('request_reused', 409)
      if (message === '记录不存在，请刷新后重试') {
        if (id && !service.all<WorkspaceTask>('task').some(task => task.id === id)) throw mobileError('not_found', 404)
        throw mobileError('invalid_request', 400, '负责人或关联记录已不存在，请刷新后重试')
      }
      if (['日期格式无效', '截止时间不能早于开始时间', '关联项目不存在', '关联项目无效或重复', '重复任务需要截止日期'].includes(message)) {
        throw mobileError('invalid_request', 400, message)
      }
      throw error
    }
  }

  return (method: string, url: URL, input: unknown, device: string): object | Promise<object> => {
    const path = url.pathname
    const query = url.searchParams
    const search = (query.get('q') ?? '').trim().toLocaleLowerCase()
    if (method === 'GET' && path === routes.projects) {
      const projects = page(deps.projects().filter(project => project.name.toLocaleLowerCase().includes(search)), query)
      if (query.get('summary') === '1') {
        return { ...projects, items: projects.items.map(({ id, name, archivedAt }) => ({ id, name, archived: Boolean(archivedAt) })) }
      }
      return { ...projects, items: projects.items.map(project => {
        const view = projectView(project)
        return { ...view, description: view.description.slice(0, 240) }
      }) }
    }
    if (path.startsWith(routes.projects + '/')) {
      const id = decodeURIComponent(path.slice(routes.projects.length + 1))
      if (method === 'GET') {
        const git = query.get('git')
        if (git === '1') return getProjectGit(id, query)
        if (git === 'graph' || git === 'branches') return getRepositoryHistory(id, query, git === 'branches')
        return getProject(id)
      }
      if (method === 'PATCH') return saveProject(id, input, device)
    }
    if (path !== routes.people && path !== routes.tasks && !path.startsWith(routes.tasks + '/')) throw mobileError('not_found', 404)
    const service = deps.tasks()
    if (!service.ready()) throw mobileError('tasks_not_ready', 409)
    if (method === 'GET' && path === routes.people) {
      return page(service.all<TaskPerson>('person').map(({ id, name }) => ({ id, name })), query)
    }
    if (method === 'POST' && path === routes.tasks) return saveTask(service, undefined, input, device)

    const now = new Date()
    if (method === 'GET' && path === routes.tasks) {
      const projectId = query.get('projectId')
      const status = query.get('status')
      const items = service.all<WorkspaceTask>('task')
        .map(task => taskView(task, now))
        .filter(task => (!projectId || task.projectIds.includes(projectId)) && task.title.toLocaleLowerCase().includes(search)
          && (status === 'done' ? task.done : status === 'open' ? !task.done : status === 'overdue' ? task.overdue : true))
      return page(items, query)
    }

    if (path.startsWith(routes.tasks + '/')) {
      const id = decodeURIComponent(path.slice(routes.tasks.length + 1))
      if (method === 'PATCH') return saveTask(service, id, input, device)
      if (method === 'GET') {
        const tasks = service.all<WorkspaceTask>('task')
        const task = tasks.find(item => item.id === id)
        if (!task) throw mobileError('not_found', 404)
        const description = mobileTaskDescription(task.description)
        return { ...taskView(task, now), description, incompleteChildren: tasks.filter(item => item.parentId === id && !item.done).length }
      }
    }
    throw mobileError('not_found', 404)
  }
}
