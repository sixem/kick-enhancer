import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createDiskSink,
  chooseDestination,
} from '../../../src/features/clipDownloads/manager/diskOutput.ts'
import { createDownloadManager } from '../../../src/features/clipDownloads/manager/downloadManagerCore.ts'
import { waitFor } from '../../support/waitFor.mjs'
import {
  createManagerDependencies,
  deferred,
  job,
} from './_support/downloadManagerFixtures.mjs'

function inspectVod(clipId, _signal, { pageUrl, quality }) {
  return Promise.resolve({
    clipId,
    metadata: { pageUrl, channel: 'sample', title: 'Example' },
    plan: {
      kind: 'hls-ts',
      duration: 30,
      uniqueSourceObjectCount: 3,
      vod: {
        source: {
          choices: [
            { label: '1080p', bandwidth: 6000000 },
            { label: '360p', bandwidth: 660000 },
          ],
        },
        selected: quality === '360p' ? 1 : 0,
      },
      segments: [0, 1, 2].map((index) => ({
        index,
        duration: 10,
        url: `https://stream.kick.com/test/media/hls/360p30/${index}.ts`,
      })),
    },
  })
}

function managerWith(options = {}) {
  return createDownloadManager(
    createManagerDependencies({
      inspectVod,
      createBlobSink: () => assert.fail('VODs must never be buffered as blobs'),
      chooseDestination: async (filename) => ({
        filename,
        temporary: false,
        open: async () => ({ abort: async () => {}, close: async () => {} }),
      }),
      ...options,
    }),
  )
}

async function ready(manager, video = 'video') {
  const id = manager.inspectVod(
    video,
    `https://kick.com/sample/videos/${video}`,
  )
  await waitFor(() => job(manager, id).status === 'ready', 'VOD inspection')
  return id
}

test('keeps filenames and range when quality changes, validates before opening a picker and queues only selected segments', async () => {
  const clips = []
  const manager = managerWith({
    downloadMediaPlan: async (plan) => {
      clips.push(plan.segments.map((s) => s.index))
    },
  })
  const id = await ready(manager)
  manager.updateBasename(id, 'My VOD')
  manager.updateVod(id, { from: '0:00:10', to: '0:00:04' })
  manager.requestDownload(id)
  assert.equal(job(manager, id).status, 'ready')
  manager.updateVod(id, { quality: '360p', to: '0:00:16' })
  await waitFor(() => job(manager, id).status === 'ready', 'quality inspection')
  const state = job(manager, id)
  assert.equal(state.filename, 'My VOD.mp4')
  assert.equal(state.vod.quality, '360p')
  assert.equal(state.media.duration, 10)
  assert.equal(state.media.estimatedBytes, 825000)
  assert.doesNotMatch(JSON.stringify(state), /stream\.kick\.com/)
  manager.requestDownload(id)
  await waitFor(
    () => job(manager, id).status === 'completed',
    'partial download',
  )
  assert.deepEqual(clips, [[1]])
  manager.retry(id)
  await waitFor(
    () => job(manager, id).status === 'ready',
    'fresh confirmation before writing again',
  )
  assert.equal(clips.length, 1)
})

test('top bar tracks only the active VOD range and resets on queue handoff', async () => {
  const runs = []
  const manager = managerWith({
    downloadMediaPlan: async (_plan, _sink, _signal, { onProgress }) => {
      const done = deferred()
      runs.push({ done, onProgress })
      await done.promise
    },
  })
  const first = await ready(manager, 'a')
  const next = await ready(manager, 'b')
  manager.updateVod(first, { from: '10' })
  manager.requestDownload(first)
  manager.requestDownload(next)
  await waitFor(() => runs.length === 1, 'first transfer')
  runs[0].onProgress({
    completedSegments: 1,
    restoredSegments: 1,
    fetchedBytes: 0,
    phase: 'writing',
    processedBytes: 1024,
    writtenBytes: 950,
  })
  manager.togglePause(first)
  const paused = manager.getActivitySummary()
  assert.deepEqual(paused.progress, { percent: 50, paused: true })
  assert.equal(paused.queuedCount, 1)
  manager.togglePause(first)
  assert.deepEqual(manager.getActivitySummary().progress, {
    percent: 50,
    paused: false,
  })
  runs[0].done.resolve()
  await waitFor(() => runs.length === 2, 'next transfer')
  assert.equal(manager.getActivitySummary().progress.percent, 0)
  manager.cancel(next)
  assert.equal(manager.getActivitySummary().progress, undefined)
  runs[1].done.resolve()
})

