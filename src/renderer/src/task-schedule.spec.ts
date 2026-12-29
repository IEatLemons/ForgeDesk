import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { WorkspaceTask } from '../../shared/task-workspace.js'
import { buildTaskSchedule, type TaskScheduleOptions } from './task-schedule.js'

function task(id: string, patch: Partial<WorkspaceTask> = {}): WorkspaceTask {
  return {
    id, title: id, ownerId: 'self', priority: 'medium', order: 0, startDate: null, dueDate: null, done: false,
    recurrence: null, timezone: 'Asia/Shanghai', parentId: null, dependencyIds: [], ...patch
  } as WorkspaceTask
}

const options = { startDay: '2026-12-29', dailyLimit: 2, timezone: 'Asia/Shanghai', now: new Date('2026-12-29T06:00:00Z') }
function plan(all: WorkspaceTask[], targets = all, overrides: Partial<TaskScheduleOptions> = {}) {
  return buildTaskSchedule(all, targets, { ...options, ...overrides })
}

describe('task schedule', () => {
  it('reserves priority slots in manual order and summarizes parents without consuming extra slots', () => {
    const tasks = [
      task('family', { priority: 'high' }), task('later', { priority: 'low' }),
      task('b', { priority: 'high', order: 2 }), task('a', { priority: 'high', parentId: 'family', order: 1 }),
      task('group'), task('c', { parentId: 'group', order: 3 }), task('d', { parentId: 'group', order: 4 }),
      task('e', { parentId: 'group', order: 5 }), task('f', { order: 6 })
    ]
    const before = structuredClone(tasks)
    const { changes, skipped } = plan(tasks, [...tasks, tasks[0]])
    assert.deepEqual(skipped, [])
    assert.deepEqual(tasks, before)
    const leaves = changes.filter(change => !change.summary)
    assert.ok(leaves.every(change => change.startDate === change.dueDate))
    assert.deepEqual(leaves.map(change => [change.task.id, change.startDate]), [
      ['a', '2026-12-29'], ['b', '2026-12-29'], ['c', '2026-12-30'], ['d', '2026-12-30'],
      ['e', '2026-12-31'], ['f', '2026-12-31'], ['later', '2027-01-04']
    ])
    assert.deepEqual(changes.filter(change => change.summary).map(c => [c.task.id, c.startDate, c.dueDate]), [
      ['family', '2026-12-29', '2026-12-29'], ['group', '2026-12-30', '2026-12-31']
    ])
  })

  it('uses the local calendar, accounts for existing daily capacity by owner and protects existing dates', () => {
    const tasks = [
      task('busy', { startDate: '2026-12-29T17:30:00Z', dueDate: '2026-12-31' }),
      task('owner'), task('other', { ownerId: 'someone' }), task('done', { done: true }),
      task('fixed', { dueDate: '2027-01-04' }),
      task('repeat', { recurrence: { unit: 'day', interval: 1, anchor: '2026-12-29', timezone: 'UTC' } })
    ]
    const { changes, skipped } = plan(tasks, tasks, { dailyLimit: 1, now: new Date('2026-12-29T16:30:00Z') })
    assert.deepEqual(changes.map(c => [c.task.id, c.startDate]), [['owner', '2027-01-05'], ['other', '2026-12-30']])
    assert.deepEqual(skipped.map(c => c.task.id), ['busy', 'done', 'fixed', 'repeat'])
  })

  it('schedules children after inherited prerequisites, and subsequent tasks after the group', () => {
    const tasks = [
      task('after', { priority: 'high', dependencyIds: ['group'] }),
      task('group', { dependencyIds: ['prep'] }),
      task('item', { parentId: 'group' }),
      task('prep', { priority: 'low', dependencyIds: ['finished'] }),
      task('finished', { done: true })
    ]
    const { changes } = plan(tasks)
    assert.deepEqual(changes.map(c => [c.task.id, c.dueDate]), [
      ['prep', '2026-12-29'], ['item', '2026-12-30'], ['group', '2026-12-30'], ['after', '2026-12-31']
    ])
  })

  it('does not assign out-of-scope work or assume missing deadlines', () => {
    const tasks = [
      task('parent'), task('fixed', { startDate: '2026-12-30', parentId: 'parent' }),
      task('blocked', { dependencyIds: ['fixed'] }), task('unknown', { dependencyIds: ['missing'] }),
      task('ready', { dependencyIds: ['external'] }), task('external', { dueDate: '2026-12-30' })
    ]
    const { changes, skipped } = plan(tasks, [tasks[0], tasks[2], tasks[3], tasks[4]])
    assert.deepEqual(changes.map(c => [c.task.id, c.dueDate]), [['ready', '2026-12-31']])
    assert.deepEqual(skipped.map(c => c.task.id), ['parent', 'blocked', 'unknown'])
    assert.match(skipped[1].reason, /前置任务/)
  })

  it('preserves a fixed parent window, detects cycles and bounds the scheduling horizon', () => {
    const tasks = [
      task('group', { startDate: '2026-12-30', dueDate: '2026-12-30' }),
      task('first', { parentId: 'group' }), task('second', { parentId: 'group' }),
      task('a', { dependencyIds: ['b'] }), task('b', { dependencyIds: ['a'] }),
      task('late', { dependencyIds: ['external'] }), task('external', { dueDate: '2030-01-01' })
    ]
    const { changes, skipped } = plan(tasks, tasks, { dailyLimit: 1 })
    assert.deepEqual(changes.map(c => [c.task.id, c.dueDate]), [['first', '2026-12-30']])
    assert.equal(skipped.length, 6)
    assert.equal(skipped.filter(s => s.reason.includes('循环')).length, 2)
  })

  it('rejects invalid options without generating changes', () => {
    for (const overrides of [{ dailyLimit: 0 }, { dailyLimit: 6 }, { startDay: '2026-02-29' }]) {
      const { changes, skipped } = plan([task('one')], undefined, overrides)
      assert.equal(changes.length, 0)
      assert.equal(skipped.length, 1)
    }
  })
})
