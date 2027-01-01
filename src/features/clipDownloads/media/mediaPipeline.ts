import { ClipDownloadError } from '../errors.ts'
import {
  MAX_FRAGMENT_INPUT_BYTES,
  MAX_INPUT_BYTES,
  type HlsSegment,
  type MediaPlan,
} from './mediaTypes.ts'
import {
  type FetchImplementation,
  fetchExactRange,
  readResponseBytes,
  validateFinalMediaUrl,
} from './network.ts'
import { fetchVodSegment } from './vod.ts'
import {
  findVideoStart,
  hasCompleteTransportPackets,
  inspectTransportStream,
  vodFragments,
} from './tsProbe.ts'
import type { SegmentCache } from '../manager/vodRecovery'
import type { OutputSink } from '../manager/outputSinks'
import type { TransmuxedFragment } from './workerClient'

const WORKER_INPUT_CHUNK_BYTES = 256 * 1024

export type DownloadProgress = Readonly<{
  completedSegments: number
  restoredSegments?: number
  fetchedBytes: number
  phase: 'fetching' | 'transmuxing' | 'writing'
  processedBytes: number
  writtenBytes: number
}>

type DownloadMediaOptions = Readonly<{
  cache?: SegmentCache
  waitIfPaused?: () => Promise<void>
  createWorker: () => TransmuxWorker
  fetchImplementation?: FetchImplementation
  onProgress?: (progress: DownloadProgress) => void
}>

type TransmuxWorker = Readonly<{
  flush: () => Promise<TransmuxedFragment>
  push: (bytes: Uint8Array) => Promise<void>
  terminate: (reason?: string) => void
}>

export async function downloadMediaPlan(
  plan: MediaPlan,
  sink: OutputSink,
  signal: AbortSignal,
  {
    cache,
    createWorker,
    waitIfPaused,
    fetchImplementation = fetch,
    onProgress = () => undefined,
  }: DownloadMediaOptions,
) {
  if (plan.kind === 'direct-mp4') {
    await downloadDirectMp4(
      plan.url,
      plan.sourceBytes,
      sink,
      signal,
      fetchImplementation,
      onProgress,
    )
    return
  }

  const worker = createWorker()
  let completedSegments = 0
  let restoredSegments = 0
  let fetchedBytes = 0
  let processedBytes = 0
  let writtenBytes = 0

  let pendingBytes = 0
  let pendingCount = 0
  let hasKeyframe = false

  function report(phase: DownloadProgress['phase']) {
    onProgress({
      completedSegments,
      ...(restoredSegments ? { restoredSegments } : {}),
      fetchedBytes,
      phase,
      processedBytes,
      writtenBytes,
    })
  }

  async function flushFragment() {
    assertNotAborted(signal)
    report('transmuxing')
    const fragment = await worker.flush()
    assertNotAborted(signal)
    processedBytes += pendingBytes
    report('writing')
    if (fragment.initSegment) {
      await sink.write(fragment.initSegment)
      assertNotAborted(signal)
    }
    await sink.write(fragment.data)
    writtenBytes +=
      plan.kind === 'hls-ts' && plan.vod
        ? fragment.data.byteLength + (fragment.initSegment?.byteLength ?? 0)
        : pendingBytes
    completedSegments += pendingCount
    pendingBytes = 0
    pendingCount = 0
    report('fetching')
  }

  try {
    // Reuse one input buffer. Each worker push and file write settles
    // before we allow another segment to overwrite its bytes.
    const buffer = plan.vod
      ? new Uint8Array(MAX_FRAGMENT_INPUT_BYTES)
      : undefined
    for (const segment of plan.segments) {
      assertNotAborted(signal)
      if (buffer) {
        await waitIfPaused?.()
        assertNotAborted(signal)
        // Replay saved input through the same worker in order. This rebuilds
        // one MP4 timeline, including the muxer's audio and timestamp state.
        const index = completedSegments
        const cached = await cache?.read(index, buffer)
        const saved =
          cached && hasCompleteTransportPackets(cached) ? cached : undefined
        assertNotAborted(signal)
        const bytes =
          saved ??
          (await fetchVodSegment(
            segment.url,
            signal,
            fetchImplementation,
            buffer,
          ))
        if (saved) restoredSegments++
        else fetchedBytes += bytes.byteLength
        report('fetching')
        inspectTransportStream(bytes)
        for (const group of vodFragments(bytes)) {
          assertNotAborted(signal)
          pendingBytes = group.byteLength
          pendingCount =
            group.byteOffset + group.byteLength === bytes.byteLength ? 1 : 0
          await pushBoundedChunks(group, worker, signal)
          await flushFragment()
        }
        assertNotAborted(signal)
        if (!saved) await cache?.save(index, bytes)
        hasKeyframe = true
        continue
      }
      const bytes = await fetchSegment(
        segment,
        signal,
        fetchImplementation,
        (length) => {
          fetchedBytes += length
          report('fetching')
        },
      )
      const videoStart = findVideoStart(bytes)

      // Flushing mid-GOP makes mux.js prepend frames from the previous
      // fragment. Keep dependent ranges together, including leading audio
      // before the first decodable picture.
      if (hasKeyframe && videoStart === 'first') await flushFragment()
      hasKeyframe ||= videoStart !== undefined
      pendingBytes += bytes.byteLength
      pendingCount++
      if (pendingBytes > MAX_FRAGMENT_INPUT_BYTES) {
        throw new ClipDownloadError(
          'unsupported-media',
          'The clip has too much video between keyframes.',
        )
      }
      await pushBoundedChunks(bytes, worker, signal)
    }

    if (!hasKeyframe) {
      throw new ClipDownloadError(
        'unsupported-media',
        'The clip contains no decodable video keyframe.',
      )
    }
    if (pendingCount) await flushFragment()
  } finally {
    worker.terminate()
  }
}

