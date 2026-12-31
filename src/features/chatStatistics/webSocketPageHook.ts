export function installWebSocketPageHook(
  channel: string,
  collectMessages = false,
  includeText = false,
) {
  const BRIDGE_SOURCE = 'kick-enhancer-chat-statistics'
  const INSTALL_RESULT_ATTRIBUTE = 'data-kick-enhancer-websocket-hook'
  const MAX_FRAME_LENGTH = 256 * 1024
  const PUSHER_PING_FRAME = '{"data":{},"event":"pusher:ping"}'
  const installScript = document.currentScript
  const pageOrigin = window.location.origin
  const NativeWebSocket = window.WebSocket
  const socketRecords = new Map<
    number,
    {
      pusher: boolean
      lastPing: number
      hookedSend: WebSocket['send']
      onClose: EventListener
      onError: EventListener
      onMessage: EventListener
      originalOwnSendDescriptor: PropertyDescriptor | undefined
      socket: WebSocket
    }
  >()
  let nextSocketId = 1

  const post = (message: Record<string, unknown>) => {
    try {
      window.postMessage(
        {
          channel,
          source: BRIDGE_SOURCE,
          ...message,
        },
        pageOrigin,
      )
    } catch {
      // Observation must never enter the page's socket call path.
    }
  }

  // The userscript serializes this hook. Project fields here so that even
  // the page's postMessage listeners never receive a raw WebSocket frame.
  function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  function decode(value: unknown) {
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown
      } catch {
        return
      }
    }
    return record(value) ? value : undefined
  }

  function chatRoom(value: unknown): value is string {
    return typeof value === 'string' && /^chatrooms\.\d{1,20}\.v2$/.test(value)
  }

  function validId(value: unknown): value is string | number {
    return typeof value === 'number'
      ? Number.isSafeInteger(value) && value > 0
      : typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
  }

  function chatEvent(room: string, event: unknown, payload: unknown) {
    if (!collectMessages) return
    if (event === 'App\\Events\\MessageDeletedEvent' && includeText) {
      const message = decode(payload)?.message
      if (record(message) && validId(message.id)) {
        return { event, data: { message: { id: message.id } } }
      }
      return
    }
    if (event !== 'App\\Events\\ChatMessageEvent') return
    const data = decode(payload)
    if (
      !data ||
      !validId(data.id) ||
      !validId(data.chatroom_id) ||
      room.split('.')[1] !== String(data.chatroom_id) ||
      (data.type !== 'message' && data.type !== 'reply') ||
      !record(data.sender) ||
      !validId(data.sender.id)
    )
      return

    return {
      event,
      data: {
        id: data.id,
        type: data.type,
        chatroom_id: data.chatroom_id,
        sender: { id: data.sender.id },
        ...(includeText && typeof data.content === 'string'
          ? { content: data.content }
          : {}),
      },
    }
  }

  function projectFrame(frame: Record<string, unknown>, incoming: boolean) {
    const { event, id, push } = frame
    if (typeof event === 'string') {
      if (event === 'pusher:ping' || event === 'pusher:pong') return { event }
      if (!incoming) {
        if (event !== 'pusher:subscribe' && event !== 'pusher:unsubscribe')
          return
        const room = decode(frame.data)?.channel
        if (chatRoom(room)) return { event, data: { channel: room } }
        return
      }
      if (!chatRoom(frame.channel)) return
      if (event === 'pusher_internal:subscription_succeeded') {
        return { event, channel: frame.channel }
      }
      const message = chatEvent(frame.channel, event, frame.data)
      if (message) return { channel: frame.channel, ...message }
      return
    }

    if (incoming && record(push) && chatRoom(push.channel)) {
      if (record(push.unsubscribe)) {
        return { push: { channel: push.channel, unsubscribe: {} } }
      }
      const publication = record(push.pub) ? push.pub.data : undefined
      if (!record(publication)) return
      const message = chatEvent(
        push.channel,
        publication.event,
        publication.data,
      )
      if (message)
        return { push: { channel: push.channel, pub: { data: message } } }
      return
    }

    // Centrifugo timing needs only the request ID and method. Never copy
    // connection options, tokens, subscription data, or server error details.
    if (
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      id > 0xffff_ffff
    )
      return
    if (incoming && record(frame.error)) return { id, error: {} }
    for (const method of [
      'connect',
      'subscribe',
      'unsubscribe',
      'refresh',
      'sub_refresh',
    ]) {
      const command = frame[method]
      if (!record(command)) continue
      if (
        !incoming &&
        (method === 'subscribe' ||
          method === 'unsubscribe' ||
          method === 'sub_refresh')
      ) {
        if (!chatRoom(command.channel)) return
        return { id, [method]: { channel: command.channel } }
      }
      return { id, [method]: {} }
    }
  }

  const postFrame = (
    socketId: number,
    direction: 'incoming' | 'outgoing',
    data: unknown,
  ) => {
    if (typeof data !== 'string' || data.length > MAX_FRAME_LENGTH) return
    const envelopes: Record<string, unknown>[] = []
    for (const line of data.split('\n', 256)) {
      const frame = decode(line)
      if (!frame) continue
      const safe = projectFrame(frame, direction === 'incoming')
      if (safe) envelopes.push(safe)
    }
    if (envelopes.length)
      post({ envelopes, direction, socketId, type: 'frame' })
  }

  const releaseSocket = (socketId: number) => {
    const record = socketRecords.get(socketId)

    if (!record) {
      return
    }

    socketRecords.delete(socketId)
    record.socket.removeEventListener('message', record.onMessage)
    record.socket.removeEventListener('error', record.onError)
    record.socket.removeEventListener('close', record.onClose)

    try {
      if (record.socket.send !== record.hookedSend) {
        return
      }

      if (record.originalOwnSendDescriptor) {
        Object.defineProperty(
          record.socket,
          'send',
          record.originalOwnSendDescriptor,
        )
      } else {
        Reflect.deleteProperty(record.socket, 'send')
      }
    } catch {
      // Closed sockets do not need a restored method to remain usable.
    }
  }

  const captureSocket = (socket: WebSocket) => {
    const url = new URL(socket.url)
    const pusher =
      url.origin === 'wss://ws-us2.pusher.com' &&
      url.pathname.startsWith('/app/')
    if (!pusher && url.origin !== 'wss://websockets.kick.com') return
    const socketId = nextSocketId
    nextSocketId += 1
    const originalOwnSendDescriptor = Object.getOwnPropertyDescriptor(
      socket,
      'send',
    )
    // Deliberately detach the method and invoke it with the received `this`.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const originalSend = socket.send
    const hookedSend = new Proxy(originalSend, {
      apply: (target, thisArgument, argumentsList) => {
        const result = Reflect.apply(
          target,
          thisArgument,
          argumentsList,
        ) as unknown

        postFrame(socketId, 'outgoing', argumentsList[0])
        return result
      },
    })
    const onMessage: EventListener = (event) => {
      postFrame(socketId, 'incoming', (event as MessageEvent<unknown>).data)
    }
    const onError: EventListener = () => {
      post({ socketId, type: 'error' })
    }
    const onClose: EventListener = () => {
      post({ socketId, type: 'closed' })
      releaseSocket(socketId)
    }

    try {
      Object.defineProperty(socket, 'send', {
        configurable: true,
        value: hookedSend,
        writable: true,
      })
      socket.addEventListener('message', onMessage)
      socket.addEventListener('error', onError)
      socket.addEventListener('close', onClose)
      socketRecords.set(socketId, {
        pusher,
        lastPing: -Infinity,
        hookedSend,
        onClose,
        onError,
        onMessage,
        originalOwnSendDescriptor,
        socket,
      })
    } catch {
      socket.removeEventListener('message', onMessage)
      socket.removeEventListener('error', onError)
      socket.removeEventListener('close', onClose)

      try {
        if (originalOwnSendDescriptor) {
          Object.defineProperty(socket, 'send', originalOwnSendDescriptor)
        } else {
          Reflect.deleteProperty(socket, 'send')
        }
      } catch {
        // A failed observation hook must not affect construction.
      }
    }
  }

  const WrappedWebSocket = new Proxy(NativeWebSocket, {
    construct: (target, argumentsList, newTarget) => {
      const socket = Reflect.construct(
        target,
        argumentsList,
        newTarget,
      ) as WebSocket

      try {
        captureSocket(socket)
      } catch {
        // Observation must never interfere with page socket construction.
      }

      return socket
    },
  })
  const onBridgeMessage = (event: MessageEvent<unknown>) => {
    try {
      if (event.source !== window || event.origin !== pageOrigin) {
        return
      }

      const data = event.data

      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        return
      }

      const command = data as Record<string, unknown>

      if (command.source !== BRIDGE_SOURCE || command.channel !== channel) {
        return
      }

      if (
        command.type === 'collection' &&
        typeof command.enabled === 'boolean'
      ) {
        collectMessages = command.enabled
        includeText = collectMessages && command.includeText === true
        return
      }

      if (
        command.type !== 'ping' ||
        !Number.isSafeInteger(command.socketId) ||
        (command.socketId as number) <= 0
      ) {
        return
      }

      const record = socketRecords.get(command.socketId as number)

      const now = performance.now()
      if (
        !collectMessages ||
        !record?.pusher ||
        now - record.lastPing < 1000 ||
        record.socket.readyState !== NativeWebSocket.OPEN
      ) {
        return
      }

      try {
        record.lastPing = now
        record.socket.send(PUSHER_PING_FRAME)
      } catch {
        // Failed probes are handled by the statistics timeout.
      }
    } catch {
      // Treat hostile or malformed page messages as untrusted input.
    }
  }
  const descriptor = Object.getOwnPropertyDescriptor(window, 'WebSocket')
  let replaced = false

  try {
    Object.defineProperty(window, 'WebSocket', {
      configurable: descriptor?.configurable ?? true,
      enumerable: descriptor?.enumerable ?? true,
      value: WrappedWebSocket,
      writable:
        descriptor && 'writable' in descriptor ? descriptor.writable : true,
    })
    replaced = window.WebSocket === WrappedWebSocket

    if (!replaced) {
      return
    }

    window.addEventListener('message', onBridgeMessage)
    installScript?.setAttribute(INSTALL_RESULT_ATTRIBUTE, 'true')
    return true
  } catch {
    window.removeEventListener('message', onBridgeMessage)

    if (replaced && window.WebSocket === WrappedWebSocket) {
      try {
        if (descriptor) {
          Object.defineProperty(window, 'WebSocket', descriptor)
        } else {
          Reflect.deleteProperty(window, 'WebSocket')
        }
      } catch {
        // Installation fails closed if the original cannot be restored.
      }
    }
  }
}
