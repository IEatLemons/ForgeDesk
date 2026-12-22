import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { ProcessMetric, WebContents } from 'electron'

const megabyteKb = 1024
const defaultThresholds = {
  armKb: 512 * megabyteKb,
  captureKb: 1536 * megabyteKb,
  resetKb: 1024 * megabyteKb,
  nextCaptureIncreaseKb: 1024 * megabyteKb,
  intervalMs: 5_000,
  cooldownMs: 5 * 60_000,
  retainedCaptures: 5
}
const captureFolderPattern = /^\d{4}-\d{2}-\d{2}T[\d-]+Z-\d+-[A-Za-z0-9]{6}$/
const maxProfileBytes = 16 * 1024 * 1024
const runFile = promisify(execFile)

type Renderer = Pick<WebContents, 'getOSProcessId' | 'id' | 'isDestroyed' | 'isDevToolsOpened'> & {
  debugger: Pick<WebContents['debugger'], 'attach' | 'detach' | 'isAttached' | 'sendCommand'>
}
type SamplingState = {
  pid: number
  ownsDebugger: boolean
  sampling: boolean
  lastCaptureKb: number
  lastCaptureAt: number
}
type CaptureOptions = {
  directory: string
  getRenderers: () => Renderer[]
  getMetrics: () => Array<Pick<ProcessMetric, 'pid' | 'memory'>>
  captureNativeStack?: (pid: number, path: string) => Promise<void>
  thresholds?: Partial<typeof defaultThresholds>
}

async function sampleNativeStack(pid: number, path: string): Promise<void> {
  await runFile('/usr/bin/sample', [String(pid), '3', '10', '-file', path], { timeout: 10_000 })
}

function describeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 1000)
}

export class RendererMemoryDiagnostics {
  private readonly states = new Map<Renderer, SamplingState>()
  private readonly thresholds: typeof defaultThresholds
  private timer: NodeJS.Timeout | undefined
  private polling = false
  private stopped = false

  constructor(private readonly options: CaptureOptions) {
    this.thresholds = { ...defaultThresholds, ...options.thresholds }
  }

  start(): void {
    if (this.timer) return
    this.stopped = false
    const poll = () => void this.poll().catch((error) => console.warn('Renderer memory diagnostics failed:', describeError(error)))
    this.timer = setInterval(poll, this.thresholds.intervalMs)
    this.timer.unref()
    poll()
  }

  stop(): void {
    this.stopped = true
    clearInterval(this.timer)
    this.timer = undefined
    for (const [renderer, state] of this.states) this.releaseDebugger(renderer, state)
    this.states.clear()
  }

  async poll(): Promise<void> {
    if (this.polling || this.stopped) return
    this.polling = true
    try {
      const renderers = new Set(this.options.getRenderers().filter((renderer) => !renderer.isDestroyed()))
      for (const [renderer, state] of this.states) {
        if (renderers.has(renderer)) continue
        this.releaseDebugger(renderer, state)
        this.states.delete(renderer)
      }

      const metrics = new Map(this.options.getMetrics().map((metric) => [metric.pid, metric.memory.workingSetSize]))
      const seen = new Set<number>()
      for (const renderer of renderers) {
        if (this.stopped) break
        if (renderer.isDestroyed()) continue
        const pid = renderer.getOSProcessId()
        const workingSetKb = metrics.get(pid)
        if (pid <= 0 || !workingSetKb || seen.has(pid)) continue
        seen.add(pid)

        let state = this.states.get(renderer)
        if (state?.pid !== pid) {
          if (state) this.releaseDebugger(renderer, state)
          state = { pid, ownsDebugger: false, sampling: false, lastCaptureKb: 0, lastCaptureAt: 0 }
          this.states.set(renderer, state)
        }

        if (workingSetKb < this.thresholds.resetKb) state.lastCaptureKb = 0
        const canCapture = Date.now() - state.lastCaptureAt >= this.thresholds.cooldownMs
          && workingSetKb >= Math.max(this.thresholds.captureKb, state.lastCaptureKb + (state.lastCaptureKb ? this.thresholds.nextCaptureIncreaseKb : 0))
        if (canCapture) {
          state.lastCaptureAt = Date.now()
          state.lastCaptureKb = workingSetKb
          await this.capture(renderer, state, workingSetKb)
        } else if (workingSetKb >= this.thresholds.armKb && !renderer.isDevToolsOpened()) {
          await this.armHeapSampler(renderer, state).catch(() => undefined)
        }
      }
    } finally {
      this.polling = false
    }
  }

