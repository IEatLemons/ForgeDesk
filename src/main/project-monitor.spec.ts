import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { ProjectMonitorService, parseMonitorHistory, parseServerMonitorSample, projectMonitorSshArgs, serverMonitorSshArgs } from './project-monitor.js'
import { monitorSiteUrl, projectDiskUsage } from '../shared/project-monitor.js'

test('monitor shortcuts default to HTTPS and only accept web addresses without credentials', () => {
  assert.equal(monitorSiteUrl('  APP.example.com  '), 'https://app.example.com/')
  assert.equal(monitorSiteUrl('http://localhost:9000/ui?tab=1#logs'), 'http://localhost:9000/ui?tab=1#logs')
  assert.equal(monitorSiteUrl('[::1]:8080'), 'https://[::1]:8080/')
  assert.equal(monitorSiteUrl('  '), null)
  for (const value of ['javascript:alert(1)', 'file:///tmp/a', 'ssh://server', 'https://user:pass@example.com',
    'bad url', 'https://', '//example.com', 'api.example.com:99999', '*.test', 'https://one.test\\@two.test']) {
    assert.throws(() => monitorSiteUrl(value), /域名/)
  }
})

const host = { host: 'server.test', username: 'ubuntu', port: 22, identityFile: '' }
const at = '2026-12-23T01:27:01+00:00'
const sourceA = 'cdbf39d0-a414-45b8-8a25-5e9e516093a0'
const sourceB = 'b814ee02-cc48-412d-bdc9-ec1833162f13'

function payload(project: string, sourceId: string, service: string, memory: number): string {
  const point = { at, compose_project: project, cpu_avg_vcpu: null, memory_bytes: memory, disk: null }
  return JSON.stringify({
    sourceId, composeProject: project, bucketSeconds: 60,
    points: [point],
    latest: {
      ...point, unavailable_services: [], disk_error: null,
      containers: [{ id: '1234567890ab', service, cpu_avg_vcpu: null, memory_bytes: memory }]
    }
  })
}

test('SSH uses a fixed reader and validated identifiers', () => {
  const args = projectMonitorSshArgs(host, 'macmini-data', '24h')
  assert.ok(args.includes('StrictHostKeyChecking=yes'))
  assert.ok(args.includes('ClearAllForwardings=yes'))
  assert.equal(args.at(-1), 'sudo -n /usr/local/sbin/forgedesk-project-monitor macmini-data 24h')
  assert.throws(() => projectMonitorSshArgs(host, 'db; echo invalid', '24h'))
  assert.throws(() => projectMonitorSshArgs({ ...host, host: '-V' }, 'db-data', '24h'))
})

test('server samples use the fixed host reader and whole-machine counters', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    const sample = {
      scope: 'server', at, hostname: 'ucard', cpuCount: 12, cpuPercent: 8.5, memoryUsedBytes: 1024,
      memoryTotalBytes: 4096, rootUsedBytes: 2048, rootTotalBytes: 8192, uptimeSeconds: 60
    }
    const args = serverMonitorSshArgs(host)
    assert.equal(args.at(-1), 'sudo -n /usr/local/sbin/forgedesk-project-monitor --host')
    const service = new ProjectMonitorService(() => db, id => id === 'server-profile' ? host : undefined,
      async received => {
        assert.deepEqual(received, args)
        return JSON.stringify(sample)
      })
    assert.equal((await service.server({ hostId: 'server-profile', refresh: false })).sample, null)
    const live = await service.server({ hostId: 'server-profile', refresh: true })
    assert.equal(live.error, null)
    assert.equal(live.sample?.cpuPercent, 8.5)
    assert.deepEqual((await service.server({ hostId: 'server-profile', refresh: false })).sample, live.sample)
    assert.throws(() => parseServerMonitorSample(payload('db', sourceA, 'gateway', 2048)))
    assert.throws(() => parseServerMonitorSample(JSON.stringify({ ...sample, memoryUsedBytes: 5000 })))
  } finally {
    db.close()
  }
})

