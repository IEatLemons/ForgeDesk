import type { WorkAssistantAnswer, WorkAssistantRequest } from '../../shared/work-assistant.js'

export type WorkTurn = WorkAssistantAnswer & {
  question: string
  taskIds: Record<string, string>
  projectIds: Record<string, string>
}
export type WorkThread = { id: string; scope?: string; turns: WorkTurn[] }

// Window-local only. No task snapshots, API settings or transcripts are written to disk.
const threads: WorkThread[] = []
const active = new Map<string | undefined, string>()

export function recentThreads(scope?: string) {
  return threads.filter(thread => thread.scope === scope)
}
export function activeThread(scope?: string) {
  return threads.find(thread => thread.scope === scope && thread.id === active.get(scope))
}

export function chooseThread(scope?: string, thread?: WorkThread) {
  if (thread) active.set(scope, thread.id)
  else active.delete(scope)
}

export function forgetThread(thread: WorkThread) {
  const index = threads.findIndex(item => item.id === thread.id)
  if (index !== -1) threads.splice(index, 1)
  if (active.get(thread.scope) === thread.id) active.delete(thread.scope)
}

export function appendTurn(thread: WorkThread | undefined, scope: string | undefined, turn: WorkTurn): WorkThread {
  if (thread && thread.scope !== scope) throw new Error('对话的项目范围已改变')
  const next = { id: thread?.id ?? crypto.randomUUID(), scope, turns: [...(thread?.turns ?? []), turn].slice(-20) }
  if (thread) forgetThread(thread)
  threads.unshift(next)
  if (threads.length > 12) forgetThread(threads[threads.length - 1])
  chooseThread(scope, next)
  return next
}

export function workHistory(thread?: WorkThread): WorkAssistantRequest['history'] {
  return (thread?.turns ?? []).slice(-3).flatMap(turn => [
    { role: 'user' as const, content: turn.question.slice(0, 1500) },
    { role: 'assistant' as const, content: turn.text.slice(0, 1500) }
  ])
}

export function plainAnswer(text: string) {
  return text.replace(/\[[TP]\d+\]/g, '').replace(/\*\*/g, '').replace(/^#{1,5}\s*/gm, '')
    .replace(/[ \t]+(?=[。，；、：！？])/g, '').trim()
}
