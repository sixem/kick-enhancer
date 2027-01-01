import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createDownloadManager } from '../../../src/features/clipDownloads/manager/downloadManagerCore.ts'
import {
  inspectRecovery,
  listRecoveries,
  discardRecovery,
  withVodRecovery,
  rangeSignature,
} from '../../../src/features/clipDownloads/manager/vodRecovery.ts'
import { downloadMediaPlan } from '../../../src/features/clipDownloads/media/mediaPipeline.ts'
import { formatFetchingStatus } from '../../../src/features/clipDownloads/ui/downloadFormatting.ts'
import {
  createManagerDependencies,
  deferred,
  job,
} from './_support/downloadManagerFixtures.mjs'
import {
  concatBytes,
  createPatSection,
  createPmtSection,
  createTsPacket,
  pesPacket,
  responseWithUrl,
} from './_support/mediaFixtures.mjs'

const id = '12345678-90ab-cdef-1234-567890abcdef'
const pageUrl = `https://kick.com/channel/videos/${id}`
const selection = { quality: '360p', from: '10', to: '40' }
const segment = concatBytes(
  createTsPacket(0, createPatSection()),
  createTsPacket(0x100, createPmtSection([0x1b, 0x0f])),
  pesPacket(0xe0, true, 0x65),
  pesPacket(0xc0, true, 0x67),
)
function planFor(quality = '360p', version = 'v1', query = 'fresh') {
  const path = `https://stream.kick.com/public/${version}/media/hls/${quality}/`
  return {
    kind: 'hls-ts',
    duration: 40,
    uniqueSourceObjectCount: 4,
    playlistUrl: `${path}playlist.m3u8?${query}`,
    vod: {
      source: {
        choices: ['1080p', '360p'].map((label) => ({
          label,
          bandwidth: 1_000_000,
        })),
      },
      selected: quality === '360p' ? 1 : 0,
    },
    segments: [0, 1, 2, 3].map((index) => ({
      index,
      duration: 10,
      url: `${path}${index}.ts?${query}`,
    })),
  }
}

// Mirror the filesystem's atomic close. A failed write must never leave a
// higher segment count or consume the next download's output stream.
function fileSystem(t, quota = 1e9) {
  const locks = new Set()
  const files = new Map()
  const folders = new Map()
  const fs = {
    files,
    async *keys() {
      for (const key of folders.keys()) yield key
      for (const key of files.keys()) yield key
    },
    failWrites: false,
    async getDirectoryHandle(name, { create } = {}) {
      if (create) folders.set(name, fs)
      if (!folders.has(name)) throw new DOMException('Missing', 'NotFoundError')
      return fs
    },
    async getFileHandle(name, { create } = {}) {
      if (!create && !files.has(name))
        throw new DOMException('Missing', 'NotFoundError')
      return {
        getFile: async () => files.get(name),
        createWritable: async () => {
          const parts = []
          return {
            write: async (data) => {
              if (fs.failWrites)
                throw new DOMException('Full', 'QuotaExceededError')
              parts.push(data)
            },
            close: async () => {
              files.set(name, new File(parts, name))
            },
            abort: async () => {},
          }
        },
      }
    },
    async removeEntry(name) {
      assert.equal(name, id)
      folders.delete(name)
      files.clear()
    },
  }
  const restore = []
  function set(obj, key, value) {
    const old = Object.getOwnPropertyDescriptor(obj, key)
    Object.defineProperty(obj, key, { configurable: true, value })
    restore.push(() =>
      old
        ? Object.defineProperty(obj, key, old)
        : Reflect.deleteProperty(obj, key),
    )
  }
  set(navigator, 'storage', {
    estimate: async () => ({ usage: 0, quota }),
    getDirectory: async () => fs,
  })
  set(navigator, 'locks', {
    async request(name, { ifAvailable }, fn) {
      assert.ok(ifAvailable)
      if (locks.has(name)) return fn(null)
      locks.add(name)
      try {
        return await fn({ name })
      } finally {
        locks.delete(name)
      }
    },
  })
  t.after(() => restore.forEach((fn) => fn()))
  return fs
}

