import assert from 'node:assert/strict'
import test from 'node:test'
import type { TaskWorkspaceSnapshot, WorkspaceTask } from '../../shared/task-workspace.js'
import type { MonitorCache } from './work-monitor-model.js'
import { buildWorkAssistantContext, matchesWorkAssistantScope } from './work-assistant-context.js'

const now = new Date(2026, 11, 29, 12)
const projects = [{ id: 'internal-a', name: '甲' }, { id: 'internal-b', name: '乙' }]
function task(id: string, patch: Partial<WorkspaceTask> = {}): WorkspaceTask {
  return {
    id, title: id, priority: 'medium', starred: false, done: false, order: 0, timezone: 'Asia/Shanghai',
    dueDate: null, startDate: null, dependencyIds: [], projectIds: ['internal-a'], values: {},
    description: 'private-description', ...patch
  } as WorkspaceTask
}
function workspace(...tasks: WorkspaceTask[]) {
  return { tasks, fields: [
    { id: 'work', title: '工作项目', type: 'single', options: [{ id: 'w', label: '教育合作' }] }
  ] } as TaskWorkspaceSnapshot
}

test('prioritizes work by dates, inherited dependencies and business group, keeping real IDs local', () => {
  const snapshot = workspace(
    task('parent', { dependencyIds: ['approval'] }), task('approval', { priority: 'high' }),
    task('private-id', { parentId: 'parent', title: '确认分工', dueDate: '2026-12-01T16:00:00Z', values: { work: 'w', extra: 'private-field' } }),
    task('planned', { startDate: '2027-01-01' })
  )
  const { context, taskIds, projectIds } = buildWorkAssistantContext({ snapshot, projects, now })
  assert.deepEqual(context.tasks.map(t => t.status), ['blocked', 'ready', 'planned'])
  const first = context.tasks[0]
  assert.equal(first.parent, 'parent')
  assert.equal(first.due, '2026-12-02')
  assert.equal(first.overdue, true)
  assert.deepEqual(first.blockers, ['approval'])
  assert.deepEqual(first.projects, ['教育合作', '甲'])
  assert.equal(taskIds[first.ref], 'private-id')
  assert.equal(projectIds[context.projects[0].ref], 'internal-a')
  assert.deepEqual(context.projects[0], { name: '甲', ref: 'P1', open: 4, blocked: 2, overdue: 1, completed: 0 })
  assert.doesNotMatch(JSON.stringify(context), /private-|internal-/)
})

test('projects do not disclose cross-project dependencies, multi-project links or unrelated completions', () => {
  const other = ['internal-b']
  const snapshot = workspace(
    task('outside', { projectIds: other }),
    task('outside done', { projectIds: other, done: true, completedAt: now.toISOString() }),
    task('ready', { projectIds: ['internal-a', ...other], dependencyIds: ['outside done'] }),
    task('waiting', { dependencyIds: ['outside'] })
  )
  const { context } = buildWorkAssistantContext({ snapshot, projects, projectFilter: 'internal-a', now })
  assert.equal(context.scope, '甲')
  assert.equal(context.blockedCount, 1)
  assert.equal(context.tasks.find(t => t.title === 'ready')?.status, 'ready')
  assert.deepEqual(context.tasks.find(t => t.title === 'waiting')?.blockers, ['其他前置任务'])
  assert.doesNotMatch(JSON.stringify(context), /乙|outside/)
})

