import assert from 'node:assert/strict'
import test from 'node:test'

import { Window } from 'happy-dom'

import {
  cleanupViewerCountDom,
  renderViewerCounts,
} from '../../../src/features/viewerCounts/render/index.ts'
import { ViewerCountStore } from '../../../src/features/viewerCounts/model/store.ts'
import { normalizeViewerCountPayload } from '../../../src/features/viewerCounts/model/normalize.ts'

const DEFAULT_OPTIONS = {
  optimizeRendering: true,
  hideFollowingRecommendations: false,
  hideGamblingStreams: false,
  hideRecommendedChannels: false,
  showHiddenViewerCounts: true,
  showStreamUptime: true,
}

test('renders a hidden channel count beside the stream title', (t) => {
  const document = installDom(t, '/channel-one')
  const store = createStore([
    stream('channel-one', {
      viewerCount: 1_234,
    }),
  ])
  document.body.innerHTML = `
    <main>
      <h1 data-testid="livestream-title">Channel title</h1>
    </main>
  `

  const result = renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  const count = document.querySelector(
    '[data-ke-viewer-count][data-ke-target="channel"]',
  )

  assert.equal(result.activeChannelSlug, 'channel-one')
  assert.equal(result.counts.channel, 1)
  assert.deepEqual([...result.targetSlugs], ['channel-one'])
  assert.equal(count?.getAttribute('aria-label'), '1,234 viewers')
  assert.equal(
    count?.querySelector('.ke-viewer-count-channel__value')?.textContent,
    '1,234',
  )
})

test('cached pages stop contributing viewer requests until restored', (t) => {
  const doc = installDom(t, '/browse')
  doc.documentElement.style.setProperty('--chatroom-timestamps-display', 'none')
  doc.body.innerHTML =
    '<div><main><article data-testid="livestream-results-card"><a data-testid="media-card-thumbnail" href="/card-one"><span>LIVE</span></a></article></main></div>'
  const store = createStore([stream('card-one', { viewerCount: 1234 })])
  const targets = (options = DEFAULT_OPTIONS) => [
    ...renderViewerCounts(store, undefined, options).targetSlugs,
  ]
  const route = doc.body.firstElementChild
  assert.deepEqual(targets(), ['card-one'])
  route.style.cssText = 'color:red;display:none!important'
  assert.deepEqual(targets(), [])
  assert.equal(doc.querySelector('[data-ke-viewer-count]'), null)
  assert.deepEqual(targets({ ...DEFAULT_OPTIONS, optimizeRendering: false }), [
    'card-one',
  ])
  route.style.display = ''
  assert.deepEqual(targets(), ['card-one'])
})

test('renders and reconciles card count and uptime elements', (t) => {
  const document = installDom(t, '/browse')
  const store = createStore([
    stream('card-one', {
      startedAt: Date.now() - 65 * 60_000,
      viewerCount: 1_234,
    }),
  ])
  document.body.innerHTML = `
    <article data-testid="livestream-results-card">
      <a data-testid="media-card-thumbnail" href="/card-one">
        <span data-native-live>LIVE</span>
      </a>
    </article>
  `

  const firstResult = renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  const nativeLive = document.querySelector('[data-native-live]')

  assert.equal(firstResult.counts.cards, 1)
  assert.equal(firstResult.counts.cardUptimes, 1)
  assert.match(
    document.querySelector('[data-ke-viewer-count][data-ke-target="card"]')
      ?.textContent ?? '',
    /^1\.2K watching$/,
  )
  assert.equal(
    document.querySelector('[data-ke-stream-uptime][data-ke-target="card"]')
      ?.textContent,
    '1h 5m',
  )
  assert.equal(
    nativeLive?.getAttribute('data-ke-native-card-live-hidden'),
    'card-one',
  )

  store.clear()
  const secondResult = renderViewerCounts(store, undefined, DEFAULT_OPTIONS)

  assert.equal(secondResult.counts.cards, 0)
  assert.equal(secondResult.counts.cardUptimes, 0)
  assert.equal(document.querySelector('[data-ke-viewer-count]'), null)
  assert.equal(document.querySelector('[data-ke-stream-uptime]'), null)
  assert.equal(
    nativeLive?.hasAttribute('data-ke-native-card-live-hidden'),
    false,
  )
})

