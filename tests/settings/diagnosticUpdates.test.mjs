import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'

import { createDiagnosticUpdates } from '../../src/settings/diagnosticUpdates.ts'

test('Diagnostics coalesces background updates during panel and nested scrolling', (t) => {
  const browser = new Window()
  t.after(() => browser.close())
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const panel = browser.document.createElement('div')
  const viewport = browser.document.createElement('div')
  const list = browser.document.createElement('div')
  panel.append(viewport)
  viewport.append(list)
  const logs = [],
    observations = []
  const updates = createDiagnosticUpdates(
    panel,
    (value) => logs.push(value),
    (value) => observations.push(value),
  )
  updates.logs([1])
  viewport.dispatchEvent(new browser.Event('scroll'))
  updates.logs([2])
  updates.observations([1])
  t.mock.timers.tick(150)
  list.dispatchEvent(new browser.Event('scroll'))
  updates.logs([3])
  updates.observations([])
  t.mock.timers.tick(150)
  assert.deepEqual(logs, [[1]])
  assert.deepEqual(observations, [])
  t.mock.timers.tick(50)
  assert.deepEqual(logs, [[1], [3]])
  assert.deepEqual(observations, [[]])

  viewport.dispatchEvent(new browser.Event('scroll'))
  updates.logs([4])
  updates.dispose()
  t.mock.timers.tick(300)
  assert.deepEqual(logs, [[1], [3]])
})
