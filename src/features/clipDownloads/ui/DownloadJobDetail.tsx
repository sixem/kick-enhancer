import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'

import { getPlayhead } from '../integration/playhead'
import { getSavePicker } from '../manager/diskOutput'
import { Button, SelectBox, TextField, Toggle } from '../../../components/forms'
import { LoadingSpinnerIcon } from '../../../icons'
import {
  formatBytes,
  formatDuration,
  formatTimestamp,
  formatRangeError,
  formatFetchingStatus,
  formatPhase,
} from './downloadFormatting'
import { RecoveryActions } from './RecoveryActions'
import {
  downloadManager,
  getDownloadProgress,
  type DownloadJobSnapshot,
} from '../manager/downloadManager'

const CLIP_DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
const COUNT_FORMATTER = new Intl.NumberFormat()

type DownloadJobDetailProps = Readonly<{
  job: DownloadJobSnapshot
  onRemove: (jobId: string) => void
}>

export function DownloadJobDetail({ job, onRemove }: DownloadJobDetailProps) {
  if (job.status === 'inspecting') {
    return (
      <section
        aria-live="polite"
        className="ke-download-detail-loading"
        role="status"
      >
        <LoadingSpinnerIcon class="ke-icon ke-download-detail-loading__icon ke-icon--spinner" />
        <p>{job.isVod ? 'Loading VOD…' : 'Loading clip…'}</p>
        {job.isVod ? (
          <Button onClick={() => downloadManager.cancel(job.id)}>Cancel</Button>
        ) : null}
      </section>
    )
  }

  const title = job.title ?? (job.isVod ? 'KICK VOD' : 'KICK clip')
  return (
    <article className={`ke-download-detail${job.isVod ? ' is-vod' : ''}`}>
      <section
        className={`ke-download-detail__summary${
          job.thumbnailUrl ? '' : ' has-no-thumbnail'
        }`}
      >
        {job.thumbnailUrl ? (
          <div className="ke-download-detail__thumbnail-frame">
            <img
              alt=""
              className="ke-download-detail__thumbnail"
              referrerPolicy="no-referrer"
              src={job.thumbnailUrl}
            />
          </div>
        ) : null}
        <div className="ke-download-detail__overview">
          <header className="ke-download-detail__header">
            <div className="ke-download-detail__identity">
              {job.category || job.publishedAt ? (
                <div className="ke-download-detail__context">
                  {job.category ? (
                    <span className="ke-download-detail__category">
                      {job.category}
                    </span>
                  ) : null}
                  {job.publishedAt ? (
                    <time dateTime={new Date(job.publishedAt).toISOString()}>
                      {CLIP_DATE_FORMATTER.format(job.publishedAt)}
                    </time>
                  ) : null}
                </div>
              ) : null}
              <h3 className="ke-download-detail__title">
                {job.channel ? (
                  <a
                    className="ke-download-detail__title-link"
                    href={
                      job.isVod
                        ? job.pageUrl
                        : `https://kick.com/${encodeURIComponent(job.channel)}/clips/${encodeURIComponent(job.clipId)}`
                    }
                    rel="noreferrer"
                    target="_blank"
                  >
                    {title}
                  </a>
                ) : (
                  title
                )}
              </h3>
              <p className="ke-download-detail__metadata">
                {job.channel ? (
                  <a
                    className="ke-download-detail__channel"
                    href={`https://kick.com/${encodeURIComponent(job.channel)}`}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {job.channel}
                  </a>
                ) : (
                  'Unknown channel'
                )}
                {job.creator ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="ke-download-detail__separator"
                    >
                      –
                    </span>
                    <span>
                      Clipped by{' '}
                      <a
                        className="ke-download-detail__creator"
                        href={`https://kick.com/${encodeURIComponent(job.creator)}`}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {job.creator}
                      </a>
                    </span>
                  </>
                ) : null}
              </p>
            </div>
          </header>

          {job.media ? <MediaFacts job={job} /> : null}
        </div>
      </section>

      {job.status === 'ready' ? (
        <ReadyView job={job} onRemove={onRemove} />
      ) : null}

      {job.status === 'choosing' ? (
        <StatusPanel message="Choosing file…" />
      ) : null}
      {job.status === 'queued' ? (
        <StatusPanel
          message={
            job.queuePosition ? `Queued · #${job.queuePosition}` : 'Queued'
          }
        >
          {(job.queuePosition ?? 0) > 1 && (
            <Button onClick={() => downloadManager.moveQueued(job.id, -1)}>
              Move up
            </Button>
          )}
          {job.canMoveDown && (
            <Button onClick={() => downloadManager.moveQueued(job.id, 1)}>
              Move down
            </Button>
          )}
          <Button onClick={() => downloadManager.cancel(job.id)}>Cancel</Button>
        </StatusPanel>
      ) : null}

      {job.status === 'active' ? <ActiveView job={job} /> : null}

      {job.status === 'completed' ? (
        <TerminalView
          job={job}
          message={
            job.savedToDisk
              ? `Saved ${job.filename}`
              : `Sent to browser downloads · ${job.filename}`
          }
          onRemove={onRemove}
          primaryLabel="Download again"
        />
      ) : null}

      {job.status === 'failed' ? (
        <TerminalView
          job={job}
          message={job.error?.message ?? 'Download failed.'}
          onRemove={onRemove}
          primaryLabel="Retry"
        />
      ) : null}

      {job.status === 'cancelled' ? (
        <TerminalView
          job={job}
          message="Download cancelled."
          onRemove={onRemove}
          primaryLabel="Retry"
        />
      ) : null}
    </article>
  )
}

