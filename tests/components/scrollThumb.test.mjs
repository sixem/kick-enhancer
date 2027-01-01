import assert from 'node:assert/strict'
import test from 'node:test'

import { trackScrollThumb } from '../../src/components/scrollThumb.ts'

function fixture(t, timeline) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'ScrollTimeline')
  Object.defineProperty(globalThis, 'ScrollTimeline', {
    configurable: true,
    value: timeline,
  })
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'ScrollTimeline', before)
    else Reflect.deleteProperty(globalThis, 'ScrollTimeline')
  })
  const animation = {
    cancel: t.mock.fn(),
    pause: t.mock.fn(),
    currentTime: null,
  }
  const thumb = { style: {}, animate: t.mock.fn(() => animation) }
  const viewport = {}
  const motion = trackScrollThumb(viewport, thumb, 150, 350)
  return { animation, motion, thumb, viewport }
}

test('links the thumb to the native scroll range without writing inline styles', (t) => {
  const { animation, motion, thumb, viewport } = fixture(
    t,
    class {
      constructor(options) {
        Object.assign(this, options)
      }
    },
  )
  motion.sync(0, 1000)
  motion.sync(500, 1000)
  motion.sync(1000, 1000)
  assert.equal(thumb.animate.mock.callCount(), 1)
  const [frames, options] = thumb.animate.mock.calls[0].arguments
  assert.equal(options.timeline.source, viewport)
  assert.equal(options.timeline.axis, 'y')
  assert.equal(frames[1].transform, 'translateY(350px)')
  assert.equal(animation.pause.mock.callCount(), 0)
  assert.equal(animation.currentTime, null)
  assert.deepEqual(thumb.style, {})
  motion.cancel()
  assert.equal(animation.cancel.mock.callCount(), 1)
})

test('without scroll timelines one paused animation follows scrolling, including overscroll and resizing', (t) => {
  const { animation, motion, thumb } = fixture(t, undefined)
  assert.equal(animation.pause.mock.callCount(), 1)
  assert.equal(thumb.animate.mock.calls[0].arguments[1].duration, 350)
  for (const [scroll, maximum, expected] of [
    [-20, 1000, 0],
    [500, 1000, 175],
    [500, 2000, 88],
    [2200, 2000, 350],
  ]) {
    motion.sync(scroll, maximum)
    assert.equal(animation.currentTime, expected)
  }
  assert.equal(thumb.animate.mock.callCount(), 1)
  assert.deepEqual(thumb.style, {})
  motion.cancel()
  assert.equal(animation.cancel.mock.callCount(), 1)
})

test('retains thumb positioning without Web Animations', () => {
  const thumb = { style: {} }
  const motion = trackScrollThumb({}, thumb, 50, 100)
  motion.sync(250, 1000)
  assert.equal(thumb.style.transform, 'translateY(25px)')
  motion.cancel()
})
