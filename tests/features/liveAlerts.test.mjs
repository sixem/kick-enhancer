import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHECK_INTERVAL,
  MAX_CHANNELS,
  checkChannels,
  selectedChannels,
  streamId,
} from '../../src/features/liveAlerts/model.ts'
import {
  DEFAULT_SETTINGS,
  parseSettings,
} from '../../src/settings/settingsFormat.ts'

test('alerts are opt-in with normalized, bounded channel names', () => {
  assert.equal(DEFAULT_SETTINGS.ui.liveAlerts, false)
  const settings = parseSettings({
    ...DEFAULT_SETTINGS,
    ui: {
      liveAlerts: 'true',
      alertSound: 1,
      alertChannels:
        '@Test,test,foo-bar, ../evil,https://kick.com/a,settings,%2f,example.com',
    },
  })
  assert.equal(settings.ui.alertChannels, 'test,foo-bar')
  assert.equal(settings.ui.liveAlerts, false)
  assert.equal(settings.ui.alertSound, false)
  assert.equal(
    selectedChannels(
      Array.from({ length: 50 }, (_, i) => `channel_${i}`).join(','),
    ).length,
    MAX_CHANNELS,
  )
})
test('status parsing distinguishes offline from incomplete or unrelated responses', () => {
  const status = (livestream) => streamId({ slug: 'Test', livestream }, 'test')
  assert.equal(status(null), 0)
  assert.equal(status({ id: 9 }), 9)
  assert.equal(status({ id: 9, is_live: false }), 0)
  for (const invalid of [
    {},
    { id: 0 },
    { id: -1 },
    { id: '9' },
    { id: 9, is_live: 'unknown' },
    undefined,
  ])
    assert.equal(status(invalid), undefined)
  assert.equal(
    streamId({ slug: 'other', livestream: { id: 3 } }, 'test'),
    undefined,
  )
})
test('initially live channels stay quiet and tabs share a deduplicated baseline', async () => {
  const channels = ['a', 'b']
  const first = await checkChannels(channels, '{}', 0, async (s) =>
    s === 'a' ? 0 : 17,
  )
  assert.deepEqual(first.alerts, [])
  const second = await checkChannels(
    channels,
    first.state,
    CHECK_INTERVAL,
    async (s) => (s === 'a' ? 11 : 17),
  )
  assert.deepEqual(second.alerts, ['a'])
  const otherTab = await checkChannels(
    channels,
    second.state,
    CHECK_INTERVAL + 1,
    async () => assert.fail('duplicate check'),
  )
  assert.deepEqual(otherTab.alerts, [])
  const restarted = await checkChannels(
    channels,
    otherTab.state,
    CHECK_INTERVAL * 2,
    async (s) => (s === 'a' ? 11 : 18),
  )
  assert.deepEqual(restarted.alerts, ['b'])
})
test('failures never imply offline, stale or corrupt baselines restart quietly', async () => {
  const check = (state, t, id) =>
    checkChannels(['a'], state, t * CHECK_INTERVAL, async () => id)
  const first = await check('invalid', 0, 44)
  const failed = await check(first.state, 1, undefined)
  assert.equal(JSON.parse(failed.state).a.id, 44)
  assert.deepEqual(failed.alerts, [])
  const same = await check(failed.state, 2, 44)
  assert.deepEqual(same.alerts, [])
  const offline = await check(same.state, 3, 0)
  const later = await check(offline.state, 12, 45)
  assert.deepEqual(later.alerts, [])
  const removed = await checkChannels([], later.state, Date.now(), async () =>
    assert.fail(),
  )
  assert.equal(removed.state, '{}')
})

test('a temporary offline result cannot repeat an alert for the same stream', async () => {
  let state = '{}'
  for (const [i, id] of [0, 14, 0, 14, 15].entries()) {
    const next = await checkChannels(
      ['a'],
      state,
      i * CHECK_INTERVAL,
      async () => id,
    )
    assert.deepEqual(next.alerts, [1, 4].includes(i) ? ['a'] : [])
    state = next.state
  }
})
test('failed checks are shared without alerting on the first valid response', async () => {
  const initial = await checkChannels(['a', 'b'], '{}', 0, async (slug) =>
    slug === 'a' ? undefined : 0,
  )
  const other = await checkChannels(['a', 'b'], initial.state, 1, async () =>
    assert.fail('duplicate request'),
  )
  const next = await checkChannels(
    ['a', 'b'],
    other.state,
    CHECK_INTERVAL,
    async () => 4,
  )
  assert.deepEqual(next.alerts, ['b'])
})
test('a scan cutoff preserves completed checks and prioritizes skipped channels', async () => {
  const first = await checkChannels(['a', 'b'], '{}', 0, async (slug) =>
    slug === 'a' ? 0 : null,
  )
  const order = []
  const next = await checkChannels(
    ['a', 'b'],
    first.state,
    CHECK_INTERVAL,
    async (slug) => {
      order.push(slug)
      return 42
    },
  )
  assert.deepEqual(order, ['b', 'a'])
  assert.deepEqual(next.alerts, ['a'])
})

test('a failing channel at the head of the list cannot starve unvisited channels', async () => {
  const first = await checkChannels(['a', 'b'], '{}', 0, async (slug) =>
    slug === 'a' ? undefined : null,
  )
  const order = []
  await checkChannels(
    ['a', 'b'],
    first.state,
    CHECK_INTERVAL + 1,
    async (slug) => {
      order.push(slug)
      return 0
    },
  )
  assert.deepEqual(order, ['b', 'a'])
})
