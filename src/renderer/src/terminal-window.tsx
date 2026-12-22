import { ImportOutlined } from '@ant-design/icons'
import { Button, Drawer, Space, Typography } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { TerminalOpenRequest } from '../../shared/terminal-window'
import type { ResolvedTheme } from './app-theme'
import { TerminalWorkspace } from './terminal-panel'
import { TerminalRemoteShortcuts } from './terminal-remote-shortcuts'
import './terminal-window.css'

export function DetachedTerminal({ resolvedTheme }: { resolvedTheme: ResolvedTheme }): JSX.Element {
  const [query] = useState(() => new URLSearchParams(window.location.search))
  const [drawer, setDrawer] = useState(false)
  const [queue, setQueue] = useState<TerminalOpenRequest[]>([])
  const [projectId, setProjectId] = useState(query.get('terminalProject') ?? undefined)
  const serial = useRef(0)
  // Several IPC requests may arrive in the same render when the window first becomes ready.
  const complete = useCallback((request: TerminalOpenRequest) => {
    setProjectId(request.projectId)
    setQueue(items => items[0] === request ? items.slice(1) : items)
  }, [])
  const open = useCallback((next: TerminalOpenRequest) => {
    setDrawer(false)
    const request = { ...next, requestId: ++serial.current }
    setQueue(items => [...items, request])
  }, [])
  useEffect(() => {
    document.title = 'ForgeDesk · 终端'
    return window.forgeDesk?.onTerminalWindowRequest(open)
  }, [open])
  const reportSession = useCallback((id: string | null) => {
    window.forgeDesk?.updateTerminalSelection({ sessionId: id ?? undefined, projectId })
  }, [projectId])

  return (
    <main className="detached-terminal">
      <div className="workspace-terminal-heading">
        <Typography.Text strong>ForgeDesk · 终端</Typography.Text>
        <Space>
          <Button size="small" onClick={() => setDrawer(true)}>远程连接</Button>
          <Button size="small" icon={<ImportOutlined />} onClick={() => window.close()}>收回主窗口</Button>
        </Space>
      </div>
      <TerminalWorkspace
        autoOpen={false}
        defaultTitle="ForgeDesk CLI"
        initialSessionId={query.get('sessionId') ?? undefined}
        onActiveSession={reportSession}
        openRequest={queue[0]}
        onRequestHandled={complete}
        projectId={projectId}
        resolvedTheme={resolvedTheme}
      />
      <Drawer title="远程终端" open={drawer} onClose={() => setDrawer(false)} width={380}>
        <TerminalRemoteShortcuts onOpenTerminalRequest={open} />
      </Drawer>
    </main>
  )
}
