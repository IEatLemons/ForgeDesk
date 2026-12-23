export type TerminalPowerAction = 'reboot' | 'poweroff'

// Per live SSH session only. No opt-in is inherited by a new connection.
export type TerminalMonitorView = 'summary' | 'details'

// Unavailable measurements (including first-sample rates) stay null, never zero.
export type TerminalHostSample = {
  status: 'ok' | 'waiting' | 'unsupported' | 'unavailable'
  sampledAt: number // Unix milliseconds
  cpuCount: number | null
  cpuPercent: number | null
  memoryUsedBytes: number | null
  memoryTotalBytes: number | null
  diskUsedBytes: number | null
  diskTotalBytes: number | null
  load1: number | null
  uptimeSeconds: number | null
  rxBytesPerSecond: number | null
  txBytesPerSecond: number | null
  security: {
    rootLogin: 'yes' | 'no' | 'prohibit-password' | 'forced-commands-only' | null
    passwordAuthentication: boolean | null
    ufwActive: boolean | null
    rebootRequired: boolean | null
    failedSshLogins24h: number | null
    dockerRunning: boolean | null
    fail2banRunning: boolean | null
  }
}
