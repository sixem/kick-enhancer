import {
  sharedObserver,
  type MutationListener,
} from '../../dom/sharedObserver.ts'
import {
  CHATROOM_ID,
  CHATROOM_SELECTOR,
  MESSAGES_ID,
} from '../../dom/kickSelectors.ts'
import {
  observeOutsideSubtrees,
  type ObserverFactory,
} from '../../dom/observeOutsideSubtrees.ts'
import { observePage } from '../../dom/observePage.ts'
import { type Dispose } from '../../lifecycle.ts'

const VISIBILITY_ATTRIBUTES = [
  'aria-hidden',
  'class',
  'data-aria-hidden',
  'hidden',
  'inert',
  'role',
  'style',
]

const subscribe = sharedObserver<Document>(observeSurfaces)

export function observeChatDom(
  notify: MutationListener,
  ownerDocument: Document = document,
  createObserver?: ObserverFactory,
) {
  return subscribe(ownerDocument, { notify }, createObserver)
}

function containsChatroom(nodes: NodeList) {
  for (const node of nodes) {
    if (node.nodeType !== 1) continue
    const element = node as Element
    if (
      element.id === CHATROOM_ID ||
      (element.childElementCount && element.querySelector(CHATROOM_SELECTOR))
    )
      return true
  }
  return false
}

function observeSurfaces(
  ownerDocument: Document,
  callback: MutationListener,
  createObserver: ObserverFactory = (listener) =>
    new MutationObserver(listener),
): Dispose {
  let chatrooms: Element[] = []
  let stopSurfaces: Dispose[] = []
  const ancestorsObserver = createObserver((records) => callback(records))

  function bindSurfaces() {
    for (const stop of stopSurfaces) stop()
    stopSurfaces = []
    ancestorsObserver.disconnect()
    chatrooms = [...ownerDocument.querySelectorAll(CHATROOM_SELECTOR)]
    const ancestors = new Set<Element>()

    for (const chatroom of chatrooms) {
      stopSurfaces.push(
        observeOutsideSubtrees(
          chatroom,
          [
            MESSAGES_ID,
            'kick-enhancer-chat-statistics-title',
            'kick-enhancer-chat-statistics-panel',
          ],
          {
            attributes: true,
            attributeFilter: [
              ...VISIBILITY_ATTRIBUTES,
              'data-testid',
              'data-ke-native-chat-title',
            ],
            childList: true,
          },
          callback,
          createObserver,
        ),
      )
      for (
        let parent = chatroom.parentElement;
        parent;
        parent = parent.parentElement
      ) {
        ancestors.add(parent)
      }
    }
    for (const ancestor of ancestors) {
      ancestorsObserver.observe(ancestor, {
        attributes: true,
        attributeFilter: VISIBILITY_ATTRIBUTES,
      })
    }
  }

  const stopDiscovery = observePage(
    ownerDocument.documentElement,
    { attributeFilter: ['id'] },
    (records) => {
      const changed =
        chatrooms.some(
          (room) => !room.isConnected || room.id !== CHATROOM_ID,
        ) ||
        records.some((record) => {
          if (record.type === 'attributes') {
            return (record.target as Element).matches(CHATROOM_SELECTOR)
          }
          return (
            containsChatroom(record.addedNodes) ||
            containsChatroom(record.removedNodes)
          )
        })
      if (changed) {
        bindSurfaces()
        callback(records)
      }
    },
    createObserver,
  )
  bindSurfaces()

  return () => {
    stopDiscovery()
    ancestorsObserver.disconnect()
    for (const stop of stopSurfaces) stop()
    stopSurfaces = []
    chatrooms = []
  }
}
