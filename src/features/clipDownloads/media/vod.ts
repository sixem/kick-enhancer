import { ClipDownloadError } from '../errors.ts'
import { getVodFromHref } from '../vodPage.ts'
import type {
  ClipInspection,
  HlsTsPlan,
  VodQuality,
  VodSource,
} from './mediaTypes.ts'
import { readResponseBytes, type FetchImplementation } from './network.ts'
import { parseKickMediaPlaylist, parseKickVariants } from './playlist.ts'
import { hasCompleteTransportPackets } from './tsProbe.ts'

const MAX_PAGE_BYTES = 4 * 1024 * 1024
const MAX_MASTER_BYTES = 128 * 1024
const MAX_MEDIA_PLAYLIST_BYTES = 4 * 1024 * 1024
const MAX_ATTEMPTS = 3

function unsupported(message: string): never {
  throw new ClipDownloadError('unsupported-media', message)
}

function isVodUrl(url: URL) {
  return (
    url.href.length <= 8192 &&
    url.origin === 'https://stream.kick.com' &&
    !url.username &&
    !url.password &&
    !url.hash &&
    /^\/[A-Za-z0-9_/-]+\/media\/hls\//.test(url.pathname)
  )
}

// Read inert metadata only. The current public replay page publishes its
// own master URL, even when KICK's old video API returns 404.
function readMeta(html: string, property: string) {
  for (const [tag] of html.matchAll(/<meta\s[^>]{1,4096}>/gi)) {
    if (/\sproperty="([^"]+)"/i.exec(tag)?.[1] !== property) continue
    return /\scontent="([^"]*)"/i
      .exec(tag)?.[1]
      ?.replaceAll('&quot;', '"')
      .replaceAll('&#x27;', "'")
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&')
  }
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    function cancel() {
      clearTimeout(timer)
      reject(new DOMException('Cancelled', 'AbortError'))
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

// Retry only before handing a complete segment to the worker. Retrying a
// partially muxed segment would duplicate frames and corrupt the file.
async function fetchBytes(
  url: string,
  limit: number,
  signal: AbortSignal,
  request: FetchImplementation,
  buffer?: Uint8Array,
) {
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted()
    const controller = new AbortController()
    const cancel = () => controller.abort()
    const timeout = setTimeout(cancel, 60_000)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const response = await request(url, {
        signal: controller.signal,
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
      })
      if (response.status !== 200 || response.url !== url) {
        await response.body?.cancel()
        if (
          response.status === 408 ||
          response.status === 429 ||
          response.status >= 500
        )
          throw new Error()
        throw new ClipDownloadError(
          'inspection-blocked',
          'KICK could not serve this VOD. Check that the replay is public and available.',
        )
      }
      // Compressed text has a different decoded size. TS is served uncompressed.
      const length = Number(response.headers.get('content-length'))
      if (buffer && length > limit) {
        await response.body?.cancel()
        unsupported('A segment is too large. Try a lower VOD quality.')
      }
      const bytes = await readResponseBytes(
        response,
        limit,
        buffer && Number.isSafeInteger(length) && length > 0
          ? length
          : undefined,
        undefined,
        buffer,
      )
      if (buffer && !hasCompleteTransportPackets(bytes)) throw new Error()
      return bytes
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof ClipDownloadError && error.code !== 'media-request')
        throw error
      if (attempt === MAX_ATTEMPTS)
        throw new ClipDownloadError(
          'media-request',
          'The VOD request failed after three attempts. Check your connection and retry.',
        )
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
    }
    await delay(500 * attempt, signal)
  }
}

async function loadSource(
  page: NonNullable<ReturnType<typeof getVodFromHref>>,
  read: (url: string, limit: number) => Promise<string>,
): Promise<VodSource> {
  const { id } = page
  const html = await read(page.pageUrl, MAX_PAGE_BYTES)
  const canonical = getVodFromHref(readMeta(html, 'og:url') ?? '')
  const video = readMeta(html, 'og:video')
  if (
    !video ||
    canonical?.id !== id ||
    canonical.channel.toLowerCase() !== page.channel.toLowerCase()
  ) {
    unsupported('This VOD is unavailable. Choose a public, finished replay.')
  }
  let master: URL
  try {
    master = new URL(video)
  } catch {
    unsupported('Invalid KICK replay source.')
  }
  if (!isVodUrl(master) || !master.pathname.endsWith('/media/hls/master.m3u8'))
    unsupported('Unsupported KICK replay source.')
  const root = new URL('.', master).pathname
  const variants = parseKickVariants(
    await read(master.href, MAX_MASTER_BYTES),
    {
      playlistUrl: master.href,
      vod: true,
      isAllowedMediaUrl: (url) =>
        isVodUrl(url) &&
        url.pathname.startsWith(root) &&
        /^[\w-]+\/playlist\.m3u8$/.test(url.pathname.slice(root.length)),
    },
  )
  if (!variants.length || variants.length > 32)
    unsupported('This VOD has no supported video qualities.')
  const choices: VodQuality[] = variants.map(({ bandwidth, height, fps }) => ({
    bandwidth,
    label: height
      ? `${height}p${fps && fps > 30 ? Math.round(fps) : ''}`
      : `${Math.round(bandwidth / 1000)} kbps`,
  }))

  return {
    metadata: {
      pageUrl: page.pageUrl,
      channel: page.channel,
      category: 'VOD',
      title:
        readMeta(html, 'og:image:alt')?.trim().slice(0, 300) || 'KICK replay',
      thumbnailUrl: `https://web.kick.com/api/v1/videos/${id}/thumbnail.jpeg`,
    },
    choices,
    playlists: variants.map((variant) => variant.url),
  }
}

