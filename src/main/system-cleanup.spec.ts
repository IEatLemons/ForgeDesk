import assert from 'node:assert/strict'
import { mkdtemp, mkdir, open, realpath, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, it } from 'node:test'
import { SystemCleanupService, isCleanupProtected } from './system-cleanup.js'
import { identifyCleanupFile, isBulkCleanupCandidate, isRetainedCleanupFile } from '../shared/system-cleanup.js'
import { compareInstallerVersions, identifyInstaller } from './system-cleanup-installers.js'

async function fixture(run: (root: string) => Promise<void>): Promise<void> {
  const root = await realpath(await mkdtemp(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'forgedesk-cleanup-tests-')))
  try { await run(root) } finally { await rm(root, { recursive: true, force: true }) }
}
async function largeFile(path: string, mb = 2): Promise<void> {
  const file = await open(path, 'w')
  try { await file.truncate(mb * 1024 ** 2) } finally { await file.close() }
}
function resultFor(id: string) {
  return { id, recommendation: 'review', reason: '确认无需保留这份文件后再决定', purpose: '本地压缩归档文件', impact: '删除会失去这份本地归档副本', recovery: '仅可从废纸篓或独立备份恢复' }
}
async function approve(service: SystemCleanupService): Promise<void> {
  await service.analyze(async messages => JSON.stringify({ summary: '已逐项分析', files: JSON.parse(messages[1].content).map((file: { id: string }) => resultFor(file.id)) }))
}
async function scanned(root: string, analyzed = true): Promise<SystemCleanupService> {
  await largeFile(join(root, 'archive.zip'))
  const service = new SystemCleanupService()
  await service.scan({ rootPath: root, minSizeMb: 1 })
  if (analyzed) await approve(service)
  return service
}
function target(service: SystemCleanupService) {
  const snapshot = service.getSnapshot()
  return { scanId: snapshot.scanId, fileId: snapshot.files[0].id }
}
async function bulkReady(root: string): Promise<SystemCleanupService> {
  for (const name of ['one.zip', 'two.zip', 'keep.zip', 'review.zip']) await largeFile(join(root, name))
  const service = new SystemCleanupService()
  await service.scan({ rootPath: root, minSizeMb: 1 })
  await service.analyze(async messages => JSON.stringify({ files: JSON.parse(messages[1].content).map((file: { id: string; path: string }) => ({
    ...resultFor(file.id), recommendation: file.path.endsWith('keep.zip') ? 'keep' : file.path.endsWith('review.zip') ? 'review' : 'candidate'
  })) }))
  return service
}
function bulkTarget(service: SystemCleanupService) {
  const snapshot = service.getSnapshot()
  return { scanId: snapshot.scanId, fileIds: snapshot.files.filter(isBulkCleanupCandidate).map(file => file.id) }
}

