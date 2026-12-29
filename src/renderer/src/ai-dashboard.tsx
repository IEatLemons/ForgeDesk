import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Select, Spin } from 'antd'
import {
  ApiOutlined, ArrowRightOutlined, BranchesOutlined, CheckCircleOutlined, CodeOutlined,
  AppstoreOutlined, MessageOutlined, ReloadOutlined, RightOutlined,
  RobotOutlined, ThunderboltFilled, UserOutlined
} from '@ant-design/icons'
import { aiServiceChoice, aiSourceLabels, cliSources, type AiServiceSnapshot } from '../../shared/ai-services'
import { buildAiDashboard, type DashboardRun } from './ai-dashboard-model'
import type { CodexProjectMonitorSnapshot, CodexUncommittedAlert, Project } from './data'
import { globalPage, type AppRoute } from './workspace-navigation'
import './ai-dashboard.css'

type Props = {
  projects: Project[]
  projectFilter?: string
  onNavigate: (route: AppRoute) => void
  onOpenAlert: (alert: CodexUncommittedAlert) => void
}

function shortTime(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return ''
  const date = new Date(value)
  const today = date.toDateString() === new Date().toDateString()
  return date.toLocaleString('zh-CN', {
    ...(today ? {} : { month: 'numeric', day: 'numeric' }),
    hour: '2-digit', minute: '2-digit', hour12: false
  })
}

function useDashboardData() {
  const [monitor, setMonitor] = useState<CodexProjectMonitorSnapshot>()
  const [services, setServices] = useState<AiServiceSnapshot>()
  const [monitorFailed, setMonitorFailed] = useState(false)
  const [servicesFailed, setServicesFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)
  const updates = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++revision.current
    const before = updates.current
    const current = () => request === revision.current
    setBusy(true)
    await Promise.all([
      (async () => {
        try {
          const snapshot = await window.forgeDesk.getCodexProjectMonitorSnapshot()
          if (!current() || before !== updates.current) return
          setMonitor(snapshot)
          setMonitorFailed(false)
        } catch {
          if (current() && before === updates.current) setMonitorFailed(true)
        }
      })(),
      (async () => {
        try {
          const snapshot = await window.forgeDesk.aiServices.inspect()
          if (!current()) return
          setServices(snapshot)
          setServicesFailed(false)
        } catch {
          if (current()) setServicesFailed(true)
        }
      })()
    ])
    if (current()) setBusy(false)
  }, [])

  useEffect(() => {
    const unsubscribe = window.forgeDesk?.onCodexProjectMonitorUpdated?.(next => {
      updates.current++
      setMonitor(next)
      setMonitorFailed(false)
    })
    void refresh()
    return () => { revision.current++; unsubscribe?.() }
  }, [refresh])

  return { monitor, services, monitorFailed, servicesFailed, busy, refresh }
}

function ServiceSummary({ snapshot, failed, open }: {
  snapshot?: AiServiceSnapshot
  failed: boolean
  open: () => void
}) {
  const prefs = snapshot?.preferences
  const choice = snapshot && prefs && aiServiceChoice(prefs, snapshot)
  const local = prefs?.services.filter(service => service.enabled) ?? []
  const online = local.filter(service => snapshot?.checks.some(check => check.id === service.id && check.available))
  const selected = !snapshot ? (failed ? '暂时无法读取' : '检测中…') :
    !prefs?.enabled ? '已关闭' : !choice ? '暂无可用服务' : choice.label
  const caption = choice && prefs?.primary !== choice.source ? '系统 AI · 预计使用备用服务' : '系统 AI'
  return <section className="aid-box aid-services" aria-label="AI 服务状态">
    <button type="button" className="aid-current" onClick={open}>
      <span><ThunderboltFilled /> {caption}<span className="aid-manage">管理服务 <ArrowRightOutlined /></span></span>
      <strong>{selected}</strong>
      {choice && <span>{choice.model || '命令行默认模型'}</span>}
    </button>
    {failed && <p className="aid-note" role="alert">服务检测失败{snapshot ? '，显示上次结果' : ''}，请刷新。</p>}
    {snapshot && <div className="aid-availability">
      <button type="button" className="aid-models" onClick={open}>
        <ApiOutlined /><b>本地模型服务</b>
        <span>{online.length} / {local.length} 可用</span><RightOutlined />
      </button>
      {online.length > 0 && <p className="aid-online">{online.map(service => service.name).join('、')}</p>}
      {cliSources.map(id => {
        const check = snapshot.checks.find(item => item.id === id)
        return <div key={id} className="aid-cli">
          <CodeOutlined />{aiSourceLabels[id]}
          <span className={check?.available ? 'is-installed' : ''}>{check?.available ? '已安装' : check ? '未检测到' : '待检测'}</span>
        </div>
      })}
    </div>}
  </section>
}

