import assert from 'node:assert/strict'
import test from 'node:test'
import type { MonitorOverview } from '../../shared/project-monitor.js'
import { combinedDetails, projectRows } from './monitoring-project-rows.js'

const at = '2026-12-25T05:29:09.000Z'
const now = Date.parse(at)
const projects = [{ id: 'omni', name: 'OmniVault' }]
const hosts = [
  { id: 'a', name: 'ucard', host: 'ucard.test', port: 22 },
  { id: 'b', name: 'alias', host: 'UCARD.test', port: 22 },
  { id: 'c', name: 'other', host: 'other.test', port: 22 }
]

function target(id: string, hostId: string, cpu: number, memory: number): MonitorOverview {
  return {
    binding: { id, sourceId: id, hostId, projectId: 'omni', composeProject: id, environment: '生产 · ' + id },
    latest: {
      at, cpu_avg_vcpu: cpu, memory_bytes: memory, containers: [], unavailable_services: [], disk_error: null,
      disk: { at, project_directory_bytes: memory, container_log_bytes: 10, unavailable_services: [] }
    }
  }
}

test('sum deployments on the same server and preserve each binding for drill-down', () => {
  const app = target('应用', 'a', 0.239, 207)
  const edge = target('入口', 'b', 0.013, 19)
  const other = target('其他', 'c', 1, 100)
  const [group, single] = projectRows([app, edge, other], projects, hosts, now)
  assert.equal(group.name, 'OmniVault')
  assert.equal(group.environment, '生产')
  assert.equal(group.cpu, 0.252)
  assert.equal(group.memory, 226)
  assert.equal(group.disk?.bytes, 246)
  assert.deepEqual(group.children?.map(row => [row.bindingId, row.environment, row.cpu]), [
    ['应用', '生产 · 应用', 0.239], ['入口', '生产 · 入口', 0.013]
  ])
  assert.equal(single.children, undefined)
  assert.equal(single.bindingId, '其他')
})

test('missing samples and old disk readings are visible in the summary', () => {
  const app = target('应用', 'a', 0, 0)
  app.latest!.disk!.at = new Date(now - 3600000).toISOString()
  const edge = target('入口', 'a', 1, 10)
  edge.latest = null
  const [group] = projectRows([app, edge], projects, hosts, now)
  assert.equal(group.cpu, 0)
  assert.equal(group.partial, true)
  assert.equal(group.disk?.partial, true)
  assert.equal(group.disk?.stale, true)
  assert.equal(group.disk?.at, app.latest!.disk!.at)
  app.latest = null
  const [empty] = projectRows([app, edge], projects, hosts, now)
  assert.equal(empty.cpu, null)
  assert.equal(empty.memory, null)
  assert.equal(empty.disk, null)
})

test('combined details align histories by bucket and leave gaps for missing deployments', () => {
  const app = target('应用', 'a', 0.239, 207).latest!
  const edge = target('入口', 'a', 0.013, 19).latest!
  const later = new Date(now + 60_000).toISOString()
  const details = combinedDetails([
    { latest: app, error: null, history: {
      sourceId: 'app', composeProject: 'app', checkedAt: at, bucketSeconds: 60, latest: app,
      points: [app, { ...app, at: later }]
    } },
    { latest: edge, error: null, history: {
      sourceId: 'edge', composeProject: 'edge', checkedAt: at, bucketSeconds: 60, latest: edge,
      points: [{ ...edge, at: new Date(now + 5000).toISOString() }]
    } }
  ])
  assert.equal(details.latest?.cpu_avg_vcpu, 0.252)
  assert.equal(details.latest?.disk?.project_directory_bytes, 226)
  assert.deepEqual(details.history?.points.map(point => [point.cpu_avg_vcpu, point.memory_bytes]), [
    [0.252, 226], [null, null]
  ])
  assert.equal(details.history?.points[1].disk, null)
})

test('named groups stay within a project and server, while independent deployments stay separate', () => {
  const app = target('应用', 'a', 0.239, 207)
  const edge = target('入口', 'b', 0.013, 19)
  const worker = target('任务', 'a', 0.1, 20)
  const other = target('其他', 'c', 1, 100)
  app.binding.groupName = edge.binding.groupName = other.binding.groupName = '线上'
  worker.binding.groupName = ''
  const rows = projectRows([app, edge, worker, other], projects, hosts, now)
  assert.equal(rows.length, 3)
  assert.equal(rows[0].name, 'OmniVault · 线上')
  assert.equal(rows[0].cpu, 0.252)
  assert.equal(rows[1].bindingId, '任务')
  assert.equal(rows[2].bindingId, '其他')
  edge.binding.groupName = '备用'
  assert.equal(projectRows([app, edge], projects, hosts, now).length, 2)
  edge.binding.groupName = ''
  app.binding.groupName = ''
  assert.equal(projectRows([app, edge], projects, hosts, now).length, 2)
})
