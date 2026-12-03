import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, AppState, BackHandler, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import { SafeAreaView } from 'react-native-safe-area-context'
import {
  mobileAccessRoutes as routes, mobileGitPageSize, type MobilePage, type MobilePerson, type MobileProject, type MobileProjectGitStatus,
  type MobileStatus, type MobileTask, type MobileTaskDetail
} from '../../src/shared/mobile-access'
import { DeskError, deskChoices, deskPath, deskQuery, deskRequest, type Credential } from './api'
import { parseDueInput, priorityNames, taskDateLabel, WorkspaceEditor, type Draft, type ProjectChoice } from './editor'
import { GitHistory, type GitHistoryTarget } from './git-history'
import { Button, Card, colors, Field, Picker, styles } from './ui'

type Screen = { kind: 'projects' | 'tasks' } | { kind: 'project'; id: string; gitOffset?: number } | { kind: 'task'; id: string; fromProject?: string }
type TaskFilter = '' | 'open' | 'done' | 'overdue'
type ViewData = {
  status: MobileStatus
  projects?: MobilePage<Pick<MobileProject, 'id' | 'name' | 'description' | 'owner' | 'archived'>>
  project?: MobileProject
  projectGit?: MobileProjectGitStatus | null
  tasks?: MobilePage<MobileTask>
  task?: MobileTaskDetail
  choices: ProjectChoice[]
  people: MobilePerson[]
}
type Operation = { path: string; method: 'PATCH' | 'POST'; body: object; finish: (result: { id?: string; entityId?: string }) => void }

async function loadView(credential: Credential, screen: Screen, offset: number, q: string, filter: TaskFilter,
  projectFilter: string | undefined, signal: AbortSignal): Promise<ViewData> {
  const options = { signal }
  const status = await deskRequest<MobileStatus>(credential, routes.status, options)
  const data: ViewData = { status, choices: [], people: [] }
  if (screen.kind === 'projects') {
    data.projects = await deskRequest(credential, deskQuery(routes.projects, { offset, q }), options)
    return data
  }
  if (screen.kind === 'project') {
    const path = deskPath(routes.projects, screen.id)
    const [project, projectGit] = await Promise.all([
      deskRequest<MobileProject>(credential, path, options),
      deskRequest<MobileProjectGitStatus>(credential, deskQuery(path, { git: 1, offset: screen.gitOffset }), options)
        .then(result => result.repositories ? result : undefined)
        .catch(error => {
          if (error instanceof DeskError && error.status === 401) throw error
          return null
        })
    ])
    data.project = project
    data.projectGit = projectGit
  }
  if (!status.taskWorkspaceReady) return data
  const choices = deskChoices<ProjectChoice>(credential, routes.projects, signal)
  const people = deskChoices<MobilePerson>(credential, routes.people, signal)
  if (screen.kind === 'task') {
    const [projectChoices, taskPeople, task] = await Promise.all([
      choices, people, deskRequest<MobileTaskDetail>(credential, deskPath(routes.tasks, screen.id), options)
    ])
    return { ...data, choices: projectChoices, people: taskPeople, task }
  }
  const query = screen.kind === 'project' ? { offset, projectId: screen.id } : { offset, q, status: filter, projectId: projectFilter }
  const [projectChoices, taskPeople, tasks] = await Promise.all([
    choices, people, deskRequest<MobilePage<MobileTask>>(credential, deskQuery(routes.tasks, query), options)
  ])
  return { ...data, choices: projectChoices, people: taskPeople, tasks }
}