describe('system cleanup', () => {
  it('scans large regular files, skips links, credentials and protected bundles', async () => fixture(async root => {
    await largeFile(join(root, 'large.zip'), 3)
    await writeFile(join(root, 'small.txt'), 'keep')
    for (const folder of ['.git', '.ssh', '.aws', '.codex', 'Example.app']) {
      await mkdir(join(root, folder)); await largeFile(join(root, folder, 'data'))
    }
    await symlink(join(root, 'large.zip'), join(root, 'linked.zip'))
    const service = new SystemCleanupService()
    await service.scan({ rootPath: root, minSizeMb: 1 })
    const snapshot = service.getSnapshot()
    assert.equal(snapshot.files.length, 1)
    assert.equal(snapshot.files[0].path, join(root, 'large.zip'))
    assert.equal(snapshot.filesScanned, 2)
    assert.equal(snapshot.skippedCount, 6)
    assert.equal(snapshot.files[0].recommendation, 'review')
  }))

  it('keeps only the 200 largest candidates and reports the total', async () => fixture(async root => {
    for (let index = 0; index < 205; index++) await largeFile(join(root, `${index}.bin`), index + 1)
    const service = new SystemCleanupService()
    await service.scan({ rootPath: root, minSizeMb: 1 })
    const snapshot = service.getSnapshot()
    assert.equal(snapshot.candidateCount, 205)
    assert.equal(snapshot.files.length, 200)
    assert.equal(snapshot.files[0].sizeBytes, 205 * 1024 ** 2)
    assert.equal(snapshot.files[199].sizeBytes, 6 * 1024 ** 2)
    assert.equal(snapshot.truncated, true)
  }))

  it('does not trash on cancel, confirms every file separately and rejects repeated deletion', async () => fixture(async root => {
    const service = await scanned(root)
    const input = target(service)
    let confirmations = 0
    const paths: string[] = []
    assert.equal(await service.trash(input, async () => { confirmations++; return false }, async path => { paths.push(path) }), false)
    assert.equal(paths.length, 0)
    assert.equal(service.getSnapshot().files[0].status, 'pending')
    await service.trash(input, async file => { confirmations++; assert.equal(file.path, join(root, 'archive.zip')); return true }, async path => { paths.push(path) })
    assert.equal(confirmations, 2)
    assert.deepEqual(paths, [join(root, 'archive.zip')])
    assert.equal(service.getSnapshot().files[0].status, 'trashed')
    await assert.rejects(service.trash(input, async () => true, async () => {}), /当前扫描结果/)
  }))

  it('rejects unknown IDs, stale scans and client supplied paths', async () => fixture(async root => {
    const service = await scanned(root)
    const old = target(service)
    await service.scan({ rootPath: root, minSizeMb: 1 })
    const neverConfirm = async () => { assert.fail('must not ask to delete unknown files'); return true }
    await assert.rejects(service.trash(old, neverConfirm, async () => {}), /当前扫描结果/)
    await assert.rejects(service.trash({ scanId: service.getSnapshot().scanId, fileId: '/etc/passwd' }, neverConfirm, async () => {}), /当前扫描结果/)
  }))

  it('rejects changed files before asking for confirmation', async () => fixture(async root => {
    const service = await scanned(root)
    await writeFile(join(root, 'archive.zip'), 'changed')
    await assert.rejects(service.trash(target(service), async () => { assert.fail('changed file must be rescanned'); return true }, async () => {}), /已变化/)
  }))

  it('revalidates after confirmation and blocks replaced files and symlinked parents', async () => fixture(async root => {
    const service = await scanned(root)
    await assert.rejects(service.trash(target(service), async () => {
      await rename(join(root, 'archive.zip'), join(root, 'original.zip'))
      await largeFile(join(root, 'archive.zip'))
      return true
    }, async () => { assert.fail('replacement must not be trashed') }), /已变化/)
    await mkdir(join(root, 'folder'))
    await largeFile(join(root, 'folder', 'nested.zip'))
    await service.scan({ rootPath: root, minSizeMb: 1 })
    const snapshot = service.getSnapshot()
    const nested = snapshot.files.find(file => file.path.endsWith('nested.zip'))!
    await approve(service)
    await assert.rejects(service.trash({ scanId: snapshot.scanId, fileId: nested.id }, async () => {
      await rename(join(root, 'folder'), join(root, 'moved'))
      await symlink(join(root, 'moved'), join(root, 'folder'))
      return true
    }, async () => { assert.fail('changed path must not be trashed') }), /路径已改变/)
  }))

  it('serializes delete confirmations and preserves pending files on trash failure', async () => fixture(async root => {
    const service = await scanned(root)
    let finish!: (confirmed: boolean) => void
    let entered!: () => void
    const ready = new Promise<void>(resolve => { entered = resolve })
    const pending = service.trash(target(service), () => { entered(); return new Promise(resolve => { finish = resolve }) }, async () => { throw new Error('trash unavailable') })
    await ready
    await assert.rejects(service.trash(target(service), async () => true, async () => {}), /等待/)
    await assert.rejects(service.scan({ rootPath: root, minSizeMb: 1 }), /等待/)
    finish(true)
    await assert.rejects(pending, /trash unavailable/)
    assert.equal(service.getSnapshot().files[0].status, 'pending')
  }))

  it('uses only metadata for analysis and ignores invented IDs or invalid recommendations', async () => fixture(async root => {
    const service = await scanned(root, false)
    const file = service.getSnapshot().files[0]
    await service.analyze(async messages => {
      const data = JSON.parse(messages[1].content)
      assert.deepEqual(Object.keys(data[0]).sort(), ['id', 'modifiedAt', 'path', 'pathContext', 'sizeBytes'])
      return JSON.stringify({ summary: '请核对安装包用途', files: [{ ...resultFor('invented'), recommendation: 'candidate' }, { ...resultFor(file.id), recommendation: 'candidate', reason: '压缩包，删除前确认是否仍需使用' }] })
    })
    assert.equal(service.getSnapshot().files.length, 1)
    assert.equal(service.getSnapshot().files[0].recommendation, 'candidate')
    assert.equal(service.getSnapshot().files[0].status, 'pending')
    assert.equal(service.getSnapshot().files[0].analysisStatus, 'completed')
    const invalid = await scanned(root, false)
    await invalid.analyze(async messages => JSON.stringify({ files: [{ ...resultFor(JSON.parse(messages[1].content)[0].id), recommendation: 'delete-now' }] }))
    assert.equal(invalid.getSnapshot().files[0].analysisStatus, 'failed')
    assert.equal(invalid.getSnapshot().files[0].analysis, null)
  }))

  it('retains the file list when Codex fails, supports retry and resets summaries', async () => fixture(async root => {
    const service = await scanned(root, false)
    await service.analyze(async () => { throw new Error('Codex unavailable') })
    assert.equal(service.getSnapshot().aiError, 'Codex unavailable')
    assert.equal(service.getSnapshot().files.length, 1)
    assert.equal(service.getSnapshot().status, 'completed')
    await service.analyze(async () => 'not json')
    assert.ok(service.getSnapshot().aiError)
    await service.analyze(async () => '{"summary":"summary","files":[]}')
    assert.match(service.getSnapshot().aiError, /未返回/)
    assert.equal(service.getSnapshot().files[0].analysisStatus, 'failed')
    await approve(service)
    assert.equal(service.getSnapshot().summary, '已逐项分析')
    assert.equal(service.getSnapshot().aiError, '')
  }))

  it('blocks destructive operations during analysis and supports stopping a scan', async () => fixture(async root => {
    const service = await scanned(root, false)
    let finish!: (text: string) => void
    const analysis = service.analyze(() => new Promise(resolve => { finish = resolve }))
    await assert.rejects(service.trash(target(service), async () => true, async () => {}), /等待/)
    finish('{"files":[]}')
    await analysis
    for (let index = 0; index < 20; index++) await largeFile(join(root, `${index}.bin`))
    const scanning = service.scan({ rootPath: root, minSizeMb: 1 })
    while (service.getSnapshot().status !== 'scanning') await new Promise(resolve => setImmediate(resolve))
    service.cancel()
    await scanning
    assert.equal(service.getSnapshot().status, 'cancelled')
  }))

  it('rejects invalid thresholds and protects OS and configured application data', async () => fixture(async root => {
    const service = new SystemCleanupService([root])
    for (const minSizeMb of [0, -1, NaN, Infinity, 1048577]) await assert.rejects(service.scan({ rootPath: root, minSizeMb }), /阈值/)
    await assert.rejects(service.scan({ rootPath: root, minSizeMb: 1 }), /受保护/)
    assert.equal(isCleanupProtected('/System/Library/file'), true)
    assert.equal(isCleanupProtected('C:\\Windows\\file'), true)
    assert.equal(isCleanupProtected('D:/Users/../Program Files/tool'), true)
    assert.equal(isCleanupProtected('D:/Downloads/file.zip'), false)
    assert.equal(isCleanupProtected('/Users/example/Downloads/file.zip'), false)
  }))

  it('requires complete analysis before deletion and exposes errors on every missing row', async () => fixture(async root => {
    const service = await scanned(root, false)
    await assert.rejects(service.trash(target(service), async () => true, async () => {}), /完整 AI 分析/)
    await service.analyze(async () => JSON.stringify({ files: [resultFor('wrong-id')] }))
    assert.match(service.getSnapshot().aiError, /未返回/)
    assert.equal(service.getSnapshot().files[0].analysisStatus, 'failed')
    assert.equal(service.getSnapshot().files[0].analysis, null)
    await assert.rejects(service.trash(target(service), async () => true, async () => {}), /完整 AI 分析/)
    await service.analyze(async messages => JSON.stringify({ files: [{ ...resultFor(JSON.parse(messages[1].content)[0].id), impact: '' }] }))
    assert.equal(service.getSnapshot().files[0].analysisStatus, 'failed')
  }))

  it('preserves completed rows and retries only missing rows with a structured schema', async () => fixture(async root => {
    const service = await scanned(root, false)
    await largeFile(join(root, 'second.zip'))
    await service.scan({ rootPath: root, minSizeMb: 1 })
    let completedId = ''
    await service.analyze(async (messages, schema) => {
      assert.equal(schema.type, 'object')
      const data = JSON.parse(messages[1].content)
      completedId = data[0].id
      return JSON.stringify({ files: [resultFor(completedId)] })
    })
    assert.equal(service.getSnapshot().files.filter(file => file.analysisStatus === 'completed').length, 1)
    await service.analyze(async messages => {
      const data = JSON.parse(messages[1].content)
      assert.equal(data.length, 1)
      assert.notEqual(data[0].id, completedId)
      return JSON.stringify({ summary: '剩余一项已分析', files: [resultFor(data[0].id)] })
    })
    assert.equal(service.getSnapshot().files.filter(file => file.analysisStatus === 'completed').length, 2)
    assert.equal(service.getSnapshot().aiError, '')
    const detached = service.getSnapshot()
    detached.files[0].analysis!.purpose = 'mutated'
    assert.notEqual(service.getSnapshot().files[0].analysis!.purpose, 'mutated')
  }))

  it('distinguishes Flutter SDK symbols from project build symbols and retains SDK internals', async () => fixture(async root => {
    const path = join(root, 'flutter/bin/cache/artifacts/engine/darwin-x64-release/FlutterMacOS.framework.dSYM/Contents/Resources/DWARF')
    await mkdir(path, { recursive: true })
    await largeFile(join(path, 'FlutterMacOS'))
    const service = new SystemCleanupService()
    await service.scan({ rootPath: root, minSizeMb: 1 })
    await service.analyze(async messages => JSON.stringify({ files: [{ ...resultFor(JSON.parse(messages[1].content)[0].id), recommendation: 'candidate' }] }))
    assert.equal(service.getSnapshot().files[0].recommendation, 'keep')
    await assert.rejects(service.trash(target(service), async () => true, async () => {}), /Flutter SDK/)
    assert.equal(identifyCleanupFile(join(path, 'FlutterMacOS'))?.sdk, true)
    const project = identifyCleanupFile('/Users/example/project/build/macos/Build/Products/Release/FlutterMacOS.framework.dSYM/Contents/Resources/DWARF/FlutterMacOS')
    assert.equal(project?.sdk, false)
    assert.match(project!.label, /项目构建产物/)
    assert.match(project!.impact, /不保证恢复/)
  }))

  it('cancels a batch after one confirmation without moving any files', async () => fixture(async root => {
    const service = await bulkReady(root)
    let confirmations = 0
    const result = await service.trashBulk(bulkTarget(service), async files => {
      confirmations++
      assert.equal(files.length, 2)
      return false
    }, async () => { assert.fail('cancel must preserve all files') })
    assert.equal(confirmations, 1)
    assert.equal(result.cancelled, true)
    assert.equal(result.trashedCount, 0)
    assert.ok(result.snapshot.files.every(file => file.status === 'pending'))
  }))

  it('moves only the approved candidate set once and excludes keep/review from eligibility', async () => fixture(async root => {
    const service = await bulkReady(root)
    const paths: string[] = []
    const input = bulkTarget(service)
    input.fileIds.push(input.fileIds[0])
    let confirmations = 0
    const result = await service.trashBulk(input, async files => { confirmations++; assert.equal(files.length, 2); return true }, async path => { paths.push(path) })
    assert.equal(confirmations, 1)
    assert.equal(result.trashedCount, 2)
    assert.equal(result.trashedBytes, 4 * 1024 ** 2)
    assert.deepEqual(paths.sort(), [join(root, 'one.zip'), join(root, 'two.zip')])
    assert.equal(result.failures.length, 0)
    assert.equal(result.snapshot.files.filter(isBulkCleanupCandidate).length, 0)
    assert.equal(result.snapshot.files.filter(isRetainedCleanupFile).length, 1)
    assert.equal(result.snapshot.files.find(file => file.path.endsWith('review.zip'))?.status, 'pending')
  }))

  it('rejects stale, unknown, unanalysed and non-candidate bulk requests before asking to confirm', async () => fixture(async root => {
    const service = await bulkReady(root)
    const input = bulkTarget(service)
    const neverConfirm = async () => { assert.fail('invalid batch must not open a confirmation'); return true }
    const neverTrash = async () => { assert.fail('invalid batch must not move files') }
    for (const invalid of [
      { ...input, scanId: 'old-scan' }, { ...input, fileIds: [] }, { ...input, fileIds: ['unknown'] },
      ...service.getSnapshot().files.filter(file => file.recommendation !== 'candidate').map(file => ({ ...input, fileIds: [...input.fileIds, file.id] }))
    ]) await assert.rejects(service.trashBulk(invalid, neverConfirm, neverTrash), /批量清理/)
    const pending = await scanned(root, false)
    const snapshot = pending.getSnapshot()
    await assert.rejects(pending.trashBulk({ scanId: snapshot.scanId, fileIds: [snapshot.files[0].id] }, neverConfirm, neverTrash), /已完整分析/)
  }))

  it('revalidates the complete batch after confirmation before moving the first file', async () => fixture(async root => {
    const service = await bulkReady(root)
    await assert.rejects(service.trashBulk(bulkTarget(service), async files => {
      await writeFile(files[files.length - 1].path, 'modified while confirming')
      return true
    }, async () => { assert.fail('changed batch must not partially execute') }), /已变化/)
    assert.ok(service.getSnapshot().files.every(file => file.status === 'pending'))
  }))

  it('reports partial failures precisely and preserves failed files for retry', async () => fixture(async root => {
    const service = await bulkReady(root)
    const result = await service.trashBulk(bulkTarget(service), async () => true, async path => {
      if (path.endsWith('one.zip')) throw new Error('trash unavailable')
    })
    assert.equal(result.cancelled, false)
    assert.equal(result.trashedCount, 1)
    assert.equal(result.trashedBytes, 2 * 1024 ** 2)
    assert.equal(result.failures.length, 1)
    assert.equal(result.failures[0].path, join(root, 'one.zip'))
    assert.equal(result.failures[0].error, 'trash unavailable')
    assert.equal(result.snapshot.files.filter(isBulkCleanupCandidate).length, 1)
  }))

  it('serializes a batch with scans, analysis and individual confirmations', async () => fixture(async root => {
    const service = await bulkReady(root)
    let finish!: (confirmed: boolean) => void
    let entered!: () => void
    const ready = new Promise<void>(resolve => { entered = resolve })
    const batch = service.trashBulk(bulkTarget(service), () => { entered(); return new Promise(resolve => { finish = resolve }) }, async () => {})
    await ready
    await assert.rejects(service.scan({ rootPath: root, minSizeMb: 1 }), /等待/)
    await assert.rejects(service.analyze(async () => ''), /等待/)
    await assert.rejects(service.trash(target(service), async () => true, async () => {}), /等待/)
    await assert.rejects(service.trashBulk(bulkTarget(service), async () => true, async () => {}), /等待/)
    finish(false)
    await batch
  }))

  it('includes small installers below the large-file threshold and allows opting out', async () => fixture(async root => {
    await largeFile(join(root, 'Example-1.0.0.dmg'), 2)
    await largeFile(join(root, 'other.bin'), 2)
    const service = new SystemCleanupService()
    await service.scan({ rootPath: root, minSizeMb: 100 })
    assert.equal(service.getSnapshot().files.length, 1)
    assert.equal(service.getSnapshot().installerCount, 1)
    assert.equal(service.getSnapshot().files[0].installer?.version, '1.0.0')
    await service.scan({ rootPath: root, minSizeMb: 100, includeInstallers: false })
    assert.equal(service.getSnapshot().files.length, 0)
  }))

  it('groups historic builds, tells AI which version remains, and protects the newest installer', async () => fixture(async root => {
    const releases = join(root, 'releases')
    await mkdir(releases)
    for (const build of [11, 12, 17]) await largeFile(join(releases, `Asterkeel-Wallet-1.0.5+${build}-macos-feature.dmg`))
    const old = join(releases, 'Asterkeel-Wallet-1.0.5+11-macos-feature.dmg')
    await utimes(old, new Date('2030-01-01'), new Date('2030-01-01'))
    const service = new SystemCleanupService()
    await service.scan({ rootPath: root, minSizeMb: 100 })
    await service.analyze(async messages => {
      const files = JSON.parse(messages[1].content)
      assert.ok(files.every((file: { installerContext: { groupCount: number; latestVersion: string } }) => file.installerContext.groupCount === 3 && file.installerContext.latestVersion === '1.0.5+17'))
      return JSON.stringify({ files: files.map((file: { id: string }) => ({ ...resultFor(file.id), recommendation: 'candidate' })) })
    })
    const snapshot = service.getSnapshot()
    const latest = snapshot.files.find(file => file.installer?.isLatest)!
    assert.equal(latest.installer?.version, '1.0.5+17')
    assert.equal(latest.recommendation, 'keep')
    assert.equal(snapshot.files.filter(isRetainedCleanupFile).length, 1)
    assert.equal(snapshot.files.filter(isBulkCleanupCandidate).length, 2)
    await assert.rejects(service.trash({ scanId: snapshot.scanId, fileId: latest.id }, async () => true, async () => {}), /最新安装包/)
    const paths: string[] = []
    await service.trashBulk(bulkTarget(service), async () => true, async path => { paths.push(path) })
    assert.equal(paths.length, 2)
    assert.ok(!paths.includes(latest.path))
  }))

  it('rechecks the retained latest installer before deleting historic copies', async () => fixture(async root => {
    for (const version of ['1.0.0', '1.1.0']) await largeFile(join(root, `Example-${version}.dmg`))
    const service = new SystemCleanupService()
    await service.scan({ rootPath: root, minSizeMb: 100 })
    await service.analyze(async messages => JSON.stringify({ files: JSON.parse(messages[1].content).map((file: { id: string }) => ({ ...resultFor(file.id), recommendation: 'candidate' })) }))
    await assert.rejects(service.trashBulk(bulkTarget(service), async () => {
      await rm(join(root, 'Example-1.1.0.dmg'))
      return true
    }, async () => { assert.fail('must not remove historic copies when the retained latest disappears') }))
    assert.ok(service.getSnapshot().files.every(file => file.status === 'pending'))
  }))

  it('reserves installer capacity even when 200 larger files exist', async () => fixture(async root => {
    for (let index = 0; index < 201; index++) await largeFile(join(root, `${index}.bin`), 2)
    await largeFile(join(root, 'Example-1.0.0.dmg'), 1)
    const service = new SystemCleanupService()
    await service.scan({ rootPath: root, minSizeMb: 1 })
    const snapshot = service.getSnapshot()
    assert.equal(snapshot.files.length, 201)
    assert.equal(snapshot.files.filter(file => file.installer).length, 1)
    assert.equal(snapshot.truncated, true)
  }))

  it('compares numeric versions and separates installer families by platform, architecture and format', () => {
    assert.ok(compareInstallerVersions('1.10.0', '1.9.9') > 0)
    assert.ok(compareInstallerVersions('1.0.5+17', '1.0.5+9') > 0)
    assert.ok(compareInstallerVersions('1.0.0', '1.0.0-beta.2') > 0)
    assert.ok(compareInstallerVersions('1.0.0-beta.10', '1.0.0-beta.2') > 0)
    const family = identifyInstaller('/project/releases/App-1.0.0+11-macos-feature.dmg')!
    assert.equal(family.product, 'App')
    assert.equal(family.version, '1.0.0+11')
    assert.equal(family.groupKey, identifyInstaller('/project/releases/App-1.0.0+17-macos-main.dmg')!.groupKey)
    assert.notEqual(family.groupKey, identifyInstaller('/project/releases/App-1.0.0+17-macos-arm64.dmg')!.groupKey)
    assert.notEqual(family.groupKey, identifyInstaller('/project/releases/App-1.0.0+17-macos.zip')!.groupKey)
    assert.notEqual(family.groupKey, identifyInstaller('/other/releases/App-1.0.0+17-macos.dmg')!.groupKey)
    assert.notEqual(identifyInstaller('/downloads/App.dmg')!.groupKey, identifyInstaller('/downloads/App-1.0.0.dmg')!.groupKey)
    assert.equal(identifyInstaller('/project/source/bin/helper.exe'), null)
    assert.equal(identifyInstaller('/documents/backup.zip'), null)
  })
})
