import { useMemo, useState } from 'react'
import { Alert, Button, Card, Checkbox, Input, List, Modal, Select, Space, Spin, Tag, Typography } from 'antd'
import { LinkOutlined, PlusOutlined } from '@ant-design/icons'
import { taskOverdue, type TaskProject, type WorkspaceTask } from '../../shared/task-workspace'
import { summaryTaskSelection, taskBlockingDependencies, taskHasStarted, taskSummaryLabels, type TaskSummaryFilter } from '../../shared/project-directory'
import { TaskPersonBadge, taskDateLabel } from './task-workspace-controls'
import { TaskCreateDialog, type TaskCreateValues } from './task-create-dialog'
import { TaskWorkspaceDetail, toggleWorkspaceTask } from './task-workspace-detail'
import { useTaskWorkspace } from './use-task-workspace'

type Props = {
  projectId: string
  entityId?: string
  onSelect: (id?: string) => void
  onOpenProject: (id: string) => void
  summaryFilter?: TaskSummaryFilter
  onSummaryFilterChange: (filter?: TaskSummaryFilter) => void
}

function taskStage(task: WorkspaceTask, tasksById: ReadonlyMap<string, WorkspaceTask>, now: Date) {
  if (task.done) return { text: '已完成', color: 'success', ready: false }
  const pending = taskBlockingDependencies(task, tasksById)
  if (pending.length) {
    const names = pending.map(id => tasksById.get(id)?.title ?? '前置任务')
    return { text: `等待 ${names.join('、')}`, color: 'warning', ready: false }
  }
  if (task.startDate && !taskHasStarted(task, now)) {
    return { text: `计划 ${taskDateLabel(task.startDate)}开始`, color: undefined, ready: false }
  }
  return { text: '可处理', color: 'processing', ready: true }
}

function TaskProjectTags({
  projectIds, projectsById
}: {
  projectIds: string[]
  projectsById: ReadonlyMap<string, TaskProject>
}) {
  return <Space className="project-task__projects" wrap size={[4, 4]}>
    {projectIds.map(id => {
      const project = projectsById.get(id)
      return project ? <Tag key={id} title={project.name}>{project.name}{project.archivedAt ? '（已归档）' : ''}</Tag> : null
    })}
  </Space>
}

function ProjectTaskProgress({
  task, children, tasksById, projectsById, now, onSelect
}: {
  task: WorkspaceTask
  children: WorkspaceTask[]
  tasksById: ReadonlyMap<string, WorkspaceTask>
  projectsById: ReadonlyMap<string, TaskProject>
  now: Date
  onSelect: Props['onSelect']
}) {
  if (!children.length) {
    const stage = taskStage(task, tasksById, now)
    return !task.done && !stage.ready
      ? <Tag className="project-task__state" color={stage.color}>{stage.text}</Tag>
      : null
  }

  const stages = children.map(child => ({ child, ...taskStage(child, tasksById, now) }))
  const completed = children.filter(child => child.done).length
  const next = stages.find(stage => stage.ready)?.child

  return <div className="project-task__progress">
    <details>
      <summary>子任务 {completed}/{children.length} 已完成</summary>
      <ul className="project-task__steps">
        {stages.map(({ child, text, color }) => <li key={child.id}>
          <Button className="project-task__link" type="link" size="small" onClick={() => onSelect(child.id)}>{child.title}</Button>
          {child.projectIds.length ? <TaskProjectTags projectIds={child.projectIds} projectsById={projectsById} /> : null}
          <Tag className="project-task__state" color={color}>{text}</Tag>
        </li>)}
      </ul>
    </details>
    {!task.done ? next
      ? <Button className="project-task__link" type="link" size="small" onClick={() => onSelect(next.id)}>下一步：{next.title}</Button>
      : <Tag>{completed === children.length ? '待收尾' : '等待子任务就绪'}</Tag>
      : null}
  </div>
}