test('fills counts on newly added cards when fallback data omits visibility metadata', (t) => {
  const document = installDom(t, '/browse')
  const store = new ViewerCountStore()
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  document.body.innerHTML = `
    <article data-testid="livestream-results-card">
      <a data-testid="media-card-thumbnail" href="/later-card">
        <span>LIVE</span>
      </a>
    </article>
  `
  assert.deepEqual(
    [...renderViewerCounts(store, undefined, DEFAULT_OPTIONS).targetSlugs],
    ['later-card'],
  )
  const normalized = normalizeViewerCountPayload(
    'CHANNEL_DETAILS',
    {
      slug: 'later-card',
      livestream: {
        id: 123,
        viewer_count: 42,
        start_time: new Date(Date.now() - 60_000).toISOString(),
      },
    },
    Date.now(),
  )
  assert.equal(normalized.kind, 'streams')
  assert.equal(normalized.streams[0].showViewCount, true)
  store.upsertStreams(normalized.streams)
  const result = renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  assert.equal(result.counts.cards, 1)
  assert.equal(result.counts.cardUptimes, 1)
  assert.equal(
    document.querySelector('[data-ke-viewer-count]')?.textContent,
    '42 watching',
  )
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  assert.equal(document.querySelectorAll('[data-ke-viewer-count]').length, 1)

  // KICK can add its own count after the fallback has already rendered.
  const native = document.createElement('div')
  native.innerHTML = '<span>42</span> watching'
  document.querySelector('a').append(native)
  assert.equal(
    renderViewerCounts(store, undefined, DEFAULT_OPTIONS).counts.cards,
    0,
  )
  assert.equal(document.querySelector('[data-ke-viewer-count]'), null)
  native.remove()
  assert.equal(
    renderViewerCounts(store, undefined, DEFAULT_OPTIONS).counts.cards,
    1,
  )
  renderViewerCounts(store, undefined, {
    ...DEFAULT_OPTIONS,
    showHiddenViewerCounts: false,
  })
  assert.equal(document.querySelector('[data-ke-viewer-count]'), null)
})

test('keeps native card counts without duplicating them', (t) => {
  const document = installDom(t, '/browse')
  const store = createStore([stream('card-one')])
  for (const markup of [
    '<span title="100">100</span> watching',
    '<span>100</span> watching',
  ]) {
    document.body.innerHTML = `
      <article data-testid="livestream-results-card">
        <a data-testid="media-card-thumbnail" href="/card-one">
          <span>LIVE</span><div>${markup}</div>
        </a>
      </article>
    `
    assert.equal(
      renderViewerCounts(store, undefined, DEFAULT_OPTIONS).counts.cards,
      0,
    )
    assert.equal(document.querySelector('[data-ke-viewer-count]'), null)
  }
})

test('renders sidebar and linked tooltip enhancements independently', (t) => {
  const document = installDom(t, '/browse')
  const store = createStore([
    stream('sidebar-one', {
      startedAt: Date.now() - 65 * 60_000,
      viewerCount: 987,
    }),
  ])
  document.body.innerHTML = `
    <aside id="sidebar-wrapper">
      <a
        aria-describedby="sidebar-one-tooltip"
        data-testid="sidebar-following-channel-sidebar-one"
        href="/sidebar-one"
      >
        <img alt="Sidebar One">
        <div class="items-center">
          <span class="bg-green-500"></span>
          <span data-sidebar-native-live>LIVE</span>
        </div>
      </a>
    </aside>
    <div id="sidebar-one-tooltip" role="tooltip">
      <div class="flex">
        <span>Sidebar One</span>
        <span class="bg-green-500"></span>
        <span data-tooltip-native-live>LIVE</span>
      </div>
    </div>
  `

  const result = renderViewerCounts(
    store,
    {
      displayName: 'Sidebar One',
      slug: 'sidebar-one',
    },
    DEFAULT_OPTIONS,
  )

  assert.equal(result.counts.sidebar, 1)
  assert.equal(result.counts.sidebarUptimes, 1)
  assert.equal(result.counts.tooltips, 1)
  assert.equal(result.counts.tooltipUptimes, 1)
  assert.equal(
    document.querySelector('[data-ke-viewer-count][data-ke-target="sidebar"]')
      ?.textContent,
    '987',
  )
  assert.equal(
    document.querySelector('[data-ke-viewer-count][data-ke-target="tooltip"]')
      ?.textContent,
    '987',
  )
  assert.equal(
    document.querySelectorAll('[data-ke-native-live-hidden]').length,
    2,
  )

  cleanupViewerCountDom()

  assert.equal(document.querySelector('[data-ke-viewer-count]'), null)
  assert.equal(document.querySelector('[data-ke-stream-uptime]'), null)
  assert.equal(document.querySelector('[data-ke-native-live-hidden]'), null)
  assert.equal(
    document.querySelector('[data-ke-sidebar-uptime-container]'),
    null,
  )
  assert.equal(
    document.querySelector('[data-ke-tooltip-uptime-container]'),
    null,
  )
})

