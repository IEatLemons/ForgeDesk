import { useEffect, useRef, useState } from 'react'
import { Alert, Breadcrumb, Button, Card, Input, Progress, Space, Table, Tag, Typography } from 'antd'
import { ArrowUpOutlined, FolderOpenOutlined, ReloadOutlined } from '@ant-design/icons'
import type { DirectoryUsageEntry, DirectoryUsageSnapshot, DirectoryUsageVolumes } from '../../shared/directory-usage'
import { ModuleBackButton } from './module-navigation'
import { formatMemoryBytes } from './system-monitor-view'
import { getErrorMessage } from './error-messages'

export function DirectoryUsagePanel({ onBack, onAnalyze }: { onBack: () => void; onAnalyze: (path: string) => void }): JSX.Element {
  const [disks, setDisks] = useState<DirectoryUsageVolumes>({ volumes: [], homePath: '', error: '' })
  const [snapshot, setSnapshot] = useState<DirectoryUsageSnapshot | null>(null)
  const [path, setPath] = useState('')
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const mounted = useRef(true), revision = useRef(0)
  useEffect(() => {
    mounted.current = true
    let stopped = false, pending = false
    const refreshDisks = async () => {
      try { const result = await window.forgeDesk.listDirectoryUsageVolumes(); if (!stopped) setDisks(result) }
      catch (failure) { if (!stopped) setError(getErrorMessage(failure)) }
    }
    const refresh = async () => {
      if (pending) return
      pending = true
      const current = revision.current
      try {
        const result = await window.forgeDesk.getDirectoryUsageSnapshot()
        if (!stopped && current === revision.current) {
          setSnapshot(result)
          setPath(value => value || result.path)
        }
      } catch (failure) { if (!stopped) setError(getErrorMessage(failure)) }
      finally { pending = false }
    }
    void refreshDisks(); void refresh()
    const poll = window.setInterval(() => { void refresh() }, 800)
    const disksPoll = window.setInterval(() => { void refreshDisks() }, 30_000)
    return () => { stopped = true; mounted.current = false; window.clearInterval(poll); window.clearInterval(disksPoll) }
  }, [])

  async function browse(target: string, refresh = false): Promise<void> {
    if (!target.trim()) return
    const current = ++revision.current
    setLoading(true); setError(''); setSearch('')
    try {
      const next = await window.forgeDesk.browseDirectoryUsage({ path: target.trim(), refresh })
      if (mounted.current && current === revision.current) { setSnapshot(next); setPath(next.path) }
    } catch (failure) { if (mounted.current && current === revision.current) setError(getErrorMessage(failure)) }
    finally { if (mounted.current && current === revision.current) setLoading(false) }
  }
  const entries = snapshot?.entries ?? []
  const total = entries.reduce((sum, row) => sum + row.sizeBytes, 0)
  const scanning = snapshot?.status === 'scanning'
  const columns = [
    { title: '目录 / 文件', key: 'name', width: 340, render: (_: unknown, row: DirectoryUsageEntry) => row.kind === 'directory'
      ? <Button type="link" icon={<FolderOpenOutlined />} style={{ padding: 0, height: 'auto', whiteSpace: 'normal', textAlign: 'left' }} onClick={() => { void browse(row.path) }}>{row.name}</Button>
      : <Typography.Text style={{ overflowWrap: 'anywhere' }}>{row.name} {row.kind === 'link' ? <Tag>符号链接 · 不跟随</Tag> : null}</Typography.Text> },
    { title: '占用空间', key: 'size', width: 170, sorter: (a: DirectoryUsageEntry, b: DirectoryUsageEntry) => a.sizeBytes - b.sizeBytes, defaultSortOrder: 'descend' as const,
      render: (_: unknown, row: DirectoryUsageEntry) => row.status === 'pending' || row.status === 'scanning' ? <Typography.Text type="secondary">{scanning ? '统计中…' : '未完成'}</Typography.Text> : row.mountCount && !row.sizeBytes ? '进入目录查看' : formatMemoryBytes(row.sizeBytes) },
    { title: '文件逻辑大小', key: 'logical', width: 150, render: (_: unknown, row: DirectoryUsageEntry) => row.status === 'completed' || row.status === 'error' ? formatMemoryBytes(row.logicalBytes) : '—' },
    { title: '本层占比', key: 'share', width: 160, render: (_: unknown, row: DirectoryUsageEntry) => <Progress percent={total ? Math.round(row.sizeBytes / total * 100) : 0} size="small" /> },
    { title: '状态', key: 'status', width: 250, render: (_: unknown, row: DirectoryUsageEntry) => <Space direction="vertical" size={2}>{row.errorCount ? <Typography.Text type="warning">{row.error || '统计不完整'}</Typography.Text> : null}{row.mountCount ? <Tag color="blue">含其他卷，需进入单独查看</Tag> : null}{!row.errorCount && !row.mountCount ? <Typography.Text type="secondary">{row.kind === 'link' ? '不统计链接目标' : row.status === 'completed' ? `${row.fileCount.toLocaleString()} 个文件` : scanning ? '等待 / 正在统计' : '未完成'}</Typography.Text> : null}</Space> }
  ]
  return <section className="workspace-section"><Space direction="vertical" size={16} style={{ width: '100%' }}>
    <ModuleBackButton label="工具箱" onClick={onBack} />
    <div><Typography.Title level={2}>磁盘目录占用</Typography.Title><Typography.Paragraph type="secondary">从磁盘根目录开始，一层一层查看每个目录；包含隐藏目录和整个应用包，无大小阈值，无需 AI。</Typography.Paragraph></div>
    <Space wrap><Button icon={<ReloadOutlined />} onClick={() => { void window.forgeDesk.listDirectoryUsageVolumes().then(setDisks).catch(failure => setError(getErrorMessage(failure))) }}>刷新磁盘</Button><Button disabled={!disks.homePath} onClick={() => { void browse(disks.homePath) }}>用户目录</Button><Button icon={<FolderOpenOutlined />} onClick={() => { void window.forgeDesk.selectDirectory().then(selected => selected ? browse(selected) : undefined).catch(failure => setError(getErrorMessage(failure))) }}>选择任意目录</Button></Space>
    {disks.error ? <Alert type="warning" message={disks.error} showIcon /> : null}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 12 }}>{disks.volumes.map(disk => <Card key={disk.mount} size="small" title={disk.mount === '/' ? '系统盘 /' : disk.mount} extra={<Button type="link" onClick={() => { void browse(disk.mount) }}>浏览磁盘</Button>}><Typography.Text type="secondary">{disk.filesystem}</Typography.Text><Progress percent={Math.round(disk.usagePercent)} size="small" /><Typography.Text>可用 {formatMemoryBytes(disk.availableBytes)} / 总计 {formatMemoryBytes(disk.totalBytes)}</Typography.Text></Card>)}</div>
    {error || snapshot?.error ? <Alert type="error" showIcon message={error || snapshot?.error} /> : null}
    <Space.Compact style={{ width: '100%' }}><Input aria-label="目录路径" placeholder="输入绝对路径，或选择上方磁盘" value={path} onChange={event => setPath(event.target.value)} onPressEnter={() => { void browse(path) }} /><Button type="primary" loading={loading} onClick={() => { void browse(path) }}>查看目录</Button></Space.Compact>
    {snapshot?.path ? <>
      <Breadcrumb items={snapshot.ancestors.map(item => ({ title: <button type="button" className="tw-plain" onClick={() => { void browse(item.path) }}>{item.name}</button> }))} />
      <Space wrap><Button icon={<ArrowUpOutlined />} disabled={!snapshot.parentPath} onClick={() => { if (snapshot.parentPath) void browse(snapshot.parentPath) }}>上一级</Button><Button icon={<ReloadOutlined />} onClick={() => { void browse(snapshot.path, true) }}>重新统计当前目录</Button>{scanning ? <Button onClick={() => { void window.forgeDesk.cancelDirectoryUsage().catch(failure => setError(getErrorMessage(failure))) }}>停止统计</Button> : null}<Button onClick={() => onAnalyze(snapshot.path)}>在此目录分析清理</Button><Typography.Text type="secondary">{scanning ? `正在统计 · 已检查 ${snapshot.filesScanned.toLocaleString()} 个文件` : snapshot.status === 'cancelled' ? '已停止，保留已完成结果' : '本层统计完成'} · {entries.length} 项 · 已统计占用 {formatMemoryBytes(total)}</Typography.Text></Space>
      {snapshot.currentPath ? <Typography.Text type="secondary" style={{ overflowWrap: 'anywhere' }}>{snapshot.currentPath}</Typography.Text> : null}
      <Input aria-label="筛选当前层目录" allowClear placeholder="筛选当前层目录或文件" value={search} onChange={event => setSearch(event.target.value)} style={{ maxWidth: 340 }} />
    </> : null}
    <Alert type="info" showIcon message="跨磁盘目录单独浏览，符号链接不跟随；无法读取的内容会标明统计不完整。" description="占用空间按文件系统块数累计，硬链接或共享数据可能重复统计；文件逻辑大小与实际占用可能不同，也不等于删除后立即释放的空间。完成结果缓存 60 秒，刷新可重新计算。" />
    <Table<DirectoryUsageEntry> rowKey="path" columns={columns} dataSource={entries.filter(row => row.name.toLowerCase().includes(search.toLowerCase()))} pagination={{ pageSize: 50, showSizeChanger: true }} scroll={{ x: 1050 }} locale={{ emptyText: snapshot?.path ? scanning ? '正在列出目录…' : '当前目录没有匹配项，或该目录无法读取' : '选择一个磁盘或目录开始逐层查看' }} />
  </Space></section>
}
