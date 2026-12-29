import type { Dispose } from '../lifecycle.ts'
import {
  getCollapsedState,
  isDesktopSidebar,
  observeSidebarLayout,
  SIDEBAR_BUTTON_SELECTOR,
} from './sidebarDom.ts'

const RESTORE_RETRY_MS = 500
const MAX_RESTORE_ATTEMPTS = 3

export function watchSidebarPreference(
  read: () => boolean,
  save: (collapsed: boolean) => void,
  view: Window & typeof globalThis = window,
): Dispose {
  const doc = view.document
  let layout: HTMLElement | null = null
  let restoring = false
  let clicking = false
  let manualToggle = false
  let attempts = 0
  let retry: number | undefined

  function finishRestore() {
    restoring = false
    view.clearTimeout(retry)
    retry = undefined
  }

  function restore() {
    if (!restoring || !layout?.isConnected) return
    const collapsed = getCollapsedState(layout)
    if (collapsed === undefined) return
    if (collapsed === read() || !isDesktopSidebar(layout)) {
      finishRestore()
      return
    }
    // Kick renders the button before its sidebar and click handler are ready.
    // Wait for the state change before considering a restore successful.
    if (retry !== undefined || !doc.getElementById('sidebar-wrapper')) return
    const button = doc.querySelector<HTMLButtonElement>(SIDEBAR_BUTTON_SELECTOR)
    if (!button || button.disabled) return

    attempts++
    retry = view.setTimeout(() => {
      retry = undefined
      if (attempts < MAX_RESTORE_ATTEMPTS) restore()
      else finishRestore()
    }, RESTORE_RETRY_MS)
    clicking = true
    try {
      button.click()
    } finally {
      clicking = false
    }
  }

  function onClick(event: MouseEvent) {
    if (clicking || !(event.target instanceof view.Element)) return
    if (event.target.closest(SIDEBAR_BUTTON_SELECTOR)) {
      finishRestore()
      manualToggle = isDesktopSidebar(layout)
    }
  }

  doc.addEventListener('click', onClick, true)
  const disconnect = observeSidebarLayout(
    {
      onLayoutChange(next) {
        finishRestore()
        manualToggle = false
        layout = next
        attempts = 0
        restoring = !!next
      },
      onStateChange() {
        if (restoring) {
          restore()
          return
        }
        if (!manualToggle) return
        const collapsed = getCollapsedState(layout)
        if (collapsed === undefined) return
        manualToggle = false
        if (collapsed !== read() && isDesktopSidebar(layout)) save(collapsed)
      },
      onContentChange: restore,
    },
    doc,
    (callback) => new view.MutationObserver(callback),
  )

  return () => {
    finishRestore()
    doc.removeEventListener('click', onClick, true)
    disconnect()
  }
}
