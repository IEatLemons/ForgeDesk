import { message } from './app-message'
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Input,
  List,
  Modal,
  Popconfirm,
  Progress,
  Select,
  Space,
  Spin,
  Tag,
  Typography
} from 'antd'
import {
  ArrowLeftOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  DownloadOutlined,
  LinkOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SwapOutlined,
  UserAddOutlined
} from '@ant-design/icons'
import { useEffect, useMemo, useState } from 'react'
import type { CodexUncommittedAlert } from './data'
import type { AppRoute } from './workspace-navigation'
import { useForgeDeskStore } from './store'
import { AiDashboard } from './ai-dashboard'
import { AiChatPanel } from './ai-chat-panel'
import { CockpitImportDialog } from './cockpit-import-dialog'
import { CodexApiSettingsCard } from './codex-api-settings-card'
import { AiServicesPanel } from './ai-services-panel'
import { CodexWorkspacePanel } from './codex-workspace-panel'
import { CursorWorkspacePanel } from './cursor-workspace-panel'
import { getErrorMessage } from './error-messages'

export type CodexWorkspaceTarget = {
  id: number
  focusAlert?: CodexUncommittedAlert | null
  focusSessionId?: string
  tab?: 'accounts' | 'projects' | 'cursor' | 'services' | 'activity' | 'dashboard'
  projectFilter?: string
}

type AiToolsLocation = {
  page: 'dashboard' | 'services' | 'accounts' | 'projects' | 'cursor' | 'activity' | 'codex-tasks'
  taskId?: string
  projectFilter?: string
  directoryKey?: string
  target?: CodexWorkspaceTarget
}

function workspaceLocation(target: CodexWorkspaceTarget): AiToolsLocation {
  return { page: target.focusAlert?.providerId === 'cursor' ? 'cursor' : target.tab ?? 'projects', target, projectFilter: target.projectFilter }
}

type AiToolsPanelProps = {
  view?: 'accounts'
  embedded?: boolean
  onOpenAiSettings?: () => void
  onOpenAssistant?: (id?: string) => void
  onAiSettingsChanged?: () => void | Promise<unknown>
  projectId: string | null
  projectPath: string
  onOpenTerminal?: () => void
  onOpenDirectoryTerminal?: (cwd: string) => void
  onOpenForgeProject?: (id: string) => void
  codexWorkspaceTarget?: CodexWorkspaceTarget | null
  onCodexWorkspaceTargetHandled?: () => void
}

function formatDate(value: string): string {
  if (!value) return '未记录'
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString() : value
}

function formatRenewalDate(value: string): string {
  return value ? value.replaceAll('-', '/') : '未设置'
}

function formatPlan(value: string | undefined): string {
  return value ? value.replaceAll('_', ' ').toUpperCase() : '未知'
}

function windowLabel(window: QuotaWindow): string {
  const duration = window.windowDurationMins
  if (duration === null) return window.label === 'primary' ? 'Primary' : window.label === 'secondary' ? 'Secondary' : window.label
  if (duration >= 60 * 24 * 3) return `${window.label === 'primary' ? 'Primary' : 'Secondary'} · ${Math.round(duration / (60 * 24))} 天窗口`
  if (duration >= 60) return `${window.label === 'primary' ? 'Primary' : 'Secondary'} · ${Math.round(duration / 60)} 小时窗口`
  return `${window.label === 'primary' ? 'Primary' : 'Secondary'} · ${duration} 分钟窗口`
}

function formatTokenCount(value: string | null | undefined): string {
  if (!value) return '未知'
  const number = Number(value)
  return Number.isSafeInteger(number) ? number.toLocaleString() : value
}

function quotaSourceLabel(snapshot: QuotaSnapshot | null | undefined): string {
  if (!snapshot) return '不可用'
  if (snapshot.source === 'app-server') return snapshot.status === 'unknown' ? '官方未提供' : '实时 · Codex App Server'
  if (snapshot.source === 'session') return '本地 Codex 记录'
  if (snapshot.source === 'cache') return 'ForgeDesk 缓存'
  if (snapshot.source === 'auth') return '本地登录信息'
  return '不可用'
}

function quotaSourceColor(snapshot: QuotaSnapshot | null | undefined): string | undefined {
  if (!snapshot) return undefined
  if (snapshot.status === 'reauth-required') return 'orange'
  if (snapshot.source === 'app-server' && snapshot.status === 'available') return 'green'
  if (snapshot.source === 'session') return 'blue'
  if (snapshot.source === 'cache') return 'gold'
  if (snapshot.status === 'error') return 'red'
  return undefined
}

function quotaProgressColor(remainingPercent: number): string {
  if (remainingPercent <= 10) return '#ff4d4f'
  if (remainingPercent <= 30) return '#faad14'
  return '#3867f2'
}

function quotaResetLabel(window: QuotaWindow): string {
  return window.resetAt ? `重置：${formatDate(window.resetAt)}` : '重置时间未知'
}

