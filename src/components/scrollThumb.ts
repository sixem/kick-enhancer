// KICK's :root:has(...[style]...) rule makes writing an inline transform
// on every scroll expensive. Drive the same transform through the browser's
// animation engine, with no time-based motion or smoothing.
export function trackScrollThumb(
  viewport: HTMLElement,
  thumb: HTMLElement,
  size: number,
  travel: number,
) {
  const timeline =
    typeof ScrollTimeline === 'function'
      ? new ScrollTimeline({ source: viewport, axis: 'y' })
      : undefined
  const animation = thumb.animate?.(
    [{ transform: 'translateY(0)' }, { transform: `translateY(${travel}px)` }],
    timeline ? { timeline, fill: 'both' } : { duration: travel, fill: 'both' },
  )
  // Without a scroll timeline, seek a paused animation by pixel offset.
  if (!timeline) animation?.pause()

  return {
    size,
    travel,
    sync(scrollTop: number, maxScrollTop: number) {
      if (animation && timeline) return
      const progress = Math.max(0, Math.min(1, scrollTop / maxScrollTop))
      const offset = Math.round(progress * travel)
      if (animation) animation.currentTime = offset
      else thumb.style.transform = `translateY(${offset}px)`
    },
    cancel() {
      animation?.cancel()
    },
  }
}
