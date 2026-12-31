import assert from 'node:assert/strict'
import test from 'node:test'

import { Browser } from 'happy-dom'

import { ChatSocketAdapter } from '../../../src/features/chatStatistics/chatSocketAdapter.ts'
import { KickChatAdapter } from '../../../src/features/chatStatistics/kickChatAdapter.ts'

import { WebSocketTap } from '../../../src/features/chatStatistics/webSocketTap.ts'

const BRIDGE_SOURCE = 'kick-enhancer-chat-statistics'
const MAX_FRAME_LENGTH = 256 * 1024
const PAGE_URL = 'https://kick.com/example'

test('installs in the page realm without changing WebSocket semantics', async (t) => {
  const { browser, host, page } = createPageHarness()
  t.after(() => browser.close())

  let now = 100
  const { calls: messageHostCalls, messageHost } = createMessageHostFacade(host)
  const tap = new WebSocketTap(
    host,
    () => {
      now += 1
      return now
    },
    messageHost,
  )
  const events = []
  const rawMessages = []

  host.addEventListener('message', (event) => {
    rawMessages.push(event.data)
  })
  tap.subscribe((event) => {
    events.push(event)
  })

  tap.setCollectionEnabled(true)
  assert.equal(tap.install(), true)
  assert.equal(messageHostCalls.added, 1)
  const installedWebSocket = host.WebSocket
  assert.equal(tap.install(), true)
  assert.equal(host.WebSocket, installedWebSocket)
  assert.equal(host.document.querySelector('script'), null)

  const semantics = page.evaluate(`
    (() => {
      const NativeWebSocket = window.__nativeWebSocket
      const InstalledWebSocket = window.WebSocket
      const socket = new InstalledWebSocket(
        'wss://ws-us2.pusher.com/app/test',
        ['chat'],
      )
      window.__firstSocket = socket

      class ChildSocket extends InstalledWebSocket {}
      const childSocket = new ChildSocket('wss://example.test/child')
      window.__childSocket = childSocket

      let callWithoutNewThrows = false
      let sendError = ''

      try {
        InstalledWebSocket('wss://example.test/invalid')
      } catch (error) {
        callWithoutNewThrows = error instanceof TypeError
      }

      const sendResult = socket.send('page-frame')
      socket.send(JSON.stringify({event:'pusher:subscribe',data:{channel:'chatrooms.12.v2',auth:'secret'}}))
      childSocket.send(JSON.stringify({event:'pusher:ping'}))

      try {
        socket.send('throw')
      } catch (error) {
        sendError = error.message
      }

      return {
        callWithoutNewThrows,
        childInstance: childSocket instanceof ChildSocket,
        connecting: InstalledWebSocket.CONNECTING,
        constructorPrototypeMatches:
          Object.getPrototypeOf(InstalledWebSocket) ===
          Object.getPrototypeOf(NativeWebSocket),
        constructorArgs: JSON.stringify(socket.constructorArgs),
        functionRealmMatches:
          InstalledWebSocket instanceof Function ===
          NativeWebSocket instanceof Function,
        installedInstance: socket instanceof InstalledWebSocket,
        nativeInstance: socket instanceof NativeWebSocket,
        nameMatches: InstalledWebSocket.name === NativeWebSocket.name,
        open: InstalledWebSocket.OPEN,
        prototypeMatches:
          InstalledWebSocket.prototype === NativeWebSocket.prototype,
        sendError,
        sendResult,
      }
    })()
  `)

  assert.equal(semantics.callWithoutNewThrows, true)
  assert.equal(semantics.childInstance, true)
  assert.equal(semantics.connecting, 0)
  assert.equal(semantics.constructorPrototypeMatches, true)
  assert.equal(
    semantics.constructorArgs,
    JSON.stringify(['wss://ws-us2.pusher.com/app/test', ['chat']]),
  )
  assert.equal(semantics.functionRealmMatches, true)
  assert.equal(semantics.installedInstance, true)
  assert.equal(semantics.nativeInstance, true)
  assert.equal(semantics.nameMatches, true)
  assert.equal(semantics.open, 1)
  assert.equal(semantics.prototypeMatches, true)
  assert.equal(semantics.sendError, 'native-send-error')
  assert.equal(semantics.sendResult, 'native-return')

  await browser.waitUntilComplete()

  assert.deepEqual(events.map(summarizeEvent), [
    ['frame', 1, 'outgoing', 'pusher:subscribe'],
  ])
  assert.equal(Object.hasOwn(host.__childSocket, 'send'), false)
  assert.equal(JSON.stringify(rawMessages).includes('secret'), false)
  assert.equal(tap.ping(99), false)
  assert.equal(tap.ping(1), true)
  assert.equal(messageHostCalls.posted, 1)
  await browser.waitUntilComplete()

  const pingCommand = rawMessages.find((message) => message?.type === 'ping')
  assert.equal(pingCommand.source, BRIDGE_SOURCE)
  assert.equal(pingCommand.socketId, 1)

  page.evaluate(`
    window.__firstSocket.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify({event:'pusher:pong',data:'secret'}) }),
    )
    window.__firstSocket.dispatchEvent(new Event('error'))
  `)
  await browser.waitUntilComplete()

  const frameMessage = rawMessages.find((message) => message?.type === 'frame')
  page.evaluate(`
    window.dispatchEvent(
      new MessageEvent('message', {
        data: ${JSON.stringify({
          channel: frameMessage.channel,
          socketId: 1,
          source: BRIDGE_SOURCE,
          type: 'ping',
        })},
        origin: window.location.origin,
        source: window,
      }),
    )
  `)
  await browser.waitUntilComplete()

  assert.deepEqual(events.map(summarizeEvent), [
    ['frame', 1, 'outgoing', 'pusher:subscribe'],
    ['frame', 1, 'incoming', 'pusher:pong'],
    ['error', 1],
    ['frame', 1, 'outgoing', 'pusher:ping'],
  ])

  dispatchBridgeMessage(host, pingCommand)
  assert.equal(host.__firstSocket.sent.length, 3)
  assert.equal(JSON.stringify(rawMessages).includes('secret'), false)
  const cleanup = page.evaluate(`
    const socket = window.__firstSocket
    socket.readyState = window.__nativeWebSocket.CLOSED
    socket.dispatchEvent(new Event('close'))
    const sendRestored =
      !Object.hasOwn(socket, 'send') &&
      socket.send === window.__nativeWebSocket.prototype.send
    socket.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify({event:'pusher:pong'}) }),
    )
    sendRestored
  `)
  await browser.waitUntilComplete()

  assert.equal(cleanup, true)
  assert.equal(tap.ping(1), false)
  assert.deepEqual(events.at(-1), {
    observedAt: now,
    socketId: 1,
    type: 'closed',
  })
})

