import type { TerminalHostSample } from '../../shared/terminal-host-monitor'
import { formatBytes, formatPercent } from './system-monitor-view.js'

const sampleInterval = 5_000
const trendDuration = 120_000

// Schedule after completion so a slow SSH command can't pile up requests.
export function watchTerminalHost(
  read: () => Promise<TerminalHostSample>,
  receive: (sample: TerminalHostSample | null) => void,
  page: Pick<Document, 'addEventListener' | 'removeEventListener' | 'hidden'>
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let busy = false

  async function refresh(): Promise<void> {
    clearTimeout(timer)
    if (disposed || busy || page.hidden) return
    busy = true
    const sample = await read().catch(() => null)
    busy = false
    if (disposed || page.hidden) return
    receive(sample)
    if (sample?.status === 'ok' || sample?.status === 'waiting') {
      timer = setTimeout(refresh, sampleInterval)
    }
  }

  page.addEventListener('visibilitychange', refresh)
  void refresh()
  return () => {
    disposed = true
    clearTimeout(timer)
    page.removeEventListener('visibilitychange', refresh)
  }
}

export function appendHostSample(history: TerminalHostSample[], next: TerminalHostSample): TerminalHostSample[] {
  if (next.status !== 'ok') return history
  const samples = history.filter(({ sampledAt }) => sampledAt >= next.sampledAt - trendDuration && sampledAt < next.sampledAt)
  return [...samples, next].slice(-25)
}

export function hostTrendPath(history: TerminalHostSample[], key: 'cpuPercent' | 'rxBytesPerSecond' | 'txBytesPerSecond'): string {
  if (!history.length) return ''
  const max = key === 'cpuPercent' ? 100 : Math.max(1, ...history.map(sample => sample[key] ?? 0))
  const end = history[history.length - 1].sampledAt
  let previous = -Infinity
  let path = ''
  for (const sample of history) {
    const value = sample[key]
    if (value === null) {
      previous = -Infinity
      continue
    }
    // Break the line across missing measurements, tab switches and pauses.
    const command = sample.sampledAt - previous > sampleInterval * 3 ? 'M' : 'L'
    const x = 100 - 100 * (end - sample.sampledAt) / trendDuration
    const y = 22 - 20 * value / max
    path += `${command}${x.toFixed(1)} ${y.toFixed(1)}`
    previous = sample.sampledAt
  }
  return path
}

export function hostUsage(used: number | null, total: number | null): number | null {
  if (used === null || total === null || !Number.isFinite(used) || !Number.isFinite(total) || used < 0 || total <= 0 || used > total) return null
  return used / total * 100
}

export function hostPercent(value: number | null): string {
  return value === null ? '—' : formatPercent(value)
}

export function hostRate(value: number | null): string {
  return value === null ? '—' : `${formatBytes(value)}/s`
}

export function hostChecks(security: TerminalHostSample['security']) {
  const { rootLogin, passwordAuthentication, ufwActive, failedSshLogins24h, rebootRequired, dockerRunning, fail2banRunning } = security
  const rootLabels = { yes: '允许', no: '禁止', 'prohibit-password': '禁止密码登录', 'forced-commands-only': '仅限强制命令' }
  const checks = [
    { label: 'SSH · root 登录', value: rootLogin === null ? null : rootLabels[rootLogin], review: rootLogin === 'yes' },
    { label: 'SSH · 密码认证', value: passwordAuthentication === null ? null : passwordAuthentication ? '允许' : '禁止', review: passwordAuthentication },
    { label: 'SSH 认证失败 · 24 小时', value: failedSshLogins24h === null ? null : `${failedSshLogins24h} 次`, review: (failedSshLogins24h ?? 0) > 0 },
    { label: 'UFW 防火墙', value: ufwActive === null ? null : ufwActive ? '已启用' : '未启用', review: ufwActive === false },
    { label: '系统重启提示', value: rebootRequired === null ? null : rebootRequired ? '需要重启' : '无', review: rebootRequired },
    { label: 'Fail2ban 服务', value: fail2banRunning == null ? null : fail2banRunning ? '运行中' : '未运行', review: fail2banRunning === false },
    { label: 'Docker 服务', value: dockerRunning === null ? null : dockerRunning ? '运行中' : '未运行', review: false }
  ]
  const attention = checks.filter(check => check.review).length
  const unknown = checks.filter(check => check.value === null).length
  return { checks, attention, unknown }
}
