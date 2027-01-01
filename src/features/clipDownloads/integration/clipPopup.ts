import { CHATROOM_SELECTOR, MESSAGES_ID } from '../../../dom/kickSelectors.ts'
import { readPageValue } from '../../../extension/bridge.ts'
import { observeOutsideSubtrees } from '../../../dom/observeOutsideSubtrees.ts'
import { type Dispose } from '../../../lifecycle.ts'
import { isValidClipId, type ClipSelectionHandler } from '../clipCards.ts'

export const POPUP_SELECTOR = '[role="dialog"][data-modal-window]'
const HOST_ATTRIBUTE = 'data-ke-popup-clip-download-host'

// Keep pointer and focus events inside KICK's dismissible dialog layer.
export function getDownloadPortal(ownerDocument: Document) {
  return (
    ownerDocument
      .querySelector(`[${HOST_ATTRIBUTE}]`)
      ?.closest<HTMLElement>(`${POPUP_SELECTOR}[data-state="open"]`) ??
    undefined
  )
}

// A portal can disappear with any ancestor, or close in place. Avoid
// observing the entire page (including chat) while the manager is open.
export function watchDownloadPortal(
  portal: HTMLElement,
  onClose: () => void,
): Dispose {
  const observer = new MutationObserver(check)
  function check() {
    if (portal.isConnected && portal.dataset.state === 'open') return
    observer.disconnect()
    onClose()
  }
  observer.observe(portal, {
    attributes: true,
    attributeFilter: ['data-state'],
  })
  for (let node = portal.parentNode; node; node = node.parentNode) {
    observer.observe(node, { childList: true })
  }
  check()
  return () => observer.disconnect()
}

type MountAction = (
  host: HTMLElement,
  clipId: string,
  select: ClipSelectionHandler,
) => Dispose

// The clip modal leaves the URL on the grid. Only the current player's
// wrapper carries its clip ID, including when KICK replaces the player.
export function getPopupClipId(popup: HTMLElement) {
  if (import.meta.env?.MODE !== 'extension') return readPopupClipId(popup)
  const id = readPageValue(popup, 'clip')
  return id && isValidClipId(id) ? id : undefined
}

export function readPopupClipId(popup: HTMLElement) {
  if (!popup.isConnected || popup.dataset.state !== 'open') return
  const videos = popup.querySelectorAll('video')
  if (videos.length !== 1) return
  for (
    let node = videos[0].parentElement;
    node && node !== popup;
    node = node.parentElement
  ) {
    const key = Object.keys(node).find((name) =>
      name.startsWith('__reactProps$'),
    )
    if (!key) continue
    const props = (node as unknown as Record<string, unknown>)[key]
    if (!isRecord(props) || !isRecord(props.children)) continue
    const player = props.children.props
    if (!isRecord(player) || !('clipId' in player)) continue
    const id = player.clipId
    return typeof id === 'string' && isValidClipId(id) ? id : undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function findToolbar(popup: HTMLElement) {
  // With chat collapsed the separate Chat / Close controls sit over the video.
  const chat = popup.querySelector<HTMLElement>(
    `div.absolute > button[data-variant="transparent"]:first-of-type:not(${CHATROOM_SELECTOR} *)`,
  )
  if (chat && !chat.parentElement?.classList.contains('invisible')) {
    return { anchor: chat, overlay: true }
  }

  const download = popup.querySelector<HTMLElement>(
    'button[aria-label="Download"], button[aria-haspopup="dialog"] + button[data-icon-only="true"]',
  )
  if (download) return { anchor: download, overlay: false }
}

export function createPopupAction(
  ownerDocument: Document,
  mount: MountAction,
  onSelectClip: ClipSelectionHandler,
) {
  let popup: HTMLElement | undefined
  let stopObserver: Dispose | undefined
  let active:
    | {
        host: HTMLElement
        clipId: string
        anchor: HTMLElement
        unmount: Dispose
      }
    | undefined

  function removeAction() {
    active?.unmount()
    active?.host.remove()
    active = undefined
  }

  function update() {
    const clipId = popup && getPopupClipId(popup)
    const toolbar = popup && clipId && findToolbar(popup)
    if (!toolbar || !clipId || !popup) {
      removeAction()
      return
    }

    const { anchor, overlay } = toolbar
    if (
      active?.host.isConnected &&
      active.clipId === clipId &&
      anchor === active.anchor
    ) {
      return
    }
    removeAction()
    const host = ownerDocument.createElement('span')
    host.className = 'ke-direct-clip-download-host'
    host.setAttribute(HOST_ATTRIBUTE, overlay ? 'overlay' : 'toolbar')
    if (overlay) anchor.before(host)
    else anchor.after(host)
    const unmount = mount(host, clipId, () => {
      // React props may have changed before the mutation batch reaches us.
      if (!popup || active?.host !== host || !host.isConnected) return
      const current = getPopupClipId(popup)
      if (current) onSelectClip(current)
    })
    active = { host, clipId, anchor, unmount }
  }

  function stop() {
    stopObserver?.()
    stopObserver = undefined
    popup = undefined
    removeAction()
  }

  function refresh() {
    const next =
      ownerDocument.querySelector<HTMLElement>(
        `${POPUP_SELECTOR}[data-state="open"]:has(video)`,
      ) ??
      // A player can mount before KICK marks its dialog open.
      ownerDocument.querySelector<HTMLElement>(
        `${POPUP_SELECTOR}:has(video)`,
      ) ??
      undefined
    if (next === popup) return
    stop()
    if (!next) return
    popup = next
    update()
    stopObserver = observeOutsideSubtrees(
      next,
      [MESSAGES_ID],
      {
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'data-state'],
      },
      (records) => {
        if (
          records.some(
            (record) =>
              record.type === 'childList' ||
              record.target === next ||
              (record.target as Element).matches(
                'div.absolute:has(> button[data-variant="transparent"])',
              ),
          )
        )
          update()
      },
    )
  }

  return {
    refresh,
    stop,
    disconnected: () => Boolean(popup && !popup.isConnected),
  }
}
