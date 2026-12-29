export type AppUpdateStatus = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'not-available' | 'error'

export type AppUpdateState = {
  status: AppUpdateStatus
  currentVersion: string
  availableVersion?: string
  channel?: 'stable' | 'prerelease'
  installMode?: 'manual-dmg' | 'restart'
  percent?: number
  error?: string
  releaseNotes?: string
  lastCheckedAt?: string
}
