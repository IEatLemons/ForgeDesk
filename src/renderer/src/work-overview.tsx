import { useMemo, useState } from 'react'
import { Alert, Button, Empty, Spin, Tooltip } from 'antd'
import {
  AimOutlined, ArrowRightOutlined, BranchesOutlined, CalendarOutlined, CheckOutlined, ClockCircleOutlined,
  DoubleRightOutlined, DownOutlined, FolderOutlined, MinusOutlined, PartitionOutlined, PlusOutlined, ReloadOutlined, RightOutlined, StarFilled, StarOutlined, UnorderedListOutlined
} from '@ant-design/icons'
import type { Project, Repository } from './data'
import type { TaskWorkspaceSnapshot } from '../../shared/task-workspace'
import { buildWorkOverview, type WorkItem } from './work-overview-model'
import { workProjectField } from './task-project-view'
import { TaskCreateDialog } from './task-create-dialog'
import { priorityLabels, taskDateLabel, taskSave, previewText } from './task-workspace-controls'
import { TaskWorkspaceDetail, toggleWorkspaceTask } from './task-workspace-detail'
import type { useTaskWorkspace } from './use-task-workspace'
import { globalPage, projectPage, type AppRoute } from './workspace-navigation'
import { WorkspaceRuntimeSummary } from './workspace-runtime-summary'
import { WorkMonitor } from './work-monitor'
import './work-overview.css'

type Props = {
  workspace: ReturnType<typeof useTaskWorkspace>
  projects: Project[]
  repositories: Repository[]
  onNavigate: (route: AppRoute) => void
  onCreateProject?: () => void
}

type RowProps = {
  item: WorkItem
  snapshot: TaskWorkspaceSnapshot
  onOpen: (id: string) => void
  lead?: boolean
  showParent?: boolean
}

function Priority({ priority }: Pick<WorkItem['task'], 'priority'>) {
  const icon = priority === 'high' ? <DoubleRightOutlined rotate={-90} /> : priority === 'medium' ? <MinusOutlined /> : <DownOutlined />
  return <span className={`work-priority is-${priority}`}>{icon}{priorityLabels[priority]}优先级</span>
}

function TaskDates({ item }: { item: WorkItem }) {
  const { task: { startDate, dueDate }, overdue, dueToday, upcomingStart } = item
  if (!dueDate && !upcomingStart) return null
  const sameDay = startDate === dueDate && startDate?.length === 10
  const date = dueDate && taskDateLabel(dueDate)
  return <span className={`work-dates ${overdue ? 'is-late' : dueToday ? 'is-today' : ''}`}>
    <CalendarOutlined />
    {overdue ? `已逾期 · ${date}截止` : sameDay && upcomingStart ? date : <>
      {upcomingStart && <span>{taskDateLabel(startDate)}开始</span>}
      {date && <span>{date}截止</span>}
    </>}
  </span>
}

