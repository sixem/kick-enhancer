import test from 'node:test'
import assert from 'node:assert/strict'
import { createDownloadManager } from '../../../src/features/clipDownloads/manager/downloadManagerCore.ts'
import { ClipDownloadError } from '../../../src/features/clipDownloads/errors.ts'
import { waitFor } from '../../support/waitFor.mjs'
import {
  createManagerDependencies,
  deferred,
  inspectionFor,
  job,
} from './_support/downloadManagerFixtures.mjs'

async function enqueue(manager, count = 1) {
  const ids = Array.from({ length: count }, (_, i) =>
    manager.inspectClip(`clip_${i}`, 'https://kick.com/test'),
  )
  await waitFor(
    () => ids.every((id) => job(manager, id).status === 'ready'),
    'inspection',
  )
  for (const id of ids) manager.requestDownload(id)
  return ids
}
test('respects concurrency, queue priority and reducing limits during transfers', async () => {
  const runs = []
  const m = createDownloadManager(
    createManagerDependencies({
      downloadMediaPlan: () => {
        const r = deferred()
        runs.push(r)
        return r.promise
      },
    }),
  )
  m.configure(2, true)
  const ids = await enqueue(m, 4)
  assert.equal(runs.length, 2)
  m.moveQueued(ids[3], -1)
  assert.deepEqual(
    m.getSnapshot().jobs.map((j) => j.id),
    [ids[0], ids[1], ids[3], ids[2]],
  )
  assert.equal(job(m, ids[2]).canMoveDown, false)
  assert.equal(job(m, ids[3]).canMoveDown, true)
  assert.equal(job(m, ids[3]).queuePosition, 1)
  m.configure(1, true)
  runs[0].resolve()
  await waitFor(() => job(m, ids[0]).status === 'completed', 'completion')
  assert.equal(runs.length, 2)
  runs[1].resolve()
  await waitFor(() => job(m, ids[3]).status === 'active', 'priority')
  m.cancel(ids[3])
  assert.equal(job(m, ids[2]).status, 'active')
  m.cancel(ids[2])
})
test('clip retry aborts output, refreshes URLs and supports cancellation during backoff', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let inspections = 0,
    aborts = 0
  const m = createDownloadManager(
    createManagerDependencies({
      inspectClip: async (id) => {
        const value = inspectionFor(id)
        value.plan.url += `?v=${++inspections}`
        return value
      },
      createBlobSink: () => ({
        abort: async () => {
          aborts++
        },
        close: async () => {},
      }),
      downloadMediaPlan: async (plan) => {
        if (!plan.url.endsWith('=2'))
          throw new ClipDownloadError('media-request', 'expired')
      },
    }),
  )
  m.configure(1, true)
  const [id] = await enqueue(m)
  await waitFor(() => job(m, id).retrying === 1, 'backoff')
  assert.equal(aborts, 1)
  t.mock.timers.tick(1000)
  await waitFor(() => job(m, id).status === 'completed', 'retry')
  assert.equal(inspections, 2)
  const [another] = await enqueue(m)
  await waitFor(() => job(m, another).retrying === 1, 'second backoff')
  m.cancel(another)
  t.mock.timers.tick(5000)
  await Promise.resolve()
  assert.equal(inspections, 3)
  assert.equal(job(m, another).status, 'cancelled')
})

test('no automatic retry for a final save failure or when disabled', async () => {
  for (const enabled of [true, false]) {
    let attempts = 0
    const manager = createDownloadManager(
      createManagerDependencies({
        createBlobSink: () => ({
          abort: async () => {},
          close: async () => {
            throw new TypeError('disk')
          },
        }),
        downloadMediaPlan: async () => {
          attempts++
          if (!enabled) throw new TypeError('offline')
        },
      }),
    )
    manager.configure(3, enabled)
    const [id] = await enqueue(manager)
    await waitFor(() => job(manager, id).status === 'failed', 'failure')
    assert.equal(attempts, 1)
  }
})

test('exhausted clip retries release the slot without starting another retry cycle', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let attempts = 0
  const manager = createDownloadManager(
    createManagerDependencies({
      downloadMediaPlan: async () => {
        if (++attempts <= 3)
          throw new ClipDownloadError('media-request', 'offline')
      },
    }),
  )
  manager.configure(1, true)
  const [a, b] = await enqueue(manager, 2)
  for (let i = 1; i <= 2; i++) {
    await waitFor(() => job(manager, a).retrying === i, 'retry delay')
    assert.equal(job(manager, b).status, 'queued')
    t.mock.timers.tick(1000 * i)
  }
  await waitFor(
    () => job(manager, b).status === 'completed',
    'queue release',
    50,
  )
  assert.equal(job(manager, a).status, 'failed')
  assert.equal(job(manager, a).retrying, undefined)
  assert.equal(attempts, 4)
})