function useDeskView(credential: Credential, screen: Screen, offset: number, q: string, filter: TaskFilter, projectFilter?: string) {
  const key = JSON.stringify([screen, offset, q, filter, projectFilter])
  const cache = useRef(new Map<string, ViewData>())
  const current = useRef<AbortController | null>(null)
  const [state, setState] = useState<{ key: string; refreshed: number | null; online: boolean; error: string }>({
    key, refreshed: null, online: false, error: ''
  })
  const [loading, setLoading] = useState(false)
  const [revoked, setRevoked] = useState(false)

  const refresh = useCallback(async (recheck = false) => {
    if ((AppState.currentState && AppState.currentState !== 'active') || revoked) return
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    setLoading(true)
    if (recheck) setState(previous => ({ ...previous, online: false }))
    try {
      const view = await loadView(credential, screen, offset, q, filter, projectFilter, controller.signal)
      if (controller.signal.aborted) return
      if (cache.current.size >= 40 && !cache.current.has(key)) {
        const first = cache.current.keys().next().value
        if (first !== undefined) cache.current.delete(first)
      }
      cache.current.set(key, view)
      setState({ key, refreshed: Date.now(), online: true, error: '' })
    } catch (failure) {
      if (controller.signal.aborted) return
      if (failure instanceof DeskError && failure.status === 401) {
        cache.current.clear()
        setRevoked(true)
      }
      setState(previous => ({ ...previous, online: false, error: failure instanceof Error ? failure.message : '刷新失败' }))
    } finally {
      if (current.current === controller) setLoading(false)
    }
  }, [credential, filter, key, offset, projectFilter, q, revoked, screen])

  useEffect(() => {
    void refresh(true)
    const timer = setInterval(() => void refresh(), 15_000)
    const appState = AppState.addEventListener('change', next => {
      if (next === 'active') void refresh(true)
      else {
        current.current?.abort()
        setState(previous => ({ ...previous, online: false }))
      }
    })
    return () => { clearInterval(timer); appState.remove(); current.current?.abort() }
  }, [refresh])

  return {
    data: cache.current.get(key),
    online: state.key === key && state.online,
    refreshed: state.refreshed,
    error: state.error,
    loading,
    refresh,
    revoked,
    markOffline: () => setState(previous => ({ ...previous, online: false }))
  }
}

const filters: { id: TaskFilter; name: string }[] = [
  { id: '', name: '全部状态' }, { id: 'open', name: '未完成' }, { id: 'done', name: '已完成' }, { id: 'overdue', name: '已逾期' }
]

function TaskCard({ task, people, open }: { task: MobileTask; people: MobilePerson[]; open: () => void }) {
  return <Card onPress={open}>
    <Text style={styles.heading}>{task.title}</Text>
    <View style={styles.row}>
      <Text style={styles.chip}>{task.done ? '已完成' : '未完成'}</Text>
      <Text style={task.overdue ? styles.error : styles.muted}>{task.overdue ? '已逾期 · ' : ''}{taskDateLabel(task.dueDate)}</Text>
      <Text style={styles.muted}>{people.find(person => person.id === task.ownerId)?.name ?? '未指定负责人'}</Text>
    </View>
  </Card>
}