test('monitor payload preserves missing values and rejects another project or source', () => {
  const data = payload('macmini-data', sourceA, 'gateway', 4096)
  const valid = parseMonitorHistory(data, 'macmini-data', sourceA)
  assert.equal(valid.latest?.cpu_avg_vcpu, null)
  assert.equal(valid.points[0]?.memory_bytes, 4096)
  assert.throws(() => parseMonitorHistory(data, 'other-project', sourceA))
  assert.throws(() => parseMonitorHistory(data, 'macmini-data', sourceB))
  for (const field of ['latest', 'points'] as const) {
    const changed = JSON.parse(data)
    const entry = field === 'points' ? changed.points[0] : changed.latest
    entry.compose_project = 'foreign'
    assert.throws(() => parseMonitorHistory(JSON.stringify(changed), 'macmini-data', sourceA))
  }
})

test('project disk usage uses its own timestamp and preserves zero, partial and failed samples', () => {
  const sample = parseMonitorHistory(payload('db', sourceA, 'worker', 1024), 'db').latest!
  const now = Date.parse(sample.at)
  assert.equal(projectDiskUsage(sample, now), null)
  sample.disk = {
    at: new Date(now - 35 * 60_000).toISOString(),
    project_directory_bytes: 1024, container_log_bytes: 256, unavailable_services: []
  }
  assert.deepEqual(projectDiskUsage(sample, now), {
    bytes: 1280, at: sample.disk.at, stale: false, partial: false
  })
  assert.equal(projectDiskUsage(sample, now + 1)?.stale, true)
  assert.equal(projectDiskUsage({ ...sample, disk_error: 'TimeoutExpired' }, now)?.stale, true)
  sample.disk = { at, project_directory_bytes: 0, container_log_bytes: 0, unavailable_services: ['worker'] }
  assert.deepEqual(projectDiskUsage(sample, now), { bytes: 0, at, stale: false, partial: true })
})

test('two projects on the same SSH host have isolated history and cache', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec("CREATE TABLE projects (id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('app-a'), ('app-b')")
    const sources: Record<string, string> = {
      'macmini-data': payload('macmini-data', sourceA, 'gateway', 2048),
      'second-stack': payload('second-stack', sourceB, 'worker', 8192)
    }
    const service = new ProjectMonitorService(() => db, id => id === 'one-server' ? host : undefined,
      async args => sources[args.at(-1)!.split(' ').at(-2)!]!)
    const a = await service.save({ projectId: 'app-a', hostId: 'one-server', composeProject: 'macmini-data', environment: 'production' })
    const b = await service.save({ projectId: 'app-b', hostId: 'one-server', composeProject: 'second-stack', environment: 'test' })
    const [one, two] = await Promise.all([
      service.refresh({ id: a.id, range: '7d' }),
      service.refresh({ id: b.id, range: '7d' })
    ])
    assert.equal(one.history?.latest?.containers[0]?.service, 'gateway')
    assert.equal(two.history?.latest?.containers[0]?.service, 'worker')
    assert.equal(one.history?.points[0]?.memory_bytes, 2048)
    assert.equal(two.history?.points[0]?.memory_bytes, 8192)
    assert.deepEqual(service.list().map(row => row.binding.sourceId), [sourceA, sourceB])

    sources['macmini-data'] = sources['second-stack']
    const mismatched = await service.refresh({ id: a.id, range: '7d' })
    assert.ok(mismatched.error)
    assert.equal(mismatched.history?.latest?.containers[0]?.service, 'gateway')
    assert.equal(service.read({ id: b.id, range: '7d' }).history?.latest?.containers[0]?.service, 'worker')
  } finally {
    db.close()
  }
})

