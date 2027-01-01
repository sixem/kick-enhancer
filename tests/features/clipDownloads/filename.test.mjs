import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createDefaultBasename,
  createMp4Filename,
  sanitizeBasename,
  withRange,
} from '../../../src/features/clipDownloads/manager/filename.ts'

test('generates and sanitizes portable MP4 filenames', () => {
  assert.equal(
    createDefaultBasename({
      channel: 'channel',
      clipId: 'clip_123',
      title: 'A good clip',
    }),
    'channel - A good clip',
  )
  assert.equal(
    sanitizeBasename('  bad<>:"/\\|?*   name... ', 'clip_123'),
    'bad name',
  )
  assert.equal(sanitizeBasename('CON', 'clip_123'), 'CON_')
  assert.equal(createMp4Filename(' ', 'clip_123'), 'clip_123.mp4')
})

test('uses one MP4 extension even when the user enters it', () => {
  assert.equal(createMp4Filename('example.MP4.mp4', 'clip_123'), 'example.mp4')
  assert.equal(createMp4Filename('.mp4', 'clip_123'), 'clip_123.mp4')
})

test('protects reserved device names before the first extension', () => {
  assert.equal(createMp4Filename('CON.video.mp4', 'clip_a'), 'CON_.video.mp4')
  assert.equal(createMp4Filename('LPT1 .take', 'clip_a'), 'LPT1_.take.mp4')
  assert.equal(createMp4Filename('concert', 'clip_a'), 'concert.mp4')
})

test('long Unicode titles fit a 255-byte filename without splitting characters', () => {
  const filename = createMp4Filename(`a${'🎬'.repeat(100)}`, 'clip_a')
  assert.ok(Buffer.byteLength(filename) <= 255)
  assert.match(filename, /^a(?:🎬)+[.]mp4$/u)
})

test('cleans fallback names and skips titles without usable text', () => {
  assert.equal(createMp4Filename('...', 'NUL.log'), 'NUL_.log.mp4')
  assert.equal(createMp4Filename('', '...'), 'kick-clip.mp4')
  assert.equal(
    createDefaultBasename({ title: '...', clipId: 'clip_a' }),
    'clip_a',
  )
})

test('preserves timestamps even when a unicode title reaches the filesystem limit', () => {
  const name = createMp4Filename(
    withRange('🎥'.repeat(100), 3601, 7210),
    'fallback',
  )
  assert.ok(name.endsWith('[1-00-01_2-00-10].mp4'))
  assert.ok(Buffer.byteLength(name) <= 255)
})
