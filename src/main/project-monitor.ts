import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { isIP } from 'node:net'
import { join } from 'node:path'
import {
  monitorRanges, monitorSiteUrl, type MonitorBinding, type MonitorBindingInput, type MonitorContainer,
  type MonitorDisk, type MonitorHistory, type MonitorPoint, type MonitorPreview, type MonitorRange,
  type MonitorSample, type MonitorSnapshot, type MonitorOverview, type ServerMonitorSample, type ServerMonitorSnapshot
} from '../shared/project-monitor.js'
import type { TerminalRemoteHostRecord } from './terminal-remote-shortcuts.js'

type Database = {
  exec(sql: string): unknown
  prepare(sql: string): {
    get(...params: string[]): unknown
    all(...params: string[]): unknown[]
    run(...params: (string | null)[]): unknown
  }
}
type Host = Pick<TerminalRemoteHostRecord, 'host' | 'port' | 'username' | 'identityFile'>
type Runner = (args: string[]) => Promise<string>
const projectPattern = /^[a-z0-9][a-z0-9_-]{0,62}$/
const reader = '/usr/local/sbin/forgedesk-project-monitor'

function isRange(value: string): value is MonitorRange {
  return monitorRanges.some(range => range === value)
}

function monitorSshArgs(host: Host, command: string): string[] {
  if ((!/^[a-z0-9][a-z0-9._-]*$/i.test(host.host) && !isIP(host.host))
    || (host.username && !/^[a-z0-9_][a-z0-9_.-]*$/i.test(host.username))
    || !Number.isInteger(host.port) || host.port < 1 || host.port > 65535) throw new Error('SSH 主机配置无效')
  const args = ['-T', '-o', 'StrictHostKeyChecking=yes', '-o', 'UpdateHostKeys=no',
    '-o', 'ForwardAgent=no', '-o', 'ClearAllForwardings=yes', '-o', 'PermitLocalCommand=no',
    '-o', 'ConnectTimeout=6', '-o', 'ConnectionAttempts=1', '-o', 'NumberOfPasswordPrompts=0',
    '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no', '-p', String(host.port)]
  if (host.identityFile) {
    const identity = host.identityFile.startsWith('~/') ? join(homedir(), host.identityFile.slice(2)) : host.identityFile
    args.push('-o', 'IdentitiesOnly=yes', '-i', identity)
  }
  if (host.username) args.push('-l', host.username)
  return [...args, '--', host.host, command]
}

export function projectMonitorSshArgs(host: Host, project: string, range: MonitorRange): string[] {
  if (!projectPattern.test(project) || !isRange(range)) throw new Error('无效的 Compose 项目或查询范围')
  return monitorSshArgs(host, `sudo -n ${reader} ${project} ${range}`)
}

export function serverMonitorSshArgs(host: Host): string[] {
  return monitorSshArgs(host, `sudo -n ${reader} --host`)
}

export function runProjectMonitorSsh(args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('ssh', args, {
      env: { ...process.env, ...env }, timeout: 20_000, maxBuffer: 2 * 1024 * 1024, killSignal: 'SIGKILL'
    }, (error, stdout) => {
      if (error) reject(new Error(error.killed ? '监控读取超时' : '无法读取监控记录，请检查 SSH 连接及服务器读取权限'))
      else resolve(stdout)
    })
  })
}

function invalid(): never {
  throw new Error('服务器返回的监控数据格式无效')
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function nonnegative(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) invalid()
  return value
}