function QuotaWindowProgress({ window, compact = false }: { window: QuotaWindow; compact?: boolean }): JSX.Element {
  const remainingPercent = window.remainingPercent
  return (
    <div className={`ai-quota-window${compact ? ' is-compact' : ''}`}>
      <div className="ai-quota-window-heading">
        <span>{windowLabel(window)}</span>
        <strong>{remainingPercent === null ? '未知' : `${remainingPercent}%`}</strong>
      </div>
      {remainingPercent === null ? (
        <div className="ai-quota-progress ai-quota-progress-unknown" aria-label="配额未知" />
      ) : (
        <Progress
          className="ai-quota-progress"
          percent={remainingPercent}
          showInfo={false}
          size={compact ? 'small' : 'default'}
          strokeColor={quotaProgressColor(remainingPercent)}
        />
      )}
      <div className="ai-quota-window-meta">
        <span>{window.usedPercent === null ? '已用未知' : `已用 ${window.usedPercent}%`}</span>
        <span>{quotaResetLabel(window)}</span>
      </div>
    </div>
  )
}

function AccountUsageSummary({ quota, compact = false }: { quota: QuotaSnapshot | null | undefined; compact?: boolean }): JSX.Element {
  const windows = [quota?.primary, quota?.secondary].filter((window): window is QuotaWindow => Boolean(window))
  if (windows.length === 0) {
    return (
      <div className={`ai-account-usage-summary is-empty${compact ? ' is-compact' : ''}`}>
        <span>剩余配额</span>
        <strong>未知</strong>
        <Typography.Text type="secondary">{quota?.message || '等待 Codex 返回真实配额数据'}</Typography.Text>
      </div>
    )
  }
  return (
    <div className={`ai-account-usage-summary${compact ? ' is-compact' : ''}`}>
      {windows.map((window) => <QuotaWindowProgress key={`${window.label}-${window.windowDurationMins ?? 'unknown'}`} window={window} compact={compact} />)}
    </div>
  )
}

