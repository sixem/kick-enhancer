import {
  MESSAGES_SELECTOR as CHATROOM_MESSAGES_SELECTOR,
  SIDEBAR_SELECTOR,
} from '../../dom/kickSelectors.ts'
import { isPagePaused, whilePageActive } from '../../dom/pageActivity'
import { unsafeWindow } from '$'

import { observePage } from '../../dom/observePage'
import { onDocumentElementReady } from '../../dom/onDocumentElementReady'
import { type Dispose } from '../../lifecycle'
import { observeSetting } from '../../settings/settings'
import styles from './gamblingStreams.scss?inline'
import { FOLLOWED_STREAMS_SELECTOR } from '../shared/following'
import { applyStyleToggle } from '../shared/styleToggle'
import {
  FollowedGamblingChannels,
  reconcileGamblingSidebarRows,
} from './followedChannels'
import { handleFollowedChannelsCapture } from './followedChannelsCapture'

const STYLE_ID = 'kick-enhancer-hide-gambling-streams'
const GAMBLING_SURFACE_SELECTOR = [
  FOLLOWED_STREAMS_SELECTOR,
  SIDEBAR_SELECTOR,
].join(', ')

let gamblingStreamsHidden = false
let featureActive = false
let captureInitialized = false
let sidebarScanFrame: number | undefined
let stopActiveFeature: Dispose | undefined
const followedGamblingChannels = new FollowedGamblingChannels()

function applyGamblingStreamsVisibility(hidden: boolean) {
  applyStyleToggle(STYLE_ID, styles, hidden)
}

function updateSidebarRows() {
  sidebarScanFrame = undefined
  reconcileGamblingSidebarRows(
    document,
    gamblingStreamsHidden,
    followedGamblingChannels,
  )
}

function scheduleSidebarScan() {
  if (
    isPagePaused() ||
    !featureActive ||
    !gamblingStreamsHidden ||
    sidebarScanFrame !== undefined
  ) {
    return
  }

  sidebarScanFrame = window.requestAnimationFrame(updateSidebarRows)
}

function mutationsTouchGamblingSurfaces(records: readonly MutationRecord[]) {
  for (const record of records) {
    const target =
      record.target instanceof Element
        ? record.target
        : record.target.parentElement

    if (target?.closest(CHATROOM_MESSAGES_SELECTOR)) {
      continue
    }

    if (target?.closest(GAMBLING_SURFACE_SELECTOR)) {
      return true
    }

    for (const node of record.addedNodes) {
      if (
        node instanceof Element &&
        (node.matches(GAMBLING_SURFACE_SELECTOR) ||
          node.querySelector(GAMBLING_SURFACE_SELECTOR))
      ) {
        return true
      }
    }

    for (const node of record.removedNodes) {
      if (
        node instanceof Element &&
        (node.matches(GAMBLING_SURFACE_SELECTOR) ||
          node.querySelector(GAMBLING_SURFACE_SELECTOR))
      ) {
        return true
      }
    }
  }

  return false
}

export function startGamblingStreamsVisibility(): Dispose {
  initializeGamblingStreamsCapture()
  stopActiveFeature?.()
  featureActive = true
  let cancelDocumentReady: Dispose | undefined

  let stopDomObserver: Dispose | undefined

  function cancelSidebarScan() {
    if (sidebarScanFrame === undefined) {
      return
    }

    window.cancelAnimationFrame(sidebarScanFrame)
    sidebarScanFrame = undefined
  }

  function activateVisibility() {
    if (!gamblingStreamsHidden || !document.documentElement) {
      return
    }

    applyGamblingStreamsVisibility(true)
    stopDomObserver?.()
    stopDomObserver = whilePageActive(() => {
      scheduleSidebarScan()
      const disconnect = observePage(
        document.documentElement,
        {
          attributeFilter: ['data-testid', 'data-variant', 'href'],
          characterData: true,
        },
        (records) => {
          if (
            gamblingStreamsHidden &&
            mutationsTouchGamblingSurfaces(records)
          ) {
            scheduleSidebarScan()
          }
        },
      )
      return () => {
        disconnect()
        cancelSidebarScan()
      }
    })
  }

  function requestVisibilityActivation() {
    if (document.documentElement) {
      activateVisibility()
      return
    }

    if (cancelDocumentReady) {
      return
    }

    cancelDocumentReady = onDocumentElementReady(() => {
      cancelDocumentReady = undefined
      activateVisibility()
    })
  }

  function cancelVisibilityActivation() {
    cancelDocumentReady?.()
    cancelDocumentReady = undefined
  }

  function setVisibility(hidden: boolean) {
    if (gamblingStreamsHidden === hidden) {
      return
    }

    gamblingStreamsHidden = hidden

    if (hidden) {
      requestVisibilityActivation()
      return
    }

    cancelVisibilityActivation()
    stopDomObserver?.()
    stopDomObserver = undefined
    cancelSidebarScan()
    applyGamblingStreamsVisibility(false)
    updateSidebarRows()
  }

  const stopObserving = observeSetting(
    (settings) => settings.ui.hideGamblingStreams,
    setVisibility,
  )
  let stopped = false
  const stop = () => {
    if (stopped) {
      return
    }

    stopped = true
    featureActive = false
    cancelVisibilityActivation()
    stopDomObserver?.()
    stopDomObserver = undefined
    stopObserving()
    cancelSidebarScan()
    gamblingStreamsHidden = false
    applyGamblingStreamsVisibility(false)
    updateSidebarRows()

    if (stopActiveFeature === stop) {
      stopActiveFeature = undefined
    }
  }

  stopActiveFeature = stop
  return stop
}

export function initializeGamblingStreamsCapture() {
  if (captureInitialized) {
    return
  }

  captureInitialized = true
  window.addEventListener('message', (event) => {
    handleFollowedChannelsCapture(
      event,
      {
        currentHref: window.location.href,
        currentOrigin: window.location.origin,
        messageWindow: window,
        pageWindow: unsafeWindow,
      },
      followedGamblingChannels,
      scheduleSidebarScan,
    )
  })
}
