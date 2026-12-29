import {
  projectDiskUsage, type MonitorDisk, type MonitorHistory, type MonitorOverview,
  type MonitorPoint, type MonitorSample, type MonitorSnapshot
} from '../../shared/project-monitor.js'

export type Host = { id: string; name: string; host: string; port: number }
export const endpoint = (host: Host) => JSON.stringify([host.host.toLowerCase(), host.port])

type Disk = ReturnType<typeof projectDiskUsage>

export type ProjectRow = {
  key: string
  projectId: string
  name: string
  environment: string
  groupName?: string | null
  hostName?: string
  bindingId?: string
  bindingIds: string[]
  level?: 'root' | 'project'
  containerId?: string
  deployment?: string
  status?: string
  children?: ProjectRow[]
  cpu: number | null
  memory: number | null
  at?: string
  partial: boolean
  disk: Disk
  diskError: boolean
}

function sum(values: (number | null)[]): number | null {
  const available = values.filter(value => value !== null)
  return available.length ? available.reduce((total, value) => total + value, 0) : null
}

function summarize(key: string, name: string, children: ProjectRow[]): ProjectRow {
  const first = children[0]
  const environments = new Set(children.map(row => row.environment.split(' · ')[0]))
  const disks = children.flatMap(row => row.disk ? [row.disk] : [])
  const times = children.flatMap(row => row.at ? [row.at] : [])
  return {
    bindingIds: children.flatMap(child => child.bindingIds),
    key, name, projectId: first.projectId, hostName: first.hostName, groupName: first.groupName, children,
    environment: environments.size === 1 ? [...environments][0] : '多环境',
    cpu: sum(children.map(row => row.cpu)),
    memory: sum(children.map(row => row.memory)),
    at: times.sort()[0],
    partial: children.some(row => row.partial),
    disk: disks.length ? {
      bytes: disks.reduce((total, disk) => total + disk.bytes, 0),
      at: disks.map(disk => disk.at).sort()[0],
      stale: disks.some(disk => disk.stale),
      partial: disks.length !== children.length || disks.some(disk => disk.partial)
    } : null,
    diskError: children.some(row => row.diskError)
  }
}

function containerRows(row: ProjectRow, latest: MonitorSample | null): ProjectRow[] {
  const missing = new Set(latest?.unavailable_services)
  const base = {
    projectId: row.projectId, bindingId: row.bindingId, bindingIds: row.bindingIds,
    environment: row.environment, hostName: row.hostName, at: row.at,
    disk: null, diskError: false, deployment: row.name
  }
  const containers: ProjectRow[] = (latest?.containers ?? []).map(container => ({
    ...base, key: JSON.stringify([row.key, 'container', container.id]),
    name: container.service, containerId: container.id, cpu: container.cpu_avg_vcpu,
    memory: container.memory_bytes, partial: container.cpu_avg_vcpu == null,
    status: missing.has(container.service) ? '异常' : undefined
  }))
  for (const service of missing) {
    if (containers.some(item => item.name === service)) continue
    containers.push({
      ...base, key: JSON.stringify([row.key, 'missing', service]), name: service,
      cpu: null, memory: null, partial: true, status: '不可用'
    })
  }
  return containers.length ? containers : [{
    ...base, key: row.key, name: row.name, cpu: null, memory: null, partial: true,
    status: latest ? '无运行容器' : '待采样'
  }]
}

export function rowCountLabel(row: ProjectRow): string {
  if (row.level === 'root') return row.children!.length + ' 个项目'
  if (row.level === 'project') return row.children!.filter(child => child.containerId).length + ' 个容器'
  return (row.children?.length ?? 0) + ' 个部署'
}

export function rowSites(row: ProjectRow, targets: MonitorOverview[]) {
  // 总组可能包含不同站点，容器也不一定提供网页。只在项目和部署上展示入口。
  if (row.level === 'root' || row.deployment) return null
  const bindings = targets.filter(({ binding }) => row.bindingIds.includes(binding.id)).map(item => item.binding)
  const urls = [...new Set(bindings.flatMap(binding => binding.siteUrl ? [binding.siteUrl] : []))]
  return { bindings, urls }
}

// 直接跳转可携带部署 ID，树中则用容器 ID 区分同一部署下的多条记录。
export function selectionPath(rows: ProjectRow[], selected?: string): ProjectRow[] {
  if (!selected) return []
  for (const row of rows) {
    if (row.key === selected || row.bindingId === selected) return [row]
    const path = row.children && selectionPath(row.children, selected)
    if (path?.length) return [row, ...path]
  }
  return []
}

