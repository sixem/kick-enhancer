export type DownloadErrorCode =
  | 'cancelled'
  | 'clip-unavailable'
  | 'file-write'
  | 'inspection-blocked'
  | 'media-request'
  | 'transmuxing'
  | 'unsupported-media'

export class ClipDownloadError extends Error {
  readonly code: DownloadErrorCode

  constructor(code: DownloadErrorCode, message: string) {
    super(message)
    this.name = 'ClipDownloadError'
    this.code = code
  }
}

// Userscript managers can return exceptions from a different Window.
export function errorName(error: unknown) {
  return typeof error === 'object' && error !== null && 'name' in error
    ? error.name
    : undefined
}

export function toDisplayError(error: unknown) {
  if (error instanceof ClipDownloadError) {
    return {
      code: error.code,
      message: error.message,
    } as const
  }

  if (error instanceof DOMException && error.name === 'AbortError') {
    return {
      code: 'cancelled',
      message: 'The operation was cancelled.',
    } as const
  }

  return {
    code: 'media-request',
    message: 'The download could not be completed.',
  } as const
}