function WorkRow({ item, snapshot, onOpen, lead, showParent }: RowProps) {
  const { task, parent, blockers, childCount, closingParent } = item
  const [saving, setSaving] = useState(false)
  const description = useMemo(() => lead && previewText(task.description), [lead, task.description])
  const starLabel = task.starred ? '取消关注' : '关注'
  const waitingFor = blockers.map(id => snapshot.tasks.find(t => t.id === id)?.title ?? '前置任务').join('、')
  const owner = task.ownerId !== snapshot.selfId && snapshot.people.find(person => person.id === task.ownerId)
  async function change(action: 'star' | 'complete') {
    setSaving(true)
    try {
      if (action === 'star') await taskSave(task, { starred: !task.starred })
      else await toggleWorkspaceTask(task, snapshot)
    } finally { setSaving(false) }
  }

  const complete = <button type="button" className="work-check" aria-label={`完成任务 ${task.title}`} disabled={saving}
    onClick={() => void change('complete')}><CheckOutlined />{lead && '标记完成'}</button>
  const star = <Tooltip title={starLabel}>
    <button type="button" className="work-star" aria-label={`${starLabel}任务 ${task.title}`} aria-pressed={task.starred}
      disabled={saving} onClick={() => void change('star')}>{task.starred ? <StarFilled /> : <StarOutlined />}</button>
  </Tooltip>
  const context = showParent && parent && <button type="button" className="work-parent" onClick={() => onOpen(parent.id)}>
    <PartitionOutlined />{parent.title}<RightOutlined />
  </button>
  const open = <button type="button" className="work-open" onClick={() => onOpen(task.id)}>
    <span className="work-title">{task.title}</span>
    {description && <span className="work-note">{description}</span>}
    {(childCount > 0 || owner || waitingFor || closingParent) && <span className="work-conditions">
      {waitingFor && <span>等待完成「{waitingFor}」</span>}
      {closingParent && <span>子任务已完成，确认是否收尾</span>}
      {childCount > 0 && <span>{childCount} 项子任务待处理</span>}
      {owner && <span>负责人 {owner.name}</span>}
    </span>}
  </button>

  if (lead) return <article className="work-row work-lead" aria-label="现在先做">
    <div className="work-lead-head">
      <h2><AimOutlined />现在先做</h2>
      <Priority priority={task.priority} />
      <TaskDates item={item} />
      {star}
    </div>
    {open}
    <div className="work-lead-footer">
      {context}
      <button className="work-details" type="button" onClick={() => onOpen(task.id)}>查看详情 <ArrowRightOutlined /></button>
      {complete}
    </div>
  </article>

  return <>
    {context}
    <div className="work-row work-line">
      {complete}
      <Priority priority={task.priority} />
      {open}
      <TaskDates item={item} />
      {star}
    </div>
  </>
}

function TaskSection({ title, items, kind, snapshot, onOpen }: {
  title: string
  items: WorkItem[]
  kind: 'focus' | 'later' | 'planned' | 'waiting'
  snapshot: TaskWorkspaceSnapshot
  onOpen: (id: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  if (!items.length) return null
  const [lead, rest] = kind === 'focus' ? [items[0], items.slice(1)] : [undefined, items]
  const limit = 8
  const rows = expanded ? rest : rest.slice(0, limit)
  const icon = kind === 'planned' ? <CalendarOutlined /> : kind === 'waiting' ? <ClockCircleOutlined /> : <UnorderedListOutlined />
  return <section className={`work-section work-${kind}`} aria-label={lead ? '优先处理' : title}>
    {lead && <WorkRow key={lead.task.id} lead showParent item={lead} snapshot={snapshot} onOpen={onOpen} />}
    {rows.length > 0 && <div className="work-panel">
      <h2>{icon}{title}<span className="work-count">{rest.length}</span></h2>
      <ul>{rows.map((item, index) => <li key={item.task.id} className={item.parent ? "work-item has-parent" : "work-item"}>
        <WorkRow item={item} snapshot={snapshot} onOpen={onOpen} showParent={item.parent?.id !== rows[index - 1]?.parent?.id} />
      </li>)}</ul>
      {rest.length > limit && <Button type="link" block aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : `再显示 ${rest.length - limit} 项`}</Button>}
    </div>}
  </section>
}

function ProjectLinks({ projects, repositories, onCreateProject, onNavigate }: Omit<Props, 'workspace'>) {
  const [showAll, setShowAll] = useState(false)
  const repos = repositories.filter(repo => !repo.available || repo.hasChanges || repo.ahead > 0)
  const shortcuts = [...projects].sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite)).slice(0, 6)
  return <>
    {!!repos.length && <section className="work-panel" aria-label="待处理仓库">
      <h2><BranchesOutlined />待处理仓库<span className="work-count">{repos.length}</span></h2>
      {(showAll ? repos : repos.slice(0, 5)).map(repo => <button type="button" className="work-shortcut" key={repo.id}
        title={repo.localPath} onClick={() => onNavigate({ ...projectPage(repo.projectId, 'repositories'), repositoryId: repo.id })}>
        <span>{repo.name}</span>
        <small>{!repo.available ? '不可用' : [repo.hasChanges && '有变更', repo.ahead > 0 && `待推送 ${repo.ahead}`].filter(Boolean).join(' · ')}</small>
        <RightOutlined />
      </button>)}
      {repos.length > 5 && <Button block type="link" aria-expanded={showAll}
        onClick={() => setShowAll(!showAll)}>{showAll ? '收起' : '展开所有仓库'}</Button>}
    </section>}
    {(shortcuts.length > 0 || onCreateProject) && <section className="work-panel" aria-label="项目快捷入口">
      <h2><FolderOutlined />项目快捷入口
        <Button type="link" size="small" onClick={() => onNavigate(globalPage('projects'))}>全部项目</Button>
      </h2>
      {shortcuts.map(project => <button type="button" className="work-shortcut" key={project.id}
        title={project.workspacePath} onClick={() => onNavigate(projectPage(project.id))}>
        <span>{project.name}</span>{project.isFavorite && <StarFilled aria-label="已收藏" />}<RightOutlined />
      </button>)}
      {onCreateProject && <Button type="text" icon={<PlusOutlined />} onClick={onCreateProject}>创建项目</Button>}
    </section>}
  </>
}

