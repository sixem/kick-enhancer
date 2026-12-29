import { inspectClip } from '../media/inspection'
import { downloadMediaPlan } from '../media/mediaPipeline'
import { createBlobSink } from './outputSinks'
import {
  createDownloadManager,
  type DownloadManagerDependencies,
} from './downloadManagerCore'

export type {
  DownloadActivitySummary,
  DownloadJobSnapshot,
  DownloadJobStatus,
  DownloadSnapshot,
} from './downloadManagerCore'

const dependencies: DownloadManagerDependencies = {
  createBlobSink,
  downloadMediaPlan,
  inspectClip,
  now: Date.now,
}

export const downloadManager = createDownloadManager(dependencies)
