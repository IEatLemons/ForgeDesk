import assert from 'node:assert/strict'
import test from 'node:test'
import type { MonitorOverview, MonitorSample, ServerMonitorSample } from '../../shared/project-monitor.js'
import { isFresh, readMonitorCache, sampleMonitors, summarizeMonitoredProjects } from './work-monitor-model.js'

const at = '2026-01-10T08:00:00.000Z'
const now = Date.parse(at)
const ago = (ms: number) => new Date(now - ms).toISOString()
const sample: ServerMonitorSample = {
  at, hostname: 'worker', cpuCount: 2, cpuPercent: 0, memoryTotalBytes: 100, memoryUsedBytes: 50,
  rootTotalBytes: 200, rootUsedBytes: 100, uptimeSeconds: 1234
}
const hosts = [
  { id: 'alias', name: 'Alias', host: 'DEMO.test', port: 22 },
  { id: 'bound', name: 'Bound', host: 'demo.test', port: 22 },
  { id: 'cached', name: 'Cached', host: 'demo.test', port: 2222 },
  { id: 'unused', name: 'Unused', host: 'unused.test', port: 22 }
]

function target(projectId: string, id: string, overrides: Partial<MonitorSample> | null = {}): MonitorOverview {
  return {
    binding: { projectId, id, hostId: 'bound', sourceId: id, composeProject: id, environment: 'test' },
    latest: overrides && {
      at, cpu_avg_vcpu: 0.25, memory_bytes: 100, unavailable_services: [], disk: null, disk_error: null,
      containers: [{ id, service: id, cpu_avg_vcpu: 0.25, memory_bytes: 100 }], ...overrides
    }
  }
}

test('overview reads only cached samples once per endpoint, preferring bound profiles', async () => {
  const calls: { hostId: string; refresh: boolean }[] = []
  const cache = await readMonitorCache({
    list: async () => [target('a', 'web')],
    server: async input => {
      calls.push(input)
      return { sample: input.hostId === 'cached' ? sample : null, error: null }
    }
  }, async () => hosts)
  assert.deepEqual(calls, ['bound', 'cached', 'unused'].map(hostId => ({ hostId, refresh: false })))
  assert.deepEqual(cache.servers.map(row => row.host.id), ['bound', 'cached'])
  assert.equal(cache.error, '')
})

test('failed cache reads preserve other server samples and project data', async () => {
  const targets = [target('a', 'web')]
  const api = {
    list: async () => targets,
    server: async ({ hostId }: { hostId: string }) => {
      if (hostId === 'bound') throw new Error('cache failure')
      return { sample, error: 'old sample' }
    }
  }
  const cache = await readMonitorCache(api, async () => hosts.slice(0, 3))
  assert.equal(cache.targets, targets)
  assert.equal(cache.servers[1].snapshot.sample, sample)
  assert.match(cache.error, /cache failure/)
  assert.match(cache.error, /old sample/)
  const noHosts = await readMonitorCache(api, async () => { throw new Error('no profiles') })
  assert.equal(noHosts.targets, targets)
  assert.match(noHosts.error, /no profiles/)
  const noProjects = await readMonitorCache({ ...api, list: async () => { throw new Error('no projects') } }, async () => [hosts[2]])
  assert.equal(noProjects.servers.length, 1)
  assert.match(noProjects.error, /no projects/)
})

test('sum complete recent samples for each project and keep the oldest timestamp', () => {
  assert.equal(isFresh(ago(180_000), now), true)
  assert.equal(isFresh(ago(180_001), now), false)
  assert.equal(isFresh('invalid', now), false)
  const [a, b] = summarizeMonitoredProjects([
    target('a', 'web'), target('a', 'api', { at: ago(60_000) }),
    target('b', 'worker', { cpu_avg_vcpu: 0, memory_bytes: 0 })
  ], now)
  assert.equal(a.at, ago(60_000))
  assert.equal(a.count, 2)
  assert.equal(a.containers, 2)
  assert.equal(a.cpu, 0.5)
  assert.equal(a.memory, 200)
  assert.equal(a.bindingId, undefined)
  assert.equal(b.cpu, 0)
  assert.equal(b.memory, 0)
  assert.equal(b.bindingId, 'worker')
})

test('prioritize affected deployments, count each once and link to the first issue', () => {
  const [a, b, c] = summarizeMonitoredProjects([
    target('b', 'stale', { at: ago(180_001) }), target('b', 'missing', null), target('b', 'fresh'),
    target('c', 'partial', { cpu_avg_vcpu: null }), target('c', 'extra'),
    target('a', 'web'), target('a', 'worker', { unavailable_services: ['cron'], disk_error: 'failed' }),
    target('a', 'empty', { containers: [] }), target('a', 'healthy')
  ], now)
  assert.equal(a.projectId, 'a')
  assert.equal(a.issues, 2)
  assert.equal(a.bindingId, 'worker')
  assert.equal(a.cpu, null)
  assert.equal(a.memory, null)
  assert.equal(b.stale, 1)
  assert.equal(b.missing, 1)
  assert.equal(b.issues, 0)
  assert.equal(b.cpu, null)
  assert.equal(b.memory, null)
  assert.equal(c.cpu, null)
  assert.equal(c.memory, 200)
})

test('stale failures are not live incidents and partial samples never look complete', () => {
  const [project] = summarizeMonitoredProjects([target('a', 'web', {
    at: ago(240_000), unavailable_services: ['worker']
  })], now)
  assert.equal(project.issues, 0)
  assert.equal(project.stale, 1)
  assert.equal(project.containers, null)
})

test('manual sampling stops after leaving and keeps prior samples separate from refresh errors', async () => {
  const cache = await readMonitorCache({
    list: async () => ['web', 'api', 'worker'].map(id => target('a', id)),
    server: async () => ({ sample, error: null })
  }, async () => [hosts[1]])
  const calls: string[] = []
  let active = true
  await sampleMonitors({
    server: async input => { assert.ok(input.refresh); throw new Error('timeout') },
    refresh: async ({ id }) => {
      calls.push(id)
      return { latest: null, history: null, error: 'no connection' }
    }
  }, cache, () => active, next => {
    active = false
    assert.equal(next.servers[0].snapshot.sample, sample)
    assert.equal(next.servers[0].snapshot.error, 'timeout')
    const [row] = summarizeMonitoredProjects(next.targets, now)
    assert.equal(row.failed, 2)
    assert.equal(row.cpu, null)
    assert.equal(row.bindingId, 'web')
  })
  assert.deepEqual(calls, ['web', 'api'])
  assert.equal(summarizeMonitoredProjects(cache.targets, now)[0].failed, 0)
})
