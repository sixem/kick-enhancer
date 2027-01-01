import { inspectVod } from '../media/vod'
import { chooseDestination } from './diskOutput'
import { inspectClip } from '../media/inspection'
import { downloadMediaPlan } from '../media/mediaPipeline'
import InlineDownloadWorker from '../media/download.worker?worker&inline'
import { TransmuxWorkerClient } from '../media/workerClient'
import { createBlobSink } from './outputSinks'
import {
  createDownloadManager,
  type DownloadManagerDependencies,
} from './downloadManagerCore'

export { getDownloadProgress } from './downloadManagerCore'
export type {
  DownloadActivitySummary,
  DownloadJobSnapshot,
  DownloadJobStatus,
  DownloadSnapshot,
} from './downloadManagerCore'

const dependencies: DownloadManagerDependencies = {
  createBlobSink,
  inspectVod,
  chooseDestination,
  downloadMediaPlan: (plan, sink, signal, options) =>
    downloadMediaPlan(plan, sink, signal, {
      ...options,
      createWorker: () =>
        new TransmuxWorkerClient(new InlineDownloadWorker(), signal),
    }),
  inspectClip,
  now: Date.now,
}

export const downloadManager = createDownloadManager(dependencies)
