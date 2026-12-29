import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, session, shell } from 'electron'
import electronUpdater from 'electron-updater'
import { createAppUpdateService } from './app-update-service.js'
import { createMacDownload, type MacDownload } from './mac-update.js'

let service: ReturnType<typeof createAppUpdateService> | undefined

export function isAppUpdateQuitRequested(): boolean {
  return service?.isQuitRequested() ?? false
}

export function registerAppUpdateIpc(): void {
  if (service) return

  const enabled = app.isPackaged || process.env.FORGEDESK_ALLOW_DEV_UPDATES === '1'
  const updater = electronUpdater.autoUpdater
  if (!app.isPackaged && enabled) updater.forceDevUpdateConfig = true
  // Sessions can only be created after Electron is ready.
  let download: MacDownload | undefined
  const updates = createAppUpdateService({
    version: app.getVersion(),
    updater,
    mac: process.platform === 'darwin' ? {
      directory: join(app.getPath('userData'), 'updates', 'mac'),
      download: (...args) => {
        download ??= createMacDownload(session.fromPartition('forgedesk-mac-installer', { cache: false }))
        return download(...args)
      },
      openPath: path => shell.openPath(path)
    } : undefined,
    publish(state) {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('app:update:state', state)
      }
    }
  })
  service = updates

  ipcMain.handle('app:update:get-state', updates.getState)
  ipcMain.handle('app:update:check', () => {
    if (!enabled) throw new Error('开发模式不检查更新，请打包安装后再试。')
    return updates.check()
  })
  ipcMain.handle('app:update:install', updates.install)

  if (!enabled) return
  void app.whenReady().then(() => {
    const check = () => { void updates.check() }
    setTimeout(check, 5_000).unref()
    setInterval(check, 60 * 60 * 1000).unref()
  })
}
