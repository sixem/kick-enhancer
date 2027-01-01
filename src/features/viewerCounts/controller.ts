import { isPagePaused, whilePageActive } from '../../dom/pageActivity'
import { unsafeWindow } from '$'

import { observePage } from '../../dom/observePage'
import { onDocumentElementReady } from '../../dom/onDocumentElementReady'
import { type Dispose } from '../../lifecycle'
import { createLogger } from '../../logging/logger'
import { getSettings, subscribeSettings } from '../../settings/settings'
import { applyStyleToggle } from '../shared/styleToggle'
import { ViewerCountAcquisition } from './acquisition/acquisition'
import { readCapturedKickApiMessage } from '../../integrations/kick/apiCapture'
import { installViewerCountCaptureBridge } from './capture'
import { recordViewerEndpointObservation } from './diagnostics'
import { normalizeViewerCountPayload } from './model/normalize'
import { getChannelSlugFromHref } from './model/slug'
import { ViewerCountStore } from './model/store'
import {
  cleanupViewerCountDom,
  renderViewerCounts,
  type SidebarHoverTarget,
  type ViewerCountRenderResult,
} from './render'
import { touchesViewerSurface } from './render/mutations'
import { SIDEBAR_LINK_SELECTOR } from './render/selectors'
import styles from './viewerCounts.scss?inline'

const STYLE_ID = 'kick-enhancer-viewer-count-styles'
const RENDER_DELAY_MS = 150
const UPTIME_REFRESH_INTERVAL_MS = 60 * 1000

const log = createLogger('viewer-counts')
const store = new ViewerCountStore()
export function recentStreamId(slug: string, now: number) {
  const stream = store.get(slug, now)
  if (
    stream &&
    stream.capturedAt <= now &&
    now - stream.capturedAt < 45_000 &&
    stream.source !== 'current-viewers'
  )
    return stream.livestreamId
}

const acquisition = new ViewerCountAcquisition({
  onData: () => scheduleRender('network'),
  store,
})

let captureInitialized = false
let domFeatureActive = false
let cancelDomReady: (() => void) | undefined
let featureEnabled = false
let historyPushState: History['pushState'] | undefined
let historyReplaceState: History['replaceState'] | undefined
let historyPushStateWrapper: History['pushState'] | undefined
let historyReplaceStateWrapper: History['replaceState'] | undefined
let lastLogCounts: ViewerCountRenderResult['counts'] | undefined
let lastUrl = window.location.href
let stopDomObserver: Dispose | undefined
let renderDeadline = Number.POSITIVE_INFINITY
let renderReason = ''
let renderTimer: number | undefined
let sidebarHoverTarget: SidebarHoverTarget | undefined
let desktopLayout: MediaQueryList | undefined
let streamUptimeEnabled = false
let stopActiveFeature: Dispose | undefined
let stopWatchingSettings: Dispose | undefined
let uptimeRefreshTimer: number | undefined

export function initializeViewerCountCapture() {
  if (captureInitialized) {
    return
  }

  captureInitialized = true
  window.addEventListener('message', handleCaptureMessage)
  installViewerCountCaptureBridge()
}

export function startViewerEnhancements(): Dispose {
  stopActiveFeature?.()
  let previous = getSettings().ui
  setFeaturesEnabled(previous.showHiddenViewerCounts, previous.showStreamUptime)

  stopWatchingSettings = subscribeSettings(({ ui }) => {
    const last = previous
    previous = ui
    if (
      ui.showHiddenViewerCounts === last.showHiddenViewerCounts &&
      ui.showStreamUptime === last.showStreamUptime &&
      ui.hideFollowingRecommendations === last.hideFollowingRecommendations &&
      ui.hideGamblingStreams === last.hideGamblingStreams &&
      ui.hideRecommendedChannels === last.hideRecommendedChannels
    ) {
      return
    }

    setFeaturesEnabled(ui.showHiddenViewerCounts, ui.showStreamUptime)
  })
  let stopped = false
  const stop = () => {
    if (stopped) {
      return
    }

    stopped = true
    stopWatchingSettings?.()
    stopWatchingSettings = undefined
    featureEnabled = false
    streamUptimeEnabled = false
    cancelFeatureActivation()
    deactivateFeatureDom()

    if (stopActiveFeature === stop) {
      stopActiveFeature = undefined
    }
  }

  stopActiveFeature = stop
  return stop
}

