import { PLAYER_SELECTOR as PLAYER } from '../dom/kickSelectors.ts'
import {
  parseQuality,
  type PlayerSettings,
} from '../settings/settingsFormat.ts'

const THEATER = 'button[data-testid="video-player-theatre-mode"]'
const VOLUME = '[role="slider"][aria-label="Volume"]'
const SPEED = 'button[aria-label="Playback speed"]'
const SETTINGS = 'button[aria-label="Settings"][aria-haspopup="menu"]'
const RADIO = '[role="menuitemradio"]'

export function mainVideo(doc: Document) {
  // KICK can keep a previous route mounted but hidden.
  const videos = doc.querySelectorAll<HTMLVideoElement>(`main ${PLAYER} video`)
  let fallback: HTMLVideoElement | null = null
  let ambiguous = false
  for (const video of videos) {
    if (
      video.closest(
        '[hidden], [style*="display: none"], [style*="display:none"]',
      )
    )
      continue
    if (video.id === 'video-player') return video
    if (fallback) ambiguous = true
    fallback = video
  }
  return ambiguous ? null : fallback
}

function available(item: Element) {
  return (
    !item.matches('[aria-disabled="true"],[data-disabled],[disabled]') &&
    !item.querySelector('a')
  )
}

function owner(menu: Element, trigger: Element) {
  return !!trigger.id && menu.getAttribute('aria-labelledby') === trigger.id
}

export function readPlayerChoice(
  item: HTMLElement,
  host: Element,
): Partial<PlayerSettings> | undefined {
  const menu = item.closest('[role="menu"]')
  if (!menu || !available(item)) return
  const label = item.textContent?.trim() ?? ''
  const speed = host.querySelector(SPEED)
  if (speed && owner(menu, speed) && /^\d(?:\.\d{1,2})?x$/.test(label)) {
    const value = Number(label.slice(0, -1))
    if (value >= 0.25 && value <= 4) return { speed: value }
  }
  const settings = host.querySelector(SETTINGS)
  const quality = parseQuality(label)
  // Locked resolutions contain additional text, e.g. "1080pLogin required".
  if (settings && owner(menu, settings) && quality) return { quality }
}

// Use the same controls as KICK so the player and its checkmarks agree.
// Only close a menu opened by this restore, and give way to user input.
async function restoreMenu(
  host: HTMLElement,
  key: 'quality' | 'speed',
  value: string | number,
  active: () => boolean,
  view: Window & typeof globalThis,
) {
  const trigger = host.querySelector<HTMLButtonElement>(
    key === 'quality' ? SETTINGS : SPEED,
  )
  if (
    !trigger ||
    trigger.disabled ||
    !trigger.id ||
    trigger.getAttribute('aria-expanded') !== 'false' ||
    host.querySelector('[role="menu"]') ||
    view.document.querySelector('dialog[open]')
  )
    return false
  const focus = view.document.activeElement
  const toggle = () =>
    trigger.dispatchEvent(
      new view.PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerType: 'mouse',
      }),
    )
  const getMenu = () =>
    Array.from(
      host.querySelectorAll<HTMLElement>('[role="menu"][data-state="open"]'),
    ).find((m) => owner(m, trigger))
  let entered = false
  host.setAttribute('data-ke-restoring-player', '')
  try {
    toggle()
    for (let i = 0; i < 10; i++) {
      await new Promise((resolve) => view.setTimeout(resolve, 40))
      if (!active()) return false
      const menu = getMenu()
      if (!menu) continue
      if (key === 'quality' && !entered) {
        const quality = Array.from(
          menu.querySelectorAll<HTMLElement>('[role="menuitem"]'),
        ).find((el) => /^Quality\b/i.test(el.innerText?.trim() ?? ''))
        if (!quality) continue
        quality.click()
        entered = true
        continue
      }
      const items = Array.from(menu.querySelectorAll<HTMLElement>(RADIO))
      if (!items.length) continue
      const item = items.find(
        (el) => readPlayerChoice(el, host)?.[key] === value,
      )
      if (!item) return false
      if (item.getAttribute('aria-checked') !== 'true') item.click()
      return true
    }
    return false
  } finally {
    const menu = getMenu()
    if (menu)
      menu.dispatchEvent(
        new view.KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      )
    host.removeAttribute('data-ke-restoring-player')
    if (
      active() &&
      focus instanceof view.HTMLElement &&
      focus.isConnected &&
      focus !== view.document.body
    )
      focus.focus({ preventScroll: true })
  }
}

