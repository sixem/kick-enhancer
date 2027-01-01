import { render } from 'preact'
import { useId, useState } from 'preact/hooks'

import { observePage } from '../dom/observePage'

import icon from '../assets/icon.png?inline'
import {
  openDownloadCenter,
  useDownloadActivity,
} from '../features/clipDownloads'
import { type Dispose } from '../lifecycle'
import { DownloadIcon, LoadingSpinnerIcon } from '../icons'
import { SettingsModal } from '../settings/SettingsModal'
import { useSettings } from '../settings/useSettings'
import { installSharedUiStyles } from '../styles/sharedUi'
import styles from './app.scss?inline'
import { findTopNavActions } from './topNavAnchor'

function DownloadActivityButton({ enabled }: { enabled: boolean }) {
  const tooltipId = `ke-transfer-${useId()}`
  const { activeCount, queuedCount, progress, attention, error, visible } =
    useDownloadActivity()
  if (!visible && !enabled) return null
  const count = activeCount + queuedCount

  return (
    <button
      aria-describedby={progress ? tooltipId : undefined}
      aria-label={
        attention
          ? 'Open Download Manager, download needs attention'
          : 'Open Download Manager'
      }
      class={`kick-enhancer-button kick-enhancer-download-button${
        error ? ' is-error' : ''
      }${attention ? ' needs-attention' : ''}`}
      data-kick-enhancer="download-activity"
      onClick={() => openDownloadCenter()}
      type="button"
    >
      {activeCount > 0 && !progress?.paused ? (
        <LoadingSpinnerIcon class="ke-icon kick-enhancer-button__icon ke-icon--spinner" />
      ) : (
        <DownloadIcon class="ke-icon kick-enhancer-button__icon" />
      )}
      {count > 0 && (
        <span
          aria-label={`${count} active or queued downloads`}
          className="kick-enhancer-download-button__badge"
        >
          {count > 9 ? '9+' : count}
        </span>
      )}
      {progress && (
        <>
          <span
            className="kick-enhancer-download-button__track"
            aria-hidden="true"
          >
            <span style={{ transform: `scaleX(${progress.percent / 100})` }} />
          </span>
          <span
            role="tooltip"
            id={tooltipId}
            className="kick-enhancer-download-button__tooltip"
          >
            {progress.paused ? 'Paused · ' : ''}
            {progress.percent}%
          </span>
        </>
      )}
    </button>
  )
}

export function App() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settings = useSettings()

  return (
    <>
      <DownloadActivityButton enabled={settings.ui.showClipDownloadButtons} />
      <button
        aria-label="Open KICK Enhancer settings"
        class="kick-enhancer-button"
        data-kick-enhancer="top-nav-button"
        onClick={() => setSettingsOpen(true)}
        type="button"
      >
        <img
          alt=""
          class="kick-enhancer-button__icon"
          draggable={false}
          src={icon}
        />
      </button>
      <SettingsModal
        onRequestClose={() => setSettingsOpen(false)}
        open={settingsOpen}
        settings={settings}
      />
    </>
  )
}

const HOST_ID = 'kick-enhancer-top-nav'
const STYLE_ID = 'kick-enhancer-styles'
let mountedHost: HTMLElement | null = null
let stopActiveFeature: Dispose | undefined

function installStyles() {
  installSharedUiStyles()

  if (document.getElementById(STYLE_ID)) {
    return
  }

  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = styles
  document.documentElement.append(style)
}

function mountButton(actions: HTMLElement | null) {
  if (mountedHost && !mountedHost.isConnected) {
    render(null, mountedHost)
    mountedHost = null
  }

  if (!actions) {
    return
  }

  if (mountedHost) {
    // Move the existing Preact tree so open settings survive a breakpoint change.
    if (mountedHost.parentElement !== actions) actions.prepend(mountedHost)
    return
  }

  if (document.getElementById(HOST_ID)) return

  const host = document.createElement('span')
  host.id = HOST_ID
  host.className = 'kick-enhancer-host'
  actions.prepend(host)
  mountedHost = host

  render(<App />, host)
}

export function startTopNavButton(): Dispose {
  stopActiveFeature?.()
  installStyles()
  let waitingForActions = false
  function reconcile() {
    // KICK can hide one header before mounting its replacement.
    const actions = findTopNavActions()
    waitingForActions = !actions
    mountButton(actions)
  }
  reconcile()

  let mountScheduled = false
  let stopped = false

  function scheduleMount() {
    if (stopped || mountScheduled) return
    mountScheduled = true
    queueMicrotask(() => {
      mountScheduled = false
      if (!stopped) reconcile()
    })
  }

  window.addEventListener('resize', scheduleMount)
  window.addEventListener('load', scheduleMount)
  document.addEventListener('visibilitychange', scheduleMount)
  const stopDomObserver = observePage(
    document.documentElement,
    { attributeFilter: ['data-state'] },
    (records) => {
      if (
        waitingForActions ||
        !mountedHost?.isConnected ||
        records.some(
          ({ attributeName, target }) =>
            attributeName === 'data-state' &&
            target instanceof Element &&
            target.closest('#channel-content') &&
            target.querySelector('[data-testid="channel-username"]'),
        )
      )
        scheduleMount()
    },
  )

  const stop = () => {
    if (stopped) {
      return
    }

    stopped = true
    window.removeEventListener('resize', scheduleMount)
    window.removeEventListener('load', scheduleMount)
    document.removeEventListener('visibilitychange', scheduleMount)
    stopDomObserver()

    const host = mountedHost ?? document.getElementById(HOST_ID)

    if (host) {
      render(null, host)
      host.remove()
    }

    mountedHost = null
    document.getElementById(STYLE_ID)?.remove()

    if (stopActiveFeature === stop) {
      stopActiveFeature = undefined
    }
  }

  stopActiveFeature = stop
  return stop
}
