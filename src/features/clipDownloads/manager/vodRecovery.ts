import { toBlobPart } from '../byteBuffers.ts'
import { ClipDownloadError, errorName } from '../errors.ts'
import type { HlsTsPlan } from '../media/mediaTypes.ts'
import { readResponseBytes } from '../media/network.ts'
import { getSavePicker } from './diskOutput.ts'
import { getVodFromHref } from '../vodPage.ts'

const DIRECTORY = 'kick-enhancer-resume-v1'
const INDEX = 'progress.json'
const DAY = 86_400_000
const DIGEST_BYTES = 32

type Selection = Readonly<{ quality: string; from: string; to: string }>
type Checkpoint = Selection &
  Readonly<{
    signature: string
    channel?: string
    title?: string
    segmentBytes?: number
    expiresAt?: number
    indexBytes?: number
    integrity?: 'range'
    completed: number
    total: number
  }>

export type RecoveryInfo = Readonly<{
  direct: boolean
  availableBytes: number
  saved?: Checkpoint
}>

export type SegmentCache = Readonly<{
  read: (index: number, buffer: Uint8Array) => Promise<Uint8Array | undefined>
  save: (index: number, bytes: Uint8Array) => Promise<void>
}>

type Directory = FileSystemDirectoryHandle & {
  keys?: () => AsyncIterable<string>
}

async function folder(create: boolean): Promise<Directory> {
  const root = await navigator.storage.getDirectory()
  return root.getDirectoryHandle(DIRECTORY, { create })
}

function locked<T>(id: string, action: () => Promise<T>) {
  return navigator.locks.request(
    `${DIRECTORY}-${id}`,
    { ifAvailable: true },
    (lock) => (lock ? action() : undefined),
  )
}

async function remove(parent: Directory, id: string) {
  await parent.removeEntry(id, { recursive: true }).catch(() => undefined)
}

// Site storage is shared with other scripts. Never persist file handles,
// user filenames, playlist URLs or tokens. Validate everything we restore.
async function checkpoint(
  directory: Directory,
): Promise<Checkpoint | undefined> {
  const file = await (await directory.getFileHandle(INDEX)).getFile()
  if (!file.size || file.size > 2048 || Date.now() - file.lastModified >= DAY)
    return
  const data = JSON.parse(await file.text()) as Partial<Checkpoint> | null
  if (!data) return
  const { quality, from, to, signature, completed, total, integrity } = data
  if (
    typeof quality !== 'string' ||
    !/^\d{1,10}(?:p\d{0,3}| kbps)$/.test(quality) ||
    typeof from !== 'string' ||
    !/^[\d:]{0,9}$/.test(from) ||
    typeof to !== 'string' ||
    !/^[\d:]{0,9}$/.test(to) ||
    (integrity !== undefined && integrity !== 'range') ||
    typeof signature !== 'string' ||
    !/^[\da-f]{64}$/.test(signature) ||
    typeof completed !== 'number' ||
    !Number.isSafeInteger(completed) ||
    completed < 1 ||
    typeof total !== 'number' ||
    !Number.isSafeInteger(total) ||
    completed > total ||
    total > 50_000
  )
    return
  const channel =
    typeof data.channel === 'string' && /^[a-z0-9_-]{1,64}$/i.test(data.channel)
      ? data.channel
      : undefined
  const title =
    typeof data.title === 'string' ? data.title.slice(0, 120) : undefined
  const segmentBytes =
    typeof data.segmentBytes === 'number' &&
    Number.isSafeInteger(data.segmentBytes) &&
    data.segmentBytes > 0 &&
    data.segmentBytes <= completed * (16 * 1024 * 1024 + DIGEST_BYTES)
      ? data.segmentBytes
      : undefined
  return {
    quality,
    from,
    to,
    signature,
    completed,
    total,
    integrity,
    channel,
    title,
    segmentBytes,
    expiresAt: file.lastModified + DAY,
    indexBytes: file.size,
  }
}

async function find(parent: Directory, id: string) {
  let saved
  try {
    const directory = await parent.getDirectoryHandle(id)
    saved = await checkpoint(directory)
  } catch (error) {
    if (error instanceof SyntaxError || errorName(error) === 'NotFoundError') {
      await remove(parent, id)
      return
    }
    throw error
  }
  if (!saved) await remove(parent, id)
  return saved
}

export type RecoveryEntry = Readonly<{
  id: string
  pageUrl?: string
  saved: Checkpoint
  bytes: number
  expiresAt: number
}>

