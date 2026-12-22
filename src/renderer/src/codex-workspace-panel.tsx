import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Alert, Button, Drawer, Dropdown, Empty, Input, Modal, Segmented, Select, Space, Spin, Tag, Typography } from 'antd'
import {
  ArrowDownOutlined, ArrowUpOutlined, DownOutlined, FolderOutlined, MoreOutlined, PlusOutlined,
  PushpinFilled, ReloadOutlined, RightOutlined, SearchOutlined, UndoOutlined
} from '@ant-design/icons'
import type {
  CodexWorkspaceAction, CodexWorkspaceProject, CodexWorkspaceSnapshot, CodexWorkspaceThread
} from '../../shared/codex-workspace'
import type { CodexUncommittedAlert } from './data'
import { getErrorMessage } from './error-messages'
import { message } from './app-message'
import { CodexSitesPanel } from './codex-sites-panel'
import { CodexWorkspaceConversation, codexWorkspaceStatusLabels, type CodexWorkspaceDraft } from './codex-workspace-conversation'
import {
  codexProjectOrderKey, moveCodexProject, orderCodexProjects, readCodexProjectOrders,
  type CodexProjectDropSide, type CodexProjectSection
} from './codex-workspace-project-order'
import './codex-workspace.css'

const projectSections: { id: CodexProjectSection; label: string }[] = [
  { id: 'pinned', label: '置顶项目' },
  { id: 'projects', label: '项目' }
]

type ProjectDrag = {
  section: CodexProjectSection
  id: string
  target?: { id: string; side: CodexProjectDropSide }
}

function projectDropSide(event: DragEvent<HTMLDivElement>): CodexProjectDropSide {
  const { top, height } = event.currentTarget.getBoundingClientRect()
  return event.clientY < top + height / 2 ? 'before' : 'after'
}

type Props = {
  visible?: boolean
  focusSessionId?: string
  focusAlert?: CodexUncommittedAlert | null
  focusRequestId?: number
  projectFilter?: string
  onOpenDirectoryTerminal?: (cwd: string) => void
  onOpenForgeProject?: (projectId: string) => void
}

type Edit =
  | { type: 'createProject'; path: string; name: string; requestId: string }
  | { type: 'renameProject'; projectId: string; name: string }
  | { type: 'removeProject'; projectId: string; name: string }
  | { type: 'renameThread'; threadId: string; name: string }
  | { type: 'moveThread'; threadId: string; projectId: string; fromId: string | null }

const editTitles: Record<Edit['type'], string> = {
  createProject: '添加 Codex 项目', renameProject: '重命名项目', removeProject: '移除项目',
  renameThread: '重命名会话', moveThread: '移动会话'
}

export function WorkspaceChangeNotice({ alert, onClose, onOpenDirectoryTerminal, onOpenForgeProject }: {
  alert: CodexUncommittedAlert | null
  onClose: () => void
  onOpenDirectoryTerminal?: Props['onOpenDirectoryTerminal']
  onOpenForgeProject?: Props['onOpenForgeProject']
}): JSX.Element {
  return <Drawer title="工作区未提交改动" open={Boolean(alert)} onClose={onClose}>
    {alert ? <Space direction="vertical" size="middle">
      <Typography.Text strong>{alert.projectName || alert.cwd}</Typography.Text>
      <Typography.Text copyable>{alert.cwd}</Typography.Text>
      {alert.branch ? <Tag>{alert.branch}</Tag> : null}
      <Typography.Text>{alert.filesChanged} 个文件 · +{alert.additions} / −{alert.deletions}</Typography.Text>
      <Space wrap>
        {onOpenDirectoryTerminal ? <Button onClick={() => onOpenDirectoryTerminal(alert.cwd)}>打开终端</Button> : null}
        {alert.projectId && onOpenForgeProject ? <Button onClick={() => onOpenForgeProject(alert.projectId!)}>打开 ForgeDesk 项目</Button> : null}
      </Space>
    </Space> : null}
  </Drawer>
}

