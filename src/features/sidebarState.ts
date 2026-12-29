import {
  getSettings,
  observeSetting,
  updateSettings,
} from '../settings/settings'
import { type Dispose } from '../lifecycle'
import { createLogger } from '../logging/logger'
import {
  findSidebarLayout,
  getCollapsedState,
  isDesktopSidebar,
} from './sidebarDom'
import { watchSidebarPreference } from './sidebarMemory'

const log = createLogger('sidebar')
let stopActiveFeature: Dispose | undefined

function rememberCollapsedState(collapsed: boolean) {
  log.info('State saved', {
    collapsed,
  })

  void updateSettings((settings) => ({
    ...settings,
    ui: {
      ...settings.ui,
      sidebarCollapsed: collapsed,
    },
  }))
}

export function setRememberSidebarState(enabled: boolean) {
  const layout = enabled ? findSidebarLayout() : null
  const collapsed =
    layout && isDesktopSidebar(layout) ? getCollapsedState(layout) : undefined

  log.info(enabled ? 'Memory enabled' : 'Memory disabled')

  return updateSettings((settings) => ({
    ...settings,
    ui: {
      ...settings.ui,
      rememberSidebarState: enabled,
      sidebarCollapsed: collapsed ?? settings.ui.sidebarCollapsed,
    },
  }))
}

export function startSidebarStateMemory(): Dispose {
  stopActiveFeature?.()
  let stopWatching: Dispose | undefined
  const unsubscribe = observeSetting(
    (settings) => settings.ui.rememberSidebarState,
    (enabled) => {
      stopWatching?.()
      stopWatching = enabled
        ? watchSidebarPreference(
            () => getSettings().ui.sidebarCollapsed,
            rememberCollapsedState,
          )
        : undefined
    },
  )
  const stop = () => {
    if (stopActiveFeature !== stop) return
    unsubscribe()
    stopWatching?.()
    stopActiveFeature = undefined
  }
  stopActiveFeature = stop
  return stop
}