export function AiToolsPanel({ projectId, projectPath, onOpenTerminal, codexWorkspaceTarget, onCodexWorkspaceTargetHandled, view, embedded, onOpenAiSettings, onOpenAssistant, onAiSettingsChanged, onOpenDirectoryTerminal, onOpenForgeProject }: AiToolsPanelProps): JSX.Element {
  const [provider, setProvider] = useState<AiProviderRuntimeSnapshot | null>(null)
  const [accounts, setAccounts] = useState<CodexAccountRegistryView | null>(null)
  const [apiService, setApiService] = useState<CodexApiServiceView | null>(null)
  const [quotaByAccountId, setQuotaByAccountId] = useState<Record<string, QuotaSnapshot | null>>({})
  const [bindings, setBindings] = useState<AiProjectResourceLink[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [providerAction, setProviderAction] = useState(false)
  const [accountAction, setAccountAction] = useState('')
  const [accountDrawer, setAccountDrawer] = useState<CodexManagedAccount | null>(null)
  const [renewalDateInput, setRenewalDateInput] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [cockpitImportOpen, setCockpitImportOpen] = useState(false)
  const [accountSearch, setAccountSearch] = useState('')
  const [planFilter, setPlanFilter] = useState('all')
  const [importName, setImportName] = useState('')
  const [importPath, setImportPath] = useState('')
  const projects = useForgeDeskStore(state => state.projects)
  const [location, setLocation] = useState<AiToolsLocation>(() => codexWorkspaceTarget ? workspaceLocation(codexWorkspaceTarget) : { page: 'dashboard' })
  const page = view ?? location.page
  const activeCodexTarget = location.target

  const activeAccount = useMemo(
    () => accounts?.accounts.find((account) => account.active) ?? null,
    [accounts]
  )

  async function refreshProvider(): Promise<void> {
    if (!window.forgeDesk) return
    const providers = await window.forgeDesk.listAiProviders()
    setProvider(providers.find((item) => item.id === 'codex') ?? null)
  }

  async function refreshAccounts(forceRefresh = false, includeLive = true): Promise<void> {
    if (!window.forgeDesk) return
    const registry = await window.forgeDesk.listCodexAccounts()
    setAccounts(registry)
    if (!includeLive) return
    const snapshots = await window.forgeDesk.listAiProviderAccountSnapshots({ providerId: 'codex', refresh: forceRefresh })
    const liveByAccountId = new Map(snapshots.map((snapshot) => [snapshot.account.id, snapshot.live]))
    setAccounts((current) => current ? {
      ...current,
      accounts: current.accounts.map((account) => {
        const live = liveByAccountId.get(account.id)
        return live ? { ...account, email: live.email || account.email, planType: live.planType || account.planType } : account
      })
    } : registry)
    setQuotaByAccountId(Object.fromEntries(snapshots.map((snapshot) => [snapshot.account.id, snapshot.live.quota])))
  }

  async function refreshApiService(): Promise<void> {
    if (!window.forgeDesk) return
    setApiService(await window.forgeDesk.getCodexApiService())
  }

  async function refreshQuota(nextAccountId?: string, showError = false, forceRefresh = false): Promise<void> {
    if (!window.forgeDesk) return
    const accountId = nextAccountId || activeAccount?.id
    if (!accountId) return
    try {
      const next = await window.forgeDesk.getAiProviderQuota({ providerId: 'codex', accountId, refresh: forceRefresh })
      setQuotaByAccountId((current) => ({ ...current, [accountId]: next }))
    } catch (error) {
      setQuotaByAccountId((current) => ({ ...current, [accountId]: null }))
      if (showError) message.warning(`读取 Codex 配额失败：${getErrorMessage(error)}`)
    }
  }

  async function refreshAll(showMessage = false): Promise<void> {
    if (!window.forgeDesk) return
    setRefreshing(true)
    try {
      await Promise.all([refreshProvider(), refreshAccounts(showMessage), refreshApiService()])
      if (projectId) {
        setBindings(await window.forgeDesk.listAiProjectResourceLinks({ projectId, providerId: 'codex' }))
      } else {
        setBindings([])
      }
      if (showMessage) message.success('AI 工具状态已刷新')
    } catch (error) {
      message.warning(`刷新 AI 工具状态失败：${getErrorMessage(error)}`)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    if (page === 'accounts') void refreshAll()
  }, [projectId, page])

  useEffect(() => {
    if (page !== 'accounts') return
    return window.forgeDesk?.onCodexConfigurationChanged(() => {
      void Promise.allSettled([refreshAccounts(false, false), refreshApiService()])
    })
  }, [page])

  useEffect(() => {
    if (!codexWorkspaceTarget) return
    setLocation(workspaceLocation(codexWorkspaceTarget))
    onCodexWorkspaceTargetHandled?.()
  }, [codexWorkspaceTarget, onCodexWorkspaceTargetHandled])

  function navigateDashboard(route: AppRoute): void {
    if (route.scope !== 'global') return
    if (route.area === 'settings' && route.page === 'ai-accounts') {
      setLocation({ page: 'accounts' })
      return
    }
    if (route.area !== 'ai') return
    switch (route.page) {
      case 'dashboard':
        setLocation({ page: 'dashboard', projectFilter: route.projectFilter })
        break
      case 'codex-projects':
        setLocation({ page: 'projects', projectFilter: route.projectFilter, target: { id: Date.now(), focusSessionId: route.entityId } })
        break
      case 'activity':
      case 'directories':
        setLocation({ page: route.page === 'activity' ? 'activity' : 'cursor', projectFilter: route.projectFilter, directoryKey: route.entityId })
        break
      case 'services':
        setLocation({ page: 'services' })
        break
      case 'assistant':
        onOpenAssistant?.(route.projectFilter)
        break
      case 'codex-tasks':
        setLocation({ page: 'codex-tasks', taskId: route.entityId, projectFilter: route.projectFilter })
        break
    }
  }

  function openDashboardAlert(alert: CodexUncommittedAlert): void {
    setLocation(workspaceLocation({ id: Date.now(), focusAlert: alert }))
  }

  function backToDashboard(): void {
    setLocation({ page: 'dashboard' })
  }

  function renderCodexTabs(): JSX.Element {
    return <Space.Compact>
      <Button type={page === 'projects' ? 'primary' : 'default'} onClick={() => setLocation({ page: 'projects', projectFilter: location.projectFilter })}>Codex</Button>
      <Button type={page === 'activity' || page === 'cursor' ? 'primary' : 'default'} onClick={() => setLocation({ page: 'activity', projectFilter: location.projectFilter })}>Cursor</Button>
      <Button type={page === 'accounts' ? 'primary' : 'default'} onClick={() => setLocation({ page: 'accounts' })}>账户与设置</Button>
    </Space.Compact>
  }

  async function openCodex(): Promise<void> {
    if (!window.forgeDesk) return
    setProviderAction(true)
    try {
      const result = await window.forgeDesk.openAiProvider({ providerId: 'codex', projectPath })
      if (result.mode === 'app') message.success('已打开 Codex 官方应用')
      else if (result.mode === 'cli') {
        message.success('已在 ForgeDesk 终端中启动 Codex CLI')
        onOpenTerminal?.()
      } else {
        message.info('未检测到 Codex，已打开官方安装页面')
      }
      await refreshProvider()
    } catch (error) {
      message.error(`打开 Codex 失败：${getErrorMessage(error)}`)
    } finally {
      setProviderAction(false)
    }
  }

  async function bindCurrentProject(): Promise<void> {
    if (!window.forgeDesk || !projectId || !projectPath) {
      message.warning('请先选择一个项目')
      return
    }
    try {
      setBindings(await window.forgeDesk.saveAiProjectResourceLinks({ projectId, providerId: 'codex', resourcePaths: [...bindings.map((binding) => binding.resourcePath), projectPath] }))
      message.success('当前项目已绑定 Codex')
    } catch (error) {
      message.error(`绑定项目失败：${getErrorMessage(error)}`)
    }
  }

  async function chooseImportFile(): Promise<void> {
    if (!window.forgeDesk) return
    const selected = await window.forgeDesk.selectFile()
    if (selected) setImportPath(selected)
  }

  async function importAccount(): Promise<void> {
    if (!window.forgeDesk || !importPath.trim()) {
      message.warning('请选择 Codex 认证文件或 profile 目录')
      return
    }
    setAccountAction('import')
    try {
      setAccounts(await window.forgeDesk.importCodexAccount({ name: importName.trim() || undefined, sourcePath: importPath.trim() }))
      setImportOpen(false)
      setImportName('')
      setImportPath('')
      message.success('Codex 账户已导入')
      await refreshAccounts(true)
      await refreshApiService()
    } catch (error) {
      message.error(`导入 Codex 账户失败：${getErrorMessage(error)}`)
    } finally {
      setAccountAction('')
    }
  }

  async function createAccount(): Promise<void> {
    if (!window.forgeDesk) return
    setAccountAction('create')
    try {
      const previous = new Set(accounts?.accounts.map((account) => account.id) ?? [])
      const registry = await window.forgeDesk.createCodexAccount()
      const account = registry.accounts.find((item) => !previous.has(item.id))
      setAccounts(registry)
      await refreshAccounts(false)
      if (!account) throw new Error('新 Codex 账户 profile 创建失败')
      await window.forgeDesk.openCodexAccountLogin(account.id)
      message.success(`已为「${account.name}」打开登录终端`)
    } catch (error) {
      message.error(`创建 Codex 账户失败：${getErrorMessage(error)}`)
    } finally {
      setAccountAction('')
    }
  }

  async function accountLogin(account: CodexManagedAccount): Promise<void> {
    if (!window.forgeDesk) return
    setAccountAction(`login:${account.id}`)
    try {
      await window.forgeDesk.openCodexAccountLogin(account.id)
      message.success(`已为「${account.name}」打开登录终端`)
    } catch (error) {
      message.error(`打开登录终端失败：${getErrorMessage(error)}`)
    } finally {
      setAccountAction('')
    }
  }

  async function activateAccount(account: CodexManagedAccount): Promise<void> {
    if (!window.forgeDesk) return
    setAccountAction(`activate:${account.id}`)
    try {
      setAccounts(await window.forgeDesk.activateCodexAccount(account.id))
      await refreshApiService()
      await refreshQuota(account.id, true, true)
      message.success(`已切换到「${account.name}」`)
    } catch (error) {
      message.error(`切换账户失败：${getErrorMessage(error)}`)
    } finally {
      setAccountAction('')
    }
  }

  async function verifyAccount(account: CodexManagedAccount): Promise<void> {
    if (!window.forgeDesk) return
    setAccountAction(`verify:${account.id}`)
    try {
      const status = await window.forgeDesk.verifyCodexAccount(account.id)
      if (status.usable) message.success(`${account.name} 验证成功`)
      else message.warning(`${account.name} 暂不可用：${status.message}`)
      await refreshAccounts(true)
    } catch (error) {
      message.error(`验证账户失败：${getErrorMessage(error)}`)
    } finally {
      setAccountAction('')
    }
  }

  async function removeAccount(account: CodexManagedAccount): Promise<void> {
    if (!window.forgeDesk) return
    setAccountAction(`remove:${account.id}`)
    try {
      setAccounts(await window.forgeDesk.removeCodexAccount(account.id))
      await refreshAccounts(false)
      await refreshApiService()
      message.success('账户已从 ForgeDesk 移除')
    } catch (error) {
      message.error(`移除账户失败：${getErrorMessage(error)}`)
    } finally {
      setAccountAction('')
    }
  }

  async function saveRenewalDate(): Promise<void> {
    if (!window.forgeDesk || !accountDrawer) return
    setAccountAction(`renewal:${accountDrawer.id}`)
    try {
      const registry = await window.forgeDesk.updateCodexAccountRenewalDate(accountDrawer.id, { subscriptionRenewsAt: renewalDateInput })
      const updatedAccount = registry.accounts.find((account) => account.id === accountDrawer.id) || null
      setAccounts(registry)
      setAccountDrawer(updatedAccount)
      setRenewalDateInput(updatedAccount?.subscriptionRenewsAt || '')
      message.success(renewalDateInput ? '续费日期已保存' : '续费日期已清除')
    } catch (error) {
      message.error(`保存续费日期失败：${getErrorMessage(error)}`)
    } finally {
      setAccountAction('')
    }
  }

  if (page === 'dashboard') {
    return <AiDashboard projects={projects} projectFilter={location.projectFilter} onNavigate={navigateDashboard} onOpenAlert={openDashboardAlert} />
  }

  if (page === 'services') {
    return <section className="workspace-section ai-tools-shell">
      <div><Button icon={<ArrowLeftOutlined />} onClick={backToDashboard}>返回 AI 工作台</Button></div>
      <AiServicesPanel onOpenSettings={onOpenAiSettings ?? (() => message.info('请从设置中打开模型配置'))} />
    </section>
  }

  if (page === 'codex-tasks') {
    return <AiChatPanel initialTaskId={location.taskId} usesCustomTitleBar={false}
      onBack={() => setLocation({ page: 'projects', projectFilter: location.projectFilter })}
      onOpenAiSettings={() => setLocation({ page: 'accounts' })} />
  }

  if (page !== 'accounts') {
    return (
      <section className="workspace-section ai-tools-shell ai-codex-workspace-shell">
        <div className="workspace-section-header">
          <div>
            <Button type="link" icon={<ArrowLeftOutlined />} onClick={backToDashboard}>返回 AI 工作台</Button>
            <Typography.Title level={2}>{page === 'projects' ? 'Codex' : 'Cursor'}</Typography.Title>
            <div className="ai-codex-tabs">{renderCodexTabs()}
              {page === 'projects' && <Button onClick={() => setLocation({ page: 'codex-tasks', projectFilter: location.projectFilter })}>编程对话记录</Button>}
            </div>
          </div>
        </div>
        {page === 'projects'
          ? <CodexWorkspacePanel projectFilter={location.projectFilter} focusAlert={activeCodexTarget?.focusAlert}
              focusSessionId={activeCodexTarget?.focusSessionId} focusRequestId={activeCodexTarget?.id}
              onOpenDirectoryTerminal={onOpenDirectoryTerminal} onOpenForgeProject={onOpenForgeProject} />
          : <CursorWorkspacePanel view={page === 'activity' ? 'activity' : 'directories'} projectFilter={location.projectFilter} focusDirectoryKey={location.directoryKey}
              onViewChange={next => setLocation({ page: next === 'activity' ? 'activity' : 'cursor', projectFilter: location.projectFilter })}
              focusAlert={activeCodexTarget?.focusAlert} focusRequestId={activeCodexTarget?.id}
              onOpenDirectoryTerminal={onOpenDirectoryTerminal} onOpenForgeProject={onOpenForgeProject} />}
      </section>
    )
  }

  if (loading) {
    return <div className="loading-panel"><Spin /></div>
  }

  return (
    <section className="workspace-section ai-tools-shell">
      {!embedded ? <div className="workspace-section-header">
        <div>
          {!view ? <Button type="link" icon={<ArrowLeftOutlined />} onClick={backToDashboard}>返回 AI 工作台</Button> : null}
          <Typography.Title level={2}>Codex</Typography.Title>
          <Typography.Paragraph type="secondary">账户、配额与本机 API 服务集中在账户管理区，软件状态提供快捷入口，项目绑定位于底部。</Typography.Paragraph>
          {!view ? <div className="ai-codex-tabs">{renderCodexTabs()}</div> : null}
        </div>
        <Button icon={<ReloadOutlined />} loading={refreshing} onClick={() => void refreshAll(true)}>刷新状态</Button>
      </div> : null}

      {!embedded ? <Card
        title="Codex 软件信息"
        className="ai-software-card"
        extra={
          <Button type="primary" icon={<PlayCircleOutlined />} loading={providerAction} onClick={() => void openCodex()}>
            {provider?.installed ? '打开 Codex' : '安装 Codex'}
          </Button>
        }
      >
        <div className="ai-software-card-layout">
          <div className="ai-software-card-identity">
            <div className="ai-provider-icon"><SafetyCertificateOutlined /></div>
            <div>
              <Space wrap size={[8, 4]}>
                <Typography.Text strong>Codex</Typography.Text>
                <Tag color={provider?.installed ? 'green' : 'default'}>{provider?.installed ? '已安装' : '未安装'}</Tag>
                {provider?.authenticated ? <Tag color="blue">已登录</Tag> : <Tag>登录状态未知</Tag>}
              </Space>
              <Typography.Text type="secondary" className="ai-software-card-message">{provider?.message || '正在检测本机 Codex 环境。'}</Typography.Text>
            </div>
          </div>
          <div className="ai-software-card-meta">
            <div><span>版本</span><strong>{provider?.version || '未读取'}</strong></div>
            <div><span>启动方式</span><strong>{provider?.command || '自动识别'}</strong></div>
          </div>
        </div>
      </Card> : null}

      <CodexApiSettingsCard service={apiService} onRefresh={refreshApiService} onConnected={onAiSettingsChanged} />
      <CockpitImportDialog open={cockpitImportOpen} onClose={() => setCockpitImportOpen(false)} onImported={async () => { await refreshAccounts(false, false); await refreshApiService() }} />

      <Card
        id="codex-account-management"
        title="Codex 账户管理"
        extra={
          <Space wrap>
            <Button onClick={() => setCockpitImportOpen(true)}>从 Cockpit 导入</Button>
            <Button icon={<DownloadOutlined />} onClick={() => setImportOpen(true)}>导入账户</Button>
            <Button icon={<UserAddOutlined />} loading={accountAction === 'create'} onClick={() => void createAccount()}>创建并登录</Button>
            <Button icon={<ReloadOutlined />} onClick={() => void refreshAccounts(true)}>刷新账户</Button>
          </Space>
        }
      >
        <Space wrap className="codex-account-filters">
          <Input.Search aria-label="搜索 Codex 账号" placeholder="搜索邮箱、团队、备注或标签" allowClear value={accountSearch} onChange={event => setAccountSearch(event.target.value)} />
          <Select aria-label="Codex 套餐筛选" value={planFilter} onChange={setPlanFilter} options={[{ value: 'all', label: '全部套餐' }, ...[...new Set(accounts?.accounts.map(account => account.cockpit?.planType || quotaByAccountId[account.id]?.planType || account.planType || '未知'))].map(value => ({ value, label: value }))]} />
        </Space>
        {accounts?.accounts.length ? (
          <List
            className="ai-account-list"
            dataSource={accounts.accounts.filter(account => (planFilter === 'all' || (account.cockpit?.planType || quotaByAccountId[account.id]?.planType || account.planType || '未知') === planFilter) && [account.name, account.email, account.cockpit?.teamName, account.cockpit?.note, ...(account.cockpit?.tags || [])].join(' ').toLowerCase().includes(accountSearch.toLowerCase())).sort((a, b) => Number(b.active) - Number(a.active))}
            renderItem={(account) => {
              const quota = quotaByAccountId[account.id]
              const snapshotOnly = Boolean(account.cockpit?.quota && !quota?.primary && !quota?.secondary)
              const additionalBuckets = quota?.limitBuckets?.filter((bucket) => bucket.id !== 'codex') || []
              return (
              <List.Item>
                <Card className={`ai-account-card ai-account-card-unified${account.active ? ' active' : ''}`} size="small">
                  <div className="ai-account-card-layout">
                    <div className="ai-account-card-identity">
                      <div className="ai-account-card-heading">
                      <Space wrap>
                        <Typography.Text strong>{account.name}</Typography.Text>
                        {account.active ? <Tag color="blue">当前</Tag> : null}
                        <Tag color={account.available ? 'green' : 'default'}>{account.available ? '有登录凭据' : '待登录'}</Tag>
                      </Space>
                      </div>
                      <Typography.Text type="secondary">{account.email || account.accountIdSuffix || '未读取邮箱'}</Typography.Text>
                      <div className="ai-account-card-facts">
                        <div><span>账户等级</span><strong>{formatPlan(quota?.planType || account.cockpit?.planType || account.planType)}</strong></div>
                        <div><span>最近使用</span><strong>{formatDate(account.lastUsedAt)}</strong></div>
                        <div><span>续费日期</span><strong>{formatRenewalDate(account.subscriptionRenewsAt)}</strong></div>
                      </div>
                      {account.cockpit ? <Space direction="vertical" size={4}>
                        <Tag color="purple">Cockpit 导入</Tag>
                        {account.cockpit.teamName ? <Typography.Text>团队：{account.cockpit.teamName}</Typography.Text> : null}
                        {account.cockpit.subscriptionExpiresAt ? <Typography.Text>订阅到期（Cockpit）：{formatDate(account.cockpit.subscriptionExpiresAt)}</Typography.Text> : null}
                        {account.cockpit.note ? <Typography.Text type="secondary">备注：{account.cockpit.note}</Typography.Text> : null}
                        <Space wrap>{account.cockpit.tags.map(tag => <Tag key={tag}>{tag}</Tag>)}</Space>
                      </Space> : null}
                      <Space wrap className="ai-account-card-actions">
                        <Button size="small" onClick={() => { setAccountDrawer(account); setRenewalDateInput(account.subscriptionRenewsAt) }}>详情</Button>
                        {!account.active ? <Button size="small" icon={<SwapOutlined />} loading={accountAction === `activate:${account.id}`} onClick={() => void activateAccount(account)}>切换</Button> : null}
                        <Button size="small" icon={<LinkOutlined />} loading={accountAction === `login:${account.id}`} onClick={() => void accountLogin(account)}>登录</Button>
                        <Button size="small" icon={<CheckCircleOutlined />} loading={accountAction === `verify:${account.id}`} onClick={() => void verifyAccount(account)}>验证</Button>
                        {account.source !== 'local' ? <Popconfirm title="从 ForgeDesk 移除这个账户？" onConfirm={() => void removeAccount(account)}>
                          <Button size="small" danger icon={<DeleteOutlined />} loading={accountAction === `remove:${account.id}`}>移除</Button>
                        </Popconfirm> : null}
                      </Space>
                    </div>
                    <div className="ai-account-quota">
                      <div className="ai-account-quota-heading">
                        <span>剩余配额</span>
                        <Space size={6} wrap>
                          <Tag color={snapshotOnly ? 'default' : quotaSourceColor(quota)}>{snapshotOnly ? 'Cockpit 快照 · 非实时' : quotaSourceLabel(quota)}</Tag>
                          {!snapshotOnly ? <Typography.Text type="secondary">{quota?.checkedAt ? `更新于 ${formatDate(quota.checkedAt)}` : '尚未读取'}</Typography.Text> : null}
                        </Space>
                      </div>
                      {!snapshotOnly ? <AccountUsageSummary quota={quota} /> : null}
                      {account.cockpit?.quota ? <div className="cockpit-imported-quota">
                        <Space wrap><Tag>来源：Cockpit 快照</Tag><Typography.Text type="secondary">{account.cockpit.quota.checkedAt ? formatDate(account.cockpit.quota.checkedAt) : '同步时间未知'} · 仅供参考</Typography.Text></Space>
                        {[['Hourly', account.cockpit.quota.hourlyRemaining, account.cockpit.quota.hourlyResetAt], ['Weekly', account.cockpit.quota.weeklyRemaining, account.cockpit.quota.weeklyResetAt]].map(([label, remaining, resetAt]) => <div key={String(label)}>
                          <Typography.Text>{label} 剩余：{remaining === null ? '未提供' : `${remaining}%`}</Typography.Text>
                          {typeof remaining === 'number' ? <Progress percent={remaining} size="small" strokeColor={quotaProgressColor(remaining)} /> : null}
                          <Typography.Text type="secondary">重置：{resetAt ? formatDate(String(resetAt)) : '未提供'}</Typography.Text>
                        </div>)}
                        <Typography.Text>可用重置：{account.cockpit.quota.resetCredits ?? '未提供'}{account.cockpit.quota.resetCreditsExpireAt ? ` · 最近到期 ${formatDate(account.cockpit.quota.resetCreditsExpireAt)}` : ''}</Typography.Text>
                      </div> : null}
                      {quota?.credits ? <Typography.Text type="secondary">Credits：{quota.credits.balance || (quota.credits.unlimited ? '无限' : quota.credits.hasCredits === false ? '无' : '未知')}{quota.credits.availableCount !== null ? ` · 可用重置 ${quota.credits.availableCount}` : ''}</Typography.Text> : null}
                      {quota?.usage?.summary ? <div className="ai-account-usage-stats"><span>累计 Token <strong>{formatTokenCount(quota.usage.summary.lifetimeTokens)}</strong></span><span>连续使用 <strong>{quota.usage.summary.currentStreakDays || '未知'} 天</strong></span></div> : null}
                      {additionalBuckets.length ? <div className="ai-account-additional-limits">{additionalBuckets.map((bucket) => <div key={bucket.id}><span>{bucket.name || bucket.id}</span>{bucket.primary ? <QuotaWindowProgress window={bucket.primary} compact /> : <Typography.Text type="secondary">官方未提供窗口</Typography.Text>}</div>)}</div> : null}
                      <Typography.Text type="secondary">{quota?.message || (snapshotOnly ? '点击“刷新账户”读取当前额度；以上为导入时的历史数据。' : '等待 Codex 返回真实配额数据。')}</Typography.Text>
                      {quota?.status === 'reauth-required' ? <Button size="small" icon={<LinkOutlined />} loading={accountAction === `login:${account.id}`} onClick={() => void accountLogin(account)}>重新登录并刷新</Button> : null}
                    </div>

                  </div>
                </Card>
              </List.Item>
              )
            }}
          />
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={accounts?.message || '还没有 Codex 账户'} />
        )}
      </Card>

      {projectId ? <Card title="Codex 项目" extra={bindings.length ? <Tag color="green">已绑定 {bindings.length}</Tag> : <Tag>未绑定</Tag>}>
        {projectId ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Typography.Text>{projectPath || '当前项目目录未设置'}</Typography.Text>
            <Typography.Text type="secondary">绑定关系只保存在 ForgeDesk，不会写入 Codex 私有项目数据。</Typography.Text>
            <Button icon={<LinkOutlined />} onClick={() => void bindCurrentProject()}>
              {bindings.length ? '添加当前项目目录' : '绑定当前项目'}
            </Button>
          </Space>
        ) : <Alert type="info" showIcon message="请先在项目模块选择一个项目" />}
      </Card> : null}

      <Drawer title={accountDrawer ? `账户详情 · ${accountDrawer.name}` : '账户详情'} width={420} open={Boolean(accountDrawer)} onClose={() => setAccountDrawer(null)}>
        {accountDrawer ? (
          <>
          <Descriptions column={1} bordered size="small">
            <Descriptions.Item label="名称">{accountDrawer.name}</Descriptions.Item>
            <Descriptions.Item label="来源">{accountDrawer.source === 'local' ? '本机账户' : '导入账户'}</Descriptions.Item>
            <Descriptions.Item label="邮箱">{accountDrawer.email || '未读取'}</Descriptions.Item>
            <Descriptions.Item label="套餐">{quotaByAccountId[accountDrawer.id]?.planType || accountDrawer.planType || '未知'}</Descriptions.Item>
            <Descriptions.Item label="订阅到期 / 续费日期">{formatRenewalDate(accountDrawer.subscriptionRenewsAt)}</Descriptions.Item>
            <Descriptions.Item label="账户 ID">{accountDrawer.accountId || '未读取'}</Descriptions.Item>
            <Descriptions.Item label="Profile 目录">{accountDrawer.codexHome}</Descriptions.Item>
            <Descriptions.Item label="认证方式">{accountDrawer.authMode || '未知'}</Descriptions.Item>
            <Descriptions.Item label="最后更新">{formatDate(accountDrawer.updatedAt)}</Descriptions.Item>
            <Descriptions.Item label="Access Token">{accountDrawer.accessTokenConfigured ? '已配置（已隐藏）' : '未配置'}</Descriptions.Item>
            <Descriptions.Item label="Refresh Token">{accountDrawer.refreshTokenConfigured ? '已配置（已隐藏）' : '未配置'}</Descriptions.Item>
            <Descriptions.Item label="数据来源">{quotaSourceLabel(quotaByAccountId[accountDrawer.id])}</Descriptions.Item>
            <Descriptions.Item label="配额状态">{quotaByAccountId[accountDrawer.id]?.message || '尚未读取'}</Descriptions.Item>
            <Descriptions.Item label="Primary">{quotaByAccountId[accountDrawer.id]?.primary ? `${quotaByAccountId[accountDrawer.id]?.primary?.usedPercent ?? '未知'}% 已使用，${quotaByAccountId[accountDrawer.id]?.primary?.resetAt ? `重置于 ${formatDate(quotaByAccountId[accountDrawer.id]?.primary?.resetAt || '')}` : '重置时间未知'}` : '官方未提供'}</Descriptions.Item>
            <Descriptions.Item label="Secondary">{quotaByAccountId[accountDrawer.id]?.secondary ? `${quotaByAccountId[accountDrawer.id]?.secondary?.usedPercent ?? '未知'}% 已使用，${quotaByAccountId[accountDrawer.id]?.secondary?.resetAt ? `重置于 ${formatDate(quotaByAccountId[accountDrawer.id]?.secondary?.resetAt || '')}` : '重置时间未知'}` : '官方未提供'}</Descriptions.Item>
            {(quotaByAccountId[accountDrawer.id]?.limitBuckets || []).filter((bucket) => bucket.id !== 'codex').map((bucket) => <Descriptions.Item key={bucket.id} label={bucket.name || bucket.id}>{bucket.primary ? `${bucket.primary.usedPercent ?? '未知'}% 已使用${bucket.primary.resetAt ? ` · ${formatDate(bucket.primary.resetAt)}` : ''}` : '官方未提供'}</Descriptions.Item>)}
            <Descriptions.Item label="累计 Token">{formatTokenCount(quotaByAccountId[accountDrawer.id]?.usage?.summary?.lifetimeTokens)}</Descriptions.Item>
          </Descriptions>
          <Space direction="vertical" size={8} style={{ width: '100%', marginTop: 16 }}>
            <Typography.Text strong>维护续费日期</Typography.Text>
            <Input type="date" value={renewalDateInput} onChange={(event) => setRenewalDateInput(event.target.value)} />
            <Space wrap>
              <Button type="primary" loading={accountAction === `renewal:${accountDrawer.id}`} onClick={() => void saveRenewalDate()}>保存续费日期</Button>
              <Button disabled={!accountDrawer.subscriptionRenewsAt && !renewalDateInput} onClick={() => setRenewalDateInput('')}>清空输入</Button>
            </Space>
            <Typography.Text type="secondary">Codex App Server 未提供 ChatGPT 订阅到期日；请按账单中的实际续费日手动记录，配额重置时间不等同于订阅到期。</Typography.Text>
          </Space>
          </>
        ) : null}
      </Drawer>

      <Modal title="导入 Codex 账户" open={importOpen} confirmLoading={accountAction === 'import'} onCancel={() => setImportOpen(false)} onOk={() => void importAccount()} okText="导入">
        <Space direction="vertical" style={{ width: '100%' }}>
          <Input placeholder="账户名称（可选）" value={importName} onChange={(event) => setImportName(event.target.value)} />
          <Input.Search placeholder="选择 Codex 认证 JSON 或 profile 目录" value={importPath} enterButton="选择" onChange={(event) => setImportPath(event.target.value)} onSearch={() => void chooseImportFile()} />
          <Typography.Text type="secondary">ForgeDesk 按 JSON 内容识别单个 Codex 账户，并保存到自己的账户注册表，不会把 token 展示到界面。</Typography.Text>
        </Space>
      </Modal>
    </section>
  )
}
