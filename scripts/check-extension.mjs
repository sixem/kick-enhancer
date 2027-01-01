import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { Browser } from 'happy-dom'

// Exercise the generated bundles before packaging. No network access or
// installed userscript manager is needed for this fixture.
export async function checkExtension(target, pageCode, contentCode) {
  const browser = new Browser({
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
    },
  })
  try {
    const page = browser.newPage()
    page.url = 'https://kick.com/example/clips'
    const host = page.mainFrame.window
    const { document } = host
    host.fetch = async () => {
      throw new Error('Unexpected network request')
    }
    document.body.innerHTML = `
      <header><div><button data-testid="login"></button></div></header>
      <div role="dialog" data-modal-window="1" data-state="open">
        <div id="player"><video></video></div>
        <button aria-label="Download"></button>
      </div>`
    document.getElementById('player').__reactProps$fixture = {
      children: { props: { clipId: 'clip_fixture' } },
    }

    host.WebSocket = class extends host.EventTarget {
      constructor(url) {
        super()
        this.url = url
      }
      send() {}
    }
    const originalSocket = host.WebSocket
    page.evaluate(pageCode)
    assert.notEqual(host.WebSocket, originalSocket)
    assert.equal(host.__kickEnhancerViewerCountHookInstalled, true)
    const read = (element, key) => {
      let result
      const receive = (event) => {
        result = event.detail
      }
      element.addEventListener('kick-enhancer:result', receive)
      element.dispatchEvent(
        new host.CustomEvent('kick-enhancer:read', { detail: key }),
      )
      element.removeEventListener('kick-enhancer:result', receive)
      return result
    }
    const channel = read(document.documentElement, 'socket')
    assert.ok(channel)
    const frames = []
    const onFrame = ({ data }) => {
      if (data?.channel === channel && data.type === 'frame') frames.push(data)
    }
    host.addEventListener('message', onFrame)
    const socket = new host.WebSocket(
      'wss://websockets.kick.com/connection/websocket',
    )
    socket.send(
      JSON.stringify({ id: 1, connect: { token: 'private-fixture-token' } }),
    )
    await until(() => frames.length, 'filtered socket message')
    host.removeEventListener('message', onFrame)
    socket.dispatchEvent(new host.Event('close'))
    assert.doesNotMatch(JSON.stringify(frames), /private-fixture-token/)
    assert.deepEqual(JSON.parse(JSON.stringify(frames[0].envelopes)), [
      { id: 1, connect: {} },
    ])

    assert.equal(
      read(document.querySelector('[data-modal-window]'), 'clip'),
      'clip_fixture',
    )
    const row = document.createElement('div')
    row.dataset.index = '1'
    row.__reactProps$fixture = {
      children: {
        props: {
          chatEntry: {
            type: 'message',
            data: { id: 'fixture', ui_metadata: { deleted: 'yes' } },
          },
        },
      },
    }
    document.body.append(row)
    assert.equal(read(row, 'chat'), '1fixture')
    assert.equal(read(row, 'socket'), undefined)
    let saved
    host[target === 'chrome' ? 'chrome' : 'browser'] = {
      storage: {
        local: {
          get: async (key) => ({
            [key]: JSON.stringify({ ui: { classicKick: true } }),
          }),
          set: async ({ settings }) => {
            saved = JSON.parse(settings)
          },
        },
      },
    }
    page.evaluate(contentCode)
    const find = (selector) => document.querySelector(selector)
    await until(() => find('[data-kick-enhancer=top-nav-button]'), 'K+ button')
    assert.ok(document.documentElement.hasAttribute('data-ke-classic'))
    await until(
      () => find('[data-ke-direct-clip-download]'),
      'popup clip action',
    )
    find('[data-kick-enhancer=top-nav-button]').click()
    const settingsTab = (name) =>
      [...document.querySelectorAll('.ke-settings-modal [role=tab]')].find(
        (tab) => tab.textContent === name,
      )
    const firstTab = await until(() => settingsTab('About'), 'settings tabs')
    assert.equal(firstTab.getAttribute('aria-selected'), 'true')
    assert.ok(find('.ke-about__icon'))
    assert.ok(find('.ke-tabs__panel-content--centered .ke-about'))
    assert.deepEqual(
      [...document.querySelectorAll('.ke-about__links a')].map((a) => a.href),
      [
        'https://github.com/sixem/kick-enhancer',
        'https://github.com/sixem/kick-enhancer/issues',
        'https://github.com/sixem/kick-enhancer/releases',
      ],
    )
    const optimization = () => find('#kick-enhancer-page-rendering')
    assert.ok(optimization()?.textContent.includes('#upcoming-streams'))
    assert.ok(optimization()?.textContent.includes('media-card-thumbnail'))
    settingsTab('Interface').click()
    const renderToggle = await until(
      () =>
        [...document.querySelectorAll('.ke-toggle')]
          .find((label) =>
            label.textContent.includes('Optimize page rendering'),
          )
          ?.querySelector('input'),
      'page rendering toggle',
    )
    assert.equal(renderToggle.checked, true)
    renderToggle.click()
    await until(
      () => !optimization() && saved?.ui.optimizeRendering === false,
      'disable rendering optimizations',
    )
    assert.ok(document.documentElement.hasAttribute('data-ke-classic'))
    renderToggle.click()
    await until(
      () => optimization() && saved?.ui.optimizeRendering === true,
      'enable rendering optimizations',
    )
    for (const [name, control] of [
      ['Interface', 'Classic KICK'],
      ['Downloads', 'Simultaneous downloads'],
      ['Chat', 'Hide chat leaderboard'],
      ['About', 'Export settings'],
      ['Diagnostics', 'Endpoint health'],
      ['Streams', 'Live notifications'],
    ]) {
      const tab = settingsTab(name)
      assert.ok(tab, name)
      tab.click()
      const panel = document.getElementById(tab.getAttribute('aria-controls'))
      await until(
        () => panel && !panel.hidden && panel.textContent.includes(control),
        control,
      )
    }
    const toggle = await until(
      () =>
        [...document.querySelectorAll('.ke-toggle')].find((label) =>
          label.textContent.includes('Show hidden viewer counts'),
        ),
      'viewer toggle',
    )
    toggle.querySelector('input').click()
    await until(
      () => saved?.ui.showHiddenViewerCounts === false,
      'settings write',
    )
    assert.equal(saved.ui.showHiddenViewerCounts, false)
    assert.equal(saved.ui.classicKick, true)
    assert.equal(saved.ui.clipLimit, 1)
    assert.equal(saved.ui.resumeVods, false)
    assert.equal(saved.ui.liveAlerts, false)
    assert.equal(saved.ui.alertChannels, '')
    assert.equal(saved.chat.muteWords, '')
    assert.equal(saved.chat.highlightWords, '')
    assert.equal(document.querySelectorAll('script').length, 0)

    // KICK can reuse a channel toolbar across clip and replay routes.
    host.history.pushState(
      null,
      '',
      '/example/videos/01234567-89ab-cdef-0123-456789abcdef',
    )
    const follow = document.createElement('button')
    follow.dataset.testid = 'follow-button'
    Object.defineProperty(follow, 'offsetHeight', { value: 48 })
    document.body.append(follow)
    const replay = await until(
      () => find('[data-ke-direct-vod-download]'),
      'VOD action',
    )
    assert.equal(replay.parentElement.previousElementSibling, follow)
    assert.equal(
      replay.parentElement.style.getPropertyValue('--ke-action-size'),
      '48px',
    )
    host.history.pushState(null, '', '/example/clips/clip_fixture')
    follow.append(document.createElement('span'))
    await until(
      () =>
        find(
          '[data-ke-direct-clip-download-host] [data-ke-direct-clip-download]',
        ),
      'standalone clip action',
    )
    assert.equal(replay.isConnected, false)
    await checkRecovery(host, find)
    console.log(`  ✓ ${target} bundle passed the DOM and storage checks`)
  } finally {
    await browser.close()
  }
}