function ReadyView({ job, onRemove }: DownloadJobDetailProps) {
  const resume = !!job.vod?.recovery?.saved
  const submit = (
    <Button
      tone="primary"
      type="submit"
      disabled={job.isVod && (!job.vod?.range || job.vod.changed)}
    >
      {resume ? 'Resume MP4' : 'Download MP4'}
    </Button>
  )

  return (
    <form
      className="ke-download-ready"
      onSubmit={(event) => {
        event.preventDefault()
        downloadManager.requestDownload(job.id)
      }}
    >
      {job.vod ? <VodFields job={job} /> : null}
      <TextField
        label="File name"
        maxLength={180}
        onValueChange={(value) => downloadManager.updateBasename(job.id, value)}
        suffix=".mp4"
        value={job.basename}
      />

      <div className="ke-download-actions">
        {resume ? (
          <RecoveryActions
            key={job.id}
            onDiscard={() => void downloadManager.discardProgress(job.id)}
          >
            {submit}
          </RecoveryActions>
        ) : (
          <>
            {submit}
            {!job.isVod && getSavePicker() ? (
              <Button
                onClick={() => downloadManager.requestDownload(job.id, true)}
              >
                Save as…
              </Button>
            ) : null}
            <Button onClick={() => onRemove(job.id)}>Remove</Button>
          </>
        )}
      </div>
      {job.error ? (
        <p role="alert" className="ke-download-message is-error">
          {job.error.message}
        </p>
      ) : null}
    </form>
  )
}

function VodTime({
  job,
  field,
}: Readonly<{ job: DownloadJobSnapshot; field: 'from' | 'to' }>) {
  const [unavailable, setUnavailable] = useState(false)
  const vod = job.vod
  if (!vod) return null
  const saved = vod.recovery?.saved
  const label = field === 'from' ? 'Start' : 'End'
  function update(value: string) {
    setUnavailable(false)
    downloadManager.updateVod(job.id, { [field]: value })
  }
  return (
    <div className="ke-vod-time">
      <TextField
        label={label}
        disabled={!!saved}
        maxLength={9}
        placeholder={
          field === 'from' ? '0:00:00' : formatTimestamp(vod.duration)
        }
        value={vod[field]}
        onValueChange={update}
      />
      {!saved && (
        <Button
          density="compact"
          aria-label={`Set ${label.toLowerCase()} to current playback time`}
          onClick={() => {
            const time = getPlayhead(document, job.pageUrl, vod.duration, field)
            if (time === undefined) setUnavailable(true)
            else update(time)
          }}
        >
          Use current
        </Button>
      )}
      {unavailable && (
        <p role="alert" className="ke-download-message is-error">
          Playback position unavailable.
        </p>
      )}
    </div>
  )
}

function VodFields({ job }: Readonly<{ job: DownloadJobSnapshot }>) {
  const vod = job.vod
  if (!vod) return null
  const saved = vod.recovery?.saved
  return (
    <div className="ke-vod-fields">
      <SelectBox
        label="Quality"
        disabled={!!saved}
        value={vod.quality}
        options={vod.choices.map(({ label }) => ({ label, value: label }))}
        onValueChange={(quality) =>
          downloadManager.updateVod(job.id, { quality })
        }
      />
      <VodTime key={`start-${job.id}`} job={job} field="from" />
      <VodTime key={`end-${job.id}`} job={job} field="to" />
      {vod.changed ? (
        <p className="ke-download-message is-error" role="alert">
          Replay changed. Discard progress to start over.
        </p>
      ) : saved ? (
        <p className="ke-download-message" role="status">
          {saved.completed} / {saved.total} segments saved
        </p>
      ) : vod.range ? (
        <div className="ke-vod-options">
          <p className="ke-download-message">
            {vod.from.trim() || vod.to.trim()
              ? `MP4 · ${formatTimestamp(vod.range.start)} – ${formatTimestamp(vod.range.end)}`
              : 'Full VOD'}
            {!getSavePicker() ? ' · Temporary browser storage' : ''}
            {!vod.canRecover ? ' · Resume unavailable' : ''}
          </p>
          {vod.canRecover ? (
            <Toggle
              label="Resume after reload"
              checked={vod.keepProgress}
              onCheckedChange={(keepProgress) =>
                downloadManager.updateVod(job.id, { keepProgress })
              }
              description={`24h · ≈${formatBytes(job.media?.estimatedBytes ?? 0)} extra disk space`}
            />
          ) : null}
        </div>
      ) : (
        <p className="ke-download-message is-error" role="alert">
          {formatRangeError(vod.from, vod.to, vod.duration)}
        </p>
      )}
    </div>
  )
}