  private async command(renderer: Renderer, method: string, params?: Record<string, unknown>): Promise<unknown> {
    let timeout: NodeJS.Timeout | undefined
    try {
      return await Promise.race([
        renderer.debugger.sendCommand(method, params),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error(`${method} timed out`)), 4_000)
          timeout.unref()
        })
      ])
    } finally {
      clearTimeout(timeout)
    }
  }

  private releaseDebugger(renderer: Renderer, state: SamplingState): void {
    if (state.ownsDebugger && !renderer.isDestroyed() && renderer.debugger.isAttached()) {
      try {
        renderer.debugger.detach()
      } catch {
        // The renderer can exit between checking the attachment and detaching.
      }
    }
    state.ownsDebugger = false
    state.sampling = false
  }

  private async armHeapSampler(renderer: Renderer, state: SamplingState): Promise<void> {
    if (this.stopped || renderer.isDestroyed() || renderer.getOSProcessId() !== state.pid || renderer.isDevToolsOpened()) {
      throw new Error('Renderer unavailable for heap sampling')
    }
    if (!renderer.debugger.isAttached()) {
      state.sampling = false
      state.ownsDebugger = false
      renderer.debugger.attach()
      state.ownsDebugger = true
    }
    if (!state.ownsDebugger) throw new Error('Renderer debugger is in use')
    if (state.sampling) return

    try {
      await this.command(renderer, 'HeapProfiler.startSampling', { samplingInterval: 512 * 1024 })
      state.sampling = true
    } catch (error) {
      this.releaseDebugger(renderer, state)
      throw error
    }
  }

  private async saveHeapProfile(renderer: Renderer, state: SamplingState, path: string): Promise<void> {
    const alreadySampling = state.sampling && renderer.debugger.isAttached()
    try {
      await this.armHeapSampler(renderer, state)
      if (!alreadySampling) await delay(1_500)
      const result = await this.command(renderer, 'HeapProfiler.getSamplingProfile') as { profile?: unknown }
      if (!result.profile) throw new Error('Renderer returned no heap sampling profile')
      const json = JSON.stringify(result.profile)
      if (Buffer.byteLength(json) > maxProfileBytes) throw new Error('Heap sampling profile exceeds the file size limit')
      await writeFile(path, json, { mode: 0o600 })
    } catch (error) {
      this.releaseDebugger(renderer, state)
      throw error
    }
  }

  private async capture(renderer: Renderer, state: SamplingState, workingSetKb: number): Promise<void> {
    const capturedAt = new Date().toISOString()
    await mkdir(this.options.directory, { recursive: true, mode: 0o700 })
    const directory = await mkdtemp(join(this.options.directory, `${capturedAt.replace(/[:.]/g, '-')}-${state.pid}-`))
    const metadataPath = join(directory, 'capture.json')
    const metadata = { capturedAt, pid: state.pid, webContentsId: renderer.id, workingSetKb, thresholdKb: this.thresholds.captureKb }
    await writeFile(metadataPath, JSON.stringify({ ...metadata, status: 'capturing' }, null, 2), { mode: 0o600 })

    const [native, heap] = await Promise.allSettled([
      (this.options.captureNativeStack ?? sampleNativeStack)(state.pid, join(directory, 'native-stack.txt')),
      this.saveHeapProfile(renderer, state, join(directory, 'javascript.heapprofile'))
    ])
    const outcome = (result: PromiseSettledResult<void>) => result.status === 'fulfilled'
      ? { status: 'saved' }
      : { status: 'failed', error: describeError(result.reason) }
    await writeFile(metadataPath, JSON.stringify({ ...metadata, nativeStack: outcome(native), javascriptHeap: outcome(heap) }, null, 2), { mode: 0o600 })

    const captures = (await readdir(this.options.directory, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && captureFolderPattern.test(entry.name))
      .map((entry) => entry.name)
      .sort().reverse()
    for (const name of captures.slice(this.thresholds.retainedCaptures)) {
      await rm(join(this.options.directory, name), { recursive: true, force: true })
    }
  }
}