function setFeaturesEnabled(
  showHiddenViewerCounts: boolean,
  showStreamUptime: boolean,
) {
  const wasEnabled = featureEnabled
  featureEnabled = showHiddenViewerCounts || showStreamUptime
  streamUptimeEnabled = showStreamUptime

  if (featureEnabled) {
    if (!wasEnabled) {
      requestFeatureActivation()
      return
    }

    syncUptimeRefreshTimer()
    scheduleRender('settings', 0)
    return
  }

  if (wasEnabled) {
    cancelFeatureActivation()
    deactivateFeatureDom()
    log.info('Disabled')
  }
}

function requestFeatureActivation() {
  if (document.documentElement) {
    activateFeatureDom()
    return
  }

  if (cancelDomReady) {
    return
  }

  cancelDomReady = onDocumentElementReady(() => {
    cancelDomReady = undefined
    activateFeatureDom()
  })
}

function cancelFeatureActivation() {
  cancelDomReady?.()
  cancelDomReady = undefined
}

function handleLayoutChange() {
  scheduleRender('layout', 0)
}

function activateFeatureDom() {
  if (!featureEnabled || domFeatureActive || !document.documentElement) {
    return
  }

  cancelFeatureActivation()
  domFeatureActive = true
  lastUrl = window.location.href
  applyStyleToggle(STYLE_ID, styles, true)
  acquisition.start()
  stopDomObserver = whilePageActive(() => {
    handleRouteChange()
    const disconnect = installDomObserver()
    syncUptimeRefreshTimer()
    scheduleRender('visible', 0)
    return () => {
      disconnect()
      cancelRender()
      clearUptimeRefreshTimer()
      acquisition.pauseDetails()
      sidebarHoverTarget = undefined
    }
  })
  installRouteObserver()
  desktopLayout = window.matchMedia('(min-width: 64rem)')
  desktopLayout.addEventListener('change', handleLayoutChange)
  document.addEventListener('pointerover', handleSidebarHover, true)
  document.addEventListener('pointerout', handleSidebarHoverEnd, true)
  document.addEventListener('focusin', handleSidebarHover, true)
  document.addEventListener('focusout', handleSidebarHoverEnd, true)
  log.info('Enabled')
}

function deactivateFeatureDom() {
  if (!domFeatureActive) {
    sidebarHoverTarget = undefined
    cleanupViewerCountDom()
    applyStyleToggle(STYLE_ID, styles, false)
    return
  }

  domFeatureActive = false
  acquisition.stop()
  stopDomObserver?.()
  stopDomObserver = undefined
  uninstallRouteObserver()
  desktopLayout?.removeEventListener('change', handleLayoutChange)
  desktopLayout = undefined
  document.removeEventListener('pointerover', handleSidebarHover, true)
  document.removeEventListener('pointerout', handleSidebarHoverEnd, true)
  document.removeEventListener('focusin', handleSidebarHover, true)
  document.removeEventListener('focusout', handleSidebarHoverEnd, true)

  sidebarHoverTarget = undefined
  cleanupViewerCountDom()
  applyStyleToggle(STYLE_ID, styles, false)
}

function cancelRender() {
  if (renderTimer === undefined) return
  window.clearTimeout(renderTimer)
  renderTimer = undefined
  renderDeadline = Number.POSITIVE_INFINITY
  renderReason = ''
}

function syncUptimeRefreshTimer() {
  if (isPagePaused() || !domFeatureActive || !streamUptimeEnabled) {
    clearUptimeRefreshTimer()
    return
  }

  if (uptimeRefreshTimer !== undefined) {
    return
  }

  uptimeRefreshTimer = window.setInterval(() => {
    if (!document.hidden) {
      scheduleRender('uptime', 0)
    }
  }, UPTIME_REFRESH_INTERVAL_MS)
}

