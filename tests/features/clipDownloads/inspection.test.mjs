import assert from 'node:assert/strict'
import test from 'node:test'

import { inspectClip } from '../../../src/features/clipDownloads/media/inspection.ts'
import {
  concatBytes,
  createBox,
  createPatSection,
  createPmtSection,
  createTsPacket,
  rangeResponse,
} from './_support/mediaFixtures.mjs'

const PLAYLIST_URL = 'https://clips.kick.com/clips/42/clip_test/playlist.m3u8'

test('normalizes API metadata and an observed HLS media plan', async () => {
  const tsProbe = concatBytes(
    createTsPacket(0, createPatSection()),
    createTsPacket(0x100, createPmtSection([0x1b, 0x0f, 0x15])),
    createTsPacket(0x1fff, new Uint8Array()),
  )
  const playlist = [
    '#EXTM3U',
    '#EXT-X-VERSION:4',
    `#EXT-X-BYTERANGE:${tsProbe.byteLength}@0`,
    '#EXTINF:2.000,',
    '1.ts',
    '#EXT-X-ENDLIST',
  ].join('\n')
  const responses = [
    new Response(
      JSON.stringify({
        data: {
          category: { name: 'Just Chatting' },
          channel: { username: 'channel' },
          playback_url: PLAYLIST_URL,
          created_at: '2026-07-29T12:34:56Z',
          creator: { username: 'clipper' },
          duration: 2,
          id: 'clip_test',
          likes: 78,
          title: 'Test clip',
          views_count: 1234,
        },
      }),
      { status: 200 },
    ),
    rangeResponse(
      new TextEncoder().encode(playlist),
      PLAYLIST_URL,
      0,
      new TextEncoder().encode(playlist).byteLength,
    ),
    rangeResponse(
      tsProbe,
      'https://clips.kick.com/clips/42/clip_test/1.ts',
      0,
      tsProbe.byteLength + 1,
    ),
  ]
  const requests = []
  const inspection = await inspectClip(
    'clip_test',
    new AbortController().signal,
    {
      fetchImplementation: async (url, options) => {
        requests.push({ options, url })
        return responses.shift()
      },
      pageUrl: 'https://kick.com/channel/clips/clip_test',
    },
  )

  assert.equal(requests.length, 3)
  assert.equal(requests[0].url, 'https://web.kick.com/api/v1/clips/clip_test')
  assert.equal(requests[0].options.cache, 'no-store')
  assert.equal(inspection.metadata.category, 'Just Chatting')
  assert.equal(inspection.metadata.channel, 'channel')
  assert.equal(inspection.metadata.creator, 'clipper')
  assert.equal(inspection.metadata.duration, 2)
  assert.equal(inspection.metadata.likeCount, 78)
  assert.equal(
    inspection.metadata.publishedAt,
    Date.parse('2026-07-29T12:34:56Z'),
  )
  assert.equal(inspection.metadata.title, 'Test clip')
  assert.equal(inspection.metadata.viewCount, 1234)
  assert.equal(inspection.plan.kind, 'hls-ts')
  assert.equal(inspection.plan.segments.length, 1)
  assert.equal(inspection.plan.sourceBytes, tsProbe.byteLength)
})

test('accepts a bounded compatible direct MP4 response', async () => {
  const mp4 = concatBytes(
    createBox('ftyp', new TextEncoder().encode('isom0000')),
    createBox('moov', concatBytes(createBox('avc1'), createBox('mp4a'))),
    new Uint8Array(24),
  )
  const responses = [
    new Response(
      JSON.stringify({
        data: {
          playback_url: 'https://clips.kick.com/direct.mp4',
          id: 'clip_direct',
        },
      }),
      { status: 200 },
    ),
    rangeResponse(mp4, 'https://clips.kick.com/direct.mp4', 0, mp4.byteLength),
  ]
  const inspection = await inspectClip(
    'clip_direct',
    new AbortController().signal,
    {
      fetchImplementation: async () => responses.shift(),
      pageUrl: 'https://kick.com/channel/clips/clip_direct',
    },
  )

  assert.deepEqual(inspection.plan, {
    kind: 'direct-mp4',
    sourceBytes: mp4.byteLength,
    url: 'https://clips.kick.com/direct.mp4',
  })
})

