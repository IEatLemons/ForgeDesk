import { getRailwayOAuthManager, migrateRailwayOAuthTable } from './railway-oauth.js'
import type { RailwayOAuthSummary } from '../shared/railway-oauth.js'
import { emptyServiceOperations, operationsRefreshMs, type ProjectOperations, type ServiceOperationsState, type OperationsSource } from '../shared/project-operations.js'
import {
  addVercelProjectDomain,
  cancelRailwayDeployment,
  cancelVercelDeployment,
  createVercelProject,
  deployVercelProject,
  deployVercelStaticProject,
  deployRailwayServiceInstance,
  inspectVercelDomainConfig,
  listRailwayDeployments,
  listRailwayServiceDomains,
  listRailwayProjectEnvVars,
  listVercelDeployments,
  listVercelProjectEnvVars,
  promoteVercelDeployment,
  readRailwayDeployment,
  readRailwayDeploymentLogs,
  readRailwayRuntimeLogs,
  readVercelDeploymentLogs,
  readVercelEnvVar,
  readVercelRuntimeLogs,
  readVercelProductionDeployment,
  readVercelServiceEnvironments,
  readVercelServiceDomains,
  readRailwayServiceEnvironments,
  redeployRailwayDeployment,
  redeployVercelDeployment,
  removeVercelProjectDomain,
  removeVercelProjectEnvVar,
  restartRailwayDeployment,
  rollbackRailwayDeployment,
  rollbackVercelDeployment,
  saveVercelProjectEnvVar,
  stopRailwayDeployment,
  syncRailwayProviderServices,
  syncVercelProviderServices,
  verifyVercelProjectDomain,
  type ProviderDeploymentLogLine,
  type ProviderServiceDomainSnapshot,
  type ProviderServiceEnvironmentSnapshot,
  type ProviderServiceSnapshot,
  type RailwayTokenType,
  type ServiceDeploymentListOptions,
  type ServiceDeploymentSummary,
  type ServiceEnvVarRecord,
  type ServiceProviderFetch,
  type ServiceProviderType,
  type VercelDeploymentListOptions,
  type VercelDeploymentSummary,
  type VercelDomainConfig,
  type VercelDomainInput,
  type VercelEnvVarInput,
  type VercelEnvVarRecord,
  type VercelGitSource,
  type VercelStaticDeploymentInput
} from './service-provider-adapters.js'

export type {
  RailwayTokenType,
  ServiceDeploymentListOptions,
  ServiceDeploymentSummary,
  ServiceEnvVarRecord,
  ServiceProviderFetch,
  ServiceProviderType,
  VercelDeploymentListOptions,
  VercelDeploymentSummary,
  VercelDomainConfig,
  VercelDomainInput,
  VercelEnvVarInput,
  VercelEnvVarRecord,
  VercelGitSource
}

export type ServiceMonitorStatus = 'online' | 'degraded' | 'offline' | 'unknown'

export type ServiceConnectionInput = {
  id?: string
  projectId?: string
  provider: ServiceProviderType
  name: string
  token?: string
  teamId?: string
  workspaceId?: string
  railwayTokenType?: RailwayTokenType
  authMethod?: 'token' | 'oauth'
}

export type ServiceConnectionRecord = {
  id: string
  projectId: string
  provider: ServiceProviderType
  name: string
  token: string
  tokenConfigured: boolean
  authMethod?: 'token' | 'oauth'
  oauth?: RailwayOAuthSummary
  teamId: string
  workspaceId: string
  railwayTokenType: RailwayTokenType
  createdAt: string
  updatedAt: string
}

export type ProjectServiceEnvironmentInput = ProviderServiceEnvironmentSnapshot & {
  status?: string
}

export type ProjectServiceDomainInput = ProviderServiceDomainSnapshot & {
  url?: string
}

export type ProjectServiceInput = {
  id?: string
  projectId?: string
  provider: ServiceProviderType
  connectionId?: string
  repositoryId?: string
  name: string
  externalProjectId?: string
  externalProjectName?: string
  externalProjectAlias?: string
  externalServiceId?: string
  defaultEnvironment?: string
  healthPath?: string
  enabled?: boolean
  lastSyncedAt?: string
  environments?: ProjectServiceEnvironmentInput[]
  domains?: ProjectServiceDomainInput[]
}

export type VercelProjectDeploymentServiceInput = {
  projectId: string
  repositoryId: string
  connectionId: string
  name: string
  remoteUrl: string
  branch?: string
  framework?: string
  installCommand?: string
  buildCommand?: string
  outputDirectory?: string
  rootDirectory?: string
  runtimeVersion?: string
}

export type ProjectServiceBindingInput = {
  projectId: string
  serviceId: string
  repositoryId?: string
}

export type LocalServiceDomainInput = { projectId: string; serviceId: string; domainId: string }

export type ProjectServiceEnvironmentRecord = {
  id: string
  projectId: string
  serviceId: string
  provider: ServiceProviderType
  name: string
  externalEnvironmentId: string
  status: string
  deploymentStatus: string
  latestDeploymentId: string
  latestDeploymentUrl: string
  latestCommit: string
  updatedAt: string
}

export type ProjectServiceDomainRecord = {
  id: string
  projectId: string
  serviceId: string
  environmentId: string
  environmentName: string
  domain: string
  url: string
  kind: 'custom' | 'generated' | 'manual'
  enabled: boolean
  lastStatus: ServiceMonitorStatus
  lastStatusCode: number
  lastResponseMs: number
  lastCheckedAt: string
  lastError: string
  createdAt: string
  updatedAt: string
}

export type ProjectServiceRecord = {
  id: string
  projectId: string
  provider: ServiceProviderType
  connectionId: string
  repositoryId: string
  name: string
  externalProjectId: string
  externalProjectName: string
  externalProjectAlias: string
  externalServiceId: string
  defaultEnvironment: string
  healthPath: string
  enabled: boolean
  lastSyncedAt: string
  createdAt: string
  updatedAt: string
  environments: ProjectServiceEnvironmentRecord[]
  domains: ProjectServiceDomainRecord[]
  locallyRemovedDomains?: ProjectServiceDomainRecord[]
}

export type ServiceMonitorCheckInput = {
  projectId: string
  serviceId: string
  domainId: string
  status: ServiceMonitorStatus
  statusCode: number
  responseMs: number
  checkedAt?: string
  errorMessage?: string
}

export type ServiceMonitorCheckRecord = {
  id: string
  projectId: string
  serviceId: string
  domainId: string
  status: ServiceMonitorStatus
  statusCode: number
  responseMs: number
  checkedAt: string
  errorMessage: string
}

export type ServiceEnvironmentLogRecord = ProviderDeploymentLogLine

export type CachedServiceDeploymentRecord = ServiceDeploymentSummary

export type ServiceDeploymentActionInput = {
  action: 'deploy' | 'redeploy' | 'restart' | 'stop' | 'cancel' | 'promote' | 'rollback'
  deploymentId?: string
  environmentId?: string
  description?: string
  gitSource?: VercelGitSource
}

export type VercelDeploymentActionInput = ServiceDeploymentActionInput

export type ServiceExternalProjectAliasInput = {
  projectId?: string
  provider: ServiceProviderType
  externalProjectId: string
  alias?: string
}

type DatabaseStatement = {
  all: (...params: any[]) => unknown[]
  get: (...params: any[]) => unknown
  run: (...params: any[]) => unknown
}

type DatabaseLike = {
  exec: (sql: string) => void
  prepare: (sql: string) => DatabaseStatement
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
}

function nowIso(): string {
  return new Date().toISOString()
}

function assertProjectExists(db: DatabaseLike, projectId: string): void {
  const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)

  if (!project) {
    throw new Error('项目不存在')
  }
}

function normalizeProvider(value: string): ServiceProviderType {
  if (value === 'railway' || value === 'vercel') {
    return value
  }

  throw new Error('服务平台只支持 Railway 或 Vercel')
}

function normalizeRailwayTokenType(value: unknown): RailwayTokenType {
  return value === 'project' || value === 'workspace' || value === 'account' ? value : 'workspace'
}

function trimText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeHealthPath(value: unknown): string {
  const path = trimText(value) || '/'

  return path.startsWith('/') ? path : `/${path}`
}

function normalizeDomainValue(value: string): string {
  const raw = value.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')

  if (!raw) {
    throw new Error('请输入域名')
  }

  return raw.split('/')[0]
}

function normalizeDomainKind(value: unknown): ProjectServiceDomainRecord['kind'] {
  return value === 'custom' || value === 'generated' || value === 'manual' ? value : 'manual'
}

export function isMonitorableServiceDomain(domain: Pick<ProjectServiceDomainRecord, 'enabled' | 'kind'>, provider?: ServiceProviderType): boolean {
  return domain.enabled && (domain.kind === 'custom' || domain.kind === 'manual' || (provider === 'railway' && domain.kind === 'generated'))
}

export function buildServiceHealthUrl(domain: string, healthPath = '/'): string {
  const normalizedDomain = normalizeDomainValue(domain)
  const normalizedPath = normalizeHealthPath(healthPath)

  return `https://${normalizedDomain}${normalizedPath}`
}

export function classifyServiceMonitorStatus(statusCode: number, errorMessage = ''): ServiceMonitorStatus {
  if (errorMessage || statusCode === 0) {
    return 'offline'
  }

  return statusCode >= 200 && statusCode < 400 ? 'online' : 'degraded'
}

