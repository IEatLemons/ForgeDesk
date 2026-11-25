import { lstat, opendir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, parse } from 'node:path'
import type { DirectoryUsageEntry, DirectoryUsageSnapshot } from '../shared/directory-usage.js'

type Totals = Pick<DirectoryUsageEntry, 'sizeBytes' | 'logicalBytes' | 'fileCount' | 'errorCount' | 'mountCount'>
type Job = { cancelled: boolean; snapshot: DirectoryUsageSnapshot }
const zero = (): Totals => ({ sizeBytes: 0, logicalBytes: 0, fileCount: 0, errorCount: 0, mountCount: 0 })
const empty = (): DirectoryUsageSnapshot => ({ path: '', parentPath: null, ancestors: [], status: 'idle', entries: [], currentPath: '', filesScanned: 0, error: '', updatedAt: '' })
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export class DirectoryUsageService {
  private job: Job = { cancelled: false, snapshot: empty() }
  private serial = 0
  private cache = new Map<string, { totals: Totals; at: number }>()
  constructor(private readonly deviceForPath: (path: string, device: number) => number = (_path, device) => device) {}

  getSnapshot(): DirectoryUsageSnapshot {
    return { ...this.job.snapshot, ancestors: this.job.snapshot.ancestors.map(value => ({ ...value })), entries: this.job.snapshot.entries.map(value => ({ ...value })) }
  }
  cancel(): void {
    this.serial++
    this.job.cancelled = true
    if (this.job.snapshot.status === 'scanning') this.job.snapshot.status = 'cancelled'
  }

  async browse(input: { path: string; refresh?: boolean }): Promise<DirectoryUsageSnapshot> {
    this.cancel()
    const serial = ++this.serial
    if (!input || typeof input.path !== 'string' || !isAbsolute(input.path)) throw new Error('请输入绝对目录路径')
    const path = await realpath(input.path)
    const rootInfo = await lstat(path)
    if (!rootInfo.isDirectory()) throw new Error('请选择一个目录')
    if (serial !== this.serial) return this.getSnapshot()
    if (input.refresh) this.cache.clear()
    const ancestors: DirectoryUsageSnapshot['ancestors'] = []
    let current = path
    while (true) {
      ancestors.unshift({ name: basename(current) || parse(current).root, path: current })
      const parent = dirname(current)
      if (parent === current) break
      current = parent
    }
    const job: Job = { cancelled: false, snapshot: { ...empty(), path, parentPath: dirname(path) === path ? null : dirname(path), ancestors, status: 'scanning' } }
    this.job = job
    const visitedDirectories = new Set<string>([`${rootInfo.dev}:${rootInfo.ino}`])
    const cached = (path: string): Totals | undefined => {
      const item = this.cache.get(path)
      return item && Date.now() - item.at < 60_000 ? item.totals : undefined
    }
    const remember = (path: string, totals: Totals) => {
      if (job.cancelled || totals.errorCount || totals.mountCount) return
      if (this.cache.size >= 5000) this.cache.delete(this.cache.keys().next().value!)
      this.cache.set(path, { totals: { ...totals }, at: Date.now() })
    }
    const walk = async (path: string): Promise<Totals> => {
      if (job.cancelled) return zero()
      job.snapshot.currentPath = path
      try {
        const info = await lstat(path)
        if (info.isSymbolicLink()) return zero()
        if (this.deviceForPath(path, info.dev) !== this.deviceForPath(job.snapshot.path, rootInfo.dev)) return { ...zero(), mountCount: 1 }
        if (info.isFile()) {
          job.snapshot.filesScanned++
          return { ...zero(), sizeBytes: typeof info.blocks === 'number' ? info.blocks * 512 : info.size, logicalBytes: info.size, fileCount: 1 }
        }
        if (!info.isDirectory()) return zero()
        const identity = `${info.dev}:${info.ino}`
        if (visitedDirectories.has(identity)) return { ...zero(), mountCount: 1 }
        visitedDirectories.add(identity)
        const previous = cached(path)
        if (previous) return { ...previous }
        const totals = { ...zero(), sizeBytes: typeof info.blocks === 'number' ? info.blocks * 512 : 0 }
        const entries = await opendir(path)
        for await (const entry of entries) {
          if (job.cancelled) break
          const child = await walk(join(path, entry.name))
          for (const key of Object.keys(totals) as Array<keyof Totals>) totals[key] += child[key]
        }
        remember(path, totals)
        return totals
      } catch { return { ...zero(), errorCount: 1 } }
    }
    const run = async (): Promise<void> => {
      try {
        const directory = await opendir(path)
        for await (const entry of directory) {
          if (job.cancelled) break
          const childPath = join(path, entry.name)
          try {
            const info = await lstat(childPath)
            const kind = info.isSymbolicLink() ? 'link' : info.isDirectory() ? 'directory' : info.isFile() ? 'file' : 'other'
            const row: DirectoryUsageEntry = { ...zero(), path: childPath, name: entry.name, kind, status: kind === 'directory' ? 'pending' : 'completed', error: '' }
            if (kind === 'file') { job.snapshot.filesScanned++; Object.assign(row, { sizeBytes: typeof info.blocks === 'number' ? info.blocks * 512 : info.size, logicalBytes: info.size, fileCount: 1 }) }
            job.snapshot.entries.push(row)
          } catch (error) { job.snapshot.entries.push({ ...zero(), path: childPath, name: entry.name, kind: 'other', status: 'error', error: message(error), errorCount: 1 }) }
        }
        // Publish the full current layer before measuring its subdirectories.
        for (const row of job.snapshot.entries) {
          if (job.cancelled) break
          if (row.kind !== 'directory') continue
          row.status = 'scanning'
          Object.assign(row, await walk(row.path))
          row.status = row.errorCount ? 'error' : 'completed'
          if (row.errorCount) row.error = `${row.errorCount} 处无法读取，仅统计可访问部分`
        }
        job.snapshot.status = job.cancelled ? 'cancelled' : 'completed'
      } catch (error) {
        if (!job.cancelled) { job.snapshot.status = 'failed'; job.snapshot.error = message(error) }
      } finally {
        for (const row of job.snapshot.entries) if (row.status === 'scanning') row.status = 'pending'
        job.snapshot.currentPath = ''; job.snapshot.updatedAt = new Date().toISOString()
      }
    }
    void run()
    return this.getSnapshot()
  }
}
