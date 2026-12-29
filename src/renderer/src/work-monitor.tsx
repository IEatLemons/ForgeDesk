import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Spin, Tooltip } from 'antd'
import { DashboardOutlined, ReloadOutlined, RightOutlined } from '@ant-design/icons'
import type { Project } from './data'
import { globalPage, type AppRoute } from './workspace-navigation'
import { useWorkspaceVisible } from './workspace-visibility'
import { isFresh, readMonitorCache, sampleMonitors, summarizeMonitoredProjects, type MonitorCache } from './work-monitor-model'

type Props = { projects: Project[]; revision: number; onNavigate: (route: AppRoute) => void }

function sampleTime(at?: string) {
  if (!at) return '待采样'
  const time = new Date(at)
  if (!Number.isFinite(time.getTime())) return '时间未知'
  const date = time.toDateString() === new Date().toDateString() ? '' : `${time.getMonth() + 1}/${time.getDate()} `
  return date + time.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

function Meter({ label, value }: { label: string; value: number }) {
  const percent = Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : null
  return <span className="work-meter">
    <span>{label}<b>{percent == null ? '—' : percent + '%'}</b></span>
    {percent != null && <span aria-hidden="true"><i style={{ width: percent + '%' }} /></span>}
  </span>
}

function memoryLabel(bytes: number) {
  return bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(1) + ' GiB' : Math.round(bytes / 1024 ** 2) + ' MiB'
}

export function WorkMonitor({ projects, revision, onNavigate }: Props) {
  const visible = useWorkspaceVisible()
  const [cache, setCache] = useState<MonitorCache>()
  const [error, setError] = useState('')
  const [sampling, setSampling] = useState(false)
  const request = useRef(0)

  // Opening the overview only reads the local cache. SSH reads require the sampling button.
  useEffect(() => {
    if (!visible) return
    const id = ++request.current
    setSampling(false)
    void readMonitorCache(window.forgeDesk.projectMonitor, () => window.forgeDesk.listTerminalRemoteHosts())
      .then(data => {
        if (id !== request.current) return
        setCache(data)
        setError(data.error)
      }).catch(reason => { if (id === request.current) setError(String(reason)) })
    return () => { request.current++ }
  }, [visible, revision])

  async function sample() {
    if (!cache || sampling) return
    const id = ++request.current
    setSampling(true)
    try {
      await sampleMonitors(window.forgeDesk.projectMonitor, cache, () => id === request.current, setCache)
    } finally {
      if (id === request.current) setSampling(false)
    }
  }

  const servers = cache?.servers ?? []
  const rows = summarizeMonitoredProjects(cache?.targets ?? [])
  const configured = servers.length > 0 || rows.length > 0
  return <section className="work-panel work-monitor" aria-label="监控概览">
    <h2><DashboardOutlined />监控
      <span className="work-monitor-actions">
        {configured && <Tooltip title="通过 SSH 读取最新监控数据">
          <Button size="small" type="text" icon={<ReloadOutlined />} loading={sampling}
            onClick={() => void sample()}>{sampling ? '采样中' : '重新采样'}</Button>
        </Tooltip>}
        <Button size="small" type="link" onClick={() => onNavigate(globalPage('monitoring'))}>监控看板</Button>
      </span>
    </h2>
    {error && <Alert showIcon type="warning" message={error} />}
    {!cache && !error && <Spin />}
    {cache && !configured && !error && <div className="work-connect">
      尚未接入监控<Button type="link" onClick={() => onNavigate(globalPage('monitoring', 'config'))}>配置监控</Button>
    </div>}
    {servers.length > 0 && <section aria-label="服务器监控">
      <h3>服务器 <span>{servers.length} 台</span></h3>
      {servers.slice(0, 3).map(({ host, snapshot: { sample, error } }) =>
        <button type="button" className="work-server" key={host.id}
          onClick={() => onNavigate({ ...globalPage('monitoring', 'servers'), entityId: host.id })}>
          <span className="work-sample-line">
            <strong>{host.name}</strong>
            <small className={error ? 'is-late' : !isFresh(sample?.at) ? 'is-near' : ''}>
              {error ? '读取失败 ' : sample && !isFresh(sample.at) ? '上次采样 ' : sample ? '采样于 ' : ''}{sampleTime(sample?.at)}
            </small><RightOutlined />
          </span>
          {sample && <span className="work-meters">
            <Meter label="CPU" value={sample.cpuPercent} />
            <Meter label="内存" value={sample.memoryUsedBytes / sample.memoryTotalBytes * 100} />
            <Meter label="根分区" value={sample.rootUsedBytes / sample.rootTotalBytes * 100} />
          </span>}
        </button>)}
      {servers.length > 3 && <Button block type="link" onClick={() => onNavigate(globalPage('monitoring'))}>全部服务器</Button>}
    </section>}
    {rows.length > 0 && <section aria-label="项目监控">
      <h3>项目监控 <span>{rows.length} 个项目 · {cache?.targets.length} 个部署</span></h3>
      {rows.slice(0, 6).map(row => {
        const name = projects.find(project => project.id === row.projectId)?.name
          ?? cache?.targets.find(target => target.binding.projectId === row.projectId)?.binding.composeProject
        const incomplete = row.stale + row.missing
        const status = row.failed ? `${row.failed} 个采样失败` : row.issues ? `${row.issues} 个部署异常`
          : incomplete ? `${incomplete} 个待更新` : row.cpu == null || row.memory == null ? '部分采样' : '采样正常'
        return <button type="button" className="work-deployment" key={row.projectId}
          onClick={() => onNavigate({ ...globalPage('monitoring', 'projects'), projectFilter: row.projectId, entityId: row.bindingId })}>
          <span className="work-sample-line">
            <strong>{name}</strong>
            <small className={row.issues || row.failed ? 'is-late' : incomplete || row.cpu == null || row.memory == null ? 'is-near' : 'is-fresh'}>
              {status}
            </small>
            <RightOutlined />
          </span>
          <span className="work-project-metrics">
            <span>{row.count} 个部署</span>
            {row.containers != null && <span>{row.containers} 个容器</span>}
            {row.cpu != null && <span>{row.cpu.toFixed(2)} vCPU</span>}
            {row.memory != null && <span>{memoryLabel(row.memory)}</span>}
            <span title="最早的部署采样时间">{sampleTime(row.at)}</span>
          </span>
        </button>
      })}
      {rows.length > 6 && <Button block type="link" onClick={() => onNavigate(globalPage('monitoring', 'projects'))}>全部项目监控</Button>}
    </section>}
  </section>
}
