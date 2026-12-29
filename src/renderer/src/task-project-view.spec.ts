import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { TaskField, WorkspaceTask } from '../../shared/task-workspace.js'
import { linkedProjectSections, matchesTaskPeriod, matchesTaskProject, projectChoices, projectDefaults, workProjectField } from './task-project-view.js'

const work = { id: 'field', type: 'single', title: '工作项目', options: [{ id: 'a', label: '合作', color: '#abcdef' }] } as TaskField
const projects = [{ id: 'a', name: '同名测试' }, { id: 'b', name: '测试项目' }]
const now = new Date('2026-12-28T17:30:00Z')
const task = (id: string, patch: Partial<WorkspaceTask> = {}) => ({
  id, projectIds: [], values: {}, done: false, timezone: 'Asia/Shanghai', startDate: null, dueDate: null, ...patch
} as WorkspaceTask)

describe('task project navigation', () => {
  it('shares a task between its linked sections without expanding a single-project filter', () => {
    const shared = task('one', { projectIds: ['a', 'b'] })
    const tasks = [shared, task('other', { projectIds: ['b'] }), task('inbox')]
    const sections = linkedProjectSections(tasks, projects)
    assert.deepEqual(sections.map(section => [section.title, section.tasks.length]), [['同名测试', 1], ['测试项目', 2], ['未关联项目', 1]])
    assert.equal(sections[0].tasks[0], sections[1].tasks[0])
    assert.deepEqual(linkedProjectSections(tasks, projects, 'b'), [sections[1]])
  })

  it('distinguishes business work, local project links and tasks without either', () => {
    const tasks = [task('one', { values: { field: 'a' } }), task('two', { projectIds: ['a'] }), task('three')]
    assert.equal(workProjectField([work]), work)
    assert.equal(workProjectField([{ ...work, type: 'text' }]), undefined)
    const choices = projectChoices(projects, work)
    const ids = (value: string) => tasks.filter(t => matchesTaskProject(t, choices.find(c => c.value === value), work)).map(t => t.id)
    assert.deepEqual(ids('work:a'), ['one'])
    assert.deepEqual(ids('project:a'), ['two'])
    assert.deepEqual(ids('none'), ['three'])
    assert.deepEqual(ids(''), ['one', 'two', 'three'])
  })

  it('prefills only explicit project groups or filters for newly created tasks', () => {
    const [biz, native] = projectChoices(projects, work)
    assert.deepEqual(projectDefaults('field', 'a', native, work), { workId: 'a', projectIds: ['a'] })
    assert.deepEqual(projectDefaults('projectIds', 'b', biz, work), { workId: 'a', projectIds: ['b'] })
    assert.deepEqual(projectDefaults('priority', 'high', undefined, work), { workId: undefined, projectIds: [] })
  })
})

describe('task periods', () => {
  it('uses the task timezone and covers ranges and partial dates through the seventh day', () => {
    assert(matchesTaskPeriod(task('today', { dueDate: '2026-12-28T18:00:00Z' }), 'today', now))
    assert(matchesTaskPeriod(task('spanning', { startDate: '2026-12-10', dueDate: '2027-01-05' }), 'today', now))
    assert(matchesTaskPeriod(task('last', { startDate: '2027-01-04' }), 'week', now))
    assert(!matchesTaskPeriod(task('next', { dueDate: '2027-01-05' }), 'week', now))
    assert(!matchesTaskPeriod(task('past', { dueDate: '2026-12-28' }), 'today', now))
  })

  it('separates overdue, completed, and empty dates', () => {
    assert(matchesTaskPeriod(task('empty'), 'unscheduled', now))
    assert(!matchesTaskPeriod(task('partial', { dueDate: '2026-12-29' }), 'unscheduled', now))
    assert(matchesTaskPeriod(task('late', { dueDate: '2026-12-28' }), 'overdue', now))
    assert(!matchesTaskPeriod(task('finished', { dueDate: '2026-12-28', done: true }), 'overdue', now))
  })
})
