import assert from 'node:assert/strict'
import test from 'node:test'

import { Window } from 'happy-dom'

import { findTopNavActions } from '../../src/ui/topNavAnchor.ts'

test('resolves the logged-in top-nav actions', () => {
  const { actions, document } = createTopNav(`
    <button data-testid="kicks-top-nav">1,000</button>
  `)

  assert.equal(findTopNavActions(document), actions)
})

test('resolves the logged-out top-nav actions from the login button', () => {
  const { actions, document } = createTopNav(`
    <button data-testid="navbar-display-language"></button>
    <button data-testid="login">Log In</button>
    <button data-testid="sign-up">Sign Up</button>
  `)

  assert.equal(findTopNavActions(document), actions)
})

test('prefers the logged-in anchor if both states are present', () => {
  const window = new Window()
  window.document.body.innerHTML = `
    <nav>
      <div id="logged-out-actions">
        <button data-testid="login">Log In</button>
      </div>
      <div id="logged-in-actions">
        <button data-testid="kicks-top-nav">1,000</button>
      </div>
    </nav>
  `

  assert.equal(findTopNavActions(window.document)?.id, 'logged-in-actions')
})

test('does not use login buttons outside the top navigation', () => {
  const window = new Window()
  window.document.body.innerHTML = `
    <main>
      <button data-testid="login">Log In</button>
    </main>
  `

  assert.equal(findTopNavActions(window.document), null)
})

function createTopNav(children) {
  const window = new Window()
  window.document.body.innerHTML = `
    <nav>
      <div id="actions">${children}</div>
    </nav>
  `

  return {
    actions: window.document.querySelector('#actions'),
    document: window.document,
  }
}

test('follows the visible header when KICK switches breakpoints', () => {
  const { document } = new Window()
  document.body.innerHTML = `
    <header><div id="mobile"><button data-testid="kicks-top-nav"></button></div></header>
    <header><div id="desktop"><button data-testid="kicks-top-nav"></button></div></header>
  `
  let mobile = false
  document.querySelector('#mobile button').checkVisibility = () => mobile
  document.querySelector('#desktop button').checkVisibility = () => !mobile
  assert.equal(findTopNavActions(document)?.id, 'desktop')
  mobile = true
  assert.equal(findTopNavActions(document)?.id, 'mobile')
})

test('supports the redesigned logged-out header', () => {
  const { document } = new Window()
  document.body.innerHTML =
    '<header><div id="actions"><button data-testid="login"></button></div></header>'
  assert.equal(findTopNavActions(document)?.id, 'actions')
})

test('uses the narrow channel header when the desktop actions are hidden', () => {
  const { document } = new Window()
  document.body.innerHTML = `
    <header><div id="desktop"><button data-testid="login"></button></div></header>
    <main><header class="fixed">
      <div><button aria-haspopup="dialog"></button></div>
      <div class="justify-end" id="channel"><button aria-haspopup="dialog"></button></div>
    </header></main>
  `
  const login = document.querySelector('#desktop button')
  login.checkVisibility = () => false
  assert.equal(findTopNavActions(document)?.id, 'channel')
  login.checkVisibility = () => true
  assert.equal(findTopNavActions(document)?.id, 'desktop')
})

test('limits the channel name fallback to narrow pages without a visible header', () => {
  const window = new Window()
  const { document } = window
  document.body.innerHTML = `
    <main>
      <dialog><div class="flex-row"><span data-testid="channel-username"></span></div></dialog>
      <div class="flex-row" id="watch"><div><h1 data-testid="channel-username"></h1></div></div>
    </main>
  `
  window.happyDOM.setInnerWidth(1280)
  assert.equal(findTopNavActions(document), null)
  window.happyDOM.setInnerWidth(390)
  assert.equal(findTopNavActions(document)?.id, 'watch')
  document.querySelector('#watch h1').checkVisibility = () => false
  assert.equal(findTopNavActions(document), null)
})

test('skips hidden headers when the manager rejects visibility options', () => {
  const { document } = new Window()
  document.body.innerHTML = `
    <header><div><button data-testid="login"></button></div></header>
    <header><div id="visible"><button data-testid="login"></button></div></header>
  `
  for (const button of document.querySelectorAll('button')) {
    button.checkVisibility = () => {
      throw new TypeError('Options rejected')
    }
    button.getClientRects = () =>
      button.parentElement.id === 'visible' ? [{}] : []
  }
  assert.equal(findTopNavActions(document)?.id, 'visible')
})

test('keeps settings reachable when KICK collapses the channel details', () => {
  const window = new Window()
  const { document } = window
  window.happyDOM.setInnerWidth(390)
  document.body.innerHTML = `
    <main id="channel-content">
      <div data-state="closed">
        <div class="flex-row" id="info"><h1 data-testid="channel-username"></h1></div>
      </div>
    </main>
    <div id="channel-chatroom"><div id="chatroom-footer">
      <div class="ml-auto flex" id="tools"><button class="ml-auto"></button></div>
    </div></div>
  `
  assert.equal(findTopNavActions(document)?.id, 'tools')
  document.querySelector('[data-state]').dataset.state = 'open'
  assert.equal(findTopNavActions(document)?.id, 'info')
})
