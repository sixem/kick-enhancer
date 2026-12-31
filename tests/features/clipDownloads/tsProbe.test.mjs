import assert from 'node:assert/strict'
import test from 'node:test'

import {
  findVideoStart,
  inspectTransportStream,
} from '../../../src/features/clipDownloads/media/tsProbe.ts'
import {
  concatBytes,
  createPatSection,
  createPmtSection,
  createTsPacket,
  pesPacket,
} from './_support/mediaFixtures.mjs'

test('identifies H.264, AAC, and timed ID3 from a bounded TS probe', () => {
  const bytes = concatBytes(
    createTsPacket(0, createPatSection()),
    createTsPacket(0x100, createPmtSection([0x1b, 0x0f, 0x15])),
    createTsPacket(0x1fff, new Uint8Array()),
  )

  assert.deepEqual(inspectTransportStream(bytes), {
    audioCodec: 'aac',
    metadata: true,
    videoCodec: 'h264',
  })

  const unsupported = concatBytes(
    createTsPacket(0, createPatSection()),
    createTsPacket(0x100, createPmtSection([0x24, 0x0f])),
    createTsPacket(0x1fff, new Uint8Array()),
  )
  assert.throws(
    () => inspectTransportStream(unsupported),
    /unsupported transport-stream codecs/i,
  )
})

test('distinguishes independent video ranges from partial groups of pictures', () => {
  const audio = pesPacket(0xc0, true, 0x67)
  const delta = pesPacket(0xe0, false, 0x41)
  const key = pesPacket(0xe0, true, 0x06)
  assert.equal(findVideoStart(concatBytes(audio, delta)), undefined)
  assert.equal(findVideoStart(concatBytes(audio, key)), 'first')
  assert.equal(findVideoStart(concatBytes(delta, key)), 'later')
  assert.equal(findVideoStart(pesPacket(0xe0, false, 0x67)), 'first')
  assert.equal(findVideoStart(pesPacket(0xe0, false, 0x65)), 'first')
  assert.throws(
    () => findVideoStart(key.subarray(1)),
    /incomplete transport packet/,
  )
})