function ProjectGitCard({ git, offset, goTo, openHistory }: {
  git: ViewData['projectGit']; offset: number; goTo: (offset: number) => void
  openHistory: (repositoryId: string, name: string) => void
}) {
  const repositories = git?.repositories
  return <Card>
    <Text style={styles.heading}>Git 状态</Text>
    {git === undefined ? <Text style={styles.muted}>请升级桌面端以查看 Git 状态。</Text> : null}
    {git === null ? <Text style={styles.muted}>暂时无法读取 Git 状态，下拉可重试。</Text> : null}
    {repositories?.items.length === 0 && offset === 0 ? <Text style={styles.muted}>此项目尚未配置 Git 仓库。</Text> : null}
    {repositories?.items.map(({ graphId, name, status }, index) => <View key={graphId ?? offset + index} style={styles.field}>
      <View style={styles.spread}>
        <Text numberOfLines={2} style={[styles.text, { flex: 1 }]}>{name}</Text>
        {graphId ? <Button label="查看分支树" onPress={() => openHistory(graphId, name)} /> : null}
      </View>
      <Text style={styles.muted}>
        {status ? [
          status.branch ?? '分离 HEAD',
          status.changed ? `${status.changed} 个文件有改动` : '工作区干净',
          status.ahead === null ? '无可比较的上游分支' : `领先 ${status.ahead} · 落后 ${status.behind}`
        ].join(' · ') : '仓库暂时无法读取'}
      </Text>
    </View>)}
    {repositories?.items.some(item => !item.graphId) ? <Text style={styles.muted}>请升级桌面端以查看分支树。</Text> : null}
    {repositories?.items.some(item => item.status?.ahead != null)
      ? <Text style={styles.muted}>领先和落后数基于电脑本地的远端记录。</Text> : null}
    {repositories && (offset > 0 || repositories.nextOffset !== null) ? <View style={styles.spread}>
      <Button label="上一组仓库" disabled={!offset} onPress={() => goTo(Math.max(0, offset - mobileGitPageSize))} />
      <Button label="下一组仓库" disabled={repositories.nextOffset === null} onPress={() => goTo(repositories.nextOffset ?? offset)} />
    </View> : null}
  </Card>
}

