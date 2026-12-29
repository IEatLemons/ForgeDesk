import { ExportOutlined, LinkOutlined } from '@ant-design/icons'
import { Button, Dropdown, Space, Tag, Tooltip, Typography } from 'antd'
import type { ReactNode } from 'react'
import type { MonitorBinding, MonitorOverview } from '../../shared/project-monitor'
import { message } from './app-message'
import { getErrorMessage } from './error-messages'
import { rowCountLabel, rowSites, type ProjectRow } from './monitoring-project-rows'

async function visit(url: string): Promise<void> {
  try {
    await window.forgeDesk.openExternalUrl(url)
  } catch (error) {
    message.error(getErrorMessage(error, '无法打开项目地址'))
  }
}

export function MonitorProjectName({ row, targets, onEdit, children }: {
  row: ProjectRow
  targets: MonitorOverview[]
  onEdit: (binding: MonitorBinding) => void
  children: ReactNode
}): JSX.Element {
  const sites = rowSites(row, targets)
  const name = row.children
    ? <Space size={8}><Typography.Text strong>{row.name}</Typography.Text><Tag>{rowCountLabel(row)}</Tag></Space>
    : children
  if (!sites?.bindings.length) return <>{name}</>
  const { urls, bindings } = sites
  const editLabel = '设置访问域名'
  return <Space size={4} wrap>
    {name}
    <span onClick={event => event.stopPropagation()}>
      {urls.length ? <Space direction="vertical" size={0}>
        {urls.map(url => <Tooltip key={url} title={url}>
          <Button type="link" size="small" icon={<ExportOutlined />} aria-label={`访问 ${row.name} · ${url}`}
            onClick={() => void visit(url)} style={{ paddingInline: 4 }}>
            {urls.length === 1 ? '访问' : <span style={{ maxWidth: 178, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {url.replace(/^https?:\/\//, '').replace(/\/$/, '')}
            </span>}
          </Button>
        </Tooltip>)}
      </Space> : bindings.length === 1 ?
        <Tooltip title={editLabel}><Button type="text" size="small" icon={<LinkOutlined />}
          aria-label={editLabel} onClick={() => onEdit(bindings[0])} /></Tooltip>
        : <Dropdown trigger={['click']} menu={{ items: bindings.map(binding => ({
          key: binding.id, label: binding.environment + ' · ' + binding.composeProject, onClick: () => onEdit(binding)
        })) }}>
          <Button type="text" size="small" icon={<LinkOutlined />} title="选择部署并设置访问域名" aria-label={editLabel} />
        </Dropdown>}
    </span>
  </Space>
}
