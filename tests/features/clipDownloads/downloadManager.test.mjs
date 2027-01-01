import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createDownloadManager,
  getDownloadProgress,
} from '../../../src/features/clipDownloads/manager/downloadManagerCore.ts'
import { waitFor } from '../../support/waitFor.mjs'
import {
  createManagerDependencies,
  deferred,
  inspectionFor,
  job,
} from './_support/downloadManagerFixtures.mjs'

test('limits inspections to two and reuses a non-terminal clip job', async () => {
  const inspections = []
  const manager = createDownloadManager(
    createManagerDependencies({
      inspectClip: (clipId) => {
        const pending = deferred()
        inspections.push({ clipId, pending })
        return pending.promise
      },
    }),
  )

  const firstId = manager.inspectClip('clip_one', 'https://kick.com/a')
  assert.equal(manager.inspectClip('clip_one', 'https://kick.com/a'), firstId)
  manager.inspectClip('clip_two', 'https://kick.com/b')
  manager.inspectClip('clip_three', 'https://kick.com/c')

  assert.deepEqual(
    inspections.map(({ clipId }) => clipId),
    ['clip_one', 'clip_two'],
  )

  inspections[0].pending.resolve(inspectionFor('clip_one'))
  await waitFor(
    () => inspections.length === 3 && job(manager, firstId)?.status === 'ready',
    'the first inspection to complete and release the queue',
  )
  assert.deepEqual(
    inspections.map(({ clipId }) => clipId),
    ['clip_one', 'clip_two', 'clip_three'],
  )
  assert.equal(
    manager.getSnapshot().jobs.find(({ id }) => id === firstId).status,
    'ready',
  )
  assert.deepEqual(
    {
      category: job(manager, firstId).category,
      creator: job(manager, firstId).creator,
      duration: job(manager, firstId).media.duration,
      likeCount: job(manager, firstId).likeCount,
      publishedAt: job(manager, firstId).publishedAt,
      viewCount: job(manager, firstId).viewCount,
    },
    {
      category: 'Just Chatting',
      creator: 'clipper',
      duration: 12,
      likeCount: 78,
      publishedAt: 1_785_328_496_000,
      viewCount: 1234,
    },
  )
})

test('starts queued clips automatically in order', async () => {
  const downloadRuns = []
  const manager = createDownloadManager(
    createManagerDependencies({
      downloadMediaPlan: async () => {
        const pending = deferred()
        downloadRuns.push(pending)
        await pending.promise
      },
    }),
  )

  const firstId = manager.inspectClip('clip_one', 'https://kick.com/a')
  const secondId = manager.inspectClip('clip_two', 'https://kick.com/b')
  await waitFor(
    () =>
      job(manager, firstId)?.status === 'ready' &&
      job(manager, secondId)?.status === 'ready',
    'both clip inspections to complete',
  )

  manager.requestDownload(firstId)
  manager.requestDownload(secondId)
  assert.equal(job(manager, firstId).status, 'active')
  assert.equal(job(manager, secondId).status, 'queued')

  downloadRuns[0].resolve()
  await waitFor(
    () =>
      job(manager, firstId)?.status === 'completed' &&
      job(manager, secondId)?.status === 'active',
    'the second download to start automatically',
  )
  downloadRuns[1].resolve()
  await waitFor(
    () => job(manager, secondId)?.status === 'completed',
    'the second download to complete',
  )
  assert.equal(job(manager, secondId).status, 'completed')
})

test('retry refreshes expired URLs and starts with the edited filename', async () => {
  let attempt = 0
  const runs = []
  const manager = createDownloadManager(
    createManagerDependencies({
      inspectClip: async (id) => {
        const inspection = inspectionFor(id)
        inspection.plan.url += `?attempt=${++attempt}`
        return inspection
      },
      downloadMediaPlan: async (plan, sink) => {
        runs.push([plan.url, sink.filename])
        if (runs.length === 1) throw new Error('expired')
      },
    }),
  )
  const id = manager.inspectClip('clip_one', 'https://kick.com/a')
  await waitFor(() => job(manager, id).status === 'ready', 'initial inspection')
  manager.updateBasename(id, 'my clip.mp4')
  manager.requestDownload(id)
  await waitFor(
    () => job(manager, id).status === 'failed',
    'first transfer failure',
  )
  manager.retry(id)
  await waitFor(
    () => job(manager, id).status === 'completed',
    'retry completion',
  )
  assert.deepEqual(runs, [
    ['https://clips.kick.com/test.mp4?attempt=1', 'my clip.mp4'],
    ['https://clips.kick.com/test.mp4?attempt=2', 'my clip.mp4'],
  ])
})

