import { toBlobPart } from '../byteBuffers.ts'
import { ClipDownloadError } from '../errors.ts'

export type OutputSink = Readonly<{
  abort: (reason?: unknown) => Promise<void>
  close: () => Promise<void>
  filename: string
  write: (bytes: Uint8Array) => Promise<void>
}>

export function createBlobSink(
  filename: string,
  triggerDownload: (blob: Blob, filename: string) => void = triggerBlobDownload,
): OutputSink {
  let parts: Blob[] = []
  let closed = false

  return {
    abort: async () => {
      parts = []
      closed = true
    },
    close: async () => {
      if (closed) {
        return
      }

      if (parts.length === 0) {
        throw new ClipDownloadError('file-write', 'No video data was received.')
      }
      const blob = new Blob(parts, {
        type: 'video/mp4',
      })
      parts = []
      closed = true
      try {
        triggerDownload(blob, filename)
      } catch {
        throw new ClipDownloadError(
          'file-write',
          'The browser could not start the MP4 download. Check your download permissions and retry.',
        )
      }
    },
    filename,
    write: async (bytes) => {
      if (closed) {
        throw new ClipDownloadError(
          'file-write',
          'This download has already ended.',
        )
      }

      // Snapshot each chunk into browser-managed storage instead of holding
      // a second full video in JavaScript buffers during finalization.
      if (bytes.byteLength) parts.push(new Blob([toBlobPart(bytes)]))
    },
  }
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.download = filename
  anchor.href = url
  anchor.style.display = 'none'
  try {
    document.body.append(anchor)
    anchor.click()
  } finally {
    anchor.remove()
    // Let the browser claim the URL before releasing it.
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}
