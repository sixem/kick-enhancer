import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'

import {
  createPopupAction,
  getPopupClipId,
  getDownloadPortal,
  watchDownloadPortal,
} from '../../../src/features/clipDownloads/integration/clipPopup.ts'

function fixture(t) {
  const browser = new Window({ url: 'https://kick.com/example/clips' })
  const { document } = browser
  const previous = globalThis.MutationObserver
  globalThis.MutationObserver = browser.MutationObserver
  const popup = document.createElement('div')
  popup.setAttribute('role', 'dialog')
  popup.dataset.modalWindow = '2'
  popup.dataset.state = 'open'
  popup.innerHTML = `
    <button data-variant="transparent" aria-label="Close"></button>
    <div id="player"><div><video></video></div></div>
    <div id="actions"><button aria-haspopup="dialog"></button><button data-icon-only="true" aria-label="Download"></button></div>
  `
  document.body.append(popup)
  const player = popup.querySelector('#player')
  const setClip = (clipId) => {
    player.__reactProps$test = { children: { props: { clipId } } }
  }
  setClip('clip_first')
  const selected = []
  let mounts = 0
  const integration = createPopupAction(
    document,
    (host, id, select) => {
      mounts++
      const button = document.createElement('button')
      button.textContent = id
      button.onclick = () => select(id)
      host.append(button)
      return () => {
        mounts--
        button.remove()
      }
    },
    (id) => selected.push(id),
  )
  t.after(() => {
    integration.stop()
    if (previous === undefined) delete globalThis.MutationObserver
    else globalThis.MutationObserver = previous
    browser.close()
  })
  const host = () => popup.querySelector('[data-ke-popup-clip-download-host]')
  return {
    document,
    popup,
    player,
    setClip,
    selected,
    host,
    integration,
    mounts: () => mounts,
    wait: () => browser.happyDOM.waitUntilComplete(),
  }
}

test('only accepts an unambiguous player with a valid clip ID in the open dialog', (t) => {
  const { document, popup, player, setClip } = fixture(t)
  assert.equal(getPopupClipId(popup), 'clip_first')
  for (const id of [
    'not-a-clip',
    'clip_../../bad',
    `clip_${'a'.repeat(124)}`,
    123,
    null,
    {},
  ]) {
    setClip(id)
    assert.equal(getPopupClipId(popup), undefined)
  }
  setClip('clip_first')
  player.append(document.createElement('video'))
  assert.equal(getPopupClipId(popup), undefined)
  player.lastElementChild.remove()
  popup.dataset.state = 'closed'
  assert.equal(getPopupClipId(popup), undefined)
  popup.dataset.state = 'open'
  popup.remove()
  assert.equal(getPopupClipId(popup), undefined)
})

test('popup without replay keeps the toolbar, revalidates clicks and cleans up on navigation', async (t) => {
  const {
    document,
    popup,
    integration,
    setClip,
    host,
    selected,
    mounts,
    wait,
  } = fixture(t)
  integration.refresh()
  integration.refresh()
  assert.equal(mounts(), 1)
  assert.equal(host().parentElement.id, 'actions')
  assert.equal(getDownloadPortal(document), popup)
  const button = host().firstElementChild
  button.click()
  setClip('clip_next')
  button.click()
  setClip(null)
  button.click()
  assert.deepEqual(selected, ['clip_first', 'clip_next'])
  popup.append(document.createElement('div'))
  await wait()
  assert.equal(mounts(), 0)
  setClip('clip_final')
  popup.lastElementChild.remove()
  await wait()
  assert.equal(host().textContent, 'clip_final')
  popup.remove()
  assert.equal(integration.disconnected(), true)
  integration.refresh()
  assert.equal(mounts(), 0)
  assert.equal(host(), null)
  assert.equal(getDownloadPortal(document), undefined)
})

test('one popup action follows chat collapse, expansion, and replacement of the native controls', async (t) => {
  const { document, popup, integration, host, mounts, wait } = fixture(t)
  popup.firstElementChild.remove()
  popup.insertAdjacentHTML(
    'beforeend',
    `<div class="absolute invisible"><button data-variant="transparent">Chat</button><button data-variant="transparent">Close</button></div>
    <div id="channel-chatroom"><div id="chatroom-messages"></div></div>`,
  )
  const overlay = popup.querySelector('.absolute')
  const actions = popup.querySelector('#actions')
  popup.querySelector('#channel-chatroom').append(actions)
  integration.refresh()
  assert.equal(host().parentElement, actions)
  overlay.classList.remove('invisible')
  await wait()
  assert.equal(host().parentElement, overlay)
  assert.equal(mounts(), 1)
  overlay.classList.add('invisible')
  await wait()
  assert.equal(host().parentElement, actions)
  actions.innerHTML =
    '<button aria-haspopup="dialog"></button><button data-icon-only="true" aria-label="Herunterladen"></button>'
  await wait()
  assert.equal(host().parentElement, actions)
  assert.equal(mounts(), 1)
  integration.stop()
  overlay.classList.remove('invisible')
  await wait()
  assert.equal(mounts(), 0)
  assert.equal(
    document.querySelector('[data-ke-popup-clip-download-host]'),
    null,
  )
})

test('a pre-mounted player gains one action when its dialog opens', async (t) => {
  const { document, popup, integration, mounts, wait } = fixture(t)
  popup.dataset.state = 'closed'
  integration.refresh()
  assert.equal(mounts(), 0)
  popup.dataset.state = 'open'
  await wait()
  assert.equal(mounts(), 1)
  assert.equal(getDownloadPortal(document), popup)
  let closed = 0
  const stop = watchDownloadPortal(popup, () => closed++)
  popup.dataset.state = 'closed'
  await wait()
  assert.equal(mounts(), 0)
  assert.equal(closed, 1)
  stop()
})

test('the manager follows removal of a nested player without watching its contents', async (t) => {
  const { document, popup, wait } = fixture(t)
  const wrapper = document.createElement('div')
  document.body.append(wrapper)
  wrapper.append(popup)
  let closed = 0
  const stop = watchDownloadPortal(popup, () => closed++)
  popup.append(document.createElement('div'))
  await wait()
  assert.equal(closed, 0)
  popup.remove()
  await wait()
  assert.equal(closed, 1)
  wrapper.remove()
  await wait()
  assert.equal(closed, 1)
  stop()
})
