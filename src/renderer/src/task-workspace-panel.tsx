import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Dropdown, Empty, Input, Modal, Popover, Segmented, Select, Space, Spin, Table, Tabs } from 'antd'
import { AppstoreOutlined, BarChartOutlined, CalendarOutlined, CheckSquareOutlined, ClockCircleOutlined, DownOutlined, EyeInvisibleOutlined, EyeOutlined, FilterOutlined, MoreOutlined, PlusOutlined, SearchOutlined, SettingOutlined, SortAscendingOutlined, TableOutlined } from '@ant-design/icons'
import type { TaskField, TaskGroup, TaskList, TaskView, TaskViewKind, TaskWorkspaceSnapshot, WorkspaceTask } from '../../shared/task-workspace'
import { defaultTaskGroupTitle, matchesTaskFilters, scopeTaskItems, sortWorkspaceTasks, taskBuiltinFields, taskFieldValue } from '../../shared/task-workspace'
import { useTaskWorkspace, saveTaskViewPreferences } from './use-task-workspace'
import { TaskWorkspaceNavigation, taskScopeLabels } from './task-workspace-navigation'
import { TaskWorkspaceDetail, TaskWorkspaceHistory, toggleWorkspaceTask } from './task-workspace-detail'
import { TaskFieldModal, TaskPeopleManager } from './task-workspace-fields'
import { TaskDateControl, TaskFilterEditor, TaskFieldEditor, TaskPersonBadge, TaskPriorityBadge, priorityLabels, taskDateLabel, taskSave } from './task-workspace-controls'
import { TaskWorkspaceGantt, type TaskSection } from './task-workspace-gantt'
import { TaskWorkspaceDashboard } from './task-workspace-dashboard'
import { TaskCreateDialog, type TaskCreateValues } from './task-create-dialog'
import { TaskScheduleDialog } from './task-schedule-dialog'
import { TaskProjectBoard } from './task-project-board'
import { linkedProjectSections, matchesTaskPeriod, matchesTaskProject, projectChoices, projectDefaults, workProjectField, type TaskPeriod } from './task-project-view'
import './task-workspace.css'
import './task-project-board.css'

function defaultView(scope: string): Omit<TaskView, 'id' | 'rowVersion' | 'createdAt' | 'updatedAt'> { return { scope, mode: 'list', groupBy: 'custom', filters: [], sorts: [], visibleFields: ['priority', 'ownerId', 'startDate', 'dueDate', 'projectIds'], collapsed: [], completion: scope === 'done' ? 'done' : 'active' } }
function makeSections(tasks: WorkspaceTask[], snapshot: TaskWorkspaceSnapshot, scope: string, groupBy: string): TaskSection[] {
  const list = snapshot.lists.find(list => list.id === scope), groupScope = list ? scope : 'personal'
  const definitions = groupBy === 'custom' ? snapshot.groups.filter(group => group.scope === groupScope).sort((a, b) => a.order - b.order).map(group => ({ id: group.id, title: group.title, tasks: [] as WorkspaceTask[] })) : []
  const groups = new Map(definitions.map(group => [group.id, group]))
  if (groupBy === 'custom') groups.set('', { id: '', title: list?.defaultGroupTitle ?? defaultTaskGroupTitle, tasks: [] })
  for (const task of tasks) {
    const value = groupBy === 'custom' ? list ? task.links.find(link => link.listId === scope)?.groupId : task.personalGroupId : taskFieldValue(task, groupBy)
    const id = Array.isArray(value) ? value.join(',') : String(value ?? '')
    let title = id || '未设置'
    if (groupBy === 'ownerId') title = snapshot.people.find(person => person.id === id)?.name || '未指定负责人'
    if (groupBy === 'priority') title = priorityLabels[id as WorkspaceTask['priority']] || '未设置'
    if (groupBy === 'done') title = id === 'true' ? '已完成' : '未完成'
    const field = snapshot.fields.find(field => field.id === groupBy)
    if (field?.type === 'single' || field?.type === 'multi') title = id.split(',').map(id => field.options.find(option => option.id === id)?.label || '未设置').join('、')
    if (!groups.has(id)) groups.set(id, { id, title, tasks: [] })
    groups.get(id)!.tasks.push(task)
  }
  return [...groups.values()]
}

