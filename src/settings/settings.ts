import { GM } from '$'

import { createLogger } from '../logging/logger'
import { DEFAULT_SETTINGS, type Settings } from './settingsFormat'
import { notifySettingsListeners } from './settingsListeners'
import { createSettingsSync } from './settingsSync'

export * from './settingsFormat'

type SettingsListener = (settings: Settings) => void
export type SettingsSelector<Value> = (settings: Settings) => Value

const SETTINGS_KEY = 'settings'
const log = createLogger('settings')
const listeners = new Set<SettingsListener>()
let installed = false
let channel: BroadcastChannel | undefined
const sync = createSettingsSync({
  read: () => GM.getValue(SETTINGS_KEY, ''),
  write: (value) => GM.setValue(SETTINGS_KEY, value),
  lock: (operation) =>
    navigator.locks
      ? navigator.locks.request('kick-enhancer:settings', operation)
      : operation(),
  publish: notifyListeners,
  invalidate: () => channel?.postMessage('changed'),
  onError: (error) => log.error('Settings sync failed', error),
})

function notifyListeners() {
  notifySettingsListeners(listeners, sync.get(), reportListenerError)
}

function reportListenerError(error: unknown) {
  log.error('Settings listener failed', error)
}

function refresh() {
  if (!document.hidden) void sync.refresh()
}

export async function initializeSettings() {
  if (!installed) {
    installed = true
    // Other scripts on this origin can also use BroadcastChannel. Only
    // announce a change and reload from our own private storage.
    try {
      channel = new BroadcastChannel('kick-enhancer:settings')
      channel.onmessage = ({ data }) => {
        if (data === 'changed') void sync.refresh()
      }
    } catch {
      // When messaging is unavailable, focus and visibility still resync.
    }
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    window.addEventListener('pagehide', () => void sync.flush())
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void sync.flush()
      else refresh()
    })
  }
  await sync.refresh()
}

export function getSettings() {
  return sync.get()
}

export function resetSettings() {
  return sync.update(DEFAULT_SETTINGS, true)
}

export function replaceSettings(settings: Settings) {
  return sync.update(settings, true)
}

export function subscribeSettings(listener: SettingsListener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Emits the current selection synchronously, then only when it changes.
export function observeSection<K extends keyof Settings>(
  section: K,
  fields: readonly (keyof Settings[K])[],
  listener: (section: Settings[K]) => void,
) {
  return observeSetting(
    (settings) => settings[section],
    listener,
    (previous, next) =>
      fields.every((key) => Object.is(previous[key], next[key])),
  )
}

export function observeSetting<Value>(
  selector: SettingsSelector<Value>,
  listener: (value: Value) => void,
  equal?: (previous: Value, next: Value) => boolean,
) {
  let currentValue = selector(sync.get())
  notifySettingsListeners([listener], currentValue, reportListenerError)
  return subscribeSettings((settings) => {
    const nextValue = selector(settings)
    if (Object.is(currentValue, nextValue) || equal?.(currentValue, nextValue))
      return
    currentValue = nextValue
    listener(currentValue)
  })
}

export function updateSettings(update: (settings: Settings) => Settings) {
  return sync.update(update(sync.get()))
}