// Older snapshots do not have a running byte count. Read only file
// metadata, and never hold the replay lock while walking a large directory.
async function legacySize(parent: Directory, id: string, signal: AbortSignal) {
  const directory: Directory = await parent.getDirectoryHandle(id)
  let bytes = 0
  if (!directory.keys) return 0
  for await (const key of directory.keys()) {
    signal.throwIfAborted()
    if (!/^\d{1,5}\.ts$/.test(key)) continue
    const file = await (await directory.getFileHandle(key)).getFile()
    bytes += file.size
  }
  return bytes
}

export async function listRecoveries(
  signal: AbortSignal,
): Promise<RecoveryEntry[]> {
  if (!navigator.storage?.getDirectory || !navigator.locks)
    throw new Error('Storage unavailable')
  let parent: Directory
  try {
    parent = await folder(false)
  } catch (error) {
    if (errorName(error) === 'NotFoundError') return []
    throw error
  }
  if (!parent.keys) throw new Error('Storage unavailable')
  const entries: RecoveryEntry[] = []
  for await (const id of parent.keys()) {
    signal.throwIfAborted()
    if (getVodFromHref(`/vod/videos/${id}`)?.id !== id) continue
    const saved = await locked(id, () => find(parent, id))
    if (!saved?.expiresAt) continue
    const pageUrl = saved.channel
      ? getVodFromHref(`/${saved.channel}/videos/${id}`)?.pageUrl
      : undefined
    try {
      const bytes = saved.segmentBytes ?? (await legacySize(parent, id, signal))
      entries.push({
        id,
        pageUrl,
        saved,
        bytes: bytes + (saved.indexBytes ?? 0),
        expiresAt: saved.expiresAt,
      })
    } catch (error) {
      if (errorName(error) !== 'NotFoundError') throw error
    }
  }
  return entries.sort((a, b) => a.expiresAt - b.expiresAt)
}

async function sweep(parent: Directory, current: string) {
  if (!parent.keys) return
  for await (const name of parent.keys()) {
    if (name === current || getVodFromHref(`/vod/videos/${name}`)?.id !== name)
      continue
    await locked(name, () => find(parent, name))
  }
}

export async function inspectRecovery(
  pageUrl: string,
): Promise<RecoveryInfo | undefined> {
  const page = getVodFromHref(pageUrl)
  try {
    if (
      !page ||
      !navigator.locks ||
      !navigator.storage?.getDirectory ||
      !crypto.subtle
    )
      return
    const { quota, usage } = await navigator.storage.estimate()
    const info = {
      direct: !!getSavePicker(),
      availableBytes: Math.max(0, (quota ?? 0) - (usage ?? 0)),
    }
    const parent = await folder(false).catch(() => undefined)
    if (!parent) return info
    void sweep(parent, page.id).catch(() => undefined)
    return await locked(page.id, async () => ({
      ...info,
      saved: await find(parent, page.id),
    }))
  } catch {
    return
  }
}

export async function discardRecovery(pageUrl: string, saved: Checkpoint) {
  const page = getVodFromHref(pageUrl)
  if (!page) return false
  try {
    return await locked(page.id, async () => {
      const parent = await folder(false)
      const current = await find(parent, page.id)
      if (!current) return true
      if (
        current.signature !== saved.signature ||
        current.completed !== saved.completed ||
        current.expiresAt !== saved.expiresAt
      )
        return false
      await parent.removeEntry(page.id, { recursive: true })
      return true
    })
  } catch {
    return false
  }
}

// Signed query strings can change between visits. The verified playlist
// directory, ordered segment names, offsets and durations identify a range.
export async function rangeSignature(plan: HlsTsPlan) {
  const segments = plan.segments.map(({ index, url, duration }) => [
    index,
    url.split('?', 1)[0].split('/').at(-1),
    duration,
  ])
  const source = JSON.stringify([new URL(plan.playlistUrl).pathname, segments])
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(source),
  )
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}

async function write(
  directory: Directory,
  name: string,
  data: FileSystemWriteChunkType,
  bytes?: Uint8Array,
) {
  const handle = await directory.getFileHandle(name, { create: true })
  const writer = await handle.createWritable()
  try {
    await writer.write(data)
    if (bytes) await writer.write(toBlobPart(bytes))
    await writer.close()
  } catch (error) {
    await writer.abort().catch(() => undefined)
    throw error
  }
}

