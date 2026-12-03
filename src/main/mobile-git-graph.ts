import { createHash } from 'node:crypto'
import type { MobileGitBranch, MobileGitCommit, MobileGitCommitRef, MobileGitHistory } from '../shared/mobile-access.js'
import { mobileError } from './mobile-access-data.js'

type ReadGit = (args: string[], input?: string) => Promise<string>
type GitRef = { fullName: string; hash: string; label: MobileGitCommitRef; current: boolean }
export const mobileGitCommitPageSize = 50

async function readRefs(git: ReadGit): Promise<GitRef[]> {
  const output = await git([
    'for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)%00%(HEAD)%00%(*objectname)',
    'refs/heads', 'refs/remotes', 'refs/tags'
  ])
  return output.split(/\r?\n/).filter(Boolean).flatMap(line => {
    const [fullName, hash, symbolic, head, peeled] = line.split('\0')
    if (symbolic) return []
    const match = /^refs\/(heads|remotes|tags)\/(.+)$/.exec(fullName)
    if (!match || !hash) return []
    const kind = match[1] === 'heads' ? 'local' : match[1] === 'remotes' ? 'remote' : 'tag'
    return [{ fullName, hash: peeled || hash, label: { name: match[2], kind }, current: head === '*' }]
  })
}

export async function readMobileGitBranches(git: ReadGit): Promise<MobileGitBranch[]> {
  const refs = await readRefs(git)
  return refs.flatMap(({ fullName, label, current }) => {
    if (label.kind !== 'local' && label.kind !== 'remote') return []
    return [{ ref: fullName, name: label.name, kind: label.kind, current }]
  })
}

export async function readMobileGitHistory(git: ReadGit, input: {
  ref: string; offset: number; revision: string
}): Promise<MobileGitHistory> {
  const [refs, head] = await Promise.all([
    readRefs(git),
    git(['rev-parse', '--verify', '--quiet', 'HEAD']).then(output => output.trim()).catch(() => '')
  ])
  const revision = createHash('sha256').update(JSON.stringify([input.ref, head, refs])).digest('hex')
  if (input.offset && input.revision !== revision) throw mobileError('git_history_changed', 409)
  const selected = input.ref && refs.find(ref => ref.fullName === input.ref && ref.label.kind !== 'tag')
  if (input.ref && !selected) throw mobileError('git_branch_missing', 404)
  if (!head && !refs.length) return { revision, commits: { items: [], nextOffset: null } }

  const labels = new Map<string, MobileGitCommitRef[]>()
  if (head) labels.set(head, [{ name: 'HEAD', kind: 'head' }])
  for (const { hash, label } of refs) {
    const existing = labels.get(hash)
    if (existing) existing.push(label)
    else labels.set(hash, [label])
  }
  // Pin traversal to the tips used to calculate the revision, even if a branch moves during this request.
  const tips = selected ? [selected.hash] : [...new Set([head, ...refs.map(ref => ref.hash)].filter(Boolean))]
  const output = await git([
    'log', '--topo-order', '--no-show-signature', '-z', '--format=%H%x00%P%x00%an%x00%cI%x00%s',
    '--skip=' + input.offset, '--max-count=' + (mobileGitCommitPageSize + 1), '--stdin', '--'
  ], tips.join('\n') + '\n')
  const fields = output.split('\0')
  const items: MobileGitCommit[] = []
  for (let index = 0; index + 4 < fields.length; index += 5) {
    const [hash, parents, author, committedAt, message] = fields.slice(index, index + 5)
    const refs = labels.get(hash) ?? []
    items.push({
      hash, parentHashes: parents ? parents.split(' ') : [], author: author.slice(0, 200),
      committedAt, message: message.slice(0, 900), refs: refs.slice(0, 16), additionalRefs: Math.max(0, refs.length - 16)
    })
  }
  const nextOffset = items.length > mobileGitCommitPageSize ? input.offset + mobileGitCommitPageSize : null
  return { revision, commits: { items: items.slice(0, mobileGitCommitPageSize), nextOffset } }
}
