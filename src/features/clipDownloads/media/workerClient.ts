import { toTransferableArrayBuffer } from '../byteBuffers.ts'
import { ClipDownloadError } from '../errors.ts'
import { MAX_OUTPUT_FRAGMENT_BYTES } from './mediaTypes.ts'
import type {
  DownloadWorkerRequest,
  DownloadWorkerResponse,
} from './workerMessages.ts'

type PendingRequest = Readonly<{
  requestId: number
  timeout: ReturnType<typeof setTimeout>
  reject: (reason: unknown) => void
  resolve: (message: DownloadWorkerResponse) => void
}>

export type TransmuxedFragment = Readonly<{
  data: Uint8Array
  initSegment?: Uint8Array
}>

export class TransmuxWorkerClient {
  private nextRequestId = 1
  private pending?: PendingRequest
  private failure?: ClipDownloadError
  private readonly cancel = () => this.terminate()

  constructor(
    private readonly worker: Worker,
    private readonly signal: AbortSignal,
  ) {
    worker.onmessage = (event: MessageEvent<DownloadWorkerResponse>) => {
      const message = event.data
      const pending = this.pending
      if (!pending || message?.requestId !== pending.requestId) {
        this.stop(unexpectedResponse())
        return
      }
      if (message.type === 'error') {
        this.stop(
          new ClipDownloadError(
            'transmuxing',
            'The video could not be converted to MP4.',
          ),
        )
        return
      }
      clearTimeout(pending.timeout)
      this.pending = undefined
      pending.resolve(message)
    }
    worker.onerror = worker.onmessageerror = () => this.stop(workerFailed())
    if (signal.aborted) this.terminate()
    else signal.addEventListener('abort', this.cancel, { once: true })
  }

  async push(bytes: Uint8Array) {
    const buffer = toTransferableArrayBuffer(bytes)
    const response = await this.request(
      {
        bytes: buffer,
        requestId: this.nextRequestId++,
        type: 'push',
      },
      [buffer],
    )
    if (response.type !== 'pushed') throw unexpectedResponse()
  }

  async flush(): Promise<TransmuxedFragment> {
    const response = await this.request({
      requestId: this.nextRequestId++,
      type: 'flush',
    })
    if (
      response.type !== 'fragment' ||
      !validBuffer(response.data) ||
      (response.initSegment !== undefined && !validBuffer(response.initSegment))
    )
      throw unexpectedResponse()
    return {
      data: new Uint8Array(response.data),
      ...(response.initSegment
        ? { initSegment: new Uint8Array(response.initSegment) }
        : {}),
    }
  }

  terminate(reason = 'The MP4 conversion was cancelled.') {
    this.stop(new ClipDownloadError('cancelled', reason))
  }

  private stop(error: ClipDownloadError) {
    if (this.failure) return
    this.failure = error
    this.signal.removeEventListener('abort', this.cancel)
    if (this.pending) {
      clearTimeout(this.pending.timeout)
      this.pending.reject(error)
      this.pending = undefined
    }
    this.worker.terminate()
  }

  // A stalled conversion must release the file writer and recovery lock.
  // Only time a single push or flush, never the network, pause or file I/O.
  private request(
    message: DownloadWorkerRequest,
    transfer: Transferable[] = [],
  ) {
    return new Promise<DownloadWorkerResponse>((resolve, reject) => {
      if (this.failure) throw this.failure
      if (this.pending) throw unexpectedResponse()
      const timeout = setTimeout(
        () =>
          this.stop(
            new ClipDownloadError(
              'transmuxing',
              'MP4 conversion timed out. Retry the download.',
            ),
          ),
        60_000,
      )
      this.pending = { requestId: message.requestId, timeout, reject, resolve }
      try {
        this.worker.postMessage(message, transfer)
      } catch {
        this.stop(workerFailed())
      }
    })
  }
}

// An inline worker can return buffers from a different userscript realm.
function validBuffer(value: ArrayBuffer) {
  return (
    Object.prototype.toString.call(value) === '[object ArrayBuffer]' &&
    value.byteLength > 0 &&
    value.byteLength <= MAX_OUTPUT_FRAGMENT_BYTES
  )
}

function workerFailed() {
  return new ClipDownloadError(
    'transmuxing',
    'The MP4 conversion worker stopped unexpectedly.',
  )
}

function unexpectedResponse() {
  return new ClipDownloadError(
    'transmuxing',
    'The MP4 conversion worker returned an invalid response.',
  )
}
