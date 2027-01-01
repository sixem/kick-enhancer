import assert from 'node:assert/strict'
import test from 'node:test'

import { Window } from 'happy-dom'

import { findChatStatisticsAnchors } from '../../../src/features/chatStatistics/dom.ts'

test('resolves the channel chat title and event stack', () => {
  const window = new Window()
  window.document.body.innerHTML = `
    <div id="channel-chatroom">
      <div class="contents">
        <div>
          <span class="absolute left-1/2 -translate-x-1/2">Chat</span>
        </div>
      </div>
      <div class="relative">
        <div class="absolute w-full empty:hidden">
          <div id="events"></div>
        </div>
        <div id="chatroom-messages"></div>
      </div>
      <div id="chatroom-footer">
        <div data-testid="chat-input"></div>
      </div>
    </div>
  `

  const anchors = findChatStatisticsAnchors(window.document)

  assert.equal(anchors?.title.textContent, 'Chat')
  assert.equal(anchors?.eventStack?.id, 'events')
})

test('keeps the header anchor when the event stack is unavailable', () => {
  const window = new Window()
  window.document.body.innerHTML = `
    <div id="channel-chatroom">
      <div class="contents">
        <div>
          <span class="absolute left-1/2 -translate-x-1/2">Chat</span>
        </div>
      </div>
      <div id="chatroom-messages"></div>
      <div data-testid="chat-input"></div>
    </div>
  `

  const anchors = findChatStatisticsAnchors(window.document)

  assert.ok(anchors)
  assert.equal(anchors.eventStack, null)
})

test('resolves the title when an SPA header omits the contents wrapper', () => {
  const window = new Window()
  window.document.body.innerHTML = `
    <div id="channel-chatroom">
      <div class="relative">
        <span class="absolute left-1/2 -translate-x-1/2">Chat</span>
      </div>
      <div id="chatroom-messages"></div>
      <div data-testid="chat-input"></div>
    </div>
  `

  const anchors = findChatStatisticsAnchors(window.document)

  assert.equal(anchors?.title.textContent, 'Chat')
})

test('selects the visible chatroom when SPA routes remain mounted', () => {
  const window = new Window()
  window.document.body.innerHTML = `
    <section id="original-route" style="display: none">
      ${chatroomMarkup('Original chat')}
    </section>
    <section id="next-route">
      ${chatroomMarkup('Next chat')}
    </section>
  `

  assert.equal(
    findChatStatisticsAnchors(window.document)?.title.textContent,
    'Next chat',
  )

  window.document.getElementById('original-route').style.display = 'block'
  window.document.getElementById('next-route').style.display = 'none'

  assert.equal(
    findChatStatisticsAnchors(window.document)?.title.textContent,
    'Original chat',
  )
})

test('does not match similarly styled titles outside channel chat', () => {
  const window = new Window()
  window.document.body.innerHTML = `
    <span class="absolute left-1/2 -translate-x-1/2">Chat</span>
  `

  assert.equal(findChatStatisticsAnchors(window.document) === null, true)
})

test('does not attach to VOD or direct clip chat replay', () => {
  const window = new Window({
    url: 'https://kick.com/channel/videos/video-id',
  })
  window.document.body.innerHTML = `
    <div id="channel-chatroom">
      <div class="relative">
        <span class="absolute left-1/2 -translate-x-1/2">Chat Replay</span>
      </div>
      <div id="chatroom-messages"></div>
    </div>
  `

  assert.equal(findChatStatisticsAnchors(window.document), null)
})

test('does not fall back to hidden live chat behind a replay', () => {
  const window = new Window({
    url: 'https://kick.com/channel/videos/video-id',
  })
  window.document.body.innerHTML = `
    <section>
      <div id="channel-chatroom">
        <div class="relative">
          <span class="absolute left-1/2 -translate-x-1/2">Chat Replay</span>
        </div>
        <div id="chatroom-messages"></div>
      </div>
    </section>
    <section style="display: none !important">
      ${chatroomMarkup('Chat')}
    </section>
  `

  assert.equal(findChatStatisticsAnchors(window.document), null)
})

test('does not treat clip-modal replay as live chat', () => {
  const window = new Window({ url: 'https://kick.com/channel/clips' })
  window.document.body.innerHTML = `
    <main aria-hidden="true" data-aria-hidden="true">
      ${chatroomMarkup('Chat')}
    </main>
    <div role="dialog">
      <div id="channel-chatroom">
        <div class="relative">
          <span class="absolute left-1/2 -translate-x-1/2">Chat</span>
        </div>
        <div id="chatroom-messages"></div>
        <div data-testid="chat-input"></div>
      </div>
    </div>
  `

  assert.equal(findChatStatisticsAnchors(window.document), null)
})

