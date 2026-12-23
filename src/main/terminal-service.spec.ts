import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it, type TestContext } from 'node:test'
import { TerminalHostMonitor } from './terminal-host-monitor.js'
import {
  TerminalService,
  mapTerminalPtyError,
  normalizeTerminalCwd,
  resolveTerminalShell,
  type TerminalPtyExit,
  type TerminalPtyFactory,
  type TerminalPtyLike,
  type TerminalPtyOptions
} from './terminal-service.js'

class FakePty implements TerminalPtyLike {
  readonly pid = 4321
  cols: number
  rows: number
  readonly writes: Array<string | Buffer> = []
  readonly resizes: Array<{ cols: number; rows: number }> = []
  killed = false
  private readonly dataListeners = new Set<(data: string) => void>()
  private readonly exitListeners = new Set<(event: TerminalPtyExit) => void>()

  constructor(cols: number, rows: number) {
    this.cols = cols
    this.rows = rows
  }

  onData(listener: (data: string) => void): { dispose: () => void } {
    this.dataListeners.add(listener)
    return { dispose: () => this.dataListeners.delete(listener) }
  }

  onExit(listener: (event: TerminalPtyExit) => void): { dispose: () => void } {
    this.exitListeners.add(listener)
    return { dispose: () => this.exitListeners.delete(listener) }
  }

  resize(cols: number, rows: number): void {
    this.cols = cols
    this.rows = rows
    this.resizes.push({ cols, rows })
  }

  write(data: string | Buffer): void {
    this.writes.push(data)
  }

  kill(): void {
    this.killed = true
  }

  emitData(data: string): void {
    for (const listener of this.dataListeners) {
      listener(data)
    }
  }

  emitExit(event: TerminalPtyExit): void {
    for (const listener of this.exitListeners) {
      listener(event)
    }
  }
}

function managedTerminal(t: TestContext, spawnError?: Error) {
  const spawned: Array<{ file: string; args: string[]; options: TerminalPtyOptions; pty: FakePty }> = []
  const prepared: string[] = []
  const disposed: string[] = []
  const sampled: string[] = []
  const monitor = new TerminalHostMonitor(() => assert.fail('unexpected SSH process'))
  const service = new TerminalService({
    env: { PATH: '/usr/bin', SHELL: '/bin/sh' },
    homeDirectory: resolve('.'),
    prepareHost: id => {
      prepared.push(id)
      if (id === 'missing') throw new Error('远程主机不存在')
      const host = monitor.prepare({
        id, groupId: 'group', name: id, host: id + '.test', username: 'ops', port: 2222,
        identityFile: 'private key', notes: '', createdAt: '', updatedAt: ''
      })
      t.after(host.dispose)
      return {
        command: host.command,
        power: host.power,
        sample: () => {
          sampled.push(id)
          return host.sample()
        },
        dispose: () => {
          disposed.push(id)
          host.dispose()
        }
      }
    },
    ptyFactory: (file, args, options) => {
      if (spawnError) throw spawnError
      const pty = new FakePty(options.cols ?? 80, options.rows ?? 24)
      spawned.push({ file, args, options, pty })
      return pty
    }
  })
  return { service, spawned, prepared, disposed, sampled }
}

