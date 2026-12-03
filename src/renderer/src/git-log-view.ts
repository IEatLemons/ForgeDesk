import { getGraphLaneColor, getGraphLaneCount, graphLaneFallbackColors, uniqueSortedIndexes, type GraphCommitInput, type GitGraphRow } from '../../shared/git-commit-graph.js'
export { createGraphRows, getGraphCellBottomLaneIndexes, getGraphLaneColor, graphLaneFallbackColors } from '../../shared/git-commit-graph.js'
export type { GraphCommitInput, GraphParentEdge, GitGraphRow } from '../../shared/git-commit-graph.js'

export const gitGraphLaneWidth = 24
export const gitGraphColumnMinWidth = 160
export const workingTreeCommitHash = '__FORGEDESK_WORKING_TREE__'
export const gitLogRefreshPreferenceStorageKey = 'forgedesk.gitLogRefreshPreferences'
export const gitLogRefreshPreferenceChangedEvent = 'forgedesk:git-log-refresh-preferences-changed'
export const currentBranchRefColor = '#722ed1'
export const gitLogRefreshIntervalBounds = {
  minSeconds: 10,
  maxSeconds: 600
}
export const gitLogMaxLoadedCommitBounds = {
  minCommits: 100,
  maxCommits: 1000,
  step: 100
}
export const gitLogMaxLoadedCommitOptions = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]
export const gitLogScrollLoadBatchSize = 50
export const gitLogScrollPrefetchCommitCount = 20
export const gitLogWindowSize = 100
const gitGraphColumnPadding = 32

export type GitLogRefreshPreferences = {
  autoRefreshEnabled: boolean
  intervalSeconds: number
  maxLoadedCommits: number
}

export type BranchColoredGitGraphRow<TCommit extends GraphCommitInput = GraphCommitInput> = GitGraphRow<TCommit> & {
  graphLaneColors: string[]
}

export const defaultGitLogRefreshPreferences: GitLogRefreshPreferences = {
  autoRefreshEnabled: false,
  intervalSeconds: 30,
  maxLoadedCommits: 100
}

function clampGitLogRefreshInterval(seconds: number): number {
  return Math.min(gitLogRefreshIntervalBounds.maxSeconds, Math.max(gitLogRefreshIntervalBounds.minSeconds, Math.round(seconds)))
}

function clampGitLogMaxLoadedCommits(commits: number): number {
  const rounded = Math.round(commits / gitLogMaxLoadedCommitBounds.step) * gitLogMaxLoadedCommitBounds.step
  return Math.min(gitLogMaxLoadedCommitBounds.maxCommits, Math.max(gitLogMaxLoadedCommitBounds.minCommits, rounded))
}

export function normalizeGitLogRefreshPreferences(input: unknown): GitLogRefreshPreferences {
  const candidate = typeof input === 'object' && input !== null ? input as Record<string, unknown> : {}
  const intervalSeconds = Number(candidate.intervalSeconds)
  const maxLoadedCommits = Number(candidate.maxLoadedCommits)

  return {
    autoRefreshEnabled: candidate.autoRefreshEnabled === true,
    intervalSeconds: Number.isFinite(intervalSeconds)
      ? clampGitLogRefreshInterval(intervalSeconds)
      : defaultGitLogRefreshPreferences.intervalSeconds,
    maxLoadedCommits: Number.isFinite(maxLoadedCommits)
      ? clampGitLogMaxLoadedCommits(maxLoadedCommits)
      : defaultGitLogRefreshPreferences.maxLoadedCommits
  }
}

export type WorkspaceStatusInput = {
  files?: unknown[]
}

export type WorkspaceStatusFileInput = {
  indexStatus: string
  worktreeStatus: string
  conflict?: boolean
}

export type WorkingTreeCommitOptions = {
  currentBranch?: string
  headHash?: string
}

export function getWorkspaceFileChangeStatus(file: WorkspaceStatusFileInput): string {
  if (file.conflict) {
    return 'U'
  }

  const indexStatus = file.indexStatus.trim()
  const worktreeStatus = file.worktreeStatus.trim()

  if (indexStatus === '?' || worktreeStatus === '?') {
    return '?'
  }

  return worktreeStatus || indexStatus || 'M'
}

export function isWorkingTreeCommit(commit: { hash: string }): boolean {
  return commit.hash === workingTreeCommitHash
}

