import { isValidClipId } from '../clipCards.ts'
import { ClipDownloadError } from '../errors.ts'
import { inspectMp4Probe } from './mp4Probe.ts'
import {
  fetchExactRange,
  fetchInitialMediaProbe,
  isAllowedMediaUrl,
  readResponseBytes,
  type FetchImplementation,
} from './network.ts'
import {
  MAX_PLAYLIST_BYTES,
  MAX_PROBE_BYTES,
  type ClipInspection,
  type ClipMetadata,
  type HlsTsPlan,
} from './mediaTypes.ts'
import { parseKickMediaPlaylist, selectKickVariant } from './playlist.ts'
import { inspectTransportStream } from './tsProbe.ts'

const MAX_API_RESPONSE_BYTES = 256 * 1024
const INITIAL_PROBE_BYTES = MAX_PROBE_BYTES / 2
const MAX_METADATA_TEXT_LENGTH = 300

type InspectClipOptions = Readonly<{
  fetchImplementation?: FetchImplementation
  pageUrl?: string
}>

export async function inspectClip(
  clipId: string,
  signal: AbortSignal,
  {
    fetchImplementation = fetch,
    pageUrl = window.location.href,
  }: InspectClipOptions = {},
): Promise<ClipInspection> {
  if (!isValidClipId(clipId)) {
    throw new ClipDownloadError(
      'clip-unavailable',
      'The clip link contains an invalid clip ID.',
    )
  }

  const apiUrl = `https://web.kick.com/api/v1/clips/${encodeURIComponent(clipId)}`
  const response = await fetchImplementation(apiUrl, {
    cache: 'no-store',
    credentials: 'omit',
    headers: {
      Accept: 'application/json',
    },
    signal,
  })

  if (response.status === 404) {
    throw new ClipDownloadError(
      'clip-unavailable',
      'This clip is unavailable or has been deleted.',
    )
  }

  if (!response.ok) {
    throw new ClipDownloadError(
      'inspection-blocked',
      'KICK blocked the clip inspection request. Try again shortly.',
    )
  }

  const responseBytes = await readResponseBytes(
    response,
    MAX_API_RESPONSE_BYTES,
  )
  const payload = parseJson(responseBytes)
  const clip = getRecord(payload.data)
  const clipUrlValue = clip?.playback_url

  if (!clip || typeof clipUrlValue !== 'string') {
    throw new ClipDownloadError(
      'clip-unavailable',
      'KICK returned incomplete clip information.',
    )
  }

  if (clip.id !== clipId) {
    throw new ClipDownloadError(
      'clip-unavailable',
      'KICK returned information for a different clip.',
    )
  }

  const clipUrl = toAllowedMediaUrl(clipUrlValue, clipId)
  const initialProbe = await fetchInitialMediaProbe(
    clipUrl.href,
    INITIAL_PROBE_BYTES,
    signal,
    fetchImplementation,
  )
  const probeText = new TextDecoder().decode(initialProbe.bytes)
  let plan

  if (probeText.startsWith('#EXTM3U')) {
    validatePlaylistSize(initialProbe)
    const variant = selectKickVariant(probeText, {
      isAllowedMediaUrl: (url) => isClipMediaUrl(url, clipId),
      playlistUrl: clipUrl.href,
    })
    let mediaText = probeText
    if (variant) {
      const media = await fetchInitialMediaProbe(
        variant,
        MAX_PLAYLIST_BYTES,
        signal,
        fetchImplementation,
      )
      validatePlaylistSize(media)
      mediaText = new TextDecoder().decode(media.bytes)
    }

    // Resolve one master only. Nested playlists are not media segments.
    plan = parseKickMediaPlaylist(mediaText, {
      isAllowedMediaUrl: (url) => isClipMediaUrl(url, clipId),
      playlistUrl: variant ?? clipUrl.href,
    })
    await validateTransportStreamPlan(plan, signal, fetchImplementation)
  } else {
    try {
      inspectMp4Probe(initialProbe.bytes)
    } catch (initialError) {
      const remainingProbeBytes =
        MAX_PROBE_BYTES - initialProbe.bytes.byteLength

      if (
        remainingProbeBytes <= 0 ||
        initialProbe.totalBytes <= initialProbe.bytes.byteLength
      ) {
        throw initialError
      }

      const suffixStart = Math.max(
        initialProbe.bytes.byteLength,
        initialProbe.totalBytes - remainingProbeBytes,
      )
      const suffixLength = initialProbe.totalBytes - suffixStart
      const suffix = (
        await fetchExactRange(
          clipUrl.href,
          suffixStart,
          suffixLength,
          signal,
          fetchImplementation,
        )
      ).bytes
      inspectMp4Probe(initialProbe.bytes, suffix)
    }

    plan = {
      kind: 'direct-mp4' as const,
      sourceBytes: initialProbe.totalBytes,
      url: clipUrl.href,
    }
  }

  return {
    clipId,
    metadata: normalizeMetadata(clip, pageUrl),
    plan,
  }
}

