import { MESSAGES_SELECTOR as CHATROOM_MESSAGES_SELECTOR } from '../../dom/kickSelectors.ts'
import { whilePageActive } from '../../dom/pageActivity'
import { unsafeWindow } from '$'
import { render } from 'preact'

import { observePage } from '../../dom/observePage'
import { onDocumentElementReady } from '../../dom/onDocumentElementReady'
import { type Dispose } from '../../lifecycle'
import { createLogger } from '../../logging/logger'
import { getSettings, observeSetting } from '../../settings/settings'
import { installSharedUiStyles } from '../../styles/sharedUi'
import {
  CLIP_CARD_SELECTOR,
  CLIP_MODAL_BUTTON_SELECTOR,
  createBatchedCardScheduler,
  getClipIdFromCard,
  getClipIdFromHref,
  type ClipSelectionHandler,
} from './clipCards'
import { ClipDownloadAction } from './integration/ClipDownloadAction'
import { DirectClipDownloadAction } from './integration/DirectClipDownloadAction'
import { createClipCardReconciler } from './integration/clipCardReconciler'
import styles from './integration/clipDownloads.scss?inline'
import { createPopupAction, POPUP_SELECTOR } from './integration/clipPopup'
import { downloadManager } from './manager/downloadManager'
import { watchDownloadExit } from './manager/leaveWarning'
import { getVodFromHref } from './vodPage'
import { DownloadCenter } from './ui/DownloadCenter'
import centerStyles from './ui/downloadCenter.scss?inline'
import {
  openDownloadCenter as showDownloadCenter,
  openDownloadCenterForClip,
  openDownloadCenterForVod,
} from './ui/downloadCenterController'

export { useDownloadActivity } from './ui/useDownloads'

const STYLE_ID = 'kick-enhancer-clip-download-styles'
const CENTER_HOST_ID = 'kick-enhancer-download-center'
const ACTION_SELECTOR = '[data-ke-clip-download]'
const HOST_SELECTOR = '[data-ke-clip-download-host]'
const FOLLOW_SELECTOR = '[data-testid="follow-button"]'
const DIRECT_ACTION_ANCHOR_SELECTOR = `${FOLLOW_SELECTOR}, main [data-testid="livestream-title"]`
const DIRECT_HOST_SELECTOR = '[data-ke-direct-clip-download-host]'

const log = createLogger('clip-downloads')
let stopActiveIntegration: Dispose | undefined

export function openDownloadCenter() {
  mountDownloadCenter()
  showDownloadCenter()
}

function defaultSelectClip(clipId: string) {
  log.info('Manager opened', { clipId })
  mountDownloadCenter()
  openDownloadCenterForClip(clipId)
}

function installStyles() {
  installSharedUiStyles()

  if (document.getElementById(STYLE_ID)) {
    return
  }

  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `${styles}\n${centerStyles}`
  document.documentElement.append(style)
}

// The userscript may start before body exists. Mount on first use and
// release subscriptions if KICK replaced a previously mounted host.
let centerHost: HTMLSpanElement | undefined

function mountDownloadCenter() {
  if (centerHost && !centerHost.isConnected) {
    render(null, centerHost)
    centerHost = undefined
  }
  if (document.getElementById(CENTER_HOST_ID) || !document.body) {
    return
  }

  const host = document.createElement('span')
  host.id = CENTER_HOST_ID
  host.className = 'ke-download-center-host'
  centerHost = host
  document.body.append(host)
  render(<DownloadCenter />, host)
}

