import { ReloadOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Col, Empty, Progress, Row, Segmented, Select, Space, Statistic, Table, Tag, Tooltip, Typography } from 'antd'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { projectDiskUsage, type MonitorBinding, type MonitorOverview, type ServerMonitorSample, type ServerMonitorSnapshot } from '../../shared/project-monitor'
import { endpoint, projectRows, type Host, type ProjectRow } from './monitoring-project-rows'
import { MonitorBindingDialog } from './monitor-binding-dialog'
import { MonitorProjectName } from './monitor-project-name'
import { MonitoringConfig } from './monitoring-config'
import { ProjectMonitorPanel } from './project-monitor-panel'
import { globalPage, MONITOR_PAGES, type AppRoute, type GlobalRoute, type MonitorPage } from './workspace-navigation'

type Project = { id: string; name: string; archivedAt?: string | null }
type ServerRow = { host: Host; snapshot?: ServerMonitorSnapshot }
const interval = 60_000
const noValue = '—'
const bytes = (n?: number | null) => n == null ? noValue : n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(2) + ' GiB' : (n / 1024 ** 2).toFixed(2) + ' MiB'
const cpu = (n?: number | null) => n == null ? noValue : n.toFixed(3) + ' vCPU'
const percent = (n?: number) => n == null ? noValue : n.toFixed(1) + '%'
const date = (at?: string) => at ? new Date(at).toLocaleString() : noValue
const fresh = (at?: string, maxAge = 3 * interval) => Boolean(at && Date.now() - Date.parse(at) <= maxAge)
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const usage = (used: number, total: number) => Math.round(used / total * 100)

function collapseHosts(hosts: Host[], targets: MonitorOverview[]): Host[] {
  const preferred = new Set(targets.map(row => row.binding.hostId))
  const entries = new Map<string, Host>()
  for (const host of hosts) {
    const key = endpoint(host)
    if (!entries.has(key) || (preferred.has(host.id) && !preferred.has(entries.get(key)!.id))) entries.set(key, host)
  }
  return [...entries.values()]
}

function StatusTag({ snapshot }: { snapshot?: ServerMonitorSnapshot }): JSX.Element {
  if (snapshot?.error) return <Tag color="warning">读取失败</Tag>
  if (!snapshot?.sample) return <Tag>待采样</Tag>
  return fresh(snapshot.sample.at) ? <Tag color="success">已更新</Tag> : <Tag color="warning">缓存</Tag>
}

function HostUsage({ sample }: { sample: ServerMonitorSample }): JSX.Element {
  const duration = Math.floor(sample.uptimeSeconds / 3600)
  return <Row gutter={[12, 12]}>
    <Col xs={24} md={12} xl={6}><Card size="small">
      <Statistic title="整机 CPU" value={percent(sample.cpuPercent)} />
      <Progress percent={Math.round(sample.cpuPercent)} showInfo={false} size="small" />
      <Typography.Text type="secondary">{sample.cpuCount} 个逻辑 CPU</Typography.Text>
    </Card></Col>
    <Col xs={24} md={12} xl={6}><Card size="small">
      <Statistic title="整机内存已用" value={bytes(sample.memoryUsedBytes)} />
      <Progress percent={usage(sample.memoryUsedBytes, sample.memoryTotalBytes)} showInfo={false} size="small" />
      <Typography.Text type="secondary">总计 {bytes(sample.memoryTotalBytes)}</Typography.Text>
    </Card></Col>
    <Col xs={24} md={12} xl={6}><Card size="small">
      <Statistic title="根分区已用" value={bytes(sample.rootUsedBytes)} />
      <Progress percent={usage(sample.rootUsedBytes, sample.rootTotalBytes)} showInfo={false} size="small" />
      <Typography.Text type="secondary">总计 {bytes(sample.rootTotalBytes)}</Typography.Text>
    </Card></Col>
    <Col xs={24} md={12} xl={6}><Card size="small">
      <Statistic title="运行时长" value={Math.floor(duration / 24) + ' 天 ' + duration % 24 + ' 小时'} />
      <Typography.Text type="secondary">{sample.hostname}</Typography.Text>
    </Card></Col>
  </Row>
}

function ProjectDiskCell({ disk: usage, diskError }: Pick<ProjectRow, 'disk' | 'diskError'>): JSX.Element {
  if (!usage) return <Typography.Text type="secondary">{diskError ? '采样失败' : noValue}</Typography.Text>
  return <Space direction="vertical" size={0}>
    <Space size={6} wrap>
      {bytes(usage.bytes)}
      {usage.stale && <Tag color="warning">上次采样</Tag>}
      {usage.partial && <Tag>部分统计</Tag>}
    </Space>
    <Typography.Text type="secondary"><time dateTime={usage.at}>{date(usage.at)}</time></Typography.Text>
  </Space>
}