test('uses the selected media playlist as the base for segment requests', async () => {
  const clip = { id: 'clip_test', playback_url: PLAYLIST_URL }
  const base = new URL('video/', PLAYLIST_URL).href
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6286005\nvideo/main.m3u8'
  const playlist = '#EXTM3U\n#EXTINF:2,\n1.ts\n#EXT-X-ENDLIST'
  const ts = concatBytes(
    createTsPacket(0, createPatSection()),
    createTsPacket(0x100, createPmtSection([0x1b, 0x0f])),
    createTsPacket(0x1fff, new Uint8Array()),
  )
  const seen = []
  const signal = new AbortController().signal
  const inspection = await inspectClip(clip.id, signal, {
    pageUrl: 'https://kick.com/channel/clips/clip_test',
    fetchImplementation: async (url, options) => {
      seen.push(url)
      assert.equal(options.signal, signal)
      if (seen.length === 1) {
        assert.equal(options.credentials, 'omit')
        return Response.json({ data: clip })
      }
      const bytes =
        seen.length === 4
          ? ts
          : new TextEncoder().encode(seen.length === 2 ? master : playlist)
      return rangeResponse(bytes, url, 0, bytes.length)
    },
  })
  assert.deepEqual(seen, [
    'https://web.kick.com/api/v1/clips/clip_test',
    PLAYLIST_URL,
    `${base}main.m3u8`,
    `${base}1.ts`,
  ])
  assert.equal(inspection.plan.playlistUrl, `${base}main.m3u8`)
  assert.equal(inspection.plan.segments[0].url, `${base}1.ts`)
})

test('does not follow a nested master or fetch media for another clip', async () => {
  for (const id of ['clip_test', 'clip_other', undefined]) {
    let requests = 0
    await assert.rejects(
      inspectClip('clip_test', new AbortController().signal, {
        pageUrl: 'https://kick.com/channel/clips/clip_test',
        fetchImplementation: async (url) => {
          requests++
          if (requests === 1)
            return Response.json({ data: { id, playback_url: PLAYLIST_URL } })
          const bytes = new TextEncoder().encode(
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nplaylist.m3u8',
          )
          return rangeResponse(bytes, url, 0, bytes.length)
        },
      }),
      { code: id === 'clip_test' ? 'unsupported-media' : 'clip-unavailable' },
    )
    assert.equal(requests, id === 'clip_test' ? 3 : 1)
  }
})

test('rejects a different clip directory before fetching playback, variants or segments', async () => {
  const other = PLAYLIST_URL.replace('clip_test', 'clip_other')
  for (const [playback, manifest] of [
    [other],
    [
      PLAYLIST_URL,
      '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n../clip_other/main.m3u8',
    ],
    [PLAYLIST_URL, '#EXTM3U\n#EXTINF:2,\n../clip_other/1.ts\n#EXT-X-ENDLIST'],
  ]) {
    let requests = 0
    await assert.rejects(
      inspectClip('clip_test', new AbortController().signal, {
        pageUrl: 'https://kick.com/channel/clips/clip_test',
        fetchImplementation: async (url) => {
          requests++
          if (requests === 1)
            return Response.json({
              data: { id: 'clip_test', playback_url: playback },
            })
          assert.equal(url, PLAYLIST_URL)
          const bytes = new TextEncoder().encode(manifest)
          return rangeResponse(bytes, url, 0, bytes.length)
        },
      }),
      { code: 'unsupported-media' },
    )
    assert.equal(requests, manifest ? 2 : 1)
  }
})
