import { Button, Popconfirm, Space } from 'antd'
import { useState } from 'react'
import { message } from './app-message'
import { getErrorMessage } from './error-messages'

export function MonitorBindingActions({ id, onEdit, onUnbound }: {
  id: string
  onEdit: () => void
  onUnbound: () => void | Promise<void>
}): JSX.Element {
  const [pending, setPending] = useState(false)
  async function unbind(): Promise<void> {
    setPending(true)
    try {
      await window.forgeDesk.projectMonitor.unbind(id)
      message.success('已解除项目绑定')
      await onUnbound()
    } catch (error) {
      message.error(getErrorMessage(error, '解除绑定失败'))
    } finally {
      setPending(false)
    }
  }

  return <Space size={2} wrap>
    <Button type="link" size="small" onClick={onEdit} disabled={pending}>编辑绑定</Button>
    <Popconfirm title="解除项目绑定？" description="项目采集和服务器历史记录会继续保留。"
      okText="解除绑定" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={unbind}>
      <Button type="link" danger size="small" loading={pending}>解除绑定</Button>
    </Popconfirm>
  </Space>
}