test('relays only bounded envelopes and rejects malformed bridge messages', async (t) => {
  const { browser, host, page } = createPageHarness()
  t.after(() => browser.close())

  const events = []
  const rawMessages = []
  const tap = new WebSocketTap(host, () => 500)

  host.addEventListener('message', (event) => {
    rawMessages.push(event.data)
  })
  tap.subscribe((event) => {
    events.push(event)
  })
  assert.equal(tap.install(), true)

  page.evaluate(`
    window.__validationSocket = new WebSocket('wss://websockets.kick.com/connection/websocket')
    window.__validationSocket.send(JSON.stringify({id:7,connect:{token:'secret'}}))
    window.__validationSocket.send(new Uint8Array([1, 2, 3]))
    window.__validationSocket.dispatchEvent(
      new MessageEvent('message', { data: new Blob(['binary']) }),
    )
    window.__validationSocket.dispatchEvent(
      new MessageEvent('message', { data: '{"id":9,"connect":{}}'+' '.repeat(${MAX_FRAME_LENGTH + 1}) }),
    )
  `)
  await browser.waitUntilComplete()

  assert.deepEqual(events.map(summarizeEvent), [['frame', 1, 'outgoing', 7]])

  const seedMessage = rawMessages.find((message) => message?.type === 'frame')
  const validFrame = {
    channel: seedMessage.channel,
    envelopes: [{ id: 7, connect: {} }],
    direction: 'incoming',
    socketId: 1,
    source: BRIDGE_SOURCE,
    type: 'frame',
  }
  events.length = 0

  dispatchBridgeMessage(host, validFrame, {
    source: null,
  })
  dispatchBridgeMessage(host, validFrame, {
    origin: 'https://example.test',
  })
  dispatchBridgeMessage(host, { ...validFrame, channel: 'wrong' })
  dispatchBridgeMessage(host, { ...validFrame, source: 'wrong' })
  dispatchBridgeMessage(host, { ...validFrame, socketId: 0 })
  dispatchBridgeMessage(host, { ...validFrame, socketId: 1.5 })
  dispatchBridgeMessage(host, { ...validFrame, direction: 'sideways' })
  dispatchBridgeMessage(host, { ...validFrame, data: new Uint8Array() })
  dispatchBridgeMessage(host, {
    ...validFrame,
    data: 'x'.repeat(MAX_FRAME_LENGTH + 1),
  })
  for (const envelopes of [undefined, [], [null], Array(257).fill({})]) {
    dispatchBridgeMessage(host, { ...validFrame, envelopes })
  }
  dispatchBridgeMessage(host, [])
  dispatchBridgeMessage(
    host,
    new Proxy(validFrame, {
      get() {
        throw new Error('hostile getter')
      },
    }),
  )

  assert.deepEqual(events, [])

  dispatchBridgeMessage(host, validFrame)
  assert.equal(events.length, 1)
  assert.equal(events[0].type, 'frame')
  assert.equal(events[0].data, '')
  assert.equal(events[0].envelopes[0].id, 7)
})

