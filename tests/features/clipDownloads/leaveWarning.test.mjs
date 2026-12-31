import assert from 'node:assert/strict'
import test from 'node:test'
import { watchDownloadExit } from '../../../src/features/clipDownloads/manager/leaveWarning.ts'

test('warns only while a transfer is at risk and detaches on cleanup', () => {
  let jobs = []
  let update
  const manager = {
    getSnapshot: () => ({ jobs }),
    subscribe(listener) {
      update = listener
      return () => {
        update = undefined
      }
    },
  }
  const listeners = new Set()
  const target = {
    addEventListener(type, listener) {
      assert.equal(type, 'beforeunload')
      assert.equal(listeners.size, 0)
      listeners.add(listener)
    },
    removeEventListener(type, listener) {
      assert.equal(type, 'beforeunload')
      assert.ok(listeners.delete(listener))
    },
  }
  const stop = watchDownloadExit(manager, target)
  function check(next, expected) {
    jobs = next
    update()
    assert.equal(listeners.size, Number(expected))
    const event = {
      preventDefault() {
        this.defaultPrevented = true
      },
    }
    for (const listener of listeners) listener(event)
    assert.equal(!!event.defaultPrevented, expected)
    assert.equal(!!event.returnValue, expected)
  }
  check(
    ['inspecting', 'ready', 'choosing'].map((status) => ({ status })),
    false,
  )
  check([{ status: 'active' }], true)
  check([{ status: 'active', paused: true }, { status: 'queued' }], true)
  check([{ status: 'queued' }], true)
  check([{ status: 'active', phase: 'finalizing' }], true)
  check(
    ['completed', 'cancelled', 'failed', 'ready'].map((status) => ({ status })),
    false,
  )
  check([{ status: 'active' }], true)
  stop()
  assert.equal(listeners.size, 0)
  assert.equal(update, undefined)
})
