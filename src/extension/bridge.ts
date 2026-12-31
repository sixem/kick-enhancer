// The isolated script cannot see KICK's React properties. Request only the
// identifiers needed for the current element. String details work in Firefox
// without passing objects between JavaScript worlds.
export const REQUEST = 'kick-enhancer:read'
export const RESPONSE = 'kick-enhancer:result'

export function readPageValue(
  element: Element,
  key: 'clip' | 'chat' | 'socket',
) {
  let value: string | undefined
  function receive(event: Event) {
    const detail: unknown = (event as CustomEvent<unknown>).detail
    if (
      event.target === element &&
      typeof detail === 'string' &&
      detail.length <= 256
    ) {
      value = detail
    }
  }
  element.addEventListener(RESPONSE, receive)
  try {
    element.dispatchEvent(new CustomEvent(REQUEST, { detail: key }))
    return value
  } finally {
    element.removeEventListener(RESPONSE, receive)
  }
}