function clearUptimeRefreshTimer() {
  if (uptimeRefreshTimer === undefined) {
    return
  }

  window.clearInterval(uptimeRefreshTimer)
  uptimeRefreshTimer = undefined
}

function handleCaptureMessage(event: MessageEvent<unknown>) {
  const message = readCapturedKickApiMessage(event, {
    currentHref: window.location.href,
    currentOrigin: window.location.origin,
    messageWindow: window,
    pageWindow: unsafeWindow,
  })

  if (!message) {
    return
  }

  const normalized = normalizeViewerCountPayload(
    message.endpoint,
    message.payload,
    message.timestamp,
  )
  recordViewerEndpointObservation(
    message.endpoint,
    normalized,
    message.timestamp,
    'captured',
  )
  const streamCount =
    normalized.kind === 'streams' ? normalized.streams.length : 0
  const hiddenStreamCount =
    normalized.kind === 'streams'
      ? normalized.streams.filter((stream) => !stream.showViewCount).length
      : 0
  const updated =
    normalized.kind === 'streams'
      ? store.upsertStreams(normalized.streams)
      : store.upsertCurrentViewers(normalized.currentViewers)

  if (
    message.endpoint === 'PAGINATED_RECOMMENDED_LIVESTREAMS' &&
    featureEnabled &&
    hiddenStreamCount > 0
  ) {
    log.info('Hidden data captured', {
      hiddenStreams: hiddenStreamCount,
      streams: streamCount,
      updated,
    })
  }

  if (updated === 0) {
    return
  }

  if (message.endpoint !== 'CURRENT_VIEWERS') {
    log.debug('Data captured', {
      endpoint: message.endpoint,
      updated,
    })
  }

  if (featureEnabled) {
    scheduleRender('capture')
  }
}

function installDomObserver() {
  return observePage(
    document.documentElement,
    {
      attributeFilter: ['data-sidebar', 'data-testid', 'data-variant', 'href'],
      characterData: true,
    },
    (mutations) => {
      if (window.location.href !== lastUrl) {
        handleRouteChange()
      }
      if (
        mutations.some((mutation) =>
          touchesViewerSurface(mutation, !!sidebarHoverTarget),
        )
      ) {
        scheduleRender('mutation')
      }
    },
  )
}

function scheduleRender(reason: string, delay = RENDER_DELAY_MS) {
  if (isPagePaused() || !featureEnabled || !domFeatureActive) {
    return
  }

  const deadline = performance.now() + Math.max(0, delay)

  // Keep the earliest deadline so route and hover renders can preempt the
  // normal mutation debounce.
  if (renderTimer !== undefined && deadline >= renderDeadline) {
    return
  }

  if (renderTimer !== undefined) {
    window.clearTimeout(renderTimer)
  }

  renderDeadline = deadline
  renderReason = reason
  renderTimer = window.setTimeout(
    () => {
      const scheduledReason = renderReason
      renderTimer = undefined
      renderDeadline = Number.POSITIVE_INFINITY
      renderReason = ''
      runRender(scheduledReason)
    },
    Math.max(0, deadline - performance.now()),
  )
}

function runRender(reason: string) {
  if (!featureEnabled) {
    return
  }

  const result = renderViewerCounts(store, sidebarHoverTarget, getSettings().ui)

  acquisition.syncTargets(result.targetSlugs, result.activeChannelSlug)

  if (!areRenderCountsEqual(result.counts, lastLogCounts)) {
    lastLogCounts = result.counts
    const details = {
      reason,
      ...result.counts,
      targets: result.targetSlugs.size,
    }
    const rendered =
      result.counts.cardUptimes +
      result.counts.cards +
      result.counts.channel +
      result.counts.sidebar +
      result.counts.sidebarUptimes +
      result.counts.tooltipUptimes +
      result.counts.tooltips

    if (rendered > 0) {
      log.info('Rendered', details)
    } else {
      log.debug('Surfaces updated', details)
    }
  }
}

