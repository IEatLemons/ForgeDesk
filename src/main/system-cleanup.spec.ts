import assert from 'node:assert/strict'
import { mkdtemp, mkdir, open, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, it } from 'node:test'
import { SystemCleanupService, isCleanupProtected } from './system-cleanup.js'

async function fixture(run: (root: string) => Promise<void>): Promise<void> {
  const root = await realpath(await mkdtemp(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'forgedesk-cleanup-tests-')))
  try { await run(root) } finally { await rm(root, { recursive: true, force: true }) }
}
async function largeFile(path: string, mb = 2): Promise<void> {
  const file = await open(path, 'w')
  try { await file.truncate(mb * 1024 ** 2) } finally { await file.close() }
}
async function scanned(root: string): Promise<SystemCleanupService> {
  await largeFile(join(root, 'archive.zip'))
  const service = new SystemCleanupService()
  await service.scan({ rootPath: root, minSizeMb: 1 })
  return service
}
function target(service: SystemCleanupService) {
  const snapshot = service.getSnapshot()
  return { scanId: snapshot.scanId, fileId: snapshot.files[0].id }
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
    const service = await scanned(root)
    const file = service.getSnapshot().files[0]
    await service.analyze(async messages => {
      const data = JSON.parse(messages[1].content)
      assert.deepEqual(Object.keys(data[0]).sort(), ['id', 'modifiedAt', 'path', 'sizeBytes'])
      return JSON.stringify({ summary: '请核对安装包用途', files: [{ id: 'invented', recommendation: 'candidate', reason: 'delete' }, { id: file.id, recommendation: 'candidate', reason: '压缩包，删除前确认是否仍需使用' }] })
    })
    assert.equal(service.getSnapshot().files.length, 1)
    assert.equal(service.getSnapshot().files[0].recommendation, 'candidate')
    assert.equal(service.getSnapshot().files[0].status, 'pending')
    const before = service.getSnapshot().files[0].reason
    await service.analyze(async () => JSON.stringify({ files: [{ id: file.id, recommendation: 'delete-now', reason: 'unsafe' }] }))
    assert.equal(service.getSnapshot().files[0].reason, before)
  }))

  it('retains the file list when Codex fails, supports retry and resets summaries', async () => fixture(async root => {
    const service = await scanned(root)
    await service.analyze(async () => { throw new Error('Codex unavailable') })
    assert.equal(service.getSnapshot().aiError, 'Codex unavailable')
    assert.equal(service.getSnapshot().files.length, 1)
    assert.equal(service.getSnapshot().status, 'completed')
    await service.analyze(async () => 'not json')
    assert.ok(service.getSnapshot().aiError)
    for (let index = 0; index < 2; index++) await service.analyze(async () => '```json\n{"summary":"summary","files":[]}\n```')
    assert.equal(service.getSnapshot().summary, 'summary')
    assert.equal(service.getSnapshot().aiError, '')
  }))

  it('blocks destructive operations during analysis and supports stopping a scan', async () => fixture(async root => {
    const service = await scanned(root)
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
    assert.equal(isCleanupProtected('/Users/example/Downloads/file.zip'), false)
  }))
})
