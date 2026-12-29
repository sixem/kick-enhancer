import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { CaptionStream } from '../../../src/features/clipDownloads/media/captionSink.js'

const require = createRequire(import.meta.url)
const { Transmuxer } = require('mux.js/cjs/mp4/transmuxer.js')
const m2ts = require('mux.js/cjs/m2ts/m2ts.js')

test('skipping side-channel caption events leaves the encoded MP4 byte-identical', (t) => {
  const input = readFileSync(
    require.resolve('mux.js/test/segments/sintel-captions.ts'),
  )
  function convert() {
    const mux = new Transmuxer({ remux: true })
    const results = []
    mux.on('data', (segment) => results.push(segment))
    mux.push(new Uint8Array(input))
    mux.flush()
    assert.equal(results.length, 1)
    return results[0]
  }

  const original = m2ts.CaptionStream
  const baseline = convert()
  assert.ok(baseline.captions.length > 0)
  t.after(() => {
    m2ts.CaptionStream = original
  })
  m2ts.CaptionStream = CaptionStream
  const optimized = convert()
  assert.equal(optimized.captions.length, 0)
  assert.deepEqual(optimized.initSegment, baseline.initSegment)
  assert.deepEqual(optimized.data, baseline.data)
})
