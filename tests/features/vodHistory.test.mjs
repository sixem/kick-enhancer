import test from 'node:test'
import { watchCards } from '../../src/features/vodHistory/cards.ts'
import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
import {
  readHistory,
  trackPlayback,
} from '../../src/features/vodHistory/history.ts'
const id = '12345678-90ab-cdef-1234-567890abcdef'
const position = { id, time: 45, duration: 300, updated: Date.now() }
test('bounds history and discards expired, completed or invalid entries', () => {
  const raw = JSON.stringify([
    null,
    {},
    position,
    { ...position, updated: 1 },
    { ...position, time: 299 },
    { ...position, time: '45' },
    { ...position, id: 'bad' },
  ])
  assert.deepEqual(readHistory(raw), [position])
  assert.equal(
    readHistory(JSON.stringify(Array(220).fill(position))).length,
    200,
  )
  assert.deepEqual(readHistory('{'), [])
})
test('resumes once, respects timestamp links and detaches on disable', (t) => {
  const w = new Window({ url: `https://kick.com/test/videos/${id}` })
  t.after(() => w.close())
  const doc = w.document
  doc.body.innerHTML =
    '<main><div id="injected-channel-player"><video id="video-player"></video></div></main>'
  const video = doc.querySelector('video')
  Object.defineProperties(video, {
    duration: { value: 300 },
    currentTime: { value: 0, writable: true },
  })
  const saved = []
  const start = () =>
    trackPlayback(
      doc,
      (key) => (key === id ? position : undefined),
      (p) => saved.push(p),
    )
  const stop = start()
  assert.equal(video.currentTime, 45)
  video.currentTime = 74
  video.dispatchEvent(new w.Event('playing'))
  video.dispatchEvent(new w.Event('pause'))
  assert.equal(saved[0].time, 74)
  stop()
  video.currentTime = 0
  w.history.replaceState(null, '', '?t=50')
  const end = start()
  assert.equal(video.currentTime, 0)
  end()
  video.currentTime = 90
  video.dispatchEvent(new w.Event('pause'))
  assert.equal(saved.length, 1)
})

test('progress bars follow recycled replay thumbnails and updated history', async (t) => {
  const w = new Window({ url: 'https://kick.com/example/videos' })
  const doc = w.document
  globalThis.document = doc
  globalThis.MutationObserver = w.MutationObserver
  t.after(() => {
    delete globalThis.document
    delete globalThis.MutationObserver
    w.close()
  })
  doc.body.innerHTML = `<div data-testid="vods-card"><a data-testid="media-card-thumbnail" href="/example/videos/${id}"></a></div>`
  const entries = new Map([[id, position]])
  const view = watchCards(entries)
  const link = doc.querySelector('a')
  assert.equal(link.firstElementChild?.style.width, '15%')
  entries.set(id, { ...position, time: 150 })
  view.refresh()
  assert.equal(link.firstElementChild?.style.width, '50%')
  link.parentElement.dataset.testid = 'clips-card'
  await w.happyDOM.waitUntilComplete()
  assert.equal(link.childElementCount, 0)
  link.parentElement.dataset.testid = 'vods-card'
  await w.happyDOM.waitUntilComplete()
  assert.equal(link.firstElementChild?.style.width, '50%')
  link.href = '/example/videos/other'
  await w.happyDOM.waitUntilComplete()
  assert.equal(link.childElementCount, 0)
  view.disconnect()
})
