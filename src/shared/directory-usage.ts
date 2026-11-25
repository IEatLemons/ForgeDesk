export type DirectoryUsageEntry = {
  path: string; name: string; kind: 'directory' | 'file' | 'link' | 'other'
  sizeBytes: number; logicalBytes: number; fileCount: number; errorCount: number; mountCount: number
  status: 'pending' | 'scanning' | 'completed' | 'error'; error: string
}
export type DirectoryUsageSnapshot = {
  path: string; parentPath: string | null; ancestors: Array<{ name: string; path: string }>
  status: 'idle' | 'scanning' | 'completed' | 'cancelled' | 'failed'
  entries: DirectoryUsageEntry[]; currentPath: string; filesScanned: number; error: string; updatedAt: string
}
export type DirectoryUsageVolume = { mount: string; filesystem: string; totalBytes: number; usedBytes: number; availableBytes: number; usagePercent: number }
export type DirectoryUsageVolumes = { volumes: DirectoryUsageVolume[]; homePath: string; error: string }
