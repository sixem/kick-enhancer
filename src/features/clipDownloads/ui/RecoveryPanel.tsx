import { useEffect, useState } from 'preact/hooks'
import { Button } from '../../../components/forms'
import {
  discardRecovery,
  listRecoveries,
  type RecoveryEntry,
} from '../manager/vodRecovery'
import { getVodFromHref } from '../vodPage'
import {
  downloadManager,
  type DownloadJobSnapshot,
} from '../manager/downloadManager'
import { formatBytes, formatSavedRange } from './downloadFormatting'
import { RecoveryActions } from './RecoveryActions'

type Props = Readonly<{
  jobs: readonly DownloadJobSnapshot[]
  onReview: (jobId: string) => void
}>

const expiry = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

export function RecoveryPanel({ jobs, onReview }: Props) {
  const [entries, setEntries] = useState<RecoveryEntry[] | null>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion((value) => value + 1)

  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    listRecoveries(controller.signal).then(
      (items) => {
        if (controller.signal.aborted) return
        setEntries(items)
        if (items.length)
          timer = window.setTimeout(
            refresh,
            Math.max(1000, items[0].expiresAt - Date.now() + 50),
          )
      },
      () => {
        if (!controller.signal.aborted) setEntries(null)
      },
    )
    const visible = () => {
      if (!document.hidden) refresh()
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [version])

  async function discard(entry: RecoveryEntry) {
    setBusy(true)
    setError('')
    const removed = await discardRecovery(
      entry.pageUrl ?? `/vod/videos/${entry.id}`,
      entry.saved,
    )
    if (!removed) setError('Saved progress changed or is in use.')
    else {
      const ready = downloadManager
        .getSnapshot()
        .jobs.find(
          (job) =>
            job.status === 'ready' &&
            job.clipId === entry.id &&
            job.vod?.recovery?.saved,
        )
      if (ready) downloadManager.remove(ready.id)
    }
    setBusy(false)
    refresh()
  }

  const page = getVodFromHref(window.location.href)
  const totalBytes = entries?.reduce((sum, item) => sum + item.bytes, 0) ?? 0
  return (
    <section className="ke-recovery">
      <header>
        {entries === null ? (
          <p className="ke-download-message is-error" role="alert">
            Browser storage unavailable.
          </p>
        ) : (
          <strong role="status">
            {!entries
              ? 'Checking saved downloads…'
              : entries.length
                ? `${entries.length} interrupted · ${formatBytes(totalBytes)} on disk`
                : 'No interrupted downloads'}
          </strong>
        )}
        <Button
          density="compact"
          disabled={busy}
          onClick={() => {
            setError('')
            refresh()
          }}
        >
          Refresh
        </Button>
      </header>
      {error && (
        <p className="ke-download-message is-error" role="alert">
          {error}
        </p>
      )}
      {entries?.map((entry) => {
        const { id, saved, bytes, expiresAt } = entry
        const url =
          entry.pageUrl ?? (page?.id === id ? page.pageUrl : undefined)
        const active = jobs.some(
          (job) =>
            job.isVod &&
            job.clipId === id &&
            ['queued', 'active', 'inspecting', 'choosing'].includes(job.status),
        )
        return (
          <article key={id}>
            <div className="ke-recovery__item">
              <strong>{saved.title || saved.channel || `VOD ${id}`}</strong>
              <span>
                {saved.channel && saved.title ? `${saved.channel} · ` : ''}
                {saved.quality} · {formatSavedRange(saved.from, saved.to)}
              </span>
              <progress
                className="ke-download-progress__bar"
                aria-label="Segments saved"
                value={saved.completed}
                max={saved.total}
              />
              <span>
                {saved.completed} / {saved.total} segments ·{' '}
                {formatBytes(bytes)} · Expires{' '}
                <time dateTime={new Date(expiresAt).toISOString()}>
                  {expiry.format(expiresAt)}
                </time>
              </span>
              {!url && <span>Resume from the original replay.</span>}
            </div>
            <div className="ke-download-actions">
              <RecoveryActions
                key={`${version}-${expiresAt}`}
                compact
                disabled={busy || active}
                onDiscard={() => void discard(entry)}
              >
                <Button
                  density="compact"
                  tone="primary"
                  disabled={!url || active || busy}
                  onClick={() => {
                    if (url) onReview(downloadManager.inspectVod(id, url, true))
                  }}
                >
                  {active ? 'In use' : 'Resume…'}
                </Button>
              </RecoveryActions>
            </div>
          </article>
        )
      })}
    </section>
  )
}