async function until(predicate) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return
    await delay(3)
  }
  assert.fail('Download did not reach expected state')
}

async function open({ failAt, version, query, failClose = false } = {}) {
  const calls = [],
    output = []
  let picks = 0
  const manager = createDownloadManager(
    createManagerDependencies({
      inspectVod: async (clipId, signal, { quality, preferredQuality }) => ({
        clipId,
        metadata: { pageUrl, title: 'Example' },
        plan: planFor(quality ?? preferredQuality ?? '1080p', version, query),
      }),
      chooseDestination: async (filename) => {
        picks++
        return {
          filename,
          temporary: false,
          open: async () => ({
            write: async (bytes) => output.push(...bytes),
            abort: async () => {},
            close: async () => {
              if (failClose)
                throw new DOMException('Full', 'QuotaExceededError')
            },
          }),
        }
      },
      downloadMediaPlan: (plan, sink, signal, options) => {
        let count = 0
        return downloadMediaPlan(plan, sink, signal, {
          ...options,
          fetchImplementation: async (url) => {
            const i = Number(/(\d+)\.ts/.exec(url)[1])
            calls.push(i)
            if (i === failAt)
              return responseWithUrl(new Response(null, { status: 404 }), url)
            const data = segment.slice()
            data[data.length - 1] = i
            return responseWithUrl(new Response(data), url)
          },
          createWorker: () => ({
            push: async (bytes) => {
              assert.equal(bytes.at(-1), ++count)
            },
            flush: async () => ({
              initSegment: count === 1 ? Uint8Array.of(0) : undefined,
              data: Uint8Array.of(count),
            }),
            terminate() {},
          }),
        })
      },
    }),
  )
  const jobId = manager.inspectVod(id, pageUrl)
  const state = () => job(manager, jobId)
  const wait = (status) => until(() => state().status === status)
  await wait('ready')
  return {
    manager,
    jobId,
    calls,
    output,
    state,
    wait,
    picks: () => picks,
    start: () => manager.requestDownload(jobId),
  }
}

async function interrupt() {
  const first = await open({ failAt: 3, query: 'secret' })
  first.manager.updateVod(first.jobId, selection)
  await first.wait('ready')
  first.manager.updateBasename(first.jobId, 'private filename')
  first.start()
  await first.wait('failed')
  assert.deepEqual(first.calls, [1, 2, 3])
}

test('a new manager restores the chosen range after a failure, fetches only missing segments, and clears recovery on close', async (t) => {
  const fs = fileSystem(t)
  await interrupt()
  assert.doesNotMatch(
    await fs.files.get('progress.json').text(),
    /secret|https:|private filename/,
  )
  const next = await open()
  assert.equal(next.state().vod.quality, '360p')
  assert.equal(next.state().vod.from, '10')
  assert.equal(next.state().vod.to, '40')
  assert.equal(next.state().vod.recovery.saved.completed, 2)
  assert.equal(next.picks(), 0)
  assert.match(formatFetchingStatus(next.state(), 1000), /Restoring/)
  next.start()
  await next.wait('completed')
  assert.deepEqual(next.calls, [3])
  assert.deepEqual(next.output, [0, 1, 2, 3])
  assert.equal(next.state().fetchedBytes, segment.length)
  assert.equal(next.state().restoredSegments, 2)
  assert.equal(next.picks(), 1)
  assert.equal(fs.files.size, 0)
})

test('a corrupt cached segment is fetched again without duplicating adjacent segments', async (t) => {
  const fs = fileSystem(t)
  await interrupt()
  const bad = new Uint8Array(await fs.files.get('0.ts').arrayBuffer())
  bad[bad.length - 1] ^= 1
  fs.files.set('0.ts', new File([bad], '0.ts'))
  const next = await open()
  next.start()
  await next.wait('completed')
  assert.deepEqual(next.calls, [1, 3])
  assert.deepEqual(next.output, [0, 1, 2, 3])
})

