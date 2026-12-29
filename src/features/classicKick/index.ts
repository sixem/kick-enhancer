import { onDocumentElementReady } from '../../dom/onDocumentElementReady'
import type { Dispose } from '../../lifecycle'
import { observeSetting } from '../../settings/settings'
import { applyStyleToggle } from '../shared/styleToggle'
import styles from './classicKick.scss?inline'
import { applyClassicTheme } from './theme'

const STYLE_ID = 'kick-enhancer-classic'

export function startClassicKick(): Dispose {
  let restore: Dispose | undefined
  const stop = observeSetting(
    (settings) => settings.ui.classicKick,
    (enabled) => {
      restore?.()
      restore = undefined
      if (!enabled) return

      let restoreTheme: Dispose | undefined
      const cancel = onDocumentElementReady(() => {
        applyStyleToggle(STYLE_ID, styles, true)
        restoreTheme = applyClassicTheme(document.documentElement)
      })
      restore = () => {
        cancel()
        restoreTheme?.()
        applyStyleToggle(STYLE_ID, styles, false)
      }
    },
  )
  return () => {
    stop()
    restore?.()
  }
}