test('pause holds the media slot, resume continues, and cancelling a pause wakes the worker', async () => {
  const segments = [deferred(), deferred()]
  let runs = 0,
    completed = 0,
    aborted = 0
  const manager = managerWith({
    downloadMediaPlan: async (_plan, _sink, signal, { waitIfPaused }) => {
      await segments[runs].promise
      runs++
      await waitIfPaused()
      if (signal.aborted) {
        aborted++
        signal.throwIfAborted()
      }
      completed++
    },
  })
  const first = await ready(manager, 'a')
  const next = await ready(manager, 'b')
  manager.requestDownload(first)
  manager.requestDownload(next)
  await waitFor(
    () =>
      job(manager, first).status === 'active' &&
      job(manager, next).status === 'queued',
    'active and queued',
  )
  manager.togglePause(first)
  segments[0].resolve()
  await waitFor(() => runs === 1, 'worker reaches pause')
  assert.equal(completed, 0)
  assert.equal(job(manager, first).paused, true)
  manager.togglePause(first)
  await waitFor(
    () => job(manager, next).status === 'active',
    'advance after resuming',
  )
  manager.togglePause(next)
  segments[1].resolve()
  await waitFor(() => runs === 2, 'second worker reaches pause')
  manager.cancel(next)
  await waitFor(() => aborted === 1, 'paused worker released')
  assert.equal(completed, 1)
  assert.equal(job(manager, next).status, 'cancelled')
})

test('dismissed file picker returns to settings and a late writer is aborted on cancellation', async () => {
  let picks = 0,
    aborts = 0,
    opening = false
  const writer = deferred()
  const manager = managerWith({
    chooseDestination: async (filename) => {
      if (!picks++) throw new DOMException('Cancel', 'AbortError')
      return {
        filename,
        temporary: false,
        open: () => {
          opening = true
          return writer.promise
        },
      }
    },
    downloadMediaPlan: async () => assert.fail('cancelled'),
  })
  const id = await ready(manager)
  manager.requestDownload(id)
  await waitFor(() => job(manager, id).status === 'ready', 'dismiss')
  assert.equal(job(manager, id).error, undefined)
  manager.requestDownload(id)
  await waitFor(() => opening, 'opening file')
  manager.cancel(id)
  writer.resolve({
    abort: async () => {
      aborts++
    },
  })
  await waitFor(() => aborts === 1, 'late writer closed')
  assert.equal(job(manager, id).status, 'cancelled')
})

test('the save dialog runs synchronously but no file writer opens until the job starts', async () => {
  const operations = []
  const picker = async ({ suggestedName }) => {
    operations.push(suggestedName)
    return {
      name: 'chosen.mp4',
      createWritable: async () => {
        operations.push('open')
        return {
          write: async (bytes) => operations.push(bytes.length),
          close: async () => operations.push('close'),
        }
      },
    }
  }
  const pending = chooseDestination('test.mp4', 123, picker)
  assert.deepEqual(operations, ['test.mp4'])
  const destination = await pending
  assert.equal(destination.filename, 'chosen.mp4')
  assert.equal(destination.temporary, false)
  const sink = await destination.open()
  await sink.write(Uint8Array.of(1, 2, 3))
  await sink.close()
  await sink.close()
  assert.deepEqual(operations, ['test.mp4', 'open', 3, 'close'])
})

test('disk failures stop the job and clean up temporary files', async () => {
  const operations = []
  const sink = await createDiskSink(
    {
      createWritable: async () => ({
        write: async () => {
          throw new DOMException('quota', 'QuotaExceededError')
        },
        abort: async () => operations.push('abort'),
      }),
    },
    'test.mp4',
    undefined,
    async () => operations.push('clean'),
  )
  await assert.rejects(sink.write(Uint8Array.of(1)), /storage is full/)
  await sink.abort()
  assert.deepEqual(operations, ['abort', 'clean'])
})

test('temporary storage preflights quota and removes its own files on abort', async (t) => {
  const operations = []
  let quota = 10
  const directory = {
    getFileHandle: async (name) => {
      operations.push(['created', name])
      return {
        createWritable: async () => ({
          abort: async () => operations.push(['abort']),
        }),
      }
    },
    removeEntry: async (name) => operations.push(['removed', name]),
  }
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: {
      estimate: async () => ({ quota, usage: 5 }),
      getDirectory: async () => ({ getDirectoryHandle: async () => directory }),
    },
  })
  t.after(() => Reflect.deleteProperty(navigator, 'storage'))
  const destination = await chooseDestination('movie.mp4', 500)
  assert.equal(destination.temporary, true)
  await assert.rejects(destination.open(), /Not enough temporary/)
  assert.deepEqual(operations, [])
  quota = 1000
  const sink = await destination.open()
  await sink.abort()
  assert.deepEqual(
    operations.map(([op]) => op),
    ['created', 'abort', 'removed'],
  )
  assert.equal(operations[0][1], operations[2][1])
  assert.doesNotMatch(operations[0][1], /movie/)
})

test('restores the previously loaded quality if a new variant cannot be opened', async () => {
  const manager = managerWith({
    inspectVod: (id, signal, options) => {
      if (options.quality === '360p') throw new Error('variant unavailable')
      return inspectVod(id, signal, options)
    },
  })
  const id = await ready(manager)
  manager.updateVod(id, { from: '10', quality: '360p' })
  await waitFor(() => job(manager, id).status === 'ready', 'restored variant')
  assert.equal(job(manager, id).vod.quality, '1080p')
  assert.equal(job(manager, id).media.duration, 20)
  assert.match(job(manager, id).error.message, /previous selection/)
})

