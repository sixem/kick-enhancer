import { singleInstance } from '../../lifecycle'
import { applyStyleToggle } from '../shared/styleToggle'
import { observeSection } from '../../settings/settings'
import { createChatAppearanceStyles } from './styles'

const STYLE_ID = 'kick-enhancer-chat-appearance'

export const startChatAppearance = singleInstance(() => {
  const stopObserving = observeSection(
    'chat',
    [
      'fontFamily',
      'fontSize',
      'fontWeight',
      'messageDividers',
      'messageSpacing',
    ],
    (chat) => {
      const styles = createChatAppearanceStyles(chat)
      applyStyleToggle(STYLE_ID, styles, !!styles)
    },
  )
  return () => {
    stopObserving()
    document.getElementById(STYLE_ID)?.remove()
  }
})
