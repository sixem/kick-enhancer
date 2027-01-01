import { mainVideo } from '../../playerMemory.ts'
import { getVodFromHref, formatTimestamp } from '../vodPage.ts'

export function getPlayhead(
  doc: Document,
  pageUrl: string,
  duration: number,
  field: 'from' | 'to',
) {
  const page = getVodFromHref(doc.location.href)
  if (!page || page.pageUrl !== pageUrl) return
  const video = mainVideo(doc)
  if (
    !video ||
    video.readyState < 1 ||
    !Number.isFinite(video.duration) ||
    Math.abs(video.duration - duration) > 5
  )
    return
  const time = video.currentTime
  if (!Number.isFinite(time) || time < 0 || time > duration + 1) return
  const position = Math.min(time, duration)
  return formatTimestamp(
    field === 'from' ? Math.floor(position) : Math.ceil(position),
  )
}
