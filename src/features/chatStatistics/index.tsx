import {
  CHATROOM_SELECTOR,
  MESSAGES_SELECTOR,
} from '../../dom/kickSelectors.ts'
import { isPagePaused, whilePageActive } from '../../dom/pageActivity'
import { render } from 'preact'

import { type Dispose } from '../../lifecycle'
import { observeSetting } from '../../settings/settings'
import { LIVE_CHAT_MARKER_SELECTOR } from '../shared/liveChat.ts'
import { ChatStatisticsCard, ChatStatisticsTrigger } from './ChatStatisticsView'
import { getChatStatisticsRuntime } from './runtime.ts'
import { observeChatStatisticsDom } from './domObservation.ts'
import styles from './chatStatistics.scss?inline'
import {
  findChatStatisticsAnchors,
  NARROW_CHAT_QUERY,
  type ChatStatisticsAnchors,
} from './dom'

export { initializeChatStatisticsCapture } from './runtime.ts'

const NATIVE_TITLE_ATTRIBUTE = 'data-ke-native-chat-title'
const PANEL_HOST_ID = 'kick-enhancer-chat-statistics-panel'
const STYLE_ID = 'kick-enhancer-chat-statistics-styles'
const TITLE_HOST_ID = 'kick-enhancer-chat-statistics-title'

let stopActiveFeature: Dispose | undefined

export function startChatStatistics(): Dispose {
  stopActiveFeature?.()

  const runtime = getChatStatisticsRuntime()
  let stopUi: Dispose | undefined
  const stopObserving = observeSetting(
    (settings) => settings.chat.showChatStatistics,
    (enabled) => {
      stopUi?.()
      stopUi = undefined
      runtime.setCollectionEnabled(enabled)
      stopUi = enabled ? startStatisticsUi() : undefined
    },
  )

  let stopped = false
  const stop = () => {
    if (stopped) {
      return
    }

    stopped = true
    stopObserving()
    stopUi?.()
    stopUi = undefined
    runtime.setCollectionEnabled(false)

    if (stopActiveFeature === stop) {
      stopActiveFeature = undefined
    }
  }

  stopActiveFeature = stop
  return stop
}

