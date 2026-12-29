import type { ChatFontFamily, ChatFontWeight } from '../../settings/settings'

type ChatAppearanceValues = Readonly<{
  fontFamily: ChatFontFamily | null
  fontSize: number | null
  fontWeight: ChatFontWeight | null
  messageDividers: boolean
  messageSpacing: number | null
}>

export function createChatAppearanceStyles({
  fontFamily,
  fontSize,
  fontWeight,
  messageDividers,
  messageSpacing,
}: ChatAppearanceValues) {
  const declarations = [
    fontSize === null ? undefined : `--chatroom-font-size: ${fontSize}px;`,
    messageSpacing === null
      ? undefined
      : `--chatroom-message-spacing: ${messageSpacing}px;`,
  ].filter((declaration): declaration is string => declaration !== undefined)

  const rules = []

  if (declarations.length > 0) {
    rules.push(`#channel-chatroom {\n  ${declarations.join('\n  ')}\n}`)
  }

  if (fontFamily !== null) {
    rules.push(
      `#chatroom-messages {\n  font-family: ${FONT_FAMILY_STACKS[fontFamily]};\n}`,
    )
  }

  // KICK centers the image over a shorter inline box. Count the row padding
  // toward its height so dividers only reserve space the image still needs.
  if (messageDividers) {
    rules.push(
      [
        '#chatroom-messages > div > [data-index] [data-emote-id] {',
        '  min-height: calc(var(--chatroom-font-size) * 28 / 13 - 2 * var(--chatroom-message-spacing, 4px));',
        '}',
        '',
        '#chatroom-messages > div > [data-index]::before {',
        '  position: absolute;',
        '  inset: 0;',
        '  pointer-events: none;',
        '  content: "";',
        '}',
        '',
        '#chatroom-messages > div > [data-index]::after {',
        '  position: absolute;',
        '  right: 0;',
        '  bottom: 0;',
        '  left: 0;',
        '  height: 1px;',
        '  pointer-events: none;',
        '  content: "";',
        '  background: #161616;',
        '}',
        '',
        '@media (hover: hover) {',
        '  #chatroom-messages > div > [data-index]:hover::before {',
        '    background: var(--neon-surface-highest, #232629);',
        '  }',
        '',
        '  #chatroom-messages > div > [data-index] :is([class~="betterhover:group-hover:bg-surface-highest"], [class~="betterhover:group-hover/message:bg-surface-bg-highest"], [class~="next:betterhover:group-hover/message:bg-state-hovered"]) {',
        '    background: transparent !important;',
        '    border-radius: 0;',
        '  }',
        '}',
      ].join('\n'),
    )
  }

  if (fontWeight !== null) {
    rules.push(
      [
        '#chatroom-messages > div > [data-index] .font-normal[class~="leading-[1.55]"] {',
        `  font-weight: ${fontWeight};`,
        '}',
      ].join('\n'),
    )
  }

  if (rules.length === 0) {
    return ''
  }

  return rules.join('\n\n')
}

const FONT_FAMILY_STACKS: Readonly<Record<ChatFontFamily, string>> = {
  arial: 'Arial, Helvetica, sans-serif',
  georgia: 'Georgia, "Times New Roman", serif',
  monospace: 'ui-monospace, Consolas, "Courier New", monospace',
  tahoma: 'Tahoma, Verdana, sans-serif',
  trebuchet: '"Trebuchet MS", Arial, sans-serif',
  verdana: 'Verdana, Geneva, sans-serif',
}