test('business scope includes only matching tasks and their linked projects, and fails closed for deleted options', () => {
  const snapshot = workspace(
    task('linked', { values: { work: 'w' } }),
    task('standalone', { values: { work: 'w' }, projectIds: [] }),
    task('unrelated', { projectIds: ['internal-a'] }),
    task('deleted', { values: { work: 'deleted' }, projectIds: ['internal-b'] })
  )
  const cache: MonitorCache = {
    error: '',
    targets: projects.map(({ id }) => ({
      binding: { id, hostId: id, projectId: id, sourceId: id, composeProject: id, environment: 'prod' }, latest: null
    })),
    servers: projects.map(({ id, name }) => ({
      host: { name, id, host: 'private-host', port: 22 }, snapshot: { sample: null, error: null }
    }))
  }
  const input = { snapshot, projects, cache, now }
  const { context } = buildWorkAssistantContext({ ...input, projectFilter: 'work:w' })
  assert.equal(context.scope, '教育合作')
  assert.deepEqual(context.tasks.map(t => t.title), ['linked', 'standalone'])
  assert.deepEqual(context.projects.map(p => [p.name, p.open]), [['甲', 1]])
  assert.deepEqual(context.deployments.map(d => d.project), ['甲'])
  assert.deepEqual(context.servers.map(s => s.name), ['甲'])
  assert.deepEqual(snapshot.tasks.filter(t => matchesWorkAssistantScope(t, snapshot, 'work:w')).map(t => t.id), ['linked', 'standalone'])
  assert.equal(matchesWorkAssistantScope(snapshot.tasks[3], snapshot, 'work:deleted'), false)
  for (const filter of ['work:deleted', 'work:']) {
    const empty = buildWorkAssistantContext({ ...input, projectFilter: filter }).context
    assert.deepEqual([empty.tasks, empty.projects, empty.deployments, empty.servers], [[], [], [], []])
  }
})

test('reports only the local last seven days, keeps all-time project progress and limits context size', () => {
  const completed = (day: number) => task('done ' + day, { done: true, completedAt: new Date(2026, 11, day).toISOString() })
  const snapshot = workspace(...Array.from({ length: 45 }, (_, i) => task(String(i))),
    completed(22), completed(23), completed(29), task('urgent', { priority: 'high', title: 'x'.repeat(150) }))
  const { context, taskIds } = buildWorkAssistantContext({ snapshot, projects, now })
  assert.equal(context.today, '2026-12-29')
  assert.deepEqual(context.completed.map(t => t.date), ['2026-12-29', '2026-12-23'])
  assert.equal(context.projects[0].completed, 3)
  assert.equal(context.openCount, 46)
  assert.equal(context.tasks.length, 40)
  assert.equal(context.tasks[0].title.length, 120)
  assert.equal(taskIds.T1, 'urgent')
  assert.equal(context.monitorAvailable, false)
})

test('preserves partial cache results and hides failed or stale metrics, host addresses and raw errors', () => {
  const cache: MonitorCache = {
    error: 'private-error',
    targets: [{ binding: { id: 'binding', hostId: 'fresh', sourceId: 'source', projectId: 'internal-a', composeProject: 'private-path', environment: 'prod' }, latest: null }],
    servers: ['stale', 'failed', 'fresh', 'missing'].map(id => ({
      host: { name: id, id, host: 'private-host', port: 22 },
      snapshot: {
        error: id === 'failed' ? 'private-error' : null,
        sample: id === 'missing' ? null : {
          at: new Date(now.getTime() - (id === 'stale' ? 180_001 : 0)).toISOString(),
          hostname: 'private-host', cpuCount: 4, cpuPercent: 0, uptimeSeconds: 1000,
          memoryUsedBytes: 1, memoryTotalBytes: 2, rootUsedBytes: 0, rootTotalBytes: 0
        }
      }
    }))
  }
  const { context } = buildWorkAssistantContext({ snapshot: null, projects, cache, now })
  assert.equal(context.tasksAvailable, false)
  assert.equal(context.monitorAvailable, false)
  assert.equal(context.deployments[0].missing, 1)
  for (const server of context.servers) {
    assert.equal(server.state, server.name)
    assert.equal(server.cpu, server.state === 'fresh' ? 0 : null)
    assert.equal(server.memory, server.state === 'fresh' ? 50 : null)
    assert.equal(server.disk, null)
  }
  assert.doesNotMatch(JSON.stringify(context), /private-/)
  const scoped = buildWorkAssistantContext({ snapshot: null, projects, cache, now, projectFilter: 'internal-a' })
  assert.deepEqual(scoped.context.servers.map(s => s.name), ['fresh'])
  assert.deepEqual(buildWorkAssistantContext({ snapshot: null, projects, cache, now, projectFilter: 'internal-b' }).context.deployments, [])
})
