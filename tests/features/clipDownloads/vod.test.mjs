import assert from 'node:assert/strict'
import test from 'node:test'
import { getVodFromHref } from '../../../src/features/clipDownloads/vodPage.ts'
import {
  inspectVod,
  selectVodRange,
  fetchVodSegment,
} from '../../../src/features/clipDownloads/media/vod.ts'
import { downloadMediaPlan } from '../../../src/features/clipDownloads/media/mediaPipeline.ts'
import { vodFragments } from '../../../src/features/clipDownloads/media/tsProbe.ts'
import { formatDuration } from '../../../src/features/clipDownloads/ui/downloadFormatting.ts'
import { deferred } from './_support/downloadManagerFixtures.mjs'
import {
  concatBytes,
  createPatSection,
  createPmtSection,
  createTsPacket,
  pesPacket,
  responseWithUrl,
} from './_support/mediaFixtures.mjs'

const id = '12345678-90ab-cdef-1234-567890abcdef'
const pageUrl = `https://kick.com/test-channel/videos/${id}`
const root = 'https://stream.kick.com/public/ivs/v1/video/media/hls/'
const page = `<meta property="og:url" content="${pageUrl}"/><meta property="og:video" content="${root}master.m3u8"/><meta property="og:image:alt" content="Test &amp; QA"/>`
const master = `#EXTM3U
#EXT-X-SESSION-DATA:DATA-ID="net.live-video.content.id",VALUE="test"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subtitles",URI="subtitles/en/playlist.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=630000,CODECS="avc1.4D401F,mp4a.40.2",RESOLUTION=640x360,FRAME-RATE=30.000
360p30/playlist.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6359438,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=1920x1080,FRAME-RATE=59.940
1080p/playlist.m3u8`
const body = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:10
#ID3-EQUIV-TDTG:2026-01-01T00:00:00
#EXT-X-PLAYLIST-TYPE:EVENT
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-TWITCH-ELAPSED-SECS:0.000
#EXT-X-TWITCH-TOTAL-SECS:29923.401
${Array.from({ length: 2992 }, (_, i) => `#EXTINF:10.000,\n${i}.ts`).join('\n')}
#EXTINF:3.401,
2992.ts
#EXT-X-ENDLIST`

function inspect({
  html = page,
  variants = master,
  playlist = body,
  quality,
  source,
  requests = [],
} = {}) {
  return inspectVod(id, new AbortController().signal, {
    pageUrl,
    quality,
    source,
    fetchImplementation: async (url, options) => {
      requests.push({ url, options })
      const data =
        url === pageUrl
          ? html
          : url === `${root}master.m3u8`
            ? variants
            : playlist
      return responseWithUrl(new Response(data), url)
    },
  })
}

test('recognizes replay pages without retaining query strings, fragments or foreign origins', () => {
  assert.deepEqual(getVodFromHref(`${pageUrl}?t=120#player`), {
    channel: 'test-channel',
    id,
    pageUrl,
  })
  for (const url of [
    pageUrl.replace('kick.com', 'kick.com.example'),
    `${pageUrl}/edit`,
    pageUrl.replace(id, 'clip_abc'),
    pageUrl.replace(id, ''),
    pageUrl.replace('https:', 'http:'),
  ]) {
    assert.equal(getVodFromHref(url), undefined)
  }
})

test('inspects a completed eight-hour IVS replay and fetches only one quality playlist', async () => {
  const requests = []
  const { plan, metadata } = await inspect({ requests })
  assert.equal(plan.segments.length, 2993)
  assert.equal(plan.duration, 29923.401)
  assert.equal(formatDuration(plan.duration), '8:18:43')
  assert.equal(metadata.title, 'Test & QA')
  assert.deepEqual(
    plan.vod.source.choices.map((choice) => choice.label),
    ['1080p60', '360p'],
  )
  assert.equal(plan.segments[2992].url, `${root}1080p/2992.ts`)
  assert.equal(requests.length, 3)
  for (const { options } of requests) {
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
  }
  requests.length = 0
  const { plan: lower } = await inspect({
    quality: '360p',
    source: plan.vod.source,
    requests,
  })
  assert.equal(requests.length, 1)
  assert.equal(lower.playlistUrl, `${root}360p30/playlist.m3u8`)
  await assert.rejects(inspect({ quality: '720p' }), /unavailable/)
})

test('rejects unrelated or untrusted replays, nested sources, encryption and incomplete playlists', async () => {
  for (const invalid of [
    { html: page.replace(id, '00000000-1111-2222-3333-444444444444') },
    { html: page.replace('stream.kick.com', 'stream.kick.com.evil.test') },
    { variants: master.replace('1080p/playlist', '../1080p/playlist') },
    { playlist: body.replace('0.ts', '../other/0.ts') },
    { playlist: body.replace('0.ts', 'https://evil.test/0.ts') },
    { playlist: body.replace('#EXT-X-ENDLIST', '') },
    {
      playlist: body.replace(
        '#EXT-X-ENDLIST',
        '#EXT-X-KEY:METHOD=AES-128\n#EXT-X-ENDLIST',
      ),
    },
    { playlist: body.replace('0.ts', '#EXT-X-DISCONTINUITY\n0.ts') },
  ])
    await assert.rejects(inspect(invalid), { code: 'unsupported-media' })
})

