import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { RendererMemoryDiagnostics } from './renderer-memory-diagnostics.js'

async function withDiagnostics(
  run: (fixture: {
    directory: string
    diagnostics: RendererMemoryDiagnostics
    setMemory: (kb: number) => void
    isAttached: () => boolean
  }) => Promise<void>,
  nativeError?: Error
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'renderer-memory-test-'))
  let workingSetSize = 100
  let attached = false
  const renderer = {
    id: 1,
    getOSProcessId: () => 123,
    isDestroyed: () => false,
    isDevToolsOpened: () => false,
    debugger: {
      isAttached: () => attached,
      attach: () => { attached = true },
      detach: () => { attached = false },
      sendCommand: async (method: string) => {
        assert.equal(attached, true)
        if (method === 'HeapProfiler.startSampling') return {}
        assert.equal(method, 'HeapProfiler.getSamplingProfile')
        return { profile: { head: { selfSize: 2048 }, samples: [] } }
      }
    }
  }
  const diagnostics = new RendererMemoryDiagnostics({
    directory,
    getRenderers: () => [renderer],
    getMetrics: () => [{ pid: 123, memory: { workingSetSize, peakWorkingSetSize: workingSetSize } }],
    captureNativeStack: async (pid, path) => {
      assert.equal(pid, 123)
      if (nativeError) throw nativeError
      await writeFile(path, 'Thread: CrRendererMain')
    },
    thresholds: { armKb: 200, captureKb: 400, resetKb: 300, nextCaptureIncreaseKb: 200, cooldownMs: 0, retainedCaptures: 2 }
  })
  try {
    await run({ diagnostics, directory, setMemory: (kb) => { workingSetSize = kb }, isAttached: () => attached })
  } finally {
    diagnostics.stop()
    await rm(directory, { recursive: true, force: true })
  }
}

test('pre-arms heap sampling and saves both diagnostics for a high-memory renderer', () =>
  withDiagnostics(async ({ diagnostics, directory, setMemory, isAttached }) => {
    await diagnostics.poll()
    assert.equal(isAttached(), false)

    setMemory(250)
    await diagnostics.poll()
    assert.equal(isAttached(), true)
    assert.deepEqual(await readdir(directory), [])

    setMemory(400)
    await diagnostics.poll()
    const [capture] = await readdir(directory)
    assert.match(await readFile(join(directory, capture, 'native-stack.txt'), 'utf8'), /CrRendererMain/)
    const heap = JSON.parse(await readFile(join(directory, capture, 'javascript.heapprofile'), 'utf8'))
    assert.equal(heap.head.selfSize, 2048)
    const metadata = JSON.parse(await readFile(join(directory, capture, 'capture.json'), 'utf8'))
    assert.equal(metadata.workingSetKb, 400)
    assert.equal(metadata.nativeStack.status, 'saved')
    assert.equal(metadata.javascriptHeap.status, 'saved')

    diagnostics.stop()
    assert.equal(isAttached(), false)
  })
)

test('records a partial capture, skips an unchanged peak, and limits retained reports', () =>
  withDiagnostics(async ({ diagnostics, directory, setMemory }) => {
    setMemory(250)
    await diagnostics.poll()
    setMemory(400)
    await diagnostics.poll()
    await diagnostics.poll()
    assert.equal((await readdir(directory)).length, 1)

    setMemory(600)
    await diagnostics.poll()
    setMemory(800)
    await diagnostics.poll()
    const captures = await readdir(directory)
    assert.equal(captures.length, 2)
    for (const name of captures) {
      const metadata = JSON.parse(await readFile(join(directory, name, 'capture.json'), 'utf8'))
      assert.equal(metadata.nativeStack.status, 'failed')
      assert.equal(metadata.javascriptHeap.status, 'saved')
    }
  }, new Error('Native sampler unavailable'))
)
