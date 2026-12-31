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
