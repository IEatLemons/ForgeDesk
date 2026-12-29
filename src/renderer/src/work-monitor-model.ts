import type { MonitorOverview, ProjectMonitorApi, ServerMonitorSnapshot } from '../../shared/project-monitor.js'
import { endpoint, type Host } from './monitoring-project-rows.js'

type Target = MonitorOverview & { failed?: boolean }

export type MonitorCache = {
  targets: Target[]
  servers: { host: Host; snapshot: ServerMonitorSnapshot }[]
  error: string
}

export type MonitoredProject = {
  projectId: string
  count: number
  at?: string
  issues: number
  failed: number
  containers: number | null
  stale: number
  missing: number
  cpu: number | null
  memory: number | null
  bindingId?: string
}

export function isFresh(at?: string, now = Date.now()): boolean {
  return Boolean(at && now - Date.parse(at) <= 180_000)
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function readMonitorCache(
  api: Pick<ProjectMonitorApi, 'list' | 'server'>,
  getHosts: () => Promise<Host[]>
): Promise<MonitorCache> {
  const [projects, profiles] = await Promise.allSettled([Promise.resolve().then(() => api.list()), Promise.resolve().then(getHosts)])
  const errors: string[] = []
  if (projects.status === 'rejected') errors.push('项目监控读取失败 · ' + message(projects.reason))
  if (profiles.status === 'rejected') errors.push('服务器列表读取失败 · ' + message(profiles.reason))
  const targets = projects.status === 'fulfilled' ? projects.value : []
  const bound = new Set(targets.map(({ binding }) => binding.hostId))
  const unique = new Map<string, Host>()
  for (const host of profiles.status === 'fulfilled' ? profiles.value : []) {
    const key = endpoint(host)
    const prior = unique.get(key)
    if (!prior || (bound.has(host.id) && !bound.has(prior.id))) unique.set(key, host)
  }

  // Never trigger SSH when loading the overview.
  const rows = await Promise.all([...unique.values()].map(async host => {
    try {
      return { host, snapshot: await api.server({ hostId: host.id, refresh: false }) }
    } catch (error) {
      return { host, snapshot: { sample: null, error: message(error) } }
    }
  }))
  for (const { host, snapshot } of rows) {
    if (snapshot.error) errors.push(host.name + ' · ' + snapshot.error)
  }
  const servers = rows.filter(({ host, snapshot }) => bound.has(host.id) || snapshot.sample)
  return { targets, servers, error: errors.join('；') }
}


export async function sampleMonitors(
  api: Pick<ProjectMonitorApi, 'refresh' | 'server'>, cache: MonitorCache,
  isCurrent: () => boolean, update: (next: MonitorCache) => void
) {
  const servers = cache.servers.slice()
  const targets = cache.targets.slice()
  const jobs = [
    ...servers.map(({ host, snapshot }, index) => async () => {
      try {
        const result = await api.server({ hostId: host.id, refresh: true })
        servers[index] = { host, snapshot: { ...result, sample: result.sample ?? snapshot.sample } }
      } catch (error) {
        servers[index] = { host, snapshot: { sample: snapshot.sample, error: message(error) } }
      }
    }),
    ...targets.map(({ binding, latest }, index) => async () => {
      try {
        const data = await api.refresh({ id: binding.id, range: '1h' })
        targets[index] = data.error ? { binding, latest, failed: true } : { binding, latest: data.latest }
      } catch {
        targets[index] = { binding, latest, failed: true }
      }
    })
  ]
  // Like the full dashboard, cap simultaneous SSH reads and stop dispatching after navigation.
  for (let i = 0; i < jobs.length && isCurrent(); i += 3) {
    await Promise.all(jobs.slice(i, i + 3).map(run => run()))
    if (isCurrent()) update({ ...cache, servers: servers.slice(), targets: targets.slice() })
  }
}

export function summarizeMonitoredProjects(targets: Target[], now = Date.now()): MonitoredProject[] {
  const groups = new Map<string, MonitoredProject>()
  for (const { binding, latest, failed } of targets) {
    const { projectId } = binding
    let row = groups.get(projectId)
    if (!row) {
      row = { projectId, count: 0, issues: 0, failed: 0, stale: 0, missing: 0, containers: 0, cpu: 0, memory: 0 }
      groups.set(projectId, row)
    }
    row.count++
    if (!row.issues && !row.failed) row.bindingId = row.count === 1 ? binding.id : undefined
    if (failed) {
      if (!row.failed) row.bindingId = binding.id
      row.failed++
    }
    if (!latest) {
      row.missing++
      row.cpu = row.memory = row.containers = null
      continue
    }
    if (!row.at || Date.parse(latest.at) < Date.parse(row.at)) row.at = latest.at
    const incomplete = latest.unavailable_services.length > 0 || !latest.containers.length
    const fresh = isFresh(latest.at, now)
    if (!fresh) row.stale++
    if (fresh && !failed && (incomplete || latest.disk_error || latest.disk?.unavailable_services.length)) {
      if (!row.issues && !row.failed) row.bindingId = binding.id
      row.issues++
    }
    if (!fresh || failed || incomplete) {
      row.cpu = row.memory = row.containers = null
      continue
    }
    if (row.containers != null) row.containers += latest.containers.length
    const { cpu_avg_vcpu: cpu, memory_bytes: memory } = latest
    row.cpu = row.cpu !== null && cpu !== null && Number.isFinite(cpu) ? row.cpu + cpu : null
    row.memory = row.memory !== null && memory !== null && Number.isFinite(memory) ? row.memory + memory : null
  }
  return [...groups.values()].sort((a, b) => b.issues + b.failed - a.issues - a.failed || (b.stale + b.missing) - (a.stale + a.missing))
}