test('the userscript calls the native picker with the document window, even when globals are wrapped', async (t) => {
  const view = {}
  const handle = { name: 'replay.mp4' }
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { defaultView: view },
  })
  Object.defineProperty(globalThis, 'showSaveFilePicker', {
    configurable: true,
    async value(options) {
      if (this !== view) throw new TypeError('Illegal invocation')
      assert.equal(options.suggestedName, handle.name)
      return handle
    },
  })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'showSaveFilePicker')
  })
  const destination = await chooseDestination(handle.name, 123)
  assert.equal(destination.temporary, false)
  assert.equal(destination.filename, handle.name)
})

test('foreign picker cancellation stays a cancellation and only permission denial suggests site permissions', async () => {
  const fail = (error) =>
    chooseDestination('test.mp4', 123, () => Promise.reject(error))
  await assert.rejects(
    fail({ name: 'AbortError' }),
    (error) => error instanceof DOMException && error.name === 'AbortError',
  )
  await assert.rejects(
    fail(new DOMException('Denied', 'NotAllowedError')),
    /site permissions/,
  )
  await assert.rejects(
    fail(new TypeError('Illegal invocation')),
    (error) =>
      error.code === 'file-write' && !error.message.includes('permissions'),
  )
})

test('a pause during the final segment holds the file open until resume', async () => {
  const finishing = deferred()
  const started = deferred()
  let closes = 0
  const manager = managerWith({
    chooseDestination: async (filename) => ({
      filename,
      temporary: false,
      open: async () => ({
        close: async () => {
          closes++
        },
      }),
    }),
    downloadMediaPlan: async () => {
      started.resolve()
      await finishing.promise
    },
  })
  const id = await ready(manager)
  manager.requestDownload(id)
  await started.promise
  manager.togglePause(id)
  finishing.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(closes, 0)
  assert.equal(job(manager, id).status, 'active')
  manager.togglePause(id)
  await waitFor(() => job(manager, id).status === 'completed', 'finalization')
  assert.equal(closes, 1)
})

test('rejects a file reserved by an active or queued job, allowing the same filename elsewhere', async () => {
  const started = deferred()
  const gate = deferred()
  const writes = []
  const picks = ['first', 'second', 'first', 'second', 'third']
  const manager = managerWith({
    chooseDestination: (name) =>
      chooseDestination(name, 0, async () => {
        const path = picks.shift()
        return {
          name: 'video.mp4',
          path,
          isSameEntry: async (other) => other.path === path,
          createWritable: async () => ({
            async write() {
              writes.push(path)
            },
            async close() {},
          }),
        }
      }),
    downloadMediaPlan: async (_plan, sink) => {
      started.resolve()
      await gate.promise
      await sink.write(Uint8Array.of(1))
    },
  })
  const first = await ready(manager, 'a')
  const next = await ready(manager, 'b')
  const third = await ready(manager, 'c')
  manager.requestDownload(first)
  await started.promise
  manager.requestDownload(next)
  manager.requestDownload(third)
  await waitFor(
    () => job(manager, third).status !== 'choosing',
    'first conflict',
  )
  assert.equal(job(manager, next).status, 'queued')
  assert.equal(job(manager, third).status, 'ready')
  assert.match(job(manager, third).error.message, /another download/i)
  manager.requestDownload(third)
  await waitFor(
    () => job(manager, third).status !== 'choosing',
    'queued conflict',
  )
  assert.equal(job(manager, third).status, 'ready')
  manager.requestDownload(third)
  await waitFor(
    () => job(manager, third).status === 'queued',
    'new destination',
  )
  gate.resolve()
  await waitFor(
    () => job(manager, third).status === 'completed',
    'queued files',
    100,
  )
  assert.deepEqual(writes, ['first', 'second', 'third'])
})

test('requests exclusive access and recognizes file errors from another realm', async () => {
  let mode
  const open = (name) =>
    createDiskSink(
      {
        createWritable: async (options) => {
          mode = options?.mode
          return Promise.reject({ name })
        },
      },
      'video.mp4',
    )
  await assert.rejects(open('NoModificationAllowedError'), /in use/)
  assert.equal(mode, 'exclusive')
  await assert.rejects(open('QuotaExceededError'), /storage is full/)
})

test('snaps suggested timestamps to the saved segment range until a filename is edited', async () => {
  const manager = managerWith()
  const id = await ready(manager)
  const initial = job(manager, id).filename
  manager.updateVod(id, { from: '11', to: '19' })
  assert.equal(
    job(manager, id).filename,
    'sample - Example [0-00-10_0-00-20].mp4',
  )
  manager.updateVod(id, { from: '', to: '' })
  assert.equal(job(manager, id).filename, initial)
  manager.updateBasename(id, 'Custom')
  manager.updateVod(id, { from: '11', to: '19' })
  assert.equal(job(manager, id).filename, 'Custom.mp4')
})
