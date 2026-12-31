import { ClipDownloadError } from '../errors.ts'
import { MAX_INPUT_BYTES, MAX_SEGMENTS, type HlsTsPlan } from './mediaTypes.ts'

type PlaylistParserOptions = Readonly<{
  vod?: boolean
  isAllowedMediaUrl: (url: URL) => boolean
  playlistUrl: string
}>

const UNSUPPORTED_TAGS = [
  '#EXT-X-BYTERANGE-START',
  '#EXT-X-DISCONTINUITY',
  '#EXT-X-GAP',
  '#EXT-X-I-FRAMES-ONLY',
  '#EXT-X-I-FRAME-STREAM-INF',
  '#EXT-X-KEY',
  '#EXT-X-MAP',
  '#EXT-X-MEDIA:',
  '#EXT-X-PART',
  '#EXT-X-PRELOAD-HINT',
  '#EXT-X-RENDITION-REPORT',
  '#EXT-X-SKIP',
  '#EXT-X-STREAM-INF',
] as const

const ALLOWED_TAG_PREFIXES = [
  '#EXT-X-INDEPENDENT-SEGMENTS',
  '#EXT-X-MEDIA-SEQUENCE:',
  '#EXT-X-PLAYLIST-TYPE:',
  '#EXT-X-PROGRAM-DATE-TIME:',
  '#EXT-X-TARGETDURATION:',
  '#EXT-X-VERSION:',
] as const

// KICK's player can receive a master with subtitle renditions and one or
// more video streams. Only fetch the best self-contained H.264/AAC stream.
export function selectKickVariant(
  text: string,
  options: PlaylistParserOptions,
): string | undefined {
  if (!text.includes('#EXT-X-STREAM-INF:')) return
  return parseKickVariants(text, options)[0].url
}

export function parseKickVariants(
  text: string,
  { isAllowedMediaUrl, playlistUrl, vod }: PlaylistParserOptions,
) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.shift() !== '#EXTM3U') {
    unsupported('Expected an HLS playlist.')
  }

  const variants: {
    url: string
    bandwidth: number
    height?: number
    fps?: number
  }[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (
      line.startsWith('#EXT-X-VERSION:') ||
      line === '#EXT-X-INDEPENDENT-SEGMENTS' ||
      line.startsWith('#EXT-X-MEDIA:') ||
      (vod && line.startsWith('#EXT-X-SESSION-DATA:'))
    )
      continue

    if (!line.startsWith('#EXT-X-STREAM-INF:')) {
      unsupported('Unsupported master playlist layout.')
    }
    const path = lines[++i]
    if (!path || path.startsWith('#')) {
      unsupported('The playlist is missing a stream URL.')
    }

    const attributes = line.slice('#EXT-X-STREAM-INF:'.length)
    const codecs = /(?:^|,)CODECS="([^"]+)"/.exec(attributes)?.[1]
    if (
      /(?:^|,)AUDIO=/.test(attributes) ||
      (codecs && (!/\bavc1\b/i.test(codecs) || !/\bmp4a\b/i.test(codecs)))
    )
      continue

    const bandwidth = Number(
      /(?:^|,)BANDWIDTH=(\d+)(?:,|$)/.exec(attributes)?.[1],
    )
    if (!Number.isSafeInteger(bandwidth) || bandwidth <= 0) {
      unsupported('The stream has an invalid bandwidth.')
    }

    const url = toUrl(path, playlistUrl)
    if (!isAllowedMediaUrl(url)) {
      unsupported('The playlist contains an untrusted stream URL.')
    }
    const height = Number(
      /(?:^|,)RESOLUTION=\d+x(\d{1,5})(?:,|$)/.exec(attributes)?.[1],
    )
    const fps = Number(
      /(?:^|,)FRAME-RATE=(\d{1,3}(?:\.\d+)?)(?:,|$)/.exec(attributes)?.[1],
    )
    variants.push({
      url: url.href,
      bandwidth,
      height: height || undefined,
      fps: fps || undefined,
    })
  }

  if (!variants.length)
    unsupported('No compatible video and audio stream was found.')
  return variants.sort((a, b) => b.bandwidth - a.bandwidth)
}

