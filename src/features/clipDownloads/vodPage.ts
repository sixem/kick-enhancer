// Match replay pages only. Channel video listings and clip routes are separate.
export function getVodFromHref(href: string) {
  try {
    const url = new URL(href, 'https://kick.com')
    if (url.origin !== 'https://kick.com' || url.username || url.password)
      return
    const match =
      /^\/([a-z0-9_-]{1,64})\/videos\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\/?$/i.exec(
        url.pathname,
      )
    if (!match) return
    const [, channel, id] = match
    return { channel, id, pageUrl: `https://kick.com/${channel}/videos/${id}` }
  } catch {
    return
  }
}

export function formatTimestamp(duration: number) {
  const seconds = Math.round(duration)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`
}

export function parseVodTime(text: string, fallback: number) {
  if (!text.trim()) return fallback
  if (!/^(?:\d{1,3}:)?[0-5]?\d:[0-5]\d$|^\d{1,6}$/.test(text.trim())) return NaN
  return text
    .trim()
    .split(':')
    .reduce((total, n) => total * 60 + Number(n), 0)
}
