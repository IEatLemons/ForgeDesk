import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { UpdateInfo } from 'electron-updater'

type MacAsset = { url: string; name: string; size: number; sha512: string }
export type MacInstaller = { path: string; asset: MacAsset }
export type MacDownload = (asset: MacAsset, destination: string, progress: (percent: number) => void) => Promise<void>

const releases = 'https://github.com/IEatLemons/ForgeDesk/releases/download'
const supportedVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

// The top-level path and sha512 in latest-mac.yml refer to the ZIP used by Squirrel.
// Only accept this release's DMG, with its own size and checksum.
export function macAsset(info: Pick<UpdateInfo, 'version' | 'files'>, arch = process.arch): MacAsset {
  const { version, files } = info
  if (!supportedVersion.test(version) || version.length > 128 || !Array.isArray(files)) {
    throw new Error('Mac 更新清单无效，请到 GitHub Releases 查看。')
  }
  const file = ['universal', arch].map(kind => `ForgeDesk-${version}-${kind}.dmg`)
    .map(name => files.find(item => item?.url === name)).find(Boolean)
  if (!file || !file.size || !Number.isSafeInteger(file.size) || file.size < 1 || file.size >= 2 ** 31 ||
      typeof file.sha512 !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512)) {
    throw new Error('未找到可校验的 Mac 安装包，请到 GitHub Releases 查看。')
  }
  return { url: `${releases}/v${version}/${file.url}`, name: file.url, size: file.size, sha512: file.sha512 }
}

async function verified({ path, asset }: MacInstaller): Promise<boolean> {
  const info = await lstat(path).catch(() => undefined)
  if (!info?.isFile() || info.size !== asset.size) return false
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('base64') === asset.sha512
}

export async function prepareMacInstaller(
  directory: string, asset: MacAsset, download: MacDownload, progress: (percent: number) => void
): Promise<MacInstaller> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const installer = { path: join(directory, asset.name), asset }
  if (await verified(installer)) return installer

  const temporary = join(directory, `${randomUUID()}.pending.dmg`)
  try {
    await download(asset, temporary, progress)
    if (!await verified({ path: temporary, asset })) throw new Error('安装包大小或 SHA-512 校验失败，请重新检查更新。')
    await rename(temporary, installer.path)
    return installer
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

// This directory is exclusive to the updater. Keep only the current pending DMG.
export async function cleanMacUpdates(directory: string, keep?: string): Promise<void> {
  const names = await readdir(directory).catch(() => [])
  for (const name of names) {
    if (name !== keep && /^(?:ForgeDesk-[\w.+-]+-(?:universal|arm64|x64)\.dmg|[0-9a-f-]{36}\.pending\.dmg(?:\.crdownload)?)$/.test(name)) {
      await rm(join(directory, name), { force: true }).catch(() => {})
    }
  }
}

export async function openMacInstaller(installer: MacInstaller, openPath: (path: string) => Promise<string>): Promise<void> {
  // Re-check after a possible long delay between download and the user's click.
  if (!await verified(installer)) throw new Error('安装包已丢失或被修改，请重新检查更新。')
  const error = await openPath(installer.path)
  if (error) throw new Error('无法打开安装包，请重试或前往 GitHub Releases 下载。')
}

// Use Chromium's download manager in a dedicated, non-persistent session so the
// OS handles downloaded files normally. Never open a file from a renderer URL.
export function createMacDownload(session: Electron.Session): MacDownload {
  let pending: ((event: Electron.Event, item: Electron.DownloadItem) => void) | undefined
  session.on('will-download', (event, item) => {
    if (pending) pending(event, item)
    else event.preventDefault()
  })

  return (asset, destination, progress) => new Promise<void>((resolve, reject) => {
    let active: Electron.DownloadItem | undefined
    let settled = false
    const finish = (error?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      pending = undefined
      if (error) reject(new Error(error))
      else resolve()
    }
    const timer = setTimeout(() => {
      finish('下载超时，请检查网络后重试。')
      active?.cancel()
    }, 90_000)

    pending = (event, item) => {
      const chain = item.getURLChain()
      if (chain[0] !== asset.url || chain.some(url => !/^https:\/\/(?:github\.com|(?:objects|release-assets)\.githubusercontent\.com)\//.test(url))) {
        event.preventDefault()
        finish('安装包来源不匹配，下载已取消。')
        return
      }
      pending = undefined
      active = item
      item.setSavePath(destination)
      item.on('updated', (_event, state) => {
        if (settled) return
        const bytes = item.getReceivedBytes()
        if (bytes > asset.size || state === 'interrupted') {
          item.cancel()
          return
        }
        timer.refresh()
        progress(Math.min(99, Math.floor(bytes * 100 / asset.size)))
      })
      item.once('done', (_event, state) => finish(state === 'completed' ? undefined : '安装包下载中断，请重新检查更新。'))
    }
    try {
      session.downloadURL(asset.url)
    } catch {
      finish('无法启动下载，请检查网络后重试。')
    }
  })
}
