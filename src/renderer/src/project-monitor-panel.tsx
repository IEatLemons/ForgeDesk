import { LineChartOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Col, Descriptions, Empty, Row, Segmented, Select, Space, Statistic, Table, Tag, Typography, theme } from 'antd'
import { combinedDetails, projectRows, selectionPath, type Host, type ProjectRow, type TrendHistory } from './monitoring-project-rows'
import { MonitorProjectName } from './monitor-project-name'
import { MonitorBindingActions } from './monitor-binding-actions'
import { MonitorBindingDialog } from './monitor-binding-dialog'
import ReactECharts from 'echarts-for-react'
import type { EChartsOption } from 'echarts'
import { useCallback, useEffect, useState } from 'react'
import {
  diskSampleMaxAge, monitorRanges, projectDiskUsage, type MonitorBinding, type MonitorOverview,
  type MonitorRange, type MonitorSnapshot
} from '../../shared/project-monitor'

type ProjectOption = { id: string; name: string; archivedAt?: string | null }
const labels: Record<MonitorRange, string> = { '1h': '1 小时', '24h': '24 小时', '7d': '7 天', '30d': '30 天' }
const missing = '—'
const mib = 1024 ** 2

const vcpu = (value?: number | null): string => value == null ? missing : value.toFixed(3) + ' vCPU'
const bytes = (value?: number | null): string => value == null ? missing
  : value >= 1024 * mib ? (value / mib / 1024).toFixed(2) + ' GiB'
  : (value / mib).toFixed(2) + ' MiB'
const time = (value?: string): string => value ? new Date(value).toLocaleString() : missing
const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error)