export function migrateServiceMonitoringTables(db: DatabaseLike): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_monitoring_migrations (version INTEGER PRIMARY KEY);

    CREATE TABLE IF NOT EXISTS project_service_operations (
      service_id TEXT PRIMARY KEY REFERENCES global_services(id) ON DELETE CASCADE,
      state_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS service_connections (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      name TEXT NOT NULL,
      token TEXT NOT NULL DEFAULT '',
      team_id TEXT NOT NULL DEFAULT '',
      workspace_id TEXT NOT NULL DEFAULT '',
      railway_token_type TEXT NOT NULL DEFAULT 'workspace',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_services (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      connection_id TEXT NOT NULL DEFAULT '',
      repository_id TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      external_project_id TEXT NOT NULL DEFAULT '',
      external_project_name TEXT NOT NULL DEFAULT '',
      external_project_alias TEXT NOT NULL DEFAULT '',
      external_service_id TEXT NOT NULL DEFAULT '',
      default_environment TEXT NOT NULL DEFAULT '',
      health_path TEXT NOT NULL DEFAULT '/',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_synced_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS service_environments (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      name TEXT NOT NULL,
      external_environment_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      deployment_status TEXT NOT NULL DEFAULT '',
      latest_deployment_id TEXT NOT NULL DEFAULT '',
      latest_deployment_url TEXT NOT NULL DEFAULT '',
      latest_commit TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(service_id, name),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (service_id) REFERENCES project_services(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS service_domains (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      environment_id TEXT NOT NULL DEFAULT '',
      environment_name TEXT NOT NULL DEFAULT '',
      domain TEXT NOT NULL,
      url TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'manual',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_status TEXT NOT NULL DEFAULT 'unknown',
      last_status_code INTEGER NOT NULL DEFAULT 0,
      last_response_ms INTEGER NOT NULL DEFAULT 0,
      last_checked_at TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(service_id, domain, environment_name),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (service_id) REFERENCES project_services(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS service_monitor_checks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      domain_id TEXT NOT NULL,
      status TEXT NOT NULL,
      status_code INTEGER NOT NULL DEFAULT 0,
      response_ms INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT NOT NULL,
      error_message TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (service_id) REFERENCES project_services(id) ON DELETE CASCADE,
      FOREIGN KEY (domain_id) REFERENCES service_domains(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS global_service_connections (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      name TEXT NOT NULL,
      token TEXT NOT NULL DEFAULT '',
      team_id TEXT NOT NULL DEFAULT '',
      workspace_id TEXT NOT NULL DEFAULT '',
      railway_token_type TEXT NOT NULL DEFAULT 'workspace',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS global_services (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      connection_id TEXT NOT NULL DEFAULT '',
      repository_id TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      external_project_id TEXT NOT NULL DEFAULT '',
      external_project_name TEXT NOT NULL DEFAULT '',
      external_project_alias TEXT NOT NULL DEFAULT '',
      external_service_id TEXT NOT NULL DEFAULT '',
      default_environment TEXT NOT NULL DEFAULT '',
      health_path TEXT NOT NULL DEFAULT '/',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_synced_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS global_service_environments (
      id TEXT PRIMARY KEY,
      service_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      name TEXT NOT NULL,
      external_environment_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      deployment_status TEXT NOT NULL DEFAULT '',
      latest_deployment_id TEXT NOT NULL DEFAULT '',
      latest_deployment_url TEXT NOT NULL DEFAULT '',
      latest_commit TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(service_id, name),
      FOREIGN KEY (service_id) REFERENCES global_services(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS global_service_domains (
      id TEXT PRIMARY KEY,
      service_id TEXT NOT NULL,
      environment_id TEXT NOT NULL DEFAULT '',
      environment_name TEXT NOT NULL DEFAULT '',
      domain TEXT NOT NULL,
      url TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'manual',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_status TEXT NOT NULL DEFAULT 'unknown',
      last_status_code INTEGER NOT NULL DEFAULT 0,
      last_response_ms INTEGER NOT NULL DEFAULT 0,
      last_checked_at TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(service_id, domain, environment_name),
      FOREIGN KEY (service_id) REFERENCES global_services(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS global_service_monitor_checks (
      id TEXT PRIMARY KEY,
      service_id TEXT NOT NULL,
      domain_id TEXT NOT NULL,
      status TEXT NOT NULL,
      status_code INTEGER NOT NULL DEFAULT 0,
      response_ms INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT NOT NULL,
      error_message TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (service_id) REFERENCES global_services(id) ON DELETE CASCADE,
      FOREIGN KEY (domain_id) REFERENCES global_service_domains(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS global_service_deployments (
      id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      url TEXT NOT NULL DEFAULT '',
      target TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT '',
      ready_at TEXT NOT NULL DEFAULT '',
      creator TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      commit_sha TEXT NOT NULL DEFAULT '',
      cached_at TEXT NOT NULL,
      PRIMARY KEY (service_id, id),
      FOREIGN KEY (service_id) REFERENCES global_services(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_service_bindings (
      project_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      repository_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id, service_id),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (service_id) REFERENCES global_services(id) ON DELETE CASCADE
    );

    INSERT OR IGNORE INTO global_service_connections (id, provider, name, token, team_id, workspace_id, railway_token_type, created_at, updated_at)
    SELECT id, provider, name, token, team_id, workspace_id, railway_token_type, created_at, updated_at
    FROM service_connections WHERE NOT EXISTS (SELECT 1 FROM service_monitoring_migrations WHERE version = 1);

    INSERT OR IGNORE INTO global_services (
      id, provider, connection_id, repository_id, name, external_project_id, external_service_id,
      default_environment, health_path, enabled, last_synced_at, created_at, updated_at
    )
    SELECT id, provider, connection_id, repository_id, name, external_project_id, external_service_id,
      default_environment, health_path, enabled, last_synced_at, created_at, updated_at
    FROM project_services WHERE NOT EXISTS (SELECT 1 FROM service_monitoring_migrations WHERE version = 1);

    INSERT OR IGNORE INTO project_service_bindings (project_id, service_id, repository_id, created_at, updated_at)
    SELECT project_id, id, repository_id, created_at, updated_at
    FROM project_services
    WHERE project_id != '' AND NOT EXISTS (SELECT 1 FROM service_monitoring_migrations WHERE version = 1);

    INSERT OR IGNORE INTO global_service_environments (
      id, service_id, provider, name, external_environment_id, status, deployment_status,
      latest_deployment_id, latest_deployment_url, latest_commit, updated_at
    )
    SELECT id, service_id, provider, name, external_environment_id, status, deployment_status,
      latest_deployment_id, latest_deployment_url, latest_commit, updated_at
    FROM service_environments WHERE NOT EXISTS (SELECT 1 FROM service_monitoring_migrations WHERE version = 1);

    INSERT OR IGNORE INTO global_service_domains (
      id, service_id, environment_id, environment_name, domain, url, kind, enabled,
      last_status, last_status_code, last_response_ms, last_checked_at, last_error, created_at, updated_at
    )
    SELECT id, service_id, environment_id, environment_name, domain, url, kind, enabled,
      last_status, last_status_code, last_response_ms, last_checked_at, last_error, created_at, updated_at
    FROM service_domains WHERE NOT EXISTS (SELECT 1 FROM service_monitoring_migrations WHERE version = 1);

    INSERT OR IGNORE INTO global_service_monitor_checks (id, service_id, domain_id, status, status_code, response_ms, checked_at, error_message)
    SELECT checks.id, checks.service_id, global_domains.id, checks.status, checks.status_code, checks.response_ms, checks.checked_at, checks.error_message
    FROM service_monitor_checks checks
    INNER JOIN global_services services ON services.id = checks.service_id
    INNER JOIN service_domains legacy_domains ON legacy_domains.id = checks.domain_id
    INNER JOIN global_service_domains global_domains
      ON global_domains.service_id = checks.service_id
      AND global_domains.domain = legacy_domains.domain
      AND global_domains.environment_name = legacy_domains.environment_name
    WHERE NOT EXISTS (SELECT 1 FROM service_monitoring_migrations WHERE version = 1);

    INSERT OR IGNORE INTO service_monitoring_migrations (version) VALUES (1);

    CREATE INDEX IF NOT EXISTS idx_project_services_project ON project_services(project_id);
    CREATE INDEX IF NOT EXISTS idx_service_domains_project ON service_domains(project_id);
    CREATE INDEX IF NOT EXISTS idx_service_monitor_checks_project_checked ON service_monitor_checks(project_id, checked_at);
    CREATE INDEX IF NOT EXISTS idx_global_services_connection ON global_services(connection_id);
    CREATE INDEX IF NOT EXISTS idx_global_service_domains_service ON global_service_domains(service_id);
    CREATE INDEX IF NOT EXISTS idx_global_service_monitor_checks_checked ON global_service_monitor_checks(checked_at);
    CREATE INDEX IF NOT EXISTS idx_global_service_deployments_service_created ON global_service_deployments(service_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_project_service_bindings_project ON project_service_bindings(project_id);
  `)

  addColumnIfMissing(db, 'global_service_connections', 'project_id', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing(db, 'global_services', 'project_id', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing(db, 'global_services', 'locally_unbound', 'INTEGER NOT NULL DEFAULT 0')
  addColumnIfMissing(db, 'global_service_domains', 'locally_removed', 'INTEGER NOT NULL DEFAULT 0')
  addColumnIfMissing(db, 'global_service_connections', 'auth_method', "TEXT NOT NULL DEFAULT 'token'")
  migrateRailwayOAuthTable(db)

  addColumnIfMissing(db, 'project_services', 'external_project_name', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing(db, 'project_services', 'external_project_alias', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing(db, 'global_services', 'external_project_name', "TEXT NOT NULL DEFAULT ''")
  addColumnIfMissing(db, 'global_services', 'external_project_alias', "TEXT NOT NULL DEFAULT ''")
}

function addColumnIfMissing(db: DatabaseLike, table: string, column: string, definition: string): void {
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  } catch (error) {
    if (!String(error).toLowerCase().includes('duplicate column')) {
      throw error
    }
  }
}

function mapConnectionRow(row: Record<string, unknown>, db?: DatabaseLike): ServiceConnectionRecord {
  const token = String(row.token ?? '')
  const authMethod = row.auth_method === 'oauth' && row.provider === 'railway' ? 'oauth' : 'token'
  const oauth = authMethod === 'oauth' && db ? getRailwayOAuthManager(db).summary(String(row.id)) : undefined

  return {
    id: String(row.id),
    projectId: String(row.project_id ?? ''),
    provider: normalizeProvider(String(row.provider)),
    name: String(row.name ?? ''),
    token: '',
    tokenConfigured: authMethod === 'oauth' ? oauth?.status === 'connected' : Boolean(token),
    authMethod,
    ...(oauth ? { oauth } : {}),
    teamId: String(row.team_id ?? ''),
    workspaceId: String(row.workspace_id ?? ''),
    railwayTokenType: normalizeRailwayTokenType(row.railway_token_type),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? '')
  }
}

type ServiceConnectionSecret = ServiceConnectionRecord & { resolveToken?: () => Promise<string>; onUnauthorized?: () => void }

function mapConnectionSecretRow(row: Record<string, unknown>, db: DatabaseLike): ServiceConnectionSecret {
  return {
    ...mapConnectionRow(row, db),
    token: row.auth_method === 'oauth' ? '' : String(row.token ?? ''),
    ...(row.auth_method === 'oauth' ? {
      resolveToken: () => getRailwayOAuthManager(db).accessToken(String(row.id)),
      onUnauthorized: () => getRailwayOAuthManager(db).disconnect(String(row.id))
    } : {})
  }
}

export function listServiceConnections(db: DatabaseLike, projectId?: string): ServiceConnectionRecord[] {
  return db
    .prepare('SELECT * FROM global_service_connections ORDER BY created_at ASC')
    .all()
    .filter((row) => projectId === undefined || String((row as Record<string, unknown>).project_id ?? '') === projectId)
    .map((row) => mapConnectionRow(row as Record<string, unknown>, db))
}

function getServiceConnectionSecret(db: DatabaseLike, connectionId: string): ServiceConnectionSecret | null {
  const row = db.prepare('SELECT * FROM global_service_connections WHERE id = ?').get(connectionId) as Record<string, unknown> | undefined

  return row ? mapConnectionSecretRow(row, db) : null
}

export function saveServiceConnection(db: DatabaseLike, input: ServiceConnectionInput): ServiceConnectionRecord {
  const provider = normalizeProvider(input.provider)
  const name = trimText(input.name) || (provider === 'vercel' ? 'Vercel' : 'Railway')
  const editing = input.id ? getServiceConnectionSecret(db, input.id) : null
  const projectId = trimText(input.projectId) || editing?.projectId || ''
  if (projectId) assertProjectExists(db, projectId)
  if (editing?.projectId && editing.projectId !== projectId) throw new Error('不能修改其他项目的平台连接')
  const id = editing?.id ?? input.id ?? createId('service-connection')
  const authMethod = provider === 'railway' ? input.authMethod ?? editing?.authMethod ?? 'token' : 'token'
  const token = authMethod === 'oauth' ? '' : input.token === undefined ? editing?.token ?? '' : trimText(input.token)
  const now = nowIso()

  if (editing) {
    db.prepare(
      `
      UPDATE global_service_connections
      SET provider = ?, name = ?, token = ?, team_id = ?, workspace_id = ?, railway_token_type = ?, updated_at = ?
      WHERE id = ?
    `
    ).run(provider, name, token, trimText(input.teamId), trimText(input.workspaceId), normalizeRailwayTokenType(input.railwayTokenType), now, id)
  } else {
    db.prepare(
      `
      INSERT INTO global_service_connections (id, provider, name, token, team_id, workspace_id, railway_token_type, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(id, provider, name, token, trimText(input.teamId), trimText(input.workspaceId), normalizeRailwayTokenType(input.railwayTokenType), now, now)
  }

  db.prepare('UPDATE global_service_connections SET auth_method = ? WHERE id = ?').run(authMethod, id)
  if (projectId) db.prepare('UPDATE global_service_connections SET project_id = ? WHERE id = ?').run(projectId, id)
  if (editing?.authMethod === 'oauth' && authMethod !== 'oauth') getRailwayOAuthManager(db).disconnect(id, true)

  const row = db.prepare('SELECT * FROM global_service_connections WHERE id = ?').get(id)

  if (!row) {
    throw new Error('服务连接保存失败')
  }

  return mapConnectionRow(row as Record<string, unknown>, db)
}

function deleteGlobalService(db: DatabaseLike, serviceId: string): void {
  db.prepare('DELETE FROM project_service_bindings WHERE service_id = ?').run(serviceId)
  db.prepare('DELETE FROM global_service_monitor_checks WHERE service_id = ?').run(serviceId)
  db.prepare('DELETE FROM global_service_deployments WHERE service_id = ?').run(serviceId)
  db.prepare('DELETE FROM global_service_domains WHERE service_id = ?').run(serviceId)
  db.prepare('DELETE FROM global_service_environments WHERE service_id = ?').run(serviceId)
  db.prepare('DELETE FROM global_services WHERE id = ?').run(serviceId)
}

export function deleteServiceConnection(db: DatabaseLike, connectionId: string): ServiceConnectionRecord[] {
  const connection = getServiceConnectionSecret(db, connectionId)

  if (!connection) {
    throw new Error('服务连接不存在')
  }
  if (connection.authMethod === 'oauth') getRailwayOAuthManager(db).disconnect(connectionId, true)

  const services = db.prepare('SELECT id FROM global_services WHERE connection_id = ?').all(connectionId) as Array<Record<string, unknown>>

  for (const service of services) {
    deleteGlobalService(db, String(service.id))
  }

  db.prepare('DELETE FROM global_service_connections WHERE id = ?').run(connectionId)

  return listServiceConnections(db, connection.projectId || undefined)
}

function mapEnvironmentRow(row: Record<string, unknown>): ProjectServiceEnvironmentRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id ?? ''),
    serviceId: String(row.service_id),
    provider: normalizeProvider(String(row.provider)),
    name: String(row.name ?? ''),
    externalEnvironmentId: String(row.external_environment_id ?? ''),
    status: String(row.status ?? ''),
    deploymentStatus: String(row.deployment_status ?? ''),
    latestDeploymentId: String(row.latest_deployment_id ?? ''),
    latestDeploymentUrl: String(row.latest_deployment_url ?? ''),
    latestCommit: String(row.latest_commit ?? ''),
    updatedAt: String(row.updated_at ?? '')
  }
}

function mapDomainRow(row: Record<string, unknown>): ProjectServiceDomainRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id ?? ''),
    serviceId: String(row.service_id),
    environmentId: String(row.environment_id ?? ''),
    environmentName: String(row.environment_name ?? ''),
    domain: String(row.domain ?? ''),
    url: String(row.url ?? ''),
    kind: normalizeDomainKind(row.kind),
    enabled: Boolean(row.enabled),
    lastStatus: classifyMonitorStatusValue(row.last_status),
    lastStatusCode: Number(row.last_status_code ?? 0),
    lastResponseMs: Number(row.last_response_ms ?? 0),
    lastCheckedAt: String(row.last_checked_at ?? ''),
    lastError: String(row.last_error ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? '')
  }
}

function classifyMonitorStatusValue(value: unknown): ServiceMonitorStatus {
  return value === 'online' || value === 'degraded' || value === 'offline' || value === 'unknown' ? value : 'unknown'
}

function mapServiceRow(db: DatabaseLike, row: Record<string, unknown>): ProjectServiceRecord {
  const serviceId = String(row.id)
  const boundProjectId = String(row.bound_project_id ?? row.project_id ?? '')
  const boundRepositoryId = String(row.bound_repository_id ?? row.repository_id ?? '')
  const domains: ProjectServiceDomainRecord[] = []
  const locallyRemovedDomains: ProjectServiceDomainRecord[] = []
  const rows = db.prepare('SELECT * FROM global_service_domains WHERE service_id = ? ORDER BY domain ASC').all(serviceId)
  for (const value of rows) {
    const domain = value as Record<string, unknown>
    const target = domain.locally_removed ? locallyRemovedDomains : domains
    target.push(mapDomainRow(domain))
  }

  return {
    id: serviceId,
    projectId: boundProjectId,
    provider: normalizeProvider(String(row.provider)),
    connectionId: String(row.connection_id ?? ''),
    repositoryId: boundRepositoryId,
    name: String(row.name ?? ''),
    externalProjectId: String(row.external_project_id ?? ''),
    externalProjectName: String(row.external_project_name ?? ''),
    externalProjectAlias: String(row.external_project_alias ?? ''),
    externalServiceId: String(row.external_service_id ?? ''),
    defaultEnvironment: String(row.default_environment ?? ''),
    healthPath: String(row.health_path ?? '/'),
    enabled: Boolean(row.enabled),
    lastSyncedAt: String(row.last_synced_at ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    environments: db
      .prepare('SELECT * FROM global_service_environments WHERE service_id = ? ORDER BY name ASC')
      .all(serviceId)
      .map((environmentRow) => mapEnvironmentRow(environmentRow as Record<string, unknown>)),
    domains,
    ...(locallyRemovedDomains.length ? { locallyRemovedDomains } : {})
  }
}

function parseDeploymentMeta(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }

  if (typeof value !== 'string' || !value.trim()) {
    return {}
  }

  try {
    const parsed = JSON.parse(value)

    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function stringMetaField(meta: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = meta[key]

    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value)
    }
  }

  return ''
}

function booleanMetaField(meta: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = meta[key]

    if (typeof value === 'boolean') {
      return value
    }

    if (typeof value === 'string' && value.trim()) {
      const normalized = value.trim().toLowerCase()

      if (normalized === 'true') {
        return true
      }

      if (normalized === 'false') {
        return false
      }
    }
  }

  return undefined
}

function mapDeploymentCacheRow(row: Record<string, unknown>): CachedServiceDeploymentRecord {
  const meta = parseDeploymentMeta(row.meta_json)
  const deployment: CachedServiceDeploymentRecord = {
    id: String(row.id ?? ''),
    url: String(row.url ?? ''),
    target: String(row.target ?? ''),
    state: String(row.state ?? ''),
    createdAt: String(row.created_at ?? ''),
    readyAt: String(row.ready_at ?? ''),
    creator: String(row.creator ?? ''),
    meta,
    commitSha: String(row.commit_sha ?? '')
  }
  const environmentId = stringMetaField(meta, 'railwayEnvironmentId', 'environmentId')
  const projectId = stringMetaField(meta, 'railwayProjectId', 'projectId')
  const providerServiceId = stringMetaField(meta, 'railwayServiceId', 'serviceId')
  const canRedeploy = booleanMetaField(meta, 'railwayCanRedeploy', 'canRedeploy')
  const canRollback = booleanMetaField(meta, 'railwayCanRollback', 'canRollback')
  const deploymentStopped = booleanMetaField(meta, 'railwayDeploymentStopped', 'deploymentStopped')

  if (environmentId) {
    deployment.environmentId = environmentId
  }

  if (projectId) {
    deployment.projectId = projectId
  }

  if (providerServiceId) {
    deployment.serviceId = providerServiceId
  }

  if (canRedeploy !== undefined) {
    deployment.canRedeploy = canRedeploy
  }

  if (canRollback !== undefined) {
    deployment.canRollback = canRollback
  }

  if (deploymentStopped !== undefined) {
    deployment.deploymentStopped = deploymentStopped
  }

  return deployment
}

function getDeploymentLimit(options: ServiceDeploymentListOptions = {}): number {
  const limit = Number(options.limit ?? 20)

  return Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 100) : 20
}

function cacheServiceDeployments(db: DatabaseLike, serviceId: string, deployments: ServiceDeploymentSummary[]): void {
  const cachedAt = nowIso()
  const statement = db.prepare(
    `
    INSERT INTO global_service_deployments (
      id, service_id, url, target, state, created_at, ready_at, creator, meta_json, commit_sha, cached_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(service_id, id) DO UPDATE SET
      url = excluded.url,
      target = excluded.target,
      state = excluded.state,
      created_at = excluded.created_at,
      ready_at = excluded.ready_at,
      creator = excluded.creator,
      meta_json = excluded.meta_json,
      commit_sha = excluded.commit_sha,
      cached_at = excluded.cached_at
  `
  )

  for (const deployment of deployments) {
    if (!deployment.id) {
      continue
    }
    const deploymentMeta = {
      ...(deployment.meta ?? {}),
      ...(deployment.environmentId ? { railwayEnvironmentId: deployment.environmentId } : {}),
      ...(deployment.projectId ? { railwayProjectId: deployment.projectId } : {}),
      ...(deployment.serviceId ? { railwayServiceId: deployment.serviceId } : {}),
      ...(deployment.canRedeploy !== undefined ? { railwayCanRedeploy: deployment.canRedeploy } : {}),
      ...(deployment.canRollback !== undefined ? { railwayCanRollback: deployment.canRollback } : {}),
      ...(deployment.deploymentStopped !== undefined ? { railwayDeploymentStopped: deployment.deploymentStopped } : {})
    }

    statement.run(
      deployment.id,
      serviceId,
      deployment.url,
      deployment.target,
      deployment.state,
      deployment.createdAt,
      deployment.readyAt,
      deployment.creator,
      JSON.stringify(deploymentMeta),
      deployment.commitSha,
      cachedAt
    )
  }
}

export function listCachedServiceDeployments(
  db: DatabaseLike,
  serviceId: string,
  options: ServiceDeploymentListOptions = {}
): CachedServiceDeploymentRecord[] {
  const service = getProjectService(db, serviceId)

  if (!service) {
    throw new Error('服务不存在')
  }

  const limit = getDeploymentLimit(options)
  const target = trimText(options.target)
  const rows = target
    ? db
        .prepare(
          `
          SELECT * FROM global_service_deployments
          WHERE service_id = ? AND target = ?
          ORDER BY created_at DESC
          LIMIT ?
        `
        )
        .all(serviceId, target, limit)
    : db
        .prepare(
          `
          SELECT * FROM global_service_deployments
          WHERE service_id = ?
          ORDER BY created_at DESC
          LIMIT ?
        `
        )
        .all(serviceId, limit)

  return rows.map((row) => mapDeploymentCacheRow(row as Record<string, unknown>))
}

export function listProjectServices(db: DatabaseLike, projectId: string): ProjectServiceRecord[] {
  return db
    .prepare(
      `
      SELECT services.*, bindings.project_id AS bound_project_id, bindings.repository_id AS bound_repository_id
      FROM global_services services
      INNER JOIN project_service_bindings bindings ON bindings.service_id = services.id
      WHERE bindings.project_id = ? AND services.locally_unbound = 0
      ORDER BY services.created_at ASC
    `
    )
    .all(projectId)
    .map((row) => mapServiceRow(db, row as Record<string, unknown>))
}

function allServiceRows(db: DatabaseLike): Record<string, unknown>[] {
  return db
    .prepare("SELECT services.*, services.project_id AS bound_project_id, services.repository_id AS bound_repository_id FROM global_services services ORDER BY services.created_at ASC")
    .all() as Record<string, unknown>[]
}

export function listAllProjectServices(db: DatabaseLike): ProjectServiceRecord[] {
  return allServiceRows(db).filter(row => !row.locally_unbound).map(row => mapServiceRow(db, row))
}

export function listUnboundProjectServices(db: DatabaseLike, projectId: string): ProjectServiceRecord[] {
  assertProjectExists(db, projectId)
  return db.prepare('SELECT * FROM global_services WHERE project_id = ? AND locally_unbound = 1 ORDER BY name')
    .all(projectId).map(row => mapServiceRow(db, row as Record<string, unknown>))
}

function getServiceRow(db: DatabaseLike, serviceId: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM global_services WHERE id = ?').get(serviceId) as Record<string, unknown> | undefined
}

function getProjectService(db: DatabaseLike, serviceId: string): ProjectServiceRecord | null {
  const row = getServiceRow(db, serviceId)
  return row && !row.locally_unbound ? mapServiceRow(db, row) : null
}

function replaceServiceEnvironments(db: DatabaseLike, service: ProjectServiceRecord, environments: ProjectServiceEnvironmentInput[]): Map<string, string> {
  const now = nowIso()
  const environmentIds = new Map<string, string>()

  db.prepare('DELETE FROM global_service_environments WHERE service_id = ?').run(service.id)

  for (const environmentInput of environments) {
    const name = trimText(environmentInput.name) || 'production'
    const id = createId('service-env')

    environmentIds.set(name, id)
    db.prepare(
      `
      INSERT INTO global_service_environments (
        id, service_id, provider, name, external_environment_id, status, deployment_status,
        latest_deployment_id, latest_deployment_url, latest_commit, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      id,
      service.id,
      service.provider,
      name,
      trimText(environmentInput.externalEnvironmentId),
      trimText(environmentInput.status),
      trimText(environmentInput.deploymentStatus),
      trimText(environmentInput.latestDeploymentId),
      trimText(environmentInput.latestDeploymentUrl),
      trimText(environmentInput.latestCommit),
      now
    )
  }

  return environmentIds
}

function locallyRemoved(service: ProjectServiceRecord, input: ProjectServiceDomainInput): boolean {
  // Vercel's full discovery omits the environment returned by incremental refresh.
  return service.locallyRemovedDomains?.some(domain =>
    domain.domain.toLowerCase() === normalizeDomainValue(input.domain).toLowerCase() &&
    (service.provider === 'vercel' || domain.environmentName === trimText(input.environmentName))
  ) ?? false
}

export function saveProjectService(db: DatabaseLike, input: ProjectServiceInput): ProjectServiceRecord {
  if (input.projectId) {
    assertProjectExists(db, input.projectId)
  }

  const provider = normalizeProvider(input.provider)
  const name = trimText(input.name)

  if (!name) {
    throw new Error('请输入服务名称')
  }

  const row = input.id ? getServiceRow(db, input.id) : undefined
  if (row?.locally_unbound) throw new Error('服务已解绑，请先在运行配置中重新绑定')
  const editing = row ? mapServiceRow(db, row) : null
  const connection = input.connectionId ? getServiceConnectionSecret(db, input.connectionId) : null
  const projectId = trimText(input.projectId) || editing?.projectId || connection?.projectId || ''
  if (editing?.projectId && editing.projectId !== projectId) throw new Error('不能修改其他项目的服务')
  if (connection?.projectId && connection.projectId !== projectId) throw new Error('请选择当前项目的平台连接')
  if (connection && connection.provider !== provider) throw new Error('平台连接与服务类型不一致')
  const id = editing?.id ?? input.id ?? createId('project-service')
  const now = nowIso()
  const healthPath = normalizeHealthPath(input.healthPath)
  const externalProjectAlias = input.externalProjectAlias === undefined ? editing?.externalProjectAlias ?? '' : trimText(input.externalProjectAlias)

  if (editing) {
    db.prepare(
      `
      UPDATE global_services
      SET provider = ?, connection_id = ?, repository_id = ?, name = ?, external_project_id = ?,
          external_project_name = ?, external_project_alias = ?, external_service_id = ?, default_environment = ?, health_path = ?, enabled = ?, last_synced_at = ?, updated_at = ?
      WHERE id = ?
    `
    ).run(
      provider,
      trimText(input.connectionId),
      trimText(input.repositoryId),
      name,
      trimText(input.externalProjectId),
      trimText(input.externalProjectName),
      externalProjectAlias,
      trimText(input.externalServiceId),
      trimText(input.defaultEnvironment),
      healthPath,
      input.enabled === false ? 0 : 1,
      trimText(input.lastSyncedAt) || editing.lastSyncedAt,
      now,
      id
    )
  } else {
    db.prepare(
      `
      INSERT INTO global_services (
        id, provider, connection_id, repository_id, name, external_project_id, external_project_name, external_project_alias, external_service_id,
        default_environment, health_path, enabled, last_synced_at, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      id,
      provider,
      trimText(input.connectionId),
      trimText(input.repositoryId),
      name,
      trimText(input.externalProjectId),
      trimText(input.externalProjectName),
      externalProjectAlias,
      trimText(input.externalServiceId),
      trimText(input.defaultEnvironment),
      healthPath,
      input.enabled === false ? 0 : 1,
      trimText(input.lastSyncedAt),
      now,
      now
    )
  }

  if (projectId) db.prepare('UPDATE global_services SET project_id = ? WHERE id = ?').run(projectId, id)
  const service = getProjectService(db, id)

  if (!service) {
    throw new Error('服务保存失败')
  }

  const environmentIds = replaceServiceEnvironments(db, service, input.environments ?? [])
  reconcileServiceDomains(db, service, input.domains ?? [], environmentIds)

  if (projectId) {
    bindProjectService(db, { projectId, serviceId: id, repositoryId: input.repositoryId ?? editing?.repositoryId })
    return listProjectServices(db, projectId).find((item) => item.id === id) as ProjectServiceRecord
  }

  return getProjectService(db, id) as ProjectServiceRecord
}

function inferVercelGitSource(remoteUrl: string, branch?: string): VercelGitSource | undefined {
  const trimmed = remoteUrl.trim()
  const match = trimmed.match(/(?:git@|https?:\/\/)(github\.com|gitlab\.com|bitbucket\.org)[:/]([^/]+\/[^/]+?)(?:\.git)?$/i)
  if (!match) return undefined
  const type = match[1].toLowerCase() === 'github.com' ? 'github' : match[1].toLowerCase() === 'gitlab.com' ? 'gitlab' : 'bitbucket'
  return { type, repo: match[2], ...(branch?.trim() ? { ref: branch.trim() } : {}) }
}

export async function createVercelProjectDeploymentService(
  db: DatabaseLike,
  input: VercelProjectDeploymentServiceInput,
  fetcher: ServiceProviderFetch = fetch
): Promise<ProjectServiceRecord> {
  const connection = getServiceConnectionSecret(db, input.connectionId)
  if (!connection?.token && connection?.authMethod !== 'oauth') throw new Error('请先配置 Vercel Token')
  if (connection.projectId && connection.projectId !== input.projectId) throw new Error('请选择当前项目的平台连接')

  const created = await createVercelProject(connection, {
    name: input.name,
    framework: input.framework,
    installCommand: input.installCommand,
    buildCommand: input.buildCommand,
    outputDirectory: input.outputDirectory,
    rootDirectory: input.rootDirectory,
    nodeVersion: input.runtimeVersion,
    gitRepository: inferVercelGitSource(input.remoteUrl, input.branch)
  }, fetcher)

  return saveProjectService(db, {
    projectId: input.projectId,
    repositoryId: input.repositoryId,
    provider: 'vercel',
    connectionId: input.connectionId,
    name: created.name,
    externalProjectId: created.id,
    externalProjectName: created.name,
    defaultEnvironment: 'production',
    environments: [{ name: 'production' }]
  })
}

export async function deployVercelStaticProjectForService(
  db: DatabaseLike,
  serviceId: string,
  input: VercelStaticDeploymentInput,
  fetcher: ServiceProviderFetch = fetch
): Promise<VercelDeploymentSummary> {
  const { connection, projectId } = getVercelServiceContext(db, serviceId)
  return deployVercelStaticProject(connection, projectId, input, fetcher)
}

function changeServiceBinding(db: DatabaseLike, change: () => void): void {
  db.exec('SAVEPOINT change_service_binding')
  try {
    change()
    db.exec('RELEASE change_service_binding')
  } catch (error) {
    db.exec('ROLLBACK TO change_service_binding; RELEASE change_service_binding')
    throw error
  }
}

function requireOwnedBinding(db: DatabaseLike, { projectId, serviceId }: ProjectServiceBindingInput): { repository_id: string } {
  const binding = db.prepare(`
    SELECT b.repository_id FROM project_service_bindings b
    JOIN global_services s ON s.id = b.service_id AND s.project_id = b.project_id
    WHERE b.project_id = ? AND b.service_id = ? AND s.locally_unbound = 0
      AND NOT EXISTS (SELECT 1 FROM project_service_bindings other WHERE other.service_id = b.service_id AND other.project_id != b.project_id)
  `).get(projectId, serviceId) as { repository_id: string } | undefined
  if (!binding) throw new Error('当前项目未绑定此服务，请刷新后重试')
  return binding
}

export function unbindProjectService(db: DatabaseLike, input: ProjectServiceBindingInput): void {
  changeServiceBinding(db, () => {
    const binding = requireOwnedBinding(db, input)
    db.prepare('UPDATE global_services SET locally_unbound = 1, repository_id = ?, updated_at = ? WHERE id = ? AND project_id = ?')
      .run(binding.repository_id, nowIso(), input.serviceId, input.projectId)
    db.prepare('DELETE FROM project_service_bindings WHERE project_id = ? AND service_id = ?').run(input.projectId, input.serviceId)
  })
}

export function bindProjectService(db: DatabaseLike, input: ProjectServiceBindingInput): ProjectServiceRecord[] {
  assertProjectExists(db, input.projectId)
  const row = getServiceRow(db, input.serviceId)
  if (!row) throw new Error('服务不存在')
  if (row.project_id && row.project_id !== input.projectId) throw new Error('不能绑定其他项目的服务')

  const now = nowIso()
  const repositoryId = trimText(input.repositoryId ?? row.repository_id)
  const bind = () => db.prepare(`
    INSERT INTO project_service_bindings (project_id, service_id, repository_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(project_id, service_id) DO UPDATE SET repository_id = excluded.repository_id, updated_at = excluded.updated_at
  `).run(input.projectId, input.serviceId, repositoryId, now, now)
  if (row.locally_unbound) {
    changeServiceBinding(db, () => {
      bind()
      db.prepare('UPDATE global_services SET locally_unbound = 0, repository_id = ?, updated_at = ? WHERE id = ? AND project_id = ?')
        .run(repositoryId, now, input.serviceId, input.projectId)
    })
  } else {
    bind()
  }

  return listProjectServices(db, input.projectId)
}

function setLocalDomainRemoval(db: DatabaseLike, input: LocalServiceDomainInput, removed: boolean): ProjectServiceRecord {
  const binding = requireOwnedBinding(db, input)
  const row = getServiceRow(db, input.serviceId)!
  const domain = db.prepare('SELECT locally_removed FROM global_service_domains WHERE id = ? AND service_id = ?')
    .get(input.domainId, input.serviceId) as { locally_removed: number } | undefined
  if (!domain || Boolean(domain.locally_removed) === removed) throw new Error('域名配置已变更，请刷新后重试')
  db.prepare(`UPDATE global_service_domains SET locally_removed = ?, updated_at = ?,
    environment_id = COALESCE((SELECT id FROM global_service_environments WHERE service_id = ? AND name = global_service_domains.environment_name), '')
    WHERE id = ? AND service_id = ?`).run(removed ? 1 : 0, nowIso(), input.serviceId, input.domainId, input.serviceId)
  return mapServiceRow(db, { ...row, bound_repository_id: binding.repository_id })
}

export function removeLocalServiceDomain(db: DatabaseLike, input: LocalServiceDomainInput): ProjectServiceRecord {
  return setLocalDomainRemoval(db, input, true)
}

export function restoreLocalServiceDomain(db: DatabaseLike, input: LocalServiceDomainInput): ProjectServiceRecord {
  return setLocalDomainRemoval(db, input, false)
}

export function saveServiceExternalProjectAlias(db: DatabaseLike, input: ServiceExternalProjectAliasInput): ProjectServiceRecord[] {
  const provider = normalizeProvider(input.provider)
  const externalProjectId = trimText(input.externalProjectId)

  if (!externalProjectId) {
    throw new Error('缺少平台项目 ID')
  }

  db.prepare(
    `
    UPDATE global_services
    SET external_project_alias = ?, updated_at = ?
    WHERE provider = ? AND external_project_id = ?${input.projectId ? ' AND project_id = ?' : ''}
  `
  ).run(trimText(input.alias), nowIso(), provider, externalProjectId, ...(input.projectId ? [input.projectId] : []))

  return input.projectId ? listProjectServices(db, input.projectId) : listAllProjectServices(db)
}

export function recordServiceMonitorCheck(db: DatabaseLike, input: ServiceMonitorCheckInput): ServiceMonitorCheckRecord {
  const checkedAt = input.checkedAt || nowIso()
  const id = createId('service-check')
  const status = classifyMonitorStatusValue(input.status)

  db.prepare(
    `
    INSERT INTO global_service_monitor_checks (id, service_id, domain_id, status, status_code, response_ms, checked_at, error_message)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `
  ).run(id, input.serviceId, input.domainId, status, input.statusCode, input.responseMs, checkedAt, input.errorMessage ?? '')
  db.prepare(
    `
    UPDATE global_service_domains
    SET last_status = ?, last_status_code = ?, last_response_ms = ?, last_checked_at = ?, last_error = ?, updated_at = ?
    WHERE service_id = ? AND id = ?
  `
  ).run(status, input.statusCode, input.responseMs, checkedAt, input.errorMessage ?? '', nowIso(), input.serviceId, input.domainId)

  return {
    id,
    projectId: input.projectId,
    serviceId: input.serviceId,
    domainId: input.domainId,
    status,
    statusCode: input.statusCode,
    responseMs: input.responseMs,
    checkedAt,
    errorMessage: input.errorMessage ?? ''
  }
}

function mapMonitorCheckRow(row: Record<string, unknown>): ServiceMonitorCheckRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    serviceId: String(row.service_id),
    domainId: String(row.domain_id),
    status: classifyMonitorStatusValue(row.status),
    statusCode: Number(row.status_code ?? 0),
    responseMs: Number(row.response_ms ?? 0),
    checkedAt: String(row.checked_at ?? ''),
    errorMessage: String(row.error_message ?? '')
  }
}

export function listServiceMonitorHistory(db: DatabaseLike, projectId: string, days = 30): ServiceMonitorCheckRecord[] {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

  return db
    .prepare(
      `
      SELECT checks.*, bindings.project_id AS project_id
      FROM global_service_monitor_checks checks
      INNER JOIN project_service_bindings bindings ON bindings.service_id = checks.service_id
      INNER JOIN global_service_domains d ON d.id = checks.domain_id AND d.locally_removed = 0
      WHERE bindings.project_id = ? AND checks.checked_at >= ?
      ORDER BY checks.checked_at DESC
    `
    )
    .all(projectId, since)
    .map((row) => mapMonitorCheckRow(row as Record<string, unknown>))
}

export function listAllServiceMonitorHistory(db: DatabaseLike, days = 30): ServiceMonitorCheckRecord[] {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

  return db
    .prepare(`SELECT checks.*, '' AS project_id FROM global_service_monitor_checks checks
      JOIN global_services s ON s.id = checks.service_id AND s.locally_unbound = 0
      JOIN global_service_domains d ON d.id = checks.domain_id AND d.locally_removed = 0
      WHERE checks.checked_at >= ? ORDER BY checks.checked_at DESC`)
    .all(since)
    .map((row) => mapMonitorCheckRow(row as Record<string, unknown>))
}

export function deleteOldServiceMonitorHistory(db: DatabaseLike, cutoffIso: string): void {
  db.prepare('DELETE FROM global_service_monitor_checks WHERE checked_at < ?').run(cutoffIso)
}

export function listLatestServiceMonitorChecks(db: DatabaseLike, projectId: string): ServiceMonitorCheckRecord[] {
  return db
    .prepare(
      `
      SELECT checks.*, bindings.project_id AS project_id
      FROM global_service_monitor_checks checks
      INNER JOIN project_service_bindings bindings ON bindings.service_id = checks.service_id
      INNER JOIN global_service_domains d ON d.id = checks.domain_id AND d.locally_removed = 0
      INNER JOIN (
        SELECT domain_id, MAX(checked_at) AS checked_at
        FROM global_service_monitor_checks
        GROUP BY domain_id
      ) latest ON latest.domain_id = checks.domain_id AND latest.checked_at = checks.checked_at
      WHERE bindings.project_id = ?
      ORDER BY checks.checked_at DESC
    `
    )
    .all(projectId)
    .map((row) => mapMonitorCheckRow(row as Record<string, unknown>))
}

function providerSnapshotToProjectServiceInput(
  connectionId: string,
  snapshot: ProviderServiceSnapshot,
  existing?: ProjectServiceRecord
): ProjectServiceInput {
  const manualDomains =
    existing?.domains
      .filter((domain) => domain.kind === 'manual')
      .filter((domain) => !snapshot.domains.some((snapshotDomain) => normalizeDomainValue(snapshotDomain.domain) === domain.domain))
      .map((domain): ProjectServiceDomainInput => ({
        domain: domain.domain,
        environmentName: domain.environmentName,
        kind: 'manual',
        enabled: domain.enabled
      })) ?? []

  return {
    id: existing?.id,
    provider: snapshot.provider,
    connectionId,
    repositoryId: existing?.repositoryId,
    name: snapshot.name,
    externalProjectId: snapshot.externalProjectId,
    externalProjectName: snapshot.externalProjectName,
    externalProjectAlias: existing?.externalProjectAlias,
    externalServiceId: snapshot.externalServiceId,
    defaultEnvironment: existing?.defaultEnvironment,
    healthPath: existing?.healthPath || '/',
    enabled: existing?.enabled ?? true,
    lastSyncedAt: nowIso(),
    environments: snapshot.environments,
    domains: [...snapshot.domains.filter((domain) => snapshot.provider === 'railway' || domain.kind !== 'generated'), ...manualDomains]
  }
}

export function upsertProviderServiceSnapshot(
  db: DatabaseLike,
  connectionId: string,
  snapshot: ProviderServiceSnapshot
): ProjectServiceRecord | null {
  // Look up detached rows too, so a late sync cannot recreate a binding or a duplicate service.
  const row = allServiceRows(db).find(
    item => item.provider === snapshot.provider && item.connection_id === connectionId &&
      item.external_project_id === snapshot.externalProjectId && item.external_service_id === (snapshot.externalServiceId ?? '')
  )
  if (row?.locally_unbound) return null
  const existing = row ? mapServiceRow(db, row) : undefined
  const connection = getServiceConnectionSecret(db, connectionId)
  if (!connection) return null
  return saveProjectService(db, { ...providerSnapshotToProjectServiceInput(connectionId, snapshot, existing), projectId: connection.projectId || undefined })
}

export async function syncServiceConnection(db: DatabaseLike, connectionId: string, fetcher: ServiceProviderFetch = fetch): Promise<ProjectServiceRecord[]> {
  const connection = getServiceConnectionSecret(db, connectionId)

  if (!connection) {
    throw new Error('服务连接不存在')
  }

  if (!connection.token && connection.authMethod !== 'oauth') {
    throw new Error('请先配置平台 Token')
  }

  const snapshots =
    connection.provider === 'vercel'
      ? await syncVercelProviderServices(connection, fetcher)
      : await syncRailwayProviderServices(connection, fetcher)

  return snapshots.map(snapshot => upsertProviderServiceSnapshot(db, connectionId, snapshot))
    .filter((service): service is ProjectServiceRecord => service !== null)
}

type VercelServiceContext = {
  service: ProjectServiceRecord
  connection: ServiceConnectionSecret
  projectId: string
}

type RailwayServiceContext = VercelServiceContext & {
  serviceId: string
}

function getVercelServiceContext(db: DatabaseLike, serviceId: string): VercelServiceContext {
  const service = getProjectService(db, serviceId)

  if (!service) {
    throw new Error('服务不存在')
  }

  if (service.provider !== 'vercel') {
    throw new Error('仅支持 Vercel 服务')
  }

  const projectId = trimText(service.externalProjectId)

  if (!projectId) {
    throw new Error('缺少 Vercel 项目 ID')
  }

  const connection = getServiceConnectionSecret(db, service.connectionId)

  if (!connection?.token && connection?.authMethod !== 'oauth') {
    throw new Error('请先配置 Vercel Token')
  }

  return { service, connection, projectId }
}

function getRailwayServiceContext(db: DatabaseLike, serviceId: string): RailwayServiceContext {
  const service = getProjectService(db, serviceId)

  if (!service) {
    throw new Error('服务不存在')
  }

  if (service.provider !== 'railway') {
    throw new Error('仅支持 Railway 服务')
  }

  const projectId = trimText(service.externalProjectId)

  if (!projectId) {
    throw new Error('缺少 Railway Project ID')
  }

  const railwayServiceId = trimText(service.externalServiceId)

  if (!railwayServiceId) {
    throw new Error('缺少 Railway Service ID')
  }

  const connection = getServiceConnectionSecret(db, service.connectionId)

  if (!connection?.token && connection?.authMethod !== 'oauth') {
    throw new Error('请先配置 Railway Token')
  }

  return { service, connection, projectId, serviceId: railwayServiceId }
}

async function syncServiceAndRead(db: DatabaseLike, service: ProjectServiceRecord, fetcher: ServiceProviderFetch): Promise<ProjectServiceRecord> {
  await syncServiceConnection(db, service.connectionId, fetcher)

  const refreshed = getProjectService(db, service.id)

  if (!refreshed) {
    throw new Error('服务同步后不存在')
  }

  return refreshed
}

function getRequiredDeploymentId(input: ServiceDeploymentActionInput, providerLabel: string): string {
  const deploymentId = trimText(input.deploymentId)

  if (!deploymentId) {
    throw new Error(`缺少 ${providerLabel} 部署 ID`)
  }

  return deploymentId
}

function isRailwayCancelableStatus(status: string): boolean {
  return ['BUILDING', 'DEPLOYING', 'WAITING', 'QUEUED'].includes(status.trim().toUpperCase())
}

function isRailwayStoppableDeployment(deployment: ServiceDeploymentSummary): boolean {
  return deployment.state.trim().toUpperCase() === 'SUCCESS' && deployment.deploymentStopped !== true
}

async function runRailwayDeploymentAction(
  db: DatabaseLike,
  serviceId: string,
  input: ServiceDeploymentActionInput,
  fetcher: ServiceProviderFetch
): Promise<ProjectServiceRecord> {
  const { service, connection, serviceId: railwayServiceId } = getRailwayServiceContext(db, serviceId)

  if (input.action === 'deploy') {
    const environmentId = trimText(input.environmentId)

    if (!environmentId) {
      throw new Error('缺少 Railway Environment ID')
    }

    await deployRailwayServiceInstance(connection, railwayServiceId, environmentId, fetcher)
    return syncServiceAndRead(db, service, fetcher)
  }

  const deploymentId = getRequiredDeploymentId(input, 'Railway')

  if (input.action === 'redeploy') {
    await redeployRailwayDeployment(connection, deploymentId, fetcher)
  } else if (input.action === 'restart') {
    await restartRailwayDeployment(connection, deploymentId, fetcher)
  } else if (input.action === 'rollback') {
    const deployment = await readRailwayDeployment(connection, deploymentId, fetcher)

    if (deployment.canRollback !== true) {
      throw new Error('这个 Railway 部署不支持回滚')
    }

    await rollbackRailwayDeployment(connection, deploymentId, fetcher)
  } else if (input.action === 'stop') {
    const deployment = await readRailwayDeployment(connection, deploymentId, fetcher)

    if (!isRailwayStoppableDeployment(deployment)) {
      throw new Error('只有正在运行且未停止的 Railway 部署可以停止')
    }

    await stopRailwayDeployment(connection, deploymentId, fetcher)
  } else if (input.action === 'cancel') {
    const deployment = await readRailwayDeployment(connection, deploymentId, fetcher)

    if (!isRailwayCancelableStatus(deployment.state)) {
      throw new Error('只有构建、部署、等待或排队中的 Railway 部署可以取消')
    }

    await cancelRailwayDeployment(connection, deploymentId, fetcher)
  } else {
    throw new Error('不支持的 Railway 部署操作')
  }

  return syncServiceAndRead(db, service, fetcher)
}

export async function listServiceDeployments(
  db: DatabaseLike,
  serviceId: string,
  options: ServiceDeploymentListOptions = {},
  fetcher: ServiceProviderFetch = fetch
): Promise<ServiceDeploymentSummary[]> {
  const service = getProjectService(db, serviceId)

  if (!service) {
    throw new Error('服务不存在')
  }

  if (service.provider === 'railway') {
    const context = getRailwayServiceContext(db, serviceId)
    const targetEnvironments = options.target
      ? context.service.environments.filter((environment) => environment.name === options.target || environment.externalEnvironmentId === options.target)
      : context.service.environments

    if (targetEnvironments.length === 0 && options.target) {
      return []
    }

    const deployments = (
      await Promise.all(
        (targetEnvironments.length > 0 ? targetEnvironments : [{ externalEnvironmentId: '', name: '' }]).map((environment) =>
          listRailwayDeployments(
            context.connection,
            context.projectId,
            context.serviceId,
            environment.externalEnvironmentId,
            options,
            fetcher,
            environment.name
          )
        )
      )
    ).flat()
    const sortedDeployments = deployments.sort((left, right) => right.createdAt.localeCompare(left.createdAt))

    cacheServiceDeployments(db, serviceId, sortedDeployments)

    return sortedDeployments
  }

  const { connection, projectId } = getVercelServiceContext(db, serviceId)

  const deployments = (await listVercelDeployments(connection, projectId, options, fetcher)).sort((left, right) => right.createdAt.localeCompare(left.createdAt))

  cacheServiceDeployments(db, serviceId, deployments)

  return deployments
}

const operationsInFlight = new WeakMap<DatabaseLike, Map<string, Promise<void>>>()
const operationsConnectionBackoff = new WeakMap<DatabaseLike, Map<string, number>>()

// Unlike configuration replacement, polling must preserve domain IDs and check history.
function updateOperationsEnvironments(db: DatabaseLike, service: ProjectServiceRecord, environments: ProviderServiceEnvironmentSnapshot[]): void {
  const statement = db.prepare(`INSERT INTO global_service_environments
    (id, service_id, provider, name, external_environment_id, status, deployment_status, latest_deployment_id, latest_deployment_url, latest_commit, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(service_id, name) DO UPDATE SET
    external_environment_id=excluded.external_environment_id, deployment_status=excluded.deployment_status,
    latest_deployment_id=excluded.latest_deployment_id, latest_deployment_url=excluded.latest_deployment_url, latest_commit=excluded.latest_commit, updated_at=excluded.updated_at`)
  for (const environment of environments) {
    const existing = service.environments.find(value => value.name === environment.name)
    statement.run(existing?.id || createId('service-env'), service.id, service.provider, environment.name, environment.externalEnvironmentId || '', existing?.status || '', environment.deploymentStatus || '', environment.latestDeploymentId || '', environment.latestDeploymentUrl || '', environment.latestCommit || '', nowIso())
  }
  for (const environment of service.environments) if (!environments.some(value => value.name === environment.name)) db.prepare('DELETE FROM global_service_environments WHERE id = ?').run(environment.id)
  db.prepare('UPDATE global_services SET last_synced_at = ? WHERE id = ?').run(nowIso(), service.id)
}

function updateOperationsDomains(db: DatabaseLike, service: ProjectServiceRecord, domains: ProviderServiceDomainSnapshot[]): void {
  const manual = service.domains.filter(domain => domain.kind === 'manual' && !domains.some(item => normalizeDomainValue(item.domain) === domain.domain))
  reconcileServiceDomains(db, service, [...domains, ...manual], new Map(service.environments.map(env => [env.name, env.id])), true)
}

// Reuse IDs to preserve check history. Locally removed rows stay out of both the upsert and the pruning pass.
function reconcileServiceDomains(db: DatabaseLike, service: ProjectServiceRecord, domains: ProjectServiceDomainInput[], environmentIds: Map<string, string>, incremental = false): void {
  const kept = new Set<string>()
  const statement = db.prepare(`INSERT INTO global_service_domains
    (id, service_id, environment_id, environment_name, domain, url, kind, enabled, last_status, last_status_code, last_response_ms, last_checked_at, last_error, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
    environment_id=excluded.environment_id, environment_name=excluded.environment_name, domain=excluded.domain,
    url=excluded.url, kind=excluded.kind, enabled=excluded.enabled, last_status=excluded.last_status, last_status_code=excluded.last_status_code,
    last_response_ms=excluded.last_response_ms, last_checked_at=excluded.last_checked_at, last_error=excluded.last_error, updated_at=excluded.updated_at`)
  for (const input of domains) {
    if (locallyRemoved(service, input)) continue
    const domain = normalizeDomainValue(input.domain)
    const name = trimText(input.environmentName)
    const matches = service.domains.filter(value => value.domain.toLowerCase() === domain.toLowerCase())
    const existing = matches.find(value => value.environmentName === name)
      ?? (service.provider === 'vercel' ? matches.find(value => !kept.has(value.id) && (!name || !value.environmentName)) : undefined)
    const id = existing?.id || createId('service-domain')
    if (kept.has(id)) continue
    kept.add(id)
    const url = trimText(input.url) || buildServiceHealthUrl(domain, service.healthPath)
    const health = existing?.url === url ? existing : undefined
    const enabled = input.enabled !== false && (!incremental || existing?.enabled !== false)
    const kind = incremental ? input.kind || 'custom' : normalizeDomainKind(input.kind)
    statement.run(id, service.id, environmentIds.get(name) || '', name, domain, url, kind, enabled ? 1 : 0,
      health?.lastStatus || 'unknown', health?.lastStatusCode || 0, health?.lastResponseMs || 0, health?.lastCheckedAt || '', health?.lastError || '', existing?.createdAt || nowIso(), nowIso())
  }
  for (const domain of service.domains) if (!kept.has(domain.id)) db.prepare('DELETE FROM global_service_domains WHERE id = ?').run(domain.id)
}

function operationsIdentity(db: DatabaseLike, serviceId: string): string {
  const service = getProjectService(db, serviceId)
  const connection = service ? getServiceConnectionSecret(db, service.connectionId) : null
  return JSON.stringify([service?.provider, service?.connectionId, service?.externalProjectId, service?.externalServiceId, connection?.updatedAt])
}

function readServiceOperations(db: DatabaseLike, serviceId: string): ServiceOperationsState {
  const row = db.prepare('SELECT state_json FROM project_service_operations WHERE service_id = ?').get(serviceId) as { state_json: string } | undefined
  if (!row) return emptyServiceOperations()
  try {
    const state = JSON.parse(row.state_json) as ServiceOperationsState
    return state.identity === operationsIdentity(db, serviceId) ? state : emptyServiceOperations()
  } catch { return emptyServiceOperations() }
}

export function readProjectOperations(db: DatabaseLike, projectId: string): ProjectOperations {
  assertProjectExists(db, projectId)
  const services = listProjectServices(db, projectId)
  return {
    projectId, services,
    deployments: Object.fromEntries(services.map(service => [service.id, listCachedServiceDeployments(db, service.id, { limit: 20 })])),
    states: Object.fromEntries(services.map(service => [service.id, readServiceOperations(db, service.id)]))
  }
}

async function refreshBoundServiceOperations(db: DatabaseLike, service: ProjectServiceRecord, force: boolean, fetcher: ServiceProviderFetch): Promise<void> {
  let flights = operationsInFlight.get(db)
  if (!flights) operationsInFlight.set(db, flights = new Map())
  const pending = flights.get(service.id)
  if (pending) return pending
  let backoff = operationsConnectionBackoff.get(db)
  if (!backoff) operationsConnectionBackoff.set(db, backoff = new Map())
  const connectionBackoff = backoff
  const run = async () => {
    const state = readServiceOperations(db, service.id)
    const identity = operationsIdentity(db, service.id)
    state.identity = identity
    const connectionKey = `${service.connectionId}:${getServiceConnectionSecret(db, service.connectionId)?.updatedAt}`
    const context = () => service.provider === 'vercel' ? getVercelServiceContext(db, service.id) : getRailwayServiceContext(db, service.id)
    const current = () => {
      const value = getProjectService(db, service.id)
      if (!value || operationsIdentity(db, service.id) !== identity) throw new Error('服务绑定已变更，请重新刷新')
      return value
    }
    const source = async (key: OperationsSource, action: () => Promise<void>) => {
      const value = state.sources[key]
      const now = Date.now()
      const retry = Math.max(Date.parse(value.retryAt) || 0, connectionBackoff.get(connectionKey) || 0)
      if (retry > now) { value.retryAt = new Date(retry).toISOString(); return }
      if (!force && value.updatedAt && now - Date.parse(value.updatedAt) < operationsRefreshMs) return
      try {
        current()
        await action()
        value.updatedAt = nowIso(); value.error = ''; value.retryAt = ''
      } catch (error) {
        const failure = error as Error & { status?: number; retryAfterMs?: number }
        value.error = failure instanceof Error ? failure.message : String(error)
        const limited = failure.status === 429 || /rate.limit|too many|429/i.test(value.error)
        const seconds = value.error.match(/(?:retry|again|wait).*?(\d+)\s*(?:seconds?|s\b)/i)?.[1]
        const retryMs = limited ? failure.retryAfterMs || (seconds ? Number(seconds) * 1000 : operationsRefreshMs) : /401|403|unauthoriz|forbidden|token|授权|权限/i.test(value.error) ? 5 * operationsRefreshMs : operationsRefreshMs
        value.retryAt = new Date(Date.now() + Math.max(1000, retryMs)).toISOString()
        if (limited) connectionBackoff.set(connectionKey, Date.parse(value.retryAt))
      }
    }
    let refreshedEnvironments: ProviderServiceEnvironmentSnapshot[] | undefined
    await source('environments', async () => {
      const { connection, projectId } = context()
      refreshedEnvironments = service.provider === 'vercel'
        ? await readVercelServiceEnvironments(connection, projectId, fetcher)
        : await readRailwayServiceEnvironments(connection, projectId, service.externalServiceId, fetcher)
      const existing = current()
      updateOperationsEnvironments(db, existing, refreshedEnvironments)
    })
    await source('deployments', async () => {
      const { connection, projectId } = context()
      const environments = current().environments
      const deployments = service.provider === 'vercel' ? await listVercelDeployments(connection, projectId, { limit: 20 }, fetcher)
        : (await Promise.all((environments.length ? environments : [{ externalEnvironmentId: '', name: '' }]).map(environment => listRailwayDeployments(connection, projectId, service.externalServiceId, environment.externalEnvironmentId, { limit: 20 }, fetcher, environment.name)))).flat()
      current()
      cacheServiceDeployments(db, service.id, deployments)
    })
    await source('production', async () => {
      const { connection, projectId } = context()
      const production = service.provider === 'vercel' ? await readVercelProductionDeployment(connection, projectId, fetcher) : null
      current()
      state.production = production
    })
    await source('domains', async () => {
      const { connection, projectId } = context()
      const domains = service.provider === 'vercel'
        ? await readVercelServiceDomains(connection, projectId, fetcher)
        : await listRailwayServiceDomains(connection, projectId, service.externalServiceId, refreshedEnvironments ?? current().environments, fetcher)
      const existing = current()
      updateOperationsDomains(db, existing, domains)
    })
    if (getProjectService(db, service.id) && operationsIdentity(db, service.id) === identity) db.prepare('INSERT INTO project_service_operations(service_id, state_json) VALUES (?, ?) ON CONFLICT(service_id) DO UPDATE SET state_json = excluded.state_json').run(service.id, JSON.stringify(state))
  }
  const promise = run().finally(() => flights!.delete(service.id))
  flights.set(service.id, promise)
  return promise
}

export async function refreshProjectOperations(db: DatabaseLike, input: { projectId: string; force?: boolean }, fetcher: ServiceProviderFetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })): Promise<ProjectOperations> {
  assertProjectExists(db, input.projectId)
  const services = listProjectServices(db, input.projectId).filter(service => service.enabled)
  for (let index = 0; index < services.length; index += 3) {
    await Promise.all(services.slice(index, index + 3).map(service => refreshBoundServiceOperations(db, service, Boolean(input.force), fetcher)))
  }
  return readProjectOperations(db, input.projectId)
}

export async function runServiceDeploymentAction(
  db: DatabaseLike,
  serviceId: string,
  input: ServiceDeploymentActionInput,
  fetcher: ServiceProviderFetch = fetch
): Promise<ProjectServiceRecord> {
  const currentService = getProjectService(db, serviceId)

  if (currentService?.provider === 'railway') {
    return runRailwayDeploymentAction(db, serviceId, input, fetcher)
  }

  const { service, connection, projectId } = getVercelServiceContext(db, serviceId)
  if (input.action === 'deploy') {
    if (!input.gitSource) {
      throw new Error('Vercel Git 部署缺少仓库来源')
    }

    await deployVercelProject(connection, projectId, input.gitSource)
  } else {
    const deploymentId = getRequiredDeploymentId(input, 'Vercel')

    if (input.action === 'redeploy') {
      await redeployVercelDeployment(connection, deploymentId, fetcher)
    } else if (input.action === 'cancel') {
      await cancelVercelDeployment(connection, deploymentId, fetcher)
    } else if (input.action === 'promote') {
      await promoteVercelDeployment(connection, projectId, deploymentId, fetcher)
    } else if (input.action === 'rollback') {
      await rollbackVercelDeployment(connection, projectId, deploymentId, input.description ?? '', fetcher)
    } else {
      throw new Error('不支持的 Vercel 部署操作')
    }
  }

  return syncServiceAndRead(db, service, fetcher)
}

export async function listServiceEnvVars(
  db: DatabaseLike,
  serviceId: string,
  fetcher: ServiceProviderFetch = fetch
): Promise<ServiceEnvVarRecord[]> {
  const service = getProjectService(db, serviceId)

  if (!service) {
    throw new Error('服务不存在')
  }

  if (service.provider === 'railway') {
    const context = getRailwayServiceContext(db, serviceId)

    return listRailwayProjectEnvVars(context.connection, context.projectId, context.serviceId, context.service.environments, fetcher)
  }

  const { connection, projectId } = getVercelServiceContext(db, serviceId)

  return listVercelProjectEnvVars(connection, projectId, fetcher)
}

export async function revealServiceEnvVar(
  db: DatabaseLike,
  serviceId: string,
  envVarId: string,
  fetcher: ServiceProviderFetch = fetch
): Promise<ServiceEnvVarRecord> {
  const service = getProjectService(db, serviceId)

  if (service?.provider === 'railway') {
    throw new Error('Railway 环境变量只支持只读查看')
  }

  const { connection, projectId } = getVercelServiceContext(db, serviceId)

  return readVercelEnvVar(connection, projectId, envVarId, fetcher)
}

export async function saveServiceEnvVar(
  db: DatabaseLike,
  serviceId: string,
  input: VercelEnvVarInput,
  fetcher: ServiceProviderFetch = fetch
): Promise<ServiceEnvVarRecord> {
  const service = getProjectService(db, serviceId)

  if (service?.provider === 'railway') {
    throw new Error('Railway 环境变量只支持只读查看')
  }

  const { connection, projectId } = getVercelServiceContext(db, serviceId)

  return saveVercelProjectEnvVar(connection, projectId, input, fetcher)
}

export async function deleteServiceEnvVar(
  db: DatabaseLike,
  serviceId: string,
  envVarId: string,
  fetcher: ServiceProviderFetch = fetch
): Promise<void> {
  const service = getProjectService(db, serviceId)

  if (service?.provider === 'railway') {
    throw new Error('Railway 环境变量只支持只读查看')
  }

  const { connection, projectId } = getVercelServiceContext(db, serviceId)

  await removeVercelProjectEnvVar(connection, projectId, envVarId, fetcher)
}

export async function addServiceDomain(
  db: DatabaseLike,
  serviceId: string,
  input: VercelDomainInput,
  fetcher: ServiceProviderFetch = fetch
): Promise<ProjectServiceRecord> {
  const { service, connection, projectId } = getVercelServiceContext(db, serviceId)
  if (locallyRemoved(service, { domain: input.name })) throw new Error('请先在「已移除域名」中恢复此域名的本地配置')
  const environment = input.environmentName ? service.environments.find((item) => item.name === input.environmentName) : null

  await addVercelProjectDomain(
    connection,
    projectId,
    {
      ...input,
      environmentName: environment?.externalEnvironmentId || input.environmentName
    },
    fetcher
  )

  return syncServiceAndRead(db, service, fetcher)
}

export async function removeServiceDomain(
  db: DatabaseLike,
  serviceId: string,
  domain: string,
  removeRedirects = false,
  fetcher: ServiceProviderFetch = fetch
): Promise<ProjectServiceRecord> {
  const { service, connection, projectId } = getVercelServiceContext(db, serviceId)

  if (locallyRemoved(service, { domain })) throw new Error('此域名已从本地移除，请刷新后重试')
  await removeVercelProjectDomain(connection, projectId, domain, removeRedirects, fetcher)

  return syncServiceAndRead(db, service, fetcher)
}

export async function verifyServiceDomain(
  db: DatabaseLike,
  serviceId: string,
  domain: string,
  fetcher: ServiceProviderFetch = fetch
): Promise<ProjectServiceRecord> {
  const { service, connection, projectId } = getVercelServiceContext(db, serviceId)

  await verifyVercelProjectDomain(connection, projectId, domain, fetcher)

  return syncServiceAndRead(db, service, fetcher)
}

export async function inspectServiceDomainConfig(
  db: DatabaseLike,
  serviceId: string,
  domain: string,
  fetcher: ServiceProviderFetch = fetch
): Promise<VercelDomainConfig> {
  const { connection, projectId } = getVercelServiceContext(db, serviceId)

  return inspectVercelDomainConfig(connection, projectId, domain, fetcher)
}

export async function listServiceEnvironmentLogs(
  db: DatabaseLike,
  serviceId: string,
  environmentName: string,
  fetcher: ServiceProviderFetch = fetch
): Promise<ServiceEnvironmentLogRecord[]> {
  const service = getProjectService(db, serviceId)

  if (!service) {
    throw new Error('服务不存在')
  }

  const environment = service.environments.find((item) => item.name === environmentName)

  if (!environment?.latestDeploymentId) {
    return []
  }

  if (service.provider === 'railway') {
    const connection = getServiceConnectionSecret(db, service.connectionId)

    if (!connection?.token && connection?.authMethod !== 'oauth') {
      throw new Error('请先配置 Railway Token')
    }

    return readRailwayDeploymentLogs(connection, environment.latestDeploymentId, fetcher)
  }

  if (service.provider !== 'vercel') {
    return []
  }

  const connection = getServiceConnectionSecret(db, service.connectionId)

  if (!connection?.token && connection?.authMethod !== 'oauth') {
    throw new Error('请先配置 Vercel Token')
  }

  return readVercelDeploymentLogs(connection, environment.latestDeploymentId, fetcher)
}

export async function listServiceRuntimeLogs(
  db: DatabaseLike,
  serviceId: string,
  environmentName: string,
  fetcher: ServiceProviderFetch = fetch,
  deploymentId?: string
): Promise<ServiceEnvironmentLogRecord[]> {
  const service = getProjectService(db, serviceId)

  if (!service) {
    throw new Error('服务不存在')
  }

  const environment = service.environments.find((item) => item.name === environmentName)
  if (deploymentId) {
    const production = readServiceOperations(db, serviceId).production
    const allowed = production?.id === deploymentId && environmentName === 'production'
      || environment?.latestDeploymentId === deploymentId
      || listCachedServiceDeployments(db, serviceId, { target: environmentName, limit: 100 }).some(deployment => deployment.id === deploymentId)
    if (!allowed) throw new Error('部署不属于当前服务与环境')
  }
  const selectedDeploymentId = deploymentId || environment?.latestDeploymentId

  if (service.provider === 'railway') {
    if (!selectedDeploymentId) {
      return []
    }

    const connection = getServiceConnectionSecret(db, service.connectionId)

    if (!connection?.token && connection?.authMethod !== 'oauth') {
      throw new Error('请先配置 Railway Token')
    }

    return readRailwayRuntimeLogs(connection, selectedDeploymentId, fetcher)
  }

  const { connection, projectId } = getVercelServiceContext(db, serviceId)

  if (!selectedDeploymentId) {
    return []
  }

  return readVercelRuntimeLogs(connection, projectId, selectedDeploymentId, fetcher)
}

export async function checkServiceDomain(
  domain: ProjectServiceDomainRecord,
  fetcher: ServiceProviderFetch = fetch,
  timeoutMs = 10000
): Promise<Omit<ServiceMonitorCheckInput, 'projectId' | 'serviceId' | 'domainId'>> {
  const startedAt = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    let response = await fetcher(domain.url, { method: 'HEAD', signal: controller.signal })

    if (!response.ok && response.status === 405) {
      response = await fetcher(domain.url, { method: 'GET', signal: controller.signal })
    }

    const responseMs = Math.max(0, Date.now() - startedAt)

    return {
      status: classifyServiceMonitorStatus(response.status),
      statusCode: response.status,
      responseMs,
      checkedAt: nowIso(),
      errorMessage: ''
    }
  } catch (error) {
    return {
      status: 'offline',
      statusCode: 0,
      responseMs: Math.max(0, Date.now() - startedAt),
      checkedAt: nowIso(),
      errorMessage: error instanceof Error ? error.message : String(error)
    }
  } finally {
    clearTimeout(timer)
  }
}
