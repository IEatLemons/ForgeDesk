import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runGitPushWithRetry } from './git-push-retry.js'

const connectionClosed = {
  ok: false,
  exitCode: 128,
  stdout: '',
  stderr: [
    'Connection closed by UNKNOWN port 65535',
    'fatal: Could not read from remote repository.',
    '',
    'Please make sure you have the correct access rights',
    'and the repository exists.'
  ].join('\n')
}
const success = { ok: true, exitCode: 0, stdout: '', stderr: 'Everything up-to-date' }

function setup(results: Array<Omit<typeof connectionClosed, 'exitCode'> & { exitCode: number | null }>) {
  let calls = 0
  const delays: number[] = []
  return {
    delays,
    calls: () => calls,
    push: async () => {
      const result = results[calls]
      calls += 1
      assert.ok(result, 'Unexpected push attempt')
      return result
    },
    wait: async (milliseconds: number) => { delays.push(milliseconds) }
  }
}

describe('Git push retry', () => {
  it('recovers from the reported SSH disconnect within the same push', async () => {
    const run = setup([connectionClosed, success])
    const result = await runGitPushWithRetry({ ...run, readState: async () => 'original refs and URL', isCancelled: () => false })

    assert.equal(result.ok, true)
    assert.match(result.stdout, /自动重试 1 次后推送成功/)
    assert.equal(result.stderr, success.stderr)
    assert.deepEqual(run.delays, [750])
    assert.equal(run.calls(), 2)
  })

  it('stops after two retries and retains the final SSH diagnostic', async () => {
    const lastFailure = { ...connectionClosed, stderr: 'kex_exchange_identification: read: Connection reset by peer' }
    const run = setup([connectionClosed, connectionClosed, lastFailure])
    const result = await runGitPushWithRetry({ ...run, readState: async () => 'original refs and URL', isCancelled: () => false })

    assert.equal(result.ok, false)
    assert.equal(result.stderr, lastFailure.stderr)
    assert.match(result.stdout, /已自动重试 2 次/)
    assert.deepEqual(run.delays, [750, 1500])
    assert.equal(run.calls(), 3)
  })

  it('leaves authentication failures, rejections, hook output, and local timeouts as-is', async () => {
    const failures = [
      { ...connectionClosed, stderr: 'git@example.test: Permission denied (publickey).\nfatal: Could not read from remote repository.' },
      { ...connectionClosed, stderr: '! [rejected] main -> main (non-fast-forward)' },
      { ...connectionClosed, stderr: `remote: policy declined the push\n${connectionClosed.stderr}` },
      { ...connectionClosed, exitCode: null, stderr: 'Git 操作执行超时' }
    ]

    for (const failure of failures) {
      const run = setup([failure])
      assert.equal(await runGitPushWithRetry({ ...run, readState: async () => 'original refs and URL', isCancelled: () => false }), failure)
      assert.deepEqual(run.delays, [])
      assert.equal(run.calls(), 1)
    }
  })

  it('does not push again if the refs or destination have changed', async () => {
    const run = setup([connectionClosed])
    const states = ['original refs and URL', 'different refs or URL']
    const result = await runGitPushWithRetry({ ...run, readState: async () => states.shift() ?? null, isCancelled: () => false })

    assert.equal(result, connectionClosed)
    assert.equal(run.calls(), 1)
  })

  it('honors cancellation during the retry delay', async () => {
    const run = setup([connectionClosed])
    let cancelled = false
    const result = await runGitPushWithRetry({
      ...run,
      readState: async () => 'original refs and URL',
      isCancelled: () => cancelled,
      wait: async () => { cancelled = true }
    })

    assert.equal(result, connectionClosed)
    assert.equal(run.calls(), 1)
  })
})