function startStatisticsUi(): Dispose {
  installStyles()

  const runtime = getChatStatisticsRuntime()
  let anchors: ChatStatisticsAnchors | null = null
  let panelHost: HTMLElement | null = null
  let panelOpen = false
  let rttTimer: ReturnType<typeof setInterval> | undefined
  let snapshot = runtime.getSnapshot()
  let titleHost: HTMLElement | null = null
  let reconcileScheduled = false
  let stopped = false

  const renderTrigger = () => {
    if (!titleHost) {
      return
    }

    render(
      <ChatStatisticsTrigger
        expanded={panelOpen && Boolean(panelHost)}
        onToggle={togglePanel}
        snapshot={snapshot}
      />,
      titleHost,
    )
  }

  const removePanel = () => {
    if (!panelHost) {
      return
    }

    render(null, panelHost)
    panelHost.remove()
    panelHost = null
  }

  const reconcilePanel = () => {
    if (!panelOpen || !anchors?.eventStack?.isConnected) {
      removePanel()
      return
    }

    if (
      !panelHost ||
      !panelHost.isConnected ||
      panelHost.parentElement !== anchors.eventStack
    ) {
      removePanel()
      panelHost = document.createElement('div')
      panelHost.id = PANEL_HOST_ID
      anchors.eventStack.append(panelHost)
    }

    render(
      <ChatStatisticsCard onClose={closePanel} snapshot={snapshot} />,
      panelHost,
    )
  }

  const removeTitle = () => {
    if (titleHost) {
      render(null, titleHost)
      titleHost.remove()
      titleHost = null
    }

    anchors?.title?.removeAttribute(NATIVE_TITLE_ATTRIBUTE)
  }

  const titleIsAttached = () => {
    if (!anchors || !titleHost?.isConnected) return false
    if (anchors.footer) return titleHost.parentElement === anchors.footer
    return (
      anchors.title.hasAttribute(NATIVE_TITLE_ATTRIBUTE) &&
      titleHost.previousElementSibling === anchors.title
    )
  }

  const reconcile = () => {
    reconcileScheduled = false

    if (stopped || isPagePaused()) {
      return
    }

    const nextAnchors = findChatStatisticsAnchors()

    if (
      nextAnchors?.title !== anchors?.title ||
      nextAnchors?.footer !== anchors?.footer ||
      (nextAnchors && !titleIsAttached())
    ) {
      removeTitle()
      anchors = nextAnchors

      if (anchors) {
        titleHost = document.createElement('span')
        titleHost.id = TITLE_HOST_ID
        if (anchors.footer) {
          anchors.footer.prepend(titleHost)
        } else {
          anchors.title.setAttribute(NATIVE_TITLE_ATTRIBUTE, '')
          anchors.title.after(titleHost)
        }
      }
    } else {
      anchors = nextAnchors
    }

    reconcilePanel()
    renderTrigger()
  }

  const scheduleReconcile = () => {
    if (stopped || reconcileScheduled) {
      return
    }

    reconcileScheduled = true
    queueMicrotask(reconcile)
  }

  const updateRttSampling = () => {
    if (rttTimer) {
      clearInterval(rttTimer)
      rttTimer = undefined
    }

    if (isPagePaused() || !panelOpen || snapshot.status !== 'active') {
      return
    }

    runtime.requestSocketRttSample()
    rttTimer = setInterval(() => {
      runtime.requestSocketRttSample()
    }, 60_000)
  }

  function togglePanel() {
    panelOpen = !panelOpen
    updateRttSampling()
    reconcilePanel()
    renderTrigger()
  }

  function closePanel() {
    panelOpen = false
    updateRttSampling()
    removePanel()
    renderTrigger()
  }

  const applySnapshot = (
    nextSnapshot: ReturnType<typeof runtime.getSnapshot>,
  ) => {
    const previousChatroomId =
      snapshot.status === 'active' ? snapshot.chatroomId : null
    const nextChatroomId =
      nextSnapshot.status === 'active' ? nextSnapshot.chatroomId : null

    snapshot = nextSnapshot

    if (panelOpen && previousChatroomId !== nextChatroomId) {
      updateRttSampling()
    }

    renderTrigger()
    reconcilePanel()
  }

  const stopActivity = whilePageActive(() => {
    const stopSnapshots = runtime.subscribe(applySnapshot)

    const stopDomObserver = observeChatStatisticsDom((mutations) => {
      const relevant = mutations.filter((mutation) => {
        const target =
          mutation.target instanceof Element
            ? mutation.target
            : mutation.target.parentElement
        return !target?.closest(MESSAGES_SELECTOR)
      })
      if (relevant.length === 0) return

      if (
        titleIsAttached() &&
        (!panelOpen || panelHost?.isConnected) &&
        !relevant.some(mutationMayChangeChatroom)
      ) {
        return
      }
      scheduleReconcile()
    })

    const narrow = window.matchMedia(NARROW_CHAT_QUERY)
    narrow.addEventListener('change', scheduleReconcile)
    reconcile()
    if (panelOpen && !rttTimer) updateRttSampling()
    return () => {
      narrow.removeEventListener('change', scheduleReconcile)
      stopDomObserver()
      stopSnapshots()
      if (rttTimer) clearInterval(rttTimer)
      rttTimer = undefined
    }
  })

  return () => {
    if (stopped) {
      return
    }

    stopped = true
    stopActivity()
    panelOpen = false
    updateRttSampling()
    removePanel()
    removeTitle()
    anchors = null
    document.getElementById(STYLE_ID)?.remove()
  }
}

function installStyles() {
  if (document.getElementById(STYLE_ID)) {
    return
  }

  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = styles
  document.documentElement.append(style)
}

function mutationMayChangeChatroom(mutation: MutationRecord) {
  if (mutation.type === 'attributes') {
    if (mutation.attributeName === 'id') return true

    if (
      mutation.attributeName === 'data-testid' &&
      mutation.target instanceof Element
    ) {
      return Boolean(mutation.target.closest(CHATROOM_SELECTOR))
    }

    return containsChatroom(mutation.target)
  }

  for (const node of mutation.addedNodes) {
    if (containsChatroom(node) || containsLiveChatMarker(node)) {
      return true
    }
  }

  for (const node of mutation.removedNodes) {
    if (containsChatroom(node) || containsLiveChatMarker(node)) {
      return true
    }
  }

  return false
}

function containsLiveChatMarker(node: Node) {
  return (
    node instanceof Element &&
    (node.matches(LIVE_CHAT_MARKER_SELECTOR) ||
      Boolean(node.querySelector(LIVE_CHAT_MARKER_SELECTOR)))
  )
}

function containsChatroom(node: Node) {
  return (
    node instanceof Element &&
    (node.matches(CHATROOM_SELECTOR) ||
      Boolean(node.querySelector(CHATROOM_SELECTOR)))
  )
}
