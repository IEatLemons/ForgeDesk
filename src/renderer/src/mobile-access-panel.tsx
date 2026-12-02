import { useEffect, useState } from 'react'
import { Alert, Button, Card, Form, Input, List, Popconfirm, Space, Spin, Switch, Tag, Typography } from 'antd'
import type { MobileAccessState } from '../../shared/mobile-access'

const connectionLabels: Record<MobileAccessState['connection'], string> = {
  disabled: '未启用',
  waiting: '等待桌面窗口',
  connecting: '正在连接',
  online: '中转已连接',
  disconnected: '连接中断，正在重试'
}

type SettingsFields = { enabled: boolean; relayUrl: string; secret: string }

export function MobileAccessPanel() {
  const [form] = Form.useForm<SettingsFields>()
  const [state, setState] = useState<MobileAccessState>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loaded = state !== undefined

  useEffect(() => {
    if (busy) return
    let active = true
    const update = async () => {
      try {
        const current = await window.forgeDesk.getMobileAccess()
        if (!active) return
        setState(current)
        if (!loaded) form.setFieldsValue({ enabled: current.enabled, relayUrl: current.relayUrl, secret: '' })
      } catch {
        if (active && !loaded) setError('无法读取手机访问设置')
      }
    }
    void update()
    const interval = setInterval(() => void update(), 1_500)
    return () => { active = false; clearInterval(interval) }
  }, [busy, form, loaded])

  async function run(operation: () => Promise<MobileAccessState>, saved = false) {
    setBusy(true)
    setError('')
    try {
      const result = await operation()
      setState(result)
      if (saved) form.setFieldsValue({ enabled: result.enabled, relayUrl: result.relayUrl, secret: '' })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    <Typography.Title level={3}>手机访问</Typography.Title>
    <Typography.Text type="secondary">使用手机 App 查看和编辑这台电脑上的项目和任务。保持 ForgeDesk 窗口打开即可访问。</Typography.Text>
    {error && <Alert type="error" showIcon message={error} />}
    {!state ? !error && <Spin /> : <>
      <Card title="中转服务器" extra={<Tag color={state.connection === 'online' ? 'green' : undefined}>{connectionLabels[state.connection]}</Tag>}>
        <Form form={form} layout="vertical" disabled={busy} onFinish={values => void run(() => window.forgeDesk.saveMobileAccess(values), true)}>
          <Form.Item name="enabled" label="启用手机访问" valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="relayUrl" label="中转地址" extra="更换地址后需要重新配对设备。"><Input placeholder="https://relay.example.com" /></Form.Item>
          <Form.Item name="secret" label="连接密钥"><Input.Password autoComplete="off" placeholder={state.hasSecret ? '已配置，留空保留' : '服务器生成的 64 位十六进制密钥'} /></Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>保存设置</Button>
        </Form>
      </Card>
      <Card title="配对手机" extra={<Button disabled={state.connection !== 'online' || Boolean(state.pending) || busy}
        onClick={() => void run(() => window.forgeDesk.createMobileInvitation())}>生成二维码</Button>}>
        {state.pending ? <Space direction="vertical">
          <Typography.Text>{state.pending.name} 请求访问项目和任务。</Typography.Text>
          <Space>
            <Button type="primary" disabled={busy} onClick={() => void run(() => window.forgeDesk.resolveMobilePairing({ id: state.pending!.id, accept: true }))}>允许</Button>
            <Button disabled={busy} onClick={() => void run(() => window.forgeDesk.resolveMobilePairing({ id: state.pending!.id, accept: false }))}>拒绝</Button>
          </Space>
        </Space> : state.invitation ? <Space direction="vertical">
          <img src={state.invitation.qr} width={240} height={240} alt="ForgeDesk 配对二维码" />
          <Typography.Text type="secondary">用 ForgeDesk 手机 App 扫码，有效期至 {new Date(state.invitation.expiresAt).toLocaleTimeString()}。</Typography.Text>
        </Space> : <Typography.Text type="secondary">生成一次性二维码，在手机 App 内扫码后回来确认。</Typography.Text>}
      </Card>
      <Card title="已配对设备">
        <List dataSource={state.devices} rowKey="id" locale={{ emptyText: '暂无已配对设备' }}
          renderItem={device => <List.Item actions={[<Popconfirm key="revoke" title="撤销此设备的访问权限？" okText="撤销" cancelText="取消"
            onConfirm={() => run(() => window.forgeDesk.revokeMobileDevice(device.id))}>
            <Button type="link" danger disabled={busy}>撤销</Button>
          </Popconfirm>]}>
            <List.Item.Meta title={device.name} description={new Date(device.pairedAt).toLocaleString()} />
          </List.Item>} />
      </Card>
    </>}
  </Space>
}
