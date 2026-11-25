import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, it } from 'node:test'
import { appBundleFromExecutable, buildApplicationProject, inspectBuildApplication, measureAppBundle } from './system-cleanup-apps.js'
import { SystemCleanupService } from './system-cleanup.js'
import { isBulkCleanupCandidate, isRetainedCleanupFile } from '../shared/system-cleanup.js'

async function fixture(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'forgedesk-app-cleanup-'))
  try { await run(root) } finally { await rm(root, { recursive: true, force: true }) }
}
async function application(path: string, version = '1.0.0', cpu = 0x0100000c): Promise<void> {
  await mkdir(join(path, 'Contents/MacOS'), { recursive: true })
  await mkdir(join(path, 'Contents/Resources'), { recursive: true })
  await writeFile(join(path, 'Contents/Info.plist'), `<?xml version="1.0"?><plist><dict><key>CFBundleIdentifier</key><string>app.example.desktop</string><key>CFBundleName</key><string>Example</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>${version}</string><key>CFBundleVersion</key><string>${version}</string><key>CFBundleExecutable</key><string>Example</string></dict></plist>`)
  const header = Buffer.alloc(32); header.writeUInt32LE(0xfeedfacf, 0); header.writeUInt32LE(cpu, 4)
  await writeFile(join(path, 'Contents/MacOS/Example'), header)
  await writeFile(join(path, 'Contents/Resources/data.bin'), Buffer.alloc(2048))
}
async function analyze(service: SystemCleanupService): Promise<void> {
  await service.analyze(async messages => JSON.stringify({ summary: '核对整个构建应用', files: JSON.parse(messages[1].content).map((file: { id: string }) => ({
    id: file.id, recommendation: 'candidate', purpose: '项目打包产生的应用包', impact: '丢失该构建副本，已安装的独立应用不受影响', recovery: '从归档恢复或用源码和工具链重新打包', reason: '确认保留版本可用且没有回滚需求后清理整个包'
  })) }))
}
function target(service: SystemCleanupService) {
  const snapshot = service.getSnapshot()
  return { scanId: snapshot.scanId, fileIds: snapshot.files.filter(isBulkCleanupCandidate).map(file => file.id) }
}