test('retrying a failed inspection waits for Download before transferring', async () => {
  let attempt = 0
  const manager = createDownloadManager(
    createManagerDependencies({
      inspectClip: async (id) => {
        if (!attempt++) throw new Error('offline')
        return inspectionFor(id)
      },
      downloadMediaPlan: async () => assert.fail('unexpected download'),
    }),
  )
  const id = manager.inspectClip('clip_one', 'https://kick.com/a')
  await waitFor(
    () => job(manager, id).status === 'failed',
    'inspection failure',
  )
  manager.retry(id)
  await waitFor(() => job(manager, id).status === 'ready', 'inspection retry')
})

test('cancelling queued work preserves the remainder of the queue', async () => {
  const runs = []
  const manager = createDownloadManager(
    createManagerDependencies({
      downloadMediaPlan: async () => {
        const pending = deferred()
        runs.push(pending)
        await pending.promise
      },
    }),
  )
  const ids = ['clip_one', 'clip_two', 'clip_three'].map((clipId) =>
    manager.inspectClip(clipId, `https://kick.com/${clipId}`),
  )
  await waitFor(
    () => ids.every((id) => job(manager, id)?.status === 'ready'),
    'all queued clip inspections to complete',
  )

  for (const id of ids) {
    manager.requestDownload(id)
  }

  manager.cancel(ids[1])
  assert.equal(job(manager, ids[1]).status, 'cancelled')
  assert.equal(job(manager, ids[2]).queuePosition, 1)

  runs[0].resolve()
  await waitFor(
    () => job(manager, ids[2])?.status === 'active',
    'the remaining queued download to start',
  )
  assert.equal(job(manager, ids[2]).status, 'active')
})

test('clears inactive jobs while preserving in-progress work', async () => {
  const runs = []
  const manager = createDownloadManager(
    createManagerDependencies({
      downloadMediaPlan: async () => {
        const pending = deferred()
        runs.push(pending)
        await pending.promise
      },
    }),
  )
  const ids = ['clip_one', 'clip_two', 'clip_three', 'clip_four'].map(
    (clipId) => manager.inspectClip(clipId, `https://kick.com/${clipId}`),
  )
  await waitFor(
    () => ids.every((id) => job(manager, id)?.status === 'ready'),
    'all clip inspections to complete',
  )

  manager.requestDownload(ids[0])
  manager.requestDownload(ids[1])
  manager.cancel(ids[3])
  manager.clearInactive()

  assert.deepEqual(
    manager.getSnapshot().jobs.map(({ id }) => id),
    [ids[0], ids[1]],
  )
  assert.equal(job(manager, ids[0]).status, 'active')
  assert.equal(job(manager, ids[1]).status, 'queued')

  runs[0].resolve()
  await waitFor(
    () => job(manager, ids[1])?.status === 'active',
    'the queued download to become active',
  )
  manager.clearInactive()

  assert.deepEqual(
    manager.getSnapshot().jobs.map(({ id }) => id),
    [ids[1]],
  )
  assert.equal(job(manager, ids[1]).status, 'active')

  runs[1].resolve()
  await waitFor(
    () => job(manager, ids[1])?.status === 'completed',
    'the final download to complete',
  )
})