async function fetchSegment(
  segment: HlsSegment,
  signal: AbortSignal,
  fetchImplementation: FetchImplementation,
  onFetched: (bytes: number) => void,
) {
  if (segment.length !== undefined && segment.offset !== undefined) {
    return (
      await fetchExactRange(
        segment.url,
        segment.offset,
        segment.length,
        signal,
        fetchImplementation,
        onFetched,
      )
    ).bytes
  }

  const response = await fetchImplementation(segment.url, { signal })
  validateFinalMediaUrl(response)
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new ClipDownloadError(
      'media-request',
      'A clip media segment could not be downloaded.',
    )
  }

  return readResponseBytes(response, MAX_INPUT_BYTES, undefined, onFetched)
}

async function pushBoundedChunks(
  bytes: Uint8Array,
  worker: TransmuxWorker,
  signal: AbortSignal,
) {
  for (
    let offset = 0;
    offset < bytes.byteLength;
    offset += WORKER_INPUT_CHUNK_BYTES
  ) {
    assertNotAborted(signal)
    await worker.push(bytes.subarray(offset, offset + WORKER_INPUT_CHUNK_BYTES))
  }
}

async function downloadDirectMp4(
  url: string,
  expectedBytes: number | undefined,
  sink: OutputSink,
  signal: AbortSignal,
  fetchImplementation: FetchImplementation,
  onProgress: (progress: DownloadProgress) => void,
) {
  const response = await fetchImplementation(url, {
    signal,
  })
  validateFinalMediaUrl(response)

  if (!response.ok) {
    throw new ClipDownloadError(
      'media-request',
      'The MP4 clip could not be downloaded.',
    )
  }

  const reader = response.body?.getReader()

  if (!reader) {
    throw new ClipDownloadError(
      'media-request',
      'The MP4 response did not contain a readable body.',
    )
  }

  let fetchedBytes = 0
  let pendingChunks: Uint8Array[] = []
  const signaturePrefix = new Uint8Array(64)
  let signatureBytes = 0
  let signatureChecked = false
  let writtenBytes = 0

  try {
    while (true) {
      const { done, value } = await reader.read()

      if (done) {
        break
      }

      assertNotAborted(signal)
      fetchedBytes += value.byteLength

      if (!signatureChecked) {
        pendingChunks.push(value)
        const copyBytes = Math.min(
          signaturePrefix.byteLength - signatureBytes,
          value.byteLength,
        )
        signaturePrefix.set(value.subarray(0, copyBytes), signatureBytes)
        signatureBytes += copyBytes

        if (signatureBytes < signaturePrefix.byteLength) {
          continue
        }

        if (!isMp4Prefix(signaturePrefix)) {
          await reader.cancel()
          throw new ClipDownloadError(
            'media-request',
            'The direct media response is no longer a valid MP4 file.',
          )
        }

        signatureChecked = true

        for (const pendingChunk of pendingChunks) {
          writtenBytes = await writeDirectChunk(
            pendingChunk,
            sink,
            fetchedBytes,
            onProgress,
            writtenBytes,
          )
        }

        pendingChunks = []
        continue
      }

      writtenBytes = await writeDirectChunk(
        value,
        sink,
        fetchedBytes,
        onProgress,
        writtenBytes,
      )
    }
  } finally {
    reader.releaseLock()
  }

  if (!signatureChecked) {
    if (!isMp4Prefix(signaturePrefix.subarray(0, signatureBytes))) {
      throw new ClipDownloadError(
        'media-request',
        'The direct media response is no longer a valid MP4 file.',
      )
    }

    for (const pendingChunk of pendingChunks) {
      writtenBytes = await writeDirectChunk(
        pendingChunk,
        sink,
        fetchedBytes,
        onProgress,
        writtenBytes,
      )
    }
  }

  if (expectedBytes !== undefined && fetchedBytes !== expectedBytes) {
    throw new ClipDownloadError(
      'media-request',
      'The MP4 response size changed after inspection.',
    )
  }

  onProgress({
    completedSegments: 1,
    fetchedBytes,
    phase: 'writing',
    processedBytes: fetchedBytes,
    writtenBytes: fetchedBytes,
  })
}

