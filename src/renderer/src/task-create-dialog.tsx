import { useId, useState } from 'react'
import { Form, Input, Modal, Select } from 'antd'
import type { TaskField, TaskProject, WorkspaceTask } from '../../shared/task-workspace'

export type TaskCreateValues = Pick<WorkspaceTask, 'title' | 'description' | 'projectIds' | 'dependencyIds'>

type Props = {
  projects: TaskProject[]
  initialProjectIds?: string[]
  workProject?: TaskField
  initialWorkId?: string
  initialTitle?: string
  initialDescription?: string
  requiredProjectId?: string
  predecessors?: WorkspaceTask[]
  dialogTitle?: string
  onClose: () => void
  onCreate: (values: TaskCreateValues, workId?: string) => Promise<string | null>
}

export function TaskCreateDialog({
  projects, initialProjectIds = [], workProject, initialWorkId, initialTitle = '', initialDescription = '', requiredProjectId, predecessors, dialogTitle = '新建任务', onClose, onCreate
}: Props) {
  const fieldId = useId()
  const [title, setTitle] = useState(initialTitle)
  const [description, setDescription] = useState(initialDescription)
  const [projectIds, setProjectIds] = useState(requiredProjectId ? [requiredProjectId] : initialProjectIds)
  const [workId, setWorkId] = useState(initialWorkId)
  const [dependencyIds, setDependencyIds] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  async function submit() {
    if (!title.trim() || saving) return
    const text = document.createElement('p')
    text.textContent = description.trim()
    const html = description.trim() ? `<p>${text.innerHTML.replace(/\r?\n/g, '<br>')}</p>` : ''
    setSaving(true)
    try {
      if (await onCreate({ title: title.trim(), description: html, projectIds, dependencyIds }, workId)) onClose()
    } finally {
      setSaving(false)
    }
  }

  return <Modal
    centered open zIndex={1200} title={dialogTitle} okText="创建任务"
    confirmLoading={saving} cancelButtonProps={{ disabled: saving }} closable={!saving} keyboard={!saving}
    maskClosable={false} onCancel={onClose}
    okButtonProps={{ disabled: !title.trim(), htmlType: 'submit', form: fieldId }}
  >
    <Form id={fieldId} layout="vertical" onFinish={() => void submit()} disabled={saving}>
      <Form.Item label="任务标题" htmlFor={`${fieldId}-title`} required>
        <Input id={`${fieldId}-title`} autoFocus value={title} onChange={event => setTitle(event.target.value)} />
      </Form.Item>
      {workProject && <Form.Item label={workProject.title} htmlFor={`${fieldId}-work`}>
        <Select id={`${fieldId}-work`} allowClear showSearch optionFilterProp="label" placeholder="选择工作项目"
          value={workId} onChange={setWorkId} options={workProject.options.map(item => ({ value: item.id, label: item.label }))} />
      </Form.Item>}
      <Form.Item label="关联项目" htmlFor={`${fieldId}-projects`}>
        <Select
          id={`${fieldId}-projects`} mode="multiple" placeholder="搜索或选择项目" optionFilterProp="label"
          value={projectIds}
          onChange={ids => setProjectIds(requiredProjectId ? [requiredProjectId, ...ids.filter(id => id !== requiredProjectId)] : ids)}
          options={projects.map(project => ({
            value: project.id,
            label: project.archivedAt ? `${project.name}（已归档）` : project.name,
            disabled: project.id === requiredProjectId
          }))}
        />
      </Form.Item>
      <Form.Item label="任务描述" htmlFor={`${fieldId}-description`}>
        <Input.TextArea
          id={`${fieldId}-description`} autoSize={{ minRows: 3, maxRows: 6 }}
          value={description} onChange={event => setDescription(event.target.value)}
        />
      </Form.Item>
      {predecessors?.length ? <Form.Item label="前置任务" htmlFor={`${fieldId}-predecessors`}>
        <Select
          id={`${fieldId}-predecessors`} mode="multiple" placeholder="选择需要先完成的子任务" optionFilterProp="label"
          value={dependencyIds} onChange={setDependencyIds}
          options={predecessors.map(task => ({ value: task.id, label: task.title }))}
        />
      </Form.Item> : null}
    </Form>
  </Modal>
}