test('selects only overlapping segments, includes the partial last segment and validates times', async () => {
  const { plan } = await inspect()
  assert.deepEqual(selectVodRange(plan, '0:00:11', '0:00:39'), {
    first: 1,
    last: 4,
    start: 10,
    end: 40,
    duration: 30,
  })
  assert.equal(selectVodRange(plan, '1:00', '1:10').last, 7)
  assert.equal(selectVodRange(plan, '', '').last, 2993)
  assert.equal(selectVodRange(plan, '8:18:40', '').first, 2992)
  for (const [from, to] of [
    ['-1', ''],
    ['1:60', ''],
    ['2', '1'],
    ['20', '20'],
    ['', '10:00:00'],
    ['foo', '20'],
  ])
    assert.equal(selectVodRange(plan, from, to), undefined)
})

const header = concatBytes(
  createTsPacket(0, createPatSection()),
  createTsPacket(0x100, createPmtSection([0x1b, 0x0f])),
)
const key = pesPacket(0xe0, true, 0x65)
const audio = pesPacket(0xc0, true, 0x67)
const segment = concatBytes(header, key, audio)

test('splits a long VOD segment on video keyframes, ignoring audio random access flags', () => {
  const bytes = concatBytes(
    segment,
    ...Array(3000).fill(audio),
    key,
    ...Array(400).fill(audio),
  )
  const groups = [...vodFragments(bytes)]
  assert.equal(groups.length, 2)
  assert.equal(groups[0].byteLength, segment.length + 3000 * 188)
  assert.equal(groups[0].buffer, bytes.buffer)
  assert.deepEqual(concatBytes(...groups), bytes)
  assert.throws(
    () => [
      ...vodFragments(concatBytes(header, pesPacket(0xe0, false, 0x41), key)),
    ],
    /keyframe/,
  )
})

test('a failed segment retries before conversion, and a pending write prevents the next fetch', async () => {
  const { plan } = await inspect()
  const calls = []
  const output = []
  const write = deferred(),
    started = deferred()
  let pushes = 0,
    terminated = false
  const transfer = downloadMediaPlan(
    { ...plan, segments: plan.segments.slice(0, 2) },
    {
      write: async (bytes) => {
        output.push(bytes[0])
        started.resolve()
        await write.promise
      },
    },
    new AbortController().signal,
    {
      fetchImplementation: async (url) => {
        calls.push(url)
        const response =
          calls.length === 1
            ? new Response(null, { status: 503 })
            : new Response(segment)
        return responseWithUrl(response, url)
      },
      createWorker: () => ({
        push: async (bytes) => {
          assert.deepEqual(bytes, segment)
          pushes++
        },
        flush: async () => ({ data: Uint8Array.of(pushes) }),
        terminate: () => {
          terminated = true
        },
      }),
    },
  )
  await Promise.race([started.promise, transfer])
  assert.equal(pushes, 1)
  assert.deepEqual(calls, [`${root}1080p/0.ts`, `${root}1080p/0.ts`])
  write.resolve()
  await transfer
  assert.equal(calls[2], `${root}1080p/1.ts`)
  assert.deepEqual(output, [1, 2])
  assert.equal(terminated, true)
})

test('rejects oversized and redirected segments and interrupts retry delays on cancellation', async () => {
  const controller = new AbortController()
  const url = `${root}1080p/1.ts`
  const read = (request) =>
    fetchVodSegment(url, controller.signal, request, new Uint8Array(1024))
  await assert.rejects(
    read(async () =>
      responseWithUrl(
        new Response(segment, { headers: { 'content-length': '2048' } }),
        url,
      ),
    ),
    /too large/,
  )
  await assert.rejects(
    read(async () =>
      responseWithUrl(new Response(segment), 'https://evil.test/1.ts'),
    ),
    /could not serve/,
  )
  const transfer = read(async () =>
    responseWithUrl(new Response(null, { status: 503 }), url),
  )
  setTimeout(() => controller.abort(), 10)
  await assert.rejects(transfer, { name: 'AbortError' })
})

test('rejects missing, repeated and reordered IVS segments before downloading', async () => {
  for (const next of ['5.ts', '3.ts?different', '2.ts']) {
    const playlist = `#EXTM3U\n#EXTINF:10,\n3.ts\n#EXTINF:10,\n${next}\n#EXT-X-ENDLIST`
    await assert.rejects(inspect({ playlist }), { code: 'unsupported-media' })
  }
})

test('packet-aligned corruption is retried before any bytes reach the converter', async () => {
  const url = `${root}360p30/0.ts`
  const broken = segment.slice()
  broken[188 + 1] |= 0x80
  let attempts = 0
  const bytes = await fetchVodSegment(
    url,
    new AbortController().signal,
    async () =>
      responseWithUrl(new Response(++attempts === 1 ? broken : segment), url),
    new Uint8Array(1024),
  )
  assert.equal(attempts, 2)
  assert.deepEqual(bytes, segment)
})
