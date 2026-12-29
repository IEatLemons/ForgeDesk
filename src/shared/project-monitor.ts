export const monitorRanges = ['1h', '24h', '7d', '30d'] as const
export type MonitorRange = typeof monitorRanges[number]

export type MonitorBindingInput = {
  projectId: string
  hostId: string
  composeProject: string
  environment: string
  // null or omitted uses automatic grouping, an empty string keeps the deployment separate.
  groupName?: string | null
  siteUrl?: string | null
}

export function monitorSiteUrl(value?: string | null): string | null {
  if (value == null) return null
  const invalid = new Error('请输入有效域名或 HTTP(S) 地址，请勿包含用户名和密码')
  if (typeof value !== 'string') throw invalid
  const address = value.trim()
  if (!address) return null
  const withProtocol = /^https?:\/\//i.test(address) ? address : `https://${address}`
  if (/[\s\\]/.test(address) || !/^https?:\/\/(?:\[[\da-f:.]+\]|[^:/?#@]+)(?::\d+)?(?:[/?#]|$)/i.test(withProtocol)) throw invalid
  let url: URL
  try {
    url = new URL(withProtocol)
  } catch {
    throw invalid
  }
  if (url.href.length > 2048 || url.username || url.password || url.hostname.includes('*')) throw invalid
  return url.href
}

export type MonitorBinding = MonitorBindingInput & { id: string; sourceId: string }

export type MonitorContainer = {
  id: string
  service: string
  cpu_avg_vcpu: number | null
  memory_bytes: number
}

export type MonitorDisk = {
  at: string
  project_directory_bytes: number
  container_log_bytes: number
  unavailable_services: string[]
}

export type MonitorPoint = {
  at: string
  cpu_avg_vcpu: number | null
  memory_bytes: number | null
  disk: MonitorDisk | null
}

export type MonitorSample = MonitorPoint & {
  containers: MonitorContainer[]
  unavailable_services: string[]
  disk_error: string | null
}

export const diskSampleMaxAge = 35 * 60_000

export function projectDiskUsage(sample: MonitorSample | null, now = Date.now()) {
  const disk = sample?.disk
  if (!disk) return null
  // CPU and memory can keep updating while the collector retains an older disk sample.
  return {
    bytes: disk.project_directory_bytes + disk.container_log_bytes,
    at: disk.at,
    stale: Boolean(sample.disk_error) || now - Date.parse(disk.at) > diskSampleMaxAge,
    partial: disk.unavailable_services.length > 0
  }
}

export type MonitorHistory = {
  sourceId: string
  composeProject: string
  latest: MonitorSample | null
  points: MonitorPoint[]
  bucketSeconds: number
  checkedAt: string
}

export type MonitorPreview = Pick<MonitorHistory, 'latest' | 'composeProject'>

export type MonitorSnapshot = {
  history: MonitorHistory | null
  latest: MonitorSample | null
  error: string | null
}

export type MonitorOverview = { binding: MonitorBinding; latest: MonitorSample | null }

export type ServerMonitorSample = {
  at: string
  hostname: string
  cpuPercent: number
  cpuCount: number
  memoryUsedBytes: number
  memoryTotalBytes: number
  rootUsedBytes: number
  rootTotalBytes: number
  uptimeSeconds: number
}

export type ServerMonitorSnapshot = { sample: ServerMonitorSample | null; error: string | null }

export type ProjectMonitorApi = {
  server: (input: { hostId: string; refresh: boolean }) => Promise<ServerMonitorSnapshot>
  list: () => Promise<MonitorOverview[]>
  check: (input: MonitorBindingInput) => Promise<MonitorPreview>
  save: (input: MonitorBindingInput) => Promise<MonitorBinding>
  update: (input: MonitorBindingInput & { id: string }) => Promise<MonitorBinding>
  unbind: (id: string) => Promise<void>
  read: (input: { id: string; range: MonitorRange }) => Promise<MonitorSnapshot>
  refresh: (input: { id: string; range: MonitorRange }) => Promise<MonitorSnapshot>
}
