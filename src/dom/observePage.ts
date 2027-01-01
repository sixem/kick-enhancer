import { CHATROOM_ID, MESSAGES_ID, PLAYER_ID } from './kickSelectors.ts'
import { observeOutsideSubtrees } from './observeOutsideSubtrees.ts'

// These surfaces have their own listeners. Keep per-frame changes, chat
// traffic and our own UI renders out of all page discovery observers.
const excluded = [
  CHATROOM_ID,
  MESSAGES_ID,
  PLAYER_ID,
  'kick-enhancer-top-nav',
  'kick-enhancer-download-center',
  'kick-enhancer-chat-statistics-panel',
]
const attributes = [
  'id',
  'href',
  'src',
  'data-testid',
  'data-variant',
  'data-sidebar',
  'data-viewport-state',
  'data-state',
] as const

type Listener = {
  attributes: readonly (typeof attributes)[number][]
  text: boolean
  notify: (records: readonly MutationRecord[]) => void
}
type Page = { listeners: Set<Listener>; stop: () => void }
const pages = new WeakMap<Element, Page>()

// Discover chat, navigation, channel and download surfaces in one pass.
// All clients need insertions and removals, only some need text or attributes.
export function observePage(
  root: Element,
  options: { attributeFilter: Listener['attributes']; characterData?: boolean },
  notify: Listener['notify'],
  createObserver?: (callback: MutationCallback) => MutationObserver,
) {
  let page = pages.get(root)
  if (!page) {
    const listeners = new Set<Listener>()
    const stop = observeOutsideSubtrees(
      root,
      excluded,
      {
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [...attributes],
      },
      (records) => {
        const onlyChildren = records.every(
          (record) => record.type === 'childList',
        )
        for (const listener of listeners) {
          const selected = onlyChildren
            ? records
            : records.filter(
                (record) =>
                  record.type === 'childList' ||
                  (record.type === 'characterData'
                    ? listener.text
                    : listener.attributes.some(
                        (name) => name === record.attributeName,
                      )),
              )
          if (selected.length) {
            try {
              listener.notify(selected)
            } catch (error) {
              globalThis.reportError?.(error)
            }
          }
        }
      },
      createObserver,
    )
    page = { listeners, stop }
    pages.set(root, page)
  }
  const listener = {
    attributes: options.attributeFilter,
    text: !!options.characterData,
    notify,
  }
  page.listeners.add(listener)
  return () => {
    if (!page.listeners.delete(listener) || page.listeners.size) return
    page.stop()
    pages.delete(root)
  }
}
