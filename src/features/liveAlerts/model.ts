import { normalizeChannelSlug } from '../viewerCounts/model/slug.ts'

export const MAX_CHANNELS = 20
export const CHECK_INTERVAL = 90_000

export function channelName(value: string) {
  const slug = normalizeChannelSlug(value.trim().replace(/^@/, ''))
  return slug && slug.length <= 64 ? slug : undefined
}

export function selectedChannels(value: unknown): string[] {
  if (typeof value !== 'string') return []
  const channels = new Set<string>()
  for (const part of value.slice(0, 2048).split(',')) {
    const slug = channelName(part)
    if (slug) channels.add(slug)
    if (channels.size === MAX_CHANNELS) break
  }
  return [...channels]
}

// Zero means explicitly offline. An absent or malformed response is unknown.
export function streamId(payload: unknown, slug: string) {
  if (
    !payload ||
    typeof payload !== 'object' ||
    !('slug' in payload) ||
    normalizeChannelSlug(payload.slug) !== slug ||
    !('livestream' in payload)
  )
    return
  const live = payload.livestream
  if (live === null) return 0
  if (!live || typeof live !== 'object') return
  if ('is_live' in live) {
    if (live.is_live === false || live.is_live === 0) return 0
    if (live.is_live !== true && live.is_live !== 1) return
  }
  if (
    'id' in live &&
    typeof live.id === 'number' &&
    Number.isSafeInteger(live.id) &&
    live.id > 0
  )
    return live.id
}

type State = { checked: number; id?: number; observed?: number }
function readState(raw: string, channels: string[], now: number) {
  const states = new Map<string, State>()
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return states
  }
  if (!data || typeof data !== 'object') return states
  for (const slug of channels) {
    const state: unknown = Reflect.get(data, slug)
    if (!state || typeof state !== 'object' || !('checked' in state)) continue
    const { checked } = state
    const id = 'id' in state ? state.id : undefined
    const observed = 'observed' in state ? state.observed : checked
    if (
      typeof checked === 'number' &&
      checked <= now &&
      now - checked < 10 * 60_000
    ) {
      if (
        typeof observed === 'number' &&
        observed <= checked &&
        now - observed < 10 * 60_000 &&
        typeof id === 'number' &&
        Number.isSafeInteger(id) &&
        id >= 0
      )
        states.set(slug, { checked, id, observed })
      else if (id === undefined) states.set(slug, { checked })
    }
  }
  return states
}

export async function checkChannels(
  channels: string[],
  raw: string,
  now: number,
  lookup: (slug: string) => Promise<number | undefined | null>,
) {
  const states = readState(raw, channels, now)
  const alerts: string[] = []
  // Check the oldest entries first so a slow endpoint cannot starve later channels.
  const due = [...channels].sort(
    (a, b) => (states.get(a)?.checked ?? -1) - (states.get(b)?.checked ?? -1),
  )
  for (const channel of due) {
    const prev = states.get(channel)
    if (prev && now - prev.checked < CHECK_INTERVAL) continue
    const id = await lookup(channel)
    if (id === null) break // Budget exhausted; leave unvisited channels first in line.
    if (id === undefined) {
      // Share failed attempts too, without treating a failure as an offline baseline.
      states.set(channel, { ...prev, checked: now })
      continue
    }
    if (prev?.id !== undefined && id && prev.id !== id) alerts.push(channel)
    // KICK can briefly return null for a stream that is still running.
    // Keep the last announced stream ID across those offline responses.
    states.set(channel, {
      checked: now,
      observed: now,
      id: id || prev?.id || 0,
    })
  }
  return { alerts, state: JSON.stringify(Object.fromEntries(states)) }
}
