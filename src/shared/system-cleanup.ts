export type SystemCleanupFile = {
  id: string
  path: string
  sizeBytes: number
  modifiedAt: string
  recommendation: 'review' | 'keep' | 'candidate'
  reason: string
  analysisStatus: 'pending' | 'analyzing' | 'completed' | 'failed'
  analysisError: string
  analysis: { purpose: string; impact: string; recovery: string } | null
  status: 'pending' | 'trashed'
  installer?: SystemCleanupInstaller
  application?: SystemCleanupApplication
}

export type SystemCleanupApplication = {
  bundleId: string
  product: string
  version: string
  buildVersion: string
  architecture: string
  projectPath: string
  groupKey: string
  groupCount: number
  latestPath: string
  latestVersion: string
  isLatest: boolean
  running: boolean
  runningCheckSucceeded: boolean
  fileCount: number
}

export type SystemCleanupInstaller = {
  product: string
  version: string
  groupKey: string
  groupCount: number
  latestPath: string
  latestVersion: string
  isLatest: boolean
}

export type SystemCleanupSnapshot = {
  scanId: string
  rootPath: string
  minSizeMb: number
  includeInstallers: boolean
  installerCount: number
  includeBuiltApps: boolean
  applicationCount: number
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

export type SystemCleanupStartInput = { rootPath?: string; minSizeMb: number; includeInstallers?: boolean; includeBuiltApps?: boolean }
export type SystemCleanupTrashInput = { scanId: string; fileId: string }
export type SystemCleanupTrashResult = { cancelled: boolean; snapshot: SystemCleanupSnapshot }
export type SystemCleanupBulkTrashInput = { scanId: string; fileIds: string[] }
export type SystemCleanupBulkTrashResult = {
  cancelled: boolean
  trashedCount: number
  trashedBytes: number
  failures: Array<{ fileId: string; path: string; error: string }>
  snapshot: SystemCleanupSnapshot
}

export function isRetainedCleanupFile(file: SystemCleanupFile): boolean {
  return Boolean(identifyCleanupFile(file.path)?.sdk) || Boolean(file.installer?.isLatest && file.installer.groupCount > 1)
    || Boolean(file.application?.running || file.application?.isLatest && file.application.groupCount > 1)
    || file.analysisStatus === 'completed' && file.recommendation === 'keep'
}

export function isBulkCleanupCandidate(file: SystemCleanupFile): boolean {
  return file.status === 'pending' && file.analysisStatus === 'completed' && Boolean(file.analysis)
    && file.recommendation === 'candidate' && !isRetainedCleanupFile(file)
    && (!file.application || file.application.runningCheckSucceeded)
}

export function identifyCleanupFile(path: string): { label: string; purpose: string; impact: string; guidance: string; sdk: boolean } | null {
  const normalized = path.replace(/\\/g, '/').toLowerCase()
  const symbols = /\.dsym(?:\/|$)/.test(normalized)
  if (/\/bin\/cache\/(?:artifacts\/engine|dart-sdk)(?:\/|$)/.test(normalized)) return {
    label: symbols ? 'Flutter SDK · 引擎调试符号' : 'Flutter SDK · 工具链缓存',
    purpose: symbols ? 'Flutter SDK 自带的引擎调试符号，用于将崩溃地址还原为可读的调用栈。' : 'Flutter SDK 管理的引擎或 Dart 工具链文件，可能由编译、运行或调试使用。',
    impact: symbols ? '不是应用运行时二进制；删除会丢失匹配版本的崩溃符号，并使 SDK 缓存不完整。' : '删除可能使 Flutter 编译、运行或调试失败，需要重新获取匹配版本的工具链。',
    guidance: '默认保留 SDK 内部文件，不逐个删除；需要整理缓存时，使用 Flutter 的工具链管理流程。', sdk: true
  }
  if (symbols) return {
    label: /\/build\//.test(normalized) ? '项目构建产物 · 调试符号' : '调试符号文件',
    purpose: '构建生成的 dSYM 调试符号，不是项目源码，用于解析对应二进制的崩溃报告。',
    impact: '不直接影响已构建应用运行；删除会失去对应版本的崩溃解析信息。重新构建不保证恢复同一个旧版本的符号。',
    guidance: '先确认已发布版本的符号已归档或不再需要；项目构建产物优先通过 flutter clean 等项目命令整理，避免单独破坏 dSYM 包。', sdk: false
  }
  return null
}
