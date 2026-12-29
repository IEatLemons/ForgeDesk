import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

const platforms = ['mac', 'win', 'linux']

export function getExpectedReleaseAssetNames(version, platform, productName = 'ForgeDesk') {
  const prefix = `${productName}-${String(version).trim()}`
  const expectedByPlatform = {
    mac: [`${prefix}-universal.dmg`, `${prefix}-universal.dmg.blockmap`, `${prefix}-universal.zip`, `${prefix}-universal.zip.blockmap`, 'latest-mac.yml'],
    win: [`${prefix}-x64.exe`, `${prefix}-x64.exe.blockmap`, 'latest.yml'],
    // electron-builder names x64 AppImages x86_64 and appends the blockmap to the image.
    linux: [`${prefix}-x86_64.AppImage`, 'latest-linux.yml']
  }

  if (!platforms.includes(platform)) throw new Error(`未知发布平台：${platform}`)
  return expectedByPlatform[platform]
}

export function getMissingReleaseAssets({ version, platform, directory, productName }) {
  return getExpectedReleaseAssetNames(version, platform, productName).filter((name) => {
    const path = join(directory, name)
    return !existsSync(path) || !statSync(path).isFile() || statSync(path).size === 0
  })
}

export function assertReleaseAssets(options) {
  const missing = getMissingReleaseAssets(options)
  if (missing.length > 0) throw new Error(`${options.platform} 发布资产不完整：${missing.join(', ')}`)
}

// Check the manifest on the build runner using the same parser as the client.
// The final publish runner only needs Node to check the combined set of staged files.
export async function assertUpdateManifest({ version, platform, directory, productName }) {
  const { parseUpdateInfo } = await import('electron-updater/out/providers/Provider.js')
  const assets = getExpectedReleaseAssetNames(version, platform, productName)
  const manifest = assets.find(name => name.endsWith('.yml'))
  const path = join(directory, manifest)
  const info = parseUpdateInfo(readFileSync(path, 'utf8'), manifest, path)
  if (info?.version !== version || !Array.isArray(info.files)) throw new Error(`${manifest} 版本或文件列表错误`)

  const installers = assets.filter(name => !name.endsWith('.blockmap') && !name.endsWith('.yml'))
  for (const name of installers) {
    const matches = info.files.filter(file => file?.url === name)
    if (matches.length !== 1) throw new Error(`${manifest} 必须包含唯一的 ${name}`)
    const file = join(directory, name)
    if (matches[0].size !== statSync(file).size) throw new Error(`${name} 大小与更新清单不一致`)
    const hash = createHash('sha512')
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    if (matches[0].sha512 !== hash.digest('base64')) throw new Error(`${name} SHA-512 与更新清单不一致`)
  }
  if (info.files.length !== installers.length) throw new Error(`${manifest} 包含未发布的安装包`)
}

export function listReleaseAssetBasenames(directory, filePaths) {
  return filePaths.map((path) => basename(join(directory, path)))
}