function areRenderCountsEqual(
  left: ViewerCountRenderResult['counts'],
  right: ViewerCountRenderResult['counts'] | undefined,
) {
  return (
    right !== undefined &&
    left.cardUptimes === right.cardUptimes &&
    left.cards === right.cards &&
    left.channel === right.channel &&
    left.sidebar === right.sidebar &&
    left.sidebarUptimes === right.sidebarUptimes &&
    left.tooltipUptimes === right.tooltipUptimes &&
    left.tooltips === right.tooltips
  )
}

function handleSidebarHover(event: Event) {
  if (!(event.target instanceof Element)) {
    return
  }

  const link = event.target.closest<HTMLAnchorElement>(SIDEBAR_LINK_SELECTOR)
  const slug = getChannelSlugFromHref(link?.getAttribute('href'))

  if (!link || !slug) {
    return
  }

  if (
    sidebarHoverTarget?.slug === slug &&
    sidebarHoverTarget.sourceTestId === link.dataset.testid
  )
    return

  const displayName =
    link.querySelector<HTMLImageElement>('img[alt]')?.alt.trim() ||
    findSidebarDisplayName(link)

  if (!displayName) {
    return
  }

  sidebarHoverTarget = {
    displayName,
    sourceTestId: link.dataset.testid,
    slug,
  }
  scheduleRender('sidebar-hover', 0)
}

function handleSidebarHoverEnd(event: Event) {
  if (!(event.target instanceof Element)) {
    return
  }

  const link = event.target.closest<HTMLAnchorElement>(SIDEBAR_LINK_SELECTOR)
  const slug = getChannelSlugFromHref(link?.getAttribute('href'))

  if (!link || !slug || sidebarHoverTarget?.slug !== slug) {
    return
  }

  const relatedTarget = (event as FocusEvent).relatedTarget

  if (relatedTarget instanceof Node && link.contains(relatedTarget)) {
    return
  }

  sidebarHoverTarget = undefined
  scheduleRender('sidebar-hover-end', 0)
}

function findSidebarDisplayName(link: HTMLAnchorElement) {
  for (const element of link.querySelectorAll('span')) {
    const text = element.textContent?.trim()

    if (
      text &&
      text.toLowerCase() !== 'live' &&
      !/^\d+(?:\.\d+)?[km]?$/i.test(text)
    ) {
      return text
    }
  }

  return undefined
}

function installRouteObserver() {
  if (historyPushStateWrapper || historyReplaceStateWrapper) {
    return
  }

  // These methods are stored for restoration and invoked with their History
  // receiver through Reflect.apply inside the wrappers below.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  historyPushState = window.history.pushState
  // eslint-disable-next-line @typescript-eslint/unbound-method
  historyReplaceState = window.history.replaceState

  historyPushStateWrapper = function (
    this: History,
    ...argumentsList: Parameters<History['pushState']>
  ) {
    Reflect.apply(historyPushState as History['pushState'], this, argumentsList)
    handleRouteChange()
  }

  historyReplaceStateWrapper = function (
    this: History,
    ...argumentsList: Parameters<History['replaceState']>
  ) {
    Reflect.apply(
      historyReplaceState as History['replaceState'],
      this,
      argumentsList,
    )
    handleRouteChange()
  }

  window.history.pushState = historyPushStateWrapper
  window.history.replaceState = historyReplaceStateWrapper
  window.addEventListener('popstate', handleRouteChange)
}

function uninstallRouteObserver() {
  window.removeEventListener('popstate', handleRouteChange)

  if (
    historyPushState &&
    window.history.pushState === historyPushStateWrapper
  ) {
    window.history.pushState = historyPushState
  }

  if (
    historyReplaceState &&
    window.history.replaceState === historyReplaceStateWrapper
  ) {
    window.history.replaceState = historyReplaceState
  }

  historyPushState = undefined
  historyReplaceState = undefined
  historyPushStateWrapper = undefined
  historyReplaceStateWrapper = undefined
}

function handleRouteChange() {
  if (window.location.href === lastUrl) {
    return
  }

  lastUrl = window.location.href
  sidebarHoverTarget = undefined
  acquisition.beginRoute()
  scheduleRender('route', 0)
  log.debug('Route changed', {
    pathname: window.location.pathname,
  })
}
