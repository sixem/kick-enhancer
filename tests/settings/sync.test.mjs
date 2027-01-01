import assert from 'node:assert/strict'
import test from 'node:test'
import { createSettingsSync } from '../../src/settings/settingsSync.ts'
import {
  DEFAULT_SETTINGS,
  parseSettings,
} from '../../src/settings/settingsFormat.ts'

function tabs() {
  let serialized = ''
  let queue = Promise.resolve()
  const events = []
  let writes = 0
  function tab(overrides = {}) {
    const instance = createSettingsSync({
      read: async () => serialized,
      write: async (text) => {
        serialized = text
        writes++
      },
      lock: (run) => {
        queue = queue.then(run)
        return queue
      },
      invalidate: () => events.push(instance),
      publish: () => {},
      onError: assert.fail,
      ...overrides,
    })
    return instance
  }
  return {
    tab,
    writes: () => writes,
    events,
    stored: () => JSON.parse(serialized),
  }
}

function edit(tab, section, values) {
  const s = tab.get()
  void tab.update({ ...s, [section]: { ...s[section], ...values } })
}

test('different changes in stale tabs merge even within one section and a refresh never echoes', async () => {
  const storage = tabs()
  const a = storage.tab(),
    b = storage.tab()
  edit(a, 'ui', { classicKick: true })
  edit(b, 'ui', { sidebarCollapsed: true })
  edit(b, 'player', { quality: '720p' })
  await Promise.all([a.flush(), b.flush()])
  await a.refresh()
  assert.equal(storage.stored().ui.classicKick, true)
  assert.equal(storage.stored().ui.sidebarCollapsed, true)
  assert.equal(a.get().player.quality, '720p')
  assert.deepEqual(a.get(), b.get())
  assert.equal(storage.writes(), 2)
  assert.equal(storage.events.length, 2)
})

test('pending slider changes survive a remote write and an explicit reset replaces stale fields', async () => {
  const storage = tabs()
  const a = storage.tab(),
    b = storage.tab()
  edit(a, 'player', { volume: 0.25 })
  edit(b, 'player', { speed: 1.5 })
  await b.flush()
  await a.refresh()
  assert.equal(a.get().player.volume, 0.25)
  assert.equal(a.get().player.speed, 1.5)
  await a.flush()
  void b.update(DEFAULT_SETTINGS, true)
  await b.flush()
  assert.deepEqual(storage.stored(), DEFAULT_SETTINGS)
})

test('a delayed refresh cannot undo a newer save', async () => {
  const gate = Promise.withResolvers()
  let first = true
  const tab = tabs().tab({
    read: async () => {
      if (first) {
        first = false
        return gate.promise
      }
      return ''
    },
  })
  const old = tab.refresh()
  edit(tab, 'chat', { showChatStatistics: true })
  await tab.flush()
  gate.resolve('')
  await old
  assert.equal(tab.get().chat.showChatStatistics, true)
})

test('an edit arriving during storage I/O is included in the next write', async () => {
  const started = Promise.withResolvers()
  const gate = Promise.withResolvers()
  const writes = []
  const tab = tabs().tab({
    write: async (text) => {
      writes.push(JSON.parse(text))
      started.resolve()
      await gate.promise
    },
  })
  edit(tab, 'player', { volume: 0.4 })
  const first = tab.flush()
  await started.promise
  edit(tab, 'player', { volume: 0.6 })
  const last = tab.flush()
  gate.resolve()
  await Promise.all([first, last])
  assert.deepEqual(
    writes.map((w) => w.player.volume),
    [0.4, 0.6],
  )
  assert.equal(tab.get().player.volume, 0.6)
})

test('validates player settings without imposing defaults on existing installations', () => {
  const player = { volume: 0, speed: 1.5, quality: '1080p60', theater: false }
  assert.deepEqual(parseSettings({ player }).player, player)
  assert.deepEqual(
    parseSettings({
      player: {
        volume: 2,
        speed: -1,
        quality: '1080pLogin required',
        theater: 'true',
      },
    }).player,
    DEFAULT_SETTINGS.player,
  )
  assert.deepEqual(
    parseSettings({ version: 8 }).player,
    DEFAULT_SETTINGS.player,
  )
})
