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
    const streamsTab = () =>
      [...document.querySelectorAll('[role=tab]')].find((tab) =>
        tab.textContent.includes('Streams'),
      )
    const tab = await until(streamsTab, 'settings tabs')
    tab.click()
    const toggle = await until(
      () =>
        [...document.querySelectorAll('.ke-toggle')].find((label) =>
          label.textContent.includes('Show hidden viewer counts'),
        ),
      'viewer toggle',
    )
    toggle.querySelector('input').click()
    await until(() => saved, 'settings write')
    assert.equal(saved.ui.showHiddenViewerCounts, false)
    assert.equal(saved.ui.classicKick, true)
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
    console.log(`  ✓ ${target} bundle passed the DOM and storage checks`)
  } finally {
    await browser.close()
  }
}

async function until(check, name) {
  for (let i = 0; i < 80; i++) {
    const result = check()
    if (result) return result
    await sleep(15)
  }
  throw new Error(`Missing ${name} in the extension build.`)
}
