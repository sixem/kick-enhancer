import assert from 'node:assert/strict'
import test from 'node:test'

import { downloadMediaPlan } from '../../../src/features/clipDownloads/media/mediaPipeline.ts'
import {
  concatBytes,
  pesPacket,
  rangeResponse,
} from './_support/mediaFixtures.mjs'

const delta = pesPacket(0xe0, false, 0x41)
const key = pesPacket(0xe0, true, 0x67)

function runDownload(parts, events) {
  const segments = parts.map((bytes, index) => ({
    index,
    url: 'https://clips.kick.com/part.ts',
    length: bytes.length,
    offset: index * 1000,
  }))
  const worker = {
    push: async (bytes) => events.push(bytes.length),
    flush: async () => {
      events.push('flush')
      return { data: Uint8Array.of(1) }
    },
    terminate: () => events.push('stop'),
  }
  return downloadMediaPlan(
    { kind: 'hls-ts', segments },
    { write: async () => events.push('write') },
    new AbortController().signal,
    {
      createWorker: () => worker,
      fetchImplementation: async (url, { headers }) => {
        const segment = segments.find(
          (s) =>
            headers.Range === `bytes=${s.offset}-${s.offset + s.length - 1}`,
        )
        return rangeResponse(parts[segment.index], url, segment.offset, 10000)
      },
      onProgress: ({ completedSegments, writtenBytes, phase }) => {
        if (phase === 'fetching' && completedSegments === parts.length)
          events.push([completedSegments, writtenBytes])
      },
    },
  )
}

test('keeps a leading partial GOP and dependent ranges with the first keyframe', async () => {
  const events = []
  await runDownload([delta, key, delta, key], events)
  assert.deepEqual(events, [
    188,
    188,
    188,
    'flush',
    'write',
    188,
    'flush',
    'write',
    [4, 752],
    'stop',
  ])
})

test('does not duplicate previous pictures when a keyframe occurs inside a range', async () => {
  const events = []
  await runDownload([key, concatBytes(delta, key), delta], events)
  assert.deepEqual(events, [188, 376, 188, 'flush', 'write', [3, 752], 'stop'])
})

test('never writes a fragment when a clip has no keyframe', async () => {
  const events = []
  await assert.rejects(runDownload([delta, delta], events), {
    code: 'unsupported-media',
  })
  assert.deepEqual(events, [188, 188, 'stop'])
})