function getCommitRefs(commit: GraphCommitInput): string[] {
  const refs = (commit as { refs?: unknown }).refs

  return Array.isArray(refs) ? refs.filter((ref): ref is string => typeof ref === 'string') : []
}

function matchesCurrentHeadRef(ref: string, currentBranch: string): boolean {
  const normalizedRef = ref.trim()

  if (normalizedRef === 'HEAD') {
    return true
  }

  if (!currentBranch) {
    return normalizedRef.startsWith('HEAD -> ')
  }

  return normalizedRef === `HEAD -> ${currentBranch}` || normalizedRef === currentBranch || normalizedRef === `refs/heads/${currentBranch}`
}

export function getWorkingTreeParentHashes<TCommit extends GraphCommitInput>(
  commits: TCommit[],
  options: WorkingTreeCommitOptions = {}
): string[] {
  const headHash = options.headHash?.trim()

  if (headHash && commits.some((commit) => commit.hash === headHash)) {
    return [headHash]
  }

  const currentBranch = options.currentBranch?.trim() ?? ''
  const headCommit = commits.find((commit) => getCommitRefs(commit).some((ref) => matchesCurrentHeadRef(ref, currentBranch)))

  if (headCommit) {
    return [headCommit.hash]
  }

  if (currentBranch || headHash) {
    return []
  }

  return commits[0]?.hash ? [commits[0].hash] : []
}

export function createWorkingTreeCommit<TCommit extends GraphCommitInput>(
  commits: TCommit[],
  status: WorkspaceStatusInput | null | undefined,
  createCommit: (input: { parentHashes: string[]; fileCount: number }) => TCommit,
  options: WorkingTreeCommitOptions = {}
): TCommit | null {
  const fileCount = status?.files?.length ?? 0

  if (fileCount === 0) {
    return null
  }

  return createCommit({
    parentHashes: getWorkingTreeParentHashes(commits, options),
    fileCount
  })
}

export function prependWorkingTreeCommit<TCommit extends GraphCommitInput>(
  commits: TCommit[],
  status: WorkspaceStatusInput | null | undefined,
  createCommit: (input: { parentHashes: string[]; fileCount: number }) => TCommit,
  options: WorkingTreeCommitOptions = {}
): TCommit[] {
  const workingTreeCommit = createWorkingTreeCommit(commits, status, createCommit, options)

  return workingTreeCommit ? [workingTreeCommit, ...commits] : commits
}

export type BranchGroupItem = {
  name: string
  isActive: boolean
  isCurrent: boolean
}

export type BranchGroup = {
  key: 'local' | 'remote'
  title: string
  items: BranchGroupItem[]
}

export function filterBranchGroups(groups: BranchGroup[], query: string): BranchGroup[] {
  const normalizedQuery = query.trim().toLocaleLowerCase()

  if (!normalizedQuery) {
    return groups
  }

  return groups.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.name.toLocaleLowerCase().includes(normalizedQuery))
  }))
}

export function countBranchGroupItems(groups: BranchGroup[]): number {
  return groups.reduce((count, group) => count + group.items.length, 0)
}

export function findCommitIndexByHash(commits: Array<{ hash: string }>, hash: string): number {
  const normalizedHash = hash.trim().toLowerCase()
  if (!normalizedHash) return -1
  return commits.findIndex((commit) => commit.hash.toLowerCase() === normalizedHash)
}

export type RefTone = 'blue' | 'cyan' | 'gold' | 'default'

export type BranchTagColorRule = {
  label: string
  branchName: string
  color: string
}

export type RepositoryPushTargetInput = {
  currentBranch?: string
  remotes?: Array<{ name: string }>
}

export function getRepositoryDefaultPushTarget(repository: RepositoryPushTargetInput | null, statusBranch = ''): { remote: string; branch: string } {
  return {
    remote: repository?.remotes?.find((remote) => remote.name)?.name || 'origin',
    branch: statusBranch || repository?.currentBranch || ''
  }
}

export type CommitAuthorDisplayInput = {
  authorName: string
  authorEmail: string
  authorDisplayName?: string
  authorDisplayEmail?: string
}

export function getCommitAuthorDisplay(commit: CommitAuthorDisplayInput): {
  name: string
  email: string
  title: string
} {
  const name = commit.authorDisplayName?.trim() || commit.authorName.trim() || '未知提交人'
  const email = commit.authorDisplayEmail?.trim() || commit.authorEmail.trim()

  return {
    name,
    email,
    title: email ? `${name} · ${email}` : name
  }
}