export function ProjectTasksPanel({ projectId, entityId, onSelect, onOpenProject, summaryFilter, onSummaryFilterChange }: Props) {
  const { snapshot, error, loading, refresh, send } = useTaskWorkspace()
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [linkIds, setLinkIds] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)

  const tasks = snapshot?.tasks
  const projects = snapshot?.projects
  const tasksById = useMemo(() => new Map(tasks?.map(task => [task.id, task])), [tasks])
  const projectsById = useMemo(() => new Map(projects?.map(project => [project.id, project])), [projects])
  const childrenByParent = useMemo(() => {
    const map = new Map<string, WorkspaceTask[]>()
    for (const task of tasks ?? []) {
      if (!task.parentId) continue
      const siblings = map.get(task.parentId)
      if (siblings) siblings.push(task)
      else map.set(task.parentId, [task])
    }
    for (const siblings of map.values()) siblings.sort((left, right) => left.order - right.order)
    return map
  }, [tasks])

  if (!snapshot) return error
    ? <Alert type="error" message={error} action={<Button onClick={() => void refresh()}>重试</Button>} />
    : loading ? <Spin /> : null

  const now = new Date()
  const search = query.trim().toLocaleLowerCase()
  const linked = snapshot.tasks.filter(task => task.projectIds.includes(projectId))
  const visible = summaryTaskSelection(linked, summaryFilter, now, snapshot.tasks)
    .filter(task => task.title.toLocaleLowerCase().includes(search))
  const candidates = snapshot.tasks.filter(task => !task.projectIds.includes(projectId))
  const selected = entityId ? tasksById.get(entityId) ?? null : null

  async function createTask(values: TaskCreateValues) {
    const id = await send({ type: 'save-task', input: values })
    if (id) {
      setQuery('')
      onSelect(id)
    }
    return id
  }

  async function linkTasks() {
    if (!linkIds?.length || busy) return
    const tasks = candidates.filter(task => linkIds.includes(task.id)).map(task => ({
      id: task.id,
      expectedVersion: task.rowVersion,
      patch: { projectIds: [...task.projectIds, projectId] }
    }))
    if (!tasks.length) {
      setLinkIds(null)
      return
    }
    setBusy(true)
    try {
      if (await send({ type: 'batch', tasks })) {
        setLinkIds(null)
        setQuery('')
      }
    } finally {
      setBusy(false)
    }
  }

  return <section aria-label="项目任务列表">
    <div className="workspace-page-heading">
      <Typography.Title level={2}>关联任务</Typography.Title>
      <Space wrap>
        <Button icon={<LinkOutlined />} onClick={() => setLinkIds([])}>关联已有任务</Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>新建任务</Button>
      </Space>
    </div>
    {error ? <Alert type="error" message={error} /> : null}
    {summaryFilter ? <Space><Tag>{taskSummaryLabels[summaryFilter]}</Tag><Button type="link" onClick={() => onSummaryFilterChange()}>全部关联任务</Button></Space> : null}
    <Card>
      <Input.Search aria-label="搜索项目任务" placeholder="搜索任务" allowClear value={query}
        onChange={event => setQuery(event.target.value)} style={{ width: 280, maxWidth: '100%' }} />
      <List dataSource={visible} rowKey="id" locale={{ emptyText: query ? '没有匹配的任务' : '暂无关联任务' }}
        renderItem={task => <List.Item className="project-task">
          <Checkbox aria-label={`${task.done ? '重开' : '完成'}${task.title}`} checked={task.done}
            onChange={() => void toggleWorkspaceTask(task, snapshot)} />
          <div className="project-task__body">
            <div className="project-task__heading">
              <Button className="project-task__link" type="link" onClick={() => onSelect(task.id)}>
                <Typography.Text delete={task.done}>{task.title}</Typography.Text>
              </Button>
              {task.projectIds.length > 1 ? <TaskProjectTags projectIds={task.projectIds} projectsById={projectsById} /> : null}
            </div>
            <ProjectTaskProgress task={task} children={childrenByParent.get(task.id) ?? []} tasksById={tasksById}
              projectsById={projectsById} now={now} onSelect={onSelect} />
          </div>
          <Space className="project-task__metadata" size={[8, 4]} wrap>
            {taskOverdue(task, now) ? <Tag color="red">已逾期</Tag> : null}
            {task.dueDate ? <Typography.Text type="secondary">{taskDateLabel(task.dueDate)}</Typography.Text> : null}
            <TaskPersonBadge id={task.ownerId} snapshot={snapshot} />
          </Space>
        </List.Item>} />
    </Card>
    {creating ? <TaskCreateDialog projects={snapshot.projects} requiredProjectId={projectId}
      onClose={() => setCreating(false)} onCreate={createTask} /> : null}
    <Modal centered title="关联已有任务" open={linkIds !== null} onCancel={() => setLinkIds(null)} onOk={() => void linkTasks()}
      okText="关联" okButtonProps={{ disabled: !linkIds?.length }} confirmLoading={busy}>
      <Select mode="multiple" placement="topLeft" listHeight={176} aria-label="选择已有任务" placeholder="搜索或选择任务" optionFilterProp="label"
        style={{ width: '100%' }} value={linkIds ?? []} onChange={setLinkIds}
        options={candidates.map(task => ({ value: task.id, label: task.title }))} />
    </Modal>
    <TaskWorkspaceDetail task={selected} snapshot={snapshot} onClose={() => onSelect()} onSelect={onSelect} onOpenProject={onOpenProject} />
  </section>
}
