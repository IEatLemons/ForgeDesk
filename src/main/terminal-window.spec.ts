import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, it } from 'node:test'
import { TerminalWindows } from './terminal-window.js'

class FakeContents extends EventEmitter {
  readonly messages: Array<[string, unknown]> = []
  private destroyed = false

  constructor(readonly id: number) { super() }
  isDestroyed() { return this.destroyed }
  send(channel: string, value: unknown) {
    assert.equal(this.destroyed, false, 'must not send to a destroyed renderer')
    this.messages.push([channel, value])
  }
  destroy() {
    this.destroyed = true
    this.emit('destroyed')
  }
}

class FakeWindow extends EventEmitter {
  readonly actions: string[] = []
  readonly webContents: FakeContents
  minimized = false

  constructor(id: number) {
    super()
    this.webContents = new FakeContents(id)
  }
  isDestroyed() { return this.webContents.isDestroyed() }
  isMinimized() { return this.minimized }
  restore() {
    this.minimized = false
    this.actions.push('restore')
  }
  show() { this.actions.push('show') }
  focus() { this.actions.push('focus') }
  destroy() {
    assert.equal(this.isDestroyed(), false, 'window destroyed twice')
    this.webContents.destroy()
    this.emit('closed')
  }
}

type Handler = (event: { sender: FakeContents }, payload?: unknown) => unknown

class FakeIpc extends EventEmitter {
  readonly handlers = new Map<string, Handler>()
  handle(channel: string, handler: Handler) { this.handlers.set(channel, handler) }

  async invoke(channel: string, sender: FakeContents, payload?: unknown) {
    const handler = this.handlers.get('terminal-window:' + channel)
    assert.ok(handler, 'missing IPC handler for ' + channel)
    return handler({ sender }, payload)
  }

  notify(channel: string, sender: FakeContents, payload?: unknown) {
    this.emit('terminal-window:' + channel, { sender }, payload)
  }
}

function setup(load: () => Promise<void> = async () => {}) {
  type WindowHandle = Parameters<TerminalWindows['isChild']>[0]
  const ipc = new FakeIpc()
  const owner = new FakeContents(1)
  const children: FakeWindow[] = []
  const queries: Record<string, string>[] = []
  const windows = new TerminalWindows(() => {
    const child = new FakeWindow(100 + children.length)
    children.push(child)
    return child as unknown as WindowHandle
  }, async (_window, query) => {
    queries.push(query)
    await load()
  })
  windows.register(ipc as unknown as Parameters<TerminalWindows['register']>[0])
  const isChild = (child: FakeWindow) => windows.isChild(child as unknown as WindowHandle)
  return { ipc, owner, children, queries, isChild }
}

