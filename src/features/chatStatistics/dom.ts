import { CHAT_TOOLBAR_SELECTOR, isVisibleLiveChat } from '../shared/liveChat.ts'

export type ChatStatisticsAnchors = Readonly<{
  eventStack: HTMLElement | null
}> &
  (
    | { title: HTMLElement; footer?: never }
    | { title: null; footer: HTMLElement }
  )

export const NARROW_CHAT_QUERY = '(width < 64rem)'
const CHATROOM_SELECTOR = '#channel-chatroom'
const MESSAGES_SELECTOR = '#chatroom-messages'
const TITLE_POSITION_CLASSES = [
  'absolute',
  'left-1/2',
  '-translate-x-1/2',
] as const

export function findChatStatisticsAnchors(
  ownerDocument: Document = document,
): ChatStatisticsAnchors | null {
  let visible: ChatStatisticsAnchors | null = null

  for (const chatroom of ownerDocument.querySelectorAll<HTMLElement>(
    CHATROOM_SELECTOR,
  )) {
    if (!isVisibleLiveChat(chatroom)) continue

    const anchors = findChatroomAnchors(chatroom)

    if (!anchors) {
      continue
    }

    visible = anchors
  }

  return visible
}

function findChatroomAnchors(
  chatroom: HTMLElement,
): ChatStatisticsAnchors | null {
  const heading = chatroom.querySelector<HTMLElement>(
    '[data-header="true"] > h2',
  )
  const title =
    heading && !heading.closest(MESSAGES_SELECTOR)
      ? heading
      : findLegacyTitle(chatroom)

  // KICK inserts suggestion panels between the event stack and the messages.
  const messages = chatroom.querySelector<HTMLElement>(MESSAGES_SELECTOR)
  const eventStack =
    messages?.parentElement?.querySelector<HTMLElement>(
      ':scope > .absolute.w-full > :first-child',
    ) ?? null
  if (title) return { eventStack, title }

  // Narrow live chat omits the heading. Keep the trigger next to chat
  // settings and only offer it when the statistics panel can open.
  if (
    !eventStack ||
    !chatroom.ownerDocument.defaultView?.matchMedia(NARROW_CHAT_QUERY).matches
  ) {
    return null
  }
  const footer = chatroom.querySelector<HTMLElement>(CHAT_TOOLBAR_SELECTOR)
  return footer ? { eventStack, title: null, footer } : null
}

function findLegacyTitle(chatroom: HTMLElement) {
  for (const candidate of chatroom.querySelectorAll<HTMLElement>('span')) {
    let matchesPosition = true

    for (const className of TITLE_POSITION_CLASSES) {
      if (!candidate.classList.contains(className)) {
        matchesPosition = false
        break
      }
    }

    const header = candidate.parentElement
    const isNearChatroomRoot =
      header?.parentElement === chatroom ||
      header?.parentElement?.parentElement === chatroom

    if (matchesPosition && isNearChatroomRoot) {
      return candidate
    }
  }

  return undefined
}
