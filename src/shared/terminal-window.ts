export type TerminalOpenRequest = {
  remoteHostId?: string
  cwd?: string
  directCommand?: {
    file: string
    args?: string[]
  }
  projectId?: string
  repositoryId?: string
  requestId?: number
  title?: string
  reuseKey?: string
  startupCommand?: string
}

export type TerminalWindowSelection = { sessionId?: string; projectId?: string }
