import type { Settings } from '../../settings/settingsFormat.ts'

type Chat = Settings['chat']

// Only literal terms, with Unicode-aware boundaries for non-English chat.
function pattern(list: string, exact: boolean, matchCase: boolean) {
  const terms = list
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!terms.length) return
  const words = terms.join('|')
  return new RegExp(
    exact
      ? `(?<![\\p{L}\\p{N}\\p{M}_])(?:${words})(?![\\p{L}\\p{N}\\p{M}_])`
      : words,
    matchCase ? 'u' : 'iu',
  )
}

export function compileFilters(chat: Chat) {
  const muted = pattern(chat.muteWords, chat.wholeWords, chat.matchCase)
  const highlighted = pattern(
    chat.highlightWords,
    chat.wholeWords,
    chat.matchCase,
  )
  const name = chat.mentionName.trim().replace(/^@/, '')
  const mention = /^[a-z0-9_-]+$/i.test(name)
    ? pattern(`@${name}`, true, false)
    : undefined
  if (!muted && !highlighted && !mention) return
  return (text: string, author: string) => {
    const match = (rule?: RegExp) =>
      rule?.test(text) || (chat.matchAuthors && rule?.test(author))
    if (match(muted)) return 'mute'
    if (mention?.test(text)) return 'mention'
    if (match(highlighted)) return 'highlight'
  }
}

const marker = 'data-ke-chat-filter'
const rowSelector = '[data-index]'
export function watchRows(
  root: HTMLElement,
  match: NonNullable<ReturnType<typeof compileFilters>>,
  includeAuthors = true,
) {
  function apply(row: Element) {
    const body = row.querySelector(
      '[data-testid="chat-message-content"], .ke-restored-deleted-message, span.font-normal',
    )
    const result =
      body &&
      match(
        body.textContent ?? '',
        includeAuthors
          ? (row.querySelector(
              'button[data-prevent-expand], [data-testid="chat-message-username"]',
            )?.textContent ?? '')
          : '',
      )
    if (result) row.setAttribute(marker, result)
    else row.removeAttribute(marker)
  }
  const Observer =
    root.ownerDocument.defaultView?.MutationObserver ?? MutationObserver
  const observer = new Observer((records) => {
    const rows = new Set<Element>()
    for (const record of records) {
      const target =
        record.target.nodeType === 1
          ? (record.target as Element)
          : record.target.parentElement
      // Virtualized chat can strip the row identity before recycling the node.
      if (
        record.type === 'attributes' &&
        target &&
        !target.hasAttribute('data-index')
      ) {
        target.removeAttribute(marker)
        continue
      }
      const row = target?.closest(rowSelector)
      if (row) rows.add(row)
      else
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue
          const el = node as Element
          if (el.matches(rowSelector)) rows.add(el)
          else
            for (const child of el.querySelectorAll(rowSelector))
              rows.add(child)
        }
    }
    for (const row of rows) if (root.contains(row)) apply(row)
  })
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['data-index'],
  })
  for (const row of root.querySelectorAll(rowSelector)) apply(row)
  return () => {
    observer.disconnect()
    for (const row of root.querySelectorAll(`[${marker}]`))
      row.removeAttribute(marker)
  }
}
