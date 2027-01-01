import { sharedObserver, type MutationListener } from './sharedObserver.ts'
import { CHATROOM_ID, MESSAGES_ID, PLAYER_ID } from './kickSelectors.ts'
import {
  observeOutsideSubtrees,
  type ObserverFactory,
} from './observeOutsideSubtrees.ts'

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

const subscribe = sharedObserver<Element>((root, notify, createObserver) =>
  observeOutsideSubtrees(
    root,
    excluded,
    {
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...attributes],
    },
    notify,
    createObserver,
  ),
)

export function observePage(
  root: Element,
  options: {
    attributeFilter: readonly (typeof attributes)[number][]
    characterData?: boolean
  },
  notify: MutationListener,
  createObserver?: ObserverFactory,
) {
  return subscribe(
    root,
    {
      notify,
      accepts: (record) =>
        record.type === 'childList' ||
        (record.type === 'characterData'
          ? !!options.characterData
          : options.attributeFilter.some(
              (name) => name === record.attributeName,
            )),
    },
    createObserver,
  )
}
