import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { TerminalHostSample } from '../../shared/terminal-host-monitor'
import { appendHostSample, hostChecks, hostPercent, hostRate, hostTrendPath, hostUsage, watchTerminalHost } from './terminal-host-view.js'

const sample: TerminalHostSample = {
  sampledAt: 0, status: 'ok', cpuCount: null, cpuPercent: null, load1: 0, uptimeSeconds: 0,
  memoryUsedBytes: 0, memoryTotalBytes: 1024, diskUsedBytes: 128, diskTotalBytes: 1024,
  rxBytesPerSecond: null, txBytesPerSecond: null,
  security: {
    rootLogin: null, passwordAuthentication: null, ufwActive: null, failedSshLogins24h: null,
    rebootRequired: null, dockerRunning: null, fail2banRunning: null
  }
}

describe('terminal host overview', () => {
  it('distinguishes unavailable metrics from measured zero', () => {
    assert.equal(hostPercent(sample.cpuPercent), '—')
    assert.equal(hostPercent(hostUsage(0, 1024)), '0%')
    assert.equal(hostUsage(128, 1024), 12.5)
    assert.equal(hostUsage(null, 1024), null)
    assert.equal(hostUsage(1024, 0), null)
    assert.equal(hostUsage(2048, 1024), null)
    assert.equal(hostRate(null), '—')
    assert.equal(hostRate(0), '0 B/s')
    assert.equal(hostRate(1024), '1.0 KB/s')
  })

  it('distinguishes restricted SSH access from unknown checks and flags observed issues only', () => {
    assert.equal(hostChecks(sample.security).unknown, 7)
    assert.equal(hostChecks(sample.security).attention, 0)
    const result = hostChecks({
      rootLogin: 'prohibit-password', passwordAuthentication: true, failedSshLogins24h: 0,
      ufwActive: false, rebootRequired: true, dockerRunning: null, fail2banRunning: true
    })
    assert.equal(result.unknown, 1)
    assert.equal(hostChecks({ ...sample.security, fail2banRunning: false }).attention, 1)
    assert.equal(result.attention, 3)
    assert.equal(result.checks[0].value, '禁止密码登录')
    assert.equal(result.checks[2].value, '0 次')
    assert.equal(hostChecks({ ...sample.security, rootLogin: 'yes', failedSshLogins24h: 3 }).attention, 2)
  })

  it('bounds the history to two minutes, replaces cached repeats and breaks curves across gaps', () => {
    let history: TerminalHostSample[] = []
    for (let index = 0; index < 30; index++) {
      history = appendHostSample(history, { ...sample, sampledAt: index * 5000, cpuPercent: index })
    }
    assert.equal(history.length, 25)
    assert.equal(history[0].sampledAt, 25000)
    assert.equal(appendHostSample(history, history[24]).length, 25)
    assert.equal(appendHostSample(history, { ...sample, status: 'waiting' }), history)
    assert.equal(hostTrendPath(history, 'rxBytesPerSecond'), '')
    assert.match(hostTrendPath(history, 'cpuPercent'), /^M0\.0 21\.0L/)
    const afterPause = appendHostSample(history, { ...sample, sampledAt: 200000, cpuPercent: 0 })
    assert.match(hostTrendPath(afterPause, 'cpuPercent'), /M100\.0 22\.0$/)
  })

  it('waits for visibility and for SSH, stops on errors and detaches cleanly', async context => {
    context.mock.timers.enable({ apis: ['setTimeout'] })
    const page = Object.assign(new EventTarget(), { hidden: true })
    const received: string[] = []
    let calls = 0
    const stop = watchTerminalHost(async () => {
      calls++
      if (calls > 2) throw new Error('failed')
      return calls === 1 ? { ...sample, status: 'waiting' } : sample
    }, value => received.push(value?.status ?? 'error'), page)
    const tick = async () => {
      context.mock.timers.tick(5000)
      await new Promise(resolve => setImmediate(resolve))
    }
    await tick()
    assert.equal(calls, 0)
    page.hidden = false
    page.dispatchEvent(new Event('visibilitychange'))
    await tick()
    assert.deepEqual(received, ['waiting'])
    await tick()
    assert.deepEqual(received, ['waiting', 'ok'])
    page.hidden = true
    page.dispatchEvent(new Event('visibilitychange'))
    await tick()
    assert.equal(calls, 2)
    page.hidden = false
    page.dispatchEvent(new Event('visibilitychange'))
    await tick()
    assert.deepEqual(received, ['waiting', 'ok', 'error'])
    await tick()
    assert.equal(calls, 3)
    stop()
    page.dispatchEvent(new Event('visibilitychange'))
    await tick()
    assert.equal(calls, 3)
  })

  it('does not overlap SSH requests or accept late results after a session change', async () => {
    const page = Object.assign(new EventTarget(), { hidden: false })
    let calls = 0
    let finish!: (value: TerminalHostSample) => void
    const read = () => new Promise<TerminalHostSample>(resolve => { calls++; finish = resolve })
    const received: unknown[] = []
    const stop = watchTerminalHost(read, value => received.push(value), page)
    page.dispatchEvent(new Event('visibilitychange'))
    assert.equal(calls, 1)
    stop()
    finish(sample)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(received, [])
  })
})
