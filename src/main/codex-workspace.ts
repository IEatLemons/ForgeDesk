import { basename, isAbsolute } from 'node:path'
import { stat } from 'node:fs/promises'
import type {
  CodexWorkspaceAction, CodexWorkspaceEvent, CodexWorkspaceHistory, CodexWorkspaceItem,
  CodexWorkspaceProject, CodexWorkspacePromptAnswer, CodexWorkspaceSend, CodexWorkspaceSnapshot, CodexWorkspaceThread
} from '../shared/codex-workspace.js'
import {
  CodexAppServerError, CodexAppServerThreadService, type CodexAppServerNotification,
  type CodexAppServerRequest, type CodexAppServerSpawnProcess
} from './codex-app-server.js'
import {
  asArray, asRecord, asString, canonicalPath, existingDirectory, listCodexWorkspaceWorktrees,
  organizeCodexWorkspace, readCodexDesktopState
} from './codex-workspace-catalog.js'
import { prepareCodexWorkspacePrompt, type PendingCodexWorkspacePrompt } from './codex-workspace-prompts.js'

const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
export function codexWorkspaceId(value: unknown): string {
  const id = asString(value)
  if (!uuidPattern.test(id)) throw new Error('无效的 Codex 标识')
  return id
}

function name(value: unknown): string {
  const result = asString(value).trim()
  if (!result) throw new Error('请输入名称')
  return result
}

type Page = { data: unknown[]; nextCursor: string | null }
function page(value: unknown): Page {
  const result = asRecord(value)
  if (!Array.isArray(result.data)) throw new Error('Codex App Server 返回了无效的列表')
  return { data: result.data, nextCursor: asString(result.nextCursor) || null }
}

function commandActivityLabel(value: unknown): string {
  const actions = new Set(asArray(value).map(action => asRecord(action).type))
  if (actions.size !== 1) return '运行命令'
  if (actions.has('read')) return '读取文件'
  if (actions.has('listFiles')) return '查看目录'
  if (actions.has('search')) return '搜索代码'
  return '运行命令'
}

const toolLabels: Readonly<Record<string, string>> = {
  list_projects: '查询项目',
  list_threads: '查询会话',
  read_thread: '读取会话'
}

function workspaceItem(value: unknown): CodexWorkspaceItem | null {
  const item = asRecord(value)
  const id = asString(item.id)
  if (!id) return null
  const failed = item.status === 'failed' || item.status === 'declined'
  switch (item.type) {
    case 'userMessage':
      return { id, kind: 'user', text: asArray(item.content).map(raw => {
        const part = asRecord(raw)
        return part.type === 'text' ? asString(part.text) : part.type === 'image' || part.type === 'localImage' ? '[图片]' : ''
      }).filter(Boolean).join('\n') }
    case 'agentMessage':
      return { id, kind: item.phase === 'commentary' ? 'progress' : 'assistant', text: asString(item.text) }
    case 'plan':
      return { id, kind: 'assistant', text: asString(item.text), label: '计划' }
    case 'reasoning':
      // The App Server publishes summary separately from model reasoning content.
      return { id, kind: 'summary', text: asArray(item.summary).map(asString).filter(Boolean).join('\n\n') }
    case 'commandExecution':
      return {
        id, kind: 'tool', label: commandActivityLabel(item.commandActions), failed,
        detail: asString(item.command), text: asString(item.aggregatedOutput)
      }
    case 'fileChange':
      return { id, kind: 'tool', label: '修改文件', failed, text: asArray(item.changes).map(change => {
        const data = asRecord(change)
        return [asString(data.path), asString(data.diff)].filter(Boolean).join('\n')
      }).join('\n\n') }
    case 'mcpToolCall':
    case 'dynamicToolCall': {
      const tool = asString(item.tool)
      return {
        id, kind: 'tool', label: Object.hasOwn(toolLabels, tool) ? toolLabels[tool] : '调用工具', failed,
        detail: [asString(item.server) || asString(item.namespace), tool].filter(Boolean).join(' / '),
        text: asString(asRecord(item.error).message)
      }
    }
    case 'webSearch':
      return { id, kind: 'tool', label: '搜索网页', detail: asString(item.query), text: '' }
    default:
      return null
  }
}

const workspaceDeltas = new Map<string, CodexWorkspaceItem['kind']>([
  ['item/agentMessage/delta', 'assistant'],
  ['item/commandExecution/outputDelta', 'tool'],
  ['item/fileChange/outputDelta', 'tool'],
  ['item/plan/delta', 'assistant'],
  ['item/reasoning/summaryTextDelta', 'summary'],
  ['item/reasoning/summaryPartAdded', 'summary']
])

