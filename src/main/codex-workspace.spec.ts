import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import Database from 'better-sqlite3'
import type { CodexWorkspaceEvent, CodexWorkspaceProject, CodexWorkspaceThread } from '../shared/codex-workspace.js'
import type { CodexAppServerSpawnProcess } from './codex-app-server.js'
import { organizeCodexWorkspace, parseCodexDesktopState, readCodexDesktopState } from './codex-workspace-catalog.js'
import { prepareCodexWorkspacePrompt } from './codex-workspace-prompts.js'
import { CodexWorkspaceService } from './codex-workspace.js'

class TestProcess extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  killed = false

  frame(message: unknown): void {
    this.stdout.write(`${JSON.stringify(message)}\n`)
  }

  kill(): boolean {
    this.killed = true
    this.emit('exit', 0, null)
    return true
  }
}

describe('Codex desktop projects', () => {
  it('uses native membership before legacy hints and roots, while keeping empty projects and explicit unassignments', () => {
    const project = (id: string, roots: CodexWorkspaceProject['roots']): CodexWorkspaceProject => ({
      id, roots, name: id, pinned: false, expanded: true, forgeProjectId: null
    })
    const root = (path: string, worktree = false) => ({ path, worktree })
    const thread = (id: string, cwd: string, projectId: string | null = null): CodexWorkspaceThread => ({
      id, cwd, projectId, title: id, pinned: false, archived: false, unread: false, preview: '', status: 'idle', updatedAt: 1, canStop: false
    })
    const state = parseCodexDesktopState({
      'app-server-project-id-by-legacy-project-id-by-host': { 'local:/fixture': { old: 'parent' } },
      'thread-project-assignments': { explicit: { projectKind: 'local', projectId: 'old' }, legacy: { projectKind: 'local', projectId: 'old' } },
      'projectless-thread-ids': ['manual-none'],
      'pinned-project-ids': ['old'],
      'project-order': ['empty', 'child', 'other'],
      'sidebar-project-thread-orders': { child: ['hint', 'nested'] },
      'electron-owner-atoms:fixture-owner': {
        'flat-project-sidebar-preferences-v1': { projectSortMode: 'manual', chatSortMode: 'manual' },
        'sidebar-project-expanded-v1-codex:child': false,
        'app-server-pinned-thread-order-v1': ['worktree']
      },
      'electron-owner-value:thread-workspace-root-hints:fixture-owner': { hint: '/repo/child' }
    }, '/fixture')
    const projects = [
      project('parent', [root('/repo'), root('/worktree', true)]),
      project('child', [root('/repo/child')]),
      project('other', [root('/shared'), root('/worktree', true)]),
      project('empty', [root('/notes')])
    ]
    const threads = [
      thread('explicit', '/repo', 'child'), thread('legacy', '/outside'), thread('nested', '/repo/child/deep'),
      thread('worktree', '/worktree/in/app', 'parent'), thread('ambiguous', '/worktree/in/app'),
      thread('manual-none', '/repo'), thread('hint', '/outside'), thread('similar', '/repository')
    ]
    const paths = new Map([...projects.flatMap(project => project.roots.map(root => root.path)), ...threads.map(thread => thread.cwd)].map(path => [path, path]))
    const result = organizeCodexWorkspace(projects, threads, state, paths)
    assert.deepEqual(result.projects.map(project => project.id), ['parent', 'empty', 'child', 'other'])
    assert.equal(result.projects.find(project => project.id === 'child')?.expanded, false)
    assert.deepEqual(Object.fromEntries(result.threads.map(thread => [thread.id, thread.projectId])), {
      worktree: 'parent', hint: 'child', nested: 'child', explicit: 'child', legacy: 'parent', ambiguous: null, 'manual-none': null, similar: null
    })
    assert.equal(result.threads[0].pinned, true)
    assert.ok(result.threads.findIndex(thread => thread.id === 'hint') < result.threads.findIndex(thread => thread.id === 'nested'))
  })

  it('uses the current desktop SQLite sidebar state in place of the migrated JSON settings', async () => {
    const home = await mkdtemp(join(tmpdir(), 'forgedesk-codex-sidebar-'))
    try {
      await writeFile(join(home, '.codex-global-state.json'), JSON.stringify({ 'pinned-project-ids': ['obsolete'] }))
      assert.deepEqual((await readCodexDesktopState(home)).pinnedProjectIds, ['obsolete'])

      const db = new Database(join(home, '.codex-global-state.sqlite'))
      try {
        db.exec('CREATE TABLE settings (scope TEXT, key TEXT, value TEXT, PRIMARY KEY (scope, key)) WITHOUT ROWID')
        const put = db.prepare('INSERT INTO settings VALUES (?, ?, ?)')
        const owner = 'electron-owner-atoms:fixture'
        put.run('global', owner, '{}')
        put.run('global', 'pinned-project-ids', JSON.stringify(['later', 'first']))
        put.run('global', 'app-server-project-id-by-legacy-project-id-by-host', JSON.stringify({ local: { legacy: 'current' } }))
        put.run(owner, 'unified-sidebar-pinned-order-v1', JSON.stringify(['codex:project:first', 'codex:project:later']))
        put.run(owner, 'unified-sidebar-project-order-v1', JSON.stringify(['chatgpt:project:workspace', 'codex:project:legacy', 'codex:project:other']))
        put.run(owner, 'flat-project-sidebar-preferences-v1', JSON.stringify({ projectSortMode: 'updated_at' }))
      } finally {
        db.close()
      }

      const state = await readCodexDesktopState(home)
      const projects = ['other', 'later', 'current', 'first'].map(id => ({
        id, name: id, roots: [], pinned: false, expanded: true, forgeProjectId: null
      }))
      const result = organizeCodexWorkspace(projects, [], state, new Map())
      assert.deepEqual(state.pinnedProjectIds, ['first', 'later'])
      assert.deepEqual(result.projects.map(project => project.id), ['first', 'later', 'current', 'other'])

      const reopened = new Database(join(home, '.codex-global-state.sqlite'))
      try {
        reopened.prepare('UPDATE settings SET value = ? WHERE scope = ? AND key = ?').run('[]', 'global', 'pinned-project-ids')
      } finally {
        reopened.close()
      }
      assert.deepEqual((await readCodexDesktopState(home)).pinnedProjectIds, [])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('uses a single App Server for listings, mutations, history, streaming, approvals and turn interruption', async () => {
    const home = await mkdtemp(join(tmpdir(), 'forgedesk-codex-workspace-'))
    const root = join(home, 'notes')
    await mkdir(root)
    const process = new TestProcess()
    const projectId = randomUUID()
    const threadId = randomUUID()
    const secondProjectId = randomUUID()
    const project = { id: projectId, name: 'Notes', roots: [{ path: root }] }
    const thread = { id: threadId, projectId, cwd: root, name: 'Thread', status: { type: 'idle' }, recencyAt: 20 }
    const events: CodexWorkspaceEvent[] = []
    const requests: Array<{ method?: string; id?: number; params?: Record<string, unknown>; result?: unknown }> = []
    let spawns = 0
    let historyPending = false
    let livePages: Record<string, { data: unknown[]; nextCursor: string | null }> | undefined
    process.stdin.on('data', chunk => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        const request = JSON.parse(line) as typeof requests[number]
        requests.push(request)
        if (!request.method || request.id === undefined) continue
        const responses: Record<string, unknown> = {
          initialize: {},
          'project/list': request.params?.cursor ? { data: [{ ...project, id: secondProjectId }], nextCursor: null } : { data: [project], nextCursor: 'next' },
          'project/read': { project },
          'thread/read': { thread },
          'thread/list': { data: request.params?.archived ? [] : [thread], nextCursor: null, readStates: { [threadId]: { firstUnread: { type: 'threadStart' } } } },
          'thread/start': { thread },
          'thread/resume': { thread },
          'thread/items/list': { data: [
            { item: { id: 'older', type: 'agentMessage', text: 'saved' } },
            { item: { id: 'comment', type: 'agentMessage', phase: 'commentary', text: '开始检查' } },
            { item: { id: 'reason', type: 'reasoning', summary: ['对外摘要'], content: ['internal payload'] } },
            { item: { id: 'tool', type: 'commandExecution', command: '/bin/zsh -lc example', commandActions: [{ type: 'search' }], aggregatedOutput: 'output' } }
          ], nextCursor: 'older' },
          'turn/start': { turn: { id: 'turn-1' } }
        }
        if (historyPending && (request.method === 'thread/items/list' || request.method === 'thread/read' && request.params?.includeTurns)) {
          process.frame({ id: request.id, error: { code: -32601, message: 'list_turns is not supported yet' } })
          continue
        }
        if (request.method === 'thread/items/list' && livePages) {
          process.frame({ id: request.id, result: livePages[String(request.params?.cursor)] })
          continue
        }
        process.frame({ id: request.id, result: responses[request.method] ?? {} })
      }
    })
    const service = new CodexWorkspaceService({
      codexHome: home,
      command: async () => '/fixture/codex',
      emit: event => events.push(event),
      spawnProcess: (() => { spawns += 1; return process }) as unknown as CodexAppServerSpawnProcess
    })
    try {
      const [snapshot, same] = await Promise.all([service.snapshot(), service.snapshot()])
      assert.equal(spawns, 1)
      assert.equal(snapshot, same)
      assert.deepEqual(snapshot.projects.map(row => row.id), [projectId, secondProjectId])
      assert.equal(snapshot.threads[0].unread, true)
      const requestId = randomUUID()
      await service.action({ type: 'createProject', name: 'Notes', path: root, requestId })
      await service.action({ type: 'renameProject', projectId, name: 'Updated' })
      await service.action({ type: 'moveThread', threadId, projectId: secondProjectId })
      await service.action({ type: 'archiveThread', threadId })
      await service.action({ type: 'restoreThread', threadId })
      const send = { projectId, cwd: root, text: 'test', requestId }
      await assert.rejects(service.send({ ...send, cwd: home, requestId: randomUUID() }), /项目的工作目录/)
      assert.deepEqual(await Promise.all([service.send(send), service.send(send)]), [threadId, threadId])
      assert.equal(requests.filter(record => record.method === 'turn/start').length, 1)
      assert.deepEqual(requests.find(record => record.method === 'thread/start')?.params, { projectId, cwd: root, ephemeral: false, historyMode: 'paginated' })
      assert.deepEqual(requests.find(record => record.method === 'turn/start')?.params?.input, [{ type: 'text', text: 'test', text_elements: [] }])
      process.frame({ method: 'item/agentMessage/delta', params: { threadId, itemId: 'stream', delta: 'hello' } })
      process.frame({ method: 'item/reasoning/summaryTextDelta', params: { threadId, itemId: 'summary', delta: '对外进度' } })
      process.frame({ method: 'item/reasoning/textDelta', params: { threadId, itemId: 'private', delta: 'internal payload' } })
      assert.ok(events.some(event => event.type === 'item' && event.item.kind === 'summary' && event.item.text === '对外进度'))
      assert.ok(!events.some(event => event.type === 'item' && event.item.id === 'private'))
      process.frame({ id: 42, method: 'item/commandExecution/requestApproval', params: {
        threadId, cwd: root, command: 'pwd', availableDecisions: ['accept', 'decline']
      } })
      const approval = events.find(event => event.type === 'prompt')
      assert.ok(approval && approval.type === 'prompt')
      assert.equal(approval.prompt.description.includes('pwd'), true)
      historyPending = true
      const pendingHistory = await service.history(threadId)
      assert.deepEqual(pendingHistory.items, [])
      assert.equal(pendingHistory.error, undefined)
      historyPending = false
      const history = await service.history(threadId)
      assert.deepEqual(history.items, [
        { id: 'tool', kind: 'tool', label: '搜索代码', detail: '/bin/zsh -lc example', failed: false, text: 'output' },
        { id: 'reason', kind: 'summary', text: '对外摘要' },
        { id: 'comment', kind: 'progress', text: '开始检查' },
        { id: 'older', kind: 'assistant', text: 'saved' }
      ])
      assert.equal(history.nextCursor, 'older')
      const burst = Array.from({ length: 60 }, (_, index) => ({
        item: { id: `tool-${index}`, type: 'commandExecution', command: 'pwd' }
      }))
      livePages = {
        null: { data: [...burst].reverse(), nextCursor: 'live-gap' },
        'live-gap': { data: [
          burst[0],
          { item: { id: 'summary', type: 'reasoning', summary: ['可见摘要'] } },
          { item: { id: 'progress', type: 'agentMessage', phase: 'commentary', text: '检查进度' } },
          { item: { id: 'older', type: 'agentMessage', text: 'saved' } }
        ], nextCursor: 'before-live-gap' }
      }
      const caughtUp = await service.history(threadId, null, false, 'older')
      assert.deepEqual(caughtUp.items.map(item => item.id), ['older', 'progress', 'summary', ...burst.map(entry => entry.item.id)])
      assert.deepEqual(caughtUp.items.slice(1, 4).map(item => item.kind), ['progress', 'summary', 'tool'])
      assert.equal(caughtUp.nextCursor, 'before-live-gap')
      assert.equal(requests.filter(record => record.method === 'thread/items/list' && record.params?.cursor === 'live-gap').length, 1)
      livePages = undefined
      assert.equal(history.prompts[0].id, approval.prompt.id)
      assert.equal(history.thread.canStop, true)
      await assert.rejects(service.answer({ id: approval.prompt.id, decision: 'acceptForSession', answers: {} }), /已失效/)
      await service.answer({ id: approval.prompt.id, decision: approval.prompt.decisions[0].id, answers: {} })
      assert.deepEqual(requests.find(record => record.id === 42), { id: 42, result: { decision: 'accept' } })
      await service.stop(threadId)
      assert.deepEqual(requests.find(record => record.method === 'turn/interrupt')?.params, { threadId, turnId: 'turn-1' })
      process.frame({ method: 'turn/completed', params: { threadId, turn: { id: 'turn-1', status: 'interrupted' } } })
      assert.deepEqual(service.runningThreadIds, [])
      assert.ok(events.some(event => event.type === 'item' && event.item.text === 'hello'))
      assert.ok(events.some(event => event.type === 'turnFinished' && event.threadId === threadId))
      await service.send({ threadId, text: 'continue', requestId: randomUUID() })
      assert.deepEqual(requests.find(record => record.method === 'thread/resume')?.params, { threadId, excludeTurns: true })
      await service.action({ type: 'removeProject', projectId })
      assert.ok(requests.some(record => record.method === 'project/delete'))
    } finally {
      await service.dispose()
      await rm(home, { recursive: true, force: true })
    }
  })

  it('preserves user input choices and restricts structured responses to requested fields', () => {
    const threadId = randomUUID()
    const request = prepareCodexWorkspacePrompt({ id: 'request', method: 'mcpServer/elicitation/request',
      params: { threadId, mode: 'form', requestedSchema: {
        required: ['count'], properties: { count: { type: 'integer', minimum: 1 }, enabled: { type: 'boolean' } }
      } }
    })
    assert.ok(request)
    assert.throws(() => request.answer({ id: request.prompt.id, decision: 'accept', answers: { count: '0' } }), /范围/)
    assert.deepEqual(request.answer({ id: request.prompt.id, decision: 'accept', answers: { count: '2', enabled: 'false', extra: 'ignored' } }), {
      action: 'accept', content: { count: 2, enabled: false }, _meta: null
    })
    assert.deepEqual(request.answer({ id: request.prompt.id, decision: 'decline', answers: {} }), { action: 'decline', content: null, _meta: null })
  })
})
