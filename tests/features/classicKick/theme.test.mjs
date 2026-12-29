import assert from 'node:assert/strict'
import test from 'node:test'

import { Window } from 'happy-dom'

import { applyClassicTheme } from '../../../src/features/classicKick/theme.ts'

test('classic mode suspends the redesign through navigation and restores it on exit', async () => {
  const window = new Window()
  const root = window.document.documentElement
  root.setAttribute('data-theme', 'next')
  const restore = applyClassicTheme(root)
  assert.ok(root.hasAttribute('data-ke-classic'))
  assert.equal(root.getAttribute('data-theme'), null)
  root.setAttribute('data-theme', 'next')
  await window.happyDOM.waitUntilComplete()
  assert.equal(root.getAttribute('data-theme'), null)
  restore()
  await window.happyDOM.waitUntilComplete()
  assert.equal(root.getAttribute('data-theme'), 'next')
  assert.equal(root.hasAttribute('data-ke-classic'), false)
  window.close()
})

test('leaves legacy pages and later site theme changes alone', () => {
  const window = new Window()
  const root = window.document.documentElement
  applyClassicTheme(root)()
  assert.equal(root.getAttribute('data-theme'), null)
  root.setAttribute('data-theme', 'next')
  const restore = applyClassicTheme(root)
  root.setAttribute('data-theme', 'other')
  restore()
  assert.equal(root.getAttribute('data-theme'), 'other')
  window.close()
})
