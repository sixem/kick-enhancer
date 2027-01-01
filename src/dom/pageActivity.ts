import type { Dispose } from '../lifecycle.ts'

let paused = false
const listeners = new Set<() => void>()

export function isPagePaused() {
  return paused
}

export function trackPageActivity(
  doc: Document,
  watchPreference: (listener: (enabled: boolean) => void) => Dispose,
): Dispose {
  let enabled = false
  function sync() {
    const next = enabled && doc.hidden
    if (next === paused) return
    paused = next
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        globalThis.reportError?.(error)
      }
    }
  }
  const stop = watchPreference((value) => {
    enabled = value
    sync()
  })
  doc.addEventListener('visibilitychange', sync)
  return () => {
    doc.removeEventListener('visibilitychange', sync)
    stop()
    enabled = false
    sync()
  }
}

// Rebuild from the current DOM on resume instead of replaying queued mutations.
export function whilePageActive(start: () => Dispose): Dispose {
  let stop: Dispose | undefined
  function sync() {
    if (paused) {
      const dispose = stop
      stop = undefined
      dispose?.()
    } else if (!stop) {
      stop = start()
    }
  }
  sync()
  listeners.add(sync)
  return () => {
    if (listeners.delete(sync)) stop?.()
  }
}