describe('floating terminal windows', () => {
  it('loads one child, restricts the URL to selection IDs and presents a minimized child again', async () => {
    const { ipc, owner, children, queries, isChild } = setup()
    assert.equal(await ipc.invoke('detached', owner), false)
    assert.equal(await ipc.invoke('present', owner), false)
    const selection = { sessionId: 'session-1', projectId: 'project-a', startupCommand: 'private command', cwd: '/private' }
    assert.equal(await ipc.invoke('open', owner, selection), true)
    const child = children[0]
    assert.equal(isChild(child), true)
    assert.equal(await ipc.invoke('detached', owner), true)
    assert.deepEqual(child.actions, ['show', 'focus'])
    child.minimized = true
    assert.equal(await ipc.invoke('open', owner, selection), true)
    assert.deepEqual(child.actions, ['show', 'focus', 'restore', 'show', 'focus'])
    assert.equal(children.length, 1)
    assert.deepEqual(queries, [{ terminalWindow: '1', sessionId: 'session-1', terminalProject: 'project-a' }])
  })

  it('queues requests even during load, flushes once in order on child readiness and forwards subsequent requests directly', async () => {
    let loaded!: () => void
    const loading = new Promise<void>(resolve => { loaded = resolve })
    const { ipc, owner, children } = setup(() => loading)
    const opening = ipc.invoke('open', owner, {})
    const child = children[0].webContents
    const first = { requestId: 1, remoteHostId: 'api' }
    const second = { requestId: 2, cwd: '/repo' }
    const third = { requestId: 3, title: 'Shell' }
    assert.equal(await ipc.invoke('present', owner, first), true)
    assert.deepEqual(children[0].actions, [])
    loaded()
    assert.equal(await opening, true)
    assert.equal(await ipc.invoke('present', owner, second), true)
    ipc.notify('ready', owner)
    assert.deepEqual(child.messages, [])
    ipc.notify('ready', child)
    ipc.notify('ready', child)
    assert.deepEqual(child.messages, [['terminal-window:request', first], ['terminal-window:request', second]])
    await ipc.invoke('present', owner, third)
    assert.equal(child.messages.length, 3)
    assert.deepEqual(child.messages[2], ['terminal-window:request', third])
    assert.equal(children.length, 1)
  })

  it('isolates IPC by sender and docks the last selection to the correct owner on close', async () => {
    const { ipc, owner, children, isChild } = setup()
    const other = new FakeContents(2)
    const stranger = new FakeContents(3)
    await ipc.invoke('open', owner, { sessionId: 'old' })
    await ipc.invoke('open', other, { sessionId: 'other' })
    const [child, sibling] = children
    await assert.rejects(ipc.invoke('open', child.webContents, {}), /不能重复拆分/)
    assert.equal(await ipc.invoke('present', stranger, { requestId: 9 }), false)
    assert.equal(await ipc.invoke('present', sibling.webContents, { requestId: 10 }), false)
    assert.equal(await ipc.invoke('detached', stranger), false)
    const latest = { sessionId: 'new', projectId: 'workspace' }
    ipc.notify('selection', child.webContents, latest)
    ipc.notify('selection', stranger, { sessionId: 'forged' })
    ipc.notify('selection', owner, { sessionId: 'stale' })
    assert.deepEqual(child.webContents.messages, [])
    child.destroy()
    assert.deepEqual(owner.messages, [['terminal-window:docked', latest]])
    assert.deepEqual(other.messages, [])
    assert.equal(owner.listenerCount('destroyed'), 0)
    assert.equal(isChild(child), false)
    assert.equal(await ipc.invoke('detached', owner), false)
    assert.equal(await ipc.invoke('present', owner), false)
    assert.equal(await ipc.invoke('detached', other), true)
    sibling.webContents.emit('render-process-gone')
    assert.equal(sibling.isDestroyed(), true)
    assert.deepEqual(other.messages, [['terminal-window:docked', { sessionId: 'other' }]])
  })

  it('handles missing selection and discards unexpected fields from child updates', async () => {
    const { ipc, owner, children, queries } = setup()
    assert.equal(await ipc.invoke('open', owner, null), true)
    assert.deepEqual(queries, [{ terminalWindow: '1' }])
    ipc.notify('selection', children[0].webContents, { sessionId: 42, projectId: 'p', startupCommand: 'ignored' })
    children[0].destroy()
    assert.deepEqual(owner.messages, [['terminal-window:docked', { projectId: 'p' }]])
  })

  it('destroys the child without docking to a dead owner', async () => {
    const { ipc, owner, children, isChild } = setup()
    await ipc.invoke('open', owner, {})
    owner.destroy()
    assert.equal(children[0].isDestroyed(), true)
    assert.equal(isChild(children[0]), false)
    assert.deepEqual(owner.messages, [])
  })

  it('cleans up failed loads, allowing a fresh open without leaking queued requests', async () => {
    let attempts = 0
    const { ipc, owner, children, isChild } = setup(async () => {
      if (++attempts === 1) throw new Error('load failed')
    })
    const opening = ipc.invoke('open', owner, { sessionId: 'saved' })
    const presented = ipc.invoke('present', owner, { requestId: 1 })
    await assert.rejects(opening, /load failed/)
    await presented
    assert.equal(children[0].isDestroyed(), true)
    assert.equal(isChild(children[0]), false)
    assert.equal(owner.listenerCount('destroyed'), 0)
    assert.equal(await ipc.invoke('detached', owner), false)
    assert.equal(await ipc.invoke('open', owner, {}), true)
    ipc.notify('ready', children[1].webContents)
    assert.deepEqual(children[1].webContents.messages, [])
  })
})