export function startClipDownloadActions(
  onSelectClip: ClipSelectionHandler = defaultSelectClip,
): Dispose {
  stopActiveIntegration?.()

  const stopLimit = observeSetting(
    (s) => s.ui.clipLimit,
    (limit) => downloadManager.configure(limit, getSettings().ui.retryClips),
  )
  const stopRetries = observeSetting(
    (s) => s.ui.retryClips,
    (enabled) => downloadManager.configure(getSettings().ui.clipLimit, enabled),
  )
  const stopExitWarning = watchDownloadExit(downloadManager)
  let stopActionObserver: Dispose | undefined
  let actionsVisible = getSettings().ui.showClipDownloadButtons
  let directActionHost: HTMLSpanElement | undefined
  let directAnchor: HTMLElement | undefined
  let directSize: ResizeObserver | undefined
  const breakpoint = window.matchMedia('(min-width: 64rem)')
  let lastUrl = window.location.href
  let stopped = false

  const popupAction = createPopupAction(
    unsafeWindow.document,
    (host, clipId, select) => {
      render(
        <DirectClipDownloadAction clipId={clipId} onSelectClip={select} />,
        host,
      )
      return () => render(null, host)
    },
    onSelectClip,
  )

  function renderCardAction(
    host: HTMLSpanElement,
    card: HTMLElement,
    clipId: string,
  ) {
    render(
      <ClipDownloadAction
        clipId={clipId}
        onSelectClip={() => {
          if (!host.isConnected || !card.contains(host)) return
          const current = getClipIdFromCard(card, window.location.origin)
          if (current === clipId) onSelectClip(clipId)
        }}
      />,
      host,
    )
  }

  const reconciler = createClipCardReconciler<
    HTMLElement,
    HTMLElement,
    HTMLSpanElement
  >({
    isCardConnected: (card) => card.isConnected,
    isMountConnected: (host) => host.isConnected,
    mount: ({ card, clipId, container }) => {
      for (const staleAction of card.querySelectorAll(ACTION_SELECTOR)) {
        staleAction.remove()
      }

      for (const staleHost of card.querySelectorAll(HOST_SELECTOR)) {
        staleHost.remove()
      }

      const host = document.createElement('span')
      host.className = 'ke-clip-download-host'
      host.setAttribute('data-ke-clip-download-host', '')
      container.append(host)

      renderCardAction(host, card, clipId)
      return host
    },
    resolve: (card) => {
      const clipId = getClipIdFromCard(card, window.location.origin)
      const modalButton = card.querySelector<HTMLElement>(
        CLIP_MODAL_BUTTON_SELECTOR,
      )
      const container = modalButton?.parentElement

      return clipId && container
        ? {
            card,
            clipId,
            container,
          }
        : undefined
    },
    unmount: (host) => {
      render(null, host)
      host.remove()
    },
    update: (host, { card, clipId }) => renderCardAction(host, card, clipId),
  })

  const scheduler = createBatchedCardScheduler<HTMLElement | undefined>(
    (cards) => {
      if (stopped || !actionsVisible) {
        return
      }

      reconciler.removeDisconnected()

      for (const card of cards) {
        if (card?.isConnected) {
          reconciler.reconcile(card)
        }
      }
    },
  )

  function removeDirectClipAction() {
    if (!directActionHost) {
      return
    }

    directSize?.disconnect()
    directSize = undefined
    directAnchor = undefined
    render(null, directActionHost)
    directActionHost.remove()
    directActionHost = undefined
  }

  function reconcileDirectClipAction() {
    const vod = getVodFromHref(window.location.href)
    const clipId =
      vod?.id ?? getClipIdFromHref(window.location.href, window.location.origin)
    const anchors =
      actionsVisible && clipId
        ? Array.from(
            document.querySelectorAll<HTMLElement>(
              DIRECT_ACTION_ANCHOR_SELECTOR,
            ),
          )
        : []
    // Some compact layouts hide both sets of channel actions.
    const follow = anchors.find(
      (button) => button.matches(FOLLOW_SELECTOR) && button.offsetHeight > 0,
    )
    const anchor =
      follow ??
      anchors.find((element) => element.offsetHeight > 0) ??
      anchors[0]
    const container = anchor?.parentElement

    if (!clipId || !anchor || !container) {
      removeDirectClipAction()
      return
    }

    if (
      directAnchor === anchor &&
      directActionHost?.parentElement === container &&
      directActionHost.dataset.keDirectClipDownloadHost ===
        (vod ? 'vod' : 'clip')
    )
      return

    removeDirectClipAction()

    for (const staleHost of document.querySelectorAll(DIRECT_HOST_SELECTOR)) {
      staleHost.remove()
    }

    const host = document.createElement('span')
    host.className = 'ke-direct-clip-download-host'
    host.dataset.keDirectClipDownloadHost = vod ? 'vod' : 'clip'
    anchor.after(host)
    directAnchor = anchor
    // KICK changes the size of Follow between layouts and breakpoints.
    const syncSize = () => {
      const size = anchor.matches(FOLLOW_SELECTOR) ? anchor.offsetHeight : 32
      if (size >= 24 && size <= 72)
        host.style.setProperty('--ke-action-size', `${size}px`)
    }
    syncSize()
    if (typeof ResizeObserver !== 'undefined') {
      directSize = new ResizeObserver(() => {
        if (host !== directActionHost || !host.isConnected) return
        if (
          !anchor.offsetHeight ||
          (!follow &&
            anchors.some(
              (button) =>
                button.matches(FOLLOW_SELECTOR) && button.offsetHeight,
            ))
        ) {
          reconcileDirectClipAction()
        } else syncSize()
      })
      for (const element of anchors) directSize.observe(element)
    }
    render(
      <DirectClipDownloadAction
        isVod={Boolean(vod)}
        clipId={clipId}
        onSelectClip={() => {
          // The router can reuse the toolbar across standalone clips.
          if (!host.isConnected || host !== directActionHost) return
          const replay = getVodFromHref(window.location.href)
          if (replay) {
            mountDownloadCenter()
            openDownloadCenterForVod(replay.id, replay.pageUrl)
            return
          }
          const current = getClipIdFromHref(
            window.location.href,
            window.location.origin,
          )
          if (current) onSelectClip(current)
        }}
      />,
      host,
    )
    directActionHost = host
  }

  function enqueueClosestCard(element: Element) {
    const card = element.closest<HTMLElement>(CLIP_CARD_SELECTOR)

    if (card) {
      scheduler.enqueue(card)
    }
  }

  function enqueueCardsFromSubtree(node: Node) {
    if (!(node instanceof Element)) {
      return
    }

    // The parent was already checked once for this entire mutation.
    if (node.matches(CLIP_CARD_SELECTOR)) scheduler.enqueue(node as HTMLElement)
    if (!node.childElementCount) return

    for (const card of node.querySelectorAll<HTMLElement>(CLIP_CARD_SELECTOR)) {
      scheduler.enqueue(card)
    }
  }

  function handleMutations(records: readonly MutationRecord[]) {
    const currentUrl = window.location.href
    let directSurfaceChanged =
      currentUrl !== lastUrl ||
      Boolean(directActionHost && !directActionHost.isConnected)
    let popupChanged = popupAction.disconnected()
    let shouldCleanDisconnectedActions = false
    lastUrl = currentUrl

    for (const record of records) {
      const target =
        record.target instanceof Element
          ? record.target
          : record.target.parentElement

      if (target?.closest(CHATROOM_MESSAGES_SELECTOR)) {
        continue
      }

      if (record.type === 'attributes') {
        if (
          record.attributeName === 'src' &&
          !target?.matches('img[data-thumbnail]')
        )
          continue
        enqueueClosestCard(record.target as Element)
        directSurfaceChanged ||=
          target?.matches(DIRECT_ACTION_ANCHOR_SELECTOR) ?? false
        continue
      }

      if (record.removedNodes.length > 0) {
        for (const node of record.removedNodes) {
          shouldCleanDisconnectedActions ||= nodeTouchesSelector(
            node,
            HOST_SELECTOR,
          )
          directSurfaceChanged ||= nodeTouchesSelector(
            node,
            DIRECT_ACTION_ANCHOR_SELECTOR,
          )
        }
      }

      enqueueClosestCard(record.target as Element)

      for (const node of record.addedNodes) {
        enqueueCardsFromSubtree(node)
        popupChanged ||=
          nodeTouchesSelector(node, POPUP_SELECTOR) ||
          (Boolean(target?.closest(POPUP_SELECTOR)) &&
            nodeTouchesSelector(node, 'video'))
        directSurfaceChanged ||= nodeTouchesSelector(
          node,
          DIRECT_ACTION_ANCHOR_SELECTOR,
        )
      }
    }

    if (shouldCleanDisconnectedActions) {
      scheduler.enqueue(undefined)
    }

    if (popupChanged) popupAction.refresh()
    if (directSurfaceChanged) {
      reconcileDirectClipAction()
    }
  }

  function reconcileExistingActions() {
    popupAction.refresh()
    reconcileDirectClipAction()

    for (const card of document.querySelectorAll<HTMLElement>(
      CLIP_CARD_SELECTOR,
    )) {
      scheduler.enqueue(card)
    }
  }

  function connectActionObserver() {
    if (
      stopped ||
      !actionsVisible ||
      stopActionObserver ||
      !document.documentElement
    ) {
      return
    }

    stopActionObserver = whilePageActive(() => {
      lastUrl = window.location.href
      reconciler.removeDisconnected()
      reconcileExistingActions()
      breakpoint.addEventListener('change', reconcileDirectClipAction)
      const disconnect = observePage(
        document.documentElement,
        { attributeFilter: ['href', 'src'] },
        handleMutations,
      )
      return () => {
        breakpoint.removeEventListener('change', reconcileDirectClipAction)
        disconnect()
      }
    })
  }

  function disconnectActionObserver() {
    stopActionObserver?.()
    stopActionObserver = undefined
    reconciler.teardown()
    popupAction.stop()
    removeDirectClipAction()
  }

  function beginObserving() {
    if (stopped) {
      return
    }

    installStyles()
    connectActionObserver()
  }

  const stopWaitingForDocument = onDocumentElementReady(beginObserving)

  const stopWatchingSettings = observeSetting(
    (settings) => settings.ui.showClipDownloadButtons,
    (visible) => {
      if (actionsVisible === visible) {
        return
      }

      actionsVisible = visible

      if (!visible) {
        disconnectActionObserver()
        return
      }

      connectActionObserver()
    },
  )

  const stop = () => {
    if (stopped) {
      return
    }

    stopped = true
    stopLimit()
    stopRetries()
    stopExitWarning()
    stopWaitingForDocument()
    disconnectActionObserver()
    stopWatchingSettings?.()
    scheduler.cancel()

    if (centerHost) {
      render(null, centerHost)
      centerHost.remove()
      centerHost = undefined
    }

    document.getElementById(STYLE_ID)?.remove()

    if (stopActiveIntegration === stop) {
      stopActiveIntegration = undefined
    }
  }

  stopActiveIntegration = stop
  return stop
}

function nodeTouchesSelector(node: Node, selector: string) {
  return (
    node instanceof Element &&
    (node.matches(selector) ||
      (node.childElementCount > 0 && Boolean(node.querySelector(selector))))
  )
}
