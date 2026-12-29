import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildAiDashboard } from './ai-dashboard-model.js'
import type { CodexProjectMonitorItem, CodexProjectMonitorSnapshot, CodexSessionSummary, CodexTaskMonitorSummary, CodexUncommittedAlert } from './data'

const earlier = '2026-02-01T08:00:00Z'
const later = '2026-02-01T11:00:00Z'

function directory(cwd: string, overrides: Partial<CodexProjectMonitorItem> = {}): CodexProjectMonitorItem {
  return {
    key: cwd, cwd, forgeProjectId: null, forgeProjectName: '', groupId: null, groupName: '', linkSource: 'unlinked',
    sessionCount: 0, runningCount: 0, completedCount: 0, failedCount: 0, sessions: [], tasks: [], worktrees: [],
    regularSessionIds: [], regularTaskIds: [], status: 'clean', openAlert: null,
    git: { cwd, repositoryRoot: cwd, branch: 'main', additions: 0, deletions: 0, filesChanged: 0, hasChanges: false, repositoryAvailable: true, checkedAt: later },
    ...overrides
  }
}

function alert(item: CodexProjectMonitorItem, id: string, detectedAt: string): CodexUncommittedAlert {
  return {
    id, detectedAt, providerId: item.providerId, codexKey: item.key, cwd: item.cwd, projectId: item.forgeProjectId,
    projectName: '', sourceType: item.providerId === 'cursor' ? 'cursor-agent' : 'session', sourceId: id,
    completionMarker: '', completedAt: earlier, branch: 'main', additions: 3, deletions: 1, filesChanged: 1,
    status: 'open', resolvedAt: null, notifiedAt: null
  }
}

function snapshot(projects: CodexProjectMonitorItem[], cursor: CodexProjectMonitorItem[], alerts: CodexUncommittedAlert[] = []): CodexProjectMonitorSnapshot {
  const info = { available: true, checkedAt: later, error: '', source: '', running: 99, uncommitted: 99, unlinked: 0, completed: 0, failed: 0 }
  return {
    ...info, projects, groups: [], alerts, sessions: projects.flatMap(item => item.sessions),
    cursor: { ...info, projects: cursor, alerts: alerts.filter(item => item.providerId === 'cursor') }
  }
}

describe('AI workbench dashboard', () => {
  it('orders active sessions and assistant tasks, then lists one count per active Cursor directory', () => {
    const session: CodexSessionSummary = {
      id: 'run', cwd: '/app', projectKey: '/app', projectName: '', title: '排查问题', status: 'running', archived: false,
      filePath: '', preview: '', lastEvent: '', pinned: false, createdAt: earlier, updatedAt: earlier
    }
    const task: CodexTaskMonitorSummary = {
      id: 'run', cwd: '/app', projectId: 'app', title: '补充测试', status: 'running', branch: '', additions: 0, deletions: 0,
      filesChanged: 0, errorMessage: '', createdAt: earlier, updatedAt: later, finishedAt: ''
    }
    const app = directory('/app', {
      forgeProjectId: 'app', forgeProjectName: '应用',
      sessions: [session, { ...session, id: 'archived', archived: true }, { ...session, id: 'done', status: 'completed' }],
      tasks: [task, { ...task, id: 'old', status: 'succeeded' }, { ...task, id: 'waiting', status: 'idle' }]
    })
    const cursor = directory('C:\\Users\\dev\\tools\\', { providerId: 'cursor', runningCount: 3 })
    const model = buildAiDashboard(snapshot([app], [cursor, directory('/idle', { providerId: 'cursor' })]), [])
    assert.equal(model.codexCount, 1)
    assert.equal(model.cursorCount, 2)
    assert.deepEqual(model.running.map(run => [run.source, run.title, run.count, run.updatedAt]), [
      ['task', '补充测试', 1, later], ['session', '排查问题', 1, earlier], ['cursor', 'tools', 3, '']
    ])
    assert.equal(model.running[0].project, '应用')
    assert.equal(model.running[0].projectId, 'app')
    assert.equal(model.running[2].id, cursor.key)
    assert.equal(new Set(model.running.map(run => run.key)).size, 3)
  })

  it('shows the newest open change per provider and directory, without modifying the merged alert list', () => {
    const app = directory('/dev/tools/', { forgeProjectName: '工作台' })
    const cursor = directory(app.cwd, { providerId: 'cursor' })
    const source = snapshot([app], [cursor], [
      alert(app, 'old', earlier), alert(cursor, 'cursor', earlier), alert(app, 'new', later),
      { ...alert(app, 'resolved', later), status: 'resolved', resolvedAt: later }
    ])
    assert.deepEqual(buildAiDashboard(source, []).changes.map(({ alert, project }) => [alert.id, project]), [
      ['new', '工作台'], ['cursor', 'tools']
    ])
    assert.equal(source.alerts[0].id, 'old')
    const resolved = { ...source, cursor: undefined, alerts: [source.alerts[3]] }
    assert.deepEqual(buildAiDashboard(resolved, []).changes, [])
  })

  it('filters directories, activity and alerts by project, hiding archived bindings by default', () => {
    const active = directory('/active', { forgeProjectId: 'app' })
    const archived = directory('/archived', { providerId: 'cursor', forgeProjectId: 'old', runningCount: 2 })
    const other = directory('/other', { providerId: 'cursor', runningCount: 1 })
    const projects = [{ id: 'app' }, { id: 'old', archivedAt: earlier }]
    const source = snapshot([active], [archived, other], [active, archived, other].map(item => alert(item, item.key, later)))
    const all = buildAiDashboard(source, projects)
    assert.equal(all.cursorCount, 1)
    assert.deepEqual(all.running.map(run => run.project), ['other'])
    assert.deepEqual(all.changes.map(change => change.project), ['active', 'other'])
    const filtered = buildAiDashboard(source, projects, 'app')
    assert.equal(filtered.codexCount, 1)
    assert.equal(filtered.cursorCount, 0)
    assert.deepEqual(filtered.running, [])
    assert.deepEqual(filtered.changes.map(change => change.project), ['active'])
    assert.deepEqual(buildAiDashboard(source, projects, 'old'), { running: [], changes: [], codexCount: 0, cursorCount: 0 })
  })
})
