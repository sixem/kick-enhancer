import { isRecord } from '../../validation.ts'
import { getVodFromHref } from '../clipDownloads/vodPage.ts'
import { mainVideo } from '../playerMemory.ts'

export type Position = {
  id: string
  time: number
  duration: number
  updated: number
}
export const HISTORY_LIMIT = 200
const MIN_PROGRESS = 10

export function canResume(time: number, duration: number) {
  return time >= MIN_PROGRESS && time < duration - 15
}

const lifetime = 90 * 86400000
export function readHistory(raw: string, now = Date.now()): Position[] {
  let entries: unknown
  try {
    entries = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(entries)) return []
  return entries
    .filter(
      (p: unknown): p is Position =>
        isRecord(p) &&
        typeof p.duration === 'number' &&
        typeof p.time === 'number' &&
        typeof p.updated === 'number' &&
        typeof p.id === 'string' &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(p.id) &&
        Number.isFinite(p.time) &&
        Number.isFinite(p.duration) &&
        canResume(p.time, p.duration) &&
        Number.isFinite(p.updated) &&
        p.updated > now - lifetime &&
        p.updated <= now,
    )
    .slice(0, HISTORY_LIMIT)
}

export function trackPlayback(
  doc: Document,
  read: (id: string) => Position | undefined,
  save: (p: Position) => void,
) {
  let current: HTMLVideoElement | null = null
  let id = ''
  let last = 0
  let previous = -1
  function record() {
    if (
      !current ||
      !id ||
      !Number.isFinite(current.duration) ||
      !current.duration ||
      current.seeking
    )
      return
    if (
      !current.isConnected ||
      getVodFromHref(doc.location.href)?.id !== id ||
      mainVideo(doc) !== current
    )
      return
    const time = Math.floor(current.currentTime)
    if (
      !Number.isFinite(time) ||
      (time === previous && !current.ended) ||
      (time < MIN_PROGRESS && !current.ended)
    )
      return
    previous = time
    last = Date.now()
    save({
      id,
      time: current.ended ? current.duration : time,
      duration: current.duration,
      updated: last,
    })
  }
  function bind(event?: Event) {
    if (event && (event.target as Element)?.tagName !== 'VIDEO') return
    const url = new URL(doc.location.href)
    const vod = getVodFromHref(url.href)
    const next = vod && mainVideo(doc)
    if (!vod || !next || !Number.isFinite(next.duration) || next.duration <= 0)
      return
    if (event && event.target !== next) return
    if (next === current && id === vod.id) return
    unbind()
    id = vod.id
    current = next
    last = Date.now()
    previous = -1
    const saved = read(id)
    // Respect timestamp links, native resume and manual seeks.
    if (
      saved &&
      Date.now() - saved.updated < lifetime &&
      Math.abs(saved.duration - next.duration) < 5 &&
      next.currentTime < 3 &&
      !next.seeking &&
      !url.hash &&
      !['t', 'start', 'time'].some((key) => url.searchParams.has(key))
    ) {
      try {
        next.currentTime = saved.time
        previous = Math.floor(saved.time)
      } catch {
        /* a changing source may no longer be seekable */
      }
    }
    next.addEventListener('timeupdate', tick)
    next.addEventListener('pause', record)
    next.addEventListener('ended', record)
    next.addEventListener('emptied', unbind)
  }
  function tick() {
    if (current && !current.paused && Date.now() - last >= 15000) record()
  }
  function unbind() {
    current?.removeEventListener('timeupdate', tick)
    current?.removeEventListener('pause', record)
    current?.removeEventListener('ended', record)
    current?.removeEventListener('emptied', unbind)
    current = null
  }
  const events = ['loadedmetadata', 'durationchange', 'playing']
  for (const name of events) doc.addEventListener(name, bind, true)
  doc.defaultView?.addEventListener('pagehide', record)
  bind()
  return () => {
    unbind()
    for (const name of events) doc.removeEventListener(name, bind, true)
    doc.defaultView?.removeEventListener('pagehide', record)
  }
}
