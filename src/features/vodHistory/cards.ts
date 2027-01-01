import { observePage } from '../../dom/observePage.ts'
import { VOD_CARD_SELECTOR } from '../../dom/kickSelectors.ts'
import { getVodFromHref } from '../clipDownloads/vodPage.ts'
import type { Position } from './history.ts'

export function watchCards(entries: ReadonlyMap<string, Position>) {
  const selector = `${VOD_CARD_SELECTOR} a[data-testid="media-card-thumbnail"][href*="/videos/"]`
  function paint(link: Element) {
    const old = link.querySelector('.ke-vod-progress')
    const vod =
      link.matches(selector) && getVodFromHref(link.getAttribute('href') ?? '')
    const p = vod && entries.get(vod.id)
    if (!p) {
      old?.remove()
      return
    }
    const bar = old ?? document.createElement('span')
    bar.className = 'ke-vod-progress'
    const percent = Math.floor((p.time / p.duration) * 100)
    bar.setAttribute(
      'style',
      `position:absolute;bottom:0;left:0;height:3px;z-index:2;pointer-events:none;background:#53fc18;width:${percent}%`,
    )
    if (!old) link.append(bar)
  }
  function refresh(root: ParentNode = document) {
    for (const bar of root.querySelectorAll('.ke-vod-progress')) {
      if (!bar.parentElement?.matches(selector)) bar.remove()
    }
    root.querySelectorAll(selector).forEach(paint)
  }
  refresh()
  const disconnect = observePage(
    document.documentElement,
    { attributeFilter: ['href', 'data-testid'] },
    (records) => {
      if (!entries.size) return
      for (const r of records) {
        if (r.type === 'attributes') {
          const link = r.target as Element
          if (link.matches('a')) paint(link)
          else if (r.attributeName === 'data-testid' && link.childElementCount)
            refresh(link)
          continue
        }
        for (const node of r.addedNodes) {
          if (node.nodeType !== 1) continue
          const el = node as Element
          if (el.matches(selector)) paint(el)
          else if (el.childElementCount)
            el.querySelectorAll(selector).forEach(paint)
        }
      }
    },
  )
  return { refresh, disconnect }
}