export function Workspace({ credential, onDisconnect }: { credential: Credential; onDisconnect: (reason?: string) => Promise<void> }) {
  const [screen, setScreen] = useState<Screen>({ kind: 'projects' })
  const [offset, setOffset] = useState(0)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<TaskFilter>('')
  const [projectFilter, setProjectFilter] = useState<string>()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [issue, setIssue] = useState('')
  const [blockedByConflict, setBlockedByConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState<Operation | null>(null)
  const [gitHistory, setGitHistory] = useState<GitHistoryTarget | null>(null)
  const saving = useRef(false)
  const desk = useDeskView(credential, screen, offset, query, filter, projectFilter)
  const { data } = desk
  const projectTab = screen.kind === 'projects' || screen.kind === 'project' || (screen.kind === 'task' && Boolean(screen.fromProject))
  const heading = screen.kind === 'projects' ? '项目' : screen.kind === 'tasks' ? '任务'
    : screen.kind === 'project' ? data?.project?.name ?? '项目详情' : data?.task?.title ?? '任务详情'
  const editable = desk.online && !busy && !retry

  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search); setOffset(0) }, 300)
    return () => clearTimeout(timer)
  }, [search])

  function navigate(next: Screen) {
    if (busy || retry) return
    setIssue('')
    setBlockedByConflict(false)
    setScreen(next)
    setOffset(0)
  }

  const goBack = useCallback(() => {
    if (busy || retry) return
    setIssue('')
    setBlockedByConflict(false)
    setOffset(0)
    setScreen(current => current.kind === 'task'
      ? current.fromProject ? { kind: 'project', id: current.fromProject } : { kind: 'tasks' }
      : { kind: 'projects' })
  }, [busy, retry])

  useEffect(() => {
    if (screen.kind !== 'task' && screen.kind !== 'project') return
    const back = BackHandler.addEventListener('hardwareBackPress', () => { goBack(); return true })
    return () => back.remove()
  }, [goBack, screen.kind])

  const disconnect = useCallback(async (reason?: string) => {
    try { await onDisconnect(reason) } catch { setIssue('无法清除手机上的配对信息，请重试。') }
  }, [onDisconnect])

  async function execute(operation: Operation) {
    if (saving.current || !desk.online) return
    saving.current = true
    setBusy(true)
    setIssue('')
    try {
      const result = await deskRequest<{ id?: string; entityId?: string }>(credential, operation.path, operation)
      setRetry(null)
      setBlockedByConflict(false)
      operation.finish(result)
      void desk.refresh()
    } catch (failure) {
      if (failure instanceof DeskError && failure.status === 401) {
        setRetry(null)
        desk.markOffline()
        await disconnect(failure.message)
        return
      }
      if (failure instanceof DeskError && (failure.status === 0 || failure.status >= 500)) {
        setRetry(operation)
        desk.markOffline()
        setIssue('暂时无法确认保存结果。重新连接后可重试这次保存。')
        return
      }
      setRetry(null)
      if (failure instanceof DeskError && failure.code === 'conflict') {
        setBlockedByConflict(Boolean(draft))
        void desk.refresh()
      }
      if (failure instanceof DeskError && failure.code === 'incomplete_children' && data?.task) {
        confirmCompletion(data.task)
        void desk.refresh()
      }
      setIssue(failure instanceof Error ? failure.message : '保存失败')
    } finally {
      setBusy(false)
      saving.current = false
    }
  }

  function saveDraft() {
    if (!draft) return
    if (draft.type === 'project') {
      void execute({
        path: deskPath(routes.projects, draft.base.id), method: 'PATCH',
        body: { requestId: randomUUID(), expectedVersion: draft.base.version, patch: draft.patch },
        finish: () => setDraft(null)
      })
    } else {
      const base = draft.base
      const patch = { ...draft.patch }
      if (patch.dueDate !== undefined) {
        const dueDate = parseDueInput(patch.dueDate)
        if (dueDate === undefined) return
        patch.dueDate = dueDate
      }
      void execute({
        path: base ? deskPath(routes.tasks, base.id) : routes.tasks, method: base ? 'PATCH' : 'POST',
        body: { requestId: randomUUID(), expectedVersion: base?.rowVersion, patch },
        finish: ({ entityId }) => {
          setDraft(null)
          if (!base && entityId) {
            setScreen({ kind: 'task', id: entityId, ...(screen.kind === 'project' ? { fromProject: screen.id } : {}) })
            setOffset(0)
          }
        }
      })
    }
  }

  function updateCompletion(task: MobileTaskDetail, confirmIncompleteChildren = false) {
    void execute({
      path: deskPath(routes.tasks, task.id), method: 'PATCH',
      body: { requestId: randomUUID(), expectedVersion: task.rowVersion, patch: { done: !task.done }, confirmIncompleteChildren },
      finish: () => undefined
    })
  }

  function confirmCompletion(task: MobileTaskDetail) {
    Alert.alert('还有未完成的子任务', '完成父任务后，子任务仍保持当前状态。', [
      { text: '返回', style: 'cancel' }, { text: '完成父任务', onPress: () => updateCompletion(task, true) }
    ])
  }

  function edit(value: Draft) {
    setIssue('')
    setBlockedByConflict(false)
    setDraft(value)
  }

  const latest = draft?.type === 'project' && data?.project?.id === draft.base.id ? data.project
    : draft?.type === 'task' && data?.task && data.task.id === draft.base?.id ? data.task : undefined
  const stale = blockedByConflict || (draft?.type === 'project' && data?.project && draft.base.version !== data.project.version)
    || (draft?.type === 'task' && draft.base && data?.task && draft.base.rowVersion !== data.task.rowVersion)
  const rebase = draft && stale && !retry ? () => {
    if (!latest) { void desk.refresh(); return }
    if (draft.type === 'project' && 'version' in latest) setDraft({ ...draft, base: latest })
    if (draft.type === 'task' && 'rowVersion' in latest) setDraft({ ...draft, base: latest })
    setBlockedByConflict(false)
    setIssue('')
  } : null
  const page = data?.tasks ?? data?.projects
  const people = data?.people ?? []
  const choices = data?.choices ?? []
  const project = data?.project
  const task = data?.task
  const refreshingText = desk.loading && !desk.online ? '正在连接…' : desk.online ? '电脑在线' : '电脑离线'
  const retryOperation = retry ? () => void execute(retry) : null

  if (desk.revoked) return <SafeAreaView style={styles.screen}>
    <View style={styles.body}>
      <Text style={styles.heading}>需要重新配对</Text>
      <Text style={styles.text}>{desk.error}</Text>
      {issue ? <Text style={styles.error}>{issue}</Text> : null}
      <Button label="重新配对" primary onPress={() => void disconnect()} />
    </View>
  </SafeAreaView>

  return <SafeAreaView style={styles.screen}>
    <View style={styles.header}>
      <View style={styles.spread}>
        {screen.kind === 'project' || screen.kind === 'task' ? <Button label="返回" disabled={busy || Boolean(retry)} onPress={goBack} />
          : <Text style={styles.muted}>ForgeDesk</Text>}
        <Button label="解除配对" disabled={busy || Boolean(retry)} onPress={() => {
          Alert.alert('解除手机配对？', '可重新扫码连接。要撤销设备权限，请在桌面设置中操作。', [
            { text: '取消', style: 'cancel' }, { text: '解除配对', style: 'destructive', onPress: () => void disconnect() }
          ])
        }} />
      </View>
      <Text accessibilityRole="header" style={styles.title}>{heading}</Text>
      <Text style={[styles.muted, desk.online && { color: colors.success }]}>
        {refreshingText}{data?.status.computerName ? ' · ' + data.status.computerName : ''}
        {!desk.online && desk.refreshed !== null ? ' · 上次更新 ' + new Date(desk.refreshed).toLocaleTimeString() : ''}
      </Text>
    </View>
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={desk.loading} onRefresh={() => void desk.refresh()} />}>
      {desk.error ? <Text accessibilityRole="alert" style={styles.error}>{desk.error}</Text> : null}
      {issue && !draft ? <Text accessibilityRole="alert" style={styles.error}>{issue}</Text> : null}
      {retryOperation && !draft ? <Button label="重试上次保存" primary disabled={!desk.online || busy} onPress={retryOperation} /> : null}
      {!data && desk.loading ? <ActivityIndicator /> : null}
      {screen.kind === 'projects' || screen.kind === 'tasks'
        ? <Field label={screen.kind === 'projects' ? '搜索项目' : '搜索任务'} value={search} onChangeText={setSearch} /> : null}
      {screen.kind === 'tasks' && data?.status.taskWorkspaceReady ? <>
        <Picker label="状态" clearable={false} items={filters} selected={[filter]} onChange={ids => { setFilter((ids[0] ?? '') as TaskFilter); setOffset(0) }} />
        <Picker label="按关联项目筛选" items={choices} selected={projectFilter ? [projectFilter] : []}
          onChange={ids => { setProjectFilter(ids[0]); setOffset(0) }} />
        <Button label="新建任务" primary disabled={!editable} onPress={() => edit({ type: 'task', patch: { title: '' } })} />
      </> : null}
      {screen.kind !== 'projects' && data && !data.status.taskWorkspaceReady
        ? <Text style={styles.muted}>请先在电脑上打开「任务」，完成任务工作区初始化。</Text> : null}
      {data?.projects?.items.map(item => <Card key={item.id} onPress={() => navigate({ kind: 'project', id: item.id })}>
        <Text style={styles.heading}>{item.name}</Text>
        {item.archived ? <Text style={styles.chip}>已归档</Text> : null}
        {item.owner ? <Text style={styles.muted}>{item.owner}</Text> : null}
        {item.description ? <Text style={styles.muted} numberOfLines={2}>{item.description}</Text> : null}
      </Card>)}
      {project ? <>
        <Card>
          {project.archived ? <Text style={styles.chip}>已归档</Text> : null}
          <Text style={styles.text}>{project.owner ? '负责人 · ' + project.owner : '未填写负责人'}</Text>
          <Text style={styles.muted}>{project.description || '暂无描述'}</Text>
          <Button label="编辑项目" disabled={!editable} onPress={() => edit({ type: 'project', base: project, patch: {} })} />
        </Card>
        {screen.kind === 'project' ? <ProjectGitCard git={data?.projectGit} offset={screen.gitOffset ?? 0}
          goTo={gitOffset => setScreen({ ...screen, gitOffset })}
          openHistory={(repositoryId, name) => setGitHistory({ projectId: screen.id, repositoryId, name })} /> : null}
        <View style={styles.spread}>
          <Text style={styles.heading}>关联任务</Text>
          <Button label="新建任务" disabled={!editable || !data?.status.taskWorkspaceReady || project.archived}
            onPress={() => edit({ type: 'task', patch: { title: '', projectIds: [project.id] } })} />
        </View>
      </> : null}
      {data?.tasks?.items.map(item => <TaskCard key={item.id} task={item} people={people}
        open={() => navigate({ kind: 'task', id: item.id, ...(screen.kind === 'project' ? { fromProject: screen.id } : {}) })} />)}
      {task ? <Card>
        <View style={styles.row}>
          <Text style={styles.chip}>{task.done ? '已完成' : '未完成'}</Text>
          {task.overdue ? <Text style={styles.error}>已逾期</Text> : null}
        </View>
        <Text style={styles.text}>{task.description || '暂无任务描述'}</Text>
        <Text style={styles.muted}>负责人 · {people.find(person => person.id === task.ownerId)?.name ?? '未指定'}</Text>
        <Text style={styles.muted}>优先级 · {priorityNames[task.priority]}</Text>
        <Text style={styles.muted}>截止日期 · {taskDateLabel(task.dueDate)}</Text>
        <Text style={styles.muted}>关联项目 · {choices.filter(item => task.projectIds.includes(item.id)).map(item => item.name).join('、') || '无'}</Text>
        <View style={styles.row}>
          <Button label="编辑任务" disabled={!editable} onPress={() => edit({ type: 'task', base: task, patch: {} })} />
          <Button primary label={task.done ? '重开任务' : '完成任务'} disabled={!editable} onPress={() => {
            if (!task.done && task.incompleteChildren) confirmCompletion(task)
            else updateCompletion(task)
          }} />
        </View>
      </Card> : null}
      {page && !page.items.length ? <Text style={styles.muted}>{project ? '暂无关联任务' : projectTab ? '没有匹配的项目' : '没有匹配的任务'}</Text> : null}
      {page && (offset > 0 || page.nextOffset !== null) ? <View style={styles.spread}>
        <Button label="上一页" disabled={offset === 0} onPress={() => setOffset(Math.max(0, offset - 50))} />
        <Text style={styles.muted}>第 {Math.floor(offset / 50) + 1} 页</Text>
        <Button label="下一页" disabled={page.nextOffset === null} onPress={() => setOffset(page.nextOffset ?? offset)} />
      </View> : null}
    </ScrollView>
    <View style={styles.tabBar}>
      {(['projects', 'tasks'] as const).map(tab => {
        const selected = tab === 'projects' ? projectTab : !projectTab
        return <Pressable key={tab} style={[styles.tab, selected && styles.tabActive]} accessibilityRole="tab"
          accessibilityState={{ selected, disabled: busy || Boolean(retry) }}
          disabled={busy || Boolean(retry)}
          onPress={() => { setSearch(''); setQuery(''); navigate({ kind: tab }) }}>
          <Text style={[styles.text, selected && styles.selectedText]}>{tab === 'projects' ? '项目' : '任务'}</Text>
        </Pressable>
      })}
    </View>
    {draft ? <WorkspaceEditor draft={draft} update={setDraft} offline={!desk.online} locked={Boolean(retry)} busy={busy}
      retry={retryOperation} error={issue} projects={choices} people={people} rebase={rebase}
      onSave={saveDraft} onClose={() => { setDraft(null); setIssue(''); setBlockedByConflict(false) }} /> : null}
    {gitHistory ? <GitHistory target={gitHistory} credential={credential} onClose={() => setGitHistory(null)} onRevoked={disconnect} /> : null}
  </SafeAreaView>
}
