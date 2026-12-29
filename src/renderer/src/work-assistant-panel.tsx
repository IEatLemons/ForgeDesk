import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Dropdown, Input, Select, Spin, Tooltip } from 'antd'
import {
  AimOutlined, ApartmentOutlined, AppstoreOutlined, ArrowLeftOutlined, ArrowRightOutlined,
  CalendarOutlined, CheckSquareOutlined, CodeOutlined, CopyOutlined, DashboardOutlined, DeleteOutlined,
  FileTextOutlined, HistoryOutlined, PlusOutlined, ReloadOutlined, RightOutlined, RobotOutlined,
  SendOutlined, SettingOutlined, StopOutlined, ThunderboltFilled
} from '@ant-design/icons'
import type { Project } from './data'
import { aiServiceChoice, type AiServiceSnapshot } from '../../shared/ai-services'
import { globalPage, projectPage, type AppRoute } from './workspace-navigation'
import { readMonitorCache, type MonitorCache } from './work-monitor-model'
import { useTaskWorkspace } from './use-task-workspace'
import { workProjectField } from './task-project-view'
import { TaskScheduleDialog } from './task-schedule-dialog'
import { TaskCreateDialog } from './task-create-dialog'
import { TaskWorkspaceDetail } from './task-workspace-detail'
import { message } from './app-message'
import { buildWorkAssistantContext, matchesWorkAssistantScope } from './work-assistant-context'
import {
  activeThread, appendTurn, chooseThread, forgetThread, plainAnswer, recentThreads,
  workHistory, type WorkThread, type WorkTurn
} from './work-assistant-chat'
import './work-assistant.css'

type Props = {
  projects: Project[]
  projectFilter?: string
  onNavigate: (route: AppRoute) => void
  onBack?: () => void
}

const starters = [
  { title: '项目进展', detail: '找出阻塞和下一步', icon: <ApartmentOutlined />, question: '按项目梳理进展和前置依赖，找出最需要跟进的阻塞点，逐项给出下一步。' },
  { title: '监控排查', detail: '检查服务器和部署', icon: <DashboardOutlined />, question: '检查最近的服务器与部署监控，先指出有证据的异常，再列需重新采样的项目和排查建议。' },
  { title: '工作日报', detail: '今天完成了什么', icon: <FileTextOutlined />, question: '根据今天有完成记录的任务、待办和阻塞写一份可直接复制的日报。没有完成记录时如实说明，最后列出明天重点。' },
  { title: '工作周报', detail: '近七天成果与计划', icon: <CalendarOutlined />, question: '生成一份近七个自然日的工作周报，按项目概括已完成成果、待跟进事项、风险及下一周计划，标明日期范围。' }
]
const planning = '今天我应该优先做什么？结合现有交付和增收机会，按优先级、期限和依赖给我安排今天的时间段，先说第一步。'

function workData() {
  return readMonitorCache(window.forgeDesk.projectMonitor, () => window.forgeDesk.listTerminalRemoteHosts())
}