test('refuses changed playlists before choosing a file and supports explicit discard', async (t) => {
  const fs = fileSystem(t)
  await interrupt()
  const next = await open({ version: 'v2' })
  assert.equal(next.state().vod.changed, true)
  next.start()
  assert.equal(next.picks(), 0)
  await next.manager.discardProgress(next.jobId)
  await next.wait('ready')
  assert.equal(next.state().vod.recovery.saved, undefined)
  assert.equal(fs.files.size, 0)
})

test('a second tab cannot clear a running cache, and explicit cancellation releases it', async (t) => {
  const fs = fileSystem(t)
  const controller = new AbortController()
  const gate = deferred(),
    started = deferred()
  const transfer = withVodRecovery(
    pageUrl,
    planFor(),
    selection,
    undefined,
    controller.signal,
    () => assert.fail('available'),
    async (cache) => {
      await cache.save(0, segment)
      started.resolve()
      await gate.promise
      controller.signal.throwIfAborted()
    },
  )
  await started.promise
  assert.equal(await inspectRecovery(pageUrl), undefined)
  assert.deepEqual(await listRecoveries(new AbortController().signal), [])
  assert.ok(fs.files.has('progress.json'))
  controller.abort()
  gate.resolve()
  await assert.rejects(transfer, { name: 'AbortError' })
  assert.equal(fs.files.size, 0)
})

test('storage errors leave a direct download working and do not retry the transfer', async (t) => {
  const fs = fileSystem(t)
  const next = await open()
  next.manager.updateVod(next.jobId, selection)
  await next.wait('ready')
  fs.failWrites = true
  next.start()
  await next.wait('completed')
  assert.deepEqual(next.calls, [1, 2, 3])
  assert.equal(next.state().recoveryUnavailable, true)
  assert.equal(next.picks(), 1)
})

test('expiry and opt-out remove or avoid the site cache', async (t) => {
  const fs = fileSystem(t)
  await interrupt()
  const name = 'progress.json'
  fs.files.set(name, new File([fs.files.get(name)], name, { lastModified: 1 }))
  const next = await open()
  assert.equal(next.state().vod.recovery.saved, undefined)
  next.manager.updateVod(next.jobId, { ...selection, keepProgress: false })
  await next.wait('ready')
  next.start()
  await next.wait('completed')
  assert.equal(fs.files.size, 0)
})

test('the playlist identity ignores query rotation and changes with timing or segment order', async () => {
  const a = planFor()
  const original = await rangeSignature(a)
  assert.equal(await rangeSignature(planFor('360p', 'v1', 'changed')), original)
  a.segments.reverse()
  assert.notEqual(await rangeSignature(a), original)
  a.segments.reverse()
  a.segments[0].duration = 9
  assert.notEqual(await rangeSignature(a), original)
})

test('a valid segment in the wrong slot is fetched again before muxing', async (t) => {
  const fs = fileSystem(t)
  await interrupt()
  fs.files.set('0.ts', new File([fs.files.get('1.ts')], '0.ts'))
  const next = await open()
  next.start()
  await until(() => ['completed', 'failed'].includes(next.state().status))
  assert.equal(next.state().status, 'completed')
  assert.deepEqual(next.calls, [1, 3])
  assert.deepEqual(next.output, [0, 1, 2, 3])
})

test('a failed final save retains all segments and a retry needs no media requests', async (t) => {
  const fs = fileSystem(t)
  const first = await open({ failClose: true })
  first.manager.updateVod(first.jobId, selection)
  await first.wait('ready')
  first.start()
  await first.wait('failed')
  assert.deepEqual(first.calls, [1, 2, 3])
  const next = await open()
  assert.equal(next.state().vod.recovery.saved.completed, 3)
  next.start()
  await next.wait('completed')
  assert.deepEqual(next.calls, [])
  assert.deepEqual(next.output, [0, 1, 2, 3])
  assert.equal(fs.files.size, 0)
})

