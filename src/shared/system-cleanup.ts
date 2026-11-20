export type SystemCleanupFile = {
  id: string
  path: string
  sizeBytes: number
  modifiedAt: string
  recommendation: 'review' | 'keep' | 'candidate'
  reason: string
  status: 'pending' | 'trashed'
}

export type SystemCleanupSnapshot = {
  scanId: string
  rootPath: string
  minSizeMb: number
  status: 'idle' | 'scanning' | 'analyzing' | 'completed' | 'cancelled' | 'failed'
  currentPath: string
  filesScanned: number
  skippedCount: number
  candidateCount: number
  truncated: boolean
  error: string
  aiError: string
  summary: string
  files: SystemCleanupFile[]
}

export type SystemCleanupStartInput = { rootPath?: string; minSizeMb: number }
export type SystemCleanupTrashInput = { scanId: string; fileId: string }
export type SystemCleanupTrashResult = { cancelled: boolean; snapshot: SystemCleanupSnapshot }
