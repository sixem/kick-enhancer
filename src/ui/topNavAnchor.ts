import { CHAT_TOOLBAR_SELECTOR } from '../features/shared/liveChat.ts'

const LOGGED_IN_ANCHOR_SELECTOR = 'button[data-testid="kicks-top-nav"]'
const LOGGED_OUT_ANCHOR_SELECTOR =
  ':is(nav, header) button[data-testid="login"]'

const CHANNEL_HEADER_SELECTOR =
  'header.fixed > .justify-end > button[aria-haspopup="dialog"]'

function isVisible(element: HTMLElement) {
  try {
    if (element.checkVisibility) {
      return element.checkVisibility({ visibilityProperty: true })
    }
  } catch {
    // A userscript wrapper can reject the options object across realms.
  }
  return (
    element.getClientRects().length > 0 &&
    element.ownerDocument.defaultView?.getComputedStyle(element).visibility !==
      'hidden'
  )
}

export function findTopNavActions(
  ownerDocument: Document = document,
): HTMLElement | null {
  // KICK keeps both mobile and desktop headers mounted at the same time.
  for (const selector of [
    LOGGED_IN_ANCHOR_SELECTOR,
    LOGGED_OUT_ANCHOR_SELECTOR,
    CHANNEL_HEADER_SELECTOR,
  ]) {
    for (const button of ownerDocument.querySelectorAll<HTMLButtonElement>(
      selector,
    )) {
      if (isVisible(button)) {
        return button.parentElement
      }
    }
  }

  // Narrow watch and standalone clip pages have no navigation bar.
  if (ownerDocument.defaultView?.matchMedia('(width < 64rem)').matches) {
    for (const name of ownerDocument.querySelectorAll<HTMLElement>(
      'main [data-testid="channel-username"]',
    )) {
      if (name.closest('dialog, [role="dialog"]') || !isVisible(name)) continue
      // KICK can collapse the entire identity row while chat is expanded.
      if (name.closest('#channel-content [data-state="closed"]')) {
        for (const toolbar of ownerDocument.querySelectorAll<HTMLElement>(
          `#channel-chatroom ${CHAT_TOOLBAR_SELECTOR}`,
        )) {
          if (isVisible(toolbar) && !toolbar.closest('[role="dialog"], dialog'))
            return toolbar
        }
        continue
      }
      const row = name.closest<HTMLElement>('.flex-row')
      if (row) return row
    }
  }

  return null
}
