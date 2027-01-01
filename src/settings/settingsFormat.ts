import { isRecord } from '../validation.ts'
import { selectedChannels } from '../features/liveAlerts/model.ts'

function text(value: unknown) {
  return typeof value === 'string' ? value.slice(0, 512) : ''
}
function color(value: unknown, fallback: string) {
  return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)
    ? value
    : fallback
}

export const SETTINGS_VERSION = 9

export const CHAT_FONT_FAMILIES = [
  'arial',
  'verdana',
  'tahoma',
  'trebuchet',
  'georgia',
  'monospace',
] as const

export type ChatFontFamily = (typeof CHAT_FONT_FAMILIES)[number]

export const CHAT_FONT_WEIGHTS = [
  100, 200, 300, 400, 500, 600, 700, 800, 900,
] as const

export type ChatFontWeight = (typeof CHAT_FONT_WEIGHTS)[number]

export type PlayerSettings = Readonly<{
  volume: number | null
  speed: number | null
  quality: string | null
  theater: boolean | null
}>

export function parseQuality(value: unknown) {
  return typeof value === 'string' &&
    /^(?:Auto|Source|[1-9]\d{1,3}p(?:\d{1,3})?)$/.test(value)
    ? value
    : null
}

export type Settings = Readonly<{
  player: PlayerSettings
  chat: Readonly<{
    highlightWords: string
    muteWords: string
    mentionName: string
    highlightColor: string
    mentionColor: string
    matchCase: boolean
    wholeWords: boolean
    matchAuthors: boolean
    deletedMessageCacheSize: number
    fontFamily: ChatFontFamily | null
    fontSize: number | null
    fontWeight: ChatFontWeight | null
    messageDividers: boolean
    messageSpacing: number | null
    showChatStatistics: boolean
    showDeletedMessages: boolean
  }>
  ui: Readonly<{
    liveAlerts: boolean
    alertSound: boolean
    alertChannels: string
    resumeVods: boolean
    clipLimit: number
    retryClips: boolean
    optimizeRendering: boolean
    reduceBackgroundActivity: boolean
    classicKick: boolean
    disableBackgroundGradient: boolean
    hideChatLeaderboard: boolean
    hideFollowingRecommendations: boolean
    hideGamblingStreams: boolean
    hideHomepageCarousel: boolean
    hideRecommendedChannels: boolean
    rememberSidebarState: boolean
    showClipDownloadButtons: boolean
    showHiddenViewerCounts: boolean
    showStreamUptime: boolean
    sidebarCollapsed: boolean
  }>
  version: typeof SETTINGS_VERSION
}>

export type SettingsFileResult =
  | Readonly<{
      compatibilityWarning: boolean
      ok: true
      settings: Settings
    }>
  | Readonly<{
      ok: false
    }>

export const CHAT_FONT_SIZE_DEFAULT = 14
export const CHAT_FONT_SIZE_MAX = 24
export const CHAT_FONT_SIZE_MIN = 10
export const CHAT_DELETED_MESSAGE_CACHE_SIZE_DEFAULT = 250
export const CHAT_DELETED_MESSAGE_CACHE_SIZE_MAX = 1_000
export const CHAT_DELETED_MESSAGE_CACHE_SIZE_MIN = 50
export const CHAT_DELETED_MESSAGE_CACHE_SIZE_STEP = 50
export const CHAT_FONT_WEIGHT_DEFAULT = 400
export const CHAT_FONT_WEIGHT_MAX = 900
export const CHAT_FONT_WEIGHT_MIN = 100
export const CHAT_MESSAGE_SPACING_DEFAULT = 4
export const CHAT_MESSAGE_SPACING_MAX = 12
export const CHAT_MESSAGE_SPACING_MIN = 0

export const DEFAULT_SETTINGS: Settings = {
  player: { volume: null, speed: null, quality: null, theater: null },
  chat: {
    highlightWords: '',
    muteWords: '',
    mentionName: '',
    highlightColor: '#53fc18',
    mentionColor: '#ffb545',
    matchCase: false,
    wholeWords: false,
    matchAuthors: false,
    deletedMessageCacheSize: CHAT_DELETED_MESSAGE_CACHE_SIZE_DEFAULT,
    fontFamily: null,
    fontSize: null,
    fontWeight: null,
    messageDividers: false,
    messageSpacing: null,
    showChatStatistics: false,
    showDeletedMessages: false,
  },
  ui: {
    liveAlerts: false,
    alertSound: false,
    alertChannels: '',
    resumeVods: false,
    clipLimit: 1,
    retryClips: true,
    optimizeRendering: true,
    reduceBackgroundActivity: true,
    classicKick: false,
    disableBackgroundGradient: false,
    hideChatLeaderboard: false,
    hideFollowingRecommendations: false,
    hideGamblingStreams: false,
    hideHomepageCarousel: false,
    hideRecommendedChannels: false,
    rememberSidebarState: false,
    showClipDownloadButtons: true,
    showHiddenViewerCounts: true,
    showStreamUptime: false,
    sidebarCollapsed: false,
  },
  version: SETTINGS_VERSION,
}

