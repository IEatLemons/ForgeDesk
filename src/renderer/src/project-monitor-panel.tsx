import { LineChartOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Col, Descriptions, Empty, Row, Segmented, Select, Space, Statistic, Table, Tag, Typography, theme } from 'antd'
import { MonitorBindingActions } from './monitor-binding-actions'
import { MonitorBindingDialog } from './monitor-binding-dialog'
import ReactECharts from 'echarts-for-react'
import type { EChartsOption } from 'echarts'
import { useCallback, useEffect, useState } from 'react'
import {
  diskSampleMaxAge, monitorRanges, projectDiskUsage, type MonitorBinding, type MonitorHistory, type MonitorOverview,
  type MonitorRange, type MonitorSnapshot
} from '../../shared/project-monitor'

type ProjectOption = { id: string; name: string; archivedAt?: string | null }
type HostOption = { id: string; name: string }
const labels: Record<MonitorRange, string> = { '1h': '1 小时', '24h': '24 小时', '7d': '7 天', '30d': '30 天' }
const missing = '—'
const mib = 1024 ** 2

const vcpu = (value?: number | null): string => value == null ? missing : value.toFixed(3) + ' vCPU'
const bytes = (value?: number | null): string => value == null ? missing
  : value >= 1024 * mib ? (value / mib / 1024).toFixed(2) + ' GiB'
  : (value / mib).toFixed(2) + ' MiB'
const time = (value?: string): string => value ? new Date(value).toLocaleString() : missing
const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error)

function metricSeries(history: MonitorHistory, field: 'cpu_avg_vcpu' | 'memory_bytes'): Array<[number, number | null]> {
  const points: Array<[number, number | null]> = []
  const scale = field === 'memory_bytes' ? mib : 1
  for (const point of history.points) {
    const at = Date.parse(point.at)
    const previous = points.at(-1)
    if (previous && at - previous[0] > history.bucketSeconds * 1500) points.push([previous[0] + history.bucketSeconds * 1000, null])
    const value = point[field]
    points.push([at, value === null ? null : value / scale])
  }
  return points
}

function diskSeries(history: MonitorHistory, field: 'project_directory_bytes' | 'container_log_bytes'): Array<[number, number | null]> {
  const points: Array<[number, number | null]> = []
  const seen = new Set<string>()
  for (const point of history.points) {
    const disk = point.disk
    if (!disk || seen.has(disk.at)) continue
    seen.add(disk.at)
    const at = Date.parse(disk.at)
    const previous = points.at(-1)
    if (previous && at - previous[0] > diskSampleMaxAge) points.push([previous[0] + 15 * 60 * 1000, null])
    points.push([at, disk[field] / mib])
  }
  return points
}

function MonitorTrend({ title, unit, lines }: { title: string; unit: string; lines: { name: string; data: Array<[number, number | null]> }[] }): JSX.Element {
  const { token } = theme.useToken()
  const option: EChartsOption = {
    animation: false,
    color: [token.colorPrimary, token.colorSuccess],
    tooltip: { trigger: 'axis' },
    legend: lines.length > 1 ? { textStyle: { color: token.colorTextSecondary } } : undefined,
    grid: { left: 12, right: 18, top: 35, bottom: 12, containLabel: true },
    xAxis: { type: 'time', axisLabel: { color: token.colorTextSecondary, hideOverlap: true } },
    yAxis: {
      type: 'value', name: unit, min: 0, nameTextStyle: { color: token.colorTextSecondary },
      axisLabel: { color: token.colorTextSecondary }, splitLine: { lineStyle: { color: token.colorBorderSecondary } }
    },
    series: lines.map(({ name, data }) => ({
      name, data, type: 'line', connectNulls: false, showSymbol: data.length < 3, symbolSize: 6
    }))
  }
  return <Card size="small" title={title}>
    {lines.some(line => line.data.some(([, value]) => value !== null))
      ? <ReactECharts option={option} style={{ height: 185 }} notMerge lazyUpdate />
      : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="此时间范围没有样本" />}
  </Card>
}

