import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Window } from 'happy-dom'
import {
  mainVideo,
  readPlayerChoice,
  startPlayerMemory,
} from '../../src/features/playerMemory.ts'
import { getPlayhead } from '../../src/features/clipDownloads/integration/playhead.ts'

const url =
  'https://kick.com/example/videos/12345678-90ab-cdef-1234-567890abcdef'
function page(t) {
  const w = new Window({ url })
  t.after(() => w.close())
  const doc = w.document
  doc.body.innerHTML = `<video></video><div data-theatre="false"><main>
  <div id="injected-channel-player"><video id="video-player"></video>
  <button data-testid="video-player-theatre-mode"></button>
  <button aria-label="Settings" aria-haspopup="menu" aria-expanded="false" id="settings"></button>
  <button aria-label="Playback speed" aria-expanded="false" id="speed"></button>
  </div></main></div>`
  const host = doc.getElementById('injected-channel-player')
  const video = mainVideo(doc)
  video.muted = true
  Object.defineProperties(video, {
    readyState: { value: 4 },
    currentTime: { value: 125.2 },
    duration: { value: 300 },
  })
  const button = host.querySelector('[data-testid]')
  button.getClientRects = () => [{}]
  button.onclick = () =>
    doc.querySelector('[data-theatre]').setAttribute('data-theatre', 'true')
  const selected = []
  for (const id of ['settings', 'speed']) {
    const trigger = doc.getElementById(id)
    trigger.addEventListener('pointerdown', () => {
      const menu = doc.createElement('div')
      menu.setAttribute('role', 'menu')
      menu.setAttribute('aria-labelledby', id)
      menu.dataset.state = 'open'
      function choices(labels) {
        menu.replaceChildren()
        for (const label of labels) {
          const radio = doc.createElement('div')
          radio.setAttribute('role', 'menuitemradio')
          radio.textContent = label
          radio.onclick = () => {
            selected.push(label)
            if (id === 'speed') video.playbackRate = Number.parseFloat(label)
            if (id === 'speed') {
              menu.dataset.state = 'closed'
              w.setTimeout(() => menu.remove(), 80)
            } else menu.remove()
          }
          menu.append(radio)
        }
      }
      if (id === 'settings') {
        const row = doc.createElement('div')
        row.setAttribute('role', 'menuitem')
        row.innerText = 'Quality'
        row.onclick = () => choices(['Auto', '1080pLogin required', '720p'])
        menu.append(row)
      } else choices(['1x', '1.5x'])
      menu.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') menu.remove()
      })
      host.append(menu)
    })
  }
  return { w, doc, host, video, selected }
}

test('playhead rounds outward and ignores unrelated videos and stale pages', (t) => {
  const { doc } = page(t)
  assert.equal(getPlayhead(doc, url, 300, 'from'), '0:02:05')
  assert.equal(getPlayhead(doc, url, 300, 'to'), '0:02:06')
  assert.equal(getPlayhead(doc, url, 500, 'from'), undefined)
  assert.equal(
    getPlayhead(doc, url.replace('example', 'another'), 300, 'to'),
    undefined,
  )
})

test('player restores global preferences through native controls without unmuting or saving its own actions', async (t) => {
  const { w, doc, video, selected } = page(t)
  const prefs = { volume: 0.35, speed: 1.5, quality: '720p', theater: true }
  const stop = startPlayerMemory(() => prefs, assert.fail, w)
  await delay(550)
  assert.equal(video.muted, true)
  assert.equal(video.volume, 0.35)
  assert.equal(video.playbackRate, 1.5)
  assert.equal(doc.querySelector('[data-theatre]').dataset.theatre, 'true')
  assert.deepEqual(selected, ['1.5x', '720p'])
  assert.equal(doc.querySelector('[role=menu]'), null)
  video.dispatchEvent(new w.Event('canplay'))
  stop()
  assert.equal(doc.querySelector('style'), null)
})

test('skips unavailable qualities and ignores options from other menus', async (t) => {
  const { w, host, selected } = page(t)
  const stop = startPlayerMemory(
    () => ({ volume: null, speed: null, quality: '1080p', theater: null }),
    assert.fail,
    w,
  )
  await delay(510)
  assert.deepEqual(selected, [])
  assert.equal(host.querySelector('[role=menu]'), null)
  const menu = w.document.createElement('div')
  menu.innerHTML =
    '<div role="menu" aria-labelledby="another"><div role="menuitemradio">720p</div></div>'
  assert.equal(
    readPlayerChoice(menu.querySelector('[role=menuitemradio]'), host),
    undefined,
  )
  stop()
})

test('player fallback excludes cached routes and ambiguous previews', (t) => {
  const w = new Window({ url })
  t.after(() => w.close())
  const doc = w.document
  doc.body.innerHTML = `<div style="display: none !important;"><main><div id="injected-channel-player"><video id="video-player"></video></div></main></div>
  <main><video></video><div id="injected-channel-player"><video id="renamed"></video></div></main>`
  doc.documentElement.style.setProperty('--chatroom-timestamps-display', 'none')
  const video = doc.getElementById('renamed')
  assert.equal(mainVideo(doc)?.id, 'renamed')
  video.after(doc.createElement('video'))
  assert.equal(mainVideo(doc), null)
  video.id = 'video-player'
  assert.ok(mainVideo(doc) === video)
})
