import { observeOutsideSubtrees } from '../dom/observeOutsideSubtrees.ts'
import { type Dispose } from '../lifecycle.ts'

export const SIDEBAR_BUTTON_SELECTOR = [
  'button[aria-controls="sidebar-wrapper"]',
  'button[aria-label="Collapse sidebar"]',
  'button[aria-label="Expand sidebar"]',
  'button[data-testid="sidebar-collapse"]',
  'button[data-testid="sidebar-expand"]',
].join(', ')

export function findSidebarLayout(ownerDocument: Document = document) {
  return (
    ownerDocument.querySelector<HTMLElement>(
      '[data-sidebar][data-chat][data-theatre]',
    ) ?? ownerDocument.querySelector<HTMLElement>('[data-sidebar]')
  )
}

// Only the full desktop sidebar reflects a persistent preference. Smaller
// layouts open a temporary drawer, and older pages have no viewport marker.
export function isDesktopSidebar(layout: HTMLElement | null) {
  const viewport = layout?.querySelector<HTMLElement>(
    ':scope > [data-viewport-state]',
  )?.dataset.viewportState
  return !viewport || viewport === 'desktopLarge'
}

export function getCollapsedState(layout = findSidebarLayout()) {
  if (layout?.hasAttribute('data-sidebar-pending')) return undefined
  const expanded =
    layout?.getAttribute('data-sidebar') ??
    document
      .querySelector(SIDEBAR_BUTTON_SELECTOR)
      ?.getAttribute('aria-expanded')
  if (expanded === 'true' || expanded === 'false') return expanded === 'false'
}

export function observeSidebarLayout(
  callbacks: Readonly<{
    onLayoutChange: (layout: HTMLElement | null) => void
    onStateChange: () => void
    onContentChange: () => void
  }>,
  ownerDocument: Document = document,
  createObserver: (callback: MutationCallback) => MutationObserver = (
    listener,
  ) => new MutationObserver(listener),
): Dispose {
  let layout: HTMLElement | null = null
  const layoutObserver = createObserver(() => {
    if (layout?.isConnected && layout.hasAttribute('data-sidebar')) {
      callbacks.onStateChange()
    }
  })

  function bindLayout(records: readonly MutationRecord[] = []) {
    if (!layout?.isConnected || !layout.hasAttribute('data-sidebar')) {
      const nextLayout = findSidebarLayout(ownerDocument)
      if (nextLayout !== layout) {
        layoutObserver.disconnect()
        layout = nextLayout
        if (layout) {
          layoutObserver.observe(layout, {
            attributes: true,
            attributeFilter: ['data-sidebar', 'data-sidebar-pending'],
          })
        }
        callbacks.onLayoutChange(layout)
      }
    } else if (
      records.some(
        (record) =>
          record.attributeName === 'data-viewport-state' &&
          record.target.parentElement === layout,
      )
    ) {
      // KICK resets the sidebar at breakpoints without replacing the layout.
      callbacks.onLayoutChange(layout)
    }
    // The collapse button can be mounted after its containing layout.
    callbacks.onContentChange()
  }

  const stopDiscovery = observeOutsideSubtrees(
    ownerDocument.documentElement,
    ['channel-chatroom'],
    {
      childList: true,
      attributes: true,
      attributeFilter: ['data-sidebar', 'data-viewport-state'],
    },
    bindLayout,
    createObserver,
  )
  bindLayout()

  return () => {
    stopDiscovery()
    layoutObserver.disconnect()
    layout = null
  }
}
