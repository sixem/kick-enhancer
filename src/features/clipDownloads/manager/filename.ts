import { formatTimestamp } from '../vodPage.ts'

// eslint-disable-next-line no-control-regex -- Control characters are invalid in filenames.
const INVALID_FILENAME_CHARACTERS = /[\u0000-\u001f<>:"/\\|?*]/g
const RESERVED_WINDOWS_NAME =
  /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?=\.|$)/i
const MAX_BASENAME_LENGTH = 180
const MAX_BASENAME_BYTES = 255 - '.mp4'.length

function limitBasename(value: string, reserved = 0) {
  // The browser may save to a filesystem with a byte limit. Keep whole
  // code points while respecting the input field's UTF-16 length limit.
  let length = 0
  let bytes = 0
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4
    if (
      bytes > MAX_BASENAME_BYTES - reserved ||
      length + character.length > MAX_BASENAME_LENGTH - reserved
    ) {
      break
    }
    length += character.length
  }
  return value.slice(0, length)
}

type FilenameMetadata = Readonly<{
  channel?: string
  clipId: string
  title?: string
}>

export function createDefaultBasename({
  channel,
  clipId,
  title,
}: FilenameMetadata) {
  const candidates = [
    channel && title ? `${channel} - ${title}` : undefined,
    title,
    channel ? `${channel} - ${clipId}` : undefined,
    clipId,
  ]

  for (const candidate of candidates) {
    if (!candidate) {
      continue
    }

    const sanitized = cleanBasename(candidate)

    if (sanitized) {
      return sanitized
    }
  }

  return 'kick-clip'
}

function cleanBasename(value: string) {
  const basename = value
    .replace(INVALID_FILENAME_CHARACTERS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[ .]+$/g, '')

  return limitBasename(basename.replace(RESERVED_WINDOWS_NAME, '$1_'))
    .replace(/[ .]+$/g, '')
    .replace(/(?:\.mp4)+$/i, '')
    .replace(/[ .]+$/g, '')
}

export function sanitizeBasename(value: string, fallback: string) {
  return cleanBasename(value) || cleanBasename(fallback) || 'kick-clip'
}

export function withRange(basename: string, start: number, end: number) {
  const stamp = (time: number) => formatTimestamp(time).replaceAll(':', '-')
  const suffix = ` [${stamp(start)}_${stamp(end)}]`
  return limitBasename(basename, suffix.length).trimEnd() + suffix
}

export function createMp4Filename(basename: string, fallback: string) {
  return `${sanitizeBasename(basename, fallback)}.mp4`
}
