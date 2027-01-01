import type { createDownloadManager } from './downloadManagerCore'

// Keep the warning independent of the modal, including when it's hidden.
// A paused job still owns its output stream. Mere inspections have no video to lose.
export function watchDownloadExit(
  manager: ReturnType<typeof createDownloadManager>,
  target: Window = window,
) {
  let attached = false

  function warn(event: BeforeUnloadEvent) {
    event.preventDefault()
    event.returnValue = true
  }

  function sync() {
    const busy = manager
      .getSnapshot()
      .jobs.some(({ status }) => status === 'active' || status === 'queued')
    if (busy === attached) return
    if (busy) target.addEventListener('beforeunload', warn)
    else target.removeEventListener('beforeunload', warn)
    attached = busy
  }

  const unsubscribe = manager.subscribe(sync)
  sync()
  return () => {
    unsubscribe()
    if (attached) target.removeEventListener('beforeunload', warn)
  }
}