function MonitorDetails({ target, onLatest }: { target: MonitorOverview; onLatest: (id: string, latest: MonitorSnapshot['latest']) => void }): JSX.Element {
  const { binding } = target
  const [range, setRange] = useState<MonitorRange>('24h')
  const [result, setResult] = useState<MonitorSnapshot>({ history: null, latest: target.latest, error: null })
  const [loading, setLoading] = useState(false)
  const [refreshCount, setRefreshCount] = useState(0)

  useEffect(() => {
    let active = true
    let pending = false
    const query = { id: binding.id, range }
    setResult(current => ({ ...current, history: null, error: null }))
    async function refresh(showLoading: boolean): Promise<void> {
      if (pending) return
      pending = true
      if (showLoading) setLoading(true)
      try {
        const snapshot = await window.forgeDesk.projectMonitor.refresh(query)
        if (!active) return
        setResult(snapshot)
        if (!snapshot.error) onLatest(binding.id, snapshot.latest)
      } catch (error) {
        if (active) setResult(current => ({ ...current, error: errorMessage(error) }))
      } finally {
        pending = false
        if (active && showLoading) setLoading(false)
      }
    }
    void window.forgeDesk.projectMonitor.read(query).then(cached => {
      if (active) setResult(cached)
    }).catch(() => undefined).finally(() => { if (active) void refresh(true) })
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(false) }, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(false) }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [binding.id, range, refreshCount, onLatest])

  const { latest, history, error } = result
  const stale = latest && Date.now() - Date.parse(latest.at) > 180_000
  const disk = projectDiskUsage(latest)
  return <Space direction="vertical" size={14} style={{ width: '100%' }}>
    <Card size="small" title="当前用量" extra={<Button icon={<ReloadOutlined />} loading={loading} onClick={() => setRefreshCount(count => count + 1)}>刷新</Button>}>
      <Row gutter={[16, 12]}>
        <Col xs={12} md={6}><Statistic title="CPU" value={vcpu(latest?.cpu_avg_vcpu)} /></Col>
        <Col xs={12} md={6}><Statistic title="内存" value={bytes(latest?.memory_bytes)} /></Col>
        <Col xs={12} md={6}><Statistic title="项目目录" value={bytes(latest?.disk?.project_directory_bytes)} /></Col>
        <Col xs={12} md={6}><Statistic title="容器日志" value={bytes(latest?.disk?.container_log_bytes)} /></Col>
      </Row>
      <Space wrap size={[12, 4]} style={{ marginTop: 14 }}>
        <Typography.Text type="secondary">采样时间 {time(latest?.at)}</Typography.Text>
        <Typography.Text type="secondary">磁盘更新 {time(latest?.disk?.at)}</Typography.Text>
        {stale ? <Tag color="warning">采样已停更</Tag> : null}
        {disk?.stale || latest?.disk_error ? <Tag color="warning">磁盘数据待更新</Tag> : null}
        {disk?.partial && <Tag>部分统计</Tag>}
      </Space>
    </Card>
    {error ? <Alert showIcon type="warning" message={error} description={latest ? '当前显示上次成功读取的样本。' : undefined} /> : null}
    {latest?.unavailable_services.length ? <Alert showIcon type="warning" message={`部分容器采样失败：${latest.unavailable_services.join('、')}`} /> : null}
    <Card size="small" title="容器明细" extra={latest ? <Tag>{latest.containers.length} 个容器</Tag> : null}>
      <Table size="small" rowKey="id" pagination={false} dataSource={latest?.containers ?? []}
        locale={{ emptyText: latest ? '采样时无运行容器' : '等待首次采样' }}
        columns={[
          { title: 'Compose 服务', dataIndex: 'service' },
          { title: '容器 ID', dataIndex: 'id', render: (id: string) => <Typography.Text code>{id}</Typography.Text> },
          { title: 'CPU', dataIndex: 'cpu_avg_vcpu', align: 'right', render: vcpu },
          { title: '内存', dataIndex: 'memory_bytes', align: 'right', render: bytes }
        ]} />
    </Card>
    <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}>
      <Typography.Title level={5} style={{ margin: 0 }}>历史趋势</Typography.Title>
      <Segmented<MonitorRange> value={range} onChange={setRange} options={monitorRanges.map(value => ({ value, label: labels[value] }))} />
    </Space>
    {history ? <Space direction="vertical" size={12} style={{ width: '100%' }}>
      {history.bucketSeconds > 60 ? <Typography.Text type="secondary">
        CPU 和内存按 {history.bucketSeconds / 60} 分钟显示区间峰值。磁盘显示区间内最后一次测量值。
      </Typography.Text> : null}
      <Row gutter={[12, 12]}>
        <Col xs={24} xl={12}><MonitorTrend title="CPU" unit="vCPU" lines={[{ name: 'CPU', data: metricSeries(history, 'cpu_avg_vcpu') }]} /></Col>
        <Col xs={24} xl={12}><MonitorTrend title="内存" unit="MiB" lines={[{ name: '内存', data: metricSeries(history, 'memory_bytes') }]} /></Col>
      </Row>
      <MonitorTrend title="磁盘（项目目录和容器日志）" unit="MiB" lines={[
        { name: '项目目录', data: diskSeries(history, 'project_directory_bytes') },
        { name: '容器日志', data: diskSeries(history, 'container_log_bytes') }
      ]} />
    </Space> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={loading ? '正在读取历史' : '暂无历史记录'} />}
  </Space>
}

