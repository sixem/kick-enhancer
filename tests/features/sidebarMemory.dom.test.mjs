import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'

import { watchSidebarPreference } from '../../src/features/sidebarMemory.ts'

function setup(t) {
  const view = new Window()
  const doc = view.document
  doc.body.innerHTML = `
    <main data-sidebar="true" data-chat="true" data-theatre="false">
      <button aria-controls="sidebar-wrapper"><span>Toggle</span></button>
      <aside id="sidebar-wrapper"></aside>
    </main>`
  const layout = doc.querySelector('main')
  const button = doc.querySelector('button')
  const saved = []
  let collapsed = true
  let stop
  t.after(() => {
    stop?.()
    view.close()
  })
  return {
    view,
    layout,
    button,
    saved,
    toggle() {
      layout.dataset.sidebar = String(layout.dataset.sidebar !== 'true')
    },
    start() {
      stop = watchSidebarPreference(
        () => collapsed,
        (value) => {
          saved.push(value)
          collapsed = value
        },
        view,
      )
      return stop
    },
    settle: () => view.happyDOM.waitUntilComplete(),
  }
}

test('waits for the sidebar and the end of pending layout before restoring', async (t) => {
  const { layout, button, start, saved, toggle, settle } = setup(t)
  const wrapper = layout.querySelector('aside')
  wrapper.remove()
  layout.setAttribute('data-sidebar-pending', '')
  let clicks = 0
  button.onclick = () => {
    clicks++
    toggle()
  }
  start()
  layout.append(wrapper)
  await settle()
  assert.equal(clicks, 0)
  layout.removeAttribute('data-sidebar-pending')
  await settle()
  assert.equal(clicks, 1)
  assert.equal(layout.dataset.sidebar, 'false')
  assert.deepEqual(saved, [])
  button.click()
  await settle()
  assert.deepEqual(saved, [false])
})

test('retries an ignored click once the native handler is ready', async (t) => {
  const { layout, button, start, saved, toggle, settle } = setup(t)
  let clicks = 0
  button.onclick = () => {
    if (++clicks === 2) toggle()
  }
  start()
  await settle()
  assert.equal(clicks, 2)
  assert.equal(layout.dataset.sidebar, 'false')
  assert.deepEqual(saved, [])
})

test('a manual click cancels an outstanding restore and later choices are saved', async (t) => {
  const { button, start, toggle, saved, settle } = setup(t)
  let clicks = 0
  button.onclick = () => {
    clicks++
  }
  start()
  button.querySelector('span').click()
  await settle()
  assert.equal(clicks, 2)
  button.onclick = toggle
  button.click()
  await settle()
  button.click()
  await settle()
  assert.deepEqual(saved, [false])
})

test('disabling memory cancels retries and disconnects layout observation', async (t) => {
  const { button, start, saved, toggle, settle } = setup(t)
  let clicks = 0
  button.onclick = () => {
    clicks++
  }
  const stop = start()
  stop()
  toggle()
  await settle()
  assert.equal(clicks, 1)
  assert.deepEqual(saved, [])
})

test('restores the desktop choice when KICK resets the sidebar on resize', async (t) => {
  const { layout, button, start, toggle, saved, settle } = setup(t)
  const viewport = layout.ownerDocument.createElement('div')
  viewport.dataset.viewportState = 'desktopLarge'
  layout.prepend(viewport)
  button.onclick = toggle
  start()
  await settle()
  assert.equal(layout.dataset.sidebar, 'false')

  viewport.dataset.viewportState = 'desktop'
  await settle()
  viewport.dataset.viewportState = 'desktopLarge'
  layout.dataset.sidebar = 'true'
  await settle()
  assert.equal(layout.dataset.sidebar, 'false')
  assert.deepEqual(saved, [])

  button.click()
  await settle()
  assert.deepEqual(saved, [false])
  viewport.dataset.viewportState = 'desktop'
  layout.dataset.sidebar = 'false'
  await settle()
  assert.equal(layout.dataset.sidebar, 'false')
  assert.deepEqual(saved, [false])
  viewport.dataset.viewportState = 'desktopLarge'
  await settle()
  assert.equal(layout.dataset.sidebar, 'true')
})

test('toggling the narrow drawer never overwrites the desktop preference', async (t) => {
  const { layout, button, start, toggle, saved, settle } = setup(t)
  const viewport = layout.ownerDocument.createElement('div')
  viewport.dataset.viewportState = 'desktop'
  layout.prepend(viewport)
  layout.dataset.sidebar = 'false'
  button.onclick = toggle
  start()
  button.click()
  await settle()
  assert.equal(layout.dataset.sidebar, 'true')
  assert.deepEqual(saved, [])
  viewport.dataset.viewportState = 'desktopLarge'
  await settle()
  assert.equal(layout.dataset.sidebar, 'false')
  assert.deepEqual(saved, [])
})
