import { GM } from '$'
import { getSettings } from '../../settings/settings'
import { recentStreamId } from '../viewerCounts/controller'
import { requestViewerJson } from '../viewerCounts/acquisition/network'
import { checkChannels, CHECK_INTERVAL, streamId } from './model'
import { createLogger } from '../../logging/logger'

const stateKey = 'liveAlertState'
const log = createLogger('live-alerts')

function notify(slug: string) {
  const notice = new Notification(`${slug} is live on KICK`, {
    tag: `ke-live-${slug}`,
    silent: !getSettings().ui.alertSound,
  })
  notice.onclick = () => {
    notice.close()
    window.open(`https://kick.com/${slug}`, '_blank', 'noopener')
  }
}

const lockName = 'kick-enhancer:live-alerts'

export function clearAlertState() {
  if (!navigator.locks) return
  void navigator.locks
    .request(lockName, () => GM.setValue(stateKey, '{}'))
    .catch(() => log.warn('Unable to reset live alerts'))
}

export function monitor(channels: string[]) {
  let timer: number | undefined
  let controller: AbortController | undefined
  let stopped = false
  async function check(signal: AbortSignal) {
    const raw = await GM.getValue(stateKey, '{}')
    let limited = false
    const deadline = Date.now() + 30_000
    const { alerts, state } = await checkChannels(
      channels,
      raw,
      Date.now(),
      async (slug) => {
        signal.throwIfAborted()
        const cached = recentStreamId(slug, Date.now())
        if (cached) return cached
        // Share the cooldown across tabs when KICK rate-limits the scan.
        if (limited) return undefined
        const remaining = deadline - Date.now()
        if (remaining <= 0) return null
        // A timeout skips just this channel. Only shutdown cancels the scan.
        const request = new AbortController()
        const abort = () => request.abort()
        const timeout = window.setTimeout(abort, Math.min(6000, remaining))
        signal.addEventListener('abort', abort, { once: true })
        try {
          const response = await requestViewerJson(
            new URL(`https://kick.com/api/v2/channels/${slug}`),
            request.signal,
            'omit',
          )
          if (response.kind === 'passed')
            return streamId(response.payload, slug)
          limited = response.httpStatus === 429 || response.httpStatus === 403
        } catch {
          signal.throwIfAborted()
        } finally {
          clearTimeout(timeout)
          signal.removeEventListener('abort', abort)
        }
      },
    )
    signal.throwIfAborted()
    // Commit the new baseline before another tab can take the lock.
    if (state !== raw) await GM.setValue(stateKey, state)
    for (const slug of alerts) {
      signal.throwIfAborted()
      if (Notification.permission !== 'granted') break
      try {
        notify(slug)
      } catch {
        log.warn('Unable to display a live notification')
      }
    }
  }

  async function tick() {
    if (
      stopped ||
      !channels.length ||
      typeof Notification === 'undefined' ||
      !navigator.locks
    )
      return
    // Permission may have been revoked or restored from the site controls.
    if (Notification.permission !== 'granted') {
      timer = window.setTimeout(() => void tick(), CHECK_INTERVAL)
      return
    }
    const current = new AbortController()
    controller = current
    try {
      // Hold a lock only for the scan. A sleeping tab never owns a permanent lease.
      await navigator.locks.request(
        lockName,
        { ifAvailable: true },
        async (lock) => {
          if (lock) await check(current.signal)
        },
      )
    } catch {
      if (!current.signal.aborted) log.warn('Unable to check live alerts')
    } finally {
      if (controller === current && !stopped)
        timer = window.setTimeout(() => void tick(), CHECK_INTERVAL)
    }
  }
  function pause() {
    clearTimeout(timer)
    controller?.abort()
    controller = undefined
  }
  function resume() {
    pause()
    void tick()
  }
  window.addEventListener('pagehide', pause)
  function onShow(event: PageTransitionEvent) {
    if (event.persisted) resume()
  }
  window.addEventListener('pageshow', onShow)
  void tick()
  return () => {
    stopped = true
    pause()
    window.removeEventListener('pagehide', pause)
    window.removeEventListener('pageshow', onShow)
  }
}
