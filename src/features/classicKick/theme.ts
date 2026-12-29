import type { Dispose } from '../../lifecycle.ts'

// KICK still ships the compact layout underneath its "next" overrides.
// Only undo the theme change we made, never overwrite another theme.
export function applyClassicTheme(root: HTMLElement): Dispose {
  let suspendedNext = false
  const sync = () => {
    if (root.getAttribute('data-theme') === 'next') {
      suspendedNext = true
      root.removeAttribute('data-theme')
    } else if (root.hasAttribute('data-theme')) {
      suspendedNext = false
    }
  }
  root.setAttribute('data-ke-classic', '')
  sync()
  const Observer =
    root.ownerDocument.defaultView?.MutationObserver ?? MutationObserver
  const observer = new Observer(sync)
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
  return () => {
    observer.disconnect()
    root.removeAttribute('data-ke-classic')
    if (suspendedNext && !root.hasAttribute('data-theme')) {
      root.setAttribute('data-theme', 'next')
    }
  }
}
