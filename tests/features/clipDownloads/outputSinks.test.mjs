import assert from 'node:assert/strict'
import test from 'node:test'

import { createBlobSink } from '../../../src/features/clipDownloads/manager/outputSinks.ts'

test('assembles an MP4 from immutable chunks and hands it to the browser once', async () => {
  let calls = 0
  let triggered
  const blobSink = createBlobSink('fallback.mp4', (blob, filename) => {
    calls += 1
    triggered = { blob, filename }
  })
  const firstBlobBytes = Uint8Array.of(1, 2, 3, 4, 5)
  await blobSink.write(firstBlobBytes)
  firstBlobBytes.fill(0)
  await blobSink.write(Uint8Array.of(6, 7, 8, 9, 10, 11, 12))
  await blobSink.close()
  await blobSink.close()
  assert.equal(calls, 1)
  assert.equal(triggered.filename, 'fallback.mp4')
  assert.equal(triggered.blob.size, 12)
  assert.equal(triggered.blob.type, 'video/mp4')
  assert.deepEqual(
    [...new Uint8Array(await triggered.blob.arrayBuffer())],
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  )
  await assert.rejects(blobSink.write(new Uint8Array(1)), /already ended/i)
})

test('aborted or empty clips never produce a file', async () => {
  const sink = createBlobSink('aborted.mp4', () =>
    assert.fail('unexpected download'),
  )
  await sink.write(Uint8Array.of(4, 5))
  await sink.abort()
  await sink.close()
  const empty = createBlobSink('empty.mp4', () =>
    assert.fail('unexpected download'),
  )
  await empty.write(new Uint8Array())
  await assert.rejects(empty.close(), /no video data/i)
})

test('reports a failed browser handoff', async () => {
  const sink = createBlobSink('clip.mp4', () => {
    throw new Error('blocked')
  })
  await sink.write(Uint8Array.of(1))
  await assert.rejects(sink.close(), /download permissions/i)
})
