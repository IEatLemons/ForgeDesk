import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  codexProjectOrderKey, moveCodexProject, orderCodexProjects, readCodexProjectOrders
} from './codex-workspace-project-order.js'

describe('Codex project order', () => {
  it('moves a project before or after an anchor in the same section', () => {
    const ids = ['a', 'b', 'c', 'd']
    assert.deepEqual(moveCodexProject(ids, 'd', 'a', 'before'), ['d', 'a', 'b', 'c'])
    assert.deepEqual(moveCodexProject(ids, 'a', 'd', 'after'), ['b', 'c', 'd', 'a'])
    assert.equal(moveCodexProject(ids, 'b', 'c', 'before'), null)
    assert.equal(moveCodexProject(ids, 'b', 'b', 'after'), null)
    assert.equal(moveCodexProject(ids, 'b', 'another-section', 'after'), null)
  })

  it('preserves untouched native positions and ignores stale or duplicate saved IDs', () => {
    const projects = ['a', 'new', 'b', 'c'].map(id => ({
      id, name: id, pinned: true, roots: [], expanded: false, forgeProjectId: null
    }))
    assert.equal(orderCodexProjects(projects, []), projects)
    const order = orderCodexProjects(projects, ['b', 'removed', 'b', 'a', 'c'])
    assert.deepEqual(order.map(project => project.id), ['b', 'new', 'a', 'c'])
  })

  it('reads, resets and recovers from corrupt section preferences independently', () => {
    const pinnedKey = `${codexProjectOrderKey}.pinned`
    const projectsKey = `${codexProjectOrderKey}.projects`
    const values = new Map([[pinnedKey, '["b","a"]'], [projectsKey, '["d","c"]']])
    const storage = { getItem: (key: string) => values.get(key) ?? null }
    assert.deepEqual(readCodexProjectOrders(storage), { pinned: ['b', 'a'], projects: ['d', 'c'] })
    values.delete(pinnedKey)
    assert.deepEqual(readCodexProjectOrders(storage), { pinned: [], projects: ['d', 'c'] })
    values.set(pinnedKey, 'invalid')
    assert.deepEqual(readCodexProjectOrders(storage), { pinned: [], projects: ['d', 'c'] })
  })
})
