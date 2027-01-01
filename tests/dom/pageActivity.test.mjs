import assert from 'node:assert/strict'
import test from 'node:test'
import {
  trackPageActivity,
  whilePageActive,
} from '../../src/dom/pageActivity.ts'

function setup(t, hidden) {
  const doc = new EventTarget()
  doc.hidden = hidden
  let setEnabled
  const stop = trackPageActivity(doc, (listener) => {
    setEnabled = listener
    listener(true)
    return () => {
      setEnabled = undefined
    }
  })
  t.after(stop)
  return {
    setEnabled,
    hide(value) {
      doc.hidden = value
      doc.dispatchEvent(new Event('visibilitychange'))
    },
  }
}

test('starts hidden, resumes once, and disposes without restarting hidden work', (t) => {
  const { hide } = setup(t, true)
  const events = []
  const stop = whilePageActive(() => {
    events.push('start')
    return () => events.push('stop')
  })
  assert.deepEqual(events, [])
  hide(false)
  hide(false)
  hide(true)
  hide(true)
  hide(false)
  hide(true)
  stop()
  hide(false)
  assert.deepEqual(events, ['start', 'stop', 'start', 'stop'])
})

test('preference changes apply immediately and subscriptions stop independently', (t) => {
  const { hide, setEnabled } = setup(t, false)
  let active = 0
  function start() {
    active++
    return () => {
      active--
    }
  }
  const first = whilePageActive(start)
  const second = whilePageActive(start)
  assert.equal(active, 2)
  hide(true)
  assert.equal(active, 0)
  setEnabled(false)
  assert.equal(active, 2)
  first()
  first()
  assert.equal(active, 1)
  setEnabled(true)
  assert.equal(active, 0)
  hide(false)
  assert.equal(active, 1)
  second()
  assert.equal(active, 0)
})
