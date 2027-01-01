import { render } from 'preact'
import { observePage } from '../../dom/observePage'
import { whilePageActive } from '../../dom/pageActivity'
import { observeSetting, updateSettings } from '../../settings/settings'
import type { Dispose } from '../../lifecycle'
import { channelName, MAX_CHANNELS, selectedChannels } from './model'
import { clearAlertState, monitor } from './monitor'

export function changeChannel(slug: string, add: boolean) {
  const name = channelName(slug)
  if (!name) return
  return updateSettings((settings) => {
    const channels = new Set(selectedChannels(settings.ui.alertChannels))
    if (add) {
      if (channels.size >= MAX_CHANNELS) return settings
      channels.add(name)
    } else channels.delete(name)
    return {
      ...settings,
      ui: { ...settings.ui, alertChannels: [...channels].join(',') },
    }
  })
}

const heading = '#channel-content [data-testid="channel-username"]'
function mountBells(channels: string[]) {
  const buttons = new Set<HTMLButtonElement>()
  function bind() {
    for (const button of buttons) {
      if (!button.isConnected || !button.parentElement?.matches(heading)) {
        button.remove()
        buttons.delete(button)
      }
    }
    for (const host of document.querySelectorAll<HTMLElement>(heading)) {
      const slug = channelName(
        host.querySelector('button:not([data-ke-live-alert]),a')?.textContent ??
          host.textContent ??
          '',
      )
      const old = host.querySelector<HTMLButtonElement>('[data-ke-live-alert]')
      if (!slug || host.closest('button,a')) {
        old?.remove()
        continue
      }
      if (old?.dataset.keLiveAlert === slug) continue
      old?.remove()
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.keLiveAlert = slug
      const selected = channels.includes(slug)
      button.disabled = !selected && channels.length >= MAX_CHANNELS
      const label = button.disabled
        ? 'K+ alert limit reached'
        : `K+ · ${selected ? 'Stop' : 'Enable'} live alerts for ${slug}`
      button.setAttribute('aria-label', label)
      button.setAttribute('aria-pressed', String(selected))
      button.style.cssText = `display:inline-flex;vertical-align:middle;align-items:center;justify-content:center;width:24px;height:24px;cursor:pointer;color:${selected ? '#53fc18' : '#9fa6ad'}`
      button.onclick = (event) => {
        event.stopPropagation()
        if (event.isTrusted) void changeChannel(slug, !selected)
      }
      render(
        <svg
          aria-hidden="true"
          width="17"
          height="17"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          fill={selected ? 'currentColor' : 'none'}
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" />
        </svg>,
        button,
      )
      host.append(button)
      buttons.add(button)
    }
  }
  bind()
  const stop = observePage(
    document.documentElement,
    { attributeFilter: ['data-testid'], characterData: true },
    (records) => {
      for (const r of records) {
        const target =
          r.target.nodeType === 1
            ? (r.target as Element)
            : r.target.parentElement
        if (
          target?.closest(heading) ||
          (r.type === 'attributes' &&
            target?.querySelector(':scope > [data-ke-live-alert]'))
        )
          return bind()
        for (const node of r.addedNodes) {
          if (node.nodeType !== 1) continue
          const el = node as Element
          if (
            el.matches(heading) ||
            (el.childElementCount && el.querySelector(heading))
          )
            return bind()
        }
      }
    },
  )
  return () => {
    stop()
    for (const button of buttons) button.remove()
  }
}

export function startLiveAlerts() {
  let dispose: Dispose | undefined
  const stop = observeSetting(
    ({ ui }) => (ui.liveAlerts ? ui.alertChannels : null),
    (value) => {
      if (dispose && !value) clearAlertState()
      dispose?.()
      dispose = undefined
      if (value === null) return
      const channels = selectedChannels(value)
      const stopBells = whilePageActive(() => mountBells(channels))
      const stopMonitor = channels.length ? monitor(channels) : undefined
      dispose = () => {
        stopBells()
        stopMonitor?.()
      }
    },
  )
  return () => {
    stop()
    dispose?.()
  }
}