export async function inspectVod(
  id: string,
  signal: AbortSignal,
  {
    pageUrl,
    quality,
    preferredQuality,
    source,
    fetchImplementation = fetch,
  }: {
    pageUrl: string
    quality?: string
    preferredQuality?: string
    source?: VodSource
    fetchImplementation?: FetchImplementation
  },
): Promise<ClipInspection> {
  const page = getVodFromHref(pageUrl)
  if (!page || page.id !== id) unsupported('Invalid KICK replay link.')
  const read = async (url: string, limit: number) =>
    new TextDecoder().decode(
      await fetchBytes(url, limit, signal, fetchImplementation),
    )
  const replay =
    source?.metadata.pageUrl === page.pageUrl
      ? source
      : await loadSource(page, read)
  const { choices, playlists, metadata } = replay
  const selected = quality
    ? choices.findIndex((choice) => choice.label === quality)
    : Math.max(
        0,
        choices.findIndex((choice) => choice.label === preferredQuality),
      )
  if (selected < 0)
    unsupported('This VOD quality is unavailable. Open the replay again.')
  const playlistUrl = playlists[selected]
  if (!isVodUrl(new URL(playlistUrl))) unsupported('Invalid replay playlist.')
  const folder = new URL('.', playlistUrl).pathname
  let previous: number | undefined
  const plan = parseKickMediaPlaylist(
    await read(playlistUrl, MAX_MEDIA_PLAYLIST_BYTES),
    {
      vod: true,
      playlistUrl,
      isAllowedMediaUrl: (url) => {
        if (!isVodUrl(url) || !url.pathname.startsWith(folder)) return false
        const match = /^(\d+)\.ts$/.exec(url.pathname.slice(folder.length))
        const number = Number(match?.[1])
        if (!Number.isSafeInteger(number)) return false
        if (previous !== undefined && number !== previous + 1)
          unsupported(
            'This VOD has missing or out-of-order segments. Try a different quality.',
          )
        previous = number
        return true
      },
    },
  )
  return {
    clipId: id,
    metadata,
    plan: { ...plan, vod: { source: replay, selected } },
  }
}

export function fetchVodSegment(
  url: string,
  signal: AbortSignal,
  request: FetchImplementation,
  buffer: Uint8Array,
) {
  const parsed = new URL(url)
  if (!isVodUrl(parsed) || !/\/\d+\.ts$/.test(parsed.pathname))
    unsupported('Invalid VOD segment URL.')
  return fetchBytes(url, buffer.byteLength, signal, request, buffer)
}

function parseTime(text: string, fallback: number) {
  if (!text.trim()) return fallback
  if (!/^(?:\d{1,3}:)?[0-5]?\d:[0-5]\d$|^\d{1,6}$/.test(text.trim())) return NaN
  return text
    .trim()
    .split(':')
    .reduce((total, n) => total * 60 + Number(n), 0)
}

// Take entire overlapping segments so a range always starts at a decodable
// boundary and the audio stays aligned. The UI previews the snapped range.
export function selectVodRange(plan: HlsTsPlan, from: string, to: string) {
  const start = parseTime(from, 0)
  const end = parseTime(to, plan.duration)
  if (!(
    start >= 0 &&
    start < plan.duration &&
    start < end &&
    end <= Math.ceil(plan.duration)
  ))
    return
  let elapsed = 0,
    first = -1,
    last = 0,
    actualStart = 0
  for (const segment of plan.segments) {
    if (elapsed >= end - 0.00001) break
    const next = elapsed + segment.duration
    if (first === -1 && next > start + 0.00001) {
      first = segment.index
      actualStart = elapsed
    }
    last = segment.index + 1
    elapsed = next
  }
  if (first < 0 || last <= first) return
  return {
    first,
    last,
    start: actualStart,
    end: elapsed,
    duration: elapsed - actualStart,
  }
}
