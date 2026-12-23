import { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowDownOutlined, ArrowUpOutlined, CloudServerOutlined, LayoutOutlined,
  LoadingOutlined, PauseOutlined, PlayCircleOutlined, PoweroffOutlined, RedoOutlined, ReloadOutlined, SafetyOutlined
} from '@ant-design/icons'
import type { TerminalHostSample, TerminalMonitorView, TerminalPowerAction } from '../../shared/terminal-host-monitor'
import { message } from './app-message'
import { getErrorMessage } from './error-messages'
import { formatBytes, formatDurationSeconds } from './system-monitor-view'
import { appendHostSample, hostChecks, hostPercent, hostRate, hostTrendPath, hostUsage, watchTerminalHost } from './terminal-host-view'
import './terminal-host-overview.css'

type HostProps = { sessionId: string; visible: boolean; hostLabel?: string; initialView?: TerminalMonitorView }
type State = 'idle' | 'pending' | 'paused' | TerminalHostSample['status']

const powerControls = [
  { action: 'reboot', label: '重启', name: '重启远程主机', Icon: RedoOutlined },
  { action: 'poweroff', label: '关机', name: '远程主机关机', Icon: PoweroffOutlined }
] as const

const messages: Record<State, string> = {
  idle: '监控通过独立 SSH 通道执行只读命令，约每 5 秒采样一次',
  pending: '正在读取远程 Linux 主机…',
  waiting: '等待 SSH 连接就绪，请在终端完成登录',
  unavailable: '采集失败，请检查 SSH 连接和远程命令权限',
  unsupported: '当前环境不支持监控，需要远程 Linux 主机和支持连接复用的客户端',
  paused: '尚无采样数据',
  ok: ''
}

