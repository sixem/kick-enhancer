import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { touchesViewerSurface } from '../../../src/features/viewerCounts/render/mutations.ts'

test('ignores unrelated page churn and enhancer writes while tracking live surfaces', (t) => {
  const browser = new Window()
  const { document } = browser
  document.body.innerHTML =
    '<main></main><div id="sidebar-wrapper"><a>LIVE</a></div>'
  const observer = new browser.MutationObserver(() => {})
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  })
  t.after(() => {
    observer.disconnect()
    browser.close()
  })
  const relevant = (hovering = false) =>
    observer
      .takeRecords()
      .some((record) => touchesViewerSurface(record, hovering))
  const main = document.querySelector('main')
  const row = document.querySelector('a')
  for (let i = 0; i < 100; i++) main.innerHTML = `<div><span>${i}</span></div>`
  assert.equal(relevant(), false)
  row.firstChild.data = '405'
  assert.equal(relevant(), true)
  const badge = document.createElement('span')
  badge.dataset.keViewerCount = ''
  row.append(badge)
  badge.textContent = '405'
  badge.remove()
  assert.equal(relevant(), false)
  main.innerHTML =
    '<div><div data-testid="vods-card"><a href="/example/videos/id"></a></div></div>'
  assert.equal(relevant(), true)
  const card = main.querySelector('[data-testid]')
  card.firstElementChild.href = '/other/videos/new'
  assert.equal(relevant(), true)
  const live = document.createElement('span')
  live.dataset.testid = 'live-status-dot'
  card.append(live)
  assert.equal(relevant(), true)
  live.remove()
  assert.equal(relevant(), true)
  main.replaceChildren()
  assert.equal(relevant(), true)
  main.innerHTML = '<div role="tooltip">Details</div>'
  assert.equal(relevant(), false)
  main.firstElementChild.textContent = 'Updated'
  assert.equal(relevant(true), true)
  main.innerHTML = '<div id="channel-content"><span>Live</span></div>'
  assert.equal(relevant(), true)
  main.firstElementChild.textContent = 'Offline'
  assert.equal(relevant(), true)
})
