export const LIVE_CHAT_MARKER_SELECTOR =
  '[data-testid="chat-input"], #chatroom-footer [role="textbox"][contenteditable="true"]'

export const CHAT_TOOLBAR_SELECTOR =
  '#chatroom-footer .ml-auto.flex:has(> button.ml-auto)'

// Live chat, video replays and clip dialogs can share the same chatroom ID.
export function isVisibleLiveChat(chatroom: HTMLElement) {
  if (
    chatroom.closest(
      '[role="dialog"], [hidden], [inert], [aria-hidden="true"], [data-aria-hidden="true"]',
    ) ||
    !chatroom.querySelector(LIVE_CHAT_MARKER_SELECTOR)
  ) {
    return false
  }

  // Page-realm elements may reject visibility options from a userscript.
  try {
    return chatroom.checkVisibility?.() ?? true
  } catch {
    return true
  }
}