// Bind each digest to the selected range and slot. Hash just the small
// context and content digest together to avoid copying an entire segment.
async function segmentDigest(
  initial: Checkpoint,
  index: number,
  bytes: Uint8Array,
) {
  const digest = await crypto.subtle.digest('SHA-256', toBlobPart(bytes))
  // Keep interrupted downloads from the earlier userscript readable.
  if (!initial.integrity) return digest
  const context = new TextEncoder().encode(`${initial.signature}:${index}:`)
  const input = new Uint8Array(context.length + DIGEST_BYTES)
  input.set(context)
  input.set(new Uint8Array(digest), context.length)
  return crypto.subtle.digest('SHA-256', input)
}

async function readSegment(
  directory: Directory,
  initial: Checkpoint,
  index: number,
  buffer: Uint8Array,
) {
  const file = await (await directory.getFileHandle(`${index}.ts`)).getFile()
  const size = file.size - DIGEST_BYTES
  if (size <= 0 || size > buffer.length || size % 188 !== 0) return
  const expected = new Uint8Array(
    await file.slice(0, DIGEST_BYTES).arrayBuffer(),
  )
  if (expected.length !== DIGEST_BYTES) return
  const bytes = await readResponseBytes(
    new Response(file.slice(DIGEST_BYTES)),
    size,
    size,
    undefined,
    buffer,
  )
  const actual = new Uint8Array(await segmentDigest(initial, index, bytes))
  return expected.every((byte, i) => actual[i] === byte) ? bytes : undefined
}

function createCache(
  directory: Directory,
  initial: Checkpoint,
  onUnavailable: () => void,
): SegmentCache {
  let completed = initial.completed
  let segmentBytes = initial.segmentBytes
  let writable = true
  return {
    async read(index, buffer) {
      if (index >= completed) return
      return readSegment(directory, initial, index, buffer).catch(
        () => undefined,
      )
    },
    async save(index, bytes) {
      if (!writable) return
      try {
        const digest = await segmentDigest(initial, index, bytes)
        await write(directory, `${index}.ts`, digest, bytes)
        // Publish progress only after the whole TS segment was committed.
        // Repairing a bad segment never moves this marker backwards.
        if (index >= completed) {
          completed = index + 1
          if (segmentBytes !== undefined)
            segmentBytes += bytes.byteLength + DIGEST_BYTES
          await write(
            directory,
            INDEX,
            JSON.stringify({ ...initial, completed, segmentBytes }),
          )
        }
      } catch {
        writable = false
        onUnavailable()
      }
    },
  }
}

// Keep one writer per VOD across tabs. The browser releases the lock on
// reload even if no page lifecycle event fires.
export async function withVodRecovery(
  pageUrl: string,
  plan: HlsTsPlan,
  selection: Selection,
  saved: Checkpoint | undefined,
  signal: AbortSignal,
  onUnavailable: () => void,
  run: (cache?: SegmentCache) => Promise<void>,
) {
  const page = getVodFromHref(pageUrl)
  if (!page) return run()
  let started = false
  try {
    const handled = await locked(page.id, async () => {
      const parent = await folder(true)
      const current = await find(parent, page.id)
      const signature = await rangeSignature(plan)
      if (
        current?.signature !== saved?.signature ||
        (saved && signature !== saved.signature) ||
        (current && current.total !== plan.segments.length)
      ) {
        throw new ClipDownloadError(
          'file-write',
          'Saved progress changed. Retry to reload this VOD.',
        )
      }
      signal.throwIfAborted()
      const directory = await parent.getDirectoryHandle(page.id, {
        create: true,
      })
      const cache = createCache(
        directory,
        {
          channel: page.channel,
          title: plan.vod?.source.metadata?.title?.slice(0, 120),
          segmentBytes: current ? current.segmentBytes : 0,
          quality: selection.quality,
          from: selection.from.trim(),
          to: selection.to.trim(),
          completed: current?.completed ?? 0,
          integrity: current ? current.integrity : 'range',
          total: plan.segments.length,
          signature,
        },
        onUnavailable,
      )
      started = true
      let complete = false
      try {
        await run(cache)
        complete = true
      } finally {
        if (complete || signal.aborted) await remove(parent, page.id)
      }
      return true
    })
    if (handled) return
  } catch (error) {
    if (started || signal.aborted || error instanceof ClipDownloadError)
      throw error
  }
  if (saved)
    throw new ClipDownloadError(
      'file-write',
      'Saved progress is unavailable or open in another tab. Retry to refresh it.',
    )
  onUnavailable()
  await run()
}
