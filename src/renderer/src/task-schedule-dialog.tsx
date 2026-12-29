import { useMemo, useState } from 'react'
import { Alert, Button, DatePicker, Modal, Select } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import dayjs from 'dayjs'
import type { TaskWorkspaceSnapshot, WorkspaceTask } from '../../shared/task-workspace'
import { workProjectField } from './task-project-view'
import { buildTaskSchedule } from './task-schedule'
import './task-schedule-dialog.css'

type Props = {
  snapshot: TaskWorkspaceSnapshot
  tasks: WorkspaceTask[]
  onClose: () => void
  onApply: (changes: ReturnType<typeof buildTaskSchedule>['changes']) => Promise<boolean>
}

const capacities = [1, 2, 3, 4, 5].map(value => ({ value, label: `${value} 项` }))

function dayLabel(value: string) {
  const day = dayjs(value)
  const format = day.year() === dayjs().year() ? 'M月D日' : 'YYYY年M月D日'
  return `${day.format(format)} 周${'日一二三四五六'[day.day()]}`
}

export function TaskScheduleDialog({ snapshot, tasks, onClose, onApply }: Props) {
  const today = dayjs().format('YYYY-MM-DD')
  const [startDay, setStartDay] = useState(today)
  const [dailyLimit, setDailyLimit] = useState(2)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // Changes outside the filter can consume a slot or affect a prerequisite.
  // Background refreshes with identical versions do not invalidate the review.
  const revision = JSON.stringify([today, snapshot.tasks.map(task => [task.id, task.rowVersion]), tasks.map(task => task.id)])
  const [reviewed, setReviewed] = useState(revision)
  const stale = reviewed !== revision
  const { changes, skipped } = useMemo(() => buildTaskSchedule(
    snapshot.tasks, tasks.filter(task => !task.done), { startDay, dailyLimit }
  ), [snapshot.tasks, tasks, startDay, dailyLimit, today])
  const actions = changes.filter(change => !change.summary).sort((a, b) => a.startDate.localeCompare(b.startDate))
  const parents = changes.filter(change => change.summary)
  const work = workProjectField(snapshot.fields)
  const names = new Map(snapshot.projects.map(item => [item.id, item.name]))

  async function apply() {
    if (saving || stale || !changes.length) return
    setSaving(true)
    setError('')
    try {
      if (await onApply(changes)) onClose()
      else setError('未能保存排期，请核对任务后重试。')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally { setSaving(false) }
  }

  return <Modal open centered width={660} zIndex={1200} title="智能排期" onCancel={onClose} onOk={apply}
    confirmLoading={saving} keyboard={!saving} closable={!saving} maskClosable={false}
    cancelText="取消" cancelButtonProps={{ disabled: saving }} okText={changes.length ? `应用排期（${changes.length}）` : '应用排期'}
    okButtonProps={{ disabled: stale || !changes.length }}>
    <div className="tw-schedule">
      <div className="tw-schedule-settings">
        <label>起始日期
          <DatePicker aria-label="起始日期" value={dayjs(startDay)} disabled={saving} allowClear={false}
            locale={zhCN.DatePicker} disabledDate={day => day.isBefore(dayjs(), 'day')}
            onChange={day => setStartDay(day.format('YYYY-MM-DD'))} />
        </label>
        <label>每人每天最多
          <Select aria-label="每人每天最多" options={capacities} value={dailyLimit} disabled={saving} onChange={setDailyLimit} />
        </label>
      </div>
      <p>按优先级和前置任务安排跟进日，保留已有日期，跳过周末和 1 月 1 日。</p>
      {stale && !saving && <Alert type="warning" message="任务或日期已变化，请核对更新后的预览。"
        action={<Button size="small" onClick={() => { setReviewed(revision); setError('') }}>已核对</Button>} />}
      {error && !stale && <Alert type="error" message={error} />}
      {actions.length > 0 && <section aria-label="计划安排">
        <h4>推进计划 · {actions.length} 项</h4>
        {actions.map(({ task, startDate }) => {
          const context = work?.options.find(item => item.id === task.values[work.id])?.label
            ?? task.projectIds.map(id => names.get(id)).filter(Boolean).join('、')
          return <div key={task.id} className="tw-schedule-row">
            <time dateTime={startDate}>{dayLabel(startDate)}</time>
            <span>{task.title}{context && <small>{context}</small>}</span>
          </div>
        })}
      </section>}
      {parents.length > 0 && <section aria-label="父任务日期">
        <h4>父任务 · 汇总子任务日期，不占每日名额</h4>
        {parents.map(({ task, startDate, dueDate }) => <div key={task.id} className="tw-schedule-row">
          <span>{dayLabel(startDate)}{dueDate !== startDate && <> 至 <span className="tw-schedule-end">{dayLabel(dueDate)}</span></>}</span>
          <span>{task.title}</span>
        </div>)}
      </section>}
      {!changes.length && <p role="status">当前范围内没有需要补排日期的任务。</p>}
      {skipped.length > 0 && <details open={!changes.length}>
        <summary>保持原样 · {skipped.length} 项</summary>
        {skipped.map(({ task, reason }) => <div key={task.id} className="tw-schedule-row">
          <span>{reason}</span><span>{task.title}</span>
        </div>)}
      </details>}
    </div>
  </Modal>
}