// With no jobs in memory, the manager must still expose saved progress.
// Use metadata only and fail if the list tries to read a video segment.
async function checkRecovery(host, find) {
  const id = '01234567-89ab-cdef-0123-456789abcdef'
  let removed = false
  const directory = {
    async *keys() {
      if (!removed) yield id
    },
    async getDirectoryHandle() {
      return directory
    },
    async getFileHandle(name) {
      assert.equal(name, 'progress.json')
      const file = new File(
        [
          JSON.stringify({
            channel: 'example',
            title: 'Recovery fixture',
            quality: '720p',
            from: '10',
            to: '50',
            completed: 2,
            total: 4,
            signature: 'a'.repeat(64),
            segmentBytes: 2 * 1024 * 1024,
          }),
        ],
        name,
        { lastModified: modified },
      )
      return { getFile: async () => file }
    },
    async removeEntry(name) {
      assert.equal(name, id)
      removed = true
    },
  }
  const modified = Date.now()
  Object.defineProperties(host.navigator, {
    storage: {
      configurable: true,
      value: { getDirectory: async () => directory },
    },
    locks: {
      configurable: true,
      value: { request: async (name, options, run) => run({ name }) },
    },
  })
  find('[data-kick-enhancer=download-activity]').click()
  const row = await until(
    () => find('.ke-recovery article'),
    'recovery after reload',
  )
  assert.match(row.textContent, /Recovery fixture/)
  assert.match(row.textContent, /0:00:10 – 0:00:50/)
  assert.match(row.querySelector('time').dateTime, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(find('.ke-download-center .ke-modal__description'), null)
  assert.match(row.textContent, /2\s*\/\s*4 segments/)
  assert.match(row.textContent, /2\.0 MiB/)
  assert.match(row.textContent, /Expires/)
  const action = (label) =>
    [...row.querySelectorAll('button')].find(
      (button) => button.textContent === label,
    )
  assert.equal(action('Resume…').disabled, false)
  action('Discard').click()
  const keep = await until(() => action('Keep'), 'keep recovery')
  keep.click()
  await until(() => action('Resume…'), 'return to recovery actions')
  assert.equal(removed, false)
  action('Discard').click()
  const confirm = await until(
    () => action('Discard progress'),
    'confirm discard',
  )
  assert.equal(removed, false)
  confirm.click()
  await until(
    () => removed && !find('.ke-recovery article'),
    'recovery cleanup',
  )
  const summary = find('.ke-recovery [role=status]')
  assert.equal(summary.textContent, 'No interrupted downloads')
  assert.doesNotMatch(find('.ke-recovery').textContent, /0 B/)
}

async function until(check, name) {
  for (let i = 0; i < 80; i++) {
    const result = check()
    if (result) return result
    await sleep(15)
  }
  throw new Error(`Missing ${name} in the extension build.`)
}