test('trusts a native LIVE label when sidebar privacy metadata is missing', (t) => {
  const document = installDom(t, '/browse')
  const store = createStore([
    stream('sidebar-one', {
      showViewCount: true,
      viewerCount: 987,
    }),
  ])
  document.body.innerHTML = `
    <aside id="sidebar-wrapper">
      <a
        data-testid="sidebar-following-channel-sidebar-one"
        href="/sidebar-one"
      >
        <div class="items-center">
          <span class="bg-green-500"></span>
          <span data-sidebar-native-live>LIVE</span>
        </div>
      </a>
    </aside>
  `

  const result = renderViewerCounts(store, undefined, DEFAULT_OPTIONS)

  assert.equal(result.counts.sidebar, 1)
  assert.equal(
    document.querySelector('[data-ke-viewer-count][data-ke-target="sidebar"]')
      ?.textContent,
    '987',
  )
  assert.equal(
    document
      .querySelector('[data-sidebar-native-live]')
      ?.getAttribute('data-ke-native-live-hidden'),
    'sidebar-one',
  )
})

function installDom(t, pathname) {
  const browser = new Window({
    url: `https://kick.com${pathname}`,
  })
  const globals = {
    document: browser.document,
    Element: browser.Element,
    HTMLAnchorElement: browser.HTMLAnchorElement,
    HTMLElement: browser.HTMLElement,
    Node: browser.Node,
    SVGElement: browser.SVGElement,
    window: browser,
  }
  const previousDescriptors = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  )

  Object.defineProperty(browser, 'matchMedia', {
    configurable: true,
    value: () => ({
      matches: true,
    }),
  })

  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value,
      writable: true,
    })
  }

  t.after(() => {
    browser.close()

    for (const [key, descriptor] of previousDescriptors) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor)
      } else {
        delete globalThis[key]
      }
    }
  })

  return browser.document
}

function createStore(streams) {
  const store = new ViewerCountStore()
  store.upsertStreams(streams)
  return store
}

function stream(channelSlug, overrides = {}) {
  return {
    capturedAt: Date.now(),
    channelSlug,
    isLive: true,
    showViewCount: false,
    source: 'channel-details',
    viewerCount: 100,
    ...overrides,
  }
}

test('redesigned Following cards keep native counts and fill missing ones', (t) => {
  const document = installDom(t, '/following')
  const store = createStore([
    stream('card-one', { startedAt: Date.now() - 600000, viewerCount: 1234 }),
  ])
  const options = { ...DEFAULT_OPTIONS, hideFollowingRecommendations: true }
  document.body.innerHTML = `
    <div data-testid="following"><section data-testid="following-channels">
      <div data-testid="livestream-results-card">
        <a data-testid="media-card-thumbnail" href="/card-one"></a>
        <div data-nosnippet="true"><div data-testid="live-status-dot"></div><span title="1234">1.2K</span></div>
        <a href="/category/slots">Slots</a>
      </div>
    </section></div>`
  const render = () => renderViewerCounts(store, undefined, options)
  const first = render()
  assert.equal(first.counts.cards, 0)
  assert.equal(first.counts.cardUptimes, 1)
  const status = document.querySelector('[data-nosnippet]')
  status.innerHTML = '<span>LIVE</span>'
  assert.equal(render().counts.cards, 1)
  assert.equal(render().counts.cardUptimes, 1)
  assert.equal(status.textContent, 'LIVE')
  assert.equal(render().counts.cards, 1)
  assert.equal(document.querySelectorAll('[data-ke-viewer-count]').length, 1)
  options.hideGamblingStreams = true
  assert.equal(render().counts.cards, 0)
  assert.equal(document.querySelectorAll('[data-ke-stream-uptime]').length, 0)
})