test('caches published download and activity snapshots', async () => {
  const downloadRun = deferred()
  const manager = createDownloadManager(
    createManagerDependencies({
      downloadMediaPlan: async () => {
        await downloadRun.promise
      },
    }),
  )
  const emptySnapshot = manager.getSnapshot()
  const emptyActivity = manager.getActivitySummary()

  assert.equal(manager.getSnapshot(), emptySnapshot)
  assert.equal(manager.getActivitySummary(), emptyActivity)

  const jobId = manager.inspectClip('clip_one', 'https://kick.com/a')
  const inspectingSnapshot = manager.getSnapshot()
  assert.notEqual(inspectingSnapshot, emptySnapshot)
  assert.equal(manager.getSnapshot(), inspectingSnapshot)
  assert.deepEqual(manager.getActivitySummary(), {
    activeCount: 1,
    attention: false,
    error: false,
    queuedCount: 0,
    visible: true,
  })

  await waitFor(
    () => job(manager, jobId)?.status === 'ready',
    'the clip inspection to publish its ready snapshot',
  )
  const readySnapshot = manager.getSnapshot()
  const readyActivity = manager.getActivitySummary()
  assert.notEqual(readySnapshot, inspectingSnapshot)
  assert.equal(manager.getSnapshot(), readySnapshot)
  assert.deepEqual(readyActivity, {
    activeCount: 0,
    attention: true,
    error: false,
    queuedCount: 0,
    visible: true,
  })

  manager.updateBasename(jobId, 'renamed')
  assert.notEqual(manager.getSnapshot(), readySnapshot)
  assert.equal(manager.getActivitySummary(), readyActivity)
  assert.equal(job(manager, jobId).basename, 'renamed')
  assert.ok(
    ['abortController', 'generation', 'plan', 'progressTimer', 'sink'].every(
      (key) => !(key in job(manager, jobId)),
    ),
  )

  manager.requestDownload(jobId)
  assert.notEqual(manager.getActivitySummary(), readyActivity)
  assert.deepEqual(manager.getActivitySummary(), {
    activeCount: 1,
    progress: { percent: 0, paused: false },
    attention: false,
    error: false,
    queuedCount: 0,
    visible: true,
  })

  downloadRun.resolve()
  await waitFor(
    () => job(manager, jobId)?.status === 'completed',
    'the download to publish its completed snapshot',
  )
  assert.equal(manager.getActivitySummary().progress, undefined)
})

test('progress uses written bytes, then measurable HLS segments, never an estimated file size', () => {
  const job = {
    isVod: false,
    writtenBytes: 29,
    completedSegments: 1,
    media: { kind: 'direct-mp4', sourceBytes: 100, logicalSegmentCount: 1 },
  }
  assert.equal(getDownloadProgress(job).percentage, 29)
  job.media = {
    kind: 'direct-mp4',
    logicalSegmentCount: 1,
    estimatedBytes: 200,
  }
  assert.equal(getDownloadProgress(job).percentage, undefined)
  job.media = { kind: 'hls-ts', logicalSegmentCount: 4 }
  assert.equal(getDownloadProgress(job).percentage, 25)
  job.completedSegments = 4
  assert.equal(getDownloadProgress(job).percentage, 100)
})

test('a late failure cleanup cannot overwrite a successful retry', async () => {
  const cleanup = deferred()
  let aborts = 0
  let attempts = 0
  const manager = createDownloadManager(
    createManagerDependencies({
      createBlobSink: () => ({
        abort() {
          aborts++
          return cleanup.promise
        },
        close: async () => {},
      }),
      downloadMediaPlan: async () => {
        if (++attempts === 1) throw new Error('expired')
      },
    }),
  )
  const id = manager.inspectClip('clip_one', 'https://kick.com/a')
  await waitFor(() => job(manager, id).status === 'ready', 'inspection')
  manager.requestDownload(id)
  await waitFor(() => aborts > 0, 'failure cleanup')
  manager.cancel(id)
  manager.retry(id)
  await waitFor(() => job(manager, id).status === 'completed', 'retry')
  cleanup.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(job(manager, id).status, 'completed')
  assert.equal(aborts, 1)
})

test('a failed sink setup or cleanup releases the media queue', async () => {
  let attempts = 0
  const manager = createDownloadManager(
    createManagerDependencies({
      createBlobSink() {
        if (++attempts === 1) throw new Error('storage unavailable')
        return {
          abort: async () => {
            throw new Error('cleanup failed')
          },
          close: async () => {},
        }
      },
      downloadMediaPlan: async () => {
        if (attempts === 2) throw new Error('transfer failed')
      },
    }),
  )
  const ids = ['a', 'b', 'c'].map((id) =>
    manager.inspectClip(`clip_${id}`, 'https://kick.com/a'),
  )
  await waitFor(
    () => ids.every((id) => job(manager, id).status === 'ready'),
    'inspections',
  )
  for (const id of ids) manager.requestDownload(id)
  await waitFor(
    () => job(manager, ids[2]).status === 'completed',
    'the final queued job',
  )
  assert.deepEqual(
    ids.map((id) => job(manager, id).status),
    ['failed', 'failed', 'completed'],
  )
})
