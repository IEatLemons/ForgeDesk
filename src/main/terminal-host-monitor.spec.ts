import assert from 'node:assert/strict'
import { existsSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it, type TestContext } from 'node:test'
import { TerminalHostMonitor, type TerminalHostSession } from './terminal-host-monitor.js'
import type { TerminalRemoteHostRecord } from './terminal-remote-shortcuts.js'

const host: TerminalRemoteHostRecord = {
  id: 'node-1', groupId: 'group', name: 'Example', host: 'example.test', username: 'ops', port: 2202,
  identityFile: "~/.ssh/operator's key", notes: 'private note', createdAt: '', updatedAt: ''
}

const first = `banner containing a secret
FD_HOST_V1
cpu 200 80
cores 12
total 8192
available 2048
disk 16384 4096
load 0.07
uptime 300.00
net 1000 2000
permitrootlogin without-password
passwordauthentication no
ufw yes
failed 3
docker no
fail2ban yes
reboot yes
FD_END
`

function socketFor(session: TerminalHostSession): string {
  const index = session.command.args.indexOf('-S')
  assert.ok(index >= 0)
  return session.command.args[index + 1]
}

function fixture(t: TestContext) {
  let now = 1000
  type Runner = NonNullable<ConstructorParameters<typeof TerminalHostMonitor>[0]>
  const calls: Parameters<Runner>[] = []
  const monitor = new TerminalHostMonitor((...args) => { calls.push(args) }, () => now)
  const session = monitor.prepare(host)
  t.after(session.dispose)
  // Existence marks the simulated login as ready. No real SSH process or socket is opened.
  const socket = socketFor(session)
  writeFileSync(socket, '')
  return { session, calls, socket, advance: (ms: number) => { now += ms } }
}

describe('terminal host connection', () => {
  it('rejects options, command text, invalid ports, and control characters before login', () => {
    const monitor = new TerminalHostMonitor()
    for (const invalid of [
      { host: '-oProxyCommand=bad' }, { host: 'api;echo' }, { host: 'user@-opt', username: '' },
      { host: 'user@host\nbad', username: '' }, { host: 'a b' }, { host: '' },
      { host: 'ssh://user%0Abad@api.test', username: '' }, { host: 'ssh://api%40other.test', username: '' },
      { host: 'ssh://user:secret@api.test', username: '' }, { host: 'ssh://api.test/command', username: '' },
      { username: '-o' }, { username: 'a\tb' }, { identityFile: '-v' }, { identityFile: '~/path\0' },
      { port: 0 }, { port: 65536 }, { port: 22.5 }, { port: NaN }
    ]) assert.throws(() => monitor.prepare({ ...host, ...invalid }))
  })

  it('opens an existing SSH URI shortcut without enabling monitoring', async () => {
    const monitor = new TerminalHostMonitor(() => assert.fail('unexpected SSH subprocess'))
    const shortcut = { ...host, host: 'ssh://ops%2Bqa@api.test:2202/', username: '', port: 22 }
    const session = monitor.prepare(shortcut)
    const identity = join(homedir(), ".ssh/operator's key")
    assert.deepEqual(session.command, { file: 'ssh', args: ['-i', identity, '-p', '2202', '-l', 'ops+qa', '--', 'api.test'] })
    assert.equal((await session.sample()).status, 'unsupported')
    session.dispose()

    const override = monitor.prepare({ ...shortcut, port: 2222 })
    assert.deepEqual(override.command.args, ['-i', identity, '-p', '2222', '-l', 'ops+qa', '--', 'api.test'])
    override.dispose()

    const explicitDefault = monitor.prepare({ ...shortcut, host: 'ssh://ops%2Bqa@api.test:22/' })
    assert.deepEqual(explicitDefault.command.args, ['-i', identity, '-p', '22', '-l', 'ops+qa', '--', 'api.test'])
    explicitDefault.dispose()
  })

  it('preserves an ordinary SSH terminal on Windows without attempting multiplexing', async () => {
    const session = new TerminalHostMonitor(() => assert.fail(), Date.now, 'win32')
      .prepare({ ...host, host: 'user@server', username: '', port: 22, identityFile: '' })
    assert.deepEqual(session.command, { file: 'ssh', args: ['-l', 'user', '--', 'server'] })
    assert.equal(session.power, undefined)
    assert.equal((await session.sample()).status, 'unsupported')
    session.dispose()
  })
})

