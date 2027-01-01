import assert from 'node:assert/strict'
import test from 'node:test'

import { composeDisposers, singleInstance } from '../src/lifecycle.ts'

test('composes feature cleanup in reverse order and disposes once', () => {
  const calls = []
  const dispose = composeDisposers(
    () => calls.push('first'),
    () => calls.push('second'),
    () => calls.push('third'),
  )

  dispose()
  dispose()

  assert.deepEqual(calls, ['third', 'second', 'first'])
})

test('restarting a feature disposes it once and retires its cleanup handle', () => {
  const events = []
  const start = singleInstance((id) => {
    events.push(`start ${id}`)
    return () => events.push(`stop ${id}`)
  })
  const first = start(1)
  const second = start(2)
  first()
  assert.deepEqual(events, ['start 1', 'stop 1', 'start 2'])
  second()
  second()
  assert.deepEqual(events, ['start 1', 'stop 1', 'start 2', 'stop 2'])
})