test('fails closed when page-context script execution is unavailable', async (t) => {
  const browser = new Browser()
  const page = browser.newPage()
  const host = page.mainFrame.window
  t.after(() => browser.close())

  page.url = PAGE_URL
  class FakeWebSocket {}
  host.WebSocket = FakeWebSocket

  const tap = new WebSocketTap(host)
  const { calls, messageHost } = createMessageHostFacade(host)
  const bridgedTap = new WebSocketTap(host, Date.now, messageHost)

  assert.equal(tap.install(), false)
  assert.equal(bridgedTap.install(), false)
  assert.equal(calls.added, 1)
  assert.equal(calls.removed, 1)
  assert.equal(host.WebSocket, FakeWebSocket)
  assert.equal(host.document.querySelector('script'), null)
  assert.equal(tap.ping(1), false)
})

test('filters idle publications, preserves mixed-batch controls, and resumes on existing sockets', async (t) => {
  const { browser, host, page } = createPageHarness()
  t.after(() => browser.close())
  const { messageHost } = createMessageHostFacade(host)
  // Match the browser's page-message source (happy-dom postMessage omits it).
  messageHost.postMessage = (data) => {
    page.evaluate(`window.dispatchEvent(new MessageEvent('message', {
      data: ${JSON.stringify(data)}, origin: window.location.origin, source: window,
    }))`)
  }
  const tap = new WebSocketTap(host, Date.now, messageHost)
  const adapter = new ChatSocketAdapter()
  const chat = new KickChatAdapter()
  const events = []
  const messages = []
  tap.subscribe((event) => {
    events.push(event)
    messages.push(
      ...adapter.accept(event).flatMap((decoded) => chat.accept(decoded)),
    )
  })
  assert.equal(tap.install(), true)
  page.evaluate(
    `window.__socket = new WebSocket('wss://websockets.kick.com/connection/websocket')`,
  )
  const receive = async (...frames) => {
    const data = frames.map((frame) => JSON.stringify(frame)).join('\n')
    page.evaluate(
      `window.__socket.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(data)} }))`,
    )
    await browser.waitUntilComplete()
  }
  const channel = 'chatrooms.12.v2'
  const message = {
    event: 'App\\Events\\ChatMessageEvent',
    channel,
    data: JSON.stringify({
      id: 1,
      chatroom_id: 12,
      type: 'message',
      sender: { id: 2, username: 'secret' },
      content: 'private text',
      metadata: { token: 'secret' },
    }),
  }
  await receive({ event: 'pusher_internal:subscription_succeeded', channel })
  assert.equal(messages.at(-1).type, 'sessionStarted')
  events.length = 0
  await receive(message, message)
  assert.equal(events.length, 0)

  tap.setCollectionEnabled(true)
  await browser.waitUntilComplete()
  await receive(message)
  assert.equal(events.length, 1)
  assert.equal(events[0].data, '')
  assert.equal(messages.at(-1).type, 'message')
  assert.equal(messages.at(-1).content, null)
  assert.doesNotMatch(JSON.stringify(events), /private text|secret/)
  await receive({ ...message, channel: 'unrelated.12' })
  assert.equal(events.length, 1)

  const deletion = {
    event: 'App\\Events\\MessageDeletedEvent',
    channel,
    data: { message: { id: 1, content: 'secret' }, moderator: 'secret' },
  }
  await receive(deletion)
  assert.equal(events.length, 1)
  tap.setCollectionEnabled(true, true)
  await browser.waitUntilComplete()
  await receive(message, deletion)
  assert.equal(messages.at(-2).content, 'private text')
  assert.equal(messages.at(-1).type, 'messageDeleted')
  assert.doesNotMatch(JSON.stringify(events), /secret/)
  tap.setCollectionEnabled(true)
  await browser.waitUntilComplete()
  events.length = 0
  await receive(message, deletion)
  assert.equal(events[0].envelopes.length, 1)
  assert.doesNotMatch(JSON.stringify(events), /private text|secret/)

  tap.setCollectionEnabled(false)
  await browser.waitUntilComplete()
  events.length = 0
  const publication = {
    push: {
      channel,
      pub: { data: { event: message.event, data: JSON.parse(message.data) } },
    },
  }
  await receive(
    publication,
    { id: 3, subscribe: {} },
    { push: { channel, unsubscribe: {} } },
  )
  assert.equal(events.length, 1)
  assert.equal(events[0].envelopes.length, 2)
  assert.equal(events[0].envelopes[0].id, 3)
  assert.ok(events[0].envelopes[1].push.unsubscribe)

  tap.setCollectionEnabled(true)
  await browser.waitUntilComplete()
  events.length = 0
  await receive(publication, { push: { channel: 'unrelated', pub: {} } })
  assert.equal(events.length, 1)
  assert.ok(events[0].envelopes[0].push.pub)
})

