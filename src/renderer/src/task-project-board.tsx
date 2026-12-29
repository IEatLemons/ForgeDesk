import type { ReactNode } from 'react'
import { Checkbox, Dropdown, Empty } from 'antd'
import { DownOutlined, FolderOutlined, StarFilled } from '@ant-design/icons'
import type { TaskWorkspaceSnapshot, WorkspaceTask } from '../../shared/task-workspace'
import { taskOverdue } from '../../shared/task-workspace'
import type { TaskSection } from './task-workspace-gantt'
import { TaskDateControl, TaskPersonBadge, priorityLabels, taskSave, previewText } from './task-workspace-controls'
import { toggleWorkspaceTask } from './task-workspace-detail'
import { matchesTaskPeriod, workProjectField } from './task-project-view'

type Props = {
  snapshot: TaskWorkspaceSnapshot
  sections: TaskSection[]
  groupBy: string
  visible: string[]
  fieldOptions: { value: string; label: string }[]
  cell: (task: WorkspaceTask, id: string) => ReactNode
  groupMenu: (section: TaskSection) => ReactNode
  inlineCreate: (groupId: string, board: boolean) => ReactNode
  select: (id: string) => void
  newGroup: () => void
  setDrag: (id: string | null) => void
  drop: (groupId: string, before?: WorkspaceTask) => Promise<void>
  onFilter: (value: string) => void
}

function CardPriority({ task }: { task: WorkspaceTask }) {
  return <Dropdown trigger={['click']} menu={{
    selectedKeys: [task.priority],
    items: (['high', 'medium', 'low'] as const).map(key => ({ key, label: priorityLabels[key] + '优先级' })),
    onClick: ({ key }) => void taskSave(task, { priority: key as WorkspaceTask['priority'] })
  }}>
    <button className={'tw-plain tw-card-priority is-' + task.priority} aria-label={task.title + '优先级'}>
      {priorityLabels[task.priority]}优先级 <DownOutlined />
    </button>
  </Dropdown>
}

export function TaskProjectBoard({ snapshot, sections, groupBy, visible, fieldOptions, cell, groupMenu, inlineCreate, select, newGroup, setDrag, drop, onFilter }: Props) {
  const field = snapshot.fields.find(item => item.id === groupBy)
  const work = workProjectField(snapshot.fields)
  const byWork = groupBy === work?.id
  const linked = groupBy === 'projectIds'
  const extra = visible.filter(id => id !== groupBy && !['priority', 'ownerId', 'startDate', 'dueDate', 'projectIds'].includes(id))
  const parents = new Map(snapshot.tasks.map(item => [item.id, item.title]))
  const names = new Map(snapshot.projects.map(item => [item.id, item.name]))
  return <div className="tw-board tw-project-board">
    {sections.map(section => {
      const option = field?.options.find(item => item.id === section.id)
      const filter = section.id && (byWork ? 'work:' + section.id : linked ? 'project:' + section.id : '')
      const ids = new Set(section.tasks.map(task => task.id))
      const parentIds = new Set(section.tasks.map(task => task.parentId).filter(Boolean))
      return <section className={section.tasks.length >= 3 ? "tw-board-column has-many" : "tw-board-column"} key={section.id} onDragOver={event => event.preventDefault()}
        onDrop={event => { event.preventDefault(); void drop(section.id) }}>
        <header>
          {byWork || linked ? <FolderOutlined style={{ color: option?.color || 'var(--tw-blue)' }} /> : null}
          {filter ? <button className="tw-plain tw-section-focus" title={'筛选或取消筛选' + section.title} onClick={() => onFilter(filter)}>{section.title}</button> : <strong>{section.title}</strong>}
          <span className="tw-section-count">{section.tasks.length}</span>
          {groupMenu(section)}
        </header>
        {section.tasks.map(task => {
          const isParent = parentIds.has(task.id)
          const child = task.parentId && ids.has(task.parentId)
          const workLabel = work?.options.find(item => item.id === task.values[work.id])?.label
          const projects = linked || !visible.includes('projectIds') ? [] : task.projectIds.map(id => names.get(id)).filter(Boolean)
          const context = [...new Set([
            ...(!byWork && work && workLabel && workLabel !== section.title && !visible.includes(work.id) ? [workLabel] : []),
            ...projects.filter(name => name !== section.title),
            ...(task.parentId && !child ? [parents.get(task.parentId)] : [])
          ].filter(Boolean))].join(' · ')
          const note = !isParent && previewText(task.description)
          const overdue = taskOverdue(task)
          const today = matchesTaskPeriod(task, 'today')
          return <article className={'tw-task-card' + (child ? ' is-child' : '') + (isParent ? ' is-parent' : '')}
            key={task.id} draggable={!linked} onDragStart={() => setDrag(task.id)} onDragEnd={() => setDrag(null)}
            onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); event.stopPropagation(); void drop(section.id, task) }}>
            <div>
              <Checkbox aria-label={(task.done ? '重开' : '完成') + task.title} checked={task.done} onChange={() => void toggleWorkspaceTask(task, snapshot)} />
              <button className={'tw-plain' + (task.done ? ' is-done' : '')} onClick={() => select(task.id)}>
                {task.milestone ? '◆ ' : ''}{task.title}
              </button>
              {task.starred && !visible.includes('starred') && <StarFilled className="tw-card-star" />}
            </div>
            {context && <div className="tw-card-context" title={context}>{context}</div>}
            {note && <button className="tw-plain tw-card-note" title={note} onClick={() => select(task.id)}>{note}</button>}
            <div className="tw-card-meta">
              <span className={overdue ? 'is-overdue' : today && !task.done ? 'is-today' : ''}>
                {overdue && '逾期'}
                <TaskDateControl task={task} compact={task.startDate && task.startDate === task.dueDate ? 'checkpoint' : undefined}
                  onChange={patch => void taskSave(task, patch)} />
              </span>
              {visible.includes('ownerId') && task.ownerId !== snapshot.selfId && <TaskPersonBadge id={task.ownerId} snapshot={snapshot} />}
              {visible.includes('priority') && groupBy !== 'priority' && <CardPriority task={task} />}
            </div>
            {extra.map(id => <div className="tw-card-field" key={id}><span>{fieldOptions.find(field => field.value === id)?.label}</span>{cell(task, id)}</div>)}
          </article>
        })}
        {inlineCreate(section.id, true)}
      </section>
    })}
    {!sections.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前条件下没有任务" />}
    {groupBy === 'custom' && <button className="tw-add-group" onClick={newGroup}>＋ 新建分组</button>}
  </div>
}