async function writeDirectChunk(
  bytes: Uint8Array,
  sink: OutputSink,
  fetchedBytes: number,
  onProgress: (progress: DownloadProgress) => void,
  startingWrittenBytes: number,
) {
  let chunkWritten = 0

  for (let offset = 0; offset < bytes.byteLength; offset += MAX_INPUT_BYTES) {
    const chunk = bytes.subarray(offset, offset + MAX_INPUT_BYTES)
    onProgress({
      completedSegments: 0,
      fetchedBytes,
      phase: 'writing',
      processedBytes: fetchedBytes,
      writtenBytes: startingWrittenBytes + chunkWritten,
    })
    await sink.write(chunk)
    chunkWritten += chunk.byteLength
  }

  onProgress({
    completedSegments: 0,
    fetchedBytes,
    phase: 'fetching',
    processedBytes: fetchedBytes,
    writtenBytes: startingWrittenBytes + chunkWritten,
  })

  return startingWrittenBytes + chunkWritten
}

function isMp4Prefix(bytes: Uint8Array) {
  const searchEnd = Math.min(64, bytes.byteLength - 4)

  for (let index = 4; index <= searchEnd; index += 1) {
    if (
      bytes[index] === 0x66 &&
      bytes[index + 1] === 0x74 &&
      bytes[index + 2] === 0x79 &&
      bytes[index + 3] === 0x70
    ) {
      return true
    }
  }

  return false
}

function assertNotAborted(signal: AbortSignal) {
  if (signal.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException('The operation was aborted.', 'AbortError')
  }
}
