export type Dispose = () => void

export function composeDisposers(...disposers: readonly Dispose[]): Dispose {
  let disposed = false

  return () => {
    if (disposed) {
      return
    }

    disposed = true

    // Mirror startup order so later-started features are disposed first.
    for (let index = disposers.length - 1; index >= 0; index -= 1) {
      disposers[index]?.()
    }
  }
}

// Restarting a feature retires its previous cleanup handle.
export function singleInstance<Args extends unknown[]>(
  start: (...args: Args) => Dispose,
) {
  let active: Dispose | undefined
  return (...args: Args): Dispose => {
    active?.()
    const dispose = start(...args)
    const stop = () => {
      if (active !== stop) return
      active = undefined
      dispose()
    }
    active = stop
    return stop
  }
}