export function getCommitAuthorFilterValue(commit: CommitAuthorDisplayInput): string {
  const author = getCommitAuthorDisplay(commit)
  return author.email ? `${author.name} <${author.email}>` : author.name
}

export function getNextVisibleCommitCount({
  current,
  total,
  batchSize
}: {
  current: number
  total: number
  batchSize: number
}): number {
  return Math.min(total, current + batchSize)
}

export function shouldPrefetchGitLogWindow({
  direction,
  visibleStartIndex,
  visibleEndIndex,
  windowLength,
  threshold = gitLogScrollPrefetchCommitCount
}: {
  direction: 'older' | 'newer'
  visibleStartIndex: number
  visibleEndIndex: number
  windowLength: number
  threshold?: number
}): boolean {
  if (windowLength <= 0 || threshold < 0) {
    return false
  }

  return direction === 'newer'
    ? visibleStartIndex <= threshold
    : windowLength - 1 - visibleEndIndex <= threshold
}

export function mergeGitLogCommitWindow<T>({
  current,
  page,
  windowStart,
  maxLoadedCommits,
  direction
}: {
  current: T[]
  page: T[]
  windowStart: number
  maxLoadedCommits: number
  direction: 'older' | 'newer'
}): { commits: T[]; windowStart: number } {
  const retainedCurrentCount = Math.max(0, maxLoadedCommits - page.length)

  if (direction === 'newer') {
    return {
      commits: [...page, ...current.slice(0, retainedCurrentCount)],
      windowStart: Math.max(0, windowStart - page.length)
    }
  }

  return {
    commits: [...current.slice(-retainedCurrentCount), ...page],
    windowStart: windowStart + Math.max(0, current.length - retainedCurrentCount)
  }
}

export type GitGraphLayout = { columnWidth: number; minimumWidth: number; maximumWidth: number; laneOffset: number; laneWidth: number; laneCount: number }
export function getGitGraphLayout(rows: GitGraphRow[], options: { preferredWidth?: number | null; minimumWidth?: number } = {}): GitGraphLayout {
  const laneCount = rows.reduce((max, row) => Math.max(max, getGraphLaneCount(row)), 1)
  const minimumWidth = Math.max(gitGraphColumnMinWidth, laneCount * gitGraphLaneWidth + gitGraphColumnPadding)
  const maximumWidth = Math.max(640, minimumWidth)
  const preferred = Number.isFinite(options.preferredWidth) ? Math.min(maximumWidth, options.preferredWidth!) : 0
  const floor = Number.isFinite(options.minimumWidth) ? options.minimumWidth! : 0
  const columnWidth = Math.max(minimumWidth, preferred, floor)
  const laneWidth = laneCount > 1 ? Math.min(40, Math.max(gitGraphLaneWidth, (columnWidth - 48) / (laneCount - 1))) : gitGraphLaneWidth
  // Every row shares the same coordinates, including lanes passing through it.
  const laneOffset = (columnWidth - (laneCount - 1) * laneWidth) / 2
  return { columnWidth, minimumWidth, maximumWidth, laneOffset, laneWidth, laneCount }
}

export function getGitGraphColumnWidth(rows: GitGraphRow[]): number {
  return getGitGraphLayout(rows).columnWidth
}

function range(length: number): number[] {
  return Array.from({ length }, (_, index) => index)
}

