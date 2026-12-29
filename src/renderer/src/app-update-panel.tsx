import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Popover, Progress, Space, message } from 'antd'
import { CheckCircleFilled, DownloadOutlined, ExclamationCircleOutlined, GithubOutlined } from '@ant-design/icons'
import { createAppUpdateViewModel, getUpdateSnoozeUntil, updateSnoozeMs, updateStatusLabel } from './app-update-view.js'
import { getErrorMessage } from './error-messages.js'

export function useAppUpdates() {
  const [state, setState] = useState<AppUpdateState>({ status: 'idle', currentVersion: '' })
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)

  // A progress event can arrive before the check's IPC reply.
  const request = useCallback(async (method: 'getAppUpdateState' | 'checkAppUpdate' | 'installAppUpdate') => {
    if (!window.forgeDesk) {
      if (method !== 'getAppUpdateState') message.warning('请在 ForgeDesk 桌面应用中检查更新')
      setLoaded(true)
      return
    }
    const initialRevision = revision.current
    const action = method !== 'getAppUpdateState'
    if (action) setBusy(true)
    try {
      const next = await window.forgeDesk[method]()
      if (revision.current === initialRevision) setState(next)
    } catch (error) {
      message.error(getErrorMessage(error))
    } finally {
      setLoaded(true)
      if (action) setBusy(false)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = window.forgeDesk?.onAppUpdateState(next => {
      revision.current++
      setState(next)
      setLoaded(true)
    })
    void request('getAppUpdateState')
    return unsubscribe
  }, [request])

  return { state, loaded, busy, request }
}

type Updates = ReturnType<typeof useAppUpdates>

async function openReleases() {
  if (!window.forgeDesk) {
    message.warning('请在 ForgeDesk 桌面应用中打开发行页')
    return
  }
  try {
    await window.forgeDesk.openAppReleases()
  } catch (error) {
    message.error(getErrorMessage(error))
  }
}

export function AppUpdateDetails({ updates, onSnooze }: { updates: Updates; onSnooze?: () => void }) {
  const { state, busy, request } = updates
  const view = createAppUpdateViewModel(state)
  const channel = state.channel === 'prerelease' ? '测试版' : '正式版'
  return (
    <section className="app-update-details" aria-label="应用更新">
      <div className="app-update-meta">
        <span>{channel}{state.availableVersion && state.currentVersion ? ` · 当前 v${state.currentVersion}` : ''}</span>
        <Button type="link" size="small" icon={<GithubOutlined />} onClick={openReleases}>GitHub Releases</Button>
      </div>
      <div>
        <strong className={state.status === 'error' ? 'is-error' : ''}>{view.title}</strong>
        <div className="app-update-description">{view.description}</div>
      </div>
      {state.status === 'downloading' && <Progress percent={Math.round(state.percent ?? 0)} size="small" showInfo={false} />}
      {state.releaseNotes && (
        <div>
          <b>更新内容</b>
          <div className="app-update-notes" tabIndex={0}>{state.releaseNotes}</div>
        </div>
      )}
      <Space wrap>
        <Button type="primary" loading={busy || view.primaryAction === 'busy'} disabled={view.primaryAction === 'busy' || !updates.loaded}
          onClick={() => void request(view.primaryAction === 'install' ? 'installAppUpdate' : 'checkAppUpdate')}>
          {view.primaryLabel}
        </Button>
        {onSnooze && <Button onClick={onSnooze} title="1 小时后再次提醒">稍后提醒</Button>}
      </Space>
      {state.lastCheckedAt && <small>上次检查 {new Date(state.lastCheckedAt).toLocaleString()}</small>}
    </section>
  )
}

const snoozeKey = 'forgedesk.update.snooze'

function useUpdateSnooze(version: string) {
  const [until, setUntil] = useState(0)
  useEffect(() => {
    function read() {
      try {
        setUntil(getUpdateSnoozeUntil(localStorage.getItem(snoozeKey), version))
      } catch {
        setUntil(0)
      }
    }
    read()
    function onStorage(event: StorageEvent) {
      if (event.key === snoozeKey) read()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [version])

  useEffect(() => {
    if (!until) return
    const timer = window.setTimeout(() => setUntil(0), until - Date.now())
    return () => window.clearTimeout(timer)
  }, [until])

  function snooze() {
    const next = Date.now() + updateSnoozeMs
    setUntil(next)
    try {
      localStorage.setItem(snoozeKey, JSON.stringify({ version, until: next }))
    } catch {
      // Remind in this window even if persistent storage isn't available.
    }
  }
  return { snoozed: until > 0, snooze }
}

export function AppUpdateButton({ updates, versionLabel, className }: { updates: Updates; versionLabel: string; className: string }) {
  const [open, setOpen] = useState(false)
  const { state } = updates
  const { snoozed, snooze } = useUpdateSnooze(state.availableVersion ?? '')
  const label = snoozed ? '' : updateStatusLabel(state)
  const canSnooze = !!label && !!state.availableVersion
  const title = `应用更新 · ${versionLabel} · ${createAppUpdateViewModel(state).title}`

  function remindLater() {
    snooze()
    setOpen(false)
    message.info('1 小时后在版本号旁再次提醒')
  }

  return (
    <Popover trigger="click" placement="topRight" open={open} onOpenChange={setOpen}
      content={<div className="app-update-popover"><AppUpdateDetails updates={updates} onSnooze={canSnooze ? remindLater : undefined} /></div>}>
      <button className={className} type="button" title={title} aria-label={title} aria-expanded={open}>
        {versionLabel}
        {label && <span className="app-update-indicator">
          {state.status === 'downloaded' ? <CheckCircleFilled /> : <DownloadOutlined />}
          {label}
        </span>}
        {state.status === 'error' && <ExclamationCircleOutlined />}
      </button>
    </Popover>
  )
}
