import {
  DEFAULT_SETTINGS,
  parseSettings,
  type Settings,
} from './settingsFormat.ts'
import { createSettingsPersistence } from './settingsPersistence.ts'

const sections = ['chat', 'ui', 'player'] as const
type Options = {
  read: () => Promise<string>
  write: (value: string) => Promise<void>
  lock: (operation: () => Promise<void>) => Promise<void>
  publish: () => void
  invalidate: () => void
  onError: (error: unknown) => void
}

// Pending edits are field-level. The stored snapshot can change while a
// slider is moving, a previous write is in flight or this tab is asleep.
export function createSettingsSync(options: Options) {
  let current = DEFAULT_SETTINGS
  let revision = 0
  let readId = 0
  const dirty = new Map<string, number>()
  const persistence = createSettingsPersistence({
    onError: options.onError,
    write: () => options.lock(save),
  })

  async function read() {
    const text = await options.read()
    if (!text) return DEFAULT_SETTINGS
    try {
      return parseSettings(JSON.parse(text))
    } catch {
      return DEFAULT_SETTINGS
    }
  }

  function merge(latest: Settings) {
    const merged = { ...latest }
    for (const section of sections) {
      const values = { ...latest[section] }
      for (const [key, value] of Object.entries(current[section])) {
        if (dirty.has(`${section}.${key}`))
          Object.assign(values, { [key]: value })
      }
      Object.assign(merged, { [section]: values })
    }
    return merged
  }

  function apply(latest: Settings) {
    const next = merge(latest)
    if (JSON.stringify(next) === JSON.stringify(current)) return
    current = next
    options.publish()
  }

  async function refresh() {
    const id = ++readId
    try {
      const latest = await read()
      if (id === readId) apply(latest)
    } catch (error) {
      options.onError(error)
    }
  }

  async function save() {
    if (!dirty.size) return
    const latest = await read()
    const saved = merge(latest)
    const through = revision
    await options.write(JSON.stringify(saved))
    // An older refresh must never roll back the write we just completed.
    readId++
    for (const [key, changed] of dirty)
      if (changed <= through) dirty.delete(key)
    apply(saved)
    options.invalidate()
  }

  function update(next: Settings, replace = false) {
    let changed = false
    for (const section of sections) {
      for (const [key, value] of Object.entries(next[section])) {
        if (!replace && Object.is(Reflect.get(current[section], key), value))
          continue
        dirty.set(`${section}.${key}`, ++revision)
        changed = true
      }
    }
    if (!changed) return persistence.whenIdle()
    current = next
    const pending = persistence.schedule(String(revision))
    options.publish()
    return pending
  }

  return {
    get: () => current,
    update,
    refresh,
    flush: () => persistence.flush(),
  }
}