export function buildBranchGroups({
  branches,
  remoteBranches,
  currentBranch,
  activeBranch
}: {
  branches: string[]
  remoteBranches: string[]
  currentBranch: string
  activeBranch: string
}): BranchGroup[] {
  return [
    {
      key: 'local',
      title: '本地分支',
      items: branches.map((name) => ({
        name,
        isActive: activeBranch === name,
        isCurrent: currentBranch === name
      }))
    },
    {
      key: 'remote',
      title: '远端分支',
      items: remoteBranches.map((name) => ({
        name,
        isActive: activeBranch === name,
        isCurrent: currentBranch === name.replace(/^[^/]+\//, '')
      }))
    }
  ]
}

export function getRefTone(ref: string): RefTone {
  if (ref.startsWith('tag:')) {
    return 'gold'
  }

  if (ref.includes('/')) {
    return 'cyan'
  }

  return ref ? 'blue' : 'default'
}

export type CommitBranchRefSource = {
  kind: 'current' | 'local' | 'remote'
  label: string
  ref: string
}

export type CommitBranchRefGroup = {
  branchName: string
  refs: string[]
  sources: CommitBranchRefSource[]
}

export type CommitRefGroups = {
  branches: CommitBranchRefGroup[]
  tags: string[]
}

function parseBranchRef(ref: string, remoteNames: Set<string>): { branchName: string; source: CommitBranchRefSource } | null {
  const normalized = ref.trim()
  if (!normalized || normalized.startsWith('tag:')) return null

  if (normalized.includes(' -> ')) {
    const [sourceRef, ...targetParts] = normalized.split(' -> ')
    const target = targetParts.join(' -> ').trim()
    if (sourceRef.trim() !== 'HEAD') return parseBranchRef(target, remoteNames)
    const branchName = target.replace(/^refs\/heads\//, '')
    return branchName ? { branchName, source: { kind: 'current', label: '当前', ref: normalized } } : null
  }

  const remoteMatch = normalized.match(/^refs\/remotes\/([^/]+)\/(.+)$/)
  if (remoteMatch) {
    return { branchName: remoteMatch[2], source: { kind: 'remote', label: remoteMatch[1], ref: normalized } }
  }

  const localName = normalized.replace(/^refs\/heads\//, '')
  const [candidateRemote, ...branchParts] = localName.split('/')
  if (branchParts.length > 0 && remoteNames.has(candidateRemote)) {
    return { branchName: branchParts.join('/'), source: { kind: 'remote', label: candidateRemote, ref: normalized } }
  }

  return { branchName: localName, source: { kind: 'local', label: '本地', ref: normalized } }
}

export function groupCommitRefs(refs: string[], remoteNames: string[] = []): CommitRefGroups {
  const remoteNameSet = new Set(remoteNames.map((name) => name.trim()).filter(Boolean))
  const branches = new Map<string, CommitBranchRefGroup>()
  const tags: string[] = []

  for (const ref of refs) {
    if (ref.trim().startsWith('tag:')) {
      tags.push(ref)
      continue
    }

    const parsed = parseBranchRef(ref, remoteNameSet)
    if (!parsed) continue
    const group = branches.get(parsed.branchName) || { branchName: parsed.branchName, refs: [], sources: [] }
    group.refs.push(ref)
    if (!group.sources.some((source) => source.kind === parsed.source.kind && source.label === parsed.source.label)) {
      group.sources.push(parsed.source)
    }
    branches.set(parsed.branchName, group)
  }

  return { branches: Array.from(branches.values()), tags }
}

export function getRefShortBranchName(ref: string, remoteNames: string[] = []): string {
  if (remoteNames.length === 0) {
    const value = ref.includes(' -> ') ? (ref.split(' -> ').pop() ?? ref) : ref
    return value.trim().replace(/^refs\/heads\//, '').replace(/^refs\/remotes\//, '').replace(/^[^/]+\//, '')
  }
  return groupCommitRefs([ref], remoteNames).branches[0]?.branchName || ref.trim().replace(/^tag:\s*/, '')
}

export function getRefCopyText(ref: string): string {
  const value = ref.includes(' -> ') ? (ref.split(' -> ').pop() ?? ref) : ref
  const normalized = value.trim()

  if (normalized.startsWith('tag:')) {
    return normalized.replace(/^tag:\s*/, '')
  }

  return normalized.replace(/^refs\/heads\//, '').replace(/^refs\/remotes\//, '')
}

export function getRefColor(ref: string, branchTags: BranchTagColorRule[] = [], currentBranch = '', remoteNames: string[] = []): RefTone | string {
  if (ref.startsWith('tag:')) {
    return 'gold'
  }

  const shortName = getRefShortBranchName(ref, remoteNames)
  const branchTag = branchTags.find((tag) => tag.branchName === shortName)

  if (branchTag) {
    return branchTag.color
  }

  if (currentBranch && shortName === currentBranch) return currentBranchRefColor
  if (remoteNames.length > 0) {
    const group = groupCommitRefs([ref], remoteNames).branches[0]
    return group?.sources.some((source) => source.kind === 'remote') ? 'cyan' : 'blue'
  }
  return getRefTone(ref)
}

function getGraphRefColor(ref: string, branchTags: BranchTagColorRule[] = [], currentBranch = '', remoteNames: string[] = []): string | null {
  const color = getRefColor(ref, branchTags, currentBranch, remoteNames)

  if (color.startsWith('#') || color.startsWith('rgb') || color.startsWith('hsl')) {
    return color
  }

  if (color === 'blue') {
    return '#1677ff'
  }

  if (color === 'cyan') {
    return '#13c2c2'
  }

  if (color === 'gold') {
    return '#faad14'
  }

  return null
}

function getCommitGraphRefColor(commit: GraphCommitInput, branchTags: BranchTagColorRule[] = [], currentBranch = '', remoteNames: string[] = []): string | null {
  const branchRefs = getCommitRefs(commit).filter((ref) => !ref.startsWith('tag:'))

  for (const ref of branchRefs) {
    const color = getGraphRefColor(ref, branchTags, currentBranch, remoteNames)

    if (color) {
      return color
    }
  }

  return null
}

function normalizeGraphColor(color: string): string {
  const value = color.trim().toLowerCase()
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)

  if (!hex) {
    return value
  }

  const digits = hex[1]

  return digits.length === 3
    ? `#${digits.split('').map((digit) => `${digit}${digit}`).join('')}`
    : `#${digits}`
}

function getGraphRowColoredLaneIndexes(row: GitGraphRow): number[] {
  return uniqueSortedIndexes([
    row.graphLaneIndex,
    ...row.graphParentLaneIndexes,
    ...row.graphTopLaneIndexes,
    ...row.graphBottomLaneIndexes,
    ...row.graphParentEdges.flatMap((edge) => [edge.fromLaneIndex, edge.toLaneIndex])
  ])
}

function chooseDistinctGraphLaneColor(laneIndex: number, preferredColor: string, usedColors: Set<string>): string {
  if (!usedColors.has(normalizeGraphColor(preferredColor))) {
    return preferredColor
  }

  for (let offset = 0; offset < graphLaneFallbackColors.length + 360; offset += 1) {
    const candidate = getGraphLaneColor(laneIndex + offset)

    if (!usedColors.has(normalizeGraphColor(candidate))) {
      return candidate
    }
  }

  return `hsl(${(laneIndex * 53 + usedColors.size * 97) % 360} 72% 44%)`
}

function makeGraphLaneColorsDistinct(row: GitGraphRow, laneColors: string[]): string[] {
  const distinctColors = laneColors.slice()
  const usedColors = new Set<string>()
  const coloredLaneIndexes = getGraphRowColoredLaneIndexes(row)
  const prioritizedLaneIndexes = [
    row.graphLaneIndex,
    ...coloredLaneIndexes.filter((laneIndex) => laneIndex !== row.graphLaneIndex)
  ]

  for (const laneIndex of prioritizedLaneIndexes) {
    const distinctColor = chooseDistinctGraphLaneColor(laneIndex, distinctColors[laneIndex] ?? getGraphLaneColor(laneIndex), usedColors)

    distinctColors[laneIndex] = distinctColor
    usedColors.add(normalizeGraphColor(distinctColor))
  }

  return distinctColors
}

export function applyBranchColorsToGraphRows<TCommit extends GraphCommitInput>(
  rows: Array<GitGraphRow<TCommit>>,
  branchTags: BranchTagColorRule[] = [],
  currentBranch = '',
  remoteNames: string[] = []
): Array<BranchColoredGitGraphRow<TCommit>> {
  const refColorByHash = new Map(rows.map((row) => [row.hash, getCommitGraphRefColor(row, branchTags, currentBranch, remoteNames)] as const).filter(([, color]) => Boolean(color)))
  let carriedLaneColors: Array<string | undefined> = []

  return rows.map((row) => {
    const laneCount = getGraphLaneCount(row)
    const laneColors = carriedLaneColors.slice()
    const commitRefColor = refColorByHash.get(row.hash)

    if (commitRefColor) {
      laneColors[row.graphLaneIndex] = commitRefColor
    }

    row.graphLanes.forEach((hash, laneIndex) => {
      const laneRefColor = refColorByHash.get(hash)

      if (laneRefColor) {
        laneColors[laneIndex] = laneRefColor
      }
    })

    const graphLaneColors = makeGraphLaneColorsDistinct(
      row,
      range(laneCount).map((laneIndex) => laneColors[laneIndex] ?? getGraphLaneColor(laneIndex))
    )
    const nextLaneColors: Array<string | undefined> = []

    for (const laneIndex of row.graphBottomLaneIndexes) {
      nextLaneColors[laneIndex] = graphLaneColors[laneIndex]
    }

    carriedLaneColors = nextLaneColors

    return {
      ...row,
      graphLaneColors
    }
  })
}