export function parseSettings(value: unknown): Settings {
  if (!isRecord(value)) {
    return DEFAULT_SETTINGS
  }

  const player = isRecord(value.player) ? value.player : {}
  const chat = isRecord(value.chat) ? value.chat : {}
  const ui = isRecord(value.ui) ? value.ui : {}

  return {
    player: {
      volume:
        typeof player.volume === 'number' &&
        player.volume >= 0 &&
        player.volume <= 1
          ? player.volume
          : null,
      speed:
        typeof player.speed === 'number' &&
        player.speed >= 0.25 &&
        player.speed <= 4
          ? player.speed
          : null,
      quality: parseQuality(player.quality),
      theater: typeof player.theater === 'boolean' ? player.theater : null,
    },
    chat: {
      highlightWords: text(chat.highlightWords),
      muteWords: text(chat.muteWords),
      mentionName: text(chat.mentionName).slice(0, 64),
      highlightColor: color(chat.highlightColor, '#53fc18'),
      mentionColor: color(chat.mentionColor, '#ffb545'),
      matchCase: chat.matchCase === true,
      wholeWords: chat.wholeWords === true,
      matchAuthors: chat.matchAuthors === true,
      deletedMessageCacheSize: normalizeDeletedMessageCacheSize(
        chat.deletedMessageCacheSize,
      ),
      fontFamily: normalizeChatFontFamily(chat.fontFamily),
      fontSize: normalizeChatValue(
        chat.fontSize,
        CHAT_FONT_SIZE_MIN,
        CHAT_FONT_SIZE_MAX,
      ),
      fontWeight: normalizeChatFontWeight(chat.fontWeight),
      messageDividers: chat.messageDividers === true,
      messageSpacing: normalizeChatValue(
        chat.messageSpacing,
        CHAT_MESSAGE_SPACING_MIN,
        CHAT_MESSAGE_SPACING_MAX,
      ),
      showChatStatistics: chat.showChatStatistics === true,
      showDeletedMessages: chat.showDeletedMessages === true,
    },
    ui: {
      liveAlerts: ui.liveAlerts === true,
      alertSound: ui.alertSound === true,
      alertChannels: selectedChannels(ui.alertChannels).join(','),
      resumeVods: ui.resumeVods === true,
      clipLimit: ui.clipLimit === 2 || ui.clipLimit === 3 ? ui.clipLimit : 1,
      retryClips: ui.retryClips !== false,
      optimizeRendering: ui.optimizeRendering !== false,
      reduceBackgroundActivity: ui.reduceBackgroundActivity !== false,
      classicKick: ui.classicKick === true,
      disableBackgroundGradient: ui.disableBackgroundGradient === true,
      hideChatLeaderboard: ui.hideChatLeaderboard === true,
      hideFollowingRecommendations: ui.hideFollowingRecommendations === true,
      hideGamblingStreams: ui.hideGamblingStreams === true,
      hideHomepageCarousel: ui.hideHomepageCarousel === true,
      hideRecommendedChannels: ui.hideRecommendedChannels === true,
      rememberSidebarState: ui.rememberSidebarState === true,
      showClipDownloadButtons: ui.showClipDownloadButtons !== false,
      showHiddenViewerCounts: ui.showHiddenViewerCounts !== false,
      showStreamUptime: ui.showStreamUptime === true,
      sidebarCollapsed: ui.sidebarCollapsed === true,
    },
    version: SETTINGS_VERSION,
  }
}

export function parseSettingsFile(text: string): SettingsFileResult {
  let value: unknown

  try {
    value = JSON.parse(text)
  } catch {
    return {
      ok: false,
    }
  }

  if (!isRecord(value) || !hasRecognizedSetting(value)) {
    return {
      ok: false,
    }
  }

  const settings = parseSettings(value)

  return {
    compatibilityWarning: !matchesCanonicalValue(value, settings),
    ok: true,
    settings,
  }
}

export function serializeSettings(settings: Settings) {
  return `${JSON.stringify(settings, null, 2)}\n`
}

export function normalizeChatFontFamily(value: unknown): ChatFontFamily | null {
  return typeof value === 'string' &&
    (CHAT_FONT_FAMILIES as readonly string[]).includes(value)
    ? (value as ChatFontFamily)
    : null
}

export function normalizeChatFontWeight(value: unknown): ChatFontWeight | null {
  return typeof value === 'number' &&
    (CHAT_FONT_WEIGHTS as readonly number[]).includes(value)
    ? (value as ChatFontWeight)
    : null
}

export function normalizeDeletedMessageCacheSize(value: unknown) {
  const normalized = normalizeChatValue(
    value,
    CHAT_DELETED_MESSAGE_CACHE_SIZE_MIN,
    CHAT_DELETED_MESSAGE_CACHE_SIZE_MAX,
  )

  if (normalized === null) {
    return CHAT_DELETED_MESSAGE_CACHE_SIZE_DEFAULT
  }

  return (
    Math.round(normalized / CHAT_DELETED_MESSAGE_CACHE_SIZE_STEP) *
    CHAT_DELETED_MESSAGE_CACHE_SIZE_STEP
  )
}

export function normalizeChatValue(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }

  return Math.min(max, Math.max(min, Math.round(value)))
}

function hasRecognizedSetting(value: Record<string, unknown>) {
  return (
    hasRecognizedSectionValue(value.player, DEFAULT_SETTINGS.player) ||
    hasRecognizedSectionValue(value.chat, DEFAULT_SETTINGS.chat) ||
    hasRecognizedSectionValue(value.ui, DEFAULT_SETTINGS.ui)
  )
}

function hasRecognizedSectionValue(
  value: unknown,
  expected: Record<string, unknown>,
) {
  return (
    isRecord(value) &&
    Object.keys(expected).some((key) =>
      Object.prototype.hasOwnProperty.call(value, key),
    )
  )
}

function matchesCanonicalValue(value: unknown, expected: unknown): boolean {
  if (!isRecord(expected)) {
    return Object.is(value, expected)
  }

  if (!isRecord(value)) {
    return false
  }

  const expectedKeys = Object.keys(expected)
  const valueKeys = Object.keys(value)

  return (
    expectedKeys.length === valueKeys.length &&
    expectedKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(value, key) &&
        matchesCanonicalValue(value[key], expected[key]),
    )
  )
}
