import { installWebSocketPageHook } from '../features/chatStatistics/webSocketPageHook.ts'
import {
  POPUP_SELECTOR,
  readPopupClipId,
} from '../features/clipDownloads/integration/clipPopup.ts'
import { readChatEntry } from '../features/deletedMessages/controller.ts'
import { installViewerCountPageHook } from '../features/viewerCounts/viewerCountPageHook.ts'
import { classifyKickApiEndpoint } from '../integrations/kick/endpoints.ts'
import { REQUEST, RESPONSE } from './bridge.ts'

// Registered by the manifest in the page's MAIN world at document_start.
// Keep storage and every extension API in the isolated content script.
installViewerCountPageHook(classifyKickApiEndpoint)
const channel = crypto.randomUUID()
const socketsInstalled = installWebSocketPageHook(channel)

document.addEventListener(
  REQUEST,
  (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    const key: unknown = (event as CustomEvent<unknown>).detail
    let value: string | undefined
    if (
      key === 'socket' &&
      target === document.documentElement &&
      socketsInstalled
    ) {
      value = channel
    } else if (key === 'clip' && target.matches(POPUP_SELECTOR)) {
      value = readPopupClipId(target)
    } else if (key === 'chat' && target.matches('[data-index]')) {
      const entry = readChatEntry(target)
      if (entry) value = (entry.deleted ? '1' : '0') + entry.id
    }
    if (value)
      target.dispatchEvent(new CustomEvent(RESPONSE, { detail: value }))
  },
  true,
)