function isMissingMethod(error: unknown): boolean {
  return error instanceof CodexAppServerError && (error.rpcCode === -32601 || /unknown method|method not found/i.test(error.message))
}

const changeMethods = new Set([
  'project/changed', 'thread/started', 'thread/name/updated', 'thread/archived',
  'thread/unarchived', 'thread/deleted', 'thread/project/updated', 'thread/status/changed', 'thread/readState/changed'
])

type WorkspaceOptions = {
  codexHome: string
  command: () => Promise<string>
  emit: (event: CodexWorkspaceEvent) => void
  onOwnedRunChanged?: () => void
  isExternallyRunning?: (threadId: string) => boolean
  forgeProjectForRoots?: (roots: string[]) => string | null
  spawnProcess?: CodexAppServerSpawnProcess
}

export class CodexWorkspaceService {
  private connection: Promise<CodexAppServerThreadService> | null = null
  private listing: Promise<CodexWorkspaceSnapshot> | null = null
  private readonly runs = new Map<string, string | null>()
  private readonly prompts = new Map<string, PendingCodexWorkspacePrompt>()
  private readonly submissions = new Map<string, Promise<string>>()
  private readonly drafts = new Map<string, string>()
  private readonly worktreeCache = new Map<string, { expiresAt: number; paths: Promise<string[]> }>()

  constructor(private readonly options: WorkspaceOptions) {}

  get runningThreadIds(): string[] {
    return [...this.runs.keys()]
  }

  private server(): Promise<CodexAppServerThreadService> {
    if (this.connection) return this.connection
    const connection = this.options.command().then(command => new CodexAppServerThreadService({
      command,
      codexHome: this.options.codexHome,
      onNotification: notice => this.onNotification(notice),
      onServerRequest: request => this.onServerRequest(request),
      onClosed: error => this.onClosed(error),
      spawnProcess: this.options.spawnProcess
    })).catch(error => {
      if (this.connection === connection) this.connection = null
      throw error
    })
    this.connection = connection
    return connection
  }

  async dispose(): Promise<void> {
    const connection = this.connection
    this.connection = null
    if (connection) await connection.then(server => server.dispose(), () => undefined)
  }

  private request(method: string, params: Record<string, unknown>): Promise<unknown> {
    return this.server().then(server => server.request(method, params))
  }

  private async listPages(method: string, params: Record<string, unknown>, receive: (result: Record<string, unknown>, rows: unknown[]) => void): Promise<void> {
    const seen = new Set<string>()
    let cursor: string | null = null
    do {
      const result = asRecord(await this.request(method, { ...params, limit: 100, cursor }))
      const next = page(result)
      receive(result, next.data)
      cursor = next.nextCursor
      if (cursor && seen.has(cursor)) throw new Error('Codex App Server 返回了重复的分页游标')
      if (cursor) seen.add(cursor)
    } while (cursor)
  }

  private thread(value: unknown, archived: boolean, receipt?: unknown): CodexWorkspaceThread | null {
    const thread = asRecord(value)
    const id = asString(thread.id)
    if (!uuidPattern.test(id)) return null
    const runtime = asRecord(thread.status)
    const flags = asArray(runtime.activeFlags)
    const canStop = this.runs.has(id)
    const approval = [...this.prompts.values()].find(request => request.prompt.threadId === id)?.prompt
    const status = archived ? 'idle'
      : approval ? (approval.questions.length ? 'input' : 'approval')
      : runtime.type === 'active' && flags.includes('waitingOnApproval') ? 'approval'
      : runtime.type === 'active' && flags.includes('waitingOnUserInput') ? 'input'
      : canStop || runtime.type === 'active' || this.options.isExternallyRunning?.(id) ? 'running'
      : runtime.type === 'systemError' ? 'error' : 'idle'
    const preview = asString(thread.preview)
    const updatedAt = thread.recencyAt ?? thread.updatedAt
    return {
      id, projectId: asString(thread.projectId) || null, cwd: asString(thread.cwd),
      preview, title: asString(thread.name) || preview.slice(0, 110) || '新会话',
      updatedAt: typeof updatedAt === 'number' ? updatedAt : 0,
      status, archived, canStop, pinned: false, unread: asRecord(receipt).firstUnread != null
    }
  }

  private worktrees(path: string): Promise<string[]> {
    const cached = this.worktreeCache.get(path)
    if (cached && cached.expiresAt > Date.now()) return cached.paths
    if (this.worktreeCache.size >= 200) this.worktreeCache.clear()
    const paths = listCodexWorkspaceWorktrees(path)
    this.worktreeCache.set(path, { paths, expiresAt: Date.now() + 10_000 })
    return paths
  }

