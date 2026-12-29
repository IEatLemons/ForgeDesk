import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { assertReleaseAssets, assertUpdateManifest, getExpectedReleaseAssetNames, getMissingReleaseAssets } from './release-assets.mjs'

function fixture(t, platform, version) {
  const directory = mkdtempSync(join(tmpdir(), 'forgedesk-release-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const assets = getExpectedReleaseAssetNames(version, platform)
  const manifest = join(directory, assets.find(name => name.endsWith('.yml')))
  const files = []
  for (const name of assets) {
    if (name.endsWith('.yml')) continue
    writeFileSync(join(directory, name), name)
    if (!name.endsWith('.blockmap')) {
      files.push({ url: name, size: Buffer.byteLength(name), sha512: createHash('sha512').update(name).digest('base64') })
    }
  }
  writeFileSync(manifest, JSON.stringify({ version, files }))
  return { options: { directory, platform, version }, manifest, files }
}

describe('release assets', () => {
  it('defines updater assets for every supported desktop platform', () => {
    assert.deepEqual(getExpectedReleaseAssetNames('1.2.3', 'mac'), [
      'ForgeDesk-1.2.3-universal.dmg', 'ForgeDesk-1.2.3-universal.dmg.blockmap',
      'ForgeDesk-1.2.3-universal.zip', 'ForgeDesk-1.2.3-universal.zip.blockmap', 'latest-mac.yml'
    ])
    assert.deepEqual(getExpectedReleaseAssetNames('1.2.3', 'win'), [
      'ForgeDesk-1.2.3-x64.exe', 'ForgeDesk-1.2.3-x64.exe.blockmap', 'latest.yml'
    ])
    assert.deepEqual(getExpectedReleaseAssetNames('1.2.3', 'linux'), [
      'ForgeDesk-1.2.3-x86_64.AppImage', 'latest-linux.yml'
    ])
  })

  it('checks stable and GitHub prerelease manifests against the actual packages', async t => {
    for (const version of ['1.2.3', '1.2.4-beta.1']) {
      for (const platform of ['mac', 'win', 'linux']) {
        const { options } = fixture(t, platform, version)
        assertReleaseAssets(options)
        await assertUpdateManifest(options)
      }
    }
  })

  it('rejects missing, mismatched or corrupt DMG assets even when the ZIP is correct', async t => {
    const version = '1.2.3'
    const { options, manifest, files } = fixture(t, 'mac', version)
    const [dmg, zip] = files
    writeFileSync(manifest, JSON.stringify({ version, files: [zip] }))
    await assert.rejects(assertUpdateManifest(options), /universal\.dmg/)
    writeFileSync(manifest, JSON.stringify({ version, files: [zip, { ...dmg, size: dmg.size + 1 }] }))
    await assert.rejects(assertUpdateManifest(options), /大小/)
    writeFileSync(manifest, JSON.stringify({ version, files: [zip, dmg] }))
    writeFileSync(join(options.directory, dmg.url), Buffer.alloc(dmg.size))
    await assert.rejects(assertUpdateManifest(options), /SHA-512/)
  })

  it('reports every missing asset', () => {
    assert.deepEqual(getMissingReleaseAssets({ version: '1.2.3', platform: 'win', directory: '/definitely-missing' }), [
      'ForgeDesk-1.2.3-x64.exe', 'ForgeDesk-1.2.3-x64.exe.blockmap', 'latest.yml'
    ])
  })
})