function Answer({ turn, openTask, openProject }: {
  turn: WorkTurn; openTask: (id: string) => void; openProject: (id: string) => void
}) {
  // Resolve links against the exact snapshot sent with this turn. Model output never supplies an id or URL.
  const inline = (text: string) => text.split(/(\[[TP]\d+\]|\*\*[^*]+\*\*)/g).map((token, i) => {
    if (token.startsWith('**') && token.endsWith('**')) return <strong key={i}>{token.slice(2, -2)}</strong>
    const ref = token.match(/^\[([TP]\d+)\]$/)?.[1]
    if (!ref) return token
    const task = turn.taskIds[ref], project = turn.projectIds[ref]
    return task || project ? <button type="button" key={i} className="wa-ref" title={task ? '打开任务' : '打开项目'}
      onClick={() => task ? openTask(task) : openProject(project)}>{ref}</button> : null
  })
  return <div className="wa-answer">{turn.text.split('\n').map((line, i) => {
    if (!line.trim()) return <div key={i} className="wa-break" />
    if (/^#{1,5} /.test(line)) return <h3 key={i}>{inline(line.replace(/^#+ /, ''))}</h3>
    return <div key={i}>{inline(line.replace(/^[-*] /, '• '))}</div>
  })}</div>
}

export function WorkAssistantPanel({ projects, projectFilter, onNavigate, onBack }: Props) {
  const workspace = useTaskWorkspace()
  const { snapshot, refresh, send } = workspace
  const [scope, setScope] = useState(projectFilter)
  const [thread, setThread] = useState(() => activeThread(scope))
  const [drafts, setDrafts] = useState(() => new Map<string | undefined, string>())
  const draft = drafts.get(scope) ?? ''
  const setDraft = (value: string) => setDrafts(current => new Map(current).set(scope, value))
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [services, setServices] = useState<AiServiceSnapshot>()
  const [checking, setChecking] = useState(true)
  const [cache, setCache] = useState<MonitorCache>()
  const [scheduling, setScheduling] = useState(false)
  const [taskDraft, setTaskDraft] = useState<{ title: string; description: string }>()
  const [selected, setSelected] = useState<string>()
  const request = useRef<string>()
  const checkId = useRef(0)
  const list = useRef<HTMLDivElement>(null)
  const side = useRef<HTMLElement>(null)
  const work = workProjectField(snapshot?.fields ?? [])
  const isWork = scope?.startsWith('work:')
  const projectId = isWork ? undefined : scope
  const choice = services && aiServiceChoice(services.preferences, services)
  const running = !!pending
  const serviceLabel = choice ? [choice.label, choice.model].filter(Boolean).join(' · ')
    : checking ? '正在检测 AI 服务' : !services ? '检测失败' : services.preferences.enabled ? '暂无可用服务' : '系统 AI 已关闭'
  const data = useMemo(() => buildWorkAssistantContext({
    snapshot: workspace.error ? null : snapshot, projects, cache, projectFilter: scope
  }), [snapshot, workspace.error, projects, cache, scope])
  const { context } = data
  const ready = context.tasks.filter(t => t.status === 'ready' || t.status === 'closing')
  const actionable = [...ready, ...context.tasks.filter(t => t.status === 'blocked' || t.status === 'planned')]
  const history = recentThreads(scope)
  const canAsk = !!choice && !running && !checking && !workspace.loading
  const navigateAi = (page: string) => onNavigate({ ...globalPage('ai', page), projectFilter: projectId })
  const openProject = (id: string) => onNavigate(projectPage(id))
  const openTask = (id: string) => {
    if (snapshot?.tasks.some(t => t.id === id)) setSelected(id)
    else message.info('任务已移除或暂时无法读取，请刷新。')
  }

  const reload = useCallback(async () => {
    const id = ++checkId.current
    setChecking(true)
    const [info, monitors] = await Promise.allSettled([window.forgeDesk.aiServices.inspect(), workData()])
    if (id !== checkId.current) return
    setServices(info.status === 'fulfilled' ? info.value : undefined)
    setCache(monitors.status === 'fulfilled' ? monitors.value : undefined)
    setChecking(false)
  }, [])

  const stop = useCallback(() => {
    const id = request.current
    request.current = undefined
    if (id) void window.forgeDesk.workAssistant.cancel(id).catch(() => {})
  }, [])

  useEffect(() => {
    void reload()
    const onFocus = () => { if (!request.current) void reload() }
    window.addEventListener('focus', onFocus)
    return () => {
      checkId.current++
      window.removeEventListener('focus', onFocus)
      stop()
    }
  }, [reload, stop])

  useEffect(() => {
    if (!list.current) return
    // Keep the beginning of a long report in view after generation.
    const last = list.current.querySelector<HTMLElement>('.wa-turn:last-child')
    list.current.scrollTop = last ? last.offsetTop - 20 : thread || pending || error ? list.current.scrollHeight : 0
  }, [thread, pending, error])

  function start(next?: WorkThread) {
    chooseThread(scope, next)
    setThread(next)
    setDraft('')
    setError('')
  }

  async function ask(text: string) {
    const question = text.trim()
    if (!question || !canAsk || request.current) return
    const requestId = crypto.randomUUID()
    request.current = requestId
    setDraft('')
    setPending(question)
    setError('')
    try {
      const latest = await workData().catch(() => undefined)
      if (request.current !== requestId) return
      setCache(latest)
      const workDataNow = buildWorkAssistantContext({
        snapshot: workspace.error ? null : snapshot, projects, cache: latest, projectFilter: scope
      })
      const result = await window.forgeDesk.workAssistant.ask({
        requestId, question, history: workHistory(thread), context: workDataNow.context
      })
      if (request.current !== requestId) return
      setThread(appendTurn(thread, scope, {
        ...result, question, taskIds: workDataNow.taskIds, projectIds: workDataNow.projectIds
      }))
    } catch (err) {
      if (request.current !== requestId) return
      setDraft(question)
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '请求失败，请检查 AI 服务。')
    } finally {
      if (request.current === requestId) {
        request.current = undefined
        setPending('')
      }
    }
  }

  const monitoring = context.deployments.reduce((n, item) => n + item.issues, 0)
  const stale = context.servers.filter(s => s.state !== 'fresh').length
    + context.deployments.reduce((n, item) => n + item.stale + item.missing + item.failed, 0)
  const highLoad = context.servers.filter(s => Math.max(s.cpu ?? 0, s.memory ?? 0, s.disk ?? 0) >= 90).length
  const monitorHints = [monitoring && monitoring + ' 个部署异常', highLoad && highLoad + ' 台资源使用率 ≥ 90%', stale && '部分采样待更新'].filter(Boolean).join(' · ')
  const today = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
  const fields = [
    ...(work?.options ?? []).map(option => ({ label: option.label, value: 'work:' + option.id })),
    ...projects.filter(p => !p.archivedAt || p.id === scope).map(p => ({ label: p.name, value: p.id }))
  ]
  const settings = <Button aria-label="查看 AI 服务" size="small" type="link" onClick={() => navigateAi('services')}>查看 AI 服务</Button>

  return <section className="wa-page" aria-label="AI 工作助手">
    <header className="wa-head">
      {onBack && <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack}>返回</Button>}
      <h1>AI 工作助手</h1><span>{today}</span>
      <Select value={scope} aria-label="工作范围" placeholder="全部项目" showSearch optionFilterProp="label" allowClear options={fields}
        disabled={running} onChange={value => {
          setScope(value); setThread(activeThread(value)); setError('')
        }} />
      <div>
        <Tooltip title="刷新任务、监控缓存和服务状态"><Button icon={<ReloadOutlined spin={checking} />} disabled={running || checking} aria-label="刷新工作数据"
          onClick={() => { void refresh(); void reload() }} /></Tooltip>
        <Dropdown trigger={['click']} disabled={running || !history.length} menu={{
          selectedKeys: thread ? [thread.id] : [], selectable: true,
          items: history.map(item => ({ key: item.id, label: item.turns[0].question.slice(0, 26) })),
          onClick: ({ key }) => start(history.find(item => item.id === key))
        }}><Button title="本窗口最近的对话" icon={<HistoryOutlined />}>最近对话</Button></Dropdown>
        <Button type="primary" disabled={running} onClick={() => start()} icon={<PlusOutlined />}>新对话</Button>
      </div>
    </header>

    <div className="wa-body">
      <section className="wa-chat" aria-label="全局工作对话">
        <div className="wa-scroll" ref={list} role="log" aria-label="工作对话">
          {!thread && !pending && <div className="wa-intro">
            <div className="wa-greeting"><span><RobotOutlined /></span>
              <div><h2>今天先做什么？</h2>
                <p>{!context.tasksAvailable ? '可以直接提问，或查看项目和监控。' :
                  context.openCount ? '有 ' + context.openCount + ' 项待办，' + (context.overdueCount ? context.overdueCount + ' 项已逾期。' : '可以按交付时间和增收机会安排。')
                    : '当前没有待办，可以查看项目进展或整理汇报。'}</p>
              </div>
            </div>
            <button type="button" className="wa-plan" disabled={!canAsk} onClick={() => void ask(planning)}>
              <span><AimOutlined />规划今天</span>
              <strong>排出优先顺序和建议时间段 <ArrowRightOutlined /></strong>
            </button>
            <div className="wa-quick">{starters.map(item => <button key={item.title} type="button" disabled={!canAsk} onClick={() => void ask(item.question)}>
              {item.icon}<strong>{item.title}</strong><small>{item.detail}</small>
            </button>)}</div>
            <small>点击即可发送。也可以在下方输入目标，例如「本周只有两天能拓展客户，怎么安排？」</small>
          </div>}
          {thread?.turns.map((turn, index) => <article className="wa-turn" key={index}>
            <div className="wa-question">{turn.question}</div>
            <div className="wa-byline"><RobotOutlined />{[turn.service, turn.model].filter(Boolean).join(' · ')}</div>
            <Answer turn={turn} openTask={openTask} openProject={openProject} />
            <div className="wa-turn-tools">
              <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => {
                void navigator.clipboard.writeText(plainAnswer(turn.text)).then(() => message.success('已复制'), () => message.error('无法访问剪贴板'))
              }}>复制</Button>
              <Button type="text" size="small" disabled={!snapshot} icon={<PlusOutlined />} onClick={() => {
                const description = plainAnswer(turn.text)
                setTaskDraft({ title: description.split('\n')[0].replace(/^[-•\d.、\s]+/, '').slice(0, 60), description })
              }}>转为任务</Button>
            </div>
          </article>)}
          {pending && <><div className="wa-question">{pending}</div><div className="wa-byline"><Spin size="small" />正在分析工作数据…</div></>}
          {error && <Alert message={error} type="error" showIcon action={settings} />}
        </div>
        <footer className="wa-compose">
          {!checking && !choice && <Alert message={serviceLabel} type="warning" action={settings} showIcon />}
          <div className="wa-input">
            <Input.TextArea variant="borderless" aria-label="提问" value={draft} maxLength={3000} disabled={running} autoSize={{ minRows: 2, maxRows: 6 }}
              placeholder="问问工作安排、项目进度，或描述你想达成的目标…" onChange={event => setDraft(event.target.value)}
              onPressEnter={event => {
                if (event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
                event.preventDefault()
                void ask(draft)
              }} />
            <div className="wa-input-tools">
              <button type="button" title={serviceLabel + ' · 打开 AI 服务'} disabled={running} onClick={() => navigateAi('services')}>
                <ThunderboltFilled /><span>{serviceLabel}</span><SettingOutlined />
              </button>
              <small>Shift + Enter 换行</small>
              {running ? <Button icon={<StopOutlined />} onClick={() => { stop(); setDraft(pending); setPending('') }}>停止</Button>
                : <Button type="primary" icon={<SendOutlined />} disabled={!canAsk || !draft.trim()} onClick={() => void ask(draft)}>发送</Button>}
            </div>
          </div>
          <div className="wa-disclosure">
            <button type="button" className="wa-jump" onClick={() => side.current?.scrollIntoView({ block: 'start' })}>任务与监控 ↓</button>
            <span>发送时附带当前范围的任务、项目、监控摘要和近 3 轮对话。所选服务可能连接云端。</span>
            {thread && <Button size="small" type="text" icon={<DeleteOutlined />} title="清除此对话" aria-label="清除此对话"
              disabled={running} onClick={() => { forgetThread(thread); start() }} />}
          </div>
        </footer>
      </section>

      <aside className="wa-side" ref={side}>
        <section>
          <h2>任务概况</h2>
          <div className="wa-counts">
            <span><b>{context.tasksAvailable ? context.openCount : '—'}</b>待办</span>
            <span><b className={context.overdueCount ? 'wa-hot' : ''}>{context.tasksAvailable ? context.overdueCount : '—'}</b>逾期</span>
            <span><b>{context.tasksAvailable ? context.blockedCount : '—'}</b>受阻</span>
          </div>
          {workspace.error && <p>任务数据读取失败，请刷新。</p>}
        </section>
        <section>
          <h2>重点任务<Button type="link" size="small" onClick={() => onNavigate({ ...globalPage('tasks'), taskScope: 'all' })}>全部任务<RightOutlined /></Button></h2>
          {actionable.slice(0, 3).map(t => <button type="button" className="wa-task" key={t.ref} onClick={() => openTask(data.taskIds[t.ref])}>
            <span className={'wa-priority is-' + t.priority}>{{ high: '高', medium: '中', low: '低' }[t.priority]}</span>
            <strong>{t.title}</strong>
            <small className={t.overdue ? 'wa-hot' : ''}>{[t.status === 'blocked' ? '等待前置任务' : t.status === 'planned' ? t.start + ' 开始' : '',
              t.due && (t.overdue ? '已逾期' : t.due === context.today ? '今天截止' : t.due + ' 截止'), t.projects[0]].filter(Boolean).join(' · ') || '未安排日期'}</small>
          </button>)}
          {!actionable.length && <p>{workspace.loading ? '读取任务中…' : context.tasksAvailable ? '暂无待办' : '暂无任务数据'}</p>}
          <div className="wa-actions">
            <Button disabled={!snapshot || !!workspace.error} icon={<CheckSquareOutlined />} onClick={() => setTaskDraft({ title: '', description: '' })}>新建任务</Button>
            <Button disabled={!context.openCount} icon={<CalendarOutlined />} onClick={() => setScheduling(true)}>智能排期</Button>
          </div>
        </section>
        <section>
          <h2>最近监控<Button type="link" size="small" onClick={() => onNavigate({ ...globalPage('monitoring'), projectFilter: projectId })}>查看监控<RightOutlined /></Button></h2>
          <p>{context.servers.length} 台服务器 · {context.deployments.reduce((n, item) => n + item.count, 0)} 个部署</p>
          {(monitorHints || !context.monitorAvailable) && <p className="wa-monitor-warning">{monitorHints || (checking ? '正在读取…' : '部分监控数据不可用')}</p>}
        </section>
        <section className="wa-code">
          <h2>编程工具</h2>
          <div className="wa-actions">
            <Button icon={<CodeOutlined />} onClick={() => navigateAi('codex-projects')}>Codex</Button>
            <Button icon={<AppstoreOutlined />} onClick={() => navigateAi('activity')}>Cursor</Button>
          </div>
        </section>
      </aside>
    </div>

    {snapshot && <>
      {taskDraft && <TaskCreateDialog projects={snapshot.projects} workProject={work}
        initialTitle={taskDraft.title} initialDescription={taskDraft.description} initialProjectIds={projectId ? [projectId] : []}
        initialWorkId={isWork ? scope?.slice(5) : undefined} onClose={() => setTaskDraft(undefined)}
        onCreate={async (input, workId) => {
          const id = await send({ type: 'save-task', input: work && workId ? { ...input, values: { [work.id]: workId } } : input })
          if (id) setSelected(id)
          return id
        }} />}
      {scheduling && <TaskScheduleDialog snapshot={snapshot}
        tasks={snapshot.tasks.filter(task => !task.done && matchesWorkAssistantScope(task, snapshot, scope))}
        onClose={() => setScheduling(false)} onApply={async changes => Boolean(await send({ type: 'batch',
          tasks: changes.map(({ task, startDate, dueDate }) => ({ id: task.id, expectedVersion: task.rowVersion, patch: { startDate, dueDate } }))
        }))} />}
      {selected && <TaskWorkspaceDetail snapshot={snapshot} task={snapshot.tasks.find(t => t.id === selected) ?? null}
        onClose={() => setSelected(undefined)} onSelect={setSelected} onOpenProject={openProject} />}
    </>}
  </section>
}