test('keeps visible offline-channel live chat eligible', () => {
  const window = new Window({ url: 'https://kick.com/offline-channel' })
  window.document.body.innerHTML = chatroomMarkup('Chat')

  assert.equal(
    findChatStatisticsAnchors(window.document)?.title.textContent,
    'Chat',
  )
})

test('keeps collapsed live chat eligible without cross-realm options', () => {
  const window = new Window({ url: 'https://kick.com/offline-channel' })
  window.document.body.innerHTML = `
    <section style="opacity: 0">
      ${chatroomMarkup('Chat')}
    </section>
  `
  const chatroom = window.document.querySelector('#channel-chatroom')
  let visibilityArguments

  assert.equal(
    findChatStatisticsAnchors(window.document)?.title.textContent,
    'Chat',
  )

  chatroom.checkVisibility = (...args) => {
    visibilityArguments = args
    return true
  }

  assert.equal(
    findChatStatisticsAnchors(window.document)?.title.textContent,
    'Chat',
  )
  assert.deepEqual(visibilityArguments, [])
})

test('does not use a centered span inside chat content as the title', () => {
  const window = new Window()
  window.document.body.innerHTML = `
    <div id="channel-chatroom">
      <div>
        <div>
          <div>
            <span class="absolute left-1/2 -translate-x-1/2">Overlay</span>
          </div>
        </div>
      </div>
      <div id="chatroom-messages"></div>
      <div data-testid="chat-input"></div>
    </div>
  `

  assert.equal(findChatStatisticsAnchors(window.document) === null, true)
})

function chatroomMarkup(title) {
  return `
    <div id="channel-chatroom">
      <div class="relative">
        <span class="absolute left-1/2 -translate-x-1/2">${title}</span>
      </div>
      <div id="chatroom-messages"></div>
      <div id="chatroom-footer">
        <div data-testid="chat-input"></div>
      </div>
    </div>
  `
}

test('finds the redesigned chat heading and skips the suggestion panels', () => {
  const { document } = new Window()
  document.body.innerHTML = `
    <div id="channel-chatroom">
      <div><div><div data-header="true"><h2>Chat</h2></div></div></div>
      <div>
        <div class="absolute w-full"><div id="events"></div></div>
        <div id="chat-emote-suggestion-panel"><div inert></div></div>
        <div id="chatroom-messages"></div>
      </div>
      <div data-testid="chat-input"></div>
    </div>`
  const anchors = findChatStatisticsAnchors(document)
  assert.equal(anchors?.title.tagName, 'H2')
  assert.equal(anchors?.eventStack?.id, 'events')
})

test('uses the narrow live chat toolbar without replacing any native controls', () => {
  const window = new Window()
  const { document } = window
  document.body.innerHTML = `
    <div id="channel-chatroom">
      <div class="absolute w-full"><div id="events"></div></div>
      <div id="chatroom-messages"></div>
      <div id="chatroom-footer">
        <div data-testid="chat-input"></div>
        <div id="toolbar" class="ml-auto flex"><button class="ml-auto"></button></div>
      </div>
    </div>
  `
  window.happyDOM.setInnerWidth(1280)
  assert.equal(findChatStatisticsAnchors(document), null)
  window.happyDOM.setInnerWidth(390)
  const anchors = findChatStatisticsAnchors(document)
  assert.equal(anchors?.title, null)
  assert.equal(anchors?.footer.id, 'toolbar')
  assert.equal(anchors?.eventStack.id, 'events')

  document.querySelector('[data-testid="chat-input"]').remove()
  assert.equal(findChatStatisticsAnchors(document), null)
})

test('recognizes an editable chat footer without treating other textboxes as live chat', (t) => {
  const w = new Window()
  t.after(() => w.close())
  const doc = w.document
  doc.body.innerHTML = `<div id="channel-chatroom">
    <div data-header="true"><h2>Chat</h2></div>
    <div id="chatroom-messages"></div>
    <div><div role="textbox" contenteditable="true"></div></div>
  </div>`
  assert.equal(findChatStatisticsAnchors(doc), null)
  doc.querySelector('[role="textbox"]').parentElement.id = 'chatroom-footer'
  assert.equal(findChatStatisticsAnchors(doc)?.title?.textContent, 'Chat')
})
