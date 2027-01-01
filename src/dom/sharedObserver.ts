import type { Dispose } from '../lifecycle.ts'
import type { ObserverFactory } from './observeOutsideSubtrees.ts'

export type MutationListener = (records: readonly MutationRecord[]) => void
type Listener = {
  notify: MutationListener
  accepts?: (record: MutationRecord) => boolean
}

// All subscribers need child list changes. Only filter mixed batches.
export function sharedObserver<Root extends Node>(
  start: (
    root: Root,
    notify: MutationListener,
    createObserver?: ObserverFactory,
  ) => Dispose,
) {
  const roots = new WeakMap<Root, { listeners: Set<Listener>; stop: Dispose }>()
  return (root: Root, listener: Listener, createObserver?: ObserverFactory) => {
    let group = roots.get(root)
    if (!group) {
      const listeners = new Set<Listener>()
      const stop = start(
        root,
        (records) => {
          const onlyChildren = records.every(
            (record) => record.type === 'childList',
          )
          for (const { notify, accepts } of listeners) {
            try {
              const selected =
                onlyChildren || !accepts ? records : records.filter(accepts)
              if (selected.length) notify(selected)
            } catch (error) {
              globalThis.reportError?.(error)
            }
          }
        },
        createObserver,
      )
      group = { listeners, stop }
      roots.set(root, group)
    }
    group.listeners.add(listener)
    return () => {
      if (!group.listeners.delete(listener) || group.listeners.size) return
      group.stop()
      roots.delete(root)
    }
  }
}