export function parseServerMonitorSample(output: string): ServerMonitorSample {
  const row = record(JSON.parse(output))
  if (row.scope !== 'server' || typeof row.hostname !== 'string' || !row.hostname || row.hostname.length > 255) invalid()
  const cpuPercent = nonnegative(row.cpuPercent)
  const cpuCount = nonnegative(row.cpuCount)
  const memoryUsedBytes = nonnegative(row.memoryUsedBytes)
  const memoryTotalBytes = nonnegative(row.memoryTotalBytes)
  const rootUsedBytes = nonnegative(row.rootUsedBytes)
  const rootTotalBytes = nonnegative(row.rootTotalBytes)
  if (cpuPercent > 100 || !Number.isInteger(cpuCount) || cpuCount < 1
    || !memoryTotalBytes || memoryUsedBytes > memoryTotalBytes || !rootTotalBytes || rootUsedBytes > rootTotalBytes) invalid()
  return {
    at: timestamp(row.at), hostname: row.hostname, cpuPercent, cpuCount, memoryUsedBytes,
    memoryTotalBytes, rootUsedBytes, rootTotalBytes, uptimeSeconds: nonnegative(row.uptimeSeconds)
  }
}

function nullableNumber(value: unknown): number | null {
  return value === null ? null : nonnegative(value)
}

function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) invalid()
  return new Date(value).toISOString()
}

function names(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 200 || !value.every(item => typeof item === 'string' && item.length <= 128)) invalid()
  return value
}

function disk(value: unknown): MonitorDisk | null {
  if (value === null) return null
  const row = record(value)
  return {
    at: timestamp(row.at),
    project_directory_bytes: nonnegative(row.project_directory_bytes),
    container_log_bytes: nonnegative(row.container_log_bytes),
    unavailable_services: names(row.unavailable_services)
  }
}

function point(row: Record<string, unknown>): MonitorPoint {
  return {
    at: timestamp(row.at), cpu_avg_vcpu: nullableNumber(row.cpu_avg_vcpu),
    memory_bytes: nullableNumber(row.memory_bytes), disk: disk(row.disk)
  }
}

function sample(value: unknown, composeProject: string): MonitorSample | null {
  if (value === null) return null
  const row = record(value)
  if (row.compose_project !== composeProject) throw new Error('采样记录的 Compose 项目标识不匹配')
  if (!Array.isArray(row.containers) || row.containers.length > 200) invalid()
  const containers = row.containers.map((entry): MonitorContainer => {
    const container = record(entry)
    if (typeof container.id !== 'string' || !/^[a-f0-9]{12,64}$/.test(container.id)
      || typeof container.service !== 'string' || !container.service || container.service.length > 128) invalid()
    return {
      id: container.id, service: container.service,
      cpu_avg_vcpu: nullableNumber(container.cpu_avg_vcpu), memory_bytes: nonnegative(container.memory_bytes)
    }
  })
  return {
    ...point(row), containers, unavailable_services: names(row.unavailable_services),
    disk_error: typeof row.disk_error === 'string' ? row.disk_error.slice(0, 100) : null
  }
}

export function parseMonitorHistory(output: string, project: string, sourceId?: string): MonitorHistory {
  const body = record(JSON.parse(output))
  if (body.error === 'unregistered') throw new Error('服务器尚未登记此 Compose 项目的监控来源')
  if (body.composeProject !== project) throw new Error('服务器返回的 Compose 项目与绑定不匹配')
  if (typeof body.sourceId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(body.sourceId)) invalid()
  if (sourceId && body.sourceId !== sourceId) throw new Error('服务器返回的监控来源已改变，请核对绑定')
  if (!Array.isArray(body.points) || body.points.length > 3000 || ![60, 300, 900].some(seconds => seconds === body.bucketSeconds)) invalid()
  return {
    sourceId: body.sourceId, composeProject: project, latest: sample(body.latest, project),
    points: body.points.map(value => {
      const row = record(value)
      if (row.compose_project !== project) throw new Error('历史记录的 Compose 项目标识不匹配')
      return point(row)
    }).sort((a, b) => a.at.localeCompare(b.at)),
    bucketSeconds: Number(body.bucketSeconds), checkedAt: new Date().toISOString()
  }
}

