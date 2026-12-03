import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import WebSocket from 'ws'
import { MobileAccessService } from './mobile-access.js'
import { createMobileDataHandler, mobileDigest } from './mobile-access-data.js'
import { parseGitWorkingTreeSummary } from './git-workspace.js'
import { readMobileGitBranches, readMobileGitHistory } from './mobile-git-graph.js'
import { TaskWorkspaceService } from './task-workspace.js'
import { mobileGitPageSize } from '../shared/mobile-access.js'
import type { MobileProject, MobileTaskDetail } from '../shared/mobile-access.js'

const secret = 'a'.repeat(64)
const phoneToken = 'b'.repeat(64)

test('mobile access through the relay enforces pairing, shared writes, conflicts and revocation', async t => {
  const { createMobileRelay } = await import(pathToFileURL(resolve('relay/server.mjs')).href)
  const relay = createMobileRelay({ secret })
  relay.server.listen(0, '127.0.0.1')
  await once(relay.server, 'listening')
  t.after(() => relay.close())
  const endpoint = 'http://127.0.0.1:' + relay.server.address().port
  const socketUrl = endpoint.replace('http:', 'ws:') + '/v1/desktop'
  const db = new Database(':memory:')
  t.after(() => db.close())
  const repositoryPath = await mkdtemp(join(tmpdir(), 'forgedesk-mobile-history-'))
  t.after(() => rm(repositoryPath, { recursive: true, force: true }))
  const git = (args: string[], input?: string) => execFileSync('git', ['-C', repositoryPath, ...args], {
    encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, LC_ALL: 'C', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' }
  })
  git(['init', '--quiet', '--initial-branch=main'])
  function commit(ref: string, message: string, mark: number, parents = '') {
    return `commit refs/heads/${ref}\nmark :${mark}\ncommitter Fixture <test@example.invalid> ${1_700_000_000 + mark} +0000\ndata ${Buffer.byteLength(message)}\n${message}\n${parents}\n`
  }
  git(['fast-import', '--quiet'], [
    ...Array.from({ length: 52 }, (_, index) => commit('main', '提交 ' + index, index + 1)),
    commit('feature/工作', 'Branch tip', 53, 'from :20\n'),
    commit('main', 'Merge work', 54, 'from :52\nmerge :53\n'),
    'reset refs/remotes/origin/preview\nfrom :53\n'
  ].join(''))
  const readGit = async (args: string[], input?: string) => git(args, input)
  db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT, description TEXT, owner TEXT, workspacePath TEXT);
    INSERT INTO projects VALUES ('p', 'Desktop project', 'Original', 'Owner', '/secret/local/path');
  `)
  const projects = () => db.prepare('SELECT * FROM projects').all() as (Omit<MobileProject, 'version' | 'archived'> & { workspacePath: string })[]
  const tasks = new TaskWorkspaceService(db, undefined, undefined, projects)
  let published = 0
  let gitReads = 0
  let now = Date.now()
  let desktopSocket: WebSocket | undefined
  const desktop = new MobileAccessService({
    database: () => db,
    status: () => ({ computerName: 'Test desktop', taskWorkspaceReady: tasks.ready() }),
    readData: createMobileDataHandler({
      db: () => db, projects, tasks: () => tasks,
      repositories: () => Array.from({ length: mobileGitPageSize + 1 }, (_, index) => ({
        name: 'Repo ' + index, localPath: '/secret/local/path/' + index
      })),
      readGitStatus: async path => {
        gitReads++
        if (!path.endsWith('/0')) throw new Error('Cannot read ' + path)
        return {
          ...parseGitWorkingTreeSummary(
            '## topic...origin/topic [ahead 2, behind 1]\0R  new\nname\0old\0?? private.txt\0'
          ),
          privatePath: path
        }
      },
      readGitBranches: () => readMobileGitBranches(readGit),
      readGitHistory: (_path, query) => readMobileGitHistory(readGit, query),
      updateProject: ({ id, name, description, owner }) => {
        db.prepare('UPDATE projects SET name = COALESCE(?, name), description = COALESCE(?, description), owner = COALESCE(?, owner) WHERE id = ?')
          .run(name ?? null, description ?? null, owner ?? null, id)
      },
      publishProjects: () => { published++ }
    }),
    now: () => now,
    secretCodec: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from('encrypted:' + value), decryptString: value => value.toString().slice(10) },
    connect: (_url, key) => {
      desktopSocket = new WebSocket(socketUrl, { headers: { Authorization: 'Bearer ' + key } })
      return desktopSocket
    }
  })
  t.after(() => desktop.setAvailable(false))

  async function call(path: string, { method = 'GET', token = phoneToken, body }: { method?: string; token?: string; body?: object } = {}) {
    const response = await fetch(endpoint + '/v1' + path, {
      method, headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {})
      }, body: body ? JSON.stringify(body) : undefined
    })
    return { status: response.status, body: await response.json() }
  }

  async function waitForConnection() {
    for (let i = 0; i < 120 && desktop.state().connection !== 'online'; i++) await sleep(25)
    assert.equal(desktop.state().connection, 'online')
  }

  await t.test('app availability gates the relay and the desktop secret is required', async () => {
    assert.equal((await call('/status')).status, 503)
    assert.equal(desktop.state().connection, 'disabled')
    assert.throws(() => desktop.save({ enabled: true, relayUrl: 'http://example.test', secret }))
    desktop.save({ enabled: true, relayUrl: 'https://relay.example.test', secret })
    assert.equal(desktop.state().connection, 'waiting')
    assert.equal(JSON.stringify(desktop.state()).includes(secret), false)
    const unauthorized = new WebSocket(socketUrl, { headers: { Authorization: 'Bearer ' + phoneToken } })
    const [error] = await once(unauthorized, 'error')
    assert.match(error.message, /401/)
    desktop.setAvailable(true)
    await waitForConnection()
    assert.equal((await call('/projects')).status, 401)
    assert.equal((await call('/projects/p?git=1')).status, 401)
    assert.equal(gitReads, 0)
    assert.equal((await call('/terminal', { method: 'POST', body: { command: 'denied' } })).status, 404)
  })

  await t.test('pairing codes expire and can only be used once with desktop approval', async () => {
    const invitation = await desktop.invite()
    assert.match(invitation.invitation?.qr ?? '', /^data:image\/png;base64,/)
    const expiredCode = desktop['invitation']?.code
    now += 300_001
    const pair = (code?: string) => call('/pair', { method: 'POST', token: '', body: { code, name: 'Test phone', tokenHash: mobileDigest(phoneToken) } })
    assert.equal((await pair(expiredCode)).status, 403)
    await desktop.invite()
    const code = desktop['invitation']?.code
    assert.equal((await pair(code)).status, 202)
    assert.equal((await pair(code)).status, 403)
    assert.equal((await call('/pairing')).body.state, 'pending')
    assert.equal((await call('/projects')).status, 401)
    const pending = desktop.state().pending!
    desktop.resolvePairing({ id: pending.id, accept: true })
    assert.equal((await call('/pairing')).body.state, 'paired')
    assert.equal((await call('/status')).body.taskWorkspaceReady, false)
    assert.equal((await call('/tasks')).body.code, 'tasks_not_ready')
    assert.equal(tasks.ready(), false)
    tasks.initialize('/fixture/backup')
  })

  await t.test('Git status is paired, paginated, read-only, and omits paths and filenames', async () => {
    assert.equal((await call('/projects/missing?git=1')).status, 404)
    assert.equal((await call('/projects/p?git=1&offset=-1')).status, 400)
    assert.equal(gitReads, 0)
    const first = await call('/projects/p?git=1')
    assert.equal(first.status, 200)
    assert.equal(first.body.repositories.items.length, mobileGitPageSize)
    const firstRepository = first.body.repositories.items[0]
    assert.match(firstRepository.graphId, /^[a-f\d]{64}$/)
    assert.deepEqual(firstRepository.status, { branch: 'topic', changed: 2, ahead: 2, behind: 1 })
    assert.equal(first.body.repositories.items[1].status, null)
    assert.equal(first.body.repositories.nextOffset, mobileGitPageSize)
    assert.doesNotMatch(JSON.stringify(first.body), /\/secret\/|private\.txt/)
    const next = await call('/projects/p?git=1&offset=' + first.body.repositories.nextOffset)
    assert.equal(next.body.repositories.nextOffset, null)
    assert.deepEqual(next.body.repositories.items.map(({ name, status }: { name: string; status: null }) => ({ name, status })),
      [{ name: 'Repo 12', status: null }])
    assert.equal((await call('/projects/p?git=1', { method: 'PATCH', body: { git: true } })).status, 400)
    assert.equal(gitReads, mobileGitPageSize + 1)
  })

  await t.test('Git graph preserves merge parents and labels, supports branches and pages, and rejects stale revisions', async () => {
    const repositoryId = mobileDigest(JSON.stringify(['p', '/secret/local/path/0']))
    const graph = '/projects/p?git=graph&repo=' + repositoryId
    assert.equal((await call(graph, { token: 'c'.repeat(64) })).status, 401)
    assert.equal((await call('/projects/p?git=graph&repo=' + 'c'.repeat(64))).status, 404)
    assert.equal((await call(graph + '&ref=--all')).status, 400)
    const branches = await call('/projects/p?git=branches&repo=' + repositoryId)
    assert.deepEqual(branches.body.branches.items, [
      { ref: 'refs/heads/feature/工作', name: 'feature/工作', kind: 'local', current: false },
      { ref: 'refs/heads/main', name: 'main', kind: 'local', current: true },
      { ref: 'refs/remotes/origin/preview', name: 'origin/preview', kind: 'remote', current: false }
    ])
    const first = await call(graph)
    assert.equal(first.status, 200)
    assert.equal(first.body.commits.items.length, 50)
    const merge = first.body.commits.items[0]
    assert.equal(merge.message, 'Merge work')
    assert.equal(merge.parentHashes.length, 2)
    assert.deepEqual(merge.refs, [{ name: 'HEAD', kind: 'head' }, { name: 'main', kind: 'local' }])
    const next = graph + '&offset=50&revision=' + first.body.revision
    const older = await call(next)
    assert.equal(older.body.commits.items.length, 4)
    assert.equal(older.body.commits.nextOffset, null)
    const remote = await call(graph + '&ref=refs/remotes/origin/preview')
    assert.equal(remote.body.commits.items[0].hash, merge.parentHashes[1])
    assert.equal(remote.body.commits.items[0].message, 'Branch tip')
    assert.doesNotMatch(JSON.stringify(first.body), /test@example\.invalid|\/secret\//)
    git(['update-ref', 'refs/heads/another', 'HEAD'])
    assert.equal((await call(next)).body.code, 'git_history_changed')
  })

  await t.test('project patches reject hidden fields and are versioned and idempotent', async () => {
    const result = await call('/projects/p')
    const original: MobileProject = result.body
    assert.equal(original.description, 'Original')
    assert.equal(JSON.stringify(original).includes('/secret'), false)
    assert.deepEqual((await call('/projects?summary=1')).body.items, [{ id: 'p', name: 'Desktop project', archived: false }])
    const operation = { requestId: randomUUID(), expectedVersion: original.version, patch: { name: 'From mobile' } }
    const write = (body: object) => call('/projects/p', { method: 'PATCH', body })
    assert.equal((await write({ ...operation, patch: { workspacePath: '/outside' } })).status, 400)
    assert.equal((await write(operation)).status, 200)
    assert.equal((await write(operation)).status, 200)
    assert.equal(published, 1)
    assert.equal(projects()[0].name, 'From mobile')
    assert.equal(projects()[0].workspacePath, '/secret/local/path')
    assert.equal((await write({ ...operation, requestId: randomUUID() })).body.code, 'conflict')
  })

  let task: MobileTaskDetail
  await t.test('task creation retries do not duplicate data, and desktop changes reach mobile', async () => {
    const body = { requestId: randomUUID(), patch: { title: 'From phone', priority: 'high', projectIds: ['p'], dueDate: '2026-12-01T18:00:00.000Z' } }
    const first = await call('/tasks', { method: 'POST', body })
    assert.equal(first.status, 200)
    const second = await call('/tasks', { method: 'POST', body })
    assert.equal(second.body.entityId, first.body.entityId)
    assert.equal(tasks.snapshot().tasks.length, 1)
    task = (await call('/tasks/' + first.body.entityId)).body
    assert.equal(task.dueDate, body.patch.dueDate)
    assert.equal((await call('/tasks?projectId=p&status=open&q=phone')).body.items.length, 1)
    tasks.command({
      type: 'save-task', commandId: randomUUID(), expectedVersion: task.rowVersion,
      input: { id: task.id, title: 'From desktop', description: '<p>Text &amp; details</p><script>blocked()</script>' }
    })
    const stale = await call('/tasks/' + task.id, {
      method: 'PATCH', body: { requestId: randomUUID(), expectedVersion: task.rowVersion, patch: { priority: 'low' } }
    })
    assert.equal(stale.body.code, 'conflict')
    task = (await call('/tasks/' + task.id)).body
    assert.equal(task.title, 'From desktop')
    assert.equal(task.description, 'Text & details')
  })

  await t.test('completion preserves desktop recurrence and rejects unconfirmed completion with unfinished children', async () => {
    tasks.command({
      type: 'save-task', commandId: randomUUID(), expectedVersion: task.rowVersion,
      input: { id: task.id, dueDate: '2026-01-01', recurrence: { unit: 'day', interval: 1, anchor: '2026-01-01', timezone: task.timezone } }
    })
    tasks.command({ type: 'save-task', commandId: randomUUID(), input: { title: 'Child', parentId: task.id } })
    task = (await call('/tasks/' + task.id)).body
    assert.equal(task.incompleteChildren, 1)
    const completion = { requestId: randomUUID(), expectedVersion: task.rowVersion, patch: { done: true } }
    const write = (body: object) => call('/tasks/' + task.id, { method: 'PATCH', body })
    assert.equal((await write(completion)).body.code, 'incomplete_children')
    const confirmed = { ...completion, confirmIncompleteChildren: true }
    assert.equal((await write(confirmed)).status, 200)
    assert.equal((await write(confirmed)).status, 200)
    assert.equal(tasks.snapshot().tasks.filter(item => item.previousId === task.id).length, 1)
    assert.equal(tasks.snapshot().tasks.find(item => item.parentId === task.id)?.done, false)
    assert.equal((await call('/tasks?status=done')).body.items.length, 1)
  })

  await t.test('a dropped transport reconnects without re-pairing or changing app availability', async () => {
    assert.ok(desktopSocket)
    const closed = once(desktopSocket, 'close')
    desktopSocket.terminate()
    await closed
    assert.equal(desktop.state().connection, 'disconnected')
    await waitForConnection()
    assert.equal((await call('/status')).status, 200)
  })

  await t.test('suspend and resume preserve pairing, revocation blocks subsequent operations', async () => {
    desktop.setAvailable(false)
    for (let i = 0; i < 30 && (await call('/status')).status !== 503; i++) await sleep(10)
    assert.equal((await call('/status')).status, 503)
    desktop.setAvailable(true)
    await waitForConnection()
    assert.equal((await call('/status')).status, 200)
    desktop.revoke(desktop.state().devices[0].id)
    assert.equal((await call('/status')).status, 401)
    assert.equal((await call('/tasks', { method: 'POST', body: { requestId: randomUUID(), patch: { title: 'Denied' } } })).status, 401)
  })
})
