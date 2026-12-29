export type WorkAssistantContext = {
  today: string
  scope: string
  tasksAvailable: boolean
  monitorAvailable: boolean
  openCount: number
  blockedCount: number
  overdueCount: number
  tasks: {
    ref: string
    title: string
    projects: string[]
    priority: 'high' | 'medium' | 'low'
    start: string | null
    due: string | null
    overdue: boolean
    status: 'ready' | 'planned' | 'blocked' | 'closing'
    blockers: string[]
    parent?: string
    starred?: boolean
  }[]
  completed: { title: string; date: string; projects: string[] }[]
  projects: { ref: string; name: string; open: number; blocked: number; overdue: number; completed: number }[]
  servers: {
    name: string
    at: string | null
    state: 'fresh' | 'stale' | 'missing' | 'failed'
    cpu: number | null
    memory: number | null
    disk: number | null
  }[]
  deployments: { project: string; count: number; issues: number; failed: number; stale: number; missing: number; at: string | null }[]
}

export type WorkAssistantRequest = {
  requestId: string
  question: string
  history: { role: 'user' | 'assistant'; content: string }[]
  context: WorkAssistantContext
}

export type WorkAssistantAnswer = {
  text: string
  service: string
  model: string
}

export type WorkAssistantApi = {
  ask: (request: WorkAssistantRequest) => Promise<WorkAssistantAnswer>
  cancel: (requestId: string) => Promise<void>
}
