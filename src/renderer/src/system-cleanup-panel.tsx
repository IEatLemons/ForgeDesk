import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Empty, Input, InputNumber, Space, Spin, Table, Tag, Typography } from 'antd'
import { DeleteOutlined, FolderOpenOutlined, RobotOutlined } from '@ant-design/icons'
import type { SystemCleanupFile, SystemCleanupSnapshot } from '../../shared/system-cleanup'
import { ModuleBackButton } from './module-navigation'
import { formatMemoryBytes } from './system-monitor-view'
import { getErrorMessage } from './error-messages'
import { message } from './app-message'

const recommendations = { review: { label: '需核对用途', color: 'orange' }, keep: { label: '建议保留', color: 'red' }, candidate: { label: '可考虑清理', color: 'blue' } }

export function SystemCleanupPanel({ onBack }: { onBack: () => void }): JSX.Element {
  const [snapshot, setSnapshot] = useState<SystemCleanupSnapshot | null>(null)
  const [rootPath, setRootPath] = useState('')
  const [minSizeMb, setMinSizeMb] = useState(100)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const mounted = useRef(true)
  const actionPending = useRef(false)
  const busy = working || snapshot?.status === 'scanning' || snapshot?.status === 'analyzing'

  useEffect(() => {
    mounted.current = true
    let stopped = false
    let pending = false
    let initialized = false
    async function refresh(): Promise<void> {
      if (pending) return
      pending = true
      try {
        const next = await window.forgeDesk.getSystemCleanupSnapshot()
        if (!stopped) {
          setSnapshot(next)
          if (!initialized) { setRootPath(next.rootPath); setMinSizeMb(next.minSizeMb); initialized = true }
        }
      } catch (failure) { if (!stopped) setError(getErrorMessage(failure)) }
      finally { pending = false }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 1000)
    return () => { stopped = true; mounted.current = false; window.clearInterval(timer) }
  }, [])

  async function run(action: () => Promise<void>): Promise<void> {
    if (actionPending.current) return
    actionPending.current = true
    setWorking(true)
    setError('')
    try { await action() }
    catch (failure) { if (mounted.current) setError(getErrorMessage(failure)) }
    finally { actionPending.current = false; if (mounted.current) setWorking(false) }
  }

  async function scan(): Promise<void> {
    const next = await window.forgeDesk.startSystemCleanup({ rootPath, minSizeMb })
    if (mounted.current) setSnapshot(next)
  }

  async function trash(file: SystemCleanupFile): Promise<void> {
    if (!snapshot) return
    const result = await window.forgeDesk.trashSystemCleanupFile({ scanId: snapshot.scanId, fileId: file.id })
    if (mounted.current) {
      setSnapshot(result.snapshot)
      if (!result.cancelled) message.success('已移到废纸篓，可在系统废纸篓中恢复')
    }
  }

  const files = snapshot?.files ?? []
  const trashed = files.filter(file => file.status === 'trashed')
  const listedBytes = files.filter(file => file.status === 'pending').reduce((sum, file) => sum + file.sizeBytes, 0)
  const columns = [
    { title: '文件', key: 'path', width: 360, render: (_: unknown, file: SystemCleanupFile) => <Space direction="vertical" size={2}><Typography.Text strong style={{ overflowWrap: 'anywhere' }}>{file.path.split(/[/\\]/).pop()}</Typography.Text><Typography.Text type="secondary" style={{ overflowWrap: 'anywhere' }}>{file.path}</Typography.Text></Space> },
    { title: '大小', dataIndex: 'sizeBytes', key: 'size', width: 120, sorter: (a: SystemCleanupFile, b: SystemCleanupFile) => a.sizeBytes - b.sizeBytes, render: (value: number) => formatMemoryBytes(value) },
    { title: '修改时间', dataIndex: 'modifiedAt', key: 'modified', width: 175, render: (value: string) => new Date(value).toLocaleString() },
    { title: 'Codex 分析', key: 'analysis', width: 360, render: (_: unknown, file: SystemCleanupFile) => <Space direction="vertical" size={4}><Tag color={recommendations[file.recommendation].color}>{recommendations[file.recommendation].label}</Tag><Typography.Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{file.reason}</Typography.Text></Space> },
    { title: '操作', key: 'action', width: 165, render: (_: unknown, file: SystemCleanupFile) => file.status === 'trashed' ? <Tag color="green">已移到废纸篓</Tag> : <Space direction="vertical" size={8}><Button icon={<FolderOpenOutlined />} disabled={busy} onClick={() => { void run(() => window.forgeDesk.revealResourceProcess(file.path)) }}>在文件夹中显示</Button><Button danger icon={<DeleteOutlined />} disabled={busy} onClick={() => { void run(() => trash(file)) }}>逐个确认删除</Button></Space> }
  ]

  return <section className="workspace-section tools-workspace">
    <Space direction="vertical" size={20} style={{ width: '100%' }}>
      <ModuleBackButton label="工具箱" onClick={onBack} />
      <div><Typography.Title level={2}>系统清理</Typography.Title><Typography.Paragraph type="secondary">扫描磁盘大文件，借助内置 Codex 分析用途与清理风险，再由你逐个确认。</Typography.Paragraph></div>
      <Alert type="info" showIcon message="每个文件单独确认，确认后移到废纸篓" description="仅将路径、大小和修改时间交给当前 Codex 账号分析，不读取文件内容。系统目录、凭据、应用包和符号链接会跳过。移到废纸篓后可恢复，清空废纸篓后才会释放磁盘空间。" />
      <Card title="扫描范围">
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Space.Compact style={{ width: '100%' }}><Input aria-label="扫描目录" value={rootPath} disabled={busy || !snapshot} onChange={event => setRootPath(event.target.value)} placeholder="默认扫描当前用户目录" /><Button icon={<FolderOpenOutlined />} disabled={busy || !snapshot} onClick={() => { void run(async () => { const path = await window.forgeDesk.selectDirectory(); if (path && mounted.current) setRootPath(path) }) }}>选择目录</Button></Space.Compact>
          <Space wrap><Typography.Text>最小文件大小</Typography.Text><InputNumber aria-label="最小文件大小（MB）" min={1} max={1048576} value={minSizeMb} disabled={busy} addonAfter="MB" onChange={value => setMinSizeMb(value ?? 100)} /><Button type="primary" icon={<RobotOutlined />} disabled={busy || !snapshot} onClick={() => { void run(scan) }}>扫描并用 Codex 分析</Button>{snapshot?.status === 'scanning' ? <Button onClick={() => { void window.forgeDesk.cancelSystemCleanup().catch(failure => setError(getErrorMessage(failure))) }}>停止扫描</Button> : null}</Space>
        </Space>
      </Card>
      {error || snapshot?.error ? <Alert type="error" showIcon message={error || snapshot?.error} /> : null}
      {snapshot?.aiError ? <Alert type="warning" showIcon message="Codex 分析未完成，扫描结果已保留" description={snapshot.aiError} action={<Button disabled={busy} onClick={() => { void run(async () => { const next = await window.forgeDesk.analyzeSystemCleanup(); if (mounted.current) setSnapshot(next) }) }}>重试分析</Button>} /> : null}
      {snapshot?.status === 'scanning' || snapshot?.status === 'analyzing' ? <Space><Spin size="small" /><Typography.Text>{snapshot.status === 'scanning' ? `正在扫描 · 已检查 ${snapshot.filesScanned.toLocaleString()} 个文件` : 'Codex 正在分析大文件用途与风险…'}</Typography.Text></Space> : null}
      {snapshot?.currentPath ? <Typography.Text type="secondary" style={{ overflowWrap: 'anywhere' }}>{snapshot.currentPath}</Typography.Text> : null}
      {snapshot?.summary ? <Card title="Codex 分析摘要"><Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>{snapshot.summary}</Typography.Paragraph></Card> : null}
      <Card title="大文件清单" extra={<Input aria-label="搜索大文件" allowClear placeholder="搜索文件路径" value={search} onChange={event => setSearch(event.target.value)} style={{ maxWidth: 240 }} />}>
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {snapshot?.scanId ? <Typography.Text type="secondary">{snapshot.status === 'cancelled' ? '扫描已停止，以下为部分结果。' : ''}扫描范围：{snapshot.rootPath} · 已检查 {snapshot.filesScanned.toLocaleString()} 个文件 · 发现 {snapshot.candidateCount} 个大文件 · 清单待处理 {formatMemoryBytes(listedBytes)} · 已移到废纸篓 {trashed.length} 个 · 跳过 {snapshot.skippedCount} 处受保护、权限不足或不可读取的路径</Typography.Text> : null}
          {snapshot?.truncated ? <Alert type="info" message="仅显示最大的 200 个文件，可缩小扫描范围或调整阈值后继续扫描。" /> : null}
          <Table<SystemCleanupFile> rowKey="id" columns={columns} dataSource={files.filter(file => file.path.toLowerCase().includes(search.toLowerCase()))} pagination={{ pageSize: 20, showSizeChanger: true }} scroll={{ x: 1180 }} locale={{ emptyText: <Empty description={snapshot?.status === 'idle' || !snapshot ? '选择扫描目录后开始分析' : snapshot.status === 'scanning' ? '扫描完成后显示大文件' : '当前范围内没有匹配的大文件'} /> }} />
        </Space>
      </Card>
    </Space>
  </section>
}