  private async project(value: unknown): Promise<CodexWorkspaceProject> {
    const raw = asRecord(value)
    const id = codexWorkspaceId(raw.id)
    const paths = asArray(raw.roots).map(root => asString(asRecord(root).path)).filter(path => isAbsolute(path))
    const candidates = (await Promise.all(paths.map(path => this.worktrees(path)))).flat()
    const worktrees = [...new Set(candidates)].filter(path => !paths.includes(path))
    return {
      id, name: asString(raw.name) || basename(paths[0] || '') || id,
      roots: [...paths.map(path => ({ path, worktree: false })), ...worktrees.map(path => ({ path, worktree: true }))],
      pinned: false, expanded: true, forgeProjectId: this.options.forgeProjectForRoots?.(paths) ?? null
    }
  }

  snapshot(): Promise<CodexWorkspaceSnapshot> {
    if (this.listing) return this.listing
    const listing = this.readSnapshot().finally(() => {
      if (this.listing === listing) this.listing = null
    })
    this.listing = listing
    return listing
  }

  private async readSnapshot(): Promise<CodexWorkspaceSnapshot> {
    const rawProjects: unknown[] = []
    const threads = new Map<string, CodexWorkspaceThread>()
    const readThreads = (archived: boolean) => this.listPages('thread/list', {
      archived, currentAccountOnly: true, useStateDbOnly: true, sortKey: 'recency_at', sortDirection: 'desc'
    }, (response, rows) => {
      const receipts = asRecord(response.readStates)
      for (const raw of rows) {
        const id = asString(asRecord(raw).id)
        const thread = this.thread(raw, archived, receipts[id])
        if (thread) threads.set(thread.id, thread)
      }
    })
    const preferences = readCodexDesktopState(this.options.codexHome)
    try {
      await Promise.all([
        this.listPages('project/list', { sortKey: 'position' }, (_response, rows) => rawProjects.push(...rows)),
        readThreads(false),
        readThreads(true)
      ])
    } catch (error) {
      if (isMissingMethod(error)) throw new Error('当前 Codex App Server 不支持项目接口，请更新 Codex 后重试')
      throw error
    }
    const [desktop, projects] = await Promise.all([preferences, Promise.all(rawProjects.map(project => this.project(project)))])
    const paths = new Set([
      ...projects.flatMap(project => project.roots.map(root => root.path)),
      ...Array.from(threads.values(), thread => thread.cwd),
      ...Object.values(desktop.hints)
    ].filter(Boolean))
    const canonical = new Map<string, string>()
    const candidates = [...paths]
    for (let index = 0; index < candidates.length; index += 100) {
      await Promise.all(candidates.slice(index, index + 100).map(async path => canonical.set(path, await canonicalPath(path))))
    }
    return organizeCodexWorkspace(projects, [...threads.values()], desktop, canonical)
  }

  async action(input: CodexWorkspaceAction): Promise<void> {
    switch (input.type) {
      case 'createProject': {
        const path = await existingDirectory(input.path)
        await this.request('project/create', { roots: [{ path }], name: name(input.name), idempotencyKey: codexWorkspaceId(input.requestId) })
        break
      }
      case 'renameProject':
        await this.request('project/update', { projectId: codexWorkspaceId(input.projectId), name: name(input.name) })
        break
      case 'removeProject':
        await this.request('project/delete', { projectId: codexWorkspaceId(input.projectId) })
        break
      case 'renameThread':
        await this.request('thread/name/set', { threadId: codexWorkspaceId(input.threadId), name: name(input.name) })
        break
      case 'moveThread':
        await this.request('thread/metadata/update', { threadId: codexWorkspaceId(input.threadId), projectId: codexWorkspaceId(input.projectId) })
        break
      case 'archiveThread':
      case 'restoreThread': {
        const threadId = codexWorkspaceId(input.threadId)
        if (this.runs.has(threadId) || this.options.isExternallyRunning?.(threadId)) throw new Error('请等待会话运行结束')
        await this.request(input.type === 'archiveThread' ? 'thread/archive' : 'thread/unarchive', { threadId })
        break
      }
      default:
        throw new Error('未知的 Codex 操作')
    }
    this.changed()
  }