// Offline metadata edits preserve samples. An explicit source change replaces them.
test('bind edits, source changes, and unbinding preserve ownership of project samples', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec("CREATE TABLE projects (id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('app-a'), ('app-b')")
    const payloads = {
      'macmini-data': payload('macmini-data', sourceA, 'gateway', 2048),
      'second-stack': payload('second-stack', sourceB, 'worker', 8192)
    }
    let offline = false
    let completePrior: ((output: string) => void) | undefined
    let pausePrior = false
    const service = new ProjectMonitorService(() => db, id => id === 'one-server' ? host : undefined,
      async args => {
        if (offline) throw new Error('SSH offline')
        const tokens = args.at(-1)!.split(' ')
        const project = tokens.at(-2) as keyof typeof payloads
        if (pausePrior && project === 'macmini-data') return new Promise(resolve => { completePrior = resolve })
        return payloads[project]
      })
    const input = { projectId: 'app-a', hostId: 'one-server', composeProject: 'macmini-data', environment: 'production' }
    const first = await service.save({ ...input, siteUrl: 'demo.example.com' })
    assert.equal(service.list()[0].binding.siteUrl, 'https://demo.example.com/')
    await service.refresh({ id: first.id, range: '7d' })

    offline = true
    const edited = await service.update({ ...input, id: first.id, environment: 'staging', groupName: ' 核心 ' })
    assert.equal(service.list()[0].binding.groupName, '核心')
    assert.equal(edited.siteUrl, first.siteUrl)
    await assert.rejects(service.update({ ...edited, siteUrl: 'file:///tmp/a' }), /域名/)
    await assert.rejects(service.update({ ...edited, groupName: '  ' }), /组名/)
    assert.equal(edited.environment, 'staging')
    assert.equal(service.read({ id: edited.id, range: '7d' }).latest?.memory_bytes, 2048)
    await assert.rejects(service.update({ ...edited, composeProject: 'second-stack' }), /SSH offline/)
    assert.equal(service.list()[0].binding.composeProject, 'macmini-data')
    offline = false

    // An in-flight request for the former source cannot repopulate its cache.
    pausePrior = true
    const previousRead = service.refresh({ id: edited.id, range: '1h' })
    const moved = await service.update({ ...edited, projectId: 'app-b', composeProject: 'second-stack' })
    completePrior?.(payloads['macmini-data'])
    const raced = await previousRead
    assert.equal(moved.id, first.id)
    assert.equal(moved.sourceId, sourceB)
    assert.equal(raced.latest?.memory_bytes, 8192)
    assert.equal(service.read({ id: moved.id, range: '7d' }).history, null)
    assert.throws(() => service.assertHostUnused('one-server'))
    service.unbind(moved.id)
    assert.doesNotThrow(() => service.assertHostUnused('one-server'))
    assert.equal(service.list().length, 0)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM project_monitor_cache').get()?.count, 0)
    assert.throws(() => service.read({ id: moved.id, range: '24h' }))
    const rebound = await service.save({ ...input, projectId: 'app-b', composeProject: 'second-stack' })
    assert.equal(service.read({ id: rebound.id, range: '24h' }).latest?.containers[0]?.service, 'worker')
  } finally {
    db.close()
  }
})

test('existing bindings migrate to automatic grouping and retain saved display choices', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY);
      INSERT INTO projects VALUES ('app');
      CREATE TABLE project_monitor_bindings (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, host_id TEXT NOT NULL,
        compose_project TEXT NOT NULL, environment TEXT NOT NULL, source_id TEXT NOT NULL UNIQUE,
        UNIQUE (host_id, compose_project)
      );
      INSERT INTO project_monitor_bindings VALUES ('old', 'app', 'server', 'api', '生产', 'original');
    `)
    const service = new ProjectMonitorService(() => db, () => host, async () => { throw new Error('unexpected SSH') })
    const binding = service.list()[0].binding
    assert.equal(binding.groupName, null)
    assert.equal(binding.siteUrl, null)
    await service.update({ ...binding, groupName: '', siteUrl: 'api.example.com/home' })
    assert.equal(service.list()[0].binding.siteUrl, 'https://api.example.com/home')
    assert.equal(service.list()[0].binding.groupName, '')
    await service.update({ ...binding, groupName: undefined, siteUrl: undefined, environment: '生产 · 应用' })
    assert.equal(service.list()[0].binding.groupName, '')
    assert.equal(service.list()[0].binding.siteUrl, 'https://api.example.com/home')
    await service.update({ ...binding, groupName: null, siteUrl: '' })
    assert.equal(service.list()[0].binding.siteUrl, null)
    assert.equal(service.list()[0].binding.groupName, null)
    assert.equal(service.list()[0].binding.sourceId, 'original')
  } finally {
    db.close()
  }
})
