import { basename, dirname, extname } from 'node:path'
import type { SystemCleanupInstaller } from '../shared/system-cleanup.js'

export function identifyInstaller(path: string): SystemCleanupInstaller | null {
  const extension = extname(path).toLowerCase()
  const name = basename(path, extname(path))
  const releasePath = /(?:^|[/\\])(?:releases?|installers?|dist|downloads)(?:[/\\]|$)/i.test(path)
  if (!['.dmg', '.pkg', '.msi', '.deb', '.rpm', '.appimage'].includes(extension)
    && !(extension === '.exe' && (releasePath || /(?:setup|install)/i.test(name)))
    && !(extension === '.zip' && releasePath && /\d+\.\d+(?:\.\d+)?/.test(name))) return null
  const match = name.match(/(?:^|[-_\s])v?(\d+\.\d+(?:\.\d+)?(?:-(?:alpha|beta|rc|preview|dev|canary)(?:\.\d+)?)?(?:\+\d+)?)/i)
  const version = match?.[1] ?? ''
  const product = (match ? name.slice(0, match.index).replace(/[-_\s]+$/, '') : name.replace(/\s*\(\d+\)$/, '')).trim() || name
  // Keep separate distributions for each directory, platform, architecture and format.
  const platform = /(?:macos|darwin|mac)(?:[-_\s]|$)/i.test(name) ? 'macos'
    : /(?:windows|win32|win)(?:[-_\s]|$)/i.test(name) ? 'windows'
      : /linux/i.test(name) ? 'linux' : ''
  const architecture = /universal/i.test(name) ? 'universal' : /(?:arm64|aarch64)/i.test(name) ? 'arm64' : /(?:x64|x86_64|amd64)/i.test(name) ? 'x64' : ''
  return { product, version, groupKey: `${dirname(path)}\0${product.toLowerCase()}\0${platform}\0${architecture}\0${extension}\0${version ? 'versioned' : 'unversioned'}`, groupCount: 1, latestPath: path, latestVersion: version, isLatest: true }
}

export function compareInstallerVersions(a: string, b: string): number {
  const parse = (version: string): number[] => {
    const match = version.match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:-(alpha|beta|rc|preview|dev|canary)(?:\.(\d+))?)?(?:\+(\d+))?$/i)
    if (!match) return [0, 0, 0, 0, 0, 0]
    const rank: Record<string, number> = { dev: 1, canary: 2, preview: 3, alpha: 4, beta: 5, rc: 6 }
    return [Number(match[1]), Number(match[2]), Number(match[3]) || 0, match[4] ? rank[match[4].toLowerCase()] : 100, Number(match[5]) || 0, Number(match[6]) || 0]
  }
  const left = parse(a), right = parse(b)
  for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1
  return 0
}
