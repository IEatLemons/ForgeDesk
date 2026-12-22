const maxPendingCharacters = 1024 * 1024
const maxPendingChunks = 4096

type PendingChunk = { sessionId: string; data: string }

export class TerminalPendingOutput {
  private readonly chunks = new Set<PendingChunk>()
  private readonly snapshots = new Map<string, readonly string[]>()
  private characterCount = 0

  append(sessionId: string, data: string): void {
    if (!data) return

    const chunk = data.length > maxPendingCharacters ? structuredClone(data.slice(-maxPendingCharacters)) : data
    this.chunks.add({ sessionId, data: chunk })
    this.characterCount += chunk.length

    // A panel receives output even for sessions it never opens.
    for (const oldest of this.chunks) {
      if (this.characterCount <= maxPendingCharacters && this.chunks.size <= maxPendingChunks) break
      this.chunks.delete(oldest)
      this.characterCount -= oldest.data.length
    }
  }

  setSnapshot(sessionId: string, output: readonly string[]): void {
    this.discard(sessionId)
    this.snapshots.set(sessionId, output)
  }

  takeSnapshot(sessionId: string): readonly string[] {
    const history = this.snapshots.get(sessionId) ?? []
    this.snapshots.delete(sessionId)
    return history
  }

  take(sessionId: string): string[] {
    const output = [...this.takeSnapshot(sessionId)]
    this.removeSession(sessionId, output)
    return output
  }

  discard(sessionId: string): void {
    this.removeSession(sessionId)
  }

  clear(): void {
    this.chunks.clear()
    this.snapshots.clear()
    this.characterCount = 0
  }

  private removeSession(sessionId: string, output?: string[]): void {
    this.snapshots.delete(sessionId)
    for (const chunk of this.chunks) {
      if (chunk.sessionId !== sessionId) continue
      this.chunks.delete(chunk)
      this.characterCount -= chunk.data.length
      output?.push(chunk.data)
    }
  }
}