export function WorkOverview({ workspace, ...links }: Props) {
  const { snapshot, loading, error, refresh, send } = workspace
  const { projects, onNavigate } = links
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [revision, setRevision] = useState(0)
  const work = useMemo(() => {
    if (!snapshot) return null
    const overview = buildWorkOverview(snapshot.tasks)
    const planned = overview.waiting.filter(item => !item.blockers.length)
      .sort((a, b) => Date.parse(a.task.startDate!) - Date.parse(b.task.startDate!))
    const blocked = overview.waiting.filter(item => item.blockers.length)
    return { ...overview, planned, blocked }
  }, [snapshot])
  const today = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
  const workField = workProjectField(snapshot?.fields ?? [])
  const detail = snapshot?.tasks.find(task => task.id === selected) ?? null

  return <section className="work-overview">
    <header className="work-heading">
      <div><h1>工作概览</h1><span>{today}</span></div>
      <div>
        <Tooltip title="刷新任务和本地缓存"><Button aria-label="刷新概览" icon={<ReloadOutlined />} onClick={() => { void refresh(); setRevision(n => n + 1) }} /></Tooltip>
        <Button type="primary" icon={<PlusOutlined />} disabled={!snapshot} onClick={() => setCreating(true)}>新建任务</Button>
      </div>
    </header>
    {error && <Alert type="error" showIcon message={error} action={<Button onClick={() => void refresh()}>重试</Button>} />}
    {loading && !snapshot && <Spin />}
    <div className="work-columns">
      <div className="work-main">
        {work && snapshot && <>
          <TaskSection kind="focus" title="接着处理" items={work.focus} snapshot={snapshot} onOpen={setSelected} />
          <TaskSection kind="later" title="其他待办" items={work.later} snapshot={snapshot} onOpen={setSelected} />
          <TaskSection kind="planned" title="后续安排" items={work.planned} snapshot={snapshot} onOpen={setSelected} />
          <TaskSection kind="waiting" title="等待前置任务" items={work.blocked} snapshot={snapshot} onOpen={setSelected} />
          {!work.activeCount && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无未完成任务" />}
          <button type="button" className="work-all" onClick={() => onNavigate({ ...globalPage('tasks'), taskScope: 'all' })}>
            进入任务列表{work.activeCount > 0 && ` · ${work.activeCount} 项未完成（含父任务）`} <ArrowRightOutlined />
          </button>
        </>}
      </div>
      <aside className="work-side">
        <WorkMonitor projects={projects} revision={revision} onNavigate={onNavigate} />
        <WorkspaceRuntimeSummary projects={projects} refreshKey={String(revision)} onNavigate={onNavigate} />
        <ProjectLinks {...links} />
      </aside>
    </div>
    {snapshot && <>
      {creating && <TaskCreateDialog projects={snapshot.projects} workProject={workField} onClose={() => setCreating(false)} onCreate={async (input, workId) => {
        const id = await send({ type: 'save-task', input: workField && workId ? { ...input, values: { [workField.id]: workId } } : input })
        if (id) setSelected(id)
        return id
      }} />}
      <TaskWorkspaceDetail task={detail} snapshot={snapshot} onClose={() => setSelected(undefined)}
        onSelect={setSelected} onOpenProject={id => onNavigate(projectPage(id))} />
    </>}
  </section>
}