export function CodexWorkspacePanel({
  visible = true, focusSessionId, focusAlert, focusRequestId, projectFilter, onOpenDirectoryTerminal, onOpenForgeProject
}: Props): JSX.Element {
  const [snapshot, setSnapshot] = useState<CodexWorkspaceSnapshot>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)
  const [threadId, setThreadId] = useState('')
  const [draft, setDraft] = useState<CodexWorkspaceDraft | null>(null)
  const [expanded, setExpanded] = useState<Record<string, { native: boolean; value: boolean }>>({})
  const [edit, setEdit] = useState<Edit | null>(null)
  const [busy, setBusy] = useState(false)
  const [editError, setEditError] = useState('')
  const [dismissedAlert, setDismissedAlert] = useState<string>()
  const [workspaceAlert, setWorkspaceAlert] = useState<CodexUncommittedAlert | null>(null)
  const [sitesOpen, setSitesOpen] = useState(false)
  const [projectOrders, setProjectOrders] = useState(() => readCodexProjectOrders(window.localStorage))
  const [projectDrag, setProjectDrag] = useState<ProjectDrag | null>(null)
  const request = useRef(0)
  const selected = snapshot?.threads.find(thread => thread.id === threadId)
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const projects = snapshot?.projects ?? []
  const nativeProjectSections = {
    pinned: projects.filter(project => project.pinned),
    projects: projects.filter(project => !project.pinned)
  }
  const groups = useMemo(() => {
    const grouped = new Map<string | null, CodexWorkspaceThread[]>()
    for (const thread of snapshot?.threads ?? []) {
      if (thread.archived !== archived) continue
      const group = grouped.get(thread.projectId) ?? []
      group.push(thread)
      grouped.set(thread.projectId, group)
    }
    return grouped
  }, [snapshot, archived])

  const refresh = useCallback(async (foreground = false): Promise<void> => {
    if (!window.forgeDesk) {
      setError('请在 ForgeDesk 桌面应用中打开 Codex 项目')
      return
    }
    const version = ++request.current
    if (foreground) setLoading(true)
    try {
      const next = await window.forgeDesk.getCodexWorkspace()
      if (version !== request.current) return
      setSnapshot(next)
      setError('')
    } catch (failure) {
      if (version === request.current) setError(getErrorMessage(failure, '读取本机 Codex 项目失败'))
    } finally {
      if (version === request.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!visible) return
    void refresh(true)
    const focus = () => void refresh()
    window.addEventListener('focus', focus)
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = window.forgeDesk?.onCodexWorkspaceEvent(event => {
      if (event.type !== 'changed' || timer) return
      timer = setTimeout(() => { timer = undefined; void refresh() }, 250)
    })
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 10_000)
    return () => {
      request.current += 1
      unsubscribe?.()
      clearTimeout(timer)
      clearInterval(interval)
      window.removeEventListener('focus', focus)
    }
  }, [refresh, visible])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(`${codexProjectOrderKey}.`)) {
        setProjectOrders(readCodexProjectOrders(window.localStorage))
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    const session = focusSessionId || (focusAlert?.sourceType === 'session' ? focusAlert.sourceId : '')
    if (session) {
      setDraft(null)
      setThreadId(session)
    }
    if (focusAlert) {
      setDismissedAlert(undefined)
      setWorkspaceAlert(focusAlert.sourceType === 'session' ? null : focusAlert)
    }
  }, [focusAlert, focusRequestId, focusSessionId])

  useEffect(() => {
    if (selected?.archived) setArchived(true)
  }, [selected?.archived, threadId])

  useEffect(() => {
    if (snapshot && focusAlert?.sourceType === 'session' && dismissedAlert !== focusAlert.id && !snapshot.threads.some(thread => thread.id === focusAlert.sourceId)) {
      setWorkspaceAlert(focusAlert)
    }
  }, [dismissedAlert, snapshot, focusAlert])

  function openNative(id?: string): void {
    void window.forgeDesk?.openCodexWorkspaceNative(id).catch(failure => message.error(getErrorMessage(failure)))
  }

  function selectThread(id: string): void {
    setDraft(null)
    setThreadId(id)
  }

  function showEdit(next: Edit): void {
    setEditError('')
    setEdit(next)
  }

  async function chooseProject(): Promise<void> {
    try {
      const path = await window.forgeDesk.selectDirectory()
      if (path) showEdit({ type: 'createProject', path, name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? '', requestId: crypto.randomUUID() })
    } catch (failure) {
      message.error(getErrorMessage(failure))
    }
  }

  async function apply(action: CodexWorkspaceAction): Promise<void> {
    setBusy(true)
    setEditError('')
    try {
      await window.forgeDesk.applyCodexWorkspaceAction(action)
      setEdit(null)
      if (action.type === 'archiveThread' || action.type === 'restoreThread') setArchived(action.type === 'archiveThread')
      await refresh()
    } catch (failure) {
      const detail = getErrorMessage(failure)
      setEditError(detail)
      if (!edit) message.error(detail)
    } finally {
      setBusy(false)
    }
  }

  function newConversation(project: CodexWorkspaceProject): void {
    setThreadId('')
    setArchived(false)
    setDraft({ projectId: project.id, name: project.name, roots: project.roots })
  }

  function renderThread(thread: CodexWorkspaceThread): JSX.Element {
    return <li key={thread.id}>
      <button type="button" className={`codex-workspace-thread-row${thread.id === threadId ? ' is-selected' : ''}`}
        aria-current={thread.id === threadId ? 'true' : undefined} title={thread.title} onClick={() => selectThread(thread.id)}>
        {thread.pinned ? <PushpinFilled aria-label="已置顶" /> : null}
        {thread.unread ? <span className="codex-workspace-unread" aria-label="未读" /> : null}
        <span>{thread.title}</span>
        {thread.status !== 'idle' ? <small>{codexWorkspaceStatusLabels[thread.status]}</small> : null}
      </button>
    </li>
  }

  function matchesThread(thread: CodexWorkspaceThread): boolean {
    return `${thread.title} ${thread.preview}`.toLocaleLowerCase().includes(normalizedQuery)
  }

  function matchesProject(project: CodexWorkspaceProject): boolean {
    return !normalizedQuery || `${project.name} ${project.roots.map(root => root.path).join(' ')}`.toLocaleLowerCase().includes(normalizedQuery)
  }

  function saveProjectOrder(section: CodexProjectSection, order: string[] | null): void {
    try {
      const storage = window.localStorage
      const key = `${codexProjectOrderKey}.${section}`
      if (order) storage.setItem(key, JSON.stringify(order))
      else storage.removeItem(key)
      setProjectOrders(readCodexProjectOrders(storage))
    } catch (failure) {
      message.error(getErrorMessage(failure, '无法保存项目顺序'))
    }
  }

  function moveProject(section: CodexProjectSection, id: string, targetId: string, side: CodexProjectDropSide): void {
    const saved = readCodexProjectOrders(window.localStorage)[section]
    const current = orderCodexProjects(nativeProjectSections[section], saved).map(project => project.id)
    const order = moveCodexProject(current, id, targetId, side)
    if (order) saveProjectOrder(section, order)
  }

  function renderProject(
    project: CodexWorkspaceProject, section: CodexProjectSection,
    previous: CodexWorkspaceProject | undefined, next: CodexWorkspaceProject | undefined
  ): JSX.Element {
    const rawThreads = groups.get(project.id) ?? []
    const threads = matchesProject(project) ? rawThreads : rawThreads.filter(matchesThread)
    const dropTarget = projectDrag?.section === section && projectDrag.id !== project.id ? projectDrag : null
    const dropSide = dropTarget?.target?.id === project.id ? dropTarget.target.side : undefined
    const override = expanded[project.id]
    const isExpanded = Boolean(normalizedQuery || (override?.native === project.expanded ? override.value : project.expanded || selected?.projectId === project.id))
    const root = project.roots.find(root => !root.worktree)?.path
    return <section className="codex-workspace-project" key={project.id}>
      <div className="codex-workspace-project-heading" data-drop-side={dropSide}
        onDragOver={event => {
          if (!dropTarget) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          const side = projectDropSide(event)
          if (side !== dropSide) setProjectDrag({ ...dropTarget, target: { id: project.id, side } })
        }}
        onDragLeave={event => {
          if (!dropSide || (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) return
          setProjectDrag(current => current?.target?.id === project.id ? { section: current.section, id: current.id } : current)
        }}
        onDrop={event => {
          if (!dropTarget) return
          event.preventDefault()
          setProjectDrag(null)
          moveProject(section, dropTarget.id, project.id, projectDropSide(event))
        }}>
        <button className="codex-workspace-project-toggle" type="button" aria-expanded={isExpanded}
          title={root} draggable={Boolean(previous || next)}
          onDragStart={event => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('application/x-forgedesk-codex-project', project.id)
            setProjectDrag({ section, id: project.id })
          }} onDragEnd={() => setProjectDrag(null)} onClick={() => {
            setExpanded(current => ({ ...current, [project.id]: { native: project.expanded, value: !isExpanded } }))
          }}>
          {isExpanded ? <DownOutlined /> : <RightOutlined />}
          {project.pinned ? <PushpinFilled aria-label="已置顶" /> : <FolderOutlined />}
          <span>{project.name}</span>
        </button>
        <Button size="small" type="text" icon={<PlusOutlined />} title="新建会话"
          aria-label={`在 ${project.name} 新建会话`} disabled={!project.roots.length} onClick={() => newConversation(project)} />
        <Dropdown trigger={['click']} menu={{ items: [
          { key: 'rename', label: '重命名', onClick: () => showEdit({ type: 'renameProject', projectId: project.id, name: project.name }) },
          ...(previous ? [{ key: 'up', label: '上移', icon: <ArrowUpOutlined />, onClick: () => moveProject(section, project.id, previous.id, 'before') }] : []),
          ...(next ? [{ key: 'down', label: '下移', icon: <ArrowDownOutlined />, onClick: () => moveProject(section, project.id, next.id, 'after') }] : []),
          { key: 'preferences', label: '在 Codex 中调整侧栏', onClick: () => openNative() },
          ...(root && onOpenDirectoryTerminal ? [{ key: 'terminal', label: '打开项目终端', onClick: () => onOpenDirectoryTerminal(root) }] : []),
          ...(project.forgeProjectId && onOpenForgeProject ? [{ key: 'forge', label: '打开 ForgeDesk 项目', onClick: () => onOpenForgeProject(project.forgeProjectId!) }] : []),
          { key: 'remove', label: '移除项目', danger: true, onClick: () => showEdit({ type: 'removeProject', projectId: project.id, name: project.name }) }
        ] }}>
          <Button size="small" type="text" icon={<MoreOutlined />} aria-label={`${project.name} 项目操作`} />
        </Dropdown>
      </div>
      {isExpanded ? <ul className="codex-workspace-thread-list">
        {threads.length ? threads.map(renderThread) : <li className="codex-workspace-no-threads">{archived ? '暂无归档会话' : '暂无会话'}</li>}
      </ul> : null}
    </section>
  }

  const unassigned = projectFilter ? [] : (groups.get(null) ?? []).filter(matchesThread)
  const visibleSections = projectSections.map(section => ({
    ...section,
    projects: orderCodexProjects(nativeProjectSections[section.id], projectOrders[section.id]).filter(project =>
      (!projectFilter || project.forgeProjectId === projectFilter) &&
      (matchesProject(project) || groups.get(project.id)?.some(matchesThread))
    )
  })).filter(section => section.projects.length)
  const actionMenu = threadId ? <Dropdown trigger={['click']} menu={{ items: [
    { key: 'open', label: '在 Codex 中打开', onClick: () => openNative(threadId) },
    ...(selected ? [
      ...(focusAlert?.sourceType === 'session' && focusAlert.sourceId === threadId ? [
        { key: 'changes', label: '查看未提交改动', onClick: () => setWorkspaceAlert(focusAlert) }
      ] : []),
      { key: 'rename', label: '重命名', onClick: () => showEdit({ type: 'renameThread', threadId, name: selected.title }) },
      { key: 'move', label: '移动到项目', disabled: !snapshot?.projects.some(project => project.id !== selected.projectId),
        onClick: () => showEdit({ type: 'moveThread', threadId, projectId: '', fromId: selected.projectId }) },
      { key: 'archive', label: selected.archived ? '恢复会话' : '归档会话',
        disabled: busy || !['idle', 'error'].includes(selected.status),
        onClick: () => void apply({ type: selected.archived ? 'restoreThread' : 'archiveThread', threadId }) }
    ] : [])
  ] }}>
    <Button size="small" icon={<MoreOutlined />} aria-label="会话操作" />
  </Dropdown> : undefined

  return <section className="codex-workspace" aria-label="Codex 项目">
    {error ? <Alert showIcon type="error" message={error} action={<Button size="small" loading={loading} onClick={() => void refresh(true)}>重试</Button>} /> : null}
    <div className="codex-workspace-layout">
      <aside className="codex-workspace-sidebar" aria-label="Codex 项目目录">
        <header className="codex-workspace-sidebar-heading">
          <Typography.Text strong>Codex 项目</Typography.Text>
          <Space size={2}>
            <Button type="text" icon={<ReloadOutlined />} title="刷新" aria-label="刷新 Codex 项目" loading={loading} onClick={() => void refresh(true)} />
            <Button type="text" icon={<PlusOutlined />} title="添加项目" aria-label="添加 Codex 项目" disabled={!snapshot} onClick={() => void chooseProject()} />
          </Space>
        </header>
        <div className="codex-workspace-sidebar-controls">
          <Input allowClear prefix={<SearchOutlined />} aria-label="搜索项目和会话" placeholder="搜索项目和会话"
            value={query} onChange={event => setQuery(event.target.value)} />
          <Segmented block options={[{ value: 'active', label: '会话' }, { value: 'archived', label: '已归档' }]}
            value={archived ? 'archived' : 'active'} onChange={value => setArchived(value === 'archived')} />
        </div>
        <div className="codex-workspace-projects">
          {loading && !snapshot ? <div className="codex-workspace-loading"><Spin /></div> : null}
          {visibleSections.map(section => <section key={section.id} className="codex-workspace-project-section" aria-label={section.label}>
            <header className="codex-workspace-project-section-heading">
              <h3>{section.label}</h3>
              {projectOrders[section.id].length ? <Button type="text" size="small" icon={<UndoOutlined />}
                title="恢复 Codex 顺序" aria-label={`恢复${section.label}的 Codex 顺序`}
                onClick={() => saveProjectOrder(section.id, null)} /> : null}
            </header>
            {section.projects.map((project, index) => renderProject(project, section.id, section.projects[index - 1], section.projects[index + 1]))}
          </section>)}
          {unassigned.length ? <section className="codex-workspace-project">
            <Typography.Text strong className="codex-workspace-unassigned">未归属</Typography.Text>
            <ul className="codex-workspace-thread-list">{unassigned.map(renderThread)}</ul>
          </section> : null}
          {snapshot && !visibleSections.length && !unassigned.length ?
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={normalizedQuery ? '无匹配项目或会话' : '暂无 Codex 项目'} /> : null}
        </div>
        <footer className="codex-workspace-sidebar-footer">
          <Button type="text" onClick={() => openNative()}>在 Codex 中打开</Button>
          <Button type="text" onClick={() => setSitesOpen(true)}>Sites</Button>
        </footer>
      </aside>
      <CodexWorkspaceConversation key={threadId || draft?.projectId || 'empty'} threadId={threadId} summary={selected} visible={visible}
        draft={draft} actions={actionMenu} onStarted={id => { selectThread(id); void refresh() }} onOpenNative={openNative}
      />
    </div>
    <Modal open={visible && Boolean(edit)} title={edit ? editTitles[edit.type] : ''} cancelText="取消"
      okText={edit?.type === 'removeProject' ? '移除' : '保存'} confirmLoading={busy}
      okButtonProps={{ danger: edit?.type === 'removeProject', disabled: !edit || (edit.type === 'moveThread' ? !edit.projectId : edit.type !== 'removeProject' && !edit.name.trim()) }}
      onCancel={() => { if (!busy) setEdit(null) }} onOk={() => { if (edit) void apply(edit) }}>
      {editError ? <Alert type="error" showIcon message={editError} /> : null}
      {edit?.type === 'removeProject' ? <Typography.Paragraph>移除「{edit.name}」的项目登记。工作目录和会话历史仍可访问。</Typography.Paragraph>
        : edit?.type === 'moveThread' ? <Select aria-label="目标 Codex 项目" placeholder="选择目标项目" style={{ width: '100%' }}
          value={edit.projectId || undefined} onChange={projectId => setEdit({ ...edit, projectId })}
          options={snapshot?.projects.filter(project => project.id !== edit.fromId).map(project => ({ value: project.id, label: project.name }))} />
        : edit ? <Space direction="vertical" style={{ width: '100%' }}>
          {edit.type === 'createProject' ? <Typography.Text type="secondary">{edit.path}</Typography.Text> : null}
          <Input aria-label="名称" autoFocus value={edit.name} onChange={event => setEdit({ ...edit, name: event.target.value })} />
        </Space> : null}
    </Modal>
    <WorkspaceChangeNotice alert={visible ? workspaceAlert : null} onClose={() => {
      setDismissedAlert(workspaceAlert?.id)
      setWorkspaceAlert(null)
    }} onOpenDirectoryTerminal={onOpenDirectoryTerminal} onOpenForgeProject={onOpenForgeProject} />
    <CodexSitesPanel open={visible && sitesOpen} onClose={() => setSitesOpen(false)} selectedSession={selected ?? null}
      sessionRunning={Boolean(selected && !['idle', 'error'].includes(selected.status))}
      onSend={(id, text) => window.forgeDesk.sendCodexWorkspaceMessage({ threadId: id, text, requestId: crypto.randomUUID() })} />
  </section>
}