function ProjectTable({ targets, projects, hosts, navigate, onEdit }: {
  targets: MonitorOverview[]; projects: Project[]; hosts: Host[]; navigate: (route: GlobalRoute) => void
  onEdit: (binding: MonitorBinding) => void
}): JSX.Element {
  return <Table<ProjectRow> size="small" rowKey="key" pagination={{ pageSize: 8, hideOnSinglePage: true }}
    dataSource={projectRows(targets, projects, hosts)} scroll={{ x: 1180 }} locale={{ emptyText: '没有已接入的项目' }}
    expandable={{ expandRowByClick: true }}
    onRow={row => row.children ? { style: { cursor: 'pointer' } } : {}}
    columns={[
      { title: '项目', width: 320, render: (_, row) => <MonitorProjectName row={row} targets={targets} onEdit={onEdit}>
        <Button type="link" style={{ paddingInline: 0 }} onClick={event => {
          event.stopPropagation()
          navigate({
            ...globalPage('monitoring', 'projects'), projectFilter: row.projectId, entityId: row.key
          })
        }} title={row.deployment && [row.deployment, row.containerId].filter(Boolean).join(' · ')}>{row.name}</Button>
      </MonitorProjectName> },
      { title: '环境', render: (_, row) => <Space wrap size={4}>{row.environment}
        {row.status && <Tag color="warning">{row.status}</Tag>}
      </Space> },
      { title: '服务器', render: (_, row) => row.hostName ?? noValue },
      { title: 'CPU', render: (_, row) => cpu(row.cpu) },
      { title: '内存', render: (_, row) => bytes(row.memory) },
      {
        title: <Tooltip title="项目目录与容器日志合计，下方为磁盘采样时间">项目磁盘</Tooltip>,
        width: 210, render: (_, row) => <ProjectDiskCell {...row} />
      },
      { title: 'CPU / 内存采样时间', render: (_, row) => <Space wrap>
        {date(row.at)}
        {row.at && !fresh(row.at) && <Tag color="warning">缓存</Tag>}
        {row.partial && row.at && <Tag>部分统计</Tag>}
      </Space> }
    ]} />
}

function MonitorDashboard({ monitoring, targets, servers, projects, hosts, navigate, onEdit }: {
  monitoring: boolean; targets: MonitorOverview[]; servers: ServerRow[]; projects: Project[]; hosts: Host[];
  onEdit: (binding: MonitorBinding) => void
  navigate: (route: GlobalRoute) => void
}): JSX.Element {
  const live = targets.filter(target => fresh(target.latest?.at))
  const coverage = live.length + ' / ' + targets.length + ' 个部署有近期样本'
  const cpuSamples = live.map(row => row.latest?.cpu_avg_vcpu).filter((value): value is number => value != null)
  const memorySamples = live.map(row => row.latest?.memory_bytes).filter((value): value is number => value != null)
  const disks = targets.flatMap(({ latest }) => {
    const disk = projectDiskUsage(latest)
    return disk && !disk.stale && !disk.partial ? [disk.bytes] : []
  })
  const sum = (values: number[]) => values.length ? values.reduce((total, value) => total + value, 0) : null
  const containerCount = live.length && live.every(row => !row.latest?.unavailable_services.length)
    ? live.reduce((total, row) => total + (row.latest?.containers.length ?? 0), 0) : noValue
  return <Space direction="vertical" size={16} style={{ width: '100%' }}>
    <Row gutter={[12, 12]}>
      <Col xs={12} lg={6}><Card size="small"><Statistic title="已监控服务器" value={servers.length} /></Card></Col>
      <Col xs={12} lg={6}><Card size="small"><Statistic title="已接入项目" value={new Set(targets.map(row => row.binding.projectId)).size} /></Card></Col>
      <Col xs={12} lg={6}><Card size="small"><Statistic title="部署数" value={targets.length} /></Card></Col>
      <Col xs={12} lg={6}><Card size="small"><Statistic title="运行容器" value={containerCount} /></Card></Col>
    </Row>
    <Card size="small" title="项目资源合计" extra={<Typography.Text type="secondary">{coverage}</Typography.Text>}>
      <Row gutter={[12, 12]}>
        <Col xs={24} md={8}><Statistic title={`CPU · ${cpuSamples.length} 个有效样本`} value={cpu(sum(cpuSamples))} /></Col>
        <Col xs={24} md={8}><Statistic title={`内存 · ${memorySamples.length} 个有效样本`} value={bytes(sum(memorySamples))} /></Col>
        <Col xs={24} md={8}><Statistic title={`目录和日志 · ${disks.length} 个有效样本`} value={bytes(sum(disks))} /></Col>
      </Row>
    </Card>
    <Card size="small" title="服务器" extra={<Button type="link" onClick={() => navigate(globalPage('monitoring', 'servers'))}>查看服务器</Button>}>
      <Table<ServerRow> size="small" rowKey={row => row.host.id} pagination={{ pageSize: 8, hideOnSinglePage: true }}
        loading={monitoring && servers.length === 0} dataSource={servers} locale={{ emptyText: '暂无监控主机' }}
        columns={[
          { title: '服务器', render: (_, row) => <Button type="link" style={{ paddingInline: 0 }} onClick={() => navigate({ ...globalPage('monitoring', 'servers'), entityId: row.host.id })}>{row.host.name}</Button> },
          { title: '整机 CPU', render: (_, row) => percent(row.snapshot?.sample?.cpuPercent) },
          { title: '内存已用', render: (_, row) => bytes(row.snapshot?.sample?.memoryUsedBytes) },
          { title: '根分区已用', render: (_, row) => bytes(row.snapshot?.sample?.rootUsedBytes) },
          { title: '采样状态', render: (_, row) => <StatusTag snapshot={row.snapshot} /> }
        ]} />
    </Card>
    <Card size="small" title="项目" extra={<Button type="link" onClick={() => navigate(globalPage('monitoring', 'projects'))}>查看项目</Button>}>
      <ProjectTable targets={targets} hosts={hosts} projects={projects} navigate={navigate} onEdit={onEdit} />
    </Card>
  </Space>
}