describe('per-session OpenSSH monitoring', { skip: process.platform === 'win32' }, () => {
  it('isolates sockets, honors identity and port, and waits for interactive authentication', async t => {
    const monitor = new TerminalHostMonitor(() => assert.fail('unexpected SSH subprocess'))
    const session = monitor.prepare({ ...host, host: '2001:db8::2' })
    const other = monitor.prepare(host)
    t.after(session.dispose)
    t.after(other.dispose)
    const socket = socketFor(session)
    assert.notEqual(socket, socketFor(other))
    assert.equal(statSync(dirname(socket)).mode & 0o777, 0o700)
    assert.ok(socket.length < 80)
    assert.deepEqual(session.command, { file: 'ssh', args: [
      '-o', 'ControlMaster=yes', '-o', 'ControlPersist=no', '-S', socket,
      '-i', join(homedir(), ".ssh/operator's key"), '-p', '2202', '-l', 'ops', '--', '2001:db8::2'
    ] })
    assert.equal((await session.sample()).status, 'waiting')
    session.dispose()
    assert.equal(existsSync(dirname(socket)), false)
    assert.equal(existsSync(dirname(socketFor(other))), true)
    assert.equal((await session.sample()).status, 'unavailable')
  })

  it('offers no usable power action before login or after socket disposal', async t => {
    const saved = { ...host }
    const session = new TerminalHostMonitor(() => assert.fail('unexpected subprocess')).prepare(saved)
    t.after(session.dispose)
    assert.ok(session.power)
    saved.name = 'Changed'
    saved.host = 'edited.test'
    assert.equal(session.power.label, host.name)
    assert.ok(session.power.address.includes('ops@example.test'))
    assert.ok(session.power.address.includes('2202'))
    assert.equal(session.power.ready(), false)
    await assert.rejects(session.power.send('poweroff'), /断开/)
    session.dispose()
    assert.equal(session.power.ready(), false)
    await assert.rejects(session.power.send('reboot'), /断开/)
  })

  it('sends only allowlisted actions via the exact SSH control socket, never a shell or a new login', async t => {
    const { session, calls, socket } = fixture(t)
    const target = session.power!
    assert.equal(target.ready(), true)
    await assert.rejects(target.send('suspend' as 'poweroff'))
    assert.equal(calls.length, 0)
    for (const [index, action] of (['reboot', 'poweroff'] as const).entries()) {
      const pending = target.send(action)
      const [file, args, options, done] = calls[index]
      assert.equal(file, 'ssh')
      assert.deepEqual(args.slice(0, 4), ['-F', '/dev/null', '-S', socket])
      assert.equal(args.at(-2), 'forgedesk.invalid')
      for (const flag of ['ControlMaster=no', 'BatchMode=yes', 'ProxyCommand=/bin/false', '-T', '-n', '-a', '-x']) {
        assert.ok(args.includes(flag))
      }
      assert.equal(options.shell, false)
      assert.equal(options.timeout, 10_000)
      assert.ok(args.at(-1)?.includes('--no-ask-password --no-block ' + action + '\n'))
      assert.match(args.at(-1)!, /sudo -n --/)
      assert.doesNotMatch(args.join(' '), /example\.test|operator|private note|--force|journalctl/)
      done(null, 'login banner\nFD_POWER_SUBMITTED\n')
      assert.equal(await pending, 'submitted')
    }
    assert.equal(calls.length, 2)
  })

  it('distinguishes refusal, unsupported systems and missing acknowledgements without retry', async t => {
    const { session, calls } = fixture(t)
    for (const [out, status] of [
      ['FD_POWER_DENIED', 'denied'], ['FD_POWER_UNSUPPORTED', 'unsupported'], ['banner', 'unknown']
    ]) {
      const pending = session.power!.send('reboot')
      calls.at(-1)![3](null, out)
      assert.equal(await pending, status)
    }
    const pending = session.power!.send('poweroff')
    const [, , options, done] = calls.at(-1)!
    session.dispose()
    assert.equal(options.signal?.aborted, true)
    done(new Error('SSH connection lost'), '')
    assert.equal(await pending, 'unknown')
    assert.equal(calls.length, 4)
  })

  it('uses only the original socket, no real target, credentials, fallback transport or forwarding', async t => {
    const { session, calls, socket } = fixture(t)
    const pending = session.sample()
    const [file, args, options, done] = calls[0]
    assert.equal(file, 'ssh')
    assert.deepEqual(args.slice(0, 4), ['-F', '/dev/null', '-S', socket])
    assert.equal(args.at(-2), 'forgedesk.invalid')
    for (const arg of ['ControlMaster=no', 'BatchMode=yes', 'ClearAllForwardings=yes', 'ProxyCommand=/bin/false', '-T', '-n', '-a', '-x']) {
      assert.ok(args.includes(arg))
    }
    assert.doesNotMatch(args.join(' '), /example\.test|operator|private note|sudo|docker ps/)
    assert.equal(options.shell, false)
    assert.equal(options.timeout, 5000)
    assert.equal(options.maxBuffer, 16384)
    done(new Error('secret connection details'), first)
    const sample = await pending
    assert.equal(sample.status, 'unavailable')
    assert.doesNotMatch(JSON.stringify(sample), /secret/)
  })

  it('deduplicates requests, calculates rates using host time and refreshes slower security checks independently', async t => {
    const { session, calls, advance } = fixture(t)
    const pending = session.sample()
    assert.equal(session.sample(), pending)
    assert.match(calls[0][1].at(-1)!, /journalctl/)
    calls[0][3](null, first)
    const sample = await pending
    assert.deepEqual(sample, {
      status: 'ok', sampledAt: 1000, cpuCount: 12, cpuPercent: null, memoryTotalBytes: 8192 * 1024,
      memoryUsedBytes: 6144 * 1024, diskTotalBytes: 16384 * 1024, diskUsedBytes: 4096 * 1024,
      load1: 0.07, uptimeSeconds: 300, rxBytesPerSecond: null, txBytesPerSecond: null,
      security: {
        rootLogin: 'prohibit-password', passwordAuthentication: false, ufwActive: true,
        failedSshLogins24h: 3, rebootRequired: true, dockerRunning: false, fail2banRunning: true
      }
    })
    advance(1000)
    assert.equal(await session.sample(), sample)
    assert.equal(calls.length, 1)
    advance(4000)
    const second = session.sample()
    assert.doesNotMatch(calls[1][1].at(-1)!, /journalctl/)
    calls[1][3](null, 'FD_HOST_V1\ncpu 300 105\nnet 3000 3000\nuptime 304\nFD_END')
    const next = await second
    assert.equal(next.cpuPercent, 75)
    assert.equal(next.rxBytesPerSecond, 500)
    assert.equal(next.txBytesPerSecond, 250)
    assert.deepEqual(next.security, sample.security)

    advance(60_000)
    const third = session.sample()
    assert.match(calls[2][1].at(-1)!, /journalctl/)
    calls[2][3](null, 'FD_HOST_V1\ncpu 10 1\nnet 20 30\nuptime 310\nFD_END')
    const reset = await third
    assert.equal(reset.cpuPercent, null)
    assert.equal(reset.rxBytesPerSecond, null)
    assert.equal(reset.txBytesPerSecond, null)
    assert.ok(Object.values(reset.security).every(value => value === null))
  })

  it('retains unknown values for unreadable data and discards malformed measurements and banners', async t => {
    const { session, calls, advance } = fixture(t)
    const pending = session.sample()
    calls[0][3](null, 'FD_HOST_V1\nuptime 123\ntotal 10\navailable 20\ndisk NaN -1\nload Infinity\nfailed -2\npermitrootlogin secret\nFD_END')
    const sample = await pending
    assert.equal(sample.status, 'ok')
    assert.equal(sample.memoryUsedBytes, null)
    assert.equal(sample.diskTotalBytes, null)
    assert.equal(sample.load1, null)
    assert.ok(Object.values(sample.security).every(value => value === null))
    advance(3000)
    const partial = session.sample()
    calls[1][3](null, 'FD_HOST_V1\nuptime 123')
    assert.equal((await partial).status, 'unavailable')
    advance(3000)
    const unsupported = session.sample()
    calls[2][3](null, 'FD_UNSUPPORTED\n')
    assert.equal((await unsupported).status, 'unsupported')
  })

  it('aborts pending work, discards late responses and removes only this session’s directory', async t => {
    const { session, calls, socket } = fixture(t)
    const pending = session.sample()
    session.dispose()
    assert.equal(calls[0][2].signal?.aborted, true)
    calls[0][3](null, first)
    assert.equal((await pending).status, 'unavailable')
    assert.equal(existsSync(dirname(socket)), false)
    assert.equal((await session.sample()).status, 'unavailable')
    assert.equal(calls.length, 1)
  })
})