test('collapsed sidebar previews show uptime beside the native viewer badge', (t) => {
  const document = installDom(t, '/following')
  const store = createStore([
    stream('sidebar-one', { startedAt: Date.now() - 65 * 60_000 }),
  ])
  document.body.innerHTML = `
    <main data-sidebar="false">
      <aside id="sidebar-wrapper">
        <a data-testid="sidebar-following-channel-1" href="/sidebar-one" aria-controls="preview">
          <span>LIVE</span>
        </a>
      </aside>
    </main>
    <div id="preview" data-scope="hover-card" data-part="content">
      <div class="aspect-video">
        <div data-nosnippet><span>1.2K</span></div>
      </div>
    </div>`
  const target = { displayName: 'Sidebar One', slug: 'sidebar-one' }
  const result = renderViewerCounts(store, target, DEFAULT_OPTIONS)
  assert.equal(result.counts.sidebarUptimes, 0)
  assert.equal(result.counts.tooltipUptimes, 1)
  assert.equal(result.counts.tooltips, 0)
  assert.ok(document.querySelector('.aspect-video > [data-ke-stream-uptime]'))
  assert.equal(document.querySelector('[data-nosnippet]').textContent, '1.2K')
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  assert.equal(document.querySelector('#preview [data-ke-stream-uptime]'), null)
})

test('preview replaces a LIVE label even when the feed omits count visibility', (t) => {
  const document = installDom(t, '/following')
  const store = createStore([
    stream('sidebar-one', { showViewCount: true, viewerCount: 987 }),
  ])
  document.body.innerHTML = `
    <aside id="sidebar-wrapper">
      <a data-testid="sidebar-following-channel-1" href="/sidebar-one" aria-describedby="preview"></a>
    </aside>
    <div id="preview" data-scope="hover-card" data-part="content">
      <div class="aspect-video"><div data-nosnippet><span>LIVE</span></div></div>
    </div>`
  const target = { displayName: 'Sidebar One', slug: 'sidebar-one' }
  renderViewerCounts(store, target, {
    ...DEFAULT_OPTIONS,
    showStreamUptime: false,
  })
  assert.equal(
    document.querySelector('#preview [data-ke-viewer-count]')?.textContent,
    '987',
  )
  assert.ok(document.querySelector('#preview [data-ke-native-live-hidden]'))
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  assert.equal(
    document.querySelector('#preview [data-ke-native-live-hidden]'),
    null,
  )
})

test('Similar channels have independent rows and previews even for followed channels', (t) => {
  const document = installDom(t, '/channel')
  const store = createStore([
    stream('sidebar-one', { startedAt: Date.now() - 65 * 60_000 }),
  ])
  document.body.innerHTML = `
    <aside id="sidebar-wrapper">
      <a data-testid="sidebar-following-channel-1" href="/sidebar-one">
        <div><span>123</span></div>
      </a>
      <a data-testid="sidebar-similar-channel-2" href="/sidebar-one" aria-controls="similar-preview">
        <div><span>LIVE</span></div>
      </a>
    </aside>
    <div id="similar-preview" data-scope="hover-card" data-part="content">
      <div class="aspect-video"><div data-nosnippet><span>123</span></div></div>
    </div>`
  const target = {
    displayName: 'Sidebar One',
    slug: 'sidebar-one',
    sourceTestId: 'sidebar-similar-channel-2',
  }
  const result = renderViewerCounts(store, target, DEFAULT_OPTIONS)
  assert.equal(result.counts.sidebarUptimes, 2)
  assert.equal(result.counts.sidebar, 1)
  assert.equal(result.counts.tooltipUptimes, 1)

  const hidden = renderViewerCounts(store, target, {
    ...DEFAULT_OPTIONS,
    hideRecommendedChannels: true,
  })
  assert.equal(hidden.counts.sidebarUptimes, 1)
  assert.equal(hidden.counts.sidebar, 0)
  assert.equal(hidden.counts.tooltipUptimes, 0)
  assert.equal(document.querySelector('[data-ke-native-live-hidden]'), null)
})

