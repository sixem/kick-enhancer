// Shared by page discovery and feature-specific renderers.
export const CHATROOM_ID = 'channel-chatroom'
export const MESSAGES_ID = 'chatroom-messages'
export const PLAYER_ID = 'injected-channel-player'
export const CHATROOM_SELECTOR = `#${CHATROOM_ID}`
export const MESSAGES_SELECTOR = `#${MESSAGES_ID}`
export const PLAYER_SELECTOR = `#${PLAYER_ID}`
export const SIDEBAR_SELECTOR = '#sidebar-wrapper'
export const FOLLOWING_LINK_SELECTOR =
  'a[data-testid^="sidebar-following-channel-"]'
export const STREAM_CARD_SELECTOR = '[data-testid="livestream-results-card"]'
export const VOD_CARD_SELECTOR = '[data-testid="vods-card"]'
