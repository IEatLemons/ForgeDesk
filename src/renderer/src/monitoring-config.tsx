import { Alert, Button, Card, Form, Modal, Popconfirm, Space, Table, Tag, Tooltip, Typography } from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { useEffect, useState } from 'react'
import { message } from './app-message'
import { getErrorMessage } from './error-messages'
import { MonitorBindingActions } from './monitor-binding-actions'
import { MonitorBindingDialog } from './monitor-binding-dialog'
import { defaultRemoteGroupId, remoteHostValues, TerminalRemoteHostFields } from './terminal-remote-host-fields'
import type { MonitorBinding, MonitorOverview } from '../../shared/project-monitor'

type ProjectOption = { id: string; name: string; archivedAt?: string | null }

export function MonitoringConfig({ projects }: { projects: ProjectOption[] }): JSX.Element {
  const [hosts, setHosts] = useState<TerminalRemoteHostRecord[]>([])
  const [groups, setGroups] = useState<TerminalRemoteGroupRecord[]>([])
  const [keys, setKeys] = useState<SshPrivateKeyRecord[]>([])
  const [targets, setTargets] = useState<MonitorOverview[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hostEditor, setHostEditor] = useState<{ host?: TerminalRemoteHostRecord }>()
  const [bindingEditor, setBindingEditor] = useState<{ binding?: MonitorBinding }>()
  const [form] = Form.useForm<TerminalRemoteHostInput>()
  const [saving, setSaving] = useState(false)
  const [hostError, setHostError] = useState('')
  const [testing, setTesting] = useState<string>()
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; detail: string } | undefined>>({})

  async function load(): Promise<void> {
    setLoading(true)
    setError('')
    try {
      const [list, partitions, bindings, status] = await Promise.all([
        window.forgeDesk.listTerminalRemoteHosts(), window.forgeDesk.listTerminalRemoteGroups(),
        window.forgeDesk.projectMonitor.list(), window.forgeDesk.getGitSetupStatus().catch(() => null)
      ])
      setHosts(list)
      setGroups(partitions)
      setTargets(bindings)
      setKeys(status?.sshPrivateKeys ?? [])
    } catch (cause) {
      setError(getErrorMessage(cause, '读取监控配置失败'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  function editHost(host?: TerminalRemoteHostRecord): void {
    setHostEditor({ host })
    setHostError('')
    form.resetFields()
    form.setFieldsValue(remoteHostValues(host, groups.find(group => group.id === defaultRemoteGroupId)?.id ?? groups[0]?.id))
  }

  async function saveHost(): Promise<void> {
    let values: TerminalRemoteHostInput
    try { values = await form.validateFields() } catch { return }
    setSaving(true)
    setHostError('')
    try {
      const updating = hostEditor?.host?.id
      await window.forgeDesk.saveTerminalRemoteHost({ ...values, id: updating, port: values.port ?? 22 })
      if (updating) setTestResults(results => ({ ...results, [updating]: undefined }))
      message.success(updating ? '服务器连接已更新' : '服务器连接已创建')
      setHostEditor(undefined)
      await load()
    } catch (cause) {
      setHostError(getErrorMessage(cause, '保存服务器连接失败'))
    } finally {
      setSaving(false)
    }
  }

  async function deleteHost(host: TerminalRemoteHostRecord): Promise<void> {
    try {
      const list = await window.forgeDesk.deleteTerminalRemoteHost(host.id)
      setHosts(list)
      message.success('服务器连接已删除')
    } catch (cause) {
      message.error(getErrorMessage(cause, '删除服务器连接失败'))
    }
  }

  async function testHost(host: TerminalRemoteHostRecord): Promise<void> {
    setTesting(host.id)
    setTestResults(results => ({ ...results, [host.id]: undefined }))
    try {
      const result = await window.forgeDesk.projectMonitor.server({ hostId: host.id, refresh: true })
      if (result.error || !result.sample) throw new Error(result.error ?? '服务器未返回采样')
      const detail = `监控读取成功 · ${result.sample.hostname}`
      setTestResults(results => ({ ...results, [host.id]: { ok: true, detail } }))
      message.success(detail)
    } catch (cause) {
      const detail = getErrorMessage(cause, '测试服务器监控失败')
      setTestResults(results => ({ ...results, [host.id]: { ok: false, detail } }))
      message.error(detail)
    } finally {
      setTesting(undefined)
    }
  }

  return <Space direction="vertical" size={16} style={{ width: '100%' }}>
    <div className="workspace-page-heading">
      <Typography.Title level={2}>配置</Typography.Title>
      <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
    </div>
    {error ? <Alert showIcon type="error" message={error} /> : null}
    <Card size="small" title="服务器连接" extra={<Button type="primary" size="small" icon={<PlusOutlined />} disabled={!groups.length}
      onClick={() => editHost()}>添加连接</Button>}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 10 }}>这些 SSH 连接与 ForgeDesk 的远程终端共用。</Typography.Paragraph>
      <Table<TerminalRemoteHostRecord> size="small" rowKey="id" loading={loading} dataSource={hosts}
        locale={{ emptyText: '暂无服务器连接' }} pagination={{ pageSize: 8, hideOnSinglePage: true }} scroll={{ x: 650 }}
        columns={[
          { title: '名称', dataIndex: 'name', render: (name: string, row) => {
            const result = testResults[row.id]
            return <Space wrap>{name}{result ? <Tooltip title={result.detail}>
              <Tag color={result.ok ? 'success' : 'warning'}>{result.ok ? '监控读取成功' : '监控读取失败'}</Tag>
            </Tooltip> : null}</Space>
          } },
          { title: 'SSH 地址', render: (_, row) => <Typography.Text code>
            {row.username ? row.username + '@' : ''}{row.host.includes(':') && !row.host.startsWith('[') ? '[' + row.host + ']' : row.host}:{row.port}
          </Typography.Text> },
          { title: '项目绑定', render: (_, row) => {
            const count = targets.filter(target => target.binding.hostId === row.id).length
            return count ? <Tag>{count} 个部署</Tag> : '—'
          } },
          { title: '操作', render: (_, row) => {
            const inUse = targets.some(target => target.binding.hostId === row.id)
            return <Space size={2} wrap>
              <Button size="small" type="link" loading={testing === row.id} disabled={Boolean(testing && testing !== row.id)} onClick={() => void testHost(row)}>测试监控</Button>
              <Button size="small" type="link" onClick={() => editHost(row)}>编辑连接</Button>
              <Popconfirm title="删除此 SSH 连接？" description="远程终端和监控会同步移除此连接。"
                okText="删除连接" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => deleteHost(row)}>
                <Button size="small" type="link" danger disabled={inUse} title={inUse ? '请先迁移或解除关联的项目绑定' : undefined}>删除连接</Button>
              </Popconfirm>
            </Space>
          } }
        ]} />
    </Card>
    <Card size="small" title="项目绑定" extra={<Button type="primary" size="small" icon={<PlusOutlined />} disabled={!hosts.length}
      onClick={() => setBindingEditor({})}>接入项目</Button>}>
      <Table<MonitorOverview> size="small" rowKey={row => row.binding.id} loading={loading} dataSource={targets}
        locale={{ emptyText: '暂无项目绑定' }} pagination={{ pageSize: 8, hideOnSinglePage: true }} scroll={{ x: 800 }}
        columns={[
          { title: '项目', render: (_, { binding }) => projects.find(project => project.id === binding.projectId)?.name ?? binding.composeProject },
          { title: '环境', render: (_, { binding }) => binding.environment },
          { title: '服务器', render: (_, { binding }) => hosts.find(host => host.id === binding.hostId)?.name ?? '连接已移除' },
          { title: 'Compose 项目', render: (_, { binding }) => <Typography.Text code>{binding.composeProject}</Typography.Text> },
          { title: '分组', render: (_, { binding }) => <Button type="link" size="small"
            style={{ paddingInline: 0 }} onClick={() => setBindingEditor({ binding })}>
            {binding.groupName == null ? '自动分组' : binding.groupName || '独立显示'}
          </Button> },
          { title: '操作', render: (_, { binding }) => <MonitorBindingActions id={binding.id}
            onEdit={() => setBindingEditor({ binding })} onUnbound={load} /> }
        ]} />
    </Card>
    <Modal title={hostEditor?.host ? '编辑服务器连接' : '添加服务器连接'} open={Boolean(hostEditor)}
      width={560} className="terminal-remote-modal" okText="保存连接" cancelText="取消"
      confirmLoading={saving} onOk={() => void saveHost()} onCancel={() => { if (!saving) setHostEditor(undefined) }} forceRender>
      <Form form={form} layout="vertical" disabled={saving} onValuesChange={() => setHostError('')}>
        <TerminalRemoteHostFields groups={groups} privateKeys={keys} host={hostEditor?.host} />
      </Form>
      {hostError ? <Alert type="error" showIcon message={hostError} /> : null}
    </Modal>
    {bindingEditor ? <MonitorBindingDialog binding={bindingEditor.binding} projects={projects} hosts={hosts}
      onClose={() => setBindingEditor(undefined)} onSaved={() => {
        setBindingEditor(undefined)
        message.success(bindingEditor.binding ? '项目绑定已更新' : '项目已接入')
        void load()
      }} /> : null}
  </Space>
}
