export type CodexWorkspaceThreadStatus = 'idle' | 'running' | 'approval' | 'input' | 'error'
export type CodexWorkspaceThread = {
  id: string
  projectId: string | null
  title: string
  preview: string
  cwd: string
  updatedAt: number
  status: CodexWorkspaceThreadStatus
  archived: boolean
  pinned: boolean
  unread: boolean
  canStop: boolean
}

export type CodexWorkspaceRoot = { path: string; worktree: boolean }
export type CodexWorkspaceProject = {
  id: string
  name: string
  roots: CodexWorkspaceRoot[]
  pinned: boolean
  expanded: boolean
  forgeProjectId: string | null
}

export type CodexWorkspaceSnapshot = {
  projects: CodexWorkspaceProject[]
  threads: CodexWorkspaceThread[]
}

export type CodexWorkspaceAction =
  | { type: 'createProject'; path: string; name: string; requestId: string }
  | { type: 'renameProject'; projectId: string; name: string }
  | { type: 'removeProject'; projectId: string }
  | { type: 'renameThread'; threadId: string; name: string }
  | { type: 'moveThread'; threadId: string; projectId: string }
  | { type: 'archiveThread' | 'restoreThread'; threadId: string }

export type CodexWorkspaceSend = {
  text: string
  images?: string[]
  requestId: string
} & ({ threadId: string } | { projectId: string; cwd: string })

export type CodexWorkspaceItem = {
  id: string
  kind: 'user' | 'assistant' | 'progress' | 'summary' | 'tool'
  label?: string
  detail?: string
  failed?: boolean
  text: string
}

export type CodexWorkspaceQuestion = {
  id: string
  label: string
  options: { value: string; description: string }[]
  kind: 'text' | 'number' | 'boolean'
  allowOther: boolean
  secret: boolean
  required: boolean
}

export type CodexWorkspacePrompt = {
  id: string
  threadId: string
  title: string
  description: string
  decisions: { id: string; label: string }[]
  questions: CodexWorkspaceQuestion[]
  url?: string
}

export type CodexWorkspacePromptAnswer = {
  id: string
  decision: string
  answers: Record<string, string>
}

export type CodexWorkspaceHistory = {
  thread: CodexWorkspaceThread
  items: CodexWorkspaceItem[]
  nextCursor: string | null
  prompts: CodexWorkspacePrompt[]
  error?: string
}

export type CodexWorkspaceEvent =
  | { type: 'changed' }
  | { type: 'item'; threadId: string; item: CodexWorkspaceItem; append?: boolean }
  | { type: 'turnFinished'; threadId: string; error?: string }
  | { type: 'prompt'; prompt: CodexWorkspacePrompt }
  | { type: 'promptResolved'; threadId: string; promptId: string }