// Fail closed on HLS layouts the transmuxing pipeline has not been tested to
// interpret safely.
export function parseKickMediaPlaylist(
  text: string,
  {
    isAllowedMediaUrl,
    playlistUrl: playlistUrlValue,
    vod,
  }: PlaylistParserOptions,
): HlsTsPlan {
  const playlistUrl = toUrl(playlistUrlValue)
  const lines = text.split(/\r?\n/)
  const segments = []
  let ended = false
  let pendingDuration: number | undefined
  let pendingRange:
    | Readonly<{
        length: number
        offset: number
      }>
    | undefined

  if (lines.shift()?.trim() !== '#EXTM3U') {
    unsupported('Expected an HLS playlist.')
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()

    if (!line) {
      continue
    }

    if (ended) {
      unsupported('The playlist contains data after its end marker.')
    }

    if (line === '#EXT-X-ENDLIST') {
      ended = true
      continue
    }

    if (line.startsWith('#EXTINF:')) {
      if (pendingDuration !== undefined) {
        unsupported('The playlist contains an incomplete segment.')
      }

      const durationText = line.slice('#EXTINF:'.length).split(',')[0]
      const duration = Number(durationText)

      if (
        !/^\d+(?:\.\d+)?$/.test(durationText) ||
        !Number.isFinite(duration) ||
        (vod && duration > 60) ||
        duration <= 0
      ) {
        unsupported('The playlist contains an invalid segment duration.')
      }

      pendingDuration = duration
      continue
    }

    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      if (vod) unsupported('Byte-range VODs are unsupported.')
      if (pendingRange) {
        unsupported('The segment contains multiple byte ranges.')
      }

      const match = /^#EXT-X-BYTERANGE:(\d+)@(\d+)$/.exec(line)

      if (!match) {
        unsupported('The playlist uses an unsupported implicit byte range.')
      }

      const length = Number(match[1])
      const offset = Number(match[2])

      validateRange(offset, length)

      if (length > MAX_INPUT_BYTES) {
        unsupported('A clip segment exceeds the safe processing limit.')
      }

      pendingRange = {
        length,
        offset,
      }
      continue
    }

    if (line.startsWith('#')) {
      if (
        vod &&
        (line.startsWith('#ID3-EQUIV-TDTG:') ||
          line.startsWith('#EXT-X-TWITCH-ELAPSED-SECS:') ||
          line.startsWith('#EXT-X-TWITCH-TOTAL-SECS:'))
      )
        continue
      if (vod && line === '#EXT-X-DISCONTINUITY')
        unsupported(
          'This replay contains a stream interruption and cannot be saved as one MP4.',
        )
      if (UNSUPPORTED_TAGS.some((tag) => line.startsWith(tag))) {
        unsupported('The video uses an unsupported HLS layout.')
      }

      if (!ALLOWED_TAG_PREFIXES.some((tag) => line.startsWith(tag))) {
        unsupported('The video uses an unsupported HLS tag.')
      }

      continue
    }

    if (pendingDuration === undefined) {
      unsupported('The playlist segment is missing its duration.')
    }

    if (segments.length >= (vod ? 50_000 : MAX_SEGMENTS)) {
      unsupported('The video contains too many media segments.')
    }

    const mediaUrl = toUrl(line, playlistUrl.href)

    if (!isAllowedMediaUrl(mediaUrl)) {
      unsupported('The playlist contains an untrusted media URL.')
    }

    segments.push({
      duration: pendingDuration,
      index: segments.length,
      ...(pendingRange ?? {}),
      url: mediaUrl.href,
    })
    pendingDuration = undefined
    pendingRange = undefined
  }

  if (!ended) {
    unsupported('Only completed video playlists are supported.')
  }

  if (
    segments.length === 0 ||
    pendingDuration !== undefined ||
    pendingRange !== undefined
  ) {
    unsupported('The playlist does not contain complete media segments.')
  }

  validateNonOverlappingRanges(segments)

  const hasExactSize = segments.every((segment) => segment.length !== undefined)
  const sourceBytes = hasExactSize
    ? segments.reduce((total, segment) => {
        const next = total + (segment.length ?? 0)

        if (!Number.isSafeInteger(next)) {
          unsupported('The playlist media size is invalid.')
        }

        return next
      }, 0)
    : undefined

  return {
    duration: segments.reduce((total, segment) => total + segment.duration, 0),
    kind: 'hls-ts',
    playlistUrl: playlistUrl.href,
    segments,
    sourceBytes,
    uniqueSourceObjectCount: new Set(segments.map((segment) => segment.url))
      .size,
  }
}

function validateRange(offset: number, length: number) {
  const inclusiveEnd = offset + (length - 1)

  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length <= 0 ||
    !Number.isSafeInteger(inclusiveEnd)
  ) {
    unsupported('The playlist contains an invalid byte range.')
  }
}

function validateNonOverlappingRanges(
  segments: readonly Readonly<{
    length?: number
    offset?: number
    url: string
  }>[],
) {
  const rangesByUrl = new Map<
    string,
    Array<Readonly<{ end: number; start: number }>>
  >()

  for (const segment of segments) {
    if (segment.length === undefined || segment.offset === undefined) {
      continue
    }

    const ranges = rangesByUrl.get(segment.url) ?? []
    ranges.push({
      end: segment.offset + segment.length - 1,
      start: segment.offset,
    })
    rangesByUrl.set(segment.url, ranges)
  }

  for (const ranges of rangesByUrl.values()) {
    ranges.sort((left, right) => left.start - right.start)

    for (let index = 1; index < ranges.length; index += 1) {
      if (ranges[index].start <= ranges[index - 1].end) {
        unsupported('The playlist contains overlapping byte ranges.')
      }
    }
  }
}

function toUrl(value: string, base?: string) {
  try {
    return new URL(value, base)
  } catch {
    unsupported('The playlist URL is invalid.')
  }
}

function unsupported(message: string): never {
  throw new ClipDownloadError('unsupported-media', message)
}
