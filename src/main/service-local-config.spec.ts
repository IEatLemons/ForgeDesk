import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { describe, it, type TestContext } from 'node:test'
import { getProjectDeploymentTarget, migrateProjectDeploymentTables, saveProjectDeploymentTarget } from './project-deployment.js'
import { migrateProjectServiceOwnership } from './project-service-ownership.js'
import { ServiceHealthChecker } from './service-health-checks.js'
import {
  bindProjectService, listAllProjectServices, listProjectServices, listServiceMonitorHistory,
  listUnboundProjectServices, migrateServiceMonitoringTables, recordServiceMonitorCheck,
  refreshProjectOperations, removeLocalServiceDomain, removeServiceDomain, restoreLocalServiceDomain,
  saveProjectService, saveServiceConnection, syncServiceConnection, unbindProjectService,
  upsertProviderServiceSnapshot, type ServiceProviderFetch
} from './service-monitoring.js'

function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE projects(id TEXT PRIMARY KEY);
    CREATE TABLE repositories(id TEXT PRIMARY KEY);
    INSERT INTO projects VALUES ('a'),('b');
    INSERT INTO repositories VALUES ('repo');
  `)
  migrateServiceMonitoringTables(db)
  migrateProjectDeploymentTables(db)
  migrateProjectServiceOwnership(db)
  const createService = (projectId: string) => {
    const connection = saveServiceConnection(db, { projectId, provider: 'vercel', name: 'Vercel', token: 'test-only' })
    return saveProjectService(db, {
      projectId, connectionId: connection.id, repositoryId: 'repo', provider: 'vercel', name: 'Web',
      externalProjectId: 'prj-web', environments: [{ name: 'production' }],
      domains: [{ domain: 'moved.test', environmentName: 'production', kind: 'custom' }]
    })
  }
  const service = createService('a')
  const input = { projectId: 'a', serviceId: service.id, domainId: service.domains[0].id }
  const check = recordServiceMonitorCheck(db, { ...input, status: 'online', statusCode: 200, responseMs: 19 })
  return { db, service, input, check, createService }
}

const provider: ServiceProviderFetch = async (input, init) => {
  assert.equal(init?.method ?? 'GET', 'GET')
  const { pathname } = new URL(String(input))
  if (pathname === '/v9/projects') return Response.json({ projects: [{ id: 'prj-web', name: 'Web' }] })
  if (pathname.endsWith('/domains')) return Response.json({ domains: [{ name: 'MOVED.test' }, { name: 'new.test' }] })
  if (pathname.endsWith('/custom-environments')) return Response.json({ environments: [] })
  if (pathname.endsWith('/deployments')) return Response.json({ deployments: [] })
  if (pathname.endsWith('/prj-web')) return Response.json({ targets: {} })
  throw new Error(`Unexpected request ${pathname}`)
}

describe('local service configuration', () => {
  it('removes only the selected project domain without credentials, and restores its identity and history', async t => {
    const { db, service, input, check, createService } = setup(t)
    const other = createService('b')
    saveServiceConnection(db, { id: service.connectionId, projectId: 'a', provider: 'vercel', name: 'Vercel', token: '' })
    assert.throws(() => removeLocalServiceDomain(db, { ...input, projectId: 'b' }))
    assert.throws(() => removeLocalServiceDomain(db, { ...input, domainId: other.domains[0].id }))
    const removed = removeLocalServiceDomain(db, input)
    assert.deepEqual(removed.domains, [])
    assert.deepEqual(removed.locallyRemovedDomains?.map(domain => domain.id), [input.domainId])
    assert.deepEqual(listProjectServices(db, 'b'), [other])
    let checks = 0
    await new ServiceHealthChecker().check(db, { projectId: 'a' }, async () => { checks++; return new Response('') })
    assert.equal(checks, 0)
    assert.throws(() => restoreLocalServiceDomain(db, { ...input, projectId: 'b' }))
    const restored = restoreLocalServiceDomain(db, input)
    assert.equal(restored.domains[0].id, input.domainId)
    assert.equal(restored.domains[0].lastResponseMs, check.responseMs)
    assert.deepEqual(listServiceMonitorHistory(db, 'a'), [check])
  })

  it('keeps local exclusions across startup, full discovery and incremental refresh despite Vercel environment and case differences', async t => {
    const { db, service, input, check } = setup(t)
    const pending = syncServiceConnection(db, service.connectionId, provider)
    removeLocalServiceDomain(db, input)
    let calls = 0
    await assert.rejects(removeServiceDomain(db, service.id, 'moved.test', false, async () => {
      calls++
      return Response.json({})
    }), /本地移除/)
    assert.equal(calls, 0)
    migrateServiceMonitoringTables(db)
    const [synced] = await pending
    assert.equal(synced.id, service.id)
    assert.deepEqual(synced.domains.map(domain => domain.domain), ['new.test'])
    const refreshed = await refreshProjectOperations(db, { projectId: 'a', force: true }, provider)
    assert.equal(refreshed.states[service.id].sources.domains.error, '')
    assert.deepEqual(refreshed.services[0].domains.map(domain => domain.domain), ['new.test'])
    assert.equal(refreshed.services[0].domains[0].environmentName, 'production')
    assert.equal(refreshed.services[0].domains[0].id, synced.domains[0].id)
    const restored = restoreLocalServiceDomain(db, input)
    assert.deepEqual(restored.domains.map(domain => domain.domain), ['moved.test', 'new.test'])
    assert.equal(restored.domains[0].environmentId, restored.environments.find(env => env.name === 'production')?.id)
    assert.deepEqual(listServiceMonitorHistory(db, 'a'), [check])
  })

  it('rolls back the local flag if removing a binding fails', t => {
    const { db, service, input } = setup(t)
    db.exec(`CREATE TRIGGER reject_delete BEFORE DELETE ON project_service_bindings
      BEGIN SELECT RAISE(ABORT, 'test failure'); END`)
    assert.throws(() => unbindProjectService(db, input), /test failure/)
    assert.deepEqual(listUnboundProjectServices(db, 'a'), [])
    assert.deepEqual(listProjectServices(db, 'a').map(item => item.id), [service.id])
  })

  it('keeps the same Railway hostname in another environment active', t => {
    const { db } = setup(t)
    const connection = saveServiceConnection(db, { projectId: 'a', provider: 'railway', name: 'Railway' })
    const snapshot = {
      provider: 'railway' as const, name: 'API', externalProjectId: 'api', externalServiceId: 'service',
      environments: [{ name: 'production' }, { name: 'staging' }],
      domains: ['production', 'staging'].map(environmentName => ({ domain: 'api.test', environmentName, kind: 'custom' as const }))
    }
    const service = upsertProviderServiceSnapshot(db, connection.id, snapshot)
    assert.ok(service)
    const domainId = service.domains.find(domain => domain.environmentName === 'production')!.id
    removeLocalServiceDomain(db, { projectId: 'a', serviceId: service.id, domainId })
    const synced = upsertProviderServiceSnapshot(db, connection.id, snapshot)
    assert.ok(synced)
    assert.deepEqual(synced.domains.map(domain => domain.environmentName), ['staging'])
  })

  it('keeps an unbound service out of discovery, refreshes, health checks and stale actions until explicitly rebound', async t => {
    const { db, service, input, check, createService } = setup(t)
    const other = createService('b')
    const binding = { projectId: 'a', serviceId: service.id }
    const target = saveProjectDeploymentTarget(db, {
      ...binding, repositoryId: 'repo', provider: 'vercel', connectionId: service.connectionId, config: { sourceMode: 'git' }
    })
    assert.throws(() => unbindProjectService(db, { ...binding, projectId: 'b' }))
    const pending = syncServiceConnection(db, service.connectionId, provider)
    unbindProjectService(db, binding)
    assert.deepEqual(await pending, [])
    migrateServiceMonitoringTables(db)
    migrateProjectServiceOwnership(db)
    assert.deepEqual(getProjectDeploymentTarget(db, target.id), target)
    assert.deepEqual(listAllProjectServices(db), [other])
    assert.deepEqual(listUnboundProjectServices(db, 'b'), [])
    const [detached] = listUnboundProjectServices(db, 'a')
    assert.equal(detached.id, service.id)
    assert.equal(detached.repositoryId, 'repo')
    assert.throws(() => bindProjectService(db, { ...binding, projectId: 'b' }))
    assert.throws(() => saveProjectService(db, service))
    assert.throws(() => removeLocalServiceDomain(db, input))
    let calls = 0
    const fetcher: ServiceProviderFetch = async () => { calls++; return Response.json({}) }
    await assert.rejects(removeServiceDomain(db, service.id, 'moved.test', false, fetcher))
    const result = await refreshProjectOperations(db, { projectId: 'a', force: true }, fetcher)
    assert.deepEqual(result.services, [])
    await new ServiceHealthChecker().check(db, { projectId: 'a' }, fetcher)
    assert.equal(calls, 0)
    const [restored] = bindProjectService(db, { ...binding, repositoryId: detached.repositoryId })
    assert.equal(restored.id, service.id)
    assert.equal(restored.repositoryId, 'repo')
    assert.deepEqual(listUnboundProjectServices(db, 'a'), [])
    assert.deepEqual(listServiceMonitorHistory(db, 'a'), [check])
  })
})