  async history(threadId: string, cursor: string | null = null, archived = false, afterItemId?: string): Promise<CodexWorkspaceHistory> {
    codexWorkspaceId(threadId)
    const cursorInput = typeof cursor === 'string' ? cursor : null
    const metadata = this.request('thread/read', { threadId, includeTurns: false })
    const historyPage = this.request('thread/items/list', {
      threadId, cursor: cursorInput, limit: 60, sortDirection: 'desc'
    }).then(result => ({ ...page(result), legacy: false, error: undefined })).catch(async error => {
      if (isMissingMethod(error) && !cursorInput) {
        try {
          const { thread } = asRecord(await this.request('thread/read', { threadId, includeTurns: true }))
          const turns = asArray(asRecord(thread).turns)
          return { data: turns.flatMap(turn => asArray(asRecord(turn).items)).map(item => ({ item })), nextCursor: null, legacy: true }
        } catch (fallbackError) {
          // A new turn can stream before the store has materialized its first history page.
          if (isMissingMethod(fallbackError) && this.runs.has(threadId)) return { data: [], nextCursor: null, legacy: true }
          error = fallbackError
        }
      }
      return { data: [], nextCursor: null, legacy: false, error: error instanceof Error ? error.message : String(error) }
    })
    const [rawThread, items] = await Promise.all([metadata, historyPage])
    const response = asRecord(rawThread)
    const thread = this.thread(response.thread, archived, response.readState)
    if (!thread) throw new Error('Codex 会话不存在')
    const toItems = (rows: unknown[]) => rows.map(entry => workspaceItem(asRecord(entry).item))
      .filter((item): item is CodexWorkspaceItem => item !== null)
    let tail = toItems(items.legacy ? items.data : [...items.data].reverse())
    let nextCursor = items.nextCursor
    if (typeof afterItemId === 'string' && afterItemId && !cursorInput && !items.error) {
      const pages = [tail]
      const seenCursors = new Set<string>()
      while (nextCursor && !pages.at(-1)?.some(item => item.id === afterItemId)) {
        if (seenCursors.has(nextCursor)) throw new Error('Codex App Server 返回了重复的会话游标')
        seenCursors.add(nextCursor)
        const older = page(await this.request('thread/items/list', {
          threadId, cursor: nextCursor, limit: 60, sortDirection: 'desc'
        }))
        pages.push(toItems(older.data.reverse()))
        nextCursor = older.nextCursor
      }
      if (pages.length > 1) {
        const seenItems = new Set<string>()
        const combined = pages.reverse().flat().filter(item => {
          if (seenItems.has(item.id)) return false
          seenItems.add(item.id)
          return true
        })
        tail = combined
      }
    }
    return {
      thread, items: tail,
      nextCursor, error: items.error,
      prompts: [...this.prompts.values()].map(request => request.prompt).filter(prompt => prompt.threadId === threadId)
    }
  }

  send(input: CodexWorkspaceSend): Promise<string> {
    const requestId = codexWorkspaceId(input.requestId)
    const previous = this.submissions.get(requestId)
    if (previous) return previous
    const sending = this.startTurn(input, requestId)
    this.submissions.set(requestId, sending)
    void sending.then(() => {
      this.drafts.delete(requestId)
      if (this.submissions.size > 100) this.submissions.delete(this.submissions.keys().next().value!)
    }, () => {
      this.submissions.delete(requestId)
    })
    return sending
  }

  private async startTurn(input: CodexWorkspaceSend, requestId: string): Promise<string> {
    const text = asString(input.text).trim()
    const images = [...new Set(asArray(input.images).map(asString).filter(Boolean))]
    if (!text && !images.length) throw new Error('请输入消息')
    await Promise.all(images.map(async path => {
      if (!isAbsolute(path) || !(await stat(path).catch(() => null))?.isFile()) throw new Error('找不到所选图片')
    }))
    const userInput = [
      ...(text ? [{ type: 'text', text, text_elements: [] }] : []),
      ...images.map(path => ({ type: 'localImage', path }))
    ]
    let threadId = 'threadId' in input ? codexWorkspaceId(input.threadId) : this.drafts.get(requestId)
    let needsResume = 'threadId' in input
    if (!threadId && 'projectId' in input) {
      const projectId = codexWorkspaceId(input.projectId)
      const project = await this.request('project/read', { projectId }).then(response => this.project(asRecord(response).project))
      const cwd = await existingDirectory(input.cwd)
      const rootPaths = await Promise.all(project.roots.map(root => canonicalPath(root.path)))
      if (!rootPaths.includes(await canonicalPath(cwd))) throw new Error('请选择该 Codex 项目的工作目录')
      const result = asRecord(await this.request('thread/start', { projectId, cwd, ephemeral: false, historyMode: 'paginated' }))
      threadId = codexWorkspaceId(asRecord(result.thread).id)
      this.drafts.set(requestId, threadId)
      if (this.drafts.size > 100) this.drafts.delete(this.drafts.keys().next().value!)
      needsResume = false
    }
    if (!threadId) throw new Error('Codex 会话不存在')
    if (this.runs.has(threadId) || this.options.isExternallyRunning?.(threadId)) throw new Error('该会话正在运行')
    this.runs.set(threadId, null)
    this.options.onOwnedRunChanged?.()
    this.changed()
    try {
      if (needsResume) {
        const { thread } = asRecord(await this.request('thread/resume', { threadId, excludeTurns: true }))
        if (asRecord(asRecord(thread).status).type === 'active') throw new Error('该会话正在运行')
      }
      const result = asRecord(await this.request('turn/start', {
        threadId, clientUserMessageId: requestId, input: userInput
      }))
      const turnId = asString(asRecord(result.turn).id)
      if (turnId && this.runs.has(threadId)) this.runs.set(threadId, turnId)
      return threadId
    } catch (error) {
      if (this.runs.get(threadId)) return threadId
      this.finish(threadId)
      throw error
    }
  }

