import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Badge, Button, Empty, Flex, List, Segmented, Select, Space, Tag, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useForgeDeskStore } from './store'
import type { CodexProjectMonitorSnapshot, CodexUncommittedAlert } from './data'
import { filterCodexMonitorSnapshot } from './codex-session-view'
import { getErrorMessage } from './error-messages'
import { message } from './app-message'
import { WorkspaceChangeNotice } from './codex-workspace-panel'

export function CursorWorkspacePanel({
  view, onViewChange, visible = true, projectFilter, focusDirectoryKey, showArchivedProjects = false, focusAlert, focusRequestId, onOpenDirectoryTerminal, onOpenForgeProject
}: {
  view: 'activity' | 'directories'
  onViewChange: (view: 'activity' | 'directories') => void
  visible?: boolean
  projectFilter?: string
  focusDirectoryKey?: string
  showArchivedProjects?: boolean
  focusAlert?: CodexUncommittedAlert | null
  focusRequestId?: number
  onOpenDirectoryTerminal?: (cwd: string) => void
  onOpenForgeProject?: (id: string) => void
}): JSX.Element {
  const forgeProjects = useForgeDeskStore(state => state.projects)
  const [snapshot, setSnapshot] = useState<CodexProjectMonitorSnapshot | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [alert, setAlert] = useState<CodexUncommittedAlert | null>(null)
  const visibleSnapshot = useMemo(() => snapshot ? filterCodexMonitorSnapshot(snapshot, forgeProjects, {
    providerId: 'cursor', projectId: projectFilter, showArchivedProjects
  }).cursor : undefined, [snapshot, forgeProjects, projectFilter, showArchivedProjects])

  const directories = useMemo(() => {
    const rows = visibleSnapshot?.projects ?? []
    if (!focusDirectoryKey) return rows
    return [...rows].sort((a, b) => Number(b.key === focusDirectoryKey) - Number(a.key === focusDirectoryKey))
  }, [visibleSnapshot, focusDirectoryKey])

  const refresh = useCallback(async () => {
    if (!window.forgeDesk) return
    setRefreshing(true)
    try {
      setSnapshot(await window.forgeDesk.getCodexProjectMonitorSnapshot())
      setError('')
    } catch (failure) {
      setError(getErrorMessage(failure, '读取 Cursor 状态失败'))
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    if (!visible) return
    const unsubscribe = window.forgeDesk?.onCodexProjectMonitorUpdated(setSnapshot)
    void refresh()
    return unsubscribe
  }, [visible, refresh])

  useEffect(() => {
    if (focusAlert) setAlert(focusAlert)
  }, [focusAlert, focusRequestId])

  async function bind(cwd: string, projectId?: string): Promise<void> {
    try {
      if (projectId) await window.forgeDesk.saveAiProjectResourceLink({ providerId: 'cursor', resourcePath: cwd, projectId })
      else await window.forgeDesk.deleteAiProjectResourceLink({ providerId: 'cursor', resourcePath: cwd })
      await refresh()
    } catch (failure) {
      message.error(getErrorMessage(failure))
    }
  }

  return <section className="workspace-section" aria-label={view === 'activity' ? 'Cursor 运行动态' : 'Cursor 工作目录'}>
    <Flex justify="space-between" align="center" wrap gap={12} style={{ marginBottom: 12 }}>
      <Segmented<'activity' | 'directories'> aria-label="Cursor 视图" value={view} onChange={onViewChange}
        options={[{ label: '运行动态', value: 'activity' }, { label: '工作目录', value: 'directories' }]} />
      <Button icon={<ReloadOutlined />} loading={refreshing} onClick={() => void refresh()}>刷新</Button>
    </Flex>
    {error || visibleSnapshot?.error ? <Alert type="error" showIcon message={error || visibleSnapshot?.error} /> : null}
    {view === 'activity' && visibleSnapshot?.available ? <Space wrap>
      <Badge status={visibleSnapshot.running ? 'processing' : 'default'} text={`${visibleSnapshot.running} 运行中`} />
      <span>{visibleSnapshot.completed} 已完成</span>
      <span>{visibleSnapshot.uncommitted} 未提交</span>
    </Space> : null}
    <List dataSource={directories} loading={refreshing && !snapshot}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无 Cursor 工作目录" /> }}
      renderItem={item => <List.Item actions={[
        ...(item.openAlert ? [<Button key="alert" onClick={() => setAlert(item.openAlert)}>未提交改动</Button>] : []),
        ...(onOpenDirectoryTerminal ? [<Button key="terminal" onClick={() => onOpenDirectoryTerminal(item.cwd)}>终端</Button>] : []),
        ...(item.forgeProjectId && onOpenForgeProject ? [<Button key="project" onClick={() => onOpenForgeProject(item.forgeProjectId!)}>关联项目</Button>] : [])
      ]}>
        <List.Item.Meta title={<Space wrap><Typography.Text>{item.forgeProjectName || item.cwd}</Typography.Text>
          {item.runningCount ? <Tag color="processing">{item.runningCount} 个 Agent 运行中</Tag> : null}</Space>}
          description={view === 'directories' ? <Space wrap>
            {item.forgeProjectName ? <Typography.Text type="secondary">{item.cwd}</Typography.Text> : null}
            <Select allowClear aria-label="关联 ForgeDesk 项目" placeholder="关联 ForgeDesk 项目" style={{ minWidth: 200 }}
              value={item.forgeProjectId || undefined}
              options={forgeProjects.filter(project => showArchivedProjects || !project.archivedAt).map(project => ({ label: project.name, value: project.id }))}
              onChange={id => void bind(item.cwd, id)} />
          </Space> : <Space direction="vertical" size={2}>
            <Typography.Text type="secondary">{item.cwd}</Typography.Text>
            {item.tasks.map(task => <Typography.Text key={task.id}>{task.title}{task.status === 'running' ? ' · 运行中' : ''}</Typography.Text>)}
          </Space>} />
      </List.Item>} />
    <WorkspaceChangeNotice alert={visible ? alert : null} onClose={() => setAlert(null)} onOpenDirectoryTerminal={onOpenDirectoryTerminal} onOpenForgeProject={onOpenForgeProject} />
  </section>
}
