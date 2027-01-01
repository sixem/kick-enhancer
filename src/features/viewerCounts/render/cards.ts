import { isHiddenByAncestor } from '../../../dom/visibility.ts'
import { FOLLOWED_STREAMS_SELECTOR } from '../../shared/following.ts'
import { getChannelSlugFromHref, getVideoChannelSlug } from '../model/slug.ts'
import { type ViewerCountStore } from '../model/store.ts'
import { formatStreamUptime } from '../model/uptime.ts'
import { type ViewerCountDomOwnership } from './domOwnership.ts'
import {
  CARD_SELECTOR,
  CARD_THUMBNAIL_SELECTOR,
  RENDER_ELEMENT_SELECTOR,
  VIEWER_COUNT_SELECTOR,
} from './selectors.ts'
import { formatViewerCount, isCompactCount } from './shared.ts'
import { type ViewerCountRenderOptions } from './types.ts'

export type CardRenderResult = Readonly<{
  targetSlugs: ReadonlySet<string>
  uptimes: number
  viewerCounts: number
}>

export function renderCardSurfaces(
  store: ViewerCountStore,
  ownership: ViewerCountDomOwnership,
  options: ViewerCountRenderOptions,
): CardRenderResult {
  const targetSlugs = new Set<string>()
  let uptimes = 0
  let viewerCounts = 0

  // Resolve visibility once per route, not once per card. Cached grids
  // should neither receive uptime updates nor add network lookup targets.
  const cachedRoutes = options.optimizeRendering
    ? Array.from(document.querySelectorAll('main')).filter(isHiddenByAncestor)
    : []
  for (const card of document.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
    if (cachedRoutes.some((route) => route.contains(card))) continue
    if (isCardHiddenByEnhancer(card, options)) {
      ownership.removeCount(card, 'card')
      ownership.removeUptime(card, 'card')
      continue
    }

    const thumbnail = card.querySelector<HTMLAnchorElement>(
      CARD_THUMBNAIL_SELECTOR,
    )
    const href = thumbnail?.getAttribute('href')
    const recording = card.dataset.testid === 'vods-card'
    const slug = recording
      ? getVideoChannelSlug(href)
      : getChannelSlugFromHref(href)
    const liveBadge =
      thumbnail && !recording ? findCardLiveBadge(thumbnail) : undefined

    // Redesigned cards put the live indicator and count outside the link.
    const status = card.querySelector(
      '[data-testid="live-status-dot"]',
    )?.parentElement
    const live = liveBadge || status || hasExternalLiveLabel(card)
    if (!thumbnail || !slug || !live) {
      ownership.removeCount(card, 'card')
      ownership.removeUptime(card, 'card')
      continue
    }

    targetSlugs.add(slug)
    const stream = store.get(slug)

    if (options.showStreamUptime) {
      uptimes += renderCardUptime(
        ownership,
        thumbnail,
        liveBadge,
        slug,
        stream?.startedAt,
      )
    } else {
      ownership.removeUptime(thumbnail, 'card')
    }

    // Fallback channel details can omit show_view_count. The card itself
    // determines whether a native count needs filling in, as in the sidebar.
    if (
      !options.showHiddenViewerCounts ||
      isCompactCount(status?.textContent) ||
      hasNativeCardCount(thumbnail) ||
      !stream
    ) {
      ownership.removeCount(card, 'card')
      continue
    }

    const element =
      ownership.findCount(thumbnail, 'card') ?? document.createElement('div')

    const contentChanged = ownership.updateCount(element, {
      className: 'ke-viewer-count-card',
      count: stream.viewerCount,
      slug,
      target: 'card',
    })

    if (contentChanged || !element.querySelector(':scope > span')) {
      const count = document.createElement('span')
      count.textContent = formatViewerCount(stream.viewerCount)
      const suffix = document.createElement('span')
      suffix.className = 'ke-viewer-count-card__suffix'
      suffix.textContent = ' watching'
      element.replaceChildren(count, suffix)
    }

    if (element.parentElement !== thumbnail) {
      thumbnail.append(element)
    }

    viewerCounts += 1
  }

  return {
    targetSlugs,
    uptimes,
    viewerCounts,
  }
}

function renderCardUptime(
  ownership: ViewerCountDomOwnership,
  thumbnail: HTMLAnchorElement,
  liveBadge: HTMLElement | undefined,
  slug: string,
  startedAt: number | undefined,
) {
  if (startedAt === undefined) {
    if (liveBadge) ownership.restoreNativeCardLiveBadge(liveBadge)
    ownership.removeUptime(thumbnail, 'card')
    return 0
  }

  const uptime = formatStreamUptime(startedAt)

  if (!uptime) {
    if (liveBadge) ownership.restoreNativeCardLiveBadge(liveBadge)
    ownership.removeUptime(thumbnail, 'card')
    return 0
  }

  const element =
    ownership.findUptime(thumbnail, 'card') ?? document.createElement('div')

  ownership.updateUptime(element, {
    className: 'ke-stream-uptime-card',
    label: `Live for ${uptime}`,
    slug,
    startedAt,
    target: 'card',
    text: uptime,
  })
  if (liveBadge) ownership.hideNativeCardLiveBadge(liveBadge, slug)

  if (element.parentElement !== thumbnail) {
    thumbnail.append(element)
  }

  return 1
}

function hasNativeCardCount(thumbnail: HTMLElement) {
  for (const element of thumbnail.querySelectorAll<HTMLElement>('[title]')) {
    if (element.closest(VIEWER_COUNT_SELECTOR)) {
      continue
    }

    const title = element.getAttribute('title')
    const parentText = element.parentElement?.textContent ?? ''

    if (isCompactCount(title) && /\bwatching\b/i.test(parentText)) {
      return true
    }
  }

  // Some card variants render the count without a title attribute.
  for (const element of thumbnail.querySelectorAll<HTMLElement>('div, span')) {
    if (
      element.closest(RENDER_ELEMENT_SELECTOR) ||
      element.querySelector(RENDER_ELEMENT_SELECTOR)
    ) {
      continue
    }

    const match = /^(.*?)\s+watching$/i.exec(element.textContent?.trim() ?? '')
    if (match && isCompactCount(match[1])) {
      return true
    }
  }

  return false
}

function hasExternalLiveLabel(card: HTMLElement) {
  // With hidden counts the whole dot/count pair becomes a plain LIVE label.
  for (const label of card.querySelectorAll('[data-nosnippet] > span')) {
    if (label.textContent?.trim().toLowerCase() === 'live') return true
  }
  return false
}

function findCardLiveBadge(thumbnail: HTMLElement) {
  for (const element of thumbnail.querySelectorAll<HTMLElement>('div, span')) {
    if (
      !element.closest(RENDER_ELEMENT_SELECTOR) &&
      element.childElementCount === 0 &&
      element.textContent?.trim().toLowerCase() === 'live'
    ) {
      return element
    }
  }

  return undefined
}

function isCardHiddenByEnhancer(
  card: HTMLElement,
  options: ViewerCountRenderOptions,
) {
  if (
    options.hideGamblingStreams &&
    card.closest(FOLLOWED_STREAMS_SELECTOR) &&
    card.querySelector('a[href="/category/slots"]')
  ) {
    return true
  }

  return Boolean(
    options.hideFollowingRecommendations &&
    card.closest(
      '[data-testid="following"] [data-testid="followed-livestreams"] + section, ' +
        '[data-testid="following"] [data-testid="following-channels"] ~ section:not([id]):has(> div:first-child > a[href="/browse"])',
    ),
  )
}
