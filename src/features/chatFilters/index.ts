import { CHATROOM_SELECTOR, MESSAGES_SELECTOR } from '../../dom/kickSelectors'
import { whilePageActive } from '../../dom/pageActivity'
import { observeSection } from '../../settings/settings'
import { observeChatDom } from '../shared/observeChat'
import { isVisibleLiveChat } from '../shared/liveChat'
import { compileFilters, watchRows } from './rules'
import type { Dispose } from '../../lifecycle'

export function startChatFilters() {
  let dispose: Dispose | undefined
  const stop = observeSection(
    'chat',
    [
      'highlightWords',
      'muteWords',
      'mentionName',
      'wholeWords',
      'matchCase',
      'matchAuthors',
      'highlightColor',
      'mentionColor',
    ],
    (chat) => {
      dispose?.()
      dispose = undefined
      const match = compileFilters(chat)
      if (!match) return
      dispose = whilePageActive(() => {
        const style = document.createElement('style')
        // KICK positions virtual rows by measured height. Keep muted rows in flow.
        style.textContent = `
 ${MESSAGES_SELECTOR} [data-ke-chat-filter="mute"] {visibility:hidden!important}
 ${MESSAGES_SELECTOR} [data-ke-chat-filter="mention"] {background:${chat.mentionColor}33;box-shadow:inset 3px 0 ${chat.mentionColor}}
 ${MESSAGES_SELECTOR} [data-ke-chat-filter="highlight"] {background:${chat.highlightColor}26;box-shadow:inset 3px 0 ${chat.highlightColor}}`
        document.documentElement.append(style)
        let root: HTMLElement | null = null
        let disconnect: Dispose | undefined
        function bind() {
          const room = Array.from(
            document.querySelectorAll<HTMLElement>(CHATROOM_SELECTOR),
          ).find(isVisibleLiveChat)
          const next =
            room?.querySelector<HTMLElement>(MESSAGES_SELECTOR) ?? null
          if (root === next) return
          disconnect?.()
          root = next
          disconnect =
            root && match
              ? watchRows(root, match, chat.matchAuthors)
              : undefined
        }
        const unwatch = observeChatDom(bind)
        bind()
        return () => {
          unwatch()
          disconnect?.()
          style.remove()
        }
      })
    },
  )
  return () => {
    stop()
    dispose?.()
  }
}
