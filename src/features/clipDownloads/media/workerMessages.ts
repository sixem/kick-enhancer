export type DownloadWorkerRequest =
  | Readonly<{
      bytes: ArrayBuffer
      requestId: number
      type: 'push'
    }>
  | Readonly<{
      requestId: number
      type: 'flush'
    }>

export type DownloadWorkerResponse =
  | Readonly<{
      requestId: number
      type: 'pushed'
    }>
  | Readonly<{
      data: ArrayBuffer
      initSegment?: ArrayBuffer
      requestId: number
      type: 'fragment'
    }>
  | Readonly<{
      requestId: number
      type: 'error'
    }>
