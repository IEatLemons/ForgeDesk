import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { WorkspaceTask } from '../../shared/task-workspace'
import { buildWorkOverview, type WorkItem } from './work-overview-model.js'

const now = new Date('2026-12-31T16:30:00Z')
function task(id: string, patch: Partial<WorkspaceTask> = {}): WorkspaceTask {
  return { id, title: id, parentId: null, done: false, starred: false, order: 0, priority: 'medium', dependencyIds: [], startDate: null, dueDate: null, timezone: 'Asia/Shanghai', ...patch } as WorkspaceTask
}
const ids = (items: WorkItem[]) => items.map(item => item.task.id)

describe('work overview', () => {
  it('surfaces high priority actions without dates, keeping open parents as context', () => {
    const items = [
      task('group', { priority: 'high' }), task('second', { priority: 'high', order: 2 }),
      task('first', { priority: 'high', order: 1, parentId: 'group' }),
      task('low', { priority: 'low' }), task('other', { ownerId: 'other' }),
      task('finished', { done: true, starred: true, dueDate: '2026-12-01' })
    ]
    const { focus, later, waiting, activeCount } = buildWorkOverview(items, now)
    assert.deepEqual(ids(focus), ['first', 'second'])
    assert.equal(focus[0].parent, items[0])
    assert.deepEqual(ids(later), ['other', 'low'])
    assert.deepEqual(waiting, [])
    assert.equal(activeCount, 5)
  })

  it('orders deadlines by urgency in the task timezone and keeps focus overflow visible', () => {
    const items = [
      task('high', { priority: 'high' }), task('star', { starred: true }),
      task('later', { dueDate: '2027-01-05' }), task('soon', { dueDate: '2027-01-04' }),
      task('today', { dueDate: '2026-12-31', timezone: 'America/Los_Angeles' }),
      task('late', { dueDate: '2026-12-31' }), task('elapsed', { dueDate: '2026-12-31T16:29:00Z' })
    ]
    const { focus, later } = buildWorkOverview(items, now)
    assert.deepEqual(ids(focus), ['late', 'elapsed', 'today', 'soon', 'star'])
    assert.ok(focus[1].overdue && !focus[1].dueToday)
    assert.ok(focus[2].dueToday && !focus[2].dueSoon)
    assert.ok(focus[3].dueSoon)
    assert.deepEqual(ids(later), ['high', 'later'])
  })

  it('separates blocked and future tasks even with no actionable work', () => {
    const items = [
      task('group', { dependencyIds: ['missing', 'done'] }), task('done', { done: true }),
      task('blocked', { parentId: 'group', priority: 'high' }),
      task('scheduled', { startDate: '2027-01-01', timezone: 'America/Los_Angeles' })
    ]
    const { focus, waiting } = buildWorkOverview(items, now)
    assert.deepEqual(focus, [])
    assert.deepEqual(ids(waiting), ['blocked', 'scheduled'])
    assert.deepEqual(waiting[0].blockers, ['missing'])
    assert.equal(waiting[1].upcomingStart, true)
  })

  it('preserves a parent deadline while hiding completed context and allowing parent closeout', () => {
    const items = [
      task('due', { dueDate: '2027-01-01' }), task('action', { parentId: 'due' }),
      task('finished-parent', { done: true }), task('orphan', { parentId: 'finished-parent' }),
      task('closeout'), task('completed-child', { done: true, parentId: 'closeout' })
    ]
    const { focus, later } = buildWorkOverview(items, now)
    assert.deepEqual(ids(focus), ['due'])
    assert.equal(focus[0].childCount, 1)
    assert.deepEqual(ids(later), ['action', 'orphan', 'closeout'])
    assert.equal(later[1].parent, undefined)
    assert.equal(later[2].childCount, 0)
  })

  it('keeps an exact schedule rollup as context while counting it and honoring explicit signals', () => {
    const group = task('group', { startDate: '2027-01-01', dueDate: '2027-01-02' })
    const children = [
      task('tomorrow', { startDate: '2027-01-02', dueDate: '2027-01-02', parentId: group.id }),
      task('action', { startDate: '2027-01-01', dueDate: '2027-01-01', parentId: group.id }),
      task('done', { parentId: group.id, done: true })
    ]
    const result = buildWorkOverview([group, ...children], now)
    assert.deepEqual(ids(result.focus), ['action'])
    assert.equal(result.focus[0].parent, group)
    assert.deepEqual(ids(result.waiting), ['tomorrow'])
    assert.equal(result.activeCount, 3)
    for (const variant of [{ starred: true }, { dueDate: '2027-01-03' }, { startDate: '2026-12-31' }]) {
      assert.ok(ids(buildWorkOverview([{ ...group, ...variant }, ...children], now).focus).includes(group.id))
    }
    assert.deepEqual(ids(buildWorkOverview([group], now).focus), ['group'])
    const blocked = buildWorkOverview([{ ...group, dependencyIds: ['prep'] }, ...children], now)
    assert.deepEqual(blocked.waiting.map(item => item.blockers), [['prep'], ['prep']])
  })

  it('promotes the next equally urgent action when a scheduled child is completed', () => {
    const dates = { startDate: '2027-01-01', dueDate: '2027-01-01' }
    const parent = task('parent', { ...dates, order: 1 })
    const child = task('first', { ...dates, parentId: parent.id, order: 2 })
    const next = task('next', { ...dates, order: 3 })
    assert.deepEqual(ids(buildWorkOverview([parent, child, next], now).focus), ['first', 'next'])
    const done = { ...child, done: true }
    const after = buildWorkOverview([parent, done, next], now)
    assert.deepEqual(ids(after.focus), ['next', 'parent'])
    assert.equal(after.focus[1].closingParent, true)
    assert.deepEqual(ids(buildWorkOverview([{ ...parent, starred: true }, done, next], now).focus), ['parent', 'next'])
    const future = task('future', { startDate: '2027-01-02', dueDate: '2027-01-02', parentId: parent.id })
    const partial = buildWorkOverview([{ ...parent, dueDate: future.dueDate }, done, future, next], now)
    assert.deepEqual(ids(partial.focus), ['next'])
    assert.deepEqual(ids(partial.waiting), ['future'])
  })

  it('falls back to available actions and stays empty when everything is complete', () => {
    assert.deepEqual(ids(buildWorkOverview([task('available')], now).focus), ['available'])
    assert.deepEqual(buildWorkOverview([task('done', { done: true })], now), { focus: [], later: [], waiting: [], activeCount: 0 })
  })
})