  async stop(id: string): Promise<void> {
    const threadId = codexWorkspaceId(id)
    const turnId = this.runs.get(threadId)
    if (!turnId) throw new Error('此会话没有可以停止的运行')
    await this.request('turn/interrupt', { threadId, turnId })
  }

  async answer(input: CodexWorkspacePromptAnswer): Promise<void> {
    const pending = this.prompts.get(codexWorkspaceId(input.id))
    if (!pending) throw new Error('该请求已处理或连接已断开')
    const server = await this.server()
    if (this.prompts.get(input.id) !== pending) throw new Error('该请求已处理或连接已断开')
    server.replyToServer(pending.requestId, pending.answer({ ...input, answers: asRecord(input.answers) as Record<string, string> }))
    this.resolvePrompt(input.id)
  }

  private onServerRequest(request: CodexAppServerRequest): void {
    const pending = prepareCodexWorkspacePrompt(request)
    if (!pending || !this.runs.has(pending.prompt.threadId)) {
      void this.server().then(server => server.rejectServerRequest(request.id, '此客户端无法处理该 Codex 请求')).catch(() => undefined)
      return
    }
    const { prompt } = pending
    this.prompts.set(prompt.id, pending)
    this.options.emit({ type: 'prompt', prompt })
    this.changed()
  }

  private resolvePrompt(promptId: string): void {
    const pending = this.prompts.get(promptId)
    if (!pending) return
    this.prompts.delete(promptId)
    this.options.emit({ type: 'promptResolved', threadId: pending.prompt.threadId, promptId })
  }

  private changed(): void {
    this.listing = null
    this.options.emit({ type: 'changed' })
  }

  private finish(threadId: string, error?: string): void {
    if (!this.runs.delete(threadId)) return
    for (const { prompt } of this.prompts.values()) {
      if (prompt.threadId === threadId) this.resolvePrompt(prompt.id)
    }
    this.options.emit({ type: 'turnFinished', threadId, error })
    this.options.onOwnedRunChanged?.()
    this.changed()
  }

  private onClosed(error: Error): void {
    for (const threadId of this.runs.keys()) this.finish(threadId, error.message)
    this.drafts.clear()
  }

  private onNotification({ method, params }: CodexAppServerNotification): void {
    const details = asRecord(params)
    const threadId = asString(details.threadId)
    const turn = asRecord(details.turn)
    if (method === 'serverRequest/resolved') {
      for (const [id, pending] of this.prompts) {
        if (pending.requestId === details.requestId && pending.prompt.threadId === threadId) this.resolvePrompt(id)
      }
    } else if (method === 'turn/started' && this.runs.has(threadId)) {
      this.runs.set(threadId, asString(turn.id) || null)
      this.changed()
    } else if (method === 'turn/completed' && this.runs.has(threadId)) {
      const current = this.runs.get(threadId)
      if (current && current !== turn.id) return
      const error = turn.status === 'failed' ? asString(asRecord(turn.error).message) || 'Codex 运行失败' : undefined
      this.finish(threadId, error)
    } else if (changeMethods.has(method)) {
      this.changed()
    } else if (threadId && (method === 'item/started' || method === 'item/completed')) {
      const item = workspaceItem(details.item)
      if (item) this.options.emit({ type: 'item', threadId, item })
    } else if (threadId) {
      const kind = workspaceDeltas.get(method)
      const id = asString(details.itemId)
      const text = method === 'item/reasoning/summaryPartAdded' && Number(details.summaryIndex) > 0
        ? '\n\n' : asString(details.delta)
      if (id && kind && text) this.options.emit({
        type: 'item', threadId, append: true,
        item: { id, kind, text }
      })
    }
  }
}
