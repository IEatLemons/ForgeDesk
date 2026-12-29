import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, type TestContext } from 'node:test'
import type { AppUpdater } from 'electron-updater'
import type { AppUpdateState } from '../shared/app-update.js'
import { createAppUpdateService, normalizeReleaseNotes } from './app-update-service.js'
import { createMacDownload, macAsset, type MacDownload } from './mac-update.js'

const data = Buffer.from('sample installer')
const version = '1.4.1'
const file = {
  url: `ForgeDesk-${version}-universal.dmg`,
  sha512: createHash('sha512').update(data).digest('base64'),
  size: data.length
}
const info = { tag: 'v1.4.1', version, files: [{ ...file, url: 'archive.zip', sha512: 'other' }, file], releaseNotes: '<p>改进更新</p>' }
const available = { isUpdateAvailable: true, updateInfo: info }
const makeDir = async (t: TestContext) => {
  const directory = await mkdtemp(join(tmpdir(), 'forgedesk-updates-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

function fixture(options: {
  current?: string
  check?: () => Promise<unknown>
  nativeDownload?: () => Promise<string[]>
  mac?: { directory: string; download: MacDownload; openPath: (path: string) => Promise<string> }
} = {}) {
  const events = new EventEmitter()
  const calls = { check: 0, download: 0, quit: 0 }
  const client = Object.assign(events, {
    async checkForUpdates() { calls.check++; return options.check ? options.check() : available },
    async downloadUpdate() {
      calls.download++
      events.emit('download-progress', { percent: 40 })
      return options.nativeDownload ? options.nativeDownload() : ['installer']
    },
    quitAndInstall() { calls.quit++ }
  }) as unknown as AppUpdater
  const states: AppUpdateState[] = []
  let complete!: (state: AppUpdateState) => void
  const finished = new Promise<AppUpdateState>(resolve => { complete = resolve })
  const service = createAppUpdateService({
    version: options.current || '1.4.0', updater: client, mac: options.mac,
    publish: state => {
      states.push(state)
      if (['downloaded', 'error', 'not-available'].includes(state.status)) complete(state)
    }
  })
  return { ...service, states, client, events, calls, finished }
}

describe('GitHub desktop updates', () => {
  it('shows readable text instead of HTML and ignores empty notes', () => {
    assert.equal(normalizeReleaseNotes('<h2>修复</h2><ul><li>任务 &amp; 监控</li><li>更新</li></ul>'), '修复\n• 任务 & 监控\n• 更新')
    assert.equal(normalizeReleaseNotes([{ version, note: '<p>测试</p>' }]), '1.4.1\n测试')
    assert.equal(normalizeReleaseNotes(' '), undefined)
  })

  it('checks once for concurrent callers, downloads in the background and restarts only on request', async () => {
    const f = fixture()
    assert.equal(f.client.allowDowngrade, false)
    assert.equal(f.client.autoInstallOnAppQuit, false)
    assert.equal(f.getState().installMode, 'restart')
    await Promise.all([f.check(), f.check()])
    assert.equal((await f.finished).status, 'downloaded')
    await f.check()
    assert.deepEqual(f.calls, { check: 1, download: 1, quit: 0 })
    assert.ok(f.states.some(state => state.percent === 40))
    assert.equal(f.isQuitRequested(), false)
    await f.install()
    assert.equal(f.calls.quit, 1)
    assert.equal(f.isQuitRequested(), true)
    f.events.emit('error', new Error('quit failed'))
    assert.equal(f.isQuitRequested(), false)
    assert.equal(f.getState().status, 'error')
  })

  it('does not downgrade or expose a prerelease to stable clients even with a mislabeled feed', async () => {
    const betaInfo = { version: '1.5.0-beta.1', tag: 'v1.5.0-beta.1' }
    for (const result of [{ ...available, isUpdateAvailable: false }, { ...available, updateInfo: betaInfo }]) {
      const f = fixture({ check: async () => result })
      assert.equal((await f.check()).status, 'not-available')
      assert.equal(f.calls.download, 0)
    }
    const beta = fixture({ current: '1.5.0-beta.0', check: async () => ({ ...available, updateInfo: betaInfo }) })
    assert.equal(beta.client.allowPrerelease, true)
    await beta.check()
    assert.equal((await beta.finished).availableVersion, '1.5.0-beta.1')
    const mismatch = fixture({ check: async () => ({ ...available, updateInfo: { ...info, tag: 'v1.4.3' } }) })
    assert.equal((await mismatch.check()).status, 'error')
    assert.equal(mismatch.calls.download, 0)
  })

  it('handles disabled builds, rejected downloads and retry without displaying raw provider errors', async () => {
    assert.equal((await fixture({ check: async () => null }).check()).status, 'error')
    let offline = true
    const f = fixture({ nativeDownload: async () => {
      if (offline) throw new Error('sensitive URL?token=abc')
      return ['file']
    } })
    await f.check()
    const result = await f.finished
    assert.equal(result.status, 'error')
    assert.doesNotMatch(result.error!, /token/)
    offline = false
    await f.check()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(f.getState().status, 'downloaded')
  })
})

describe('Mac DMG updates', () => {
  it('only accepts a versioned, architecture-compatible DMG with its own checksum', () => {
    assert.equal(macAsset(info).url, 'https://github.com/IEatLemons/ForgeDesk/releases/download/v1.4.1/ForgeDesk-1.4.1-universal.dmg')
    const arm = { ...file, url: 'ForgeDesk-1.4.1-arm64.dmg' }
    assert.equal(macAsset({ version, files: [arm] }, 'arm64').name, arm.url)
    assert.throws(() => macAsset({ version, files: [arm] }, 'x64'))
    for (const invalid of [{ url: '../bad.dmg' }, { url: 'https://elsewhere.net/file.dmg' }, { size: -1 }, { sha512: '' }]) {
      assert.throws(() => macAsset({ version, files: [{ ...file, ...invalid }] }))
    }
  })

  it('verifies, caches and revalidates on click without invoking Squirrel or quitting', async t => {
    const directory = await makeDir(t)
    let downloads = 0
    const opened: string[] = []
    const mac = { directory, download: (async (_asset, path, progress) => {
      downloads++
      progress(50)
      await writeFile(path, data)
    }) as MacDownload, openPath: async (path: string) => { opened.push(path); return '' } }
    const f = fixture({ mac })
    await f.check()
    assert.equal((await f.finished).installMode, 'manual-dmg')
    assert.equal(f.getState().status, 'downloaded')
    assert.equal(f.getState().releaseNotes, '改进更新')
    assert.equal(opened.length, 0)
    assert.equal(f.calls.download, 0)
    assert.equal(downloads, 1)
    await f.install()
    assert.deepEqual(opened, [join(directory, file.url)])
    assert.equal(f.calls.quit, 0)
    assert.equal(f.isQuitRequested(), false)
    const restarted = fixture({ mac })
    await restarted.check()
    assert.equal((await restarted.finished).status, 'downloaded')
    assert.equal(downloads, 1)
    await writeFile(opened[0], Buffer.alloc(data.length))
    assert.equal((await restarted.install()).status, 'error')
    assert.equal(opened.length, 1)
  })

  it('rejects corrupt and incomplete downloads and cleans pending files', async t => {
    const directory = await makeDir(t)
    for (const bytes of [Buffer.alloc(data.length), data.subarray(1)]) {
      const f = fixture({ mac: { directory, download: async (_asset, path) => writeFile(path, bytes), openPath: async () => assert.fail() } })
      await f.check()
      assert.match((await f.finished).error!, /校验失败/)
      assert.deepEqual(await readdir(directory), [])
      await f.install()
      assert.equal(f.calls.quit, 0)
    }
  })

  it('rejects untrusted download redirects and unexpected session downloads', async () => {
    const session = Object.assign(new EventEmitter(), { downloadURL() {} })
    const download = createMacDownload(session as unknown as Electron.Session)
    const asset = macAsset(info)
    let prevented = 0
    const rejectItem = () => session.emit('will-download', { preventDefault() { prevented++ } }, { getURLChain: () => [asset.url, 'https://evil.invalid/file'] })
    const result = download(asset, '/unused', () => {})
    rejectItem()
    await assert.rejects(result, /来源/)
    rejectItem()
    assert.equal(prevented, 2)
  })
})
