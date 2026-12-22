const retryDelaysMs = [750, 1500]
const sshConnectionFailure = /^(?:Connection (?:closed|reset) by \S+ port \d+|kex_exchange_identification: (?:read: )?Connection (?:closed by remote host|reset by peer)|ssh: connect to host \S+ port \d+: (?:Connection timed out|Operation timed out|Connection reset by peer)|Connection timed out during banner exchange)$/i
const gitRemoteReadFailure = new Set([
  'fatal: Could not read from remote repository.',
  'Please make sure you have the correct access rights',
  'and the repository exists.'
])

type PushResult = {
  ok: boolean
  exitCode: number | null
  stdout: string
  stderr: string
}

function isRetryablePushFailure(result: PushResult): boolean {
  if (result.ok || result.exitCode !== 128 || result.stdout.trim()) return false

  const lines = result.stderr.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  return lines.some((line) => sshConnectionFailure.test(line)) &&
    lines.every((line) => sshConnectionFailure.test(line) || gitRemoteReadFailure.has(line))
}

export async function runGitPushWithRetry<T extends PushResult>({
  push,
  readState,
  isCancelled,
  wait
}: {
  push: () => Promise<T>
  readState: () => Promise<string | null>
  isCancelled: () => boolean
  wait: (milliseconds: number) => Promise<void>
}): Promise<T> {
  const initialState = await readState()
  let result = await push()
  let retryCount = 0

  for (const delayMs of retryDelaysMs) {
    if (initialState === null || isCancelled() || !isRetryablePushFailure(result)) break

    await wait(delayMs)
    if (isCancelled()) break
    const currentState = await readState()
    if (currentState !== initialState || isCancelled()) break

    result = await push()
    retryCount += 1
  }

  if (retryCount === 0 || isCancelled()) return result

  const note = result.ok
    ? `SSH 连接中断，自动重试 ${retryCount} 次后推送成功。`
    : `SSH 连接中断后已自动重试 ${retryCount} 次。`
  return { ...result, stdout: [result.stdout, note].filter(Boolean).join('\n') }
}