function ActiveView({ job }: Readonly<{ job: DownloadJobSnapshot }>) {
  const { total, value, percentage } = getDownloadProgress(job)
  const phaseLabel = job.retrying
    ? `Retrying · ${job.retrying}/2`
    : job.phase === 'finalizing'
      ? formatPhase(job.phase)
      : job.paused
        ? 'Paused'
        : job.isVod || job.phase === 'fetching'
          ? formatFetchingStatus(job, Date.now())
          : formatPhase(job.phase)

  return (
    <section className="ke-download-active">
      <div className="ke-download-progress">
        <div className="ke-download-progress__heading">
          <span>{phaseLabel}</span>
          <span>
            {formatBytes(job.writtenBytes)}
            {job.media?.sourceBytes && !job.isVod
              ? ` of ${formatBytes(job.media.sourceBytes)}`
              : ''}
            {percentage !== undefined ? ` · ${percentage.toFixed(1)}%` : null}
          </span>
        </div>
        <progress
          aria-label="Download progress"
          className="ke-download-progress__bar"
          max={total ?? undefined}
          value={total ? value : undefined}
        />
        {job.recoveryUnavailable ? (
          <p role="status" className="ke-download-message">
            Progress is no longer being saved.
          </p>
        ) : job.vod?.canRecover &&
          job.vod.keepProgress &&
          job.phase !== 'finalizing' ? (
          <p className="ke-download-message">Cancel clears saved progress.</p>
        ) : null}
      </div>
      <div className="ke-download-actions">
        {job.isVod && job.phase !== 'finalizing' ? (
          <Button onClick={() => downloadManager.togglePause(job.id)}>
            {job.paused ? 'Resume' : 'Pause'}
          </Button>
        ) : null}
        <Button
          tone="danger"
          disabled={job.phase === 'finalizing'}
          onClick={() => downloadManager.cancel(job.id)}
        >
          Cancel
        </Button>
      </div>
    </section>
  )
}

function TerminalView({
  job,
  message,
  onRemove,
  primaryLabel,
}: DownloadJobDetailProps &
  Readonly<{
    message: string
    primaryLabel: string
  }>) {
  return (
    <StatusPanel error={job.status === 'failed'} message={message}>
      <Button
        className="ke-button--primary"
        onClick={() => downloadManager.retry(job.id)}
      >
        {primaryLabel}
      </Button>
      <Button onClick={() => onRemove(job.id)}>Remove</Button>
    </StatusPanel>
  )
}

function MediaFacts({ job }: Readonly<{ job: DownloadJobSnapshot }>) {
  const media = job.media

  if (!media) {
    return null
  }

  return (
    <dl className="ke-download-facts">
      <div>
        <dt>Duration</dt>
        <dd>{formatDuration(media.duration)}</dd>
      </div>
      <div>
        <dt>{media.estimatedBytes ? 'Estimated size' : 'Download size'}</dt>
        <dd>
          {media.estimatedBytes
            ? formatBytes(media.estimatedBytes)
            : media.sourceBytes
              ? formatBytes(media.sourceBytes)
              : 'Unknown'}
        </dd>
      </div>
      {job.viewCount !== undefined ? (
        <div>
          <dt>Views</dt>
          <dd>{COUNT_FORMATTER.format(job.viewCount)}</dd>
        </div>
      ) : null}
      {job.likeCount !== undefined ? (
        <div>
          <dt>Likes</dt>
          <dd>{COUNT_FORMATTER.format(job.likeCount)}</dd>
        </div>
      ) : null}
    </dl>
  )
}

function StatusPanel({
  children,
  error = false,
  message,
}: Readonly<{
  children?: ComponentChildren
  error?: boolean
  message: string
}>) {
  return (
    <section className="ke-download-status">
      <p
        className={`ke-download-message${error ? ' is-error' : ''}`}
        role={error ? 'alert' : 'status'}
      >
        {message}
      </p>
      {children ? <div className="ke-download-actions">{children}</div> : null}
    </section>
  )
}
