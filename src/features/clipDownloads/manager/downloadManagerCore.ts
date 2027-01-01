import { delay } from '../delay.ts'
import {
  createDefaultBasename,
  createMp4Filename,
  withRange,
  sanitizeBasename,
} from './filename.ts'
import {
  discardRecovery,
  inspectRecovery,
  rangeSignature,
  withVodRecovery,
  type RecoveryInfo,
  type SegmentCache,
} from './vodRecovery.ts'
import type { DiskDestination } from './diskOutput.ts'
import { selectVodRange } from '../media/vod.ts'
import type { DownloadProgress } from '../media/mediaPipeline'
import {
  summarizeMediaPlan,
  type ClipInspection,
  type MediaPlan,
  type MediaSummary,
  type VodQuality,
  type VodSource,
} from '../media/mediaTypes.ts'
import type { OutputSink } from './outputSinks.ts'
import { ClipDownloadError, toDisplayError } from '../errors.ts'

export type DownloadJobStatus =
  | 'active'
  | 'choosing'
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'inspecting'
  | 'queued'
  | 'ready'

type VodSettings = Readonly<{
  choices: readonly VodQuality[]
  quality: string
  duration: number
  from: string
  to: string
  recovery?: RecoveryInfo
  keepProgress: boolean
  canRecover: boolean
  changed?: boolean
  range?: ReturnType<typeof selectVodRange>
}>

type DownloadJobData = {
  isVod: boolean
  vod?: VodSettings
  retrying?: number
  paused?: boolean
  restoredSegments?: number
  recoveryUnavailable?: boolean
  savedToDisk?: boolean
  acknowledged: boolean
  basename: string
  category?: string
  channel?: string
  clipId: string
  completedSegments: number
  completedAt?: number
  createdAt: number
  creator?: string
  error?: Readonly<{
    code: string
    message: string
  }>
  fetchedBytes: number
  filename: string
  id: string
  likeCount?: number
  media?: MediaSummary
  pageUrl: string
  phase?: DownloadProgress['phase'] | 'inspecting' | 'finalizing'
  processedBytes: number
  publishedAt?: number
  startedAt?: number
  status: DownloadJobStatus
  thumbnailUrl?: string
  title?: string
  viewCount?: number
  writtenBytes: number
}

export type DownloadJobSnapshot = Readonly<
  DownloadJobData & {
    canMoveDown?: boolean
    queuePosition?: number
  }
>

export type DownloadSnapshot = Readonly<{
  jobs: readonly DownloadJobSnapshot[]
}>

// A replay's output size is only an estimate. Count complete segments for
// replays and segmented clips that have no exact byte length.
export function getDownloadProgress(job: DownloadJobSnapshot) {
  const media = job.media
  const bySegment =
    job.isVod ||
    (media?.kind === 'hls-ts' &&
      !media.sourceBytes &&
      media.logicalSegmentCount > 1)
  const total = bySegment ? media?.logicalSegmentCount : media?.sourceBytes
  const value = bySegment ? job.completedSegments : job.writtenBytes
  const percentage = total ? Math.min(100, (value * 100) / total) : undefined
  return { total, value, percentage }
}

export type DownloadActivitySummary = Readonly<{
  progress?: Readonly<{ percent: number; paused: boolean }>
  activeCount: number
  attention: boolean
  error: boolean
  queuedCount: number
  visible: boolean
}>

type MutableJob = DownloadJobData

type JobRuntime = {
  abortController?: AbortController
  // Invalidates callbacks belonging to a cancelled or retried attempt.
  generation: number
  customBasename?: boolean
  downloadRequested?: boolean
  plan?: MediaPlan
  destination?: DiskDestination
  pausedAt?: number
  resume?: () => void
  progressTimer?: ReturnType<typeof setTimeout>
  sink?: OutputSink
}