export function migrateProjectMonitor(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS server_monitor_cache (
      endpoint TEXT PRIMARY KEY, sample_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS project_monitor_bindings (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      host_id TEXT NOT NULL, compose_project TEXT NOT NULL, environment TEXT NOT NULL,
      source_id TEXT NOT NULL UNIQUE, group_name TEXT, site_url TEXT,
      UNIQUE (host_id, compose_project)
    );
    CREATE TABLE IF NOT EXISTS project_monitor_cache (
      binding_id TEXT NOT NULL REFERENCES project_monitor_bindings(id) ON DELETE CASCADE,
      range_key TEXT NOT NULL, checked_at TEXT NOT NULL, history_json TEXT NOT NULL,
      PRIMARY KEY (binding_id, range_key)
    );
  `)
  const columns = db.prepare("SELECT name FROM pragma_table_info('project_monitor_bindings')").all() as { name: string }[]
  for (const name of ['group_name', 'site_url']) {
    if (!columns.some(column => column.name === name)) db.exec(`ALTER TABLE project_monitor_bindings ADD COLUMN ${name} TEXT`)
  }
}

const bindingFields = 'id, project_id AS projectId, host_id AS hostId, compose_project AS composeProject, environment, source_id AS sourceId, group_name AS groupName, site_url AS siteUrl'

export class ProjectMonitorService {
  private inflight = new Map<string, Promise<MonitorSnapshot>>()
  private serverInflight = new Map<string, Promise<ServerMonitorSnapshot>>()

  constructor(
    private database: () => Database,
    private host: (id: string) => Host | undefined,
    private runner: Runner
  ) {}

  private db(): Database {
    const db = this.database()
    migrateProjectMonitor(db)
    return db
  }

  private history(id: string, range?: MonitorRange): MonitorHistory | null {
    const db = this.db()
    const row = (range
      ? db.prepare('SELECT history_json FROM project_monitor_cache WHERE binding_id = ? AND range_key = ?').get(id, range)
      : db.prepare('SELECT history_json FROM project_monitor_cache WHERE binding_id = ? ORDER BY checked_at DESC LIMIT 1').get(id)
    ) as { history_json: string } | undefined
    return row ? JSON.parse(row.history_json) as MonitorHistory : null
  }

  private binding(id: string): MonitorBinding {
    const value = this.db().prepare(`SELECT ${bindingFields} FROM project_monitor_bindings WHERE id = ?`).get(id) as MonitorBinding | undefined
    if (!value) throw new Error('监控绑定不存在')
    return value
  }

  private input(raw: MonitorBindingInput): MonitorBindingInput {
    if (!raw || typeof raw.projectId !== 'string' || typeof raw.hostId !== 'string'
      || typeof raw.composeProject !== 'string' || typeof raw.environment !== 'string') throw new Error('请输入监控绑定')
    if (raw.groupName != null && (typeof raw.groupName !== 'string' || raw.groupName.length > 64 ||
      (raw.groupName !== '' && !raw.groupName.trim()))) throw new Error('请填写有效的监控组名')
    const input = { ...raw, composeProject: raw.composeProject.trim(), environment: raw.environment.trim() }
    if (!projectPattern.test(input.composeProject) || !input.environment || input.environment.length > 64) throw new Error('请填写有效的环境名称和 Compose 项目标识')
    if (!this.db().prepare('SELECT id FROM projects WHERE id = ?').get(input.projectId)) throw new Error('请选择已有的 ForgeDesk 项目')
    return {
      projectId: input.projectId, hostId: input.hostId, composeProject: input.composeProject,
      environment: input.environment, groupName: input.groupName?.trim() ?? null, siteUrl: monitorSiteUrl(input.siteUrl)
    }
  }

  private async fetch(hostId: string, project: string, range: MonitorRange, sourceId?: string): Promise<MonitorHistory> {
    const host = this.host(hostId)
    if (!host) throw new Error('找不到 SSH 主机，请检查远程连接配置')
    const args = projectMonitorSshArgs(host, project, range)
    const output = await this.runner(args)
    const latestHost = this.host(hostId)
    if (!latestHost || JSON.stringify(projectMonitorSshArgs(latestHost, project, range)) !== JSON.stringify(args)) {
      throw new Error('SSH 连接已更改，请重试')
    }
    return parseMonitorHistory(output, project, sourceId)
  }

  async server(input: { hostId: string; refresh: boolean }): Promise<ServerMonitorSnapshot> {
    const host = this.host(input?.hostId)
    if (!host) return { sample: null, error: '找不到此 SSH 主机' }
    const key = JSON.stringify([host.host.toLowerCase(), host.port])
    const saved = () => {
      const row = this.db().prepare('SELECT sample_json FROM server_monitor_cache WHERE endpoint = ?').get(key) as { sample_json: string } | undefined
      return row ? JSON.parse(row.sample_json) as ServerMonitorSample : null
    }
    if (input.refresh !== true) return { sample: saved(), error: null }
    const current = this.serverInflight.get(key)
    if (current) return current
    const pending = this.runner(serverMonitorSshArgs(host)).then(output => {
      const sample = parseServerMonitorSample(output)
      this.db().prepare(`INSERT INTO server_monitor_cache (endpoint, sample_json) VALUES (?, ?)
        ON CONFLICT (endpoint) DO UPDATE SET sample_json = excluded.sample_json`).run(key, JSON.stringify(sample))
      return { sample, error: null }
    }).catch((error: unknown) => ({
      sample: saved(), error: error instanceof Error ? error.message : '无法读取服务器用量'
    })).finally(() => this.serverInflight.delete(key))
    this.serverInflight.set(key, pending)
    return pending
  }

  list(): MonitorOverview[] {
    const rows = this.db().prepare(`SELECT ${bindingFields} FROM project_monitor_bindings ORDER BY project_id, environment, id`).all() as MonitorBinding[]
    return rows.map(binding => ({ binding, latest: this.history(binding.id)?.latest ?? null }))
  }

  async check(raw: MonitorBindingInput): Promise<MonitorPreview> {
    const input = this.input(raw)
    const { composeProject, latest } = await this.fetch(input.hostId, input.composeProject, '1h')
    return { composeProject, latest }
  }

  async save(raw: MonitorBindingInput): Promise<MonitorBinding> {
    const input = this.input(raw)
    const history = await this.fetch(input.hostId, input.composeProject, '24h')
    const binding = { ...input, id: randomUUID(), sourceId: history.sourceId }
    this.mutate(db => {
      this.assertAvailable(db, binding)
      db.prepare('INSERT INTO project_monitor_bindings (id, project_id, host_id, compose_project, environment, source_id, group_name, site_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(binding.id, binding.projectId, binding.hostId, binding.composeProject, binding.environment, binding.sourceId, binding.groupName ?? null, binding.siteUrl ?? null)
      this.cache(binding.id, '24h', history)
    })
    return binding
  }

  async update(raw: MonitorBindingInput & { id: string }): Promise<MonitorBinding> {
    const input = this.input(raw)
    const before = this.binding(raw.id)
    const sameEndpoint = input.hostId === before.hostId && input.composeProject === before.composeProject
    const history = sameEndpoint ? null : await this.fetch(input.hostId, input.composeProject, '24h')
    const next: MonitorBinding = {
      ...input, id: before.id, sourceId: history?.sourceId ?? before.sourceId,
      groupName: raw.groupName === undefined ? before.groupName : input.groupName,
      siteUrl: raw.siteUrl === undefined ? before.siteUrl : input.siteUrl
    }
    this.mutate(db => {
      const current = this.binding(before.id)
      if (JSON.stringify(current) !== JSON.stringify(before)) throw new Error('绑定已更新，请刷新后重试')
      this.assertAvailable(db, next)
      db.prepare('UPDATE project_monitor_bindings SET project_id = ?, host_id = ?, compose_project = ?, environment = ?, source_id = ?, group_name = ?, site_url = ? WHERE id = ?')
        .run(next.projectId, next.hostId, next.composeProject, next.environment, next.sourceId, next.groupName ?? null, next.siteUrl ?? null, next.id)
      if (next.sourceId !== before.sourceId || next.composeProject !== before.composeProject) {
        db.prepare('DELETE FROM project_monitor_cache WHERE binding_id = ?').run(next.id)
      }
      if (history) this.cache(next.id, '24h', history)
    })
    return next
  }

  unbind(id: string): void {
    this.mutate(db => {
      db.prepare('DELETE FROM project_monitor_cache WHERE binding_id = ?').run(id)
      db.prepare('DELETE FROM project_monitor_bindings WHERE id = ?').run(id)
    })
  }

  assertHostUnused(hostId: string): void {
    if (this.db().prepare('SELECT id FROM project_monitor_bindings WHERE host_id = ? LIMIT 1').get(hostId)) {
      throw new Error('此服务器连接仍有项目绑定，请先迁移或解除绑定')
    }
  }

  private assertAvailable(db: Database, binding: MonitorBinding): void {
    const existing = db.prepare(`SELECT id FROM project_monitor_bindings
      WHERE id <> ? AND (source_id = ? OR (host_id = ? AND compose_project = ?))`)
      .get(binding.id, binding.sourceId, binding.hostId, binding.composeProject)
    if (existing) throw new Error('这个部署已绑定到 ForgeDesk 项目')
  }

  private mutate(action: (db: Database) => void): void {
    const db = this.db()
    db.exec('SAVEPOINT monitor_binding_change')
    try {
      action(db)
      db.exec('RELEASE monitor_binding_change')
    } catch (error) {
      db.exec('ROLLBACK TO monitor_binding_change; RELEASE monitor_binding_change')
      throw error
    }
  }

  private cache(id: string, range: MonitorRange, history: MonitorHistory): void {
    this.db().prepare(`INSERT INTO project_monitor_cache (binding_id, range_key, checked_at, history_json) VALUES (?, ?, ?, ?)
      ON CONFLICT (binding_id, range_key) DO UPDATE SET checked_at = excluded.checked_at, history_json = excluded.history_json`)
      .run(id, range, history.checkedAt, JSON.stringify(history))
  }

  read(input: { id: string; range: MonitorRange }): MonitorSnapshot {
    this.binding(input.id)
    if (!isRange(input.range)) throw new Error('无效的查询范围')
    return { history: this.history(input.id, input.range), latest: this.history(input.id)?.latest ?? null, error: null }
  }

  refresh(input: { id: string; range: MonitorRange }): Promise<MonitorSnapshot> {
    const binding = this.binding(input.id)
    if (!isRange(input.range)) throw new Error('无效的查询范围')
    const key = JSON.stringify([binding.id, binding.sourceId, binding.hostId, binding.composeProject, input.range])
    const pending = this.inflight.get(key)
    if (pending) return pending
    const promise = this.fetch(binding.hostId, binding.composeProject, input.range, binding.sourceId)
      .then(history => {
        const current = this.binding(binding.id)
        if (current.sourceId !== binding.sourceId || current.hostId !== binding.hostId || current.composeProject !== binding.composeProject) {
          return this.read(input)
        }
        this.cache(binding.id, input.range, history)
        return { history, latest: history.latest, error: null }
      })
      .catch((error: unknown): MonitorSnapshot => ({
        history: this.history(input.id, input.range), latest: this.history(input.id)?.latest ?? null,
        error: error instanceof Error ? error.message : '监控读取失败'
      }))
      .finally(() => this.inflight.delete(key))
    this.inflight.set(key, promise)
    return promise
  }
}