test('active-channel preview keeps uptime by the heading without a thumbnail', (t) => {
  const document = installDom(t, '/sidebar-one')
  const store = createStore([
    stream('sidebar-one', { startedAt: Date.now() - 65 * 60_000 }),
  ])
  document.body.innerHTML = `
    <aside id="sidebar-wrapper">
      <a data-testid="sidebar-following-channel-1" href="/sidebar-one" aria-controls="compact"></a>
    </aside>
    <div id="compact" data-scope="hover-card" data-part="content">
      <div class="flex flex-col">
        <a href="/sidebar-one">Sidebar One</a>
        <span>123</span>
        <a href="/category/irl">IRL</a>
      </div>
    </div>`
  const target = { displayName: 'Sidebar One', slug: 'sidebar-one' }
  renderViewerCounts(store, target, DEFAULT_OPTIONS)
  renderViewerCounts(store, target, DEFAULT_OPTIONS)
  assert.equal(
    document.querySelectorAll('#compact .ke-stream-uptime-compact').length,
    1,
  )
  assert.equal(document.querySelector('#compact [data-ke-viewer-count]'), null)
  assert.equal(document.querySelector('#compact span').textContent, '123')
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  assert.equal(document.querySelector('#compact [data-ke-stream-uptime]'), null)
})

test('places a restored channel count with the visible Share and More buttons', (t) => {
  const document = installDom(t, '/channel-one')
  const store = createStore([stream('channel-one')])
  const actions = `
    <button><svg data-ds-icon="Share"></svg></button>
    <button><svg data-ds-icon="MoreVertical"></svg></button>`
  document.body.innerHTML = `
    <main id="channel-content">
      <div hidden style="display:none">
        <h2 data-testid="livestream-title">Mobile</h2>
        <span data-testid="viewer-count">123</span>
        <div>${actions}</div>
      </div>
      <div><h2 data-testid="livestream-title">Desktop</h2></div>
      <div><div><button data-testid="sub-button"></button></div></div>
      <div id="actions">${actions}</div>
    </main>`
  const row = document.getElementById('actions')
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  const count = row.firstElementChild
  assert.equal(count.dataset.keTarget, 'channel')
  assert.equal(count.nextElementSibling.tagName, 'BUTTON')
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  assert.equal(row.firstElementChild, count)
  assert.equal(
    document.querySelectorAll('[data-ke-target="channel"]').length,
    1,
  )

  const native = document.createElement('div')
  native.dataset.testid = 'viewer-count'
  row.prepend(native)
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  assert.equal(document.querySelector('[data-ke-target="channel"]'), null)
  assert.equal(row.firstElementChild, native)
})

test('moves the same viewer count between narrow and wide channel headers', (t) => {
  const document = installDom(t, '/channel-one')
  const store = createStore([stream('channel-one')])
  document.body.innerHTML = `
    <main id="channel-content">
      <div id="narrow">
        <div><h1 data-testid="channel-username">Channel One</h1></div>
        <span><span>500 followers</span></span>
        <div><h2 data-testid="livestream-title">Mobile title</h2></div>
      </div>
      <div id="wide" style="display:none">
        <div><h2 data-testid="livestream-title">Desktop title</h2></div>
        <div id="actions">
          <button><svg data-ds-icon="Share"></svg></button>
          <button><svg data-ds-icon="MoreVertical"></svg></button>
        </div>
      </div>
    </main>`
  const narrow = document.getElementById('narrow')
  const wide = document.getElementById('wide')
  const followers = narrow.querySelector('span')
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  const count = followers.querySelector('[data-ke-target="channel"]')
  assert.ok(count)
  assert.equal(followers.firstElementChild.textContent, '500 followers')
  narrow.style.display = 'none'
  wide.style.display = 'block'
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  assert.equal(document.getElementById('actions').firstElementChild, count)
  assert.equal(followers.textContent, '500 followers')
  narrow.style.display = 'block'
  wide.style.display = 'none'
  renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  assert.equal(followers.lastElementChild, count)
  assert.equal(
    document.querySelectorAll('[data-ke-target="channel"]').length,
    1,
  )
})