describe('packaged application cleanup', () => {
  it('counts an app atomically below the size threshold, groups build batches and preserves the newer version', async () => fixture(async root => {
    const old = join(root, 'dist/old/Example.app'), latest = join(root, '.cache/package-new/mac/Example.app')
    await application(old); await application(latest, '1.1.0')
    const service = new SystemCleanupService([], async () => [])
    await service.scan({ rootPath: root, minSizeMb: 100 })
    let snapshot = service.getSnapshot()
    assert.equal(snapshot.applicationCount, 2)
    assert.equal(snapshot.files.length, 2)
    assert.ok(snapshot.files.every(file => file.path.endsWith('.app') && file.application?.fileCount === 3 && file.sizeBytes > 2048))
    assert.ok(snapshot.files.every(file => file.application?.groupCount === 2))
    assert.equal(snapshot.files.find(file => file.application?.isLatest)?.path, latest)
    await analyze(service)
    snapshot = service.getSnapshot()
    assert.equal(snapshot.files.filter(isRetainedCleanupFile).length, 1)
    assert.equal(snapshot.files.filter(isBulkCleanupCandidate).length, 1)
    const moved: string[] = []
    const result = await service.trashBulk(target(service), async () => true, async path => { moved.push(path); await rename(path, join(root, 'trashed.app')) })
    assert.deepEqual(moved, [old])
    assert.equal(result.trashedCount, 1)
    assert.ok((await readFile(join(root, 'trashed.app/Contents/Info.plist'), 'utf8')).includes('1.0.0'))
    assert.ok((await readFile(join(latest, 'Contents/Info.plist'), 'utf8')).includes('1.1.0'))
  }))

  it('keeps nested helper bundles inside their parent and does not follow external links', async () => fixture(async root => {
    const app = join(root, 'build/Example.app')
    await application(app)
    await application(join(app, 'Contents/Frameworks/Helper.app'))
    await writeFile(join(root, 'outside.bin'), Buffer.alloc(1024 ** 2))
    const before = await measureAppBundle(app)
    await symlink(join(root, 'outside.bin'), join(app, 'Contents/Resources/outside'))
    const after = await measureAppBundle(app)
    assert.equal(after.sizeBytes, before.sizeBytes)
    assert.equal(after.fileCount, 6)
    const service = new SystemCleanupService([], async () => [])
    await service.scan({ rootPath: root, minSizeMb: 100 })
    assert.equal(service.getSnapshot().applicationCount, 1)
    assert.equal(service.getSnapshot().files[0].path, app)
  }))

  it('excludes installed applications, ordinary app folders, and protected current applications', async () => fixture(async root => {
    const normal = join(root, 'Example.app'), installed = join(root, 'Applications/dist/Example.app'), current = join(root, 'dist/current/Example.app')
    for (const path of [normal, installed, current]) await application(path)
    const service = new SystemCleanupService([current], async () => [])
    await service.scan({ rootPath: root, minSizeMb: 100 })
    assert.equal(service.getSnapshot().files.length, 0)
    assert.equal(buildApplicationProject('/Applications/Example.app'), null)
    assert.equal(buildApplicationProject('/Users/example/Applications/build/Example.app'), null)
    assert.equal(buildApplicationProject(join(current, 'Contents/Frameworks/Nested.app')), null)
  }))

  it('supports opting out and refuses incomplete or externally redirected bundles', async () => fixture(async root => {
    const app = join(root, 'dist/Example.app')
    await application(app)
    const service = new SystemCleanupService([], async () => [])
    await service.scan({ rootPath: root, minSizeMb: 100, includeBuiltApps: false })
    assert.equal(service.getSnapshot().applicationCount, 0)
    await mkdir(join(root, 'dist/Broken.app'))
    await service.scan({ rootPath: root, minSizeMb: 100 })
    assert.equal(service.getSnapshot().applicationCount, 1)
    await rename(join(app, 'Contents'), join(root, 'external-contents'))
    await symlink(join(root, 'external-contents'), join(app, 'Contents'))
    await assert.rejects(inspectBuildApplication(app, []), /包外/)
  }))

  it('revalidates nested app content after confirmation before moving the bundle', async () => fixture(async root => {
    const app = join(root, 'build/Example.app')
    await application(app)
    const service = new SystemCleanupService([], async () => [])
    await service.scan({ rootPath: root, minSizeMb: 100 }); await analyze(service)
    await assert.rejects(service.trashBulk(target(service), async () => {
      await writeFile(join(app, 'Contents/Resources/data.bin'), 'changed nested resource')
      return true
    }, async () => { assert.fail('changed bundle must not be moved') }), /包内容.*变化/)
    assert.equal(service.getSnapshot().files[0].status, 'pending')
  }))

  it('blocks an app that starts after scanning and does not offer unknown running status for bulk deletion', async () => fixture(async root => {
    const app = join(root, 'out/Example.app')
    await application(app)
    let running: string[] | null = []
    const service = new SystemCleanupService([], async () => running)
    await service.scan({ rootPath: root, minSizeMb: 100 }); await analyze(service)
    const input = target(service)
    running = [app]
    await assert.rejects(service.trashBulk(input, async () => { assert.fail('running app must be blocked before confirmation'); return true }, async () => {}), /正在运行/)
    await service.scan({ rootPath: root, minSizeMb: 100 }); await analyze(service)
    assert.equal(service.getSnapshot().files[0].recommendation, 'keep')
    running = null
    await service.scan({ rootPath: root, minSizeMb: 100 }); await analyze(service)
    assert.equal(service.getSnapshot().files[0].recommendation, 'review')
    assert.equal(target(service).fileIds.length, 0)
  }))

  it('allows cleaning old builds while the retained newer build runs and blocks loss of the retained build', async () => fixture(async root => {
    const old = join(root, 'dist/old/Example.app'), latest = join(root, 'dist/latest/Example.app')
    await application(old); await application(latest, '2.0.0')
    const service = new SystemCleanupService([], async () => [latest])
    await service.scan({ rootPath: root, minSizeMb: 100 }); await analyze(service)
    const result = await service.trashBulk(target(service), async () => true, async path => { assert.equal(path, old) })
    assert.equal(result.trashedCount, 1)
    await service.scan({ rootPath: root, minSizeMb: 100 }); await analyze(service)
    await assert.rejects(service.trashBulk(target(service), async () => { await rm(latest, { recursive: true }); return true }, async () => { assert.fail('retained newer build must remain available') }))
  }))

  it('separates architectures and resolves helpers to their containing application', async () => fixture(async root => {
    const arm = join(root, 'dist/arm/Example.app'), intel = join(root, 'dist/intel/Example.app')
    await application(arm); await application(intel, '1.0.0', 0x01000007)
    const armInfo = await inspectBuildApplication(arm, []), intelInfo = await inspectBuildApplication(intel, [])
    assert.equal(armInfo.architecture, 'arm64')
    assert.equal(intelInfo.architecture, 'x64')
    assert.notEqual(armInfo.groupKey, intelInfo.groupKey)
    assert.equal(appBundleFromExecutable(`${arm}/Contents/Frameworks/Helper.app/Contents/MacOS/Helper`), arm)
  }))
})
