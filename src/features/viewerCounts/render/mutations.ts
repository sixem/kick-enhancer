import {
  SIDEBAR_SELECTOR,
  STREAM_CARD_SELECTOR,
  VOD_CARD_SELECTOR,
} from '../../../dom/kickSelectors.ts'
import { RENDER_ELEMENT_SELECTOR } from './selectors.ts'

// Include archived VOD cards here so a live marker appearing or disappearing
// can change whether the card is a viewer-count target.
const SURFACES = [
  SIDEBAR_SELECTOR,
  '#channel-content',
  STREAM_CARD_SELECTOR,
  VOD_CARD_SELECTOR,
  '[data-testid="livestream-title"]',
  '[data-testid="viewer-count"]',
  '[data-testid="sub-button"]',
  '[data-testid="gift-sub-button"]',
].join(', ')
const PREVIEWS =
  '[data-scope="hover-card"][data-part="content"], [role="tooltip"], [data-radix-popper-content-wrapper]'

export function touchesViewerSurface(
  record: MutationRecord,
  hovering: boolean,
) {
  const target =
    record.target.nodeType === 1
      ? (record.target as Element)
      : record.target.parentElement
  if (!target || target.closest(RENDER_ELEMENT_SELECTOR)) return false
  if (
    record.attributeName === 'data-sidebar' ||
    record.attributeName === 'data-testid'
  )
    return true
  if (record.attributeName === 'data-variant')
    return target.matches('[data-testid="channel-avatar"]')

  const selector = hovering ? `${SURFACES}, ${PREVIEWS}` : SURFACES
  const inside = Boolean(target.closest(selector))
  if (record.type !== 'childList') return inside

  for (const nodes of [record.addedNodes, record.removedNodes]) {
    for (const node of nodes) {
      if (node.nodeType !== 1) {
        if (inside) return true
        continue
      }
      const element = node as Element
      if (element.matches(RENDER_ELEMENT_SELECTOR)) continue
      if (
        inside ||
        element.matches(selector) ||
        (element.childElementCount && element.querySelector(selector))
      )
        return true
    }
  }
  return false
}
