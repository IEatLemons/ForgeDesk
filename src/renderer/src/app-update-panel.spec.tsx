import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppUpdateButton, AppUpdateDetails } from './app-update-panel.js'

const updates = (state: AppUpdateState) => ({ state, loaded: true, busy: false, request: async () => {} })

test('downloaded macOS releases show plain text notes, manual installation and a reminder', () => {
  const state: AppUpdateState = {
    currentVersion: '1.4.0-beta.1', availableVersion: '1.4.0-beta.2', channel: 'prerelease',
    status: 'downloaded', installMode: 'manual-dmg', releaseNotes: '改进工作台 <script>alert(1)</script>'
  }
  const html = renderToStaticMarkup(<AppUpdateDetails updates={updates(state)} onSnooze={() => {}} />)
  for (const label of ['测试版', '1.4.0-beta.2', '改进工作台', '打开安装包', '稍后提醒', 'GitHub Releases']) assert.ok(html.includes(label), label)
  assert.doesNotMatch(html, /<script>|重启安装/)
})

test('failed checks keep a retry and the public releases page available', () => {
  const state: AppUpdateState = { currentVersion: '1.4.0', status: 'error', error: '连接超时', channel: 'stable' }
  const html = renderToStaticMarkup(<AppUpdateDetails updates={updates(state)} />)
  for (const label of ['正式版', '连接超时', '重新检查', 'GitHub Releases']) assert.ok(html.includes(label), label)
  assert.doesNotMatch(html, /稍后提醒|重启安装|打开安装包/)
})

test('status bar exposes download progress next to the clickable installed version', () => {
  const state: AppUpdateState = { currentVersion: '1.4.0', status: 'downloading', percent: 54 }
  const html = renderToStaticMarkup(<AppUpdateButton updates={updates(state)} versionLabel="v1.4.0" className="app-status-bar-version" />)
  assert.match(html, /<button.*v1\.4\.0.*下载 54%/)
})
