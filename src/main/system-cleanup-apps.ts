import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, open, readdir, readFile, readlink, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { SystemCleanupApplication } from '../shared/system-cleanup.js'

const execFileAsync = promisify(execFile)

export function appBundleFromExecutable(path: string): string | null {
  return path.trim().match(/^(\/.*?\.app)(?:\/|$)/i)?.[1] ?? null
}

export function buildApplicationProject(path: string): string | null {
  const normalized = resolve(path).replace(/\\/g, '/')
  if (!/\.app$/i.test(normalized) || normalized.match(/\.app(?:\/|$)/gi)?.length !== 1) return null
  if (/(?:^|\/)(applications|node_modules|pods|vendor|\.git|\.ssh|\.aws|\.codex)(?:\/|$)/i.test(normalized)) return null
  const marker = normalized.match(/\/(?:dist|build|out)(?:\/|$)|\/\.cache\/(?:package[^/]*|quick-build)(?:\/|$)/i)
  return marker?.index !== undefined && marker.index > 0 ? normalized.slice(0, marker.index) : null
}

export async function readRunningAppBundles(): Promise<string[] | null> {
  if (process.platform !== 'darwin') return null
  try {
    const { stdout } = await execFileAsync('/bin/ps', ['-axo', 'comm='], { timeout: 5000, maxBuffer: 4 * 1024 ** 2 })
    const paths = [...new Set(stdout.split('\n').map(appBundleFromExecutable).filter((path): path is string => Boolean(path)))]
    return await Promise.all(paths.map(path => realpath(path).catch(() => resolve(path))))
  } catch { return null }
}

function decodeXml(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|apos);/g, entity => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" })[entity]!)
}

async function readBundleInfo(path: string): Promise<Record<string, unknown>> {
  const plistPath = join(path, 'Contents', 'Info.plist')
  const actual = await realpath(plistPath)
  const part = relative(path, actual)
  if (isAbsolute(part) || part === '..' || part.startsWith(`..${sep}`)) throw new Error('应用描述文件指向包外')
  const info = await lstat(plistPath)
  if (!info.isFile() || info.isSymbolicLink() || info.size > 1024 ** 2) throw new Error('应用包 Info.plist 无效')
  const content = await readFile(plistPath)
  if (content.subarray(0, 6).toString() === 'bplist') {
    const { stdout } = await execFileAsync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', plistPath], { timeout: 3000, maxBuffer: 1024 ** 2 })
    return JSON.parse(stdout) as Record<string, unknown>
  }
  const values: Record<string, unknown> = {}
  for (const key of ['CFBundleIdentifier', 'CFBundleName', 'CFBundleShortVersionString', 'CFBundleVersion', 'CFBundleExecutable', 'CFBundlePackageType']) {
    const value = content.toString('utf8').match(new RegExp(`<key>\\s*${key}\\s*</key>\\s*<string>([\\s\\S]*?)</string>`))?.[1]
    if (value) values[key] = decodeXml(value.trim())
  }
  return values
}

async function executableArchitecture(path: string): Promise<string> {
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(4096)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    if (bytesRead < 8) return 'unknown'
    const magic = buffer.readUInt32BE(0)
    const cpus: number[] = []
    if ([0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca].includes(magic)) {
      const read = (offset: number) => magic === 0xbebafeca || magic === 0xbfbafeca ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset)
      const count = read(4), stride = magic === 0xcafebabf || magic === 0xbfbafeca ? 32 : 20
      for (let index = 0; index < Math.min(count, 32) && 12 + index * stride <= bytesRead; index++) cpus.push(read(8 + index * stride))
    } else if ([0xfeedface, 0xfeedfacf].includes(magic)) cpus.push(buffer.readUInt32BE(4))
    else if ([0xcefaedfe, 0xcffaedfe].includes(magic)) cpus.push(buffer.readUInt32LE(4))
    const names = [...new Set(cpus.map(cpu => cpu === 0x0100000c ? 'arm64' : cpu === 0x01000007 ? 'x64' : String(cpu)))].sort()
    return names.length ? names.join('+') : 'unknown'
  } finally { await file.close() }
}

export async function inspectBuildApplication(path: string, runningPaths: string[] | null): Promise<SystemCleanupApplication> {
  const project = buildApplicationProject(path)
  if (!project) throw new Error('仅支持项目构建目录中的应用包')
  const values = await readBundleInfo(path)
  const text = (key: string) => typeof values[key] === 'string' ? String(values[key]).trim() : ''
  const bundleId = text('CFBundleIdentifier'), executable = text('CFBundleExecutable')
  if (!bundleId || !executable || basename(executable) !== executable || text('CFBundlePackageType') !== 'APPL') throw new Error('不是有效的应用程序包')
  const binary = await realpath(join(path, 'Contents', 'MacOS', executable))
  const part = relative(path, binary)
  if (isAbsolute(part) || part === '..' || part.startsWith(`..${sep}`)) throw new Error('应用可执行文件指向包外')
  const architecture = await executableArchitecture(binary)
  return {
    bundleId, product: text('CFBundleName') || basename(path, '.app'), version: text('CFBundleShortVersionString'), buildVersion: text('CFBundleVersion'), architecture,
    projectPath: project, groupKey: `${project}\0${bundleId}\0${architecture}`, groupCount: 1, latestPath: path,
    latestVersion: text('CFBundleShortVersionString'), isLatest: true, running: runningPaths?.some(running => resolve(running) === resolve(path)) ?? false,
    runningCheckSucceeded: runningPaths !== null, fileCount: 0
  }
}

export async function measureAppBundle(path: string, options: { cancelled?: () => boolean; onFile?: (path: string) => void } = {}): Promise<{ sizeBytes: number; fileCount: number; modifiedMs: number; fingerprint: string }> {
  const hash = createHash('sha256')
  let sizeBytes = 0, fileCount = 0, modifiedMs = 0
  async function visit(current: string): Promise<void> {
    if (options.cancelled?.()) throw new Error('应用包扫描已停止')
    const info = await lstat(current)
    modifiedMs = Math.max(modifiedMs, info.mtimeMs)
    hash.update(JSON.stringify([relative(path, current), info.dev, info.ino, info.mode, info.size, info.mtimeMs, info.ctimeMs]))
    if (info.isSymbolicLink()) { hash.update(await readlink(current)); return }
    if (info.isDirectory()) {
      for (const name of (await readdir(current)).sort()) await visit(join(current, name))
    } else if (info.isFile()) { sizeBytes += info.size; fileCount++; options.onFile?.(current) }
  }
  await visit(path)
  return { sizeBytes, fileCount, modifiedMs, fingerprint: hash.digest('hex') }
}