describe('managed SSH terminals', () => {
  it('uses the saved host and trusted environment, ignoring command, startup and reuse overrides', async t => {
    const { service, spawned, prepared, sampled } = managedTerminal(t)
    const session = service.create({
      remoteHostId: '  api  ', reuseKey: 'terminal-remote:other',
      directCommand: { file: '/bin/sh', args: ['-c', 'echo ignored'] },
      startupCommand: 'echo ignored\r', env: { PATH: '/untrusted', SSH_ASKPASS: 'ignored' }
    })
    assert.deepEqual(prepared, ['api'])
    assert.equal(session.launchMode, 'direct')
    assert.equal(session.remoteHostId, 'api')
    assert.equal(session.reuseKey, 'terminal-remote:api')
    const { file, args, options, pty } = spawned[0]
    assert.equal(file, 'ssh')
    assert.deepEqual(args.slice(-8), ['-i', 'private key', '-p', '2222', '-l', 'ops', '--', 'api.test'])
    if (process.platform !== 'win32') {
      assert.ok(args.includes('ControlMaster=yes'))
      assert.ok(args.includes('ControlPersist=no'))
      assert.ok(args.includes('-S'))
    }
    assert.equal(options.env?.PATH, '/usr/bin')
    assert.equal(options.env?.SSH_ASKPASS, undefined)
    assert.deepEqual(pty.writes, [])
    assert.deepEqual(service.list(), [{ ...session, output: [] }])
    assert.doesNotMatch(JSON.stringify(service.list()), /private key|forgedesk-ssh/)
    assert.equal((await service.sampleHost(session.id)).status, process.platform === 'win32' ? 'unsupported' : 'waiting')
    assert.deepEqual(sampled, ['api'])
    service.close(session.id)
  })

  it('refuses missing or malformed hosts and reserved reuse keys without falling back to a shell', async t => {
    const { service, spawned, prepared } = managedTerminal(t)
    const fallback = { directCommand: { file: '/bin/sh' }, startupCommand: 'echo ignored\r' }
    for (const id of ['', '   ', null, 123]) {
      assert.throws(() => service.create({ ...fallback, remoteHostId: id as string }), /远程主机标识无效/)
    }
    assert.throws(() => service.create({ remoteHostId: 'api', title: 12 as unknown as string }), /终端标题无效/)
    assert.throws(() => service.create({ ...fallback, remoteHostId: 'missing' }), /远程主机不存在/)
    assert.throws(() => new TerminalService().create({ ...fallback, remoteHostId: 'api' }), /远程连接不存在/)
    assert.deepEqual(prepared, ['missing'])
    assert.equal(spawned.length, 0)

    const remote = service.create({ remoteHostId: 'api' })
    assert.throws(() => service.create({ ...fallback, reuseKey: remote.reuseKey }), /请从远程连接选择主机/)
    const local = service.create({ directCommand: { file: 'ssh', args: ['api.test'] } })
    await assert.rejects(service.sampleHost(local.id), /未连接远程主机/)
    service.close(local.id)
    service.close(remote.id)
  })

  it('reuses only the same live host and disposes each monitor exactly once across exit and close', async t => {
    const { service, spawned, prepared, sampled, disposed } = managedTerminal(t)
    const api = service.create({ remoteHostId: 'api' })
    const reused = service.create({ remoteHostId: 'api', title: 'API' })
    assert.equal(reused.id, api.id)
    assert.equal(reused.title, 'API')
    const web = service.create({ remoteHostId: 'web', reuseKey: api.reuseKey })
    assert.notEqual(web.id, api.id)
    assert.deepEqual(prepared, ['api', 'web'])
    assert.equal(spawned.length, 2)

    spawned[0].pty.emitExit({ exitCode: 1 })
    assert.equal(service.getSession(api.id).exited, true)
    await assert.rejects(service.sampleHost(api.id), /未连接远程主机/)
    await service.sampleHost(web.id)
    assert.deepEqual(sampled, ['web'])
    assert.deepEqual(disposed, ['api'])
    const reopened = service.create({ remoteHostId: 'api' })
    assert.notEqual(reopened.id, api.id)
    assert.deepEqual(prepared, ['api', 'web', 'api'])
    assert.throws(() => service.getSession(api.id), /会话不存在/)

    service.close(web.id)
    assert.equal(spawned[1].pty.killed, true)
    spawned[1].pty.emitExit({ exitCode: 0 })
    await assert.rejects(service.sampleHost(web.id), /会话不存在/)
    spawned[2].pty.emitExit({ exitCode: 0 })
    service.close(reopened.id)
    assert.deepEqual(disposed, ['api', 'web', 'api'])
    assert.deepEqual(service.list(), [])
  })

  it('exposes the original power target for live managed sessions only', { skip: process.platform === 'win32' }, t => {
    const { service, spawned } = managedTerminal(t)
    const local = service.create()
    assert.equal(service.getPowerTarget(local.id), undefined)
    const api = service.create({ remoteHostId: 'api', title: 'untrusted title' })
    const original = service.getPowerTarget(api.id)
    assert.equal(original?.label, 'api')
    service.create({ remoteHostId: 'api', title: 'renamed' })
    assert.equal(service.getPowerTarget(api.id), original)
    spawned[1].pty.emitExit({ exitCode: 0 })
    assert.equal(service.getPowerTarget(api.id), undefined)
    const other = service.create({ remoteHostId: 'api' })
    assert.notEqual(service.getPowerTarget(other.id), original)
    service.close(other.id)
    assert.equal(service.getPowerTarget(other.id), undefined)
    service.close(local.id)
  })

  it('keeps the monitoring view only for the original live SSH session', t => {
    const { service, spawned } = managedTerminal(t)
    const first = service.create({ remoteHostId: 'api' })
    assert.equal(first.monitorView, undefined)
    service.setMonitorView(first.id, 'details')
    assert.equal(service.list()[0].monitorView, 'details')
    service.setMonitorView(first.id, undefined)
    assert.equal(service.list()[0].monitorView, undefined)
    service.setMonitorView(first.id, 'summary')
    spawned[0].pty.emitExit({ exitCode: 0 })
    assert.equal(service.getSession(first.id).monitorView, undefined)
    const replacement = service.create({ remoteHostId: 'api' })
    service.setMonitorView(first.id, 'details')
    assert.equal(service.getSession(replacement.id).monitorView, undefined)
    service.close(replacement.id)
  })

  it('disposes the prepared monitor if spawning the PTY fails', t => {
    const { service, disposed } = managedTerminal(t, new Error('posix_spawnp failed.'))
    assert.throws(() => service.create({ remoteHostId: 'api' }), /终端运行时初始化失败/)
    assert.deepEqual(disposed, ['api'])
    assert.deepEqual(service.list(), [])
  })
})

