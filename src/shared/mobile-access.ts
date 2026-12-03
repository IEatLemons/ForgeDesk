export type MobileProject = {
  id: string
  name: string
  description: string
  owner: string
  archived: boolean
  version: string
}

export type MobileProjectPatch = Partial<Pick<MobileProject, 'name' | 'description' | 'owner'>>
export type MobileRepositoryGitStatus = {
  graphId?: string
  name: string
  status: { branch: string | null; changed: number; ahead: number | null; behind: number | null } | null
}
export type MobileProjectGitStatus = { repositories: MobilePage<MobileRepositoryGitStatus> }
export const mobileGitPageSize = 12
export type MobileGitBranch = { ref: string; name: string; kind: 'local' | 'remote'; current: boolean }
export type MobileGitCommitRef = { name: string; kind: 'local' | 'remote' | 'tag' | 'head' }
export type MobileGitCommit = {
  hash: string
  parentHashes: string[]
  message: string
  author: string
  committedAt: string
  refs: MobileGitCommitRef[]
  additionalRefs: number
}
export type MobileGitHistory = { commits: MobilePage<MobileGitCommit>; revision: string }
export type MobilePerson = { id: string; name: string }
export type MobileTask = {
  id: string
  title: string
  ownerId: string | null
  priority: 'low' | 'medium' | 'high'
  dueDate: string | null
  timezone: string
  projectIds: string[]
  done: boolean
  overdue: boolean
  rowVersion: number
}
export type MobileTaskDetail = MobileTask & { description: string; incompleteChildren: number }
export type MobileTaskPatch = Partial<Pick<MobileTask, 'title' | 'ownerId' | 'priority' | 'dueDate' | 'projectIds' | 'done'>>
export type MobilePage<T> = { items: T[]; nextOffset: number | null }
export type MobileStatus = { computerName: string; taskWorkspaceReady: boolean }
export type MobileDevice = { id: string; name: string; pairedAt: string }
export type MobileAccessState = {
  enabled: boolean
  relayUrl: string
  hasSecret: boolean
  connection: 'disabled' | 'waiting' | 'connecting' | 'online' | 'disconnected'
  devices: MobileDevice[]
  invitation: { qr: string; expiresAt: string } | null
  pending: { id: string; name: string } | null
}
export type MobileAccessApi = {
  getMobileAccess: () => Promise<MobileAccessState>
  saveMobileAccess: (input: { enabled: boolean; relayUrl: string; secret?: string }) => Promise<MobileAccessState>
  createMobileInvitation: () => Promise<MobileAccessState>
  resolveMobilePairing: (input: { id: string; accept: boolean }) => Promise<MobileAccessState>
  revokeMobileDevice: (id: string) => Promise<MobileAccessState>
}

export const mobileAccessRoutes = {
  desktop: '/v1/desktop',
  pair: '/v1/pair',
  pairing: '/v1/pairing',
  status: '/v1/status',
  projects: '/v1/projects',
  tasks: '/v1/tasks',
  people: '/v1/people'
}

export function mobileRelayOrigin(value: string): string {
  try {
    const url = new URL(value.trim())
    if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin
  } catch {
    // Report one validation message for all invalid addresses.
  }
  throw new Error('请输入 HTTPS 中转地址，地址只需包含域名和可选端口')
}
