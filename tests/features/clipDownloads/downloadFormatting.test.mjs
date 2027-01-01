import assert from 'node:assert/strict'
import test from 'node:test'

import {
  formatBytes,
  formatDuration,
  formatFetchingStatus,
  formatPhase,
  formatRemainingTime,
  formatRangeError,
  formatSavedRange,
  formatStatus,
} from '../../../src/features/clipDownloads/ui/downloadFormatting.ts'

test('formats download sizes and durations', () => {
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(1536), '1.5 KiB')
  assert.equal(formatBytes(3 * 1024 * 1024), '3.0 MiB')
  assert.equal(formatDuration(undefined), 'Unknown')
  assert.equal(formatDuration(65.4), '1:05')
  assert.equal(formatRemainingTime(3_661), '1h 1m')
})

test('formats download phases and queue status', () => {
  assert.equal(formatPhase('transmuxing'), 'Converting to MP4')
  assert.equal(formatPhase(undefined), 'Working')
  assert.equal(formatStatus({ queuePosition: 2, status: 'queued' }), 'Queued 2')
  assert.equal(formatStatus({ status: 'ready' }), 'Ready')
})

test('formats active transfer progress from a stable sample', () => {
  assert.equal(
    formatFetchingStatus(
      {
        completedSegments: 1,
        fetchedBytes: 2048,
        media: {
          logicalSegmentCount: 4,
          sourceBytes: 4096,
        },
        startedAt: 0,
      },
      2_000,
    ),
    'Segment 2/4: 1.0 KiB/s - 2s remaining',
  )
})

test('formats saved times consistently for seconds and partial ranges', () => {
  assert.equal(formatSavedRange('', ''), 'Full VOD')
  assert.equal(formatSavedRange('10', '5:20'), '0:00:10 – 0:05:20')
  assert.equal(formatSavedRange('', '1:05:45'), '0:00:00 – 1:05:45')
  assert.equal(formatSavedRange('3660', ''), '1:01:00 – end')
  assert.equal(formatSavedRange('1::1', '20'), 'Invalid range')
})

test('explains invalid times, swapped endpoints and limits separately', () => {
  assert.match(formatRangeError('3:99', '', 245), /h:mm:ss/)
  assert.match(formatRangeError('0:37', '0:36', 245), /after start/)
  assert.match(formatRangeError('', '300', 245), /0:04:05/)
})
