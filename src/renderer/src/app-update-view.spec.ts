import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createAppUpdateViewModel, getUpdateSnoozeUntil, updateSnoozeMs, updateStatusLabel } from './app-update-view.js'

describe('createAppUpdateViewModel', () => {
  it('shows the installed version when no update is active', () => {
    const view = createAppUpdateViewModel({
      status: 'idle',
      currentVersion: '1.0.2'
    })

    assert.equal(view.title, '当前版本 1.0.2')
    assert.equal(view.description, '可以手动检查 GitHub Releases 上的新版本。')
    assert.equal(view.primaryAction, 'check')
    assert.equal(view.primaryLabel, '检查更新')
  })

  it('asks the user to restart after an update is downloaded', () => {
    const view = createAppUpdateViewModel({
      status: 'downloaded',
      currentVersion: '1.0.2',
      availableVersion: '1.0.3'
    })

    assert.equal(view.title, '新版 1.0.3 已下载')
    assert.equal(view.description, '重启 ForgeDesk 后会完成安装。')
    assert.equal(view.primaryAction, 'install')
    assert.equal(view.primaryLabel, '重启安装')
  })

  it('does not promise automatic installation on the manual macOS channel', () => {
    const base = { currentVersion: '1.4.0', availableVersion: '1.4.1', installMode: 'manual-dmg' } as const
    const downloading = createAppUpdateViewModel({ ...base, status: 'downloading' })
    assert.equal(downloading.primaryAction, 'busy')
    assert.doesNotMatch(downloading.description, /重启/)
    const ready = createAppUpdateViewModel({ ...base, status: 'downloaded' })
    assert.equal(ready.primaryAction, 'install')
    assert.equal(ready.primaryLabel, '打开安装包')
    assert.match(ready.description, /退出 ForgeDesk.*应用程序.*替换/)
  })

  it('keeps the status bar quiet until there is an actual update', () => {
    const state = { currentVersion: '1.4.0' }
    assert.equal(updateStatusLabel({ ...state, status: 'checking' }), '')
    assert.equal(updateStatusLabel({ ...state, status: 'not-available' }), '')
    assert.equal(updateStatusLabel({ ...state, status: 'downloading', percent: 27.9 }), '下载 28%')
    assert.equal(updateStatusLabel({ ...state, status: 'downloaded' }), '待安装')
  })

  it('resumes reminders after an hour or immediately for a different release', () => {
    const now = Date.now()
    const until = now + updateSnoozeMs
    const value = JSON.stringify({ version: '1.4.1', until })
    assert.equal(getUpdateSnoozeUntil(value, '1.4.1', now), until)
    assert.equal(getUpdateSnoozeUntil(value, '1.4.1', until), 0)
    assert.equal(getUpdateSnoozeUntil(value, '1.4.2', now), 0)
    assert.equal(getUpdateSnoozeUntil('{', '1.4.1', now), 0)
  })

  it('keeps the install action disabled while checking or downloading', () => {
    const checking = createAppUpdateViewModel({
      status: 'checking',
      currentVersion: '1.0.2'
    })
    const downloading = createAppUpdateViewModel({
      status: 'downloading',
      currentVersion: '1.0.2',
      availableVersion: '1.0.3',
      percent: 42
    })

    assert.equal(checking.primaryAction, 'busy')
    assert.equal(checking.primaryLabel, '正在检查')
    assert.equal(downloading.primaryAction, 'busy')
    assert.equal(downloading.primaryLabel, '下载中 42%')
  })
})
