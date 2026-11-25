import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Checkbox, Empty, Input, InputNumber, Space, Spin, Table, Tabs, Tag, Typography } from 'antd'
import { DirectoryUsagePanel } from './directory-usage-panel'
import { DeleteOutlined, FolderOpenOutlined, RobotOutlined } from '@ant-design/icons'
import type { SystemCleanupFile, SystemCleanupSnapshot, SystemCleanupBulkTrashResult } from '../../shared/system-cleanup'
import { identifyCleanupFile, isRetainedCleanupFile, isBulkCleanupCandidate } from '../../shared/system-cleanup'
import { ModuleBackButton } from './module-navigation'
import { formatMemoryBytes } from './system-monitor-view'
import { getErrorMessage } from './error-messages'
import { message } from './app-message'

const recommendations = { review: { label: '需核对用途', color: 'orange' }, keep: { label: '建议保留', color: 'red' }, candidate: { label: '可考虑清理', color: 'blue' } }

function CleanupAnalysis({ file }: { file: SystemCleanupFile }): JSX.Element {
  if (file.analysisStatus !== 'completed' || !file.analysis) return <Space direction="vertical" size={6}>
    <Tag color={file.analysisStatus === 'failed' ? 'red' : 'orange'}>{file.analysisStatus === 'failed' ? 'AI 分析失败' : file.analysisStatus === 'analyzing' ? 'AI 正在分析' : '尚未进行 AI 分析'}</Tag>
    <Typography.Text type="secondary">{file.analysisStatus === 'failed' ? file.analysisError : '已扫描到大文件，尚无 AI 结论。请等待分析完成，或点击“分析未完成项”。'}</Typography.Text>
  </Space>
  return <Space direction="vertical" size={6}>
    <Space wrap><Tag color="green">AI 已分析</Tag><Tag color={recommendations[file.recommendation].color}>{recommendations[file.recommendation].label}</Tag></Space>
    <Typography.Text><strong>用途：</strong>{file.analysis.purpose}</Typography.Text>
    <Typography.Text><strong>删除影响：</strong>{file.analysis.impact}</Typography.Text>
    <Typography.Text><strong>恢复条件：</strong>{file.analysis.recovery}</Typography.Text>
    <Typography.Text><strong>建议：</strong>{file.reason}</Typography.Text>
  </Space>
}

