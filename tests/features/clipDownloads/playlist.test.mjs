import assert from 'node:assert/strict'
import test from 'node:test'

import { ClipDownloadError } from '../../../src/features/clipDownloads/errors.ts'
import { MAX_INPUT_BYTES } from '../../../src/features/clipDownloads/media/mediaTypes.ts'
import {
  parseKickMediaPlaylist,
  selectKickVariant,
} from '../../../src/features/clipDownloads/media/playlist.ts'

const PLAYLIST_URL = 'https://clips.kick.com/clips/42/clip_test/playlist.m3u8'
const ALLOW_KICK_MEDIA = (url) => url.hostname === 'clips.kick.com'

test('parses the observed explicit byte-range playlist shape', () => {
  const plan = parseKickMediaPlaylist(
    [
      '#EXTM3U',
      '#EXT-X-VERSION:4',
      '#EXT-X-TARGETDURATION:2',
      '#EXT-X-BYTERANGE:705940@2805148',
      '#EXTINF:2.000,',
      '1576.ts',
      '#EXT-X-BYTERANGE:705564@0',
      '#EXTINF:2.000,',
      '1577.ts',
      '#EXT-X-BYTERANGE:705564@705564',
      '#EXTINF:2.000,',
      '1577.ts',
      '#EXT-X-ENDLIST',
    ].join('\n'),
    {
      isAllowedMediaUrl: ALLOW_KICK_MEDIA,
      playlistUrl: PLAYLIST_URL,
    },
  )

  assert.equal(plan.kind, 'hls-ts')
  assert.equal(plan.segments.length, 3)
  assert.equal(plan.uniqueSourceObjectCount, 2)
  assert.equal(plan.sourceBytes, 2_117_068)
  assert.equal(plan.duration, 6)
  assert.deepEqual(plan.segments[0], {
    duration: 2,
    index: 0,
    length: 705_940,
    offset: 2_805_148,
    url: 'https://clips.kick.com/clips/42/clip_test/1576.ts',
  })
})

test('rejects unsafe and unsupported playlist layouts', () => {
  const invalidPlaylists = [
    [
      '#EXTM3U',
      '#EXT-X-KEY:METHOD=AES-128,URI="key"',
      '#EXTINF:2,',
      '1.ts',
      '#EXT-X-ENDLIST',
    ],
    ['#EXTM3U', '#EXT-X-BYTERANGE:100', '#EXTINF:2,', '1.ts', '#EXT-X-ENDLIST'],
    [
      '#EXTM3U',
      '#EXT-X-BYTERANGE:100@0',
      '#EXTINF:2,',
      '1.ts',
      '#EXT-X-BYTERANGE:100@50',
      '#EXTINF:2,',
      '1.ts',
      '#EXT-X-ENDLIST',
    ],
    [
      '#EXTM3U',
      `#EXT-X-BYTERANGE:${MAX_INPUT_BYTES + 1}@0`,
      '#EXTINF:2,',
      '1.ts',
      '#EXT-X-ENDLIST',
    ],
    ['#EXTM3U', '#EXTINF:2,', 'https://example.com/1.ts', '#EXT-X-ENDLIST'],
    ['#EXTM3U', '#EXTINF:2,', '1.ts'],
    ['#EXTM3U', '#EXTM3U', '#EXTINF:2,', '1.ts', '#EXT-X-ENDLIST'],
    ['#EXTM3U', '#EXTINF:0x10,', '1.ts', '#EXT-X-ENDLIST'],
    ['#EXTM3U', '#EXT-X-ENDLIST', '#EXTINF:2,', '1.ts'],
    [
      '#EXTM3U',
      '#EXT-X-BYTERANGE:4@0',
      '#EXT-X-BYTERANGE:5@0',
      '#EXTINF:2,',
      '1.ts',
      '#EXT-X-ENDLIST',
    ],
    [
      '#EXTM3U',
      '#EXT-X-BYTERANGE:2@9007199254740991',
      '#EXTINF:2,',
      '1.ts',
      '#EXT-X-ENDLIST',
    ],
  ]

  for (const lines of invalidPlaylists) {
    assert.throws(
      () =>
        parseKickMediaPlaylist(lines.join('\n'), {
          isAllowedMediaUrl: ALLOW_KICK_MEDIA,
          playlistUrl: PLAYLIST_URL,
        }),
      (error) =>
        error instanceof ClipDownloadError &&
        error.code === 'unsupported-media',
    )
  }
})

function variant(...lines) {
  return selectKickVariant(['#EXTM3U', ...lines].join('\r\n'), {
    isAllowedMediaUrl: ALLOW_KICK_MEDIA,
    playlistUrl: PLAYLIST_URL,
  })
}

test('selects the highest-bandwidth muxed H.264/AAC variant without downloading subtitles', () => {
  assert.equal(
    variant(
      '#EXT-X-VERSION:4',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,LANGUAGE="en",URI="en.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=9000000,CODECS="hvc1.1,mp4a.40.2"',
      'hevc.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=8000000,AUDIO="stereo"',
      'split.m3u8',
      '#EXT-X-STREAM-INF:RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",BANDWIDTH=6286005,SUBTITLES="cc"',
      'hd/playlist.m3u8?test=1',
      '#EXT-X-STREAM-INF:BANDWIDTH=3000000',
      'sd.m3u8',
    ),
    'https://clips.kick.com/clips/42/clip_test/hd/playlist.m3u8?test=1',
  )
})

test('rejects malformed, encrypted, external and unsupported master playlists', () => {
  const stream = '#EXT-X-STREAM-INF:BANDWIDTH=700000'
  for (const lines of [
    [stream],
    [stream, 'https://example.com/clip.m3u8'],
    ['#EXT-X-SESSION-KEY:METHOD=AES-128', stream, 'clip.m3u8'],
    ['#EXT-X-STREAM-INF:BANDWIDTH=NaN', 'clip.m3u8'],
    [`${stream},CODECS="mp4a.40.2"`, 'audio.m3u8'],
    [stream, '#EXTINF:2,', '1.ts'],
  ]) {
    assert.throws(() => variant(...lines), { code: 'unsupported-media' })
  }
})
