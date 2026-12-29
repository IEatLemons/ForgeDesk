import { DownOutlined } from '@ant-design/icons'
import { Button, Dropdown, List, Modal, Typography } from 'antd'
import { useState, type ReactNode } from 'react'
import { message } from './app-message'
import type { Project, ProjectService, ProjectServiceDomain } from './data'
import { getErrorMessage } from './error-messages'
import { getServiceProviderLabel } from './service-monitor-view'

type ServiceContext = { project: Project; service: ProjectService }

export function UnbindServiceButton({ project, service, onUnbound, size, disabled }: ServiceContext & {
  onUnbound: (serviceId: string) => void
  size?: 'small'
  disabled?: boolean
}) {
  if (!project.id || project.id !== service.projectId) return null
  function confirm() {
    Modal.confirm({
      title: `从「${project.name}」解绑服务「${service.name}」？`,
      content: `解绑后，本项目将停止监控此服务的所有环境，无法再通过它发布。ForgeDesk 会保留平台连接、服务配置和历史记录，可在「运行配置 → 已解绑服务」中重新绑定。不会修改 ${getServiceProviderLabel(service.provider)} 上的服务或域名。`,
      okText: '解绑服务',
      cancelText: '取消',
      autoFocusButton: 'cancel',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await window.forgeDesk.unbindProjectService({ projectId: project.id, serviceId: service.id })
          onUnbound(service.id)
          message.success('已从当前项目解绑服务')
        } catch (error) {
          message.error(getErrorMessage(error))
        }
      }
    })
  }
  return <Button size={size} disabled={disabled} onClick={event => {
    event.stopPropagation()
    confirm()
  }}>解绑服务</Button>
}

export function DomainRemovalButton({ project, service, domain, onRemoved, onRemoveRemote, disabled }: ServiceContext & {
  domain: ProjectServiceDomain
  onRemoved: (next: ProjectService) => void
  onRemoveRemote?: () => void
  disabled: boolean
}) {
  if (!project.id || project.id !== service.projectId || service.id !== domain.serviceId) return null
  function confirmLocal() {
    Modal.confirm({
      title: `仅移除 ${domain.domain} 的本地配置？`,
      content: <div style={{ overflowWrap: 'anywhere' }}>
        <p>{project.name} · {service.name} · {domain.environmentName || '未关联环境'}</p>
        适用于已迁移的域名。ForgeDesk 会停止检查此域名，保留历史记录。同步时不会自动加回，可在「已移除域名」中恢复。无需平台凭据，不会更改云端绑定或 DNS。
      </div>,
      okText: '仅移除本地配置',
      cancelText: '取消',
      autoFocusButton: 'cancel',
      onOk: async () => {
        try {
          onRemoved(await window.forgeDesk.removeLocalServiceDomain({ projectId: project.id, serviceId: service.id, domainId: domain.id }))
          message.success('已移除本地域名配置，云端绑定未变更')
        } catch (error) {
          message.error(getErrorMessage(error))
        }
      }
    })
  }
  if (!onRemoveRemote) return <Button size="small" disabled={disabled} onClick={confirmLocal}>仅移除本地配置</Button>
  return <Dropdown disabled={disabled} trigger={['click']} menu={{ items: [
    { key: 'local', label: '仅移除本地配置', onClick: confirmLocal },
    { type: 'divider' },
    { key: 'remote', label: '从 Vercel 移除', danger: true, onClick: onRemoveRemote }
  ] }}>
    <Button size="small" aria-label={`移除 ${domain.domain}`}>移除 <DownOutlined /></Button>
  </Dropdown>
}

function RestoreList<T extends { id: string }>({ title, entries, describe, action, restore }: {
  title: string
  entries: T[]
  describe: (entry: T) => ReactNode
  action: string
  restore: (entry: T) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [working, setWorking] = useState<string>()
  async function run(entry: T) {
    setWorking(entry.id)
    try {
      await restore(entry)
      if (entries.length === 1) setOpen(false)
    } catch (error) {
      message.error(getErrorMessage(error))
    } finally {
      setWorking(undefined)
    }
  }
  if (!entries.length) return null
  return <>
    <Button onClick={() => setOpen(true)}>{title}（{entries.length}）</Button>
    <Modal open={open} title={title} onCancel={() => setOpen(false)} footer={null}>
      <List rowKey="id" dataSource={entries} renderItem={entry => (
        <List.Item extra={<Button size="small" loading={working === entry.id} disabled={!!working}
          onClick={() => void run(entry)}>{action}</Button>}>
          <div style={{ minWidth: 0, paddingRight: 12, overflowWrap: 'anywhere' }}>{describe(entry)}</div>
        </List.Item>
      )} />
    </Modal>
  </>
}

export function UnboundServices({ project, services, onBound }: {
  project: Project
  services: ProjectService[]
  onBound: (services: ProjectService[], serviceId: string) => void
}) {
  return <RestoreList title="已解绑服务" entries={services.filter(service => service.projectId === project.id)} action="重新绑定" describe={service => <>
    <Typography.Text strong>{service.name}</Typography.Text>
    <div>{[getServiceProviderLabel(service.provider), service.externalProjectId, service.externalServiceId].filter(Boolean).join(' · ')}</div>
  </>} restore={async service => {
    const bound = await window.forgeDesk.bindProjectService({ projectId: project.id, serviceId: service.id, repositoryId: service.repositoryId })
    onBound(bound, service.id)
    message.success(`已将服务重新绑定到「${project.name}」`)
  }} />
}

export function RemovedServiceDomains({ project, service, onRestored }: ServiceContext & {
  onRestored: (next: ProjectService) => void
}) {
  if (!project.id || project.id !== service.projectId) return null
  return <RestoreList title="已移除域名" entries={service.locallyRemovedDomains ?? []} action="恢复本地配置" describe={domain => <>
    <Typography.Text strong>{domain.domain}</Typography.Text>
    <div>{domain.environmentName || '未关联环境'}</div>
  </>} restore={async domain => {
    onRestored(await window.forgeDesk.restoreLocalServiceDomain({ projectId: project.id, serviceId: service.id, domainId: domain.id }))
    message.success('已恢复本地域名配置')
  }} />
}