function SystemCleanupAnalysisPanel({ onBack, selectedPath }: { onBack: () => void; selectedPath?: string }): JSX.Element {
  const [snapshot, setSnapshot] = useState<SystemCleanupSnapshot | null>(null)
  const [rootPath, setRootPath] = useState('')
  const [minSizeMb, setMinSizeMb] = useState(100)
  const [includeInstallers, setIncludeInstallers] = useState(true)
  const [includeBuiltApps, setIncludeBuiltApps] = useState(true)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkResult, setBulkResult] = useState<SystemCleanupBulkTrashResult | null>(null)
  const mounted = useRef(true)
  const actionPending = useRef(false)
  const busy = working || snapshot?.status === 'scanning' || snapshot?.status === 'analyzing'
  useEffect(() => { if (selectedPath) setRootPath(selectedPath) }, [selectedPath])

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
          if (!initialized) { setRootPath(selectedPath || next.rootPath); setMinSizeMb(next.minSizeMb); setIncludeInstallers(next.includeInstallers !== false); setIncludeBuiltApps(next.includeBuiltApps !== false); initialized = true }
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
    setBulkResult(null)
    const next = await window.forgeDesk.startSystemCleanup({ rootPath, minSizeMb, includeInstallers, includeBuiltApps })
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

  async function analyze(): Promise<void> {
    const next = await window.forgeDesk.analyzeSystemCleanup()
    if (mounted.current) setSnapshot(next)
  }

  async function trashBulk(): Promise<void> {
    if (!snapshot || !bulkCandidates.length) return
    setBulkBusy(true)
    setBulkResult(null)
    try {
      const result = await window.forgeDesk.trashSystemCleanupFiles({ scanId: snapshot.scanId, fileIds: bulkCandidates.map(file => file.id) })
      if (mounted.current) {
        setSnapshot(result.snapshot)
        if (!result.cancelled) setBulkResult(result)
      }
    } finally { if (mounted.current) setBulkBusy(false) }
  }

  const files = snapshot?.files ?? []
  const retainedCount = files.filter(isRetainedCleanupFile).length
  const listedFiles = files.filter(file => !isRetainedCleanupFile(file))
  const visibleFiles = listedFiles.filter(file => file.path.toLowerCase().includes(search.trim().toLowerCase()))
  const bulkCandidates = visibleFiles.filter(isBulkCleanupCandidate)
  const bulkBytes = bulkCandidates.reduce((sum, file) => sum + file.sizeBytes, 0)
  const trashed = files.filter(file => file.status === 'trashed')
  const listedBytes = listedFiles.filter(file => file.status === 'pending').reduce((sum, file) => sum + file.sizeBytes, 0)
  const analyzedCount = files.filter(file => file.analysisStatus === 'completed').length
  const unfinishedCount = files.filter(file => file.status === 'pending' && file.analysisStatus !== 'completed').length
  const columns = [
    { title: '文件与本地路径识别', key: 'path', width: 340, render: (_: unknown, file: SystemCleanupFile) => {
      const context = identifyCleanupFile(file.path)
      return <Space direction="vertical" size={6}><Typography.Text strong style={{ overflowWrap: 'anywhere' }}>{file.path.split(/[/\\]/).pop()}</Typography.Text><Typography.Text type="secondary" style={{ overflowWrap: 'anywhere' }}>{file.path}</Typography.Text>{file.application ? <><Tag color="purple">历史构建应用 · {file.application.version || '未知版本'} · {file.application.architecture}</Tag><Typography.Text type="secondary">整个 .app · 包内 {file.application.fileCount.toLocaleString()} 个文件</Typography.Text><Typography.Text type="secondary" style={{ overflowWrap: 'anywhere' }}>同组 {file.application.groupCount} 份，保留较新构建：{file.application.latestPath}</Typography.Text>{!file.application.runningCheckSucceeded ? <Typography.Text type="warning">无法核对运行状态，请重新扫描后再清理</Typography.Text> : null}</> : null}{file.installer ? <><Tag color="cyan">{file.installer.groupCount > 1 && !file.installer.isLatest ? '历史安装包' : '安装包'}{file.installer.version ? ` · ${file.installer.version}` : ''}</Tag>{file.installer.groupCount > 1 ? <Typography.Text type="secondary" style={{ overflowWrap: 'anywhere' }}>同组 {file.installer.groupCount} 份，保留版本 {file.installer.latestVersion || '较新文件'}：{file.installer.latestPath}</Typography.Text> : null}</> : null}{context ? <><Tag color={context.sdk ? 'purple' : 'default'}>本地识别：{context.label}</Tag><Typography.Text type="secondary">{context.purpose}</Typography.Text><Typography.Text type="secondary">{context.guidance}</Typography.Text></> : null}</Space>
    } },
    { title: '大小', dataIndex: 'sizeBytes', key: 'size', width: 120, sorter: (a: SystemCleanupFile, b: SystemCleanupFile) => a.sizeBytes - b.sizeBytes, render: (value: number) => formatMemoryBytes(value) },
    { title: '修改时间', dataIndex: 'modifiedAt', key: 'modified', width: 175, render: (value: string) => new Date(value).toLocaleString() },
    { title: 'Codex 分析结果', key: 'analysis', width: 440, render: (_: unknown, file: SystemCleanupFile) => <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><CleanupAnalysis file={file} /></div> },
    { title: '操作', key: 'action', width: 180, render: (_: unknown, file: SystemCleanupFile) => file.status === 'trashed' ? <Tag color="green">已移到废纸篓</Tag> : <Space direction="vertical" size={8}><Button icon={<FolderOpenOutlined />} onClick={() => { void window.forgeDesk.revealResourceProcess(file.path).catch(failure => setError(getErrorMessage(failure))) }}>在文件夹中显示</Button><Button danger icon={<DeleteOutlined />} disabled={busy || file.analysisStatus !== 'completed' || !file.analysis || identifyCleanupFile(file.path)?.sdk || Boolean(file.application && !file.application.runningCheckSucceeded)} onClick={() => { void run(() => trash(file)) }}>{identifyCleanupFile(file.path)?.sdk ? 'SDK 默认保留' : file.analysisStatus !== 'completed' ? '分析完成后可确认' : file.application ? '确认清理整个应用' : '逐个确认删除'}</Button></Space> }
  ]

  return <section className="workspace-section tools-workspace">
    <Space direction="vertical" size={20} style={{ width: '100%' }}>
      <ModuleBackButton label="工具箱" onClick={onBack} />
      <div><Typography.Title level={2}>系统清理</Typography.Title><Typography.Paragraph type="secondary">扫描大文件、历史安装包和构建输出的 .app，再逐项展示 Codex 分析。</Typography.Paragraph></div>
      <Alert type="info" showIcon message="支持一键清理，也可逐项确认；确认后移到废纸篓" description="一键清理只包含 AI 已完整分析并标记“可考虑清理”的文件，确认一次后批量执行。建议保留项默认隐藏，需核对或未完成分析的项目不参与批量清理。文件可从废纸篓恢复，清空废纸篓后才会释放空间。" />
      <Card title="扫描范围">
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Space.Compact style={{ width: '100%' }}><Input aria-label="扫描目录" value={rootPath} disabled={busy || !snapshot} onChange={event => setRootPath(event.target.value)} placeholder="默认扫描当前用户目录" /><Button icon={<FolderOpenOutlined />} disabled={busy || !snapshot} onClick={() => { void run(async () => { const path = await window.forgeDesk.selectDirectory(); if (path && mounted.current) setRootPath(path) }) }}>选择目录</Button></Space.Compact>
          <Space wrap><Typography.Text>最小文件大小</Typography.Text><InputNumber aria-label="最小文件大小（MB）" min={1} max={1048576} value={minSizeMb} disabled={busy} addonAfter="MB" onChange={value => setMinSizeMb(value ?? 100)} /><Button type="primary" icon={<RobotOutlined />} disabled={busy || !snapshot} onClick={() => { void run(scan) }}>扫描并用 Codex 分析</Button>{snapshot?.status === 'scanning' ? <Button onClick={() => { void window.forgeDesk.cancelSystemCleanup().catch(failure => setError(getErrorMessage(failure))) }}>停止扫描</Button> : null}</Space>
          <Checkbox checked={includeInstallers} disabled={busy} onChange={event => setIncludeInstallers(event.target.checked)}>同时检查安装包（不受大小阈值限制，保留同组较新版本）</Checkbox>
          <Checkbox checked={includeBuiltApps} disabled={busy} onChange={event => setIncludeBuiltApps(event.target.checked)}>同时统计历史构建应用 .app（按整个包清理，排除已安装和正在运行的应用）</Checkbox>
        </Space>
      </Card>
      {error || snapshot?.error ? <Alert type="error" showIcon message={error || snapshot?.error} /> : null}
      {bulkResult ? <Alert type={bulkResult.failures.length ? 'warning' : 'success'} showIcon message={`批量清理完成：已移到废纸篓 ${bulkResult.trashedCount} 项（${formatMemoryBytes(bulkResult.trashedBytes)}）${bulkResult.failures.length ? `，${bulkResult.failures.length} 项未清理` : ''}`} description={bulkResult.failures.length ? <Space direction="vertical">{bulkResult.failures.map(failure => <Typography.Text key={failure.fileId} style={{ overflowWrap: 'anywhere' }}>{failure.path}：{failure.error}</Typography.Text>)}</Space> : '可从系统废纸篓恢复。'} /> : null}
      {files.length ? <Alert type={unfinishedCount ? 'warning' : 'success'} showIcon message={`AI 已分析 ${analyzedCount} / ${files.length} 项${unfinishedCount ? `，还有 ${unfinishedCount} 项没有完整结论` : '，请查看逐项用途、删除影响和恢复条件'}`} description={snapshot?.aiError || '只对已取得完整分析的文件开放逐个确认；Flutter SDK 内部文件默认保留。'} action={unfinishedCount ? <Button disabled={busy} onClick={() => { void run(analyze) }}>分析未完成项</Button> : undefined} /> : null}
      {snapshot?.status === 'scanning' || snapshot?.status === 'analyzing' ? <Space><Spin size="small" /><Typography.Text>{snapshot.status === 'scanning' ? `正在扫描 · 已检查 ${snapshot.filesScanned.toLocaleString()} 个文件` : 'Codex 正在分析大文件用途与风险…'}</Typography.Text></Space> : null}
      {snapshot?.currentPath ? <Typography.Text type="secondary" style={{ overflowWrap: 'anywhere' }}>{snapshot.currentPath}</Typography.Text> : null}
      {snapshot?.summary ? <Card title="Codex 分析摘要"><Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>{snapshot.summary}</Typography.Paragraph></Card> : null}
      <Card title="大文件、安装包与历史应用" extra={<Input aria-label="搜索大文件" allowClear placeholder="搜索文件路径" value={search} onChange={event => setSearch(event.target.value)} style={{ maxWidth: 240 }} />}>
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}><Typography.Text type="secondary">{retainedCount ? `已隐藏 ${retainedCount} 项建议保留文件。` : ''}当前{search.trim() ? '搜索' : '清单'}可批量清理 {bulkCandidates.length} 项 · {formatMemoryBytes(bulkBytes)}（包含其他分页）</Typography.Text><Button type="primary" danger icon={<DeleteOutlined />} loading={bulkBusy} disabled={busy || !bulkCandidates.length} onClick={() => { void run(trashBulk) }}>一键清理可清理项（{bulkCandidates.length}）</Button></Space>
          {snapshot?.scanId ? <Typography.Text type="secondary">{snapshot.status === 'cancelled' ? '扫描已停止，以下为部分结果。' : ''}扫描范围：{snapshot.rootPath} · 已检查 {snapshot.filesScanned.toLocaleString()} 个文件 · 发现 {snapshot.candidateCount} 项（安装包 {snapshot.installerCount ?? 0} 个，构建应用 {snapshot.applicationCount ?? 0} 个） · 清单文件总大小 {formatMemoryBytes(listedBytes)}（不代表可清理空间） · 已移到废纸篓 {trashed.length} 个 · 跳过 {snapshot.skippedCount} 处受保护、权限不足或不可读取的路径</Typography.Text> : null}
          {snapshot?.truncated ? <Alert type="info" message="大文件、安装包和构建应用各最多展示 200 项，分别保留名额；可缩小扫描范围后继续扫描。" /> : null}
          <Table<SystemCleanupFile> rowKey="id" columns={columns} dataSource={visibleFiles} pagination={{ pageSize: 20, showSizeChanger: true }} scroll={{ x: 1180 }} locale={{ emptyText: <Empty description={snapshot?.status === 'idle' || !snapshot ? '选择扫描目录后开始分析' : snapshot.status === 'scanning' ? '扫描完成后显示大文件' : search.trim() ? '没有匹配的清理项目' : retainedCount === files.length && files.length > 0 ? '全部为建议保留项，已隐藏，没有需要清理的文件' : '当前没有待清理文件'} /> }} />
        </Space>
      </Card>
    </Space>
  </section>
}

export function SystemCleanupPanel({ onBack }: { onBack: () => void }): JSX.Element {
  const [tab, setTab] = useState('directories')
  const [selectedPath, setSelectedPath] = useState<string>()
  return <Tabs activeKey={tab} onChange={setTab} items={[
    { key: 'directories', label: '磁盘目录占用', children: <DirectoryUsagePanel onBack={onBack} onAnalyze={path => { setSelectedPath(path); setTab('cleanup') }} /> },
    { key: 'cleanup', label: 'AI 清理', children: <SystemCleanupAnalysisPanel onBack={onBack} selectedPath={selectedPath} /> }
  ]} />
}