export function AiDashboard({ projects, projectFilter, onNavigate, onOpenAlert }: Props) {
  const { monitor, services, monitorFailed, servicesFailed, busy, refresh } = useDashboardData()
  const [expanded, setExpanded] = useState(false)
  const data = useMemo(() => monitor && buildAiDashboard(monitor, projects, projectFilter), [monitor, projects, projectFilter])
  const running = data?.running ?? []
  const total = running.reduce((sum, item) => sum + item.count, 0)
  const cursor = running.filter(item => item.source === 'cursor').reduce((sum, item) => sum + item.count, 0)
  const changes = data?.changes ?? []
  const time = shortTime(monitor?.checkedAt)
  const partial = [monitor?.error && 'Codex', monitor?.cursor?.error && 'Cursor'].filter(Boolean).join('、')
  const open = (page: string) => onNavigate({ ...globalPage('ai', page), projectFilter })
  function openRun(item: DashboardRun) {
    if (item.source === 'cursor') {
      onNavigate({ ...globalPage('ai', 'activity'), projectFilter: item.projectId || projectFilter, entityId: item.id })
    } else {
      onNavigate({ ...globalPage('ai', item.source === 'task' ? 'codex-tasks' : 'codex-projects'), entityId: item.id, projectFilter })
    }
  }

  return <section className="aid-page" aria-label="工作台总览">
    <header className="aid-heading">
      <h1>AI 工作台</h1>
      {time && <span>动态更新于 {time}</span>}
      <div className="aid-actions">
        {projects.length > 0 && <Select aria-label="工作台项目" value={projectFilter} allowClear showSearch optionFilterProp="label" placeholder="全部项目"
          options={projects.filter(item => !item.archivedAt || item.id === projectFilter).map(item => ({ value: item.id, label: item.name }))}
          onChange={value => { setExpanded(false); onNavigate({ ...globalPage('ai'), projectFilter: value }) }} />}
        <Button icon={<ReloadOutlined />} loading={busy} onClick={() => void refresh()}>刷新</Button>
        <Button type="primary" icon={<RobotOutlined />} onClick={() => open('assistant')}>AI 助手</Button>
      </div>
    </header>

    <div className="aid-grid">
      <div className="aid-column">
        <section className="aid-box aid-active" aria-label="运行中">
          <header>
            <h2><i />运行中</h2>
            {data && <strong>{total}</strong>}
            {total > 0 && <span className="aid-split">{[total > cursor && 'Codex ' + (total - cursor), cursor > 0 && 'Cursor ' + cursor].filter(Boolean).join('  ·  ')}</span>}
          </header>
          {monitorFailed || partial ? <p className="aid-note" role="alert">
            {monitorFailed ? '运行动态读取失败' + (monitor ? '，显示上次结果' : '') : partial + ' 的运行动态可能不完整'}，请刷新。
          </p> : null}
          {!data && !monitorFailed && <div className="aid-empty"><Spin size="small" />正在读取运行动态…</div>}
          {data && !running.length && !monitorFailed && <div className="aid-empty">
            <CheckCircleOutlined />{partial ? '暂无可显示的运行动态' : projectFilter ? '这个项目当前没有运行中的工作' : '当前没有运行中的会话或任务'}
          </div>}
          {running.map(item => <button type="button" key={item.key} className="aid-line aid-run" onClick={() => openRun(item)}>
            <span className={'aid-mark is-' + item.source}>{item.source === 'cursor' ? <AppstoreOutlined /> : item.source === 'task' ? <MessageOutlined /> : <CodeOutlined />}</span>
            <span className="aid-copy">
              <strong title={item.title}>{item.title}</strong>
              <small>{item.source === 'cursor' ? 'Cursor · ' + item.count + ' 个 Agent' : (item.source === 'task' ? 'Codex 编程对话' : 'Codex') + ' · ' + item.project}</small>
            </span>
            <span className="aid-running">运行中</span>
            <time>{shortTime(item.updatedAt) || '—'}</time><RightOutlined />
          </button>)}
        </section>

        {data && <section className="aid-box aid-changes" aria-label="待检查的改动">
          <header><h2><BranchesOutlined />待检查的改动</h2><span>{changes.length} 个目录</span></header>
          {!changes.length && <div className="aid-empty">{monitorFailed || partial ? '暂无可显示的改动提醒' : '没有待处理的未提交提醒'}</div>}
          {(expanded ? changes : changes.slice(0, 4)).map(({ project, alert }) =>
            <button type="button" className="aid-line" key={alert.id} onClick={() => onOpenAlert(alert)}>
              <span className="aid-copy">
                <strong title={alert.cwd}>{project}</strong>
                <small>{[alert.providerId === 'cursor' ? 'Cursor' : 'Codex', alert.branch].filter(Boolean).join(' · ')}</small>
              </span>
              <span>{alert.filesChanged} 个文件</span>
              <span className="aid-diff"><b>+{alert.additions}</b> <b>−{alert.deletions}</b></span><RightOutlined />
            </button>)}
          {changes.length > 4 && <Button block type="link" onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起' : '查看全部 ' + changes.length + ' 个目录'}
          </Button>}
        </section>}
      </div>

      <aside className="aid-column">
        <ServiceSummary snapshot={services} failed={servicesFailed} open={() => open('services')} />
        <section className="aid-box aid-links" aria-label="常用入口">
          <header><h2>常用入口</h2></header>
          <button type="button" onClick={() => open('codex-projects')}><CodeOutlined />Codex<span>{data && data.codexCount + ' 个目录'}</span><RightOutlined /></button>
          <button type="button" onClick={() => open('activity')}><AppstoreOutlined />Cursor<span>{data && data.cursorCount + ' 个目录 · ' + cursor + ' 运行中'}</span><RightOutlined /></button>
          <button type="button" onClick={() => onNavigate(globalPage('settings', 'ai-accounts'))}><UserOutlined />账号与额度<span /><RightOutlined /></button>
        </section>
      </aside>
    </div>
  </section>
}
