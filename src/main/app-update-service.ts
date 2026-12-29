import type { AppUpdater, UpdateInfo } from 'electron-updater'
import { Parser } from 'htmlparser2'
import type { AppUpdateState } from '../shared/app-update.js'
import { getAppUpdateChannel, shouldAllowPrereleaseUpdates } from './app-update-channel.js'
import { cleanMacUpdates, macAsset, openMacInstaller, prepareMacInstaller, type MacDownload, type MacInstaller } from './mac-update.js'

type UpdateClient = Pick<AppUpdater, 'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall' | 'autoDownload' |
  'autoInstallOnAppQuit' | 'allowPrerelease' | 'allowDowngrade' | 'on'>

type Options = {
  version: string
  updater: UpdateClient
  publish: (state: AppUpdateState) => void
  mac?: { directory: string; download: MacDownload; openPath: (path: string) => Promise<string> }
}

function releaseText(raw: string): string {
  // GitHub's Atom feed contains HTML. Send only the text to the renderer.
  let text = ''
  new Parser({
    onopentag(name) {
      if (name === 'li') text += '\n• '
      if (['p', 'br', 'h1', 'h2', 'h3', 'div'].includes(name)) text += '\n'
    },
    ontext(value) { text += value },
    onclosetag(name) { if (['p', 'h1', 'h2', 'h3', 'div'].includes(name)) text += '\n' }
  }).end(raw.slice(0, 32_000))
  return text.replace(/\n\s*\n/g, '\n').trim()
}

export function normalizeReleaseNotes(notes: UpdateInfo['releaseNotes']): string | undefined {
  if (typeof notes === 'string') return releaseText(notes) || undefined
  if (!Array.isArray(notes)) return
  return notes.map(item => {
    const text = typeof item?.note === 'string' ? releaseText(item.note) : ''
    return text && item.version ? `${item.version}\n${text}` : text
  }).filter(Boolean).join('\n\n') || undefined
}

function updateMessage(error: unknown): string {
  // Provider errors may include an entire feed, stack traces or expiring download URLs.
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') return 'GitHub 最新版本缺少本机系统的更新清单，请到发布页查看。'
  if (code === 'ENOSPC') return '磁盘空间不足，请腾出空间后重试。'
  if (error instanceof Error && /^[\u4e00-\u9fff]/.test(error.message)) return error.message.slice(0, 240)
  return '无法从 GitHub Releases 获取更新，请检查网络或稍后重试。'
}

export function createAppUpdateService({ version, updater, mac, publish }: Options) {
  let state: AppUpdateState = {
    currentVersion: version, status: 'idle', channel: getAppUpdateChannel(version), installMode: mac ? 'manual-dmg' : 'restart'
  }
  let checking: Promise<AppUpdateState> | undefined
  let installing: Promise<AppUpdateState> | undefined
  let installer: MacInstaller | undefined
  let quitRequested = false

  // Check first, then start the right download automatically. Ad-hoc Mac builds
  // cannot use Squirrel's signed ZIP installation path.
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false
  updater.allowPrerelease = shouldAllowPrereleaseUpdates(version)
  updater.allowDowngrade = false

  function update(patch: Partial<AppUpdateState>) {
    state = { ...state, ...patch }
    publish(state)
    return state
  }

  function fail(error: unknown) {
    quitRequested = false
    return update({ status: 'error', percent: undefined, error: updateMessage(error) })
  }

  function progress(value: number) {
    const percent = Math.max(0, Math.min(99, Math.floor(value || 0)))
    if (state.status === 'downloading' && state.percent !== percent) update({ percent })
  }

  updater.on('download-progress', info => progress(info.percent))
  // checkForUpdates and downloadUpdate both reject AND emit an error. Only
  // quitAndInstall reports failures solely through the event.
  updater.on('error', error => { if (quitRequested) fail(error) })

  async function download(info: UpdateInfo) {
    update({ status: 'downloading', percent: 0 })
    try {
      if (mac) {
        installer = await prepareMacInstaller(mac.directory, macAsset(info), mac.download, progress)
        await cleanMacUpdates(mac.directory, installer.asset.name)
      } else {
        await updater.downloadUpdate()
      }
      update({ status: 'downloaded', percent: 100 })
    } catch (error) {
      fail(error)
    }
  }

  async function runCheck() {
    update({ status: 'checking', error: undefined, availableVersion: undefined, releaseNotes: undefined, percent: undefined })
    try {
      const result = await updater.checkForUpdates()
      const lastCheckedAt = new Date().toISOString()
      if (!result) throw new Error('该安装方式不支持自动更新，请到 GitHub Releases 下载安装包。')
      const info = result.updateInfo
      if (!result.isUpdateAvailable || (!updater.allowPrerelease && shouldAllowPrereleaseUpdates(info.version))) {
        if (mac) await cleanMacUpdates(mac.directory)
        return update({ status: 'not-available', lastCheckedAt })
      }
      if ('tag' in info && info.tag !== `v${info.version}`) throw new Error('发布标签与更新清单版本不一致，已停止下载。')
      update({ status: 'available', availableVersion: info.version, releaseNotes: normalizeReleaseNotes(info.releaseNotes), lastCheckedAt })
      void download(info)
      return state
    } catch (error) {
      return fail(error)
    }
  }

  function check(): Promise<AppUpdateState> {
    if (checking) return checking
    if (state.status === 'downloading' || state.status === 'downloaded') return Promise.resolve(state)
    checking = runCheck().finally(() => { checking = undefined })
    return checking
  }

  async function applyUpdate() {
    try {
      if (mac) {
        if (!installer) throw new Error('安装包不可用，请重新检查更新。')
        await openMacInstaller(installer, mac.openPath)
      } else {
        quitRequested = true
        updater.quitAndInstall(false, true)
      }
      return state
    } catch (error) {
      return fail(error)
    }
  }

  function install(): Promise<AppUpdateState> {
    if (installing) return installing
    if (state.status !== 'downloaded' || quitRequested) return Promise.resolve(state)
    installing = applyUpdate().finally(() => { installing = undefined })
    return installing
  }

  return { check, install, getState: () => state, isQuitRequested: () => quitRequested }
}
