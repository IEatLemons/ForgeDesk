import { useEffect, useRef, useState } from 'react'
import { Alert, AutoComplete, Button, Empty, Input, Modal, Popconfirm, Select, Space, Spin, Switch, Tooltip, message } from 'antd'
import {
  ArrowDownOutlined, ArrowUpOutlined, CheckCircleFilled, CodeOutlined, DeleteOutlined, EditOutlined,
  ApiOutlined, PlusOutlined, ReloadOutlined, SettingOutlined, ThunderboltFilled
} from '@ant-design/icons'
import {
  aiServiceChoice, aiSourceLabels, cliSources, maxLocalServices,
  type AiServiceCheck, type AiServicePreferences, type AiServiceSnapshot, type AiSource, type LocalModelService
} from '../../shared/ai-services'
import './ai-services-panel.css'

const sourceKeys = Object.keys(aiSourceLabels) as AiSource[]
const errorText = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试'
const sourceName = (source: AiSource, info: AiServiceSnapshot) => source === 'configured' ? '模型配置 · ' + info.configured.label : aiSourceLabels[source]

function ServiceEditor({ initial, initialCheck, onClose, onSubmit }: {
  initial: LocalModelService
  initialCheck?: AiServiceCheck
  onClose: () => void
  onSubmit: (item: LocalModelService, status: AiServiceCheck) => void
}) {
  const [item, setItem] = useState(initial)
  const [check, setCheck] = useState<AiServiceCheck | undefined>(initialCheck)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function change(patch: Partial<LocalModelService>) {
    setCheck(undefined)
    setError('')
    setItem(old => ({ ...old, ...patch }))
  }
  async function inspect(submit: boolean) {
    if (busy) return
    if (!item.name.trim() || !item.baseUrl.trim()) { setError('请填写服务名称和本机地址'); return }
    setBusy(true)
    setError('')
    try {
      const next = { ...item, name: item.name.trim(), baseUrl: item.baseUrl.trim(), model: item.model.trim() }
      const result = await window.forgeDesk.aiServices.checkLocal({ ...next, enabled: true })
      setCheck(result)
      if (submit) onSubmit(next, result)
    } catch (err) { setError(errorText(err)) }
    finally { setBusy(false) }
  }
  return <Modal open title="本地 AI 服务" width={520} onCancel={onClose} onOk={() => void inspect(true)}
    okText="确认" confirmLoading={busy} maskClosable={false} closable={!busy} keyboard={!busy} cancelButtonProps={{ disabled: busy }}>
    <div className="ais-editor">
      <label>服务名称<Input disabled={busy} maxLength={60} placeholder="例如 本机 Qwen" value={item.name} onChange={event => change({ name: event.target.value })} /></label>
      <label>接口协议<Select aria-label="接口协议" disabled={busy} value={item.protocol}
        options={[{ value: 'openai', label: 'OpenAI 兼容' }, { value: 'ollama', label: 'Ollama' }]}
        onChange={protocol => change({ protocol, model: '' })} /></label>
      <label>本机地址<Input disabled={busy} placeholder={item.protocol === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1'}
        maxLength={2048} value={item.baseUrl} onChange={event => change({ baseUrl: event.target.value })} /></label>
      <small>仅限本机免密接口，支持 localhost、127.0.0.1 和 [::1]。请勿填写 API Key。</small>
      <label>模型<AutoComplete disabled={busy} aria-label="模型" placeholder="自动选择检测到的第一个模型" allowClear
        value={item.model} options={check?.models.map(value => ({ value }))}
        onChange={model => { setItem(old => ({ ...old, model: model ?? '' })); setError('') }} /></label>
      <div className="ais-test">
        <Button onClick={() => void inspect(false)} loading={busy}>检测模型</Button>
        {check && <span role="status">{check.models.length ? '检测到 ' + check.models.length + ' 个模型' : check.message}</span>}
      </div>
      {error && <Alert type="error" message={error} showIcon />}
      <small>确认后请在面板保存设置。可先添加暂时离线的服务。</small>
    </div>
  </Modal>
}

function ServiceState({ check, enabled = true }: { check?: AiServiceCheck; enabled?: boolean }) {
  const label = !enabled ? '已停用' : !check ? '待检测' : check.available ? '可用' :
    check.models.length ? '模型缺失' : check.message.includes('在线') ? '无模型' :
      check.message.includes('HTTP') || check.message.includes('协议') ? '接口不匹配' :
        check.message.includes('认证') ? '需要认证' : '未连接'
  return <Tooltip title={enabled ? check?.message : '停用的服务不会参与检测或调用'}>
    <span className={'ais-state' + (enabled && check?.available ? ' is-ready' : '')}>{label}</span>
  </Tooltip>
}

export function AiServicesPanel({ onOpenSettings }: { onOpenSettings: () => void }) {
  const [info, setInfo] = useState<AiServiceSnapshot>()
  const [draft, setDraft] = useState<AiServicePreferences>()
  const [editing, setEditing] = useState<LocalModelService>()
  const [busy, setBusy] = useState<'reading' | 'saving' | null>('reading')
  const [error, setError] = useState('')
  const revision = useRef(0)
  const dirty = JSON.stringify(info?.preferences) !== JSON.stringify(draft)
  async function load(action: 'reading' | 'saving', keep?: AiServicePreferences) {
    const current = ++revision.current
    setBusy(action)
    setError('')
    try {
      const api = window.forgeDesk.aiServices
      const result = action === 'saving' && keep ? await api.save(keep) : await api.inspect(keep)
      if (current !== revision.current) return
      setInfo(result)
      setDraft(action === 'reading' && keep ? keep : result.preferences)
      if (action === 'saving') message.success({ key: 'ai-services-save', content: 'AI 服务设置已保存' })
    } catch (err) {
      if (current === revision.current) setError(errorText(err))
    } finally { if (current === revision.current) setBusy(null) }
  }
  useEffect(() => {
    void load('reading')
    return () => { revision.current++ }
  }, [])
  if (!info || !draft) return <div className="ais-loading">{busy ? <Spin tip="正在检测 AI 服务"><div /></Spin> :
    <Alert type="error" message="无法读取 AI 服务" description={error} action={<Button onClick={() => void load('reading')}>重试</Button>} />}</div>

  const { services, primary, enabled, fallback } = draft
  const selected = aiServiceChoice(draft, info)
  const checks = new Map(info.checks.map(row => [row.id, row]))
  const available = services.filter(service => service.enabled && checks.get(service.id)?.available).length
  const update = (patch: Partial<AiServicePreferences>) => { setDraft({ ...draft, ...patch }); setError('') }
  function move(index: number, offset: number) {
    const copy = [...services]
    copy.splice(index + offset, 0, ...copy.splice(index, 1))
    update({ services: copy })
  }
  function updateService(item: LocalModelService, check: AiServiceCheck) {
    const found = services.some(entry => entry.id === item.id)
    update({ services: found ? services.map(entry => entry.id === item.id ? item : entry) : [...services, item] })
    setInfo({ ...info!, checks: [...info!.checks.filter(row => row.id !== item.id), check] })
    setEditing(undefined)
  }
  const onToggle = (item: LocalModelService) => {
    const next = services.map(entry => entry.id === item.id ? { ...entry, enabled: !entry.enabled } : entry)
    update({ services: next })
    if (!item.enabled) void load('reading', { ...draft, services: next })
  }
  const selectionMessage = !enabled ? '已暂停系统 AI' : !selected ? '暂无可用服务' :
    selected.source !== primary ? '预计使用备用服务' : dirty ? '保存后优先使用' : '系统优先使用'
  const reroute = primary !== 'configured' && fallback
  const at = new Date(info.checkedAt).toLocaleTimeString('zh-CN', { hour12: false })
  return <section className="ais-page">
    <header className="ais-heading">
      <h1>AI 服务</h1>
      <Space wrap>
        <span className="ais-time">{busy === 'reading' ? '正在检测…' : '上次检测 ' + at}</span>
        <Button icon={<ReloadOutlined />} disabled={busy === 'saving'} loading={busy === 'reading'}
          onClick={() => void load('reading', dirty ? draft : undefined)}>重新检测</Button>
        <Button icon={<SettingOutlined />} disabled={dirty || !!busy} onClick={onOpenSettings}>模型配置</Button>
      </Space>
    </header>
    {error && <Alert showIcon type="error" message={error} />}
    <section className="ais-policy">
      <div className="ais-current" role="status">
        <div><ThunderboltFilled /> {selectionMessage}</div>
        <strong>{!enabled ? '已关闭' : selected?.label ?? '检查服务配置'}</strong>
        <span>{!enabled ? '打开开关后保存即可启用' : selected?.model || (selected ? '沿用命令行默认模型' : '检查本机服务、模型或工具安装状态')}</span>
      </div>
      <div className="ais-settings">
        <div className="ais-sources">
          <label>首选服务<Select aria-label="首选服务" value={primary} disabled={!!busy}
            options={sourceKeys.map(value => ({ value, label: sourceName(value, info) }))}
            onChange={value => update({ primary: value, fallback: null })} /></label>
          <label>备用服务<Select aria-label="备用服务" disabled={!!busy || primary === 'configured'} value={fallback ?? 'none'}
            options={[{ value: 'none', label: '不切换' }, ...sourceKeys.filter(value => value !== primary).map(value => ({ value, label: sourceName(value, info) }))]}
            onChange={value => update({ fallback: value === 'none' ? null : value as AiSource })} /></label>
          <label>系统 AI<Switch aria-label="系统 AI" checked={enabled} disabled={!!busy} onChange={value => update({ enabled: value })} /></label>
        </div>
        <div className="ais-save">
          <span>{reroute ? '仅在发送前检测到首选不可用时切换。请求失败后不会转发。' : primary === 'configured' ? '沿用「模型配置」的设置。选择本地模型或命令行工具后可设备用服务。' : '首选不可用时停止请求，不转发到其他服务。'}</span>
          {dirty && <Button type="text" disabled={!!busy} onClick={() => void load('reading')}>撤销</Button>}
          <Button type="primary" disabled={!dirty || busy === 'reading'} loading={busy === 'saving'} onClick={() => void load('saving', draft)}>保存设置</Button>
        </div>
      </div>
    </section>
    <div className="ais-columns">
      <section className="ais-panel">
        <header><h2>本地模型</h2><small>{available} / {services.length} 可用</small>
          <Button icon={<PlusOutlined />} disabled={!!busy || services.length >= maxLocalServices} onClick={() => setEditing({
            id: crypto.randomUUID(), name: '', protocol: 'openai', baseUrl: '', enabled: true, model: ''
          })}>添加服务</Button>
        </header>
        <p>按列表顺序使用首个可用的本机服务。仅检测模型列表，不发送对话。</p>
        {!services.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未添加本地服务" />}
        {services.map((item, index) => {
          const check = checks.get(item.id)
          const model = item.model || (item.enabled && check?.models[0])
          return <div key={item.id} className="ais-row">
            <Switch size="small" aria-label={'启用 ' + item.name} checked={item.enabled} disabled={!!busy} onChange={() => onToggle(item)} />
            <div className="ais-name"><strong>{item.name}</strong><small>{item.baseUrl}</small>
              {model && <small>{item.model ? '指定' : '自动'} · {model}</small>}</div>
            <ServiceState enabled={item.enabled} check={check} />
            <div className="ais-row-actions">
              <Button size="small" type="text" aria-label={'上移 ' + item.name} title="上移" icon={<ArrowUpOutlined />} disabled={!!busy || index === 0} onClick={() => move(index, -1)} />
              <Button size="small" type="text" aria-label={'下移 ' + item.name} title="下移" icon={<ArrowDownOutlined />} disabled={!!busy || index === services.length - 1} onClick={() => move(index, 1)} />
              <Button size="small" type="text" aria-label={'编辑 ' + item.name} title="编辑" icon={<EditOutlined />} disabled={!!busy} onClick={() => setEditing(item)} />
              <Popconfirm title={'从列表移除 ' + item.name + '？'} description="保留本机程序和模型文件。" okText="移除" onConfirm={() => update({ services: services.filter(entry => entry.id !== item.id) })}>
                <Button size="small" type="text" aria-label={'移除 ' + item.name} title="移除" icon={<DeleteOutlined />} disabled={!!busy} />
              </Popconfirm>
            </div>
          </div>
        })}
      </section>
      <aside>
        <section className="ais-panel">
          <header><h2>命令行工具</h2></header>
          {cliSources.map(id => <div className="ais-cli" key={id}>
            <CodeOutlined /><strong>{aiSourceLabels[id]}</strong>
            <span className={checks.get(id)?.available ? 'ais-installed' : ''}>
              {checks.get(id)?.available ? <><CheckCircleFilled /> 已安装</> : '未检测到'}
            </span>
          </div>)}
          <p>仅检查安装状态，不验证登录。命令行工具和 Codex 本地 API 可能连接云端。</p>
        </section>
        <section className="ais-panel ais-scope">
          <header><ApiOutlined /><h2>使用范围</h2></header>
          <p>AI 工作助手使用此处的首选和备用服务，分析任务、项目与监控，生成工作报告。</p>
          <p>这些设置也适用于提交信息、冲突处理、发布与部署建议、月度报告和概览摘要。</p>
          <p>Codex 编程对话、项目会话和系统清理沿用专用 Codex 通道。Cursor 工作目录保持独立。</p>
        </section>
      </aside>
    </div>
    {editing && <ServiceEditor initial={editing} initialCheck={editing.enabled ? checks.get(editing.id) : undefined} onClose={() => setEditing(undefined)} onSubmit={updateService} />}
  </section>
}
