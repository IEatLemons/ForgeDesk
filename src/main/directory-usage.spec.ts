import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, it } from 'node:test'
import { DirectoryUsageService } from './directory-usage.js'

async function fixture(run: (path: string) => Promise<void>) {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'directory-usage-')))
  try { await run(path) } finally { await rm(path, { recursive: true, force: true }) }
}
async function completed(service: DirectoryUsageService) {
  for (let attempt = 0; attempt < 500; attempt++) {
    const result = service.getSnapshot()
    if (result.status !== 'scanning') return result
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('Directory measurement timed out')
}
describe('manual directory usage browser', () => {
  it('lists the entire layer including hidden folders and app contents without thresholds', async () => fixture(async path => {
    await mkdir(join(path, '.hidden'))
    await mkdir(join(path, 'Example.app/Contents'), { recursive: true })
    await writeFile(join(path, '.hidden/small.txt'), '12345')
    await writeFile(join(path, 'Example.app/Contents/data'), '1234567')
    await writeFile(join(path, 'root.txt'), '123')
    const service = new DirectoryUsageService()
    await service.browse({ path })
    const result = await completed(service)
    assert.equal(result.entries.length, 3)
    assert.equal(result.entries.find(row => row.name === '.hidden')?.logicalBytes, 5)
    assert.equal(result.entries.find(row => row.name === 'Example.app')?.logicalBytes, 7)
    assert.equal(result.entries.find(row => row.name === 'root.txt')?.logicalBytes, 3)
    await service.browse({ path: join(path, 'Example.app') })
    const child = await completed(service)
    assert.equal(child.parentPath, path)
    assert.equal(child.entries[0].name, 'Contents')
    assert.equal(child.ancestors.at(-1)?.path, join(path, 'Example.app'))
  }))
  it('does not follow symbolic links or traverse another volume, which can be browsed separately', async () => fixture(async path => {
    const disk = join(path, 'External Drive')
    await mkdir(disk); await writeFile(join(disk, 'data'), 'abcdef')
    await symlink(disk, join(path, 'link'))
    const service = new DirectoryUsageService((target, device) => target.startsWith(disk) ? 2 : 1)
    await service.browse({ path })
    const root = await completed(service)
    assert.equal(root.entries.find(row => row.name === 'External Drive')?.mountCount, 1)
    assert.equal(root.entries.find(row => row.name === 'External Drive')?.sizeBytes, 0)
    assert.equal(root.entries.find(row => row.name === 'link')?.kind, 'link')
    await service.browse({ path: disk })
    assert.equal((await completed(service)).entries[0].logicalBytes, 6)
  }))
  it('invalidates cached subdirectory sizes on explicit refresh', async () => fixture(async path => {
    await mkdir(join(path, 'sub')); await writeFile(join(path, 'sub/file'), 'a')
    const service = new DirectoryUsageService()
    await service.browse({ path }); await completed(service)
    await writeFile(join(path, 'sub/file'), '123456')
    await service.browse({ path, refresh: true })
    assert.equal((await completed(service)).entries[0].logicalBytes, 6)
  }))
  it('cancels previous work and rejects late results while changing directories', async () => fixture(async path => {
    await mkdir(join(path, 'first')); await mkdir(join(path, 'second'))
    for (let index = 0; index < 60; index++) await writeFile(join(path, 'first', String(index)), 'x')
    const service = new DirectoryUsageService()
    const previous = service.browse({ path: join(path, 'first') })
    await service.browse({ path: join(path, 'second') })
    await previous
    assert.equal((await completed(service)).path, join(path, 'second'))
    await service.browse({ path })
    service.cancel()
    assert.equal(service.getSnapshot().status, 'cancelled')
  }))
  it('shows partial permission errors rather than silently reporting an empty folder', async () => fixture(async path => {
    if (process.platform === 'win32') return
    const folder = join(path, 'private')
    await mkdir(folder); await writeFile(join(folder, 'file'), 'x'); await chmod(folder, 0)
    try {
      const service = new DirectoryUsageService()
      await service.browse({ path })
      const result = await completed(service)
      assert.equal(result.entries[0].status, 'error')
      assert.ok(result.entries[0].errorCount > 0)
    } finally { await chmod(folder, 0o700) }
  }))
  it('rejects file and relative paths and returns detached snapshots', async () => fixture(async path => {
    await writeFile(join(path, 'file'), 'x')
    const service = new DirectoryUsageService()
    await assert.rejects(service.browse({ path: 'relative' }), /绝对/)
    await assert.rejects(service.browse({ path: join(path, 'file') }), /目录/)
    await service.browse({ path })
    const snapshot = await completed(service)
    snapshot.entries[0].name = 'mutated'
    assert.equal(service.getSnapshot().entries[0].name, 'file')
  }))
})