describe('terminal service', () => {
  it('normalizes empty, tilde, and explicit terminal directories', async () => {
    const home = await mkdtemp(join(tmpdir(), 'forgedesk-terminal-home-'))

    try {
      assert.equal(normalizeTerminalCwd(undefined, home), home)
      assert.equal(normalizeTerminalCwd('', home), home)
      assert.equal(normalizeTerminalCwd('~', home), home)
      assert.equal(normalizeTerminalCwd('./src', resolve('.')), resolve('src'))
      assert.throws(() => normalizeTerminalCwd(join(home, 'missing'), home), /目录不存在/)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('resolves the default shell for each supported platform', () => {
    assert.equal(resolveTerminalShell({ platform: 'darwin', env: { SHELL: '/bin/zsh' } }), '/bin/zsh')
    assert.equal(resolveTerminalShell({ platform: 'linux', env: {} }), '/bin/bash')
    assert.equal(resolveTerminalShell({ platform: 'win32', env: { COMSPEC: 'C:\\Windows\\System32\\cmd.exe' } }), 'C:\\Windows\\System32\\cmd.exe')
  })

  it('creates, reuses, writes, resizes, emits, exits, and closes pty sessions', async () => {
    const home = await mkdtemp(join(tmpdir(), 'forgedesk-terminal-home-'))
    const spawned: Array<{ file: string; args: string[]; options: { cols?: number; rows?: number; cwd?: string; env?: NodeJS.ProcessEnv }; pty: FakePty }> = []
    const ptyFactory: TerminalPtyFactory = (file, args, options) => {
      const pty = new FakePty(options.cols ?? 80, options.rows ?? 24)
      spawned.push({ file, args, options, pty })
      return pty
    }
    const dataEvents: Array<{ sessionId: string; data: string }> = []
    const exitEvents: Array<{ sessionId: string; exitCode: number; signal?: number }> = []
    const service = new TerminalService({
      env: { SHELL: '/bin/zsh', PATH: '/usr/bin' },
      homeDirectory: home,
      idFactory: () => `term-${spawned.length + 1}`,
      onData: (event) => dataEvents.push(event),
      onExit: (event) => exitEvents.push(event),
      platform: 'darwin',
      ptyFactory
    })

    try {
      const session = service.create({ cols: 100, cwd: home, reuseKey: `cwd:${home}`, rows: 30, title: 'ForgeDesk' })

      assert.deepEqual(session, {
        id: 'term-1',
        cwd: home,
        exited: false,
        launchMode: 'shell',
        pid: 4321,
        reuseKey: `cwd:${home}`,
        shell: '/bin/zsh',
        title: 'ForgeDesk'
      })
      assert.equal(spawned[0]?.file, '/bin/zsh')
      assert.deepEqual(spawned[0]?.args, ['-l'])
      assert.equal(spawned[0]?.options.cwd, home)
      assert.equal(spawned[0]?.options.cols, 100)
      assert.equal(spawned[0]?.options.rows, 30)

      const reused = service.create({ cwd: home, reuseKey: `cwd:${home}` })
      assert.equal(reused.id, session.id)
      assert.equal(spawned.length, 1)

      service.write(session.id, 'git status\r')
      service.resize(session.id, 120, 40)
      spawned[0]?.pty.emitData('ready')
      spawned[0]?.pty.emitExit({ exitCode: 0 })

      assert.deepEqual(spawned[0]?.pty.writes, ['git status\r'])
      assert.deepEqual(spawned[0]?.pty.resizes, [{ cols: 120, rows: 40 }])
      assert.deepEqual(dataEvents, [{ sessionId: session.id, data: 'ready' }])
      assert.deepEqual(exitEvents, [{ sessionId: session.id, exitCode: 0, signal: undefined }])
      assert.throws(() => service.write(session.id, 'after exit'), /终端会话已结束/)

      service.close(session.id)
      assert.equal(spawned[0]?.pty.killed, true)
      assert.throws(() => service.resize(session.id, 80, 24), /终端会话不存在/)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('writes a startup command to newly created shell terminal sessions', async () => {
    const home = await mkdtemp(join(tmpdir(), 'forgedesk-terminal-home-'))
    const spawned: Array<{ file: string; args: string[]; pty: FakePty }> = []
    const service = new TerminalService({
      env: { SHELL: '/bin/zsh', PATH: '/usr/bin' },
      homeDirectory: home,
      idFactory: () => `term-${spawned.length + 1}`,
      platform: 'darwin',
      ptyFactory: (file, args, options) => {
        const pty = new FakePty(options.cols ?? 80, options.rows ?? 24)
        spawned.push({ args, file, pty })
        return pty
      }
    })

    try {
      const session = service.create({ cwd: home, startupCommand: 'ssh deploy@example.com\r', title: 'remote' })

      assert.equal(session.launchMode, 'shell')
      assert.equal(spawned[0]?.file, '/bin/zsh')
      assert.deepEqual(spawned[0]?.args, ['-l'])
      assert.deepEqual(spawned[0]?.pty.writes, ['ssh deploy@example.com\r'])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('spawns direct terminal commands without writing startup commands', async () => {
    const home = await mkdtemp(join(tmpdir(), 'forgedesk-terminal-home-'))
    const spawned: Array<{ file: string; args: string[]; options: { cwd?: string }; pty: FakePty }> = []
    const service = new TerminalService({
      env: { SHELL: '/bin/zsh', PATH: '/usr/bin' },
      homeDirectory: home,
      idFactory: () => `term-${spawned.length + 1}`,
      platform: 'darwin',
      ptyFactory: (file, args, options) => {
        const pty = new FakePty(options.cols ?? 80, options.rows ?? 24)
        spawned.push({ args, file, options, pty })
        return pty
      }
    })

    try {
      const session = service.create({
        cwd: home,
        directCommand: { file: '  /Applications/ChatGPT.app/Contents/Resources/codex  ', args: ['--model', 'gpt-5.5'] },
        reuseKey: `codex:${home}`,
        startupCommand: 'codex\r',
        title: 'Codex'
      })

      assert.equal(session.launchMode, 'direct')
      assert.equal(session.shell, '/Applications/ChatGPT.app/Contents/Resources/codex')
      assert.equal(session.reuseKey, `codex:${home}`)
      assert.equal(spawned[0]?.file, '/Applications/ChatGPT.app/Contents/Resources/codex')
      assert.deepEqual(spawned[0]?.args, ['--model', 'gpt-5.5'])
      assert.equal(spawned[0]?.options.cwd, home)
      assert.deepEqual(spawned[0]?.pty.writes, [])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('lists existing terminal sessions with buffered output for renderer remounts', async () => {
    const home = await mkdtemp(join(tmpdir(), 'forgedesk-terminal-home-'))
    const spawned: FakePty[] = []
    const service = new TerminalService({
      env: { SHELL: '/bin/zsh', PATH: '/usr/bin' },
      homeDirectory: home,
      idFactory: () => `term-${spawned.length + 1}`,
      outputBufferLimit: 12,
      platform: 'darwin',
      ptyFactory: (_file, _args, options) => {
        const pty = new FakePty(options.cols ?? 80, options.rows ?? 24)
        spawned.push(pty)
        return pty
      }
    })

    try {
      const session = service.create({ cwd: home, reuseKey: `cwd:${home}`, title: 'ForgeDesk' })
      spawned[0]?.emitData('hello ')
      spawned[0]?.emitData('persistent terminal')

      const snapshots = service.list()

      assert.equal(snapshots.length, 1)
      assert.deepEqual(
        snapshots.map((snapshot) => ({ ...snapshot, output: undefined })),
        [{ ...session, output: undefined }]
      )
      assert.deepEqual(snapshots[0]?.output, ['ent terminal'])

      snapshots[0]?.output.push('mutated')
      assert.deepEqual(service.list()[0]?.output, ['ent terminal'])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('maps low-level node-pty spawn failures to a readable runtime error', async () => {
    const home = await mkdtemp(join(tmpdir(), 'forgedesk-terminal-home-'))
    const service = new TerminalService({
      env: { SHELL: '/bin/zsh' },
      homeDirectory: home,
      platform: 'darwin',
      ptyFactory: () => {
        throw new Error('posix_spawnp failed.')
      }
    })

    try {
      assert.throws(() => service.create({ cwd: home }), /终端运行时初始化失败/)
      assert.match(mapTerminalPtyError(new Error('posix_spawnp failed.')).message, /spawn-helper/)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