function metricSeries(history: TrendHistory, field: 'cpu_avg_vcpu' | 'memory_bytes'): Array<[number, number | null]> {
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

function diskSeries(history: TrendHistory, field: 'project_directory_bytes' | 'container_log_bytes'): Array<[number, number | null]> {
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

function MonitorDetails({ targets, partial, onLatest }: {
  targets: MonitorOverview[]
  partial: boolean
  onLatest: (id: string, latest: MonitorSnapshot['latest']) => void
}): JSX.Element {
  const [range, setRange] = useState<MonitorRange>('24h')
  const [results, setResults] = useState<MonitorSnapshot[]>(() =>
    targets.map(({ latest }) => ({ history: null, latest, error: null })))
  const [loading, setLoading] = useState(false)
  const [refreshCount, setRefreshCount] = useState(0)
  const [bindingIds] = useState(() => targets.map(({ binding }) => binding.id))

  useEffect(() => {
    let active = true
    let pending = false
    const api = window.forgeDesk.projectMonitor
    setResults(current => current.map(item => ({ ...item, history: null, error: null })))
    async function refresh(showLoading: boolean): Promise<void> {
      if (pending) return
      pending = true
      if (showLoading) setLoading(true)
      // 总组可能覆盖十多个部署，限制并发并在切换项目后停止派发。
      async function readBinding(id: string, index: number): Promise<void> {
        try {
          const snapshot = await api.refresh({ id, range })
          if (!active) return
          setResults(current => current.map((item, i) => i === index ? snapshot : item))
          if (!snapshot.error) onLatest(id, snapshot.latest)
        } catch (error) {
          if (active) setResults(current => current.map((item, i) => i === index ? { ...item, error: errorMessage(error) } : item))
        }
      }
      for (let i = 0; active && i < bindingIds.length; i += 3) {
        await Promise.all(bindingIds.slice(i, i + 3).map((id, offset) => readBinding(id, i + offset)))
      }
      pending = false
      if (active && showLoading) setLoading(false)
    }
    void Promise.all(bindingIds.map(id => api.read({ id, range }).catch(() => null))).then(cached => {
      if (!active) return
      setResults(current => current.map((item, i) => cached[i] ?? item))
      void refresh(true)
    })
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(false) }
    const interval = window.setInterval(onVisible, 60_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [bindingIds, range, refreshCount, onLatest])

  const { latest, history, error } = combinedDetails(results)
  const grouped = targets.length > 1
  const containers = results.flatMap((item, index) => (item.latest?.containers ?? []).map(container => ({
    ...container, environment: targets[index].binding.environment
  })))
  const stale = latest && Date.now() - Date.parse(latest.at) > 180_000
  const disk = projectDiskUsage(latest)
  return <Space direction="vertical" size={14} style={{ width: '100%' }}>
    <Card size="small" title={grouped ? "当前用量合计" : "当前用量"} extra={<Button icon={<ReloadOutlined />} loading={loading} onClick={() => setRefreshCount(count => count + 1)}>刷新</Button>}>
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
        {(partial || disk?.partial || (grouped && results.some(item => !item.latest?.disk))) && <Tag>部分统计</Tag>}
      </Space>
    </Card>
    {error ? <Alert showIcon type="warning" message={error} description={latest ? '当前显示上次成功读取的样本。' : undefined} /> : null}
    {latest?.unavailable_services.length ? <Alert showIcon type="warning" message={`部分容器采样失败：${latest.unavailable_services.join('、')}`} /> : null}
    <Card size="small" title="容器明细" extra={latest ? <Tag>{latest.containers.length} 个容器</Tag> : null}>
      <Table size="small" rowKey="id" pagination={false} dataSource={containers}
        locale={{ emptyText: latest ? '采样时无运行容器' : '等待首次采样' }}
        columns={[
          ...(grouped ? [{ title: '部署环境', dataIndex: 'environment' }] : []),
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
        CPU 和内存按 {history.bucketSeconds / 60} 分钟显示{grouped ? '各部署区间峰值之和' : '区间峰值'}。磁盘显示区间内最后一次测量值。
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
  const [hosts, setHosts] = useState<Host[]>([])
  const [selected, setSelected] = useState(focusBindingId)
  const [expanded, setExpanded] = useState<string[]>([])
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
      setHosts(remoteHosts)
    } catch (error) {
      setLoadError(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void reload() }, [])
  const visibleTargets = targets.filter(({ binding }) =>
    (!hostFilter || binding.hostId === hostFilter) && (!focusProjectId || binding.projectId === focusProjectId))
  const rows = projectRows(visibleTargets, projects, hosts)
  const path = selectionPath(rows, selected)
  const target = path.at(-1) ?? rows[0]
  const expandedKeys = [...new Set([...expanded, ...path.slice(0, -1).map(row => row.key)])]
  const detailTargets = visibleTargets.filter(({ binding }) => target?.bindingIds.includes(binding.id))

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
    <Table<ProjectRow> size="small" loading={loading} rowKey="key" pagination={false} dataSource={rows} scroll={{ x: 1150 }}
      expandable={{
        expandedRowKeys: expandedKeys,
        expandRowByClick: true,
        onExpand: (open, row) => {
          if (!row.children) return
          setExpanded(open ? [...expandedKeys, row.key] : expandedKeys.filter(key => key !== row.key))
          setSelected(row.key)
        }
      }}
      onRow={row => ({ style: { cursor: 'pointer' }, onClick: () => setSelected(row.key) })}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无已接入的监控项目" /> }}
      columns={[
        { title: '项目', width: 330, render: (_, row) => <MonitorProjectName row={row} targets={visibleTargets} onEdit={binding => setEditor({ binding })}>
          <Button type="link" icon={<LineChartOutlined />} onClick={event => {
            event.stopPropagation()
            setSelected(row.key)
          }} aria-pressed={target?.key === row.key} style={{ paddingInline: 0 }}
            title={row.deployment && [row.deployment, row.containerId].filter(Boolean).join(' · ')}>{row.name}</Button>
        </MonitorProjectName> },
        { title: '部署环境', render: (_, row) => <Space wrap size={4}>{row.environment}
          {row.status && <Tag color="warning">{row.status}</Tag>}
        </Space> },
        { title: 'SSH 主机', render: (_, row) => row.hostName ?? '连接已移除' },
        { title: 'CPU', render: (_, row) => vcpu(row.cpu) },
        { title: '内存', render: (_, row) => bytes(row.memory) },
        { title: '最近采样', render: (_, row) => <Space wrap>
          {time(row.at)}
          {row.at && row.partial && <Tag>部分统计</Tag>}
          {row.at && Date.now() - Date.parse(row.at) > 180_000 && <Tag color="warning">缓存</Tag>}
        </Space> },
        { title: '容器 ID / 操作', render: (_, row) => {
          if (row.deployment) return <Typography.Text type="secondary" code>{row.containerId ?? missing}</Typography.Text>
          const binding = visibleTargets.find(item => item.binding.id === row.bindingId)?.binding
          return binding ? <div onClick={event => event.stopPropagation()}>
            <MonitorBindingActions id={binding.id} onEdit={() => setEditor({ binding })} onUnbound={reload} />
          </div> : null
        } }
      ]} />
    {target ? <>
      <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }} items={[
        { label: '项目', children: path.length ? path.map(row => row.name).join(' / ') : target.name },
        { label: '环境', children: target.environment },
        { label: 'Compose 项目', children: <Space wrap>{detailTargets.map(({ binding }) =>
          <Typography.Text key={binding.id} code>{binding.composeProject}</Typography.Text>)}</Space> }
      ]} />
      {target.deployment && detailTargets.length === 1 && <Space>
        <Typography.Text type="secondary">所属部署 · {target.deployment}</Typography.Text>
        <MonitorBindingActions id={detailTargets[0].binding.id} onEdit={() => setEditor({ binding: detailTargets[0].binding })} onUnbound={reload} />
      </Space>}
      <MonitorDetails key={JSON.stringify(detailTargets.map(({ binding }) => [binding.id, binding.sourceId, binding.hostId, binding.composeProject]))}
        targets={detailTargets} partial={target.partial} onLatest={onLatest} />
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