export function projectRows(
  targets: MonitorOverview[], projects: { id: string; name: string }[], hosts: Host[], now = Date.now()
): ProjectRow[] {
  const byId = new Map(targets.map(item => [item.binding.id, item]))
  const hostsById = new Map(hosts.map(host => [host.id, host]))
  const groups = new Map<string, ProjectRow[]>()
  for (const { binding, latest } of targets) {
    const host = hostsById.get(binding.hostId)
    const key = binding.groupName === '' ? binding.id
      : JSON.stringify([binding.projectId, host ? endpoint(host) : binding.hostId, binding.groupName ?? null])
    const rows = groups.get(key) ?? []
    rows.push({
      key: binding.id, bindingId: binding.id, bindingIds: [binding.id], projectId: binding.projectId,
      name: binding.composeProject, environment: binding.environment, hostName: host?.name, groupName: binding.groupName,
      cpu: latest?.cpu_avg_vcpu ?? null, memory: latest?.memory_bytes ?? null, at: latest?.at,
      partial: !latest || latest.cpu_avg_vcpu === null || latest.memory_bytes === null || latest.unavailable_services.length > 0,
      disk: projectDiskUsage(latest, now), diskError: Boolean(latest?.disk_error)
    })
    groups.set(key, rows)
  }
  const result: ProjectRow[] = []
  const roots = new Map<string, { name: string; children: ProjectRow[] }>()
  for (const [key, rows] of groups) {
    const first = rows[0]
    const path = first.groupName?.split(' > ').map(part => part.trim())
    if (path?.length === 2 && path[0] && path[1]) {
      const { hostId } = byId.get(first.key)!.binding
      const host = hostsById.get(hostId)
      const rootKey = JSON.stringify(['root', first.projectId, host ? endpoint(host) : hostId, path[0]])
      const root = roots.get(rootKey) ?? { name: path[0], children: [] }
      // 资源按部署汇总一次，容器仅用于末级展示，避免重复计算部署磁盘。
      const project = summarize(key, path[1], rows)
      project.level = 'project'
      project.children = rows.flatMap(row => containerRows(row, byId.get(row.key)!.latest))
      root.children.push(project)
      roots.set(rootKey, root)
      continue
    }
    const projectName = projects.find(project => project.id === first.projectId)?.name ?? first.name
    const name = first.groupName ? projectName + ' · ' + first.groupName : projectName
    result.push(rows.length === 1 ? { ...first, name } : summarize(key, name, rows))
  }
  for (const [key, root] of roots) {
    root.children.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
    result.push({ ...summarize(key, root.name, root.children), level: 'root', groupName: root.name })
  }
  return result
}

export type TrendHistory = Pick<MonitorHistory, 'points' | 'bucketSeconds'>

function combinedDisk(disks: MonitorDisk[]): MonitorDisk {
  return {
    at: disks.map(disk => disk.at).sort()[0],
    project_directory_bytes: disks.reduce((total, disk) => total + disk.project_directory_bytes, 0),
    container_log_bytes: disks.reduce((total, disk) => total + disk.container_log_bytes, 0),
    unavailable_services: disks.flatMap(disk => disk.unavailable_services)
  }
}

function combinedHistory(snapshots: MonitorSnapshot[]): TrendHistory | null {
  const bucketSeconds = snapshots[0].history?.bucketSeconds
  if (!bucketSeconds) return null
  const buckets = new Map<number, MonitorPoint[]>()
  for (const { history } of snapshots) {
    if (history?.bucketSeconds !== bucketSeconds) return null
    for (const point of history.points) {
      const bucket = Math.floor(Date.parse(point.at) / (bucketSeconds * 1000))
      const entries = buckets.get(bucket) ?? []
      entries.push(point)
      buckets.set(bucket, entries)
    }
  }
  const points = [...buckets.entries()].sort(([a], [b]) => a - b).map(([bucket, entries]) => {
    const complete = entries.length === snapshots.length
    const disks = entries.flatMap(point => point.disk ? [point.disk] : [])
    return {
      at: new Date(bucket * bucketSeconds * 1000).toISOString(),
      cpu_avg_vcpu: complete && entries.every(point => point.cpu_avg_vcpu !== null)
        ? sum(entries.map(point => point.cpu_avg_vcpu)) : null,
      memory_bytes: complete && entries.every(point => point.memory_bytes !== null)
        ? sum(entries.map(point => point.memory_bytes)) : null,
      disk: disks.length === snapshots.length ? combinedDisk(disks) : null
    }
  })
  return { points, bucketSeconds }
}

export function combinedDetails(snapshots: MonitorSnapshot[]) {
  if (snapshots.length === 1) return snapshots[0]
  const samples = snapshots.flatMap(item => item.latest ? [item.latest] : [])
  const disks = samples.flatMap(sample => sample.disk ? [sample.disk] : [])
  const latest: MonitorSample | null = samples.length ? {
    at: samples.map(sample => sample.at).sort()[0],
    cpu_avg_vcpu: sum(samples.map(sample => sample.cpu_avg_vcpu)),
    memory_bytes: sum(samples.map(sample => sample.memory_bytes)),
    containers: samples.flatMap(sample => sample.containers),
    unavailable_services: samples.flatMap(sample => sample.unavailable_services),
    disk: disks.length ? combinedDisk(disks) : null,
    disk_error: samples.find(sample => sample.disk_error)?.disk_error ?? null
  } : null
  return {
    latest,
    history: combinedHistory(snapshots),
    error: snapshots.map(item => item.error).filter(Boolean).join('；') || null
  }
}
