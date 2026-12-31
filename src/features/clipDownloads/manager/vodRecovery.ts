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
  if (!file.size || file.size > 1024 || Date.now() - file.lastModified > DAY)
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
  return { quality, from, to, signature, completed, total, integrity }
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
        current.completed !== saved.completed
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
          await write(
            directory,
            INDEX,
            JSON.stringify({ ...initial, completed }),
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