test('can finish an interrupted download made with the original content-only checksums', async (t) => {
  const fs = fileSystem(t)
  await interrupt()
  const saved = JSON.parse(await fs.files.get('progress.json').text())
  delete saved.integrity
  fs.files.set(
    'progress.json',
    new File([JSON.stringify(saved)], 'progress.json'),
  )
  for (const name of ['0.ts', '1.ts']) {
    const bytes = await fs.files.get(name).slice(32).arrayBuffer()
    fs.files.set(
      name,
      new File([await crypto.subtle.digest('SHA-256', bytes), bytes], name),
    )
  }
  const next = await open()
  next.start()
  await next.wait('completed')
  assert.deepEqual(next.calls, [3])
  assert.deepEqual(next.output, [0, 1, 2, 3])
})

test('lists recovered ranges with their size and expiry, skips stale discard and allows explicit removal', async (t) => {
  const fs = fileSystem(t)
  await interrupt()
  const list = () => listRecoveries(new AbortController().signal)
  const [entry] = await list()
  assert.equal(entry.pageUrl, pageUrl)
  assert.equal(entry.saved.completed, 2)
  assert.equal(entry.saved.total, 3)
  assert.equal(
    entry.bytes,
    [...fs.files.values()].reduce((n, f) => n + f.size, 0),
  )
  assert.equal(
    entry.expiresAt,
    fs.files.get('progress.json').lastModified + 86400000,
  )
  assert.equal(
    await discardRecovery(pageUrl, { ...entry.saved, expiresAt: 1 }),
    false,
  )
  assert.equal(await discardRecovery(pageUrl, entry.saved), true)
  assert.deepEqual(await list(), [])
})

test('legacy recovery size uses file metadata and invalid channels never become links', async (t) => {
  const fs = fileSystem(t)
  await interrupt()
  const data = JSON.parse(await fs.files.get('progress.json').text())
  delete data.segmentBytes
  data.channel = '../wrong'
  fs.files.set(
    'progress.json',
    new File([JSON.stringify(data)], 'progress.json'),
  )
  const [entry] = await listRecoveries(new AbortController().signal)
  assert.equal(entry.pageUrl, undefined)
  assert.equal(
    entry.bytes,
    [...fs.files.values()].reduce((n, f) => n + f.size, 0),
  )
  assert.equal(
    await discardRecovery(`/vod/videos/${entry.id}`, entry.saved),
    true,
  )
})

test('one replay at a time with spare capacity available for clips', async () => {
  const manager = createDownloadManager(
    createManagerDependencies({
      inspectVod: async (clipId) => ({
        clipId,
        metadata: { pageUrl, title: 'Replay' },
        plan: planFor(),
      }),
      chooseDestination: async (filename) => ({
        filename,
        temporary: false,
        open: async () => ({ abort: async () => {}, close: async () => {} }),
      }),
      downloadMediaPlan: (_plan, _sink, signal) =>
        new Promise((resolve) =>
          signal.addEventListener('abort', resolve, { once: true }),
        ),
    }),
  )
  manager.configure(3, false)
  const other = id.replace('1234', '5678')
  const a = manager.inspectVod(id, pageUrl)
  const b = manager.inspectVod(other, pageUrl.replace(id, other))
  const c = manager.inspectClip('clip_one', 'https://kick.com/test')
  await until(() =>
    [a, b, c].every((key) => job(manager, key).status === 'ready'),
  )
  manager.requestDownload(a)
  await until(() => job(manager, a).status === 'active')
  manager.requestDownload(b)
  await until(() => job(manager, b).status === 'queued')
  manager.togglePause(a)
  assert.equal(manager.getActivitySummary().progress.paused, true)
  manager.requestDownload(c)
  assert.equal(manager.getActivitySummary().progress.paused, false)
  assert.equal(job(manager, c).status, 'active')
  assert.equal(job(manager, b).status, 'queued')
  manager.cancel(a)
  assert.equal(job(manager, b).status, 'active')
  manager.cancel(b)
  manager.cancel(c)
})
