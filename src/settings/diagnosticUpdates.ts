import type { EndpointObservation } from '../features/viewerCounts'
import type { LogEntry } from '../logging/logger'

// Inserting a row can invalidate page-wide styles on KICK. Keep capturing
// data while the panel or its nested lists scroll, then paint one snapshot.
export function createDiagnosticUpdates(
  panel: Element | null,
  setLogs: (entries: readonly LogEntry[]) => void,
  setObservations: (entries: readonly EndpointObservation[]) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let logs: readonly LogEntry[] | undefined
  let observations: readonly EndpointObservation[] | undefined

  function flush() {
    timer = undefined
    if (logs) setLogs(logs)
    if (observations) setObservations(observations)
    logs = undefined
    observations = undefined
  }

  function scroll() {
    clearTimeout(timer)
    timer = setTimeout(flush, 200)
  }

  panel?.addEventListener('scroll', scroll, { capture: true, passive: true })
  return {
    logs(this: void, entries: readonly LogEntry[]) {
      if (timer === undefined) setLogs(entries)
      else logs = entries
    },
    observations(this: void, entries: readonly EndpointObservation[]) {
      if (timer === undefined) setObservations(entries)
      else observations = entries
    },
    dispose() {
      panel?.removeEventListener('scroll', scroll, true)
      clearTimeout(timer)
    },
  }
}