function validatePlaylistSize(probe: {
  totalBytes: number
  bytes: Uint8Array
}) {
  if (
    probe.totalBytes > MAX_PLAYLIST_BYTES ||
    probe.totalBytes !== probe.bytes.byteLength
  ) {
    throw new ClipDownloadError(
      'unsupported-media',
      'The clip playlist exceeds the safe inspection limit.',
    )
  }
}

async function validateTransportStreamPlan(
  plan: HlsTsPlan,
  signal: AbortSignal,
  fetchImplementation: FetchImplementation,
) {
  const firstSegment = plan.segments[0]

  if (!firstSegment) {
    throw new ClipDownloadError(
      'unsupported-media',
      'The clip playlist does not contain media.',
    )
  }

  const probeLength = Math.min(
    MAX_PROBE_BYTES,
    firstSegment.length ?? MAX_PROBE_BYTES,
  )
  const probeBytes =
    firstSegment.length === undefined
      ? (
          await fetchInitialMediaProbe(
            firstSegment.url,
            probeLength,
            signal,
            fetchImplementation,
          )
        ).bytes
      : (
          await fetchExactRange(
            firstSegment.url,
            firstSegment.offset ?? 0,
            probeLength,
            signal,
            fetchImplementation,
          )
        ).bytes
  inspectTransportStream(probeBytes)
}

function normalizeMetadata(
  clip: Record<string, unknown>,
  pageUrl: string,
): ClipMetadata {
  const category = getRecord(clip.category)
  const channel = getRecord(clip.channel)
  const creator = getRecord(clip.creator) ?? getRecord(clip.user)

  return {
    category: firstSafeString(category?.name, clip.category),
    channel: firstSafeString(channel?.username, channel?.slug, channel?.name),
    creator: firstSafeString(creator?.username, creator?.name),
    duration: safeDuration(clip.duration),
    likeCount: safeCount(clip.likes),
    pageUrl,
    publishedAt: safeTimestamp(clip.created_at),
    thumbnailUrl: safeThumbnailUrl(clip.thumbnail_url ?? clip.thumbnail),
    title: firstSafeString(clip.title),
    viewCount: safeCount(clip.views_count ?? clip.views),
  }
}

function parseJson(bytes: Uint8Array): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes))
    const record = getRecord(value)

    if (record) {
      return record
    }
  } catch {
    // Normalized below.
  }

  throw new ClipDownloadError(
    'clip-unavailable',
    'KICK returned malformed clip information.',
  )
}

function getRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function firstSafeString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value !== 'string') {
      continue
    }

    const normalized = value.replace(/\s+/g, ' ').trim()

    if (normalized) {
      return normalized.slice(0, MAX_METADATA_TEXT_LENGTH)
    }
  }

  return undefined
}

function safeDuration(value: unknown) {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 180
    ? value
    : undefined
}

function safeCount(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined
}

function safeTimestamp(value: unknown) {
  if (typeof value !== 'string') {
    return undefined
  }

  const timestamp = Date.parse(value)

  return Number.isFinite(timestamp) ? timestamp : undefined
}

function safeThumbnailUrl(value: unknown) {
  if (typeof value !== 'string') {
    return undefined
  }

  try {
    const url = new URL(value)

    return url.protocol === 'https:' &&
      (url.hostname === 'kick.com' || url.hostname.endsWith('.kick.com'))
      ? url.href
      : undefined
  } catch {
    return undefined
  }
}

function isClipMediaUrl(url: URL, clipId: string) {
  // Direct files may have no ID. KICK's clip directories identify the owner
  // of a playlist or segment even when the URL is relative to a master.
  const pathId = /^\/clips\/[^/]+\/(clip_[^/]+)\//.exec(url.pathname)?.[1]
  return isAllowedMediaUrl(url) && (!pathId || pathId === clipId)
}

function toAllowedMediaUrl(value: string, clipId: string) {
  let url: URL

  try {
    url = new URL(value)
  } catch {
    throw new ClipDownloadError(
      'unsupported-media',
      'KICK returned an invalid clip media URL.',
    )
  }

  if (!isClipMediaUrl(url, clipId)) {
    throw new ClipDownloadError(
      'unsupported-media',
      'KICK returned an untrusted clip media URL.',
    )
  }

  return url
}