export function ProjectMonitorPanel({ projects, focusProjectId, focusBindingId }: { projects: ProjectOption[]; focusProjectId?: string; focusBindingId?: string }): JSX.Element {
  const [targets, setTargets] = useState<MonitorOverview[]>([])
  const [hosts, setHosts] = useState<HostOption[]>([])
  const [selected, setSelected] = useState<string>()
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [editor, setEditor] = useState<{ binding?: MonitorBinding }>()
  const [hostFilter, setHostFilter] = useState<string>()

  async function reload(): Promise<void> {
    setLoading(true)
    setLoadError('')
    try {
      const [all, remoteHosts] = await Promise.all([window.forgeDesk.projectMonitor.list(), window.forgeDesk.listTerminalRemoteHosts()])
      setTargets(all)
      setHosts(remoteHosts.map(({ id, name }) => ({ id, name })))
    } catch (error) {
      setLoadError(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void reload() }, [])
  const visibleTargets = targets.filter(({ binding }) =>
    (!hostFilter || binding.hostId === hostFilter) && (!focusProjectId || binding.projectId === focusProjectId))
  const target = visibleTargets.find(({ binding }) => binding.id === selected)
    ?? visibleTargets.find(({ binding }) => binding.id === focusBindingId)
    ?? visibleTargets.find(({ binding }) => binding.projectId === focusProjectId)
    ?? visibleTargets[0]

  const onLatest = useCallback((id: string, latest: MonitorSnapshot['latest']) => {
    setTargets(previous => previous.map(row => row.binding.id === id ? { ...row, latest } : row))
  }, [])

  return <Space direction="vertical" size={16} style={{ width: '100%' }}>
    <div className="workspace-page-heading">
      <Typography.Title level={2}>项目监控</Typography.Title>
      <Space wrap>
        <Select aria-label="按 SSH 主机筛选" allowClear placeholder="全部主机" style={{ minWidth: 155 }}
          value={hostFilter} onChange={setHostFilter} options={hosts.map(host => ({ value: host.id, label: host.name }))} />
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditor({})}>接入项目</Button>
      </Space>
    </div>
    {loadError ? <Alert showIcon type="error" message={loadError} action={<Button size="small" onClick={() => void reload()}>重试</Button>} /> : null}
    <Table size="small" loading={loading} rowKey={row => row.binding.id} pagination={false} dataSource={visibleTargets}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无已接入的监控项目" /> }}
      columns={[
        { title: '项目', render: (_, row) => <Button type="link" icon={<LineChartOutlined />} onClick={() => setSelected(row.binding.id)} aria-pressed={target?.binding.id === row.binding.id} style={{ paddingInline: 0 }}>
          {projects.find(project => project.id === row.binding.projectId)?.name ?? row.binding.composeProject}
        </Button> },
        { title: '部署环境', render: (_, row) => row.binding.environment },
        { title: 'SSH 主机', render: (_, row) => hosts.find(host => host.id === row.binding.hostId)?.name ?? '连接已移除' },
        { title: 'CPU', render: (_, row) => vcpu(row.latest?.cpu_avg_vcpu) },
        { title: '内存', render: (_, row) => bytes(row.latest?.memory_bytes) },
        { title: '最近采样', render: (_, row) => time(row.latest?.at) },
        { title: '操作', render: (_, { binding }) => <MonitorBindingActions id={binding.id}
          onEdit={() => setEditor({ binding })} onUnbound={reload} /> }
      ]} />
    {target ? <>
      <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }} items={[
        { label: '项目', children: projects.find(project => project.id === target.binding.projectId)?.name ?? target.binding.composeProject },
        { label: '环境', children: target.binding.environment },
        { label: 'Compose 项目', children: <Typography.Text code>{target.binding.composeProject}</Typography.Text> }
      ]} />
      <MonitorDetails key={JSON.stringify([target.binding.id, target.binding.sourceId, target.binding.hostId, target.binding.composeProject])} target={target} onLatest={onLatest} />
    </> : null}
    {editor ? <MonitorBindingDialog binding={editor.binding} projects={projects} hosts={hosts} initialProjectId={focusProjectId}
      onClose={() => setEditor(undefined)} onSaved={binding => {
        setHostFilter(undefined)
        setSelected(binding.id)
        setEditor(undefined)
        void reload()
      }} /> : null}
  </Space>
}