export function TaskWorkspacePanel({ scope: controlledScope, onScopeChange, entityId, onSelectTask, onOpenProject, embedded = false }: { scope?: string; onScopeChange?: (scope: string) => void; entityId?: string; onSelectTask?: (id: string | undefined) => void; onOpenProject?: (id: string) => void; embedded?: boolean }) {
  const { snapshot, loading, error, refresh, send } = useTaskWorkspace()
  const [localScope, setLocalScope] = useState('mine'), [localSelected, setLocalSelected] = useState<string | undefined>(), [query, setQuery] = useState('')
  const scope = controlledScope ?? localScope, selectedId = onSelectTask ? entityId : localSelected
  const [draftView, setDraftView] = useState<Partial<TaskView>>({}), [creating, setCreating] = useState<string | null>(null), [newTitle, setNewTitle] = useState(''), [creatingBusy, setCreatingBusy] = useState(false)
  const [createDialogGroup, setCreateDialogGroup] = useState<string | null>(null)
  const preferenceRevision = useRef(0)
  const [projectFilter, setProjectFilter] = useState<string>()
  const [period, setPeriod] = useState<TaskPeriod>('any')
  const [scheduling, setScheduling] = useState(false)
  const [checkedIds, setSelection] = useState<string[]>([]), [drag, setDrag] = useState<string | null>(null), [fieldModal, setFieldModal] = useState<{ field?: TaskField } | null>(null), [fieldDrag, setFieldDrag] = useState<string | null>(null)
  const [fieldConfigOpen, setFieldConfigOpen] = useState(false)
  const [groupEdit, setGroupEdit] = useState<'new' | { group: TaskGroup } | { list: TaskList } | null>(null)
  const [groupTitle, setGroupTitle] = useState('')
  const [savingGroup, setSavingGroup] = useState(false)
  const list = snapshot?.lists.find(item => item.id === scope)
  const work = workProjectField(snapshot?.fields.filter(field => !list || list.fieldIds.includes(field.id)) ?? [])
  const choices = useMemo(() => projectChoices(snapshot?.projects ?? [], work), [snapshot?.projects, work])
  const choice = choices.find(item => item.value === projectFilter)
  const storedView = snapshot?.views.find(item => item.scope === scope)
  const view = { ...defaultView(scope), ...storedView, ...draftView }
  const select = (id: string | undefined) => { setLocalSelected(id); onSelectTask?.(id) }
  const changeScope = (scope: string) => { setLocalScope(scope); onScopeChange?.(scope); select(undefined) }
  useEffect(() => { preferenceRevision.current++; setDraftView({}); setCreating(null); setNewTitle(''); setCreateDialogGroup(null); setSelection([]); setQuery(''); setGroupEdit(null); setPeriod('any'); setProjectFilter(undefined); setScheduling(false) }, [scope])
  useEffect(() => { if (snapshot && !taskScopeLabels[scope] && !snapshot.lists.some(list => list.id === scope)) changeScope('lists'); if (snapshot && selectedId && !snapshot.tasks.some(task => task.id === selectedId)) select(undefined) }, [snapshot, scope, selectedId])
  useEffect(() => { const node = document.querySelector('.workspace-content'); node?.scrollTo({ top: 0 }) }, [scope, view.mode])
  useEffect(() => { setSelection([]); setDrag(null); setCreating(null) }, [projectFilter, period, query, view.mode, view.groupBy, view.completion])
  const tasks = useMemo(() => {
    if (!snapshot) return []
    const now = new Date()
    let items = scopeTaskItems(snapshot, scope).filter(task =>
      matchesTaskProject(task, choice, work) && matchesTaskPeriod(task, period, now) &&
      matchesTaskFilters(task, view.filters) && (view.completion === 'all' || task.done === (view.completion === 'done')) && `${task.title} ${task.description.replace(/<[^>]+>/g, '')}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    items = [...items].sort((a, b) => (a.links.find(link => link.listId === scope)?.order ?? a.order ?? snapshot.tasks.indexOf(a)) - (b.links.find(link => link.listId === scope)?.order ?? b.order ?? snapshot.tasks.indexOf(b)))
    return sortWorkspaceTasks(items, view.sorts, snapshot)
  }, [snapshot, scope, query, view.completion, view.filters, view.sorts, choice, period, work])
  const sections = useMemo(() => {
    if (!snapshot) return []
    if (view.groupBy === 'projectIds') return linkedProjectSections(tasks, snapshot.projects, choice?.projectId)
    return makeSections(tasks, snapshot, scope, view.groupBy)
  }, [tasks, snapshot, scope, view.groupBy, choice])
  const selectedTasks = tasks.filter(task => checkedIds.includes(task.id))
  const selection = selectedTasks.map(task => task.id)
  const scheduleTargets = selection.length ? selectedTasks : tasks
  const defaults = projectDefaults(view.groupBy, createDialogGroup ?? '', choice, work)
  async function saveView(patch: Partial<TaskView>) { const revision = ++preferenceRevision.current; setDraftView(old => ({ ...old, ...patch })); await saveTaskViewPreferences(scope, { ...(!storedView ? { completion: view.completion } : {}), ...patch }); if (revision === preferenceRevision.current) setDraftView({}) }
  function newGroup() {
    setGroupEdit('new')
    setGroupTitle('')
  }
  async function saveGroup() {
    const title = groupTitle.trim()
    if (!groupEdit || !title || savingGroup) return
    setSavingGroup(true)
    try {
      let id: string | null
      if (groupEdit === 'new') {
        id = await send({ type: 'save-group', input: { title, scope: list?.id ?? 'personal' } })
      } else if ('list' in groupEdit) {
        const target = groupEdit.list
        id = await send({ type: 'save-list', input: { id: target.id, defaultGroupTitle: title }, expectedVersion: target.rowVersion })
      } else {
        const target = groupEdit.group
        id = await send({ type: 'save-group', input: { id: target.id, title }, expectedVersion: target.rowVersion })
      }
      if (id) setGroupEdit(current => current === groupEdit ? null : current)
    } finally {
      setSavingGroup(false)
    }
  }
  function groupPatch(task: WorkspaceTask | null, groupId: string): Partial<WorkspaceTask> {
    if (view.groupBy === 'custom') return list ? { links: [...(task?.links.filter(link => link.listId !== list.id) ?? []), { listId: list.id, groupId: groupId || null, order: snapshot?.tasks.length ?? 0 }] } : { personalGroupId: groupId || null }
    if (view.groupBy === 'projectIds') return {}
    if (view.groupBy === 'done') return { done: groupId === 'true' }
    if (view.groupBy === 'priority') return { priority: (groupId || 'medium') as WorkspaceTask['priority'] }
    if (view.groupBy === 'ownerId') return { ownerId: groupId || null }
    const field = snapshot?.fields.find(field => field.id === view.groupBy)
    if (field) return { values: { ...(task?.values ?? {}), [field.id]: field.type === 'multi' || field.type === 'person' ? groupId ? groupId.split(',') : [] : field.type === 'number' ? Number(groupId) : groupId || null } }
    return { [view.groupBy]: groupId || null }
  }
  function saveNewTask(groupId: string, values: Partial<TaskCreateValues> & Pick<TaskCreateValues, 'title'> & { milestone?: boolean }, form?: { workId?: string }) {
    const initial = projectDefaults(view.groupBy, groupId, choice, work)
    const patch = groupPatch(null, groupId)
    const workId = form ? form.workId : initial.workId
    if (work && (workId || work.id === view.groupBy)) patch.values = { ...patch.values, [work.id]: workId ?? null }
    return send({ type: 'save-task', input: {
      ...(list ? { links: [{ listId: list.id, groupId: null, order: snapshot?.tasks.length ?? 0 }] } : {}),
      ...patch, projectIds: initial.projectIds, ...values
    } })
  }
  async function createTask(groupId: string) {
    if (!newTitle.trim() || creatingBusy) return
    setCreatingBusy(true)
    try {
      if (await saveNewTask(groupId, { title: newTitle })) {
        setNewTitle('')
        setCreating(null)
      }
    } finally {
      setCreatingBusy(false)
    }
  }
  async function drop(groupId: string, before?: WorkspaceTask) {
    const task = snapshot?.tasks.find(task => task.id === drag)
    if (!task || !snapshot || view.groupBy === 'projectIds' || task.id === before?.id) return
    const patch = groupPatch(task, groupId)
    if (list) {
      patch.links ??= task.links
      const other = sections.find(section => section.id === groupId)?.tasks.filter(item => item.id !== task.id) ?? []
      const index = before ? other.findIndex(item => item.id === before.id) : other.length
      const next = other[index]?.links.find(link => link.listId === list.id)?.order ?? (other.at(-1)?.links.find(link => link.listId === list.id)?.order ?? 0) + 2
      const previous = other[index - 1]?.links.find(link => link.listId === list.id)?.order ?? next - 2
      patch.links = patch.links.map(link => link.listId === list.id ? { ...link, order: (next + previous) / 2 } : link)
    }
    if (!list) {
      const other = sections.find(section => section.id === groupId)?.tasks.filter(item => item.id !== task.id) ?? []
      const index = before ? other.findIndex(item => item.id === before.id) : other.length
      const next = other[index]?.order ?? (other.at(-1)?.order ?? 0) + 2
      const previous = other[index - 1]?.order ?? next - 2
      patch.order = (next + previous) / 2
    }
    await taskSave(task, patch); setDrag(null)
  }
  const visible = view.visibleFields
  const fieldOptions = [...taskBuiltinFields.map(([value, label]) => ({ value, label: String(label) })), ...(snapshot?.fields.filter(field => !list || list.fieldIds.includes(field.id)) ?? []).map(field => ({ value: field.id, label: field.title }))]
  function cell(task: WorkspaceTask, id: string): React.ReactNode {
    if (!snapshot) return null
    if (id === 'priority') return <Select className="tw-cell-select" variant="borderless" aria-label={`${task.title}优先级`} value={task.priority} options={Object.keys(priorityLabels).map(value => ({ value, label: <TaskPriorityBadge value={value as WorkspaceTask['priority']} /> }))} onChange={priority => void taskSave(task, { priority })} />
    if (id === 'ownerId') return <Select className="tw-cell-select" variant="borderless" aria-label={`${task.title}负责人`} allowClear value={task.ownerId} options={snapshot.people.map(person => ({ value: person.id, label: <TaskPersonBadge id={person.id} snapshot={snapshot} /> }))} onChange={ownerId => void taskSave(task, { ownerId: ownerId ?? null, assignerId: snapshot.selfId })} />
    if (id === 'projectIds') {
      const names = snapshot.projects.filter(project => task.projectIds.includes(project.id)).map(project => project.name)
      return <span title={names.join('、')}>{names.join('、') || '—'}</span>
    }
    if (id === 'startDate' || id === 'dueDate') return <TaskDateControl task={task} compact={id} onChange={patch => void taskSave(task, patch)} />
    if (id === 'subtaskProgress') { const subtasks = snapshot.tasks.filter(item => item.parentId === task.id); return `${subtasks.filter(item => item.done).length}/${subtasks.length}` }
    if (id === 'lists') return task.links.map(link => snapshot.lists.find(list => list.id === link.listId)?.title).join('、')
    if (id === 'creatorId' || id === 'assignerId') return <TaskPersonBadge id={task[id]} snapshot={snapshot} />
    if (id === 'starred') return <Checkbox aria-label="关注任务" checked={task.starred} onChange={event => void taskSave(task, { starred: event.target.checked })} />
    if (id.endsWith('At')) return taskDateLabel(task[id as 'createdAt'])
    if (id === '_durationDays' || id === '_elapsedDays') { const value = taskFieldValue(task, id); return typeof value === 'number' ? Number(value.toFixed(2)) : '—' }
    if (id === 'source') return ({ local: '本地创建', template: '清单模板', repeat: '重复任务' })[task.source]
    if (id === 'id') return <small>{task.id}</small>
    const field = snapshot.fields.find(field => field.id === id)
    return field ? <TaskFieldEditor field={field} value={task.values[id] ?? null} snapshot={snapshot} onChange={value => void taskSave(task, { values: { ...task.values, [id]: value } })} /> : null
  }
  async function bulkUpdate(patch: Partial<WorkspaceTask>) {
    if (!snapshot) return
    const apply = async () => { const id = await send({ type: 'batch', tasks: snapshot.tasks.filter(task => selection.includes(task.id)).map(task => ({ id: task.id, expectedVersion: task.rowVersion, patch })) }); if (id) setSelection([]) }
    if (patch.done && snapshot.tasks.some(task => selection.includes(task.id) && snapshot.tasks.some(child => child.parentId === task.id && !child.done && !selection.includes(child.id)))) Modal.confirm({ zIndex: 1400, title: '部分父任务仍有未完成的子任务', content: '仅完成选中的任务，不自动完成其余子任务。', onOk: apply })
    else await apply()
  }
  function inlineCreate(groupId: string, board = false) { return creating === groupId ? <Input autoFocus disabled={creatingBusy} className="tw-inline-create" aria-label="新任务标题" placeholder="输入标题，回车确认" value={newTitle} onChange={event => setNewTitle(event.target.value)} onPressEnter={event => { if (!event.nativeEvent.isComposing) void createTask(groupId) }} onKeyDown={event => { if (event.key === 'Escape') { setCreating(null); setNewTitle('') } }} /> : <button className="tw-add-task" onClick={() => { setCreating(groupId); setNewTitle('') }}>{board ? '＋ ' : ''}新建任务</button> }
  function groupMenu(section: TaskSection) {
    const group = view.groupBy === 'custom' ? snapshot?.groups.find(group => group.id === section.id) : undefined
    const defaultGroupList = view.groupBy === 'custom' && section.id === '' ? list : undefined
    return <Dropdown trigger={['click']} menu={{
      items: [
        ...(group || defaultGroupList ? [{ key: 'rename', label: '重命名分组' }] : []),
        ...(group ? [{ key: 'delete', label: '删除分组', danger: true }] : []),
        { key: 'add', label: '新建任务' }
      ],
      onClick: ({ key }) => {
        if (key === 'rename') {
          if (group) setGroupEdit({ group })
          else if (defaultGroupList) setGroupEdit({ list: defaultGroupList })
          setGroupTitle(section.title)
        } else if (key === 'delete' && group) {
          void send({ type: 'delete', kind: 'group', id: group.id, expectedVersion: group.rowVersion })
        } else {
          setCreating(section.id)
          setNewTitle('')
        }
      }
    }}><Button type="text" size="small" aria-label={`${section.title}的分组操作`} icon={<MoreOutlined />} /></Dropdown>
  }
  const content = !snapshot ? <div className="tw-loading">{loading ? <Spin /> : null}{error ? <Alert type="error" showIcon message="任务工作区加载失败" description={error} action={<Button onClick={() => void refresh()}>重试</Button>} /> : null}</div> : scope === 'people' ? <TaskPeopleManager snapshot={snapshot} /> : scope === 'lists' || scope === 'archived' ? <div className="tw-list-directory"><div className="tw-page-heading"><h2>{taskScopeLabels[scope]}</h2><Button type="primary" icon={<PlusOutlined />} onClick={() => { let title = ''; Modal.confirm({ zIndex: 1400, title: '新建任务清单', content: <Input autoFocus onChange={event => { title = event.target.value }} />, onOk: async () => { const id = await send({ type: 'save-list', input: { title } }); if (id) changeScope(id) } }) }}>新建</Button></div><Input.Search allowClear placeholder="搜索任务清单" value={query} onChange={event => setQuery(event.target.value)} /><Table rowKey="id" pagination={false} dataSource={snapshot.lists.filter(list => list.archived === (scope === 'archived') && list.title.includes(query))} columns={[{ title: '名称', render: (_, list) => <Button type="link" icon={<CheckSquareOutlined />} onClick={() => changeScope(list.id)}>{list.title}{list.pinned ? ' 📌' : ''}</Button> }, { title: '所有者', render: (_, list) => <TaskPersonBadge id={list.ownerId} snapshot={snapshot} /> }, { title: '创建时间', render: (_, list) => new Date(list.createdAt).toLocaleString('zh-CN') }, { title: '操作', render: (_, list) => <Space><Button type="text" onClick={() => { let title = list.title; Modal.confirm({ zIndex: 1400, title: '重命名清单', content: <Input defaultValue={title} onChange={event => { title = event.target.value }} />, onOk: () => send({ type: 'save-list', input: { id: list.id, title }, expectedVersion: list.rowVersion }).then(() => undefined) }) }}>重命名</Button><Button type="text" onClick={() => void send({ type: 'save-list', input: { id: list.id, archived: !list.archived }, expectedVersion: list.rowVersion })}>{list.archived ? '恢复' : '归档'}</Button></Space> }]} /></div> : <>
    <header className="tw-workspace-header"><div><CheckSquareOutlined /><h2>{list?.title ?? taskScopeLabels[scope] ?? '全部任务'}</h2>{list ? <Dropdown trigger={['click']} menu={{ items: [{ key: 'rename', label: '重命名' }, { key: 'pin', label: list.pinned ? '取消置顶' : '置顶' }, { key: 'archive', label: list.archived ? '恢复清单' : '归档' }, { key: 'template', label: '保存为模板' }, { key: 'delete', label: '删除清单', danger: true }], onClick: ({ key }) => { if (key === 'rename') { let title = list.title; Modal.confirm({ zIndex: 1400, title: '重命名清单', content: <Input defaultValue={title} onChange={event => { title = event.target.value }} />, onOk: () => send({ type: 'save-list', input: { id: list.id, title }, expectedVersion: list.rowVersion }).then(() => undefined) }) } else if (key === 'template') void send({ type: 'save-template', listId: list.id, title: list.title }); else if (key === 'delete') Modal.confirm({ zIndex: 1400, title: '删除清单？', content: '清单中的任务保留为独立任务。', onOk: async () => { if (await send({ type: 'delete', kind: 'list', id: list.id, expectedVersion: list.rowVersion })) changeScope('lists') } }); else void send({ type: 'save-list', input: { id: list.id, ...(key === 'pin' ? { pinned: !list.pinned } : { archived: !list.archived }) }, expectedVersion: list.rowVersion }) } }}><Button type="text" aria-label="清单更多操作" icon={<MoreOutlined />} /></Dropdown> : null}</div><Input prefix={<SearchOutlined />} aria-label="搜索任务" allowClear placeholder="搜索任务" value={query} onChange={event => setQuery(event.target.value)} /></header>
    {error ? <Alert type="error" showIcon message={error} action={<Button onClick={() => void refresh()}>重试</Button>} /> : null}
    {scope === 'activity' ? <TaskWorkspaceHistory snapshot={snapshot} revision={snapshot.tasks.map(task => task.updatedAt).join(',') + snapshot.lists.map(list => list.updatedAt).join(',')} /> : <><Tabs className="tw-view-tabs" activeKey={view.mode} onChange={mode => void saveView({ mode: mode as TaskViewKind })} items={[{ key: 'list', label: <><TableOutlined /> 列表</> }, { key: 'board', label: <><AppstoreOutlined /> 看板</> }, { key: 'gantt', label: <><BarChartOutlined /> 甘特图</> }, { key: 'dashboard', label: <><ClockCircleOutlined /> 仪表盘</> }, { key: 'activity', label: <><ClockCircleOutlined /> 动态</> }]} />
    {view.mode === 'dashboard' ? <TaskWorkspaceDashboard snapshot={snapshot} scope={scope} onSelect={select} onScope={changeScope} /> : view.mode === 'activity' ? <TaskWorkspaceHistory snapshot={snapshot} listId={list?.id} revision={snapshot.tasks.map(task => task.updatedAt).join(',') + list?.updatedAt} /> : <>
      {list?.archived ? <Alert message="此清单已归档，可从清单菜单恢复。任务仍可查看和编辑。" type="info" /> : null}
      <div className="tw-toolbar"><Button icon={<PlusOutlined />} onClick={() => setCreateDialogGroup(view.groupBy === 'projectIds' || view.groupBy === work?.id ? '' : sections[0]?.id ?? '')}>新建任务</Button><Dropdown trigger={['click']} menu={{ items: [{ key: 'group', label: '新建任务分组' }, { key: 'milestone', label: '新建里程碑任务' }], onClick: ({ key }) => key === 'group' ? newGroup() : void saveNewTask('', { title: '新里程碑', milestone: true }).then(id => { if (id) select(id) }) }}><Button aria-label="新建任务更多选项" icon={<DownOutlined />} /></Dropdown><Select variant="borderless" aria-label="完成状态" value={view.completion} options={[{ value: 'all', label: '☷ 全部任务' }, { value: 'active', label: '○ 未完成任务' }, { value: 'done', label: '✓ 已完成任务' }]} onChange={completion => { if (period === 'overdue' && completion === 'done') setPeriod('any'); void saveView({ completion }) }} /><Popover trigger="click" placement="bottomLeft" content={<TaskFilterEditor deferred filters={view.filters} snapshot={snapshot} onChange={filters => void saveView({ filters })} />}><Button type="text" icon={<FilterOutlined />}>筛选{view.filters.length ? ` (${view.filters.length})` : ''}</Button></Popover>
      <Popover trigger="click" content={<div className="tw-sort-config">{view.sorts.map((sort, index) => <Space key={index}><Select value={sort.field} options={fieldOptions} style={{ width: 150 }} onChange={field => void saveView({ sorts: view.sorts.map((item, n) => n === index ? { ...item, field } : item) })} /><Select value={sort.direction} options={[{ value: 'asc', label: '升序' }, { value: 'desc', label: '降序' }]} onChange={direction => void saveView({ sorts: view.sorts.map((item, n) => n === index ? { ...item, direction } : item) })} /><Button onClick={() => void saveView({ sorts: view.sorts.filter((_, n) => n !== index) })}>×</Button></Space>)}<Button onClick={() => void saveView({ sorts: [...view.sorts, { field: 'createdAt', direction: 'desc' }] })}>＋ 添加排序</Button><Button onClick={() => void saveView({ sorts: [] })}>拖拽自定义</Button></div>}><Button type="text" icon={<SortAscendingOutlined />}>排序：{view.sorts.length ? `${view.sorts.length} 个条件` : '拖拽自定义'}</Button></Popover>
      <Select className="tw-group-select" variant="borderless" aria-label="分组方式" value={view.groupBy} options={[{ value: 'custom', label: '分组：自定义分组' }, { value: 'projectIds', label: '分组：关联项目' }, { value: 'done', label: '分组：完成状态' }, { value: 'priority', label: '分组：优先级' }, { value: 'ownerId', label: '分组：负责人' }, ...snapshot.fields.filter(field => !list || list.fieldIds.includes(field.id)).map(field => ({ value: field.id, label: `分组：${field.title}` }))]} onChange={groupBy => void saveView({ groupBy, collapsed: [] })} />
      <Popover trigger="click" open={fieldConfigOpen} onOpenChange={setFieldConfigOpen} placement="bottomRight" content={<div className="tw-field-config"><h4>字段配置</h4><Button type="text" icon={<PlusOutlined />} onClick={() => { setFieldConfigOpen(false); setFieldModal({}) }}>添加自定义字段</Button>{fieldOptions.map(field => <div key={field.value} draggable onDragStart={() => setFieldDrag(field.value)} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const order = visible.filter(id => id !== fieldDrag); if (!fieldDrag) return; const index = order.indexOf(field.value); order.splice(index < 0 ? order.length : index, 0, fieldDrag); void saveView({ visibleFields: order }) }}><span>⠿</span><span>{field.label}</span>{snapshot.fields.some(item => item.id === field.value) ? <Button type="text" size="small" aria-label={`编辑字段${field.label}`} icon={<SettingOutlined />} onClick={() => { setFieldConfigOpen(false); setFieldModal({ field: snapshot.fields.find(item => item.id === field.value) }) }} /> : null}<Button type="text" size="small" aria-label={`${visible.includes(field.value) ? '隐藏' : '显示'}${field.label}`} icon={visible.includes(field.value) ? <EyeOutlined /> : <EyeInvisibleOutlined />} onClick={() => void saveView({ visibleFields: visible.includes(field.value) ? visible.filter(id => id !== field.value) : [...visible, field.value] })} /></div>)}</div>}><Button type="text" icon={<SettingOutlined />}>字段配置</Button></Popover></div>
      <div className="tw-project-tools">
        <Select className="tw-project-choice" aria-label="按项目查看" virtual={choices.length > 100} showSearch allowClear optionFilterProp="label"
          placeholder="全部项目" value={choice?.value} onChange={value => setProjectFilter(value || undefined)}
          options={[
            { value: '', label: '全部项目' },
            ...(work ? [{ label: work.title, options: choices.filter(item => item.workId) }] : []),
            { label: '关联项目', options: choices.filter(item => item.projectId) },
            { value: 'none', label: '未归入项目' }
          ]} />
        <Segmented<TaskPeriod> value={period} onChange={setPeriod} options={[
          { value: 'any', label: '全部时间' }, { value: 'today', label: '今天' }, { value: 'week', label: '未来 7 天' },
          ...(view.completion !== 'done' ? [{ value: 'overdue' as const, label: '已逾期' }] : []),
          { value: 'unscheduled', label: '未排期' }
        ]} />
        {view.completion !== 'done' && <Button className="tw-schedule-trigger" icon={<CalendarOutlined />}
          disabled={!scheduleTargets.some(task => !task.done)} onClick={() => setScheduling(true)}>
          智能排期{selection.length ? '（' + selection.length + '）' : ''}
        </Button>}
      </div>
      {scheduling && <TaskScheduleDialog snapshot={snapshot} tasks={scheduleTargets} onClose={() => setScheduling(false)}
        onApply={async changes => {
          const id = await send({ type: 'batch', tasks: changes.map(({ task, startDate, dueDate }) => ({
            id: task.id, expectedVersion: task.rowVersion, patch: { startDate, dueDate }
          })) })
          if (id) { setSelection([]); if (period === 'unscheduled') setPeriod('any') }
          return Boolean(id)
        }} />}
      {selection.length ? <div className="tw-bulk-toolbar"><span>已选择 {selection.length} 项</span><Button onClick={() => void bulkUpdate({ done: true })}>标记完成</Button><Button onClick={() => void bulkUpdate({ done: false })}>重开</Button><Select aria-label="批量优先级" placeholder="优先级" value={undefined} options={Object.entries(priorityLabels).map(([value, label]) => ({ value, label }))} onChange={priority => void bulkUpdate({ priority })} style={{ width: 100 }} />{snapshot.tasks.find(task => selection.includes(task.id)) ? <TaskDateControl task={snapshot.tasks.find(task => selection.includes(task.id))!} onChange={patch => void bulkUpdate(patch)} /> : null}<Select placeholder="批量设置负责人" value={null} options={[{ value: '', label: '未指定' }, ...snapshot.people.map(person => ({ value: person.id, label: person.name }))]} onChange={ownerId => void send({ type: 'batch', tasks: snapshot.tasks.filter(task => selection.includes(task.id)).map(task => ({ id: task.id, expectedVersion: task.rowVersion, patch: { ownerId: ownerId || null } })) })} style={{ width: 170 }} /><Button danger onClick={() => Modal.confirm({ zIndex: 1400, title: `删除选中的 ${selection.length} 个任务？`, onOk: () => send({ type: 'batch', tasks: snapshot.tasks.filter(task => selection.includes(task.id)).map(task => ({ id: task.id, expectedVersion: task.rowVersion, delete: true })) }).then(() => setSelection([])) })}>删除</Button><Button onClick={() => setSelection([])}>取消选择</Button></div> : null}
      {view.mode === 'gantt' ? <TaskWorkspaceGantt sections={sections} collapsed={view.collapsed} onToggle={id => void saveView({ collapsed: view.collapsed.includes(id) ? view.collapsed.filter(value => value !== id) : [...view.collapsed, id] })} onSelect={select} /> : view.mode === 'board' ? <TaskProjectBoard snapshot={snapshot} sections={sections}
        groupBy={view.groupBy} visible={visible} fieldOptions={fieldOptions} cell={cell} groupMenu={groupMenu}
        inlineCreate={inlineCreate} select={select} newGroup={newGroup} setDrag={setDrag} drop={drop} onFilter={value => setProjectFilter(projectFilter === value ? undefined : value)} /> : <div className="tw-task-table-scroll"><table className="tw-task-table"><thead><tr><th className="tw-task-name"><div className="tw-task-title-wrap"><Checkbox aria-label="选择全部任务" checked={tasks.length > 0 && tasks.every(task => selection.includes(task.id))} indeterminate={selection.length > 0 && selection.length < tasks.length} onChange={event => setSelection(event.target.checked ? tasks.map(task => task.id) : [])} /><span>任务标题</span></div></th>{visible.map(id => <th key={id}>{fieldOptions.find(field => field.value === id)?.label ?? id}</th>)}</tr></thead><tbody>{sections.flatMap(section => [<tr className="tw-group-row" key={`group-${section.id}`} draggable={view.groupBy === 'custom' && !!section.id} onDragStart={() => setDrag(`group:${section.id}`)} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (drag?.startsWith('group:')) { const moved = snapshot.groups.find(group => group.id === drag.slice(6)), target = snapshot.groups.find(group => group.id === section.id); if (moved && target) void send({ type: 'save-group', input: { id: moved.id, order: target.order - 0.5 }, expectedVersion: moved.rowVersion }); setDrag(null) } else void drop(section.id) }}><td colSpan={visible.length + 1}><button className="tw-plain" onClick={() => void saveView({ collapsed: view.collapsed.includes(section.id) ? view.collapsed.filter(id => id !== section.id) : [...view.collapsed, section.id] })}>{view.collapsed.includes(section.id) ? '▸' : '▾'} <strong>{section.title}</strong> <span className="tw-muted">{section.tasks.length}</span></button><Button type="text" size="small" aria-label={`在${section.title}新建任务`} icon={<PlusOutlined />} onClick={() => { setCreating(section.id); setNewTitle('') }} />{groupMenu(section)}</td></tr>, ...(!view.collapsed.includes(section.id) ? section.tasks.map(task => <tr className={selectedId === task.id ? 'is-selected' : ''} key={JSON.stringify([section.id, task.id])} draggable={view.groupBy !== 'projectIds'} onDragStart={() => setDrag(task.id)} onDragEnd={() => setDrag(null)} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void drop(section.id, task) }}><td className="tw-task-name"><div className="tw-task-title-wrap"><Checkbox className="tw-row-selection" aria-label={`选择${task.title}`} checked={selection.includes(task.id)} onChange={event => setSelection(values => event.target.checked ? [...values, task.id] : values.filter(id => id !== task.id))} /><button className={`tw-check-circle ${task.done ? 'is-checked' : ''}`} aria-label={`${task.done ? '重开' : '完成'}${task.title}`} onClick={() => void toggleWorkspaceTask(task, snapshot)}>{task.done ? '✓' : ''}</button><Input className={`tw-inline-title ${task.done ? 'is-done' : ''}`} variant="borderless" aria-label={`编辑任务${task.title}`} defaultValue={task.title} key={task.title} prefix={task.parentId ? '↳' : task.milestone ? '◆' : undefined} onBlur={event => { if (event.target.value.trim() && event.target.value !== task.title) void taskSave(task, { title: event.target.value }) }} onPressEnter={event => event.currentTarget.blur()} /><Button className="tw-open-task" type="text" size="small" onClick={() => select(task.id)}>打开</Button></div></td>{visible.map(id => <td key={id}>{cell(task, id)}</td>)}</tr>) : []), <tr className="tw-create-row" key={`create-${section.id}`}><td>{inlineCreate(section.id)}</td><td colSpan={Math.max(1, visible.length)} /></tr>])}</tbody></table>{!sections.length ? <div className="tw-empty-task">{inlineCreate('')}<Empty description="暂无任务，在上方输入标题创建" /></div> : null}{view.groupBy === 'custom' ? <button className="tw-add-group" onClick={() => newGroup()}>＋ 新建分组</button> : null}</div>}
    </>}</>}
    <TaskWorkspaceDetail task={snapshot.tasks.find(task => task.id === selectedId) ?? null} snapshot={snapshot} onClose={() => select(undefined)} onSelect={select} onOpenProject={onOpenProject} />
    {createDialogGroup !== null ? <TaskCreateDialog projects={snapshot.projects} initialProjectIds={defaults.projectIds}
      workProject={work} initialWorkId={defaults.workId}
      onClose={() => setCreateDialogGroup(null)} onCreate={async (values, workId) => {
        const id = await saveNewTask(createDialogGroup, values, { workId })
        if (id) { setQuery(''); select(id) }
        return id
      }} /> : null}
    {fieldModal ? <TaskFieldModal key={fieldModal.field?.id ?? 'new'} open field={fieldModal.field} snapshot={snapshot} listId={list?.id} onClose={() => setFieldModal(null)} /> : null}
    <Modal zIndex={1200} title={groupEdit === 'new' ? '新建任务分组' : '重命名分组'} open={!!groupEdit}
      onCancel={() => setGroupEdit(null)} onOk={() => void saveGroup()} confirmLoading={savingGroup}
      okButtonProps={{ disabled: !groupTitle.trim() }}>
      <Input autoFocus value={groupTitle} onChange={event => setGroupTitle(event.target.value)}
        onPressEnter={event => { if (!event.nativeEvent.isComposing) void saveGroup() }} placeholder="分组名称" />
    </Modal>
  </>
  return embedded ? <div className="tw-workspace">{content}</div> : <div className="tw-standalone"><aside><TaskWorkspaceNavigation scope={scope} onChange={changeScope} /></aside><div className="tw-workspace">{content}</div></div>
}
