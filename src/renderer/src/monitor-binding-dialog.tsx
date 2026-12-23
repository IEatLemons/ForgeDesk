import { Alert, Button, Form, Input, Modal, Select, Space } from 'antd'
import { useState } from 'react'
import { getErrorMessage } from './error-messages'
import type { MonitorBinding, MonitorBindingInput } from '../../shared/project-monitor'

type ProjectOption = { id: string; name: string; archivedAt?: string | null }
type HostOption = { id: string; name: string }

export function MonitorBindingDialog({ binding, projects, hosts, initialProjectId, onClose, onSaved }: {
  binding?: MonitorBinding
  projects: ProjectOption[]
  hosts: HostOption[]
  initialProjectId?: string
  onClose: () => void
  onSaved: (binding: MonitorBinding) => void
}): JSX.Element {
  const [form] = Form.useForm<MonitorBindingInput>()
  const [working, setWorking] = useState<'check' | 'save' | null>(null)
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  const initialValues = binding ?? { projectId: initialProjectId, environment: '生产' }
  const projectOptions = projects.filter(project => !project.archivedAt || project.id === binding?.projectId)
    .map(project => ({ value: project.id, label: project.name }))
  const hostOptions = hosts.map(host => ({ value: host.id, label: host.name }))
  if (binding && !hosts.some(host => host.id === binding.hostId)) {
    hostOptions.push({ value: binding.hostId, label: '原连接已移除' })
  }

  async function submit(action: 'check' | 'save'): Promise<void> {
    let input: MonitorBindingInput
    try { input = await form.validateFields() } catch { return }
    setWorking(action)
    setError('')
    setPreview('')
    try {
      const api = window.forgeDesk.projectMonitor
      if (action === 'check') {
        const check = await api.check(input)
        setPreview(check.latest
          ? `读取成功 · 当前容器：${check.latest.containers.map(item => item.service).join('、') || '无'}`
          : '监控来源可用，正在等待采样记录。')
      } else {
        onSaved(binding ? await api.update({ ...input, id: binding.id }) : await api.save(input))
      }
    } catch (cause) {
      setError(getErrorMessage(cause, '监控绑定操作失败'))
    } finally {
      setWorking(null)
    }
  }

  return <Modal title={binding ? '编辑项目绑定' : '接入项目监控'} open onCancel={() => { if (!working) onClose() }}
    footer={<Space>
      <Button disabled={Boolean(working)} onClick={onClose}>取消</Button>
      <Button loading={working === 'check'} disabled={working === 'save'} onClick={() => void submit('check')}>测试读取</Button>
      <Button type="primary" loading={working === 'save'} disabled={working === 'check'} onClick={() => void submit('save')}>保存绑定</Button>
    </Space>}>
    <Form form={form} layout="vertical" disabled={Boolean(working)} initialValues={initialValues} onValuesChange={() => { setPreview(''); setError('') }}>
      <Form.Item label="ForgeDesk 项目" name="projectId" rules={[{ required: true }]}><Select placeholder="选择已有项目" options={projectOptions} /></Form.Item>
      <Form.Item label="部署环境" name="environment" rules={[{ required: true, whitespace: true }]}><Input maxLength={64} /></Form.Item>
      <Form.Item label="SSH 主机" name="hostId" rules={[{ required: true }]}><Select placeholder="选择 ForgeDesk 的 SSH 连接" options={hostOptions} /></Form.Item>
      <Form.Item label="Compose 项目" name="composeProject" rules={[{ required: true }, { pattern: /^[a-z0-9][a-z0-9_-]{0,62}$/, message: '请输入有效的 Compose 项目标识' }]}>
        <Input placeholder="例如 macmini-data" />
      </Form.Item>
    </Form>
    {preview ? <Alert showIcon type="success" message={preview} /> : null}
    {error ? <Alert showIcon type="error" message={error} /> : null}
  </Modal>
}