export function MonitoringWorkspace({ projects, route, onNavigate }: { projects: Project[]; route?: GlobalRoute; onNavigate?: (route: AppRoute) => void }): JSX.Element {
  const [legacyPage, setLegacyPage] = useState<MonitorPage>('dashboard')
  const [legacyEntity, setLegacyEntity] = useState<string>()
  const page = (route?.page ?? legacyPage) as MonitorPage
  const entityId = route?.entityId ?? legacyEntity
  const [hosts, setHosts] = useState<Host[]>([])
  const [targets, setTargets] = useState<MonitorOverview[]>([])
  const [editing, setEditing] = useState<MonitorBinding>()
  const [samples, setSamples] = useState<Record<string, ServerMonitorSnapshot>>({})
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const inProgress = useRef<{ key: string } | null>(null)
  const distinctHosts = useMemo(() => collapseHosts(hosts, targets), [hosts, targets])
  const matchedHost = hosts.find(host => host.id === entityId)
  const host = matchedHost ?? distinctHosts.find(item => targets.some(row => row.binding.hostId === item.id)) ?? distinctHosts[0]
  const active = host ? samples[endpoint(host)] : undefined
  const monitored = distinctHosts.filter(item => samples[endpoint(item)]?.sample || targets.some(row => {
    const source = hosts.find(profile => profile.id === row.binding.hostId)
    return source && endpoint(source) === endpoint(item)
  }))
  const navigate = (next: GlobalRoute) => {
    if (onNavigate) onNavigate(next)
    else {
      setLegacyPage(next.page as MonitorPage)
      setLegacyEntity(next.entityId)
    }
  }

  const update = useCallback(async () => {
    const request = { key: `${page}:${entityId ?? ''}` }
    if (page === 'projects' || page === 'config' || inProgress.current?.key === request.key) return
    inProgress.current = request
    const isCurrent = () => inProgress.current === request
    setPending(true)
    setError('')
    const api = window.forgeDesk.projectMonitor
    try {
      const [all, profiles] = await Promise.all([api.list(), window.forgeDesk.listTerminalRemoteHosts()])
      if (!isCurrent()) return
      setTargets(all)
      setHosts(profiles)
      const canonical = collapseHosts(profiles, all)
      const boundIds = new Set(all.map(row => row.binding.hostId))
      const boundEndpoints = new Set(profiles.filter(profile => boundIds.has(profile.id)).map(endpoint))
      const selected = profiles.find(profile => profile.id === entityId)
        ?? canonical.find(item => boundEndpoints.has(endpoint(item))) ?? canonical[0]
      const previous = await Promise.all(canonical.map(async profile => ({ profile, cached: await api.server({
        hostId: profile.id, refresh: false
      }).catch(() => ({ sample: null, error: null })) })))
      if (!isCurrent()) return
      setSamples(current => ({ ...Object.fromEntries(previous.map(({ profile, cached }) => [endpoint(profile), cached])), ...current }))
      const serverProfiles = page === 'servers'
        ? selected ? [selected] : []
        : previous.filter(({ profile, cached }) => cached.sample || boundEndpoints.has(endpoint(profile))).map(item => item.profile)
      const projectTargets = page === 'dashboard' ? all : all.filter(row => selected && profiles.some(profile =>
        profile.id === row.binding.hostId && endpoint(profile) === endpoint(selected)))
      // Limit concurrent SSH commands even when many deployments share a server.
      const jobs = [
        ...serverProfiles.map(profile => async () => {
          const snapshot = await api.server({ hostId: profile.id, refresh: true }).catch(err => ({ sample: null, error: message(err) }))
          if (isCurrent()) setSamples(current => ({ ...current, [endpoint(profile)]: { ...snapshot, sample: snapshot.sample ?? current[endpoint(profile)]?.sample ?? null } }))
        }),
        ...projectTargets.map(({ binding }) => async () => {
          const data = await api.refresh({ id: binding.id, range: '1h' }).catch(() => null)
          if (isCurrent() && data && !data.error) setTargets(current => current.map(row => row.binding.id === binding.id ? { ...row, latest: data.latest } : row))
        })
      ]
      for (let i = 0; i < jobs.length && isCurrent(); i += 3) await Promise.all(jobs.slice(i, i + 3).map(job => job()))
    } catch (err) {
      if (isCurrent()) setError(message(err))
    } finally {
      if (isCurrent()) {
        inProgress.current = null
        setPending(false)
      }
    }
  }, [page, entityId])

  useEffect(() => {
    if (page === 'projects' || page === 'config') return
    void update()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void update() }, interval)
    return () => {
      window.clearInterval(timer)
      inProgress.current = null
    }
  }, [page, update])

  const heading = MONITOR_PAGES.find(item => item.key === page)?.label
  return <Space direction="vertical" size={14} style={{ width: '100%' }}>
    {!route ? <Segmented<MonitorPage> value={page} onChange={value => navigate(globalPage('monitoring', value))} options={MONITOR_PAGES.map(item => ({ label: item.label, value: item.key }))} /> : null}
    {page === 'config' ? <MonitoringConfig projects={projects} /> : page === 'projects' ? <ProjectMonitorPanel key={`${route?.projectFilter ?? 'all'}:${entityId ?? ''}`} projects={projects} focusProjectId={route?.projectFilter} focusBindingId={entityId} /> : <>
      <div className="workspace-page-heading">
        <Typography.Title level={2}>{heading}</Typography.Title>
        <Space wrap>
          {page === 'servers' ? <Select aria-label="选择 SSH 服务器" placeholder="选择 SSH 服务器" value={host?.id}
            style={{ minWidth: 170 }} options={hosts.map(profile => ({ value: profile.id, label: profile.name }))}
            onChange={id => navigate({ ...globalPage('monitoring', 'servers'), entityId: id })} /> : null}
          <Button icon={<ReloadOutlined />} loading={pending} onClick={() => void update()}>刷新</Button>
        </Space>
      </div>
      {error ? <Alert type="warning" showIcon message={error} /> : null}
      {page === 'dashboard' ? <MonitorDashboard monitoring={pending} targets={targets} hosts={hosts} projects={projects}
        servers={monitored.map(item => ({ host: item, snapshot: samples[endpoint(item)] }))} navigate={navigate} onEdit={setEditing} />
        : host ? <>
          <Space wrap>
            <Typography.Text strong>{host.name}</Typography.Text><StatusTag snapshot={active} />
            <Typography.Text type="secondary">采样时间 {date(active?.sample?.at)}</Typography.Text>
          </Space>
          {active?.error ? <Alert type="warning" showIcon message={active.error} description={active.sample ? '正在显示上一次服务器样本。' : undefined} /> : null}
          {active?.sample ? <HostUsage sample={active.sample} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={pending ? '正在读取服务器' : '暂无服务器采样'} />}
          <Card size="small" title="此服务器的已接入项目">
            <ProjectTable targets={targets.filter(row => hosts.some(profile => profile.id === row.binding.hostId && endpoint(profile) === endpoint(host)))}
              hosts={hosts} projects={projects} navigate={navigate} onEdit={setEditing} />
          </Card>
        </> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={pending ? '正在加载 SSH 主机' : '暂无 SSH 主机'}>{!pending ? <Button onClick={() => navigate(globalPage('monitoring', 'config'))}>打开配置</Button> : null}</Empty>}
      {editing && <MonitorBindingDialog binding={editing} projects={projects} hosts={hosts}
        onClose={() => setEditing(undefined)} onSaved={binding => {
          setEditing(undefined)
          if (binding.hostId !== editing.hostId || binding.composeProject !== editing.composeProject) {
            inProgress.current = null
            void update()
          } else {
            setTargets(current => current.map(row => row.binding.id === binding.id ? { ...row, binding } : row))
          }
        }} />}
    </>}
  </Space>
}