test('projects KICK socket traffic before posting anything to the page', async (t) => {
  const { browser, host } = createPageHarness()
  t.after(() => browser.close())
  const frames = []
  host.addEventListener('message', ({ data }) => {
    if (data?.type === 'frame') frames.push(data)
  })
  const tap = new WebSocketTap(host)
  tap.setCollectionEnabled(true)
  assert.equal(tap.install(), true)
  const channel = 'chatrooms.12.v2'
  const command = { id: 1, connect: { token: 'secret' } }
  for (const url of [
    'ws://websockets.kick.com',
    'wss://websockets.kick.com.example.test',
    'wss://ws-us2.pusher.com/other',
    'wss://websockets.kick.com:9999',
  ]) {
    const other = new host.WebSocket(url)
    assert.equal(Object.hasOwn(other, 'send'), false)
    other.send(JSON.stringify(command))
  }
  const socket = new host.WebSocket(
    'wss://websockets.kick.com/connection/websocket',
  )
  const batch = (...items) =>
    items.map((item) => JSON.stringify(item)).join('\n')
  socket.send(
    batch(
      command,
      { id: 2, subscribe: { channel, token: 'secret' } },
      { id: 3, subscribe: { channel: 'private.secret' } },
      { id: 4, publish: { channel, data: 'secret' } },
      { id: 5, refresh: { token: 'secret' } },
    ),
  )
  socket.dispatchEvent(
    new host.MessageEvent('message', {
      data: batch(
        { id: 1, connect: { client: 'secret', session: 'secret' } },
        { id: 2, subscribe: { publications: ['secret'] } },
        { id: 5, error: { message: 'secret' } },
        {
          push: {
            channel,
            pub: {
              data: {
                event: 'App\\Events\\ChatMessageEvent',
                data: JSON.stringify({
                  id: 'msg-1',
                  type: 'reply',
                  chatroom_id: 12,
                  sender: { id: 42, username: 'secret' },
                  content: 'secret',
                }),
              },
            },
          },
        },
        {
          push: {
            channel,
            pub: { data: { event: 'unrelated', data: 'secret' } },
          },
        },
      ),
    }),
  )
  await browser.waitUntilComplete()
  assert.doesNotMatch(JSON.stringify(frames), /secret/)
  assert.deepEqual(
    JSON.parse(JSON.stringify(frames.map((frame) => frame.envelopes))),
    [
      [
        { id: 1, connect: {} },
        { id: 2, subscribe: { channel } },
        { id: 5, refresh: {} },
      ],
      [
        { id: 1, connect: {} },
        { id: 2, subscribe: {} },
        { id: 5, error: {} },
        {
          push: {
            channel,
            pub: {
              data: {
                event: 'App\\Events\\ChatMessageEvent',
                data: {
                  id: 'msg-1',
                  type: 'reply',
                  chatroom_id: 12,
                  sender: { id: 42 },
                },
              },
            },
          },
        },
      ],
    ],
  )
})