export type DownloadManagerDependencies = Readonly<{
  chooseDestination: (
    filename: string,
    estimatedBytes: number,
  ) => Promise<DiskDestination>
  inspectVod: (
    id: string,
    signal: AbortSignal,
    options: {
      pageUrl: string
      quality?: string
      preferredQuality?: string
      source?: VodSource
    },
  ) => Promise<ClipInspection>
  createBlobSink: (filename: string) => OutputSink
  downloadMediaPlan: (
    plan: MediaPlan,
    sink: OutputSink,
    signal: AbortSignal,
    options: Readonly<{
      cache?: SegmentCache
      onProgress: (progress: DownloadProgress) => void
      waitIfPaused: () => Promise<void>
    }>,
  ) => Promise<void>
  inspectClip: (
    clipId: string,
    signal: AbortSignal,
    options: Readonly<{
      pageUrl: string
    }>,
  ) => Promise<ClipInspection>
  now: () => number
}>

const TERMINAL_STATUSES = new Set<DownloadJobStatus>([
  'cancelled',
  'completed',
  'failed',
])
const REMOVABLE_STATUSES = new Set<DownloadJobStatus>([
  ...TERMINAL_STATUSES,
  'ready',
])
const ACTIVE_STATUSES = new Set<DownloadJobStatus>([
  'active',
  'inspecting',
  'choosing',
])
const MAX_INSPECTIONS = 2
const PROGRESS_INTERVAL_MS = 100
const EMPTY_ACTIVITY_SUMMARY: DownloadActivitySummary = {
  activeCount: 0,
  attention: false,
  error: false,
  queuedCount: 0,
  visible: false,
}
let nextJobNumber = 1

