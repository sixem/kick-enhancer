import { GM } from '$'
import { watchCards } from './cards'
import { whilePageActive } from '../../dom/pageActivity'
import { observeSetting } from '../../settings/settings'
import type { Dispose } from '../../lifecycle'
import {
  canResume,
  HISTORY_LIMIT,
  readHistory,
  trackPlayback,
  type Position,
} from './history'

import { createLogger } from '../../logging/logger'

const log = createLogger('vod-history')
function reportError() {
  log.warn('Could not access local VOD history')
}
const key = 'vodHistory'
const read = async () => readHistory(await GM.getValue(key, '[]'))

export function startVodHistory() {
  let dispose: Dispose | undefined
  let chain = Promise.resolve()
  function write(position?: Position) {
    const commit = async () => {
      if (!position) return GM.setValue(key, '[]')
      const entries = await read()
      // An older write may have waited behind a newer position from another tab.
      if (
        entries.some(
          (p) => p.id === position.id && p.updated > position.updated,
        )
      )
        return
      const other = entries.filter((p) => p.id !== position.id)
      if (canResume(position.time, position.duration)) other.unshift(position)
      await GM.setValue(key, JSON.stringify(other.slice(0, HISTORY_LIMIT)))
    }
    chain = chain
      .then(() =>
        navigator.locks
          ? navigator.locks.request('kick-enhancer:history', commit)
          : commit(),
      )
      .catch(reportError)
  }
  const stop = observeSetting(
    (s) => s.ui.resumeVods,
    (enabled) => {
      const wasEnabled = !!dispose
      dispose?.()
      dispose = undefined
      if (!enabled) {
        if (wasEnabled) write()
        return
      }
      let stopped = false
      let playback: Dispose | undefined
      let cards: Dispose | undefined
      const entries = new Map<string, Position>()
      let refresh = () => {}
      const init = async () => {
        await chain
        for (const entry of await read()) entries.set(entry.id, entry)
        if (stopped) return
        playback = trackPlayback(
          document,
          (id) => entries.get(id),
          (position) => {
            entries.delete(position.id)
            if (canResume(position.time, position.duration))
              entries.set(position.id, position)
            if (entries.size > HISTORY_LIMIT) {
              const oldest = [...entries.values()].reduce((a, b) =>
                a.updated < b.updated ? a : b,
              )
              entries.delete(oldest.id)
            }
            write(position)
            refresh()
          },
        )
        cards = whilePageActive(() => {
          const view = watchCards(entries)
          refresh = view.refresh
          return () => {
            refresh = () => {}
            view.disconnect()
          }
        })
        window.addEventListener('focus', reload)
      }
      function reload() {
        const pending = chain
        void pending
          .then(read)
          .then((values) => {
            if (stopped || chain !== pending) return
            entries.clear()
            for (const entry of values) entries.set(entry.id, entry)
            refresh()
          })
          .catch(reportError)
      }
      void init().catch(reportError)
      dispose = () => {
        stopped = true
        window.removeEventListener('focus', reload)
        playback?.()
        cards?.()
        document
          .querySelectorAll('.ke-vod-progress')
          .forEach((el) => el.remove())
      }
    },
  )
  return () => {
    stop()
    dispose?.()
  }
}
