import {
  SIDEBAR_SELECTOR,
  FOLLOWING_LINK_SELECTOR,
} from '../../dom/kickSelectors.ts'
import { FOLLOWED_STREAMS_SELECTOR } from '../shared/following.ts'
import {
  getChannelSlugFromPath,
  normalizeChannelSlug,
} from '../viewerCounts/model/slug.ts'

export const SIDEBAR_GAMBLING_ATTRIBUTE = 'data-kick-enhancer-gambling-stream'

const GAMBLING_CATEGORY_NAME = 'Slots & Casino'

export class FollowedGamblingChannels {
  readonly #channelSlugsByPage = new Map<string, ReadonlySet<string>>()

  update(payload: unknown, pageKey = '') {
    if (!isRecord(payload) || !Array.isArray(payload.channels)) {
      return false
    }

    const previousChannelSlugs = this.#getChannelSlugs()
    const pageChannelSlugs = new Set<string>()
    const seenChannelSlugs = new Set<string>()

    for (const value of payload.channels) {
      if (!isRecord(value)) {
        continue
      }

      const channelSlug = normalizeChannelSlug(value.channel_slug)
      const isLive = readBoolean(value.is_live)

      if (!channelSlug || isLive === undefined) {
        continue
      }

      seenChannelSlugs.add(channelSlug)
      const gambling = value.category_slug
        ? value.category_slug === 'slots'
        : value.category_name === GAMBLING_CATEGORY_NAME

      if (isLive && gambling) {
        pageChannelSlugs.add(channelSlug)
      }
    }

    for (const [existingPageKey, existingPageSlugs] of this
      .#channelSlugsByPage) {
      if (existingPageKey === pageKey) {
        continue
      }

      const remainingSlugs = new Set(
        [...existingPageSlugs].filter(
          (channelSlug) => !seenChannelSlugs.has(channelSlug),
        ),
      )

      if (remainingSlugs.size === existingPageSlugs.size) {
        continue
      }

      if (remainingSlugs.size > 0) {
        this.#channelSlugsByPage.set(existingPageKey, remainingSlugs)
      } else {
        this.#channelSlugsByPage.delete(existingPageKey)
      }
    }

    if (pageChannelSlugs.size > 0) {
      this.#channelSlugsByPage.set(pageKey, pageChannelSlugs)
    } else {
      this.#channelSlugsByPage.delete(pageKey)
    }

    const channelSlugs = this.#getChannelSlugs()
    return !setsEqual(previousChannelSlugs, channelSlugs)
  }

  has(channelSlug: string) {
    for (const channelSlugs of this.#channelSlugsByPage.values()) {
      if (channelSlugs.has(channelSlug)) {
        return true
      }
    }

    return false
  }

  #getChannelSlugs() {
    const channelSlugs = new Set<string>()

    for (const pageChannelSlugs of this.#channelSlugsByPage.values()) {
      for (const channelSlug of pageChannelSlugs) {
        channelSlugs.add(channelSlug)
      }
    }

    return channelSlugs
  }
}

export function reconcileGamblingSidebarRows(
  document: Document,
  hidden: boolean,
  capturedChannels: FollowedGamblingChannels,
) {
  // KICK can reuse a previously hidden row for a different sidebar section.
  const stale = new Set(
    document.querySelectorAll(
      `${SIDEBAR_SELECTOR} [${SIDEBAR_GAMBLING_ATTRIBUTE}]`,
    ),
  )
  if (hidden) {
    const domChannelStates = getDomGamblingChannelStates(document)
    for (const link of document.querySelectorAll<HTMLAnchorElement>(
      `${SIDEBAR_SELECTOR} ${FOLLOWING_LINK_SELECTOR}`,
    )) {
      // The sidebar can go offline before the feed or Following grid updates.
      if (link.querySelector('[data-scope="avatar"][data-variant="default"]'))
        continue
      const slug = getChannelSlug(link)
      if (!slug) continue
      const gambling =
        domChannelStates.get(slug) ??
        (capturedChannels.has(slug) ||
          [...link.querySelectorAll('span')].some(
            (span) => span.textContent?.trim() === GAMBLING_CATEGORY_NAME,
          ))
      if (gambling) {
        const row = link.closest('button') ?? link
        row.toggleAttribute(SIDEBAR_GAMBLING_ATTRIBUTE, true)
        stale.delete(row)
      }
    }
  }

  for (const row of stale) row.removeAttribute(SIDEBAR_GAMBLING_ATTRIBUTE)
}

function getDomGamblingChannelStates(document: Document) {
  const channelStates = new Map<string, boolean>()

  for (const card of document.querySelectorAll<HTMLElement>(
    `:is(${FOLLOWED_STREAMS_SELECTOR}) [data-testid="livestream-results-card"]`,
  )) {
    const channelLink = card.querySelector<HTMLAnchorElement>(
      'a[data-testid="media-card-thumbnail"]',
    )
    const channelSlug = channelLink && getChannelSlug(channelLink)

    const category = card.querySelector('a[href^="/category/"]')
    if (channelSlug && category) {
      channelStates.set(
        channelSlug,
        category.getAttribute('href') === '/category/slots',
      )
    }
  }

  return channelStates
}

function getChannelSlug(link: HTMLAnchorElement) {
  try {
    const url = new URL(link.href, link.ownerDocument.location.href)

    if (url.hostname !== 'kick.com' && url.hostname !== 'www.kick.com') {
      return undefined
    }

    return getChannelSlugFromPath(url.pathname)
  } catch {
    return undefined
  }
}

function readBoolean(value: unknown) {
  if (typeof value === 'boolean') {
    return value
  }

  if (value === 0 || value === '0' || value === 'false') {
    return false
  }

  if (value === 1 || value === '1' || value === 'true') {
    return true
  }

  return undefined
}

function setsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  if (left.size !== right.size) {
    return false
  }

  for (const value of left) {
    if (!right.has(value)) {
      return false
    }
  }

  return true
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