export function createDownloadManager(
  dependencies: DownloadManagerDependencies,
) {
  const jobs = new Map<string, MutableJob>()
  const runtimes = new Map<string, JobRuntime>()
  const listeners = new Set<() => void>()
  const inspectionQueue: string[] = []
  const mediaQueue: string[] = []
  let activeInspections = 0
  let activitySummary = EMPTY_ACTIVITY_SUMMARY
  let snapshot: DownloadSnapshot = {
    jobs: [],
  }
  const reserved = new Set<string>()
  let maxDownloads = 1
  let retryClips = false

  function publish() {
    rebuildPublishedViews()

    for (const listener of listeners) {
      listener()
    }
  }

  function getSnapshot(): DownloadSnapshot {
    return snapshot
  }

  function rebuildPublishedViews() {
    const queuePositions = new Map<string, number>()
    let progress: DownloadActivitySummary['progress']
    let activeCount = 0
    let attention = false
    let error = false
    let queuedCount = 0

    for (let index = 0; index < mediaQueue.length; index += 1) {
      const jobId = mediaQueue[index]

      if (jobId) {
        queuePositions.set(jobId, index + 1)
      }
    }

    const snapshotJobs = [...jobs.values()].map((job) => {
      if (ACTIVE_STATUSES.has(job.status)) {
        activeCount += 1
      }

      // A paused replay must not hide an active clip in the top bar.
      if (
        job.status === 'active' &&
        (!progress || (progress.paused && !job.paused))
      ) {
        const { percentage } = getDownloadProgress(job)
        if (percentage !== undefined)
          progress = { percent: Math.floor(percentage), paused: !!job.paused }
      }

      if (job.status === 'queued') {
        queuedCount += 1
      }

      if (
        job.status === 'ready' ||
        (TERMINAL_STATUSES.has(job.status) && !job.acknowledged)
      ) {
        attention = true
      }

      if (job.status === 'failed' && !job.acknowledged) {
        error = true
      }

      return {
        ...job,
        canMoveDown: job.status === 'queued' && job.id !== mediaQueue.at(-1),
        queuePosition:
          job.status === 'queued' ? queuePositions.get(job.id) : undefined,
      }
    })
    const nextActivitySummary: DownloadActivitySummary = {
      ...(progress && { progress }),
      activeCount,
      attention,
      error,
      queuedCount,
      visible: activeCount > 0 || queuedCount > 0 || attention,
    }

    snapshot = {
      jobs: snapshotJobs,
    }

    if (!activitySummariesEqual(activitySummary, nextActivitySummary)) {
      activitySummary = nextActivitySummary
    }
  }

  function inspectClip(clipId: string, pageUrl = window.location.href) {
    return inspect(clipId, pageUrl, false)
  }

  function inspectVod(id: string, pageUrl: string, refreshRecovery = false) {
    if (refreshRecovery) {
      // Another tab may have populated the cache since this form opened.
      const existing = [...jobs.values()].find(
        (job) => job.isVod && job.clipId === id && job.status === 'ready',
      )
      if (existing) {
        const runtime = getRuntime(existing.id)
        runtime.plan = undefined
        existing.phase = 'inspecting'
        existing.status = 'inspecting'
        inspectionQueue.push(existing.id)
        publish()
        drainInspectionQueue()
        return existing.id
      }
    }
    return inspect(id, pageUrl, true)
  }

  function inspect(clipId: string, pageUrl: string, isVod: boolean) {
    const existing = [...jobs.values()].find(
      (job) =>
        job.isVod === isVod &&
        job.clipId === clipId &&
        !TERMINAL_STATUSES.has(job.status),
    )

    if (existing) {
      return existing.id
    }

    const id = createJobId()
    const job: MutableJob = {
      isVod,
      acknowledged: false,
      basename: clipId,
      clipId,
      completedSegments: 0,
      createdAt: dependencies.now(),
      fetchedBytes: 0,
      filename: `${clipId}.mp4`,
      id,
      pageUrl,
      phase: 'inspecting',
      processedBytes: 0,
      status: 'inspecting',
      writtenBytes: 0,
    }
    jobs.set(id, job)
    runtimes.set(id, {
      generation: 0,
    })
    inspectionQueue.push(id)
    publish()
    drainInspectionQueue()
    return id
  }

  function drainInspectionQueue() {
    while (activeInspections < MAX_INSPECTIONS && inspectionQueue.length > 0) {
      const jobId = inspectionQueue.shift()
      const job = jobId ? jobs.get(jobId) : undefined

      if (!job || job.status !== 'inspecting') {
        continue
      }

      activeInspections += 1
      void runInspection(job).finally(() => {
        activeInspections -= 1
        drainInspectionQueue()
      })
    }
  }

  async function runInspection(job: MutableJob) {
    const runtime = getRuntime(job.id)
    const generation = runtime.generation + 1
    const abortController = new AbortController()
    runtime.generation = generation
    runtime.abortController = abortController

    try {
      const recovery =
        job.isVod && !runtime.plan
          ? await inspectRecovery(job.pageUrl)
          : job.vod?.recovery
      const saved = recovery?.saved
      if (!isCurrent(job.id, generation)) return
      const inspection = job.isVod
        ? await dependencies.inspectVod(job.clipId, abortController.signal, {
            pageUrl: job.pageUrl,
            quality: saved ? undefined : job.vod?.quality,
            preferredQuality: saved?.quality,
            source:
              runtime.plan?.kind === 'hls-ts'
                ? runtime.plan.vod?.source
                : undefined,
          })
        : await dependencies.inspectClip(job.clipId, abortController.signal, {
            pageUrl: job.pageUrl,
          })

      if (!isCurrent(job.id, generation)) {
        return
      }

      const { plan } = inspection
      let changed = false
      if (saved && plan.kind === 'hls-ts' && plan.vod) {
        const range = selectVodRange(plan, saved.from, saved.to)
        changed =
          !range ||
          plan.vod.source.choices[plan.vod.selected].label !== saved.quality ||
          range.last - range.first !== saved.total ||
          (await rangeSignature({
            ...plan,
            segments: plan.segments.slice(range.first, range.last),
          })) !== saved.signature
        if (!isCurrent(job.id, generation)) return
      }
      applyInspection(job, runtime, inspection, recovery, changed)
      if (runtime.downloadRequested) {
        requestDownload(job.id)
      } else {
        publish()
      }
    } catch (error) {
      if (!isCurrent(job.id, generation)) {
        return
      }

      const displayError = toDisplayError(error)
      job.phase = undefined
      // If changing quality failed, let the user keep the last working
      // playlist and range instead of stranding the job on the bad variant.
      if (job.vod && runtime.plan?.kind === 'hls-ts' && runtime.plan.vod) {
        const { source, selected } = runtime.plan.vod
        job.vod = { ...job.vod, quality: source.choices[selected].label }
        updateRange(job, runtime.plan)
        job.status = 'ready'
        job.error = {
          code: displayError.code,
          message: 'Quality unavailable. Kept the previous selection.',
        }
        publish()
        return
      }
      job.status = displayError.code === 'cancelled' ? 'cancelled' : 'failed'
      job.error = displayError.code === 'cancelled' ? undefined : displayError
      job.completedAt = dependencies.now()
      job.acknowledged = false
      publish()
    } finally {
      if (isCurrent(job.id, generation)) {
        runtime.abortController = undefined
      }
    }
  }

  function applyInspection(
    job: MutableJob,
    runtime: JobRuntime,
    inspection: ClipInspection,
    recovery?: RecoveryInfo,
    changed = false,
  ) {
    const { metadata, plan } = inspection
    const basename = job.media
      ? job.basename
      : createDefaultBasename({
          channel: metadata.channel,
          clipId: job.clipId,
          title: metadata.title,
        })
    const media = summarizeMediaPlan(plan)
    runtime.plan = plan
    job.basename = basename
    job.category = metadata.category
    job.channel = metadata.channel
    job.title = metadata.title
    job.creator = metadata.creator
    job.error = undefined
    job.filename = createMp4Filename(basename, job.clipId)
    job.likeCount = metadata.likeCount
    job.media = {
      ...media,
      duration: media.duration ?? metadata.duration,
    }
    if (job.isVod) {
      if (plan.kind !== 'hls-ts' || !plan.vod)
        throw new Error('Invalid replay plan')
      job.vod = {
        choices: plan.vod.source.choices,
        quality: plan.vod.source.choices[plan.vod.selected].label,
        duration: plan.duration,
        from: recovery?.saved?.from ?? job.vod?.from ?? '',
        to: recovery?.saved?.to ?? job.vod?.to ?? '',
        recovery,
        changed,
        keepProgress: !!recovery?.saved || (job.vod?.keepProgress ?? true),
        canRecover: false,
      }
      updateRange(job, plan)
    }
    job.pageUrl = metadata.pageUrl
    job.phase = undefined
    job.publishedAt = metadata.publishedAt
    job.status = 'ready'
    job.thumbnailUrl = metadata.thumbnailUrl
    job.viewCount = metadata.viewCount
    job.acknowledged = false
  }

  function updateBasename(jobId: string, value: string) {
    const job = jobs.get(jobId)

    if (!job || job.status !== 'ready') {
      return
    }

    getRuntime(jobId).customBasename = true
    job.basename = value
    job.filename = createMp4Filename(value, job.clipId)
    publish()
  }

  function updateRange(job: MutableJob, plan: MediaPlan) {
    if (!job.vod || plan.kind !== 'hls-ts' || !plan.vod) return
    const { from, to } = job.vod
    const range = selectVodRange(plan, from, to)
    if (!getRuntime(job.id).customBasename) {
      const basename = createDefaultBasename(job)
      job.basename =
        range && (from.trim() || to.trim())
          ? withRange(basename, range.start, range.end)
          : basename
      job.filename = createMp4Filename(job.basename, job.clipId)
    }
    const duration = range?.duration ?? plan.duration
    const count = range ? range.last - range.first : plan.segments.length
    const estimatedBytes = Math.ceil(
      (duration * plan.vod.source.choices[plan.vod.selected].bandwidth) / 8,
    )
    // Chrome can report fixed headroom regardless of actual space. A direct
    // export can keep going if the cache fills. A temporary MP4 shares its quota.
    const recovery = job.vod.recovery
    const canRecover =
      !!recovery &&
      (!!recovery.saved ||
        (recovery.direct
          ? recovery.availableBytes > 0
          : recovery.availableBytes >= 2 * estimatedBytes))
    job.vod = { ...job.vod, range, canRecover }
    job.media = {
      kind: 'hls-ts',
      duration,
      logicalSegmentCount: count,
      uniqueSourceObjectCount: count,
      estimatedBytes,
    }
  }

  function updateVod(
    jobId: string,
    change: Partial<
      Pick<VodSettings, 'from' | 'to' | 'quality' | 'keepProgress'>
    >,
  ) {
    const job = jobs.get(jobId)
    const runtime = runtimes.get(jobId)
    if (job?.status !== 'ready' || !job.vod || !runtime?.plan) return
    if (job.vod.recovery?.saved) return
    const quality = change.quality
    if (
      quality !== undefined &&
      !job.vod.choices.some((choice) => choice.label === quality)
    )
      return
    job.error = undefined
    const previous = job.vod.quality
    job.vod = { ...job.vod, ...change }
    if (quality !== undefined && quality !== previous) {
      job.status = 'inspecting'
      job.phase = 'inspecting'
      inspectionQueue.push(jobId)
      publish()
      drainInspectionQueue()
      return
    }
    updateRange(job, runtime.plan)
    publish()
  }

  async function discardProgress(jobId: string) {
    const job = jobs.get(jobId)
    const runtime = runtimes.get(jobId)
    const saved = job?.vod?.recovery?.saved
    if (job?.status !== 'ready' || !saved || !runtime) return
    const generation = ++runtime.generation
    job.status = 'inspecting'
    publish()
    const removed = await discardRecovery(job.pageUrl, saved)
    if (!isCurrent(jobId, generation)) return
    if (!removed) {
      job.status = 'ready'
      job.error = {
        code: 'file-write',
        message: 'Could not discard progress. Check other tabs for this VOD.',
      }
      publish()
      return
    }
    runtime.plan = undefined
    job.vod = undefined
    job.phase = 'inspecting'
    inspectionQueue.push(jobId)
    publish()
    drainInspectionQueue()
  }

  function togglePause(jobId: string) {
    const job = jobs.get(jobId)
    const runtime = runtimes.get(jobId)
    if (
      !job?.isVod ||
      job.status !== 'active' ||
      job.phase === 'finalizing' ||
      !runtime
    )
      return
    if (job.paused) {
      if (job.startedAt !== undefined && runtime.pausedAt !== undefined) {
        job.startedAt += dependencies.now() - runtime.pausedAt
      }
      runtime.pausedAt = undefined
      runtime.resume?.()
      runtime.resume = undefined
    } else {
      runtime.pausedAt = dependencies.now()
    }
    job.paused = !job.paused
    publish()
  }

  function requestDownload(jobId: string, saveAs = false) {
    const job = jobs.get(jobId)
    const runtime = runtimes.get(jobId)

    if (!job || !runtime || job.status !== 'ready' || !runtime.plan) {
      return
    }

    job.basename = sanitizeBasename(job.basename, job.clipId)
    job.filename = createMp4Filename(job.basename, job.clipId)
    job.error = undefined
    if (job.isVod || saveAs) {
      if (job.isVod && (!job.vod?.range || job.vod.changed)) return
      void prepareDiskDownload(job, runtime)
      return
    }
    runtime.downloadRequested = true
    enqueueMedia(job)
  }

  async function prepareDiskDownload(job: MutableJob, runtime: JobRuntime) {
    const generation = ++runtime.generation
    job.status = 'choosing'
    publish()
    try {
      const destination = await dependencies.chooseDestination(
        job.filename,
        job.media?.estimatedBytes ?? 0,
      )
      if (!isCurrent(job.id, generation)) return
      // Reserve before the first async comparison. Two pickers resolving
      // together must not queue two writes to the same file.
      const handle = destination.handle
      const handles = handle
        ? [...runtimes.values()].map((other) => other.destination?.handle)
        : []
      runtime.destination = destination
      if (handle) {
        for (const other of handles) {
          if (!other) continue
          if (handle === other || (await handle.isSameEntry(other))) {
            throw new ClipDownloadError(
              'file-write',
              'Another download is using this file. Choose a different file.',
            )
          }
          if (!isCurrent(job.id, generation)) return
        }
      }
      runtime.downloadRequested = false
      job.filename = destination.filename
      job.savedToDisk = !destination.temporary
      enqueueMedia(job)
    } catch (error) {
      if (!isCurrent(job.id, generation)) return
      runtime.destination = undefined
      const displayError = toDisplayError(error)
      job.status = 'ready'
      job.error = displayError.code === 'cancelled' ? undefined : displayError
      publish()
    }
  }

  function enqueueMedia(job: MutableJob) {
    const jobId = job.id
    job.status = 'queued'
    mediaQueue.push(jobId)
    advanceMediaQueue()
    if (job.status === 'queued') publish()
  }

  async function startReservedJob(jobId: string) {
    const job = jobs.get(jobId)
    const runtime = runtimes.get(jobId)

    if (!job || !runtime || !runtime.plan || !reserved.has(jobId)) {
      return
    }

    const abortController = new AbortController()
    const generation = runtime.generation + 1
    runtime.abortController = abortController
    runtime.generation = generation
    job.acknowledged = false
    job.completedAt = undefined
    job.completedSegments = 0
    job.error = undefined
    job.fetchedBytes = 0
    job.phase = 'fetching'
    job.restoredSegments = 0
    job.recoveryUnavailable = false
    job.processedBytes = 0
    job.paused = false
    job.startedAt = dependencies.now()
    job.retrying = undefined
    job.status = 'active'
    job.writtenBytes = 0
    try {
      let plan = runtime.plan
      if (job.isVod) {
        const range = job.vod?.range
        if (
          !runtime.destination ||
          !range ||
          plan.kind !== 'hls-ts' ||
          !plan.vod
        )
          throw new Error('Missing replay destination or range')
        plan = {
          ...plan,
          segments: plan.segments.slice(range.first, range.last),
          duration: range.duration,
        }
      }
      const destination = runtime.destination
      publish()
      if (!isCurrent(jobId, generation)) return
      const run = async (cache?: SegmentCache) => {
        if (!isCurrent(jobId, generation)) return
        const sink = destination
          ? await destination.open()
          : dependencies.createBlobSink(job.filename)
        if (!isCurrent(jobId, generation)) {
          await sink.abort()
          return
        }
        runtime.sink = sink
        const waitIfPaused = async () => {
          while (job.paused && isCurrent(jobId, generation)) {
            await new Promise<void>((resolve) => {
              runtime.resume = resolve
            })
          }
        }
        await dependencies.downloadMediaPlan(
          plan,
          sink,
          abortController.signal,
          {
            cache,
            waitIfPaused,
            onProgress: (progress) => {
              publishProgress(jobId, generation, progress)
            },
          },
        )
        // A pause can arrive during the final segment or checkpoint.
        if (job.paused) await waitIfPaused()
        if (!isCurrent(jobId, generation)) return
        job.phase = 'finalizing'
        publish()
        await sink.close()
      }

      if (
        job.vod?.keepProgress &&
        job.vod.canRecover &&
        plan.kind === 'hls-ts'
      ) {
        await withVodRecovery(
          job.pageUrl,
          plan,
          job.vod,
          job.vod.recovery?.saved,
          abortController.signal,
          () => {
            if (!isCurrent(jobId, generation)) return
            job.recoveryUnavailable = true
            publish()
          },
          run,
        )
      } else if (job.isVod) await run()
      else {
        // A partial MP4 cannot be appended safely. Abort it before opening
        // a fresh sink and use a newly inspected URL on each retry.
        for (let attempt = 0; ; attempt++) {
          try {
            if (attempt) {
              job.retrying = attempt
              job.writtenBytes = 0
              job.completedSegments = 0
              publish()
              await delay(attempt * 1000, abortController.signal)
              const fresh = await dependencies.inspectClip(
                job.clipId,
                abortController.signal,
                { pageUrl: job.pageUrl },
              )
              if (!isCurrent(jobId, generation)) return
              plan = fresh.plan
              runtime.plan = plan
              job.media = summarizeMediaPlan(plan)
              job.retrying = undefined
              job.startedAt = dependencies.now()
              job.fetchedBytes = 0
              job.processedBytes = 0
              job.phase = 'fetching'
              publish()
            }
            await run()
            break
          } catch (error) {
            if (
              !retryClips ||
              attempt >= 2 ||
              !isCurrent(jobId, generation) ||
              !canRetryClip(job, error)
            )
              throw error
            flushProgressTimer(runtime)
            await abortSink(runtime, error)
            if (!isCurrent(jobId, generation)) return
          }
        }
      }

      if (!isCurrent(jobId, generation)) {
        return
      }

      flushProgressTimer(runtime)
      job.completedAt = dependencies.now()
      job.phase = undefined
      job.status = 'completed'
      job.acknowledged = false
      cleanupAttempt(runtime)
      releaseMediaSlot(jobId)
    } catch (error) {
      if (!isCurrent(jobId, generation)) {
        return
      }

      await abortSink(runtime, error)
      if (!isCurrent(jobId, generation)) return
      const displayError = toDisplayError(error)
      flushProgressTimer(runtime)
      job.completedAt = dependencies.now()
      job.retrying = undefined
      job.error = displayError.code === 'cancelled' ? undefined : displayError
      job.phase = undefined
      job.status = displayError.code === 'cancelled' ? 'cancelled' : 'failed'
      job.acknowledged = false
      job.paused = false
      cleanupAttempt(runtime)
      releaseMediaSlot(jobId)
    }
  }

  function publishProgress(
    jobId: string,
    generation: number,
    progress: DownloadProgress,
  ) {
    const job = jobs.get(jobId)
    const runtime = runtimes.get(jobId)

    if (!job || !runtime || !isCurrent(jobId, generation)) {
      return
    }

    if (
      progress.restoredSegments &&
      progress.restoredSegments !== job.restoredSegments &&
      !job.fetchedBytes
    )
      job.startedAt = dependencies.now()
    job.restoredSegments = progress.restoredSegments
    job.completedSegments = progress.completedSegments
    job.fetchedBytes = progress.fetchedBytes
    job.phase = progress.phase
    job.processedBytes = progress.processedBytes
    job.writtenBytes = progress.writtenBytes

    // Retain every byte count, but avoid rerendering for every streamed chunk.
    if (runtime.progressTimer) {
      return
    }

    runtime.progressTimer = setTimeout(() => {
      runtime.progressTimer = undefined

      if (isCurrent(jobId, generation)) {
        publish()
      }
    }, PROGRESS_INTERVAL_MS)
  }

  function cancel(jobId: string) {
    const job = jobs.get(jobId)
    const runtime = runtimes.get(jobId)

    if (
      !job ||
      !runtime ||
      TERMINAL_STATUSES.has(job.status) ||
      job.phase === 'finalizing'
    ) {
      return
    }

    runtime.generation += 1
    runtime.abortController?.abort(
      new DOMException('The operation was cancelled.', 'AbortError'),
    )
    void abortSink(runtime, 'cancelled')
    flushProgressTimer(runtime)
    removeFromQueue(inspectionQueue, jobId)
    removeFromQueue(mediaQueue, jobId)
    job.completedAt = dependencies.now()
    job.error = undefined
    job.phase = undefined
    job.status = 'cancelled'
    job.retrying = undefined
    job.paused = false
    job.acknowledged = false
    cleanupAttempt(runtime)

    releaseMediaSlot(jobId)
  }

  function retry(jobId: string) {
    const job = jobs.get(jobId)
    const runtime = runtimes.get(jobId)

    if (!job || !runtime || !TERMINAL_STATUSES.has(job.status)) {
      return
    }

    runtime.generation += 1
    job.acknowledged = false
    job.completedAt = undefined
    job.completedSegments = 0
    job.error = undefined
    job.fetchedBytes = 0
    job.processedBytes = 0
    job.savedToDisk = undefined
    job.paused = false
    job.startedAt = undefined
    job.writtenBytes = 0

    // Refresh expiring media links, keeping the edited filename. A failed
    // inspection must still wait for the user's first Download click.
    runtime.plan = undefined
    job.phase = 'inspecting'
    job.status = 'inspecting'
    inspectionQueue.push(jobId)
    publish()
    drainInspectionQueue()
  }

  function remove(jobId: string) {
    const job = jobs.get(jobId)
    const runtime = runtimes.get(jobId)

    if (!job || !runtime || !REMOVABLE_STATUSES.has(job.status)) {
      return
    }

    flushProgressTimer(runtime)
    jobs.delete(jobId)
    runtimes.delete(jobId)
    publish()
  }

  function clearInactive() {
    let changed = false

    for (const [jobId, job] of jobs) {
      if (!REMOVABLE_STATUSES.has(job.status)) {
        continue
      }

      const runtime = runtimes.get(jobId)

      if (runtime) {
        flushProgressTimer(runtime)
      }

      jobs.delete(jobId)
      runtimes.delete(jobId)
      changed = true
    }

    if (changed) {
      publish()
    }
  }

  function acknowledgeAttention() {
    let changed = false

    for (const job of jobs.values()) {
      if (TERMINAL_STATUSES.has(job.status) && !job.acknowledged) {
        job.acknowledged = true
        changed = true
      }
    }

    if (changed) {
      publish()
    }
  }

  function getActivitySummary(): DownloadActivitySummary {
    return activitySummary
  }

  function releaseMediaSlot(jobId: string) {
    reserved.delete(jobId)
    advanceMediaQueue()
    publish()
  }

  function configure(limit: number, retries: boolean) {
    maxDownloads = Number.isInteger(limit) ? Math.min(3, Math.max(1, limit)) : 1
    retryClips = retries
    advanceMediaQueue()
  }

  function moveQueued(jobId: string, direction: -1 | 1) {
    const index = mediaQueue.indexOf(jobId)
    const target = index + direction
    if (index < 0 || target < 0 || target >= mediaQueue.length) return
    mediaQueue.splice(index, 1)
    mediaQueue.splice(target, 0, jobId)
    publish()
  }

  function advanceMediaQueue() {
    while (reserved.size < maxDownloads && mediaQueue.length) {
      const vodActive = [...reserved].some((id) => jobs.get(id)?.isVod)
      const index = mediaQueue.findIndex(
        (id) => !vodActive || !jobs.get(id)?.isVod,
      )
      if (index < 0) return
      const [id] = mediaQueue.splice(index, 1)
      if (jobs.get(id)?.status !== 'queued') continue
      reserved.add(id)
      void startReservedJob(id)
    }
  }

  async function abortSink(runtime: JobRuntime, reason: unknown) {
    // Detach before awaiting so a simultaneous cancel cannot abort twice.
    const sink = runtime.sink
    runtime.sink = undefined
    try {
      await sink?.abort(reason)
    } catch {
      // Preserve the original failure and let the next queued job start.
    }
  }

  function cleanupAttempt(runtime: JobRuntime) {
    runtime.resume?.()
    runtime.resume = undefined
    runtime.pausedAt = undefined
    runtime.destination = undefined
    runtime.plan = undefined
    runtime.abortController = undefined
    runtime.sink = undefined
  }

  function flushProgressTimer(runtime: JobRuntime) {
    if (runtime.progressTimer) {
      clearTimeout(runtime.progressTimer)
      runtime.progressTimer = undefined
    }
  }

  function isCurrent(jobId: string, generation: number) {
    return runtimes.get(jobId)?.generation === generation
  }

  function getRuntime(jobId: string) {
    const runtime = runtimes.get(jobId)

    if (!runtime) {
      throw new Error(`Missing runtime for download job ${jobId}.`)
    }

    return runtime
  }

  return {
    acknowledgeAttention,
    cancel,
    clearInactive,
    configure,
    moveQueued,
    discardProgress,
    getActivitySummary,
    getSnapshot,
    inspectClip,
    inspectVod,
    togglePause,
    updateVod,
    remove,
    requestDownload,
    retry,
    subscribe(listener: () => void) {
      listeners.add(listener)

      return () => {
        listeners.delete(listener)
      }
    },
    updateBasename,
  }
}

function createJobId() {
  const id = `clip-download-${nextJobNumber}`
  nextJobNumber += 1
  return id
}

function canRetryClip(job: MutableJob, error: unknown) {
  return (
    job.phase !== 'finalizing' &&
    (error instanceof TypeError ||
      (error instanceof ClipDownloadError && error.code === 'media-request'))
  )
}

function removeFromQueue(queue: string[], jobId: string) {
  const index = queue.indexOf(jobId)

  if (index !== -1) {
    queue.splice(index, 1)
  }
}

function activitySummariesEqual(
  left: DownloadActivitySummary,
  right: DownloadActivitySummary,
) {
  return (
    left.progress?.percent === right.progress?.percent &&
    left.progress?.paused === right.progress?.paused &&
    left.activeCount === right.activeCount &&
    left.attention === right.attention &&
    left.error === right.error &&
    left.queuedCount === right.queuedCount &&
    left.visible === right.visible
  )
}
