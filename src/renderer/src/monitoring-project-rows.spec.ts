import assert from 'node:assert/strict'
import test from 'node:test'
import type { MonitorOverview } from '../../shared/project-monitor.js'
import { combinedDetails, projectRows, rowCountLabel, rowSites, selectionPath } from './monitoring-project-rows.js'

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

test('site shortcuts deduplicate addresses and stay scoped to each project or deployment', () => {
  const app = target('app', 'a', 0, 0)
  const worker = target('worker', 'b', 0, 0)
  const admin = target('admin', 'a', 0, 0)
  const targets = [app, worker, admin]
  app.binding.groupName = worker.binding.groupName = 'Car > DU'
  admin.binding.groupName = 'Car > 中控台'
  app.binding.siteUrl = worker.binding.siteUrl = 'https://du.example.com/'
  const [root] = projectRows(targets, projects, hosts, now)
  const du = root.children!.find(row => row.name === 'DU')!
  const other = root.children!.find(row => row.name === '中控台')!
  assert.equal(rowSites(root, targets), null)
  assert.equal(rowSites(du.children![0], targets), null)
  assert.deepEqual(rowSites(du, targets)?.urls, [app.binding.siteUrl])
  assert.deepEqual(rowSites(other, targets), { bindings: [admin.binding], urls: [] })
  worker.binding.siteUrl = 'https://worker.example.com/'
  assert.deepEqual(rowSites(du, targets)?.urls, [app.binding.siteUrl, worker.binding.siteUrl])
  app.binding.groupName = worker.binding.groupName = null
  const [group] = projectRows(targets, projects, hosts, now)
  assert.deepEqual(rowSites(group.children![0], targets)?.urls, [app.binding.siteUrl])
})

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

test('parent and project rows total deployments once and expand directly to containers', () => {
  const api = target('live', 'a', 1, 100)
  const meta = target('meta', 'b', 2, 200)
  const admin = target('stats', 'a', 3, 300)
  api.binding.groupName = meta.binding.groupName = 'Car > DU'
  admin.binding.groupName = 'Car > 中控台'
  for (const item of [api, meta, admin]) {
    item.latest!.containers = [
      { id: 'a', service: 'api', cpu_avg_vcpu: 0.1, memory_bytes: 20 },
      { id: 'b', service: 'worker', cpu_avg_vcpu: 0.2, memory_bytes: 30 }
    ]
  }
  const [root] = projectRows([api, meta, admin], projects, hosts, now)
  assert.equal(root.name, 'Car')
  assert.equal(rowCountLabel(root), '2 个项目')
  assert.equal(root.cpu, 6)
  assert.equal(root.memory, 600)
  assert.equal(root.disk?.bytes, 630)
  assert.equal(root.bindingIds.length, 3)
  const du = root.children!.find(row => row.name === 'DU')!
  assert.equal(rowCountLabel(du), '4 个容器')
  assert.equal(du.disk?.bytes, 320)
  assert.equal(du.children![1].cpu, 0.2)
  assert.equal(du.children![1].disk, null)
  assert.equal(new Set(du.children!.map(row => row.key)).size, 4)
  assert.deepEqual(selectionPath([root], du.children![3].key).map(row => row.name), ['Car', 'DU', 'worker'])
  assert.equal(selectionPath([root], 'meta').at(-1)?.bindingId, 'meta')
  assert.equal(root.children!.find(row => row.name === '中控台')!.children![0].name, 'api')
})

test('nested groups isolate servers and projects and expose missing services without inventing usage', () => {
  const data = target('data', 'a', 0, 10)
  const empty = target('empty', 'a', 1, 20)
  const other = target('other', 'c', 2, 30)
  const separate = target('separate', 'a', 3, 40)
  separate.binding.projectId = 'another'
  const inputs = [data, empty, other, separate]
  for (const item of inputs) item.binding.groupName = 'Car > DX'
  data.latest!.unavailable_services = ['redis']
  empty.latest = null
  const rows = projectRows(inputs, projects, hosts, now)
  assert.equal(rows.length, 3)
  assert.equal(rows[0].partial, true)
  assert.equal(rows[0].disk?.partial, true)
  assert.equal(rows[0].memory, 10)
  const dx = rows[0].children![0]
  assert.deepEqual(dx.children!.map(item => item.status), ['不可用', '待采样'])
  assert.equal(rowCountLabel(dx), '0 个容器')
  assert.equal(selectionPath(rows, 'empty').length, 3)
})
