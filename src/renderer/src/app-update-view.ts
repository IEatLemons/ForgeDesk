import type { AppUpdateState } from '../../shared/app-update.js'

export const updateSnoozeMs = 60 * 60 * 1000

export function getUpdateSnoozeUntil(value: string | null, version: string, now = Date.now()): number {
  if (!value || !version) return 0
  try {
    const snooze = JSON.parse(value)
    return snooze?.version === version && Number.isFinite(snooze.until) && snooze.until > now && snooze.until <= now + updateSnoozeMs
      ? snooze.until : 0
  } catch {
    return 0
  }
}

export function updateStatusLabel(state: AppUpdateState): string {
  switch (state.status) {
    case 'available': return '发现新版'
    case 'downloading': return `下载 ${Math.round(state.percent ?? 0)}%`
    case 'downloaded': return '待安装'
    default: return ''
  }
}

export type AppUpdatePrimaryAction = 'check' | 'install' | 'busy'

export type AppUpdateViewModel = {
  title: string
  description: string
  primaryAction: AppUpdatePrimaryAction
  primaryLabel: string
}

export function createAppUpdateViewModel(state: AppUpdateState): AppUpdateViewModel {
  const availableVersion = state.availableVersion?.trim()
  const manual = state.installMode === 'manual-dmg'

  switch (state.status) {
    case 'checking':
      return {
        title: '正在检查更新',
        description: '正在连接 GitHub Releases。',
        primaryAction: 'busy',
        primaryLabel: '正在检查'
      }
    case 'available':
      return {
        title: `发现新版 ${availableVersion || ''}`.trim(),
        description: 'ForgeDesk 会在后台下载新版安装包。',
        primaryAction: 'busy',
        primaryLabel: '准备下载'
      }
    case 'downloading':
      return {
        title: availableVersion ? `正在下载 ${availableVersion}` : '正在下载新版',
        description: manual ? '下载并校验完成后，可以打开安装包。' : '下载完成后可以重启安装。',
        primaryAction: 'busy',
        primaryLabel: `下载中 ${Math.round(state.percent ?? 0)}%`
      }
    case 'downloaded':
      return {
        title: `新版 ${availableVersion || ''} 已下载`.trim(),
        description: manual ? '打开安装包后，退出 ForgeDesk，将新版拖入「应用程序」并替换旧版。' : '重启 ForgeDesk 后会完成安装。',
        primaryAction: 'install',
        primaryLabel: manual ? '打开安装包' : '重启安装'
      }
    case 'not-available':
      return {
        title: `当前版本 ${state.currentVersion}`,
        description: '已经是最新版本。',
        primaryAction: 'check',
        primaryLabel: '再次检查'
      }
    case 'error':
      return {
        title: '更新失败',
        description: state.error || '请稍后重试，或到 GitHub Releases 手动下载。',
        primaryAction: 'check',
        primaryLabel: '重新检查'
      }
    case 'idle':
    default:
      return {
        title: `当前版本 ${state.currentVersion}`,
        description: '可以手动检查 GitHub Releases 上的新版本。',
        primaryAction: 'check',
        primaryLabel: '检查更新'
      }
  }
}