function Trend({ history, field }: { history: TerminalHostSample[]; field: 'cpuPercent' | 'rxBytesPerSecond' | 'txBytesPerSecond' }): JSX.Element {
  return (
    <svg className="host-trend" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden>
      <path d={hostTrendPath(history, field)} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function Capacity({ label, used, total }: { label: string; used: number | null; total: number | null }): JSX.Element {
  const percent = hostUsage(used, total)
  return (
    <div className="host-capacity">
      <div className="host-reading">
        {label}
        <small>{used !== null && total !== null && percent !== null ? `${formatBytes(used)} / ${formatBytes(total)}` : '—'}</small>
        <strong>{hostPercent(percent)}</strong>
      </div>
      <div className="host-track">
        {percent !== null && <span className={percent >= 90 ? 'is-attention' : ''} style={{ width: `${percent}%` }} />}
      </div>
    </div>
  )
}

function HostDetails({ history, hostLabel, id }: { history: TerminalHostSample[]; hostLabel?: string; id: string }): JSX.Element {
  const sample = history[history.length - 1]
  const { checks, unknown } = hostChecks(sample.security)
  return (
    <aside className="terminal-host-details" id={id} aria-label="远程主机详情" tabIndex={0}>
      <header>
        <strong title={hostLabel}>{hostLabel || '远程 Linux 主机'}</strong>
        <time title={new Date(sample.sampledAt).toLocaleString()}>采样于 {new Date(sample.sampledAt).toLocaleTimeString('zh-CN', { hour12: false })}</time>
      </header>
      <div className="host-reading">
        <small>已运行 {sample.uptimeSeconds === null ? '—' : formatDurationSeconds(sample.uptimeSeconds)}</small>
        <small>1 分钟负载 {sample.load1?.toFixed(2) ?? '—'}</small>
      </div>
      <section aria-label="资源使用">
        <div className="host-reading">
          CPU{sample.cpuCount ? " · " + sample.cpuCount + " 核" : ""}
          <Trend history={history} field="cpuPercent" />
          <strong>{hostPercent(sample.cpuPercent)}</strong>
        </div>
        <Capacity label="内存" used={sample.memoryUsedBytes} total={sample.memoryTotalBytes} />
        <Capacity label="根分区 /" used={sample.diskUsedBytes} total={sample.diskTotalBytes} />
        <div className="host-reading host-inbound">
          <span><ArrowDownOutlined /> 入站</span>
          <Trend history={history} field="rxBytesPerSecond" />
          <strong>{hostRate(sample.rxBytesPerSecond)}</strong>
        </div>
        <div className="host-reading">
          <span><ArrowUpOutlined /> 出站</span>
          <Trend history={history} field="txBytesPerSecond" />
          <strong>{hostRate(sample.txBytesPerSecond)}</strong>
        </div>
        <small>趋势显示近 2 分钟。CPU 和网速需两次采样。</small>
      </section>
      <section aria-label="安全与服务">
        <header><strong><SafetyOutlined /> 安全与服务</strong><small>约 1 分钟更新</small></header>
        <dl>
          {checks.map(({ label, value, review }) => (
            <div key={label} className="host-reading">
              <dt>{label}</dt>
              <dd className={review ? 'is-attention' : value === null ? 'is-unknown' : ''}>{value ?? '未知'}</dd>
            </div>
          ))}
        </dl>
        <small>SSH 显示服务端默认配置，特定用户的规则可能不同。{unknown > 0 && '权限不足或无法读取时显示“未知”。'}</small>
      </section>
    </aside>
  )
}

function HostSummary({ sample }: { sample: TerminalHostSample }): JSX.Element {
  const { attention, unknown } = hostChecks(sample.security)
  return (
    <div className="host-summary">
      <span>CPU <b>{hostPercent(sample.cpuPercent)}</b></span>
      <span>内存 <b>{hostPercent(hostUsage(sample.memoryUsedBytes, sample.memoryTotalBytes))}</b></span>
      <span className="host-disk">磁盘 / <b>{hostPercent(hostUsage(sample.diskUsedBytes, sample.diskTotalBytes))}</b></span>
      <span className="host-network"><ArrowDownOutlined aria-label="入站" /> <b>{hostRate(sample.rxBytesPerSecond)}</b></span>
      <span className="host-network"><ArrowUpOutlined aria-label="出站" /> <b>{hostRate(sample.txBytesPerSecond)}</b></span>
      <span className={`host-security${attention ? ' is-attention' : ''}`}>
        <SafetyOutlined /> {attention ? `${attention} 项需关注` : unknown ? `${unknown} 项未知` : '已检查'}
      </span>
    </div>
  )
}

export function TerminalHostOverview({ sessionId, visible, hostLabel, initialView }: HostProps): JSX.Element | null {
  const [state, setState] = useState<State>(initialView ? 'pending' : 'idle')
  const [history, setHistory] = useState<TerminalHostSample[]>([])
  const [expanded, setExpanded] = useState(initialView === 'details')
  const [pendingPower, setPendingPower] = useState<TerminalPowerAction | null>(null)
  const powerBusy = useRef(false)
  const detailsId = useId()
  const running = state === 'pending' || state === 'ok' || state === 'waiting'

  useEffect(() => {
    if (!visible || !running) return
    setState('pending')
    return watchTerminalHost(
      async () => window.forgeDesk.sampleTerminalHost(sessionId),
      sample => {
        if (sample?.status === 'ok') setHistory(current => appendHostSample(current, sample))
        if (!sample || sample.status === 'unavailable' || sample.status === 'unsupported') {
          window.forgeDesk?.setTerminalMonitorView?.(sessionId)
        }
        setState(sample?.status ?? 'unavailable')
      },
      document
    )
  }, [sessionId, visible, running])

  async function requestPower(action: TerminalPowerAction): Promise<void> {
    if (powerBusy.current) return
    powerBusy.current = true
    setPendingPower(action)
    try {
      await window.forgeDesk.requestTerminalPower(sessionId, action)
    } catch (error) {
      message.error(getErrorMessage(error, '远程主机电源请求失败'))
    } finally {
      powerBusy.current = false
      setPendingPower(null)
    }
  }

  if (!visible) return null
  const sample = history.at(-1)
  const hasData = sample && (state === 'ok' || state === 'paused' || state === 'pending')
  const failed = state === 'unsupported' || state === 'unavailable'
  const action = running ? '暂停' : state === 'idle' ? '开启监控' : failed ? '重试' : '继续'
  return (
    <>
      <div className="terminal-host-bar">
        <div className="host-status" role="status" data-state={state}>
          {state === 'pending' || state === 'waiting' ? <LoadingOutlined aria-hidden /> : <CloudServerOutlined aria-hidden />}
          远程主机
          {state === 'paused' && <small>已暂停</small>}
          {state === 'ok' && <span className="host-live" aria-label="监控中" />}
        </div>
        {hasData ? <HostSummary sample={sample} /> : (
          <span className="host-message" role="status" title={messages[state]}>
            {state === 'idle' ? (
              <>监控<span className="host-channel">通过独立 SSH 通道执行</span>只读<span className="host-channel">命令</span><span className="host-interval"> · 约每 5 秒采样一次</span></>
            ) : messages[state]}
          </span>
        )}
        <button
          type="button"
          className="host-action"
          aria-label={action}
          title={state === 'idle' ? messages.idle : `${action}远程主机监控`}
          onClick={() => {
            window.forgeDesk?.setTerminalMonitorView?.(sessionId, running ? undefined : expanded ? 'details' : 'summary')
            setState(running ? 'paused' : 'pending')
          }}
        >
          {running ? <PauseOutlined /> : failed ? <ReloadOutlined /> : <PlayCircleOutlined />}
          {action}
        </button>
        {hasData && (
          <button
            type="button"
            aria-label={expanded ? '收起' : '详情'}
            aria-expanded={expanded}
            aria-controls={expanded ? detailsId : undefined}
            onClick={() => {
              if (running) window.forgeDesk?.setTerminalMonitorView?.(sessionId, expanded ? 'summary' : 'details')
              setExpanded(!expanded)
            }}
          >
            <LayoutOutlined /> {expanded ? '收起' : '详情'}
          </button>
        )}
        <div className="host-power-actions" role="group" aria-label="远程主机电源">
          {powerControls.map(({ action, label, name, Icon }) => (
            <button
              key={action}
              type="button"
              className={`host-${action}`}
              aria-label={name}
              aria-busy={pendingPower === action}
              title={pendingPower === action ? '正在处理请求…' : `${name}（需确认）`}
              disabled={pendingPower !== null}
              onClick={() => void requestPower(action)}
            >
              {pendingPower === action ? <LoadingOutlined aria-hidden /> : <Icon aria-hidden />}
              <span className="host-power-label">{label}</span>
            </button>
          ))}
        </div>
      </div>
      {hasData && expanded && <HostDetails history={history} hostLabel={hostLabel} id={detailsId} />}
    </>
  )
}
