import { Form, Input, InputNumber, Select } from 'antd'

export const defaultRemoteGroupId = 'remote-group-default'

export function remoteHostValues(host?: TerminalRemoteHostRecord, groupId = defaultRemoteGroupId): TerminalRemoteHostInput {
  return {
    groupId: host?.groupId ?? groupId,
    name: host?.name ?? '',
    host: host?.host ?? '',
    username: host?.username ?? '',
    port: host?.port ?? 22,
    identityFile: host?.identityFile ?? '',
    notes: host?.notes ?? ''
  }
}

export function TerminalRemoteHostFields({ groups, privateKeys, host }: {
  groups: TerminalRemoteGroupRecord[]
  privateKeys: SshPrivateKeyRecord[]
  host?: TerminalRemoteHostRecord | null
}): JSX.Element {
  const options = privateKeys.map(key => ({ label: key.fileName + (key.hasPassphrase ? ' · 有密码' : ''), value: key.path }))
  const identity = host?.identityFile
  if (identity && !options.some(item => item.value === identity)) {
    options.unshift({ label: identity.split(/[\\/]/).filter(Boolean).pop() ?? identity, value: identity })
  }
  return <>
    <Form.Item name="name" label="名称" rules={[{ required: true, whitespace: true, message: '请输入连接名称' }]}>
      <Input placeholder="例如 ucard · ubuntu" />
    </Form.Item>
    <Form.Item name="groupId" label="分组" rules={[{ required: true, message: '请选择分组' }]}>
      <Select popupClassName="terminal-remote-select-popup" options={groups.map(group => ({ label: group.name, value: group.id }))} />
    </Form.Item>
    <div className="terminal-remote-endpoint-grid">
      <Form.Item name="username" label="用户"><Input placeholder="deploy" /></Form.Item>
      <Form.Item name="host" label="Host" rules={[{ required: true, whitespace: true, message: '请输入 Host' }]}>
        <Input placeholder="example.com" />
      </Form.Item>
      <Form.Item name="port" label="端口" rules={[{ type: 'number', min: 1, max: 65535, message: '端口范围 1–65535' }]}>
        <InputNumber min={1} max={65535} precision={0} />
      </Form.Item>
    </div>
    <Form.Item name="identityFile" label="私钥">
      <Select allowClear showSearch optionFilterProp="label" options={options}
        popupClassName="terminal-remote-select-popup" placeholder={options.length ? '选择已有私钥' : '未检测到本机私钥'} />
    </Form.Item>
    <Form.Item name="notes" label="备注"><Input.TextArea rows={2} placeholder="用途、环境或跳板说明" /></Form.Item>
  </>
}
