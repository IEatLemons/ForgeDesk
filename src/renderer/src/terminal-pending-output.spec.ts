import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { TerminalPendingOutput } from './terminal-pending-output.js'

describe('terminal output waiting for a pane', () => {
  it('bounds the total text received across sessions that have no panes', () => {
    const pending = new TerminalPendingOutput()
    const chunk = 'x'.repeat(256 * 1024)

    for (let index = 0; index < 20; index += 1) {
      pending.append(`unrelated-${index}`, chunk)
    }
    pending.append('new-terminal', 'startup message')

    assert.deepEqual(pending.take('unrelated-0'), [])
    assert.deepEqual(pending.take('unrelated-16'), [])
    assert.deepEqual(pending.take('unrelated-17'), [chunk])
    assert.deepEqual(pending.take('new-terminal'), ['startup message'])
  })

  it('keeps the newest text if an individual chunk exceeds the limit', () => {
    const pending = new TerminalPendingOutput()
    const latestText = 'x'.repeat(1024 * 1024)
    pending.append('terminal', 'earlier chunk')
    pending.append('terminal', 'older text' + latestText)

    assert.deepEqual(pending.take('terminal'), [latestText])
  })

  it('bounds the number of small chunks even when their text fits', () => {
    const pending = new TerminalPendingOutput()
    pending.append('old-terminal', 'a')
    for (let index = 0; index < 4096; index += 1) {
      pending.append('new-terminal', 'b')
    }

    assert.deepEqual(pending.take('old-terminal'), [])
    assert.equal(pending.take('new-terminal').length, 4096)
  })

  it('replays restored history and subsequent output once and in order', () => {
    const pending = new TerminalPendingOutput()
    pending.append('terminal', 'already in history')
    pending.setSnapshot('terminal', ['saved history', 'already in history'])
    pending.append('other-terminal', 'other output')
    pending.append('terminal', 'new output')

    assert.deepEqual(pending.take('terminal'), ['saved history', 'already in history', 'new output'])
    assert.deepEqual(pending.take('terminal'), [])
    assert.deepEqual(pending.take('other-terminal'), ['other output'])
  })

  it('can replay saved output with replies disabled before processing live bytes', () => {
    const pending = new TerminalPendingOutput()
    pending.setSnapshot('session', ['saved', '\x1b[6n'])
    pending.append('session', 'live')
    assert.deepEqual(pending.takeSnapshot('session'), ['saved', '\x1b[6n'])
    assert.deepEqual(pending.takeSnapshot('session'), [])
    assert.deepEqual(pending.take('session'), ['live'])
  })

  it('releases pending output when a pane is discarded or the workspace is reset', () => {
    const pending = new TerminalPendingOutput()
    pending.setSnapshot('closed-terminal', ['saved history'])
    pending.append('closed-terminal', 'new output')
    pending.append('other-terminal', 'other output')
    pending.discard('closed-terminal')

    assert.deepEqual(pending.take('closed-terminal'), [])
    pending.clear()
    assert.deepEqual(pending.take('other-terminal'), [])
  })
})