export function startPlayerMemory(
  read: () => PlayerSettings,
  save: (changes: Partial<PlayerSettings>) => void,
  view: Window & typeof globalThis = window,
) {
  const doc = view.document
  let current: HTMLVideoElement | null = null
  let path = ''
  let generation = 0
  let timer: number | undefined
  let volumeDrag = false
  let volumeUntil = 0
  let theaterUntil = 0
  let stopped = false
  const layout = new view.MutationObserver(([record]) => {
    if (!theaterUntil || Date.now() > theaterUntil || !current?.isConnected)
      return
    const value = (record.target as Element).getAttribute('data-theatre')
    if (value === 'true' || value === 'false') {
      theaterUntil = 0
      save({ theater: value === 'true' })
    }
  })
  const style = doc.createElement('style')
  style.textContent = `${PLAYER}[data-ke-restoring-player] [role="menu"]{opacity:0!important;pointer-events:none!important}`
  doc.documentElement.append(style)

  function bind() {
    const video = mainVideo(doc)
    if (!video || (video === current && path === view.location.pathname)) return
    if (
      !/^\/[\w-]+(?:\/(?:videos|clips)\/[\w-]+)?\/?$/.test(
        view.location.pathname,
      )
    )
      return
    layout.disconnect()
    const container = video.closest('[data-theatre]')
    if (container)
      layout.observe(container, {
        attributes: true,
        attributeFilter: ['data-theatre'],
      })
    volumeDrag = false
    volumeUntil = theaterUntil = 0
    current = video
    path = view.location.pathname
    const id = ++generation
    view.clearTimeout(timer)
    const active = () =>
      !stopped &&
      id === generation &&
      video.isConnected &&
      view.location.pathname === path
    const restore = async (attempt: number) => {
      if (!active()) return
      const host = video.closest<HTMLElement>(PLAYER)
      if (!host) return
      const prefs = read()
      if (Object.values(prefs).every((value) => value === null)) return
      if (attempt < 10 && (!video.readyState || !host.querySelector(THEATER))) {
        timer = view.setTimeout(
          () => void restore(attempt + 1).catch(() => undefined),
          250,
        )
        return
      }
      // Never unmute, including tabs silenced by autoplay policy.
      if (prefs.volume !== null && video.volume !== prefs.volume)
        video.volume = prefs.volume
      const theater = host.querySelector<HTMLButtonElement>(THEATER)
      if (
        prefs.theater !== null &&
        container &&
        theater?.getClientRects().length &&
        container.getAttribute('data-theatre') === String(!prefs.theater) &&
        !doc.fullscreenElement
      )
        theater.click()
      if (prefs.speed !== null && video.playbackRate !== prefs.speed) {
        const selected = await restoreMenu(
          host,
          'speed',
          prefs.speed,
          active,
          view,
        )
        if (active() && !selected && host.querySelector(SPEED))
          video.playbackRate = prefs.speed
      }
      if (active() && prefs.quality !== null) {
        // KICK keeps the speed menu mounted through its exit animation.
        // Do not open Settings until the previous trigger has released it.
        for (
          let i = 0;
          i < 12 && active() && host.querySelector('[role="menu"]');
          i++
        ) {
          await new Promise((resolve) => view.setTimeout(resolve, 40))
        }
        if (active())
          await restoreMenu(host, 'quality', prefs.quality, active, view)
      }
    }
    timer = view.setTimeout(() => void restore(0).catch(() => undefined), 180)
  }

  function media(event: Event) {
    if ((event.target as Element)?.id === 'video-player') bind()
  }
  function volumeChanged(event: Event) {
    if (
      current &&
      event.target === current &&
      (volumeDrag || Date.now() < volumeUntil)
    )
      save({ volume: current.volume })
  }
  function pointerDown(event: PointerEvent) {
    if (!event.isTrusted) return
    const target = event.target as Element
    if (target.nodeType !== 1 || !target.closest(PLAYER)) return
    generation++
    const slider = current?.closest(PLAYER)?.querySelector(VOLUME)
    if (
      slider?.closest('[dir][data-orientation]')?.contains(target) ||
      target === slider
    )
      volumeDrag = true
  }
  function pointerUp() {
    if (volumeDrag) volumeUntil = Date.now() + 300
    volumeDrag = false
  }
  function key(event: KeyboardEvent) {
    if (
      !event.isTrusted ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      (event.target as Element)?.closest?.(
        'input,textarea,[contenteditable=true],dialog',
      )
    )
      return
    if (event.key === 'Enter' || event.key === ' ') {
      const item = (event.target as Element)?.closest?.<HTMLElement>(RADIO)
      const host = current?.closest(PLAYER)
      if (item && host?.contains(item)) {
        const choice = readPlayerChoice(item, host)
        if (choice) save(choice)
      }
    }
    if (event.key.toLowerCase() === 't') {
      generation++
      theaterUntil = Date.now() + 1200
    }
    if (
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown' ||
      (event.target as Element)?.matches?.(VOLUME)
    )
      volumeUntil = Date.now() + 500
  }
  function clicked(event: MouseEvent) {
    if (!event.isTrusted) return
    const target = event.target as Element
    const host = current?.closest(PLAYER)
    if (
      !host ||
      !host.contains(target) ||
      !current?.isConnected ||
      path !== view.location.pathname
    )
      return
    if (target.closest(THEATER)) theaterUntil = Date.now() + 1200
    const item = target.closest<HTMLElement>(RADIO)
    const choice = item && readPlayerChoice(item, host)
    if (choice) save(choice)
  }

  const events = new view.AbortController()
  const options = { capture: true, signal: events.signal }
  for (const name of ['loadedmetadata', 'canplay', 'play'])
    doc.addEventListener(name, media, options)
  doc.addEventListener('volumechange', volumeChanged, options)
  doc.addEventListener('pointerdown', pointerDown, options)
  doc.addEventListener('pointerup', pointerUp, options)
  doc.addEventListener('pointercancel', pointerUp, options)
  doc.addEventListener('keydown', key, options)
  doc.addEventListener('click', clicked, options)
  view.addEventListener('pageshow', bind, options)
  view.addEventListener('load', bind, options)
  bind()
  return () => {
    stopped = true
    view.clearTimeout(timer)
    layout.disconnect()
    events.abort()
    style.remove()
  }
}
