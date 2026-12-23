import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { MessageBoxOptions } from 'electron'
import { TerminalPowerController, type TerminalPowerTarget, type PowerResult } from './terminal-power.js'

function setup(result: PowerResult = 'submitted') {
  const actions: string[] = []
  const dialogs: MessageBoxOptions[] = []
  const target: TerminalPowerTarget = {
    label: 'Example node',
    address: 'ops@node.example.test:2222',
    ready: () => true,
    send: async action => {
      actions.push(action)
      return result
    }
  }
  const state = { current: target as TerminalPowerTarget | undefined, ownerAlive: true }
  const controller = new TerminalPowerController(id => id === 'session-1' ? state.current : undefined)
  const isCurrent = () => state.ownerAlive
  const show = async (options: MessageBoxOptions) => {
    dialogs.push(options)
    return 1
  }
  return { controller, state, target, isCurrent, show, actions, dialogs }
}

function textOf(options: MessageBoxOptions): string {
  return [options.title, options.message, options.detail].join('\n')
}

describe('managed terminal power actions', () => {
  it('rejects invalid IPC input, missing sessions and unavailable transports before any dialog or dispatch', async () => {
    const { controller, target, show, isCurrent, dialogs, actions } = setup()
    for (const [id, action] of [
      [null, 'reboot'], [42, 'poweroff'], ['', 'poweroff'], ['missing', 'reboot'],
      ['session-1', null], ['session-1', 'shutdown'], ['session-1', 'constructor'],
      ['session-1', ['reboot']], ['session-1', 'reboot; echo ignored']
    ]) {
      await assert.rejects(controller.request(id, action, show, isCurrent))
    }
    target.ready = () => false
    await assert.rejects(controller.request('session-1', 'poweroff', show, isCurrent))
    assert.deepEqual(dialogs, [])
    assert.deepEqual(actions, [])
  })

  it('identifies the original host and action, defaults to cancellation and requires explicit confirmation', async () => {
    const { controller, target, isCurrent, actions } = setup()
    for (const [action, label] of [['reboot', '重启'], ['poweroff', '关机']]) {
      for (const answer of [0, -1, 2]) {
        let prompts = 0
        await controller.request('session-1', action, async options => {
          prompts++
          assert.equal(options.defaultId, 0)
          assert.equal(options.cancelId, 0)
          assert.match(options.buttons?.[0] ?? '', /取消/)
          assert.ok(options.buttons?.[1].includes(label))
          assert.ok(textOf(options).includes(target.label))
          assert.ok(textOf(options).includes(target.address))
          return answer
        }, isCurrent)
        assert.equal(prompts, 1)
      }
    }
    assert.deepEqual(actions, [])
  })

  it('rechecks the exact connection after confirmation, even when a replacement looks identical', async () => {
    for (const change of ['closed', 'replaced', 'disconnected']) {
      const { controller, state, target, isCurrent, actions } = setup()
      await assert.rejects(controller.request('session-1', 'reboot', async () => {
        if (change === 'closed') state.current = undefined
        if (change === 'replaced') state.current = { ...target }
        if (change === 'disconnected') target.ready = () => false
        return 1
      }, isCurrent))
      assert.deepEqual(actions, [])
    }
  })

  it('does not dispatch when the requesting window disappears while the confirmation is open', async () => {
    const { controller, state, isCurrent, actions } = setup()
    await controller.request('session-1', 'poweroff', async () => {
      state.ownerAlive = false
      return 1
    }, isCurrent)
    assert.deepEqual(actions, [])
  })

  it('avoids opening dialogs for a lost window, including when it disappears after dispatch', async () => {
    const { controller, state, target, show, isCurrent, actions, dialogs } = setup()
    state.ownerAlive = false
    await controller.request('session-1', 'reboot', show, isCurrent)
    assert.deepEqual(actions, [])
    assert.deepEqual(dialogs, [])
    state.ownerAlive = true
    const send = target.send
    target.send = async action => {
      state.ownerAlive = false
      return send(action)
    }
    await controller.request('session-1', 'reboot', show, isCurrent)
    assert.deepEqual(actions, ['reboot'])
    assert.equal(dialogs.length, 1)
  })

  it('blocks a second window requesting either action during confirmation and dispatch', async () => {
    const { controller, target, show, isCurrent, dialogs, actions } = setup()
    let confirm!: (choice: number) => void
    const answer = new Promise<number>(resolve => { confirm = resolve })
    let finish!: (result: PowerResult) => void
    const sent = new Promise<PowerResult>(resolve => { finish = resolve })
    let started!: () => void
    const dispatch = new Promise<void>(resolve => { started = resolve })
    target.send = action => {
      actions.push(action)
      started()
      return sent
    }
    let prompts = 0
    const first = controller.request('session-1', 'poweroff', async () => ++prompts === 1 ? answer : 0, isCurrent)
    await assert.rejects(controller.request('session-1', 'reboot', show, () => true))
    confirm(1)
    await dispatch
    await assert.rejects(controller.request('session-1', 'poweroff', show, () => true))
    finish('submitted')
    await first
    assert.deepEqual(dialogs, [])
    assert.deepEqual(actions, ['poweroff'])
    assert.equal(prompts, 2)
  })

  it('dispatches once and distinguishes submission, denial, unsupported hosts and uncertain outcomes', async () => {
    const messages = new Set<string>()
    for (const result of ['submitted', 'denied', 'unsupported', 'unknown'] as const) {
      const { controller, show, isCurrent, dialogs, actions } = setup(result)
      await controller.request('session-1', 'reboot', show, isCurrent)
      assert.deepEqual(actions, ['reboot'])
      assert.equal(dialogs.length, 2)
      assert.notEqual(textOf(dialogs[0]), textOf(dialogs[1]))
      messages.add(textOf(dialogs[1]))
    }
    assert.equal(messages.size, 4)
  })

  it('releases the lock when a native confirmation fails without sending the action', async () => {
    const { controller, show, isCurrent, actions } = setup()
    await assert.rejects(controller.request('session-1', 'poweroff', async () => {
      throw new Error('dialog unavailable')
    }, isCurrent))
    assert.deepEqual(actions, [])
    await controller.request('session-1', 'reboot', show, isCurrent)
    assert.deepEqual(actions, ['reboot'])
  })

  it('never retries a failed dispatch or leaks raw transport diagnostics into a dialog', async () => {
    const { controller, target, show, isCurrent, actions, dialogs } = setup()
    target.send = async action => {
      actions.push(action)
      throw new Error('private transport diagnostics')
    }
    await controller.request('session-1', 'poweroff', show, isCurrent)
    assert.equal(dialogs.length, 2)
    assert.equal(dialogs[1].type, 'warning')
    assert.deepEqual(actions, ['poweroff'])
    assert.doesNotMatch(JSON.stringify(dialogs), /private transport diagnostics/)
    await controller.request('session-1', 'reboot', async () => 0, isCurrent)
    assert.deepEqual(actions, ['poweroff'])
  })
})