function createPageHarness() {
  const browser = new Browser({
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  })
  const page = browser.newPage()
  page.url = PAGE_URL
  page.evaluate(`
    window.__sockets = []
    window.__nativeWebSocket = class WebSocket extends EventTarget {
      static CONNECTING = 0
      static OPEN = 1
      static CLOSING = 2
      static CLOSED = 3

      readyState = 1
      sent = []

      constructor(...constructorArgs) {
        super()
        this.url=constructorArgs[0]
        this.constructorArgs = constructorArgs
        window.__sockets.push(this)
      }

      send(data) {
        if (data === 'throw') {
          throw new TypeError('native-send-error')
        }

        this.sent.push(data)
        return 'native-return'
      }
    }
    Object.defineProperty(window, 'WebSocket', {
      configurable: true,
      enumerable: true,
      value: window.__nativeWebSocket,
      writable: true,
    })
  `)

  return {
    browser,
    host: page.mainFrame.window,
    page,
  }
}

function createMessageHostFacade(host) {
  const calls = {
    added: 0,
    posted: 0,
    removed: 0,
  }
  const messageHost = {
    addEventListener(...argumentsList) {
      calls.added += 1
      return host.addEventListener(...argumentsList)
    },
    postMessage(...argumentsList) {
      calls.posted += 1
      return host.postMessage(...argumentsList)
    },
    removeEventListener(...argumentsList) {
      calls.removed += 1
      return host.removeEventListener(...argumentsList)
    },
  }

  return { calls, messageHost }
}

function dispatchBridgeMessage(host, data, options = {}) {
  host.dispatchEvent(
    new host.MessageEvent('message', {
      data,
      origin: options.origin ?? host.location.origin,
      source: options.source === undefined ? host : options.source,
    }),
  )
}

function summarizeEvent(event) {
  return event.type === 'frame'
    ? [
        event.type,
        event.socketId,
        event.direction,
        event.envelopes[0].event ?? event.envelopes[0].id,
      ]
    : [event.type, event.socketId]
}