test('keeps the live count on the channel profile and tabs, excluding replays and stale routes', (t) => {
  const document = installDom(t, '/channel-one')
  const store = createStore([stream('channel-one')])
  document.body.innerHTML = `
    <main id="channel-content">
      <div data-testid="channel-avatar" data-variant="live"></div>
      <div><h1 data-testid="channel-username">Channel One</h1></div>
      <div><span class="text-surface-fg-subtle"></span></div>
      <a data-testid="channel-home-tab" href="/channel-one">Home</a>
    </main>`
  const render = () => renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  const followers = document.querySelector('.text-surface-fg-subtle')
  assert.equal(render().counts.channel, 1)
  const count = followers.firstElementChild
  const total = document.createElement('span')
  total.textContent = '400 followers'
  followers.append(total)
  for (const tab of ['about', 'videos', 'clips', 'schedule', 'chat']) {
    window.history.replaceState(null, '', `/channel-one/${tab}`)
    assert.equal(render().counts.channel, 1)
    assert.equal(followers.lastElementChild, count)
    assert.equal(followers.firstElementChild, total)
  }
  for (const path of [
    '/channel-one/videos/123',
    '/channel-one/clips/clip_abc',
    '/other/videos',
  ]) {
    window.history.replaceState(null, '', path)
    assert.equal(render().counts.channel, 0)
    assert.equal(count.isConnected, false)
  }
  window.history.replaceState(null, '', '/channel-one/videos')
  document.querySelector('[data-testid="channel-avatar"]').dataset.variant =
    'offline'
  assert.equal(render().counts.channel, 0)
})

test('only active recordings receive stream badges in a VOD grid', (t) => {
  const document = installDom(t, '/channel-one/videos')
  const store = createStore([
    stream('channel-one', { startedAt: Date.now() - 65 * 60_000 }),
  ])
  const card = (href, badge) => `
    <div data-testid="vods-card">
      <a data-testid="media-card-thumbnail" href="${href}">
        <div data-nosnippet>${badge}</div>
      </a>
    </div>`
  const live = '<span class="text-glass-fg-brand">LIVE</span>'
  document.body.innerHTML = [
    card('/channel-one/videos/active', live),
    card('/channel-one/videos/archived', '<span>2:30:10</span>'),
    card('/channel-one/clips/clip_1', live),
    card('https://example.org/channel-one/videos/other', live),
  ].join('')
  const render = () => renderViewerCounts(store, undefined, DEFAULT_OPTIONS)
  const first = render()
  assert.equal(first.counts.cardUptimes, 1)
  assert.equal(first.counts.cards, 1)
  const badge = document.querySelector('[data-nosnippet]')
  assert.equal(
    badge.parentElement.querySelector('[data-ke-stream-uptime]').textContent,
    '1h 5m',
  )
  badge.innerHTML = '<div data-testid="live-status-dot"></div><span>1.2K</span>'
  const visible = render()
  assert.equal(visible.counts.cards, 0)
  assert.equal(visible.counts.cardUptimes, 1)
  badge.innerHTML = '<span>1:06:00</span>'
  assert.equal(render().counts.cardUptimes, 0)
  assert.equal(document.querySelector('[data-ke-stream-uptime]'), null)
  assert.equal(badge.textContent, '1:06:00')
})

test('Following excludes suggestions without dropping categories or upcoming streams', (t) => {
  const document = installDom(t, '/following')
  const card = (slug) => `<div data-testid="livestream-results-card">
    <a data-testid="media-card-thumbnail" href="/${slug}"><span>LIVE</span></a>
  </div>`
  document.body.innerHTML = `<div data-testid="following">
    <section data-testid="following-channels">${card('followed')}</section>
    <section id="categories" data-testid="following-categories">${card('category-card')}</section>
    <section><div><a href="/browse">Channels you might like</a></div>${card('suggestion')}</section>
    <section id="upcoming-streams">${card('scheduled')}</section>
  </div>`
  const store = createStore([])
  const slugs = (hideFollowingRecommendations) => [
    ...renderViewerCounts(store, undefined, {
      ...DEFAULT_OPTIONS,
      hideFollowingRecommendations,
    }).targetSlugs,
  ]
  assert.deepEqual(slugs(true), ['followed', 'category-card', 'scheduled'])
  assert.deepEqual(slugs(false), [
    'followed',
    'category-card',
    'suggestion',
    'scheduled',
  ])
})
