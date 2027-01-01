import test from 'node:test'
import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
import { DEFAULT_SETTINGS } from '../../src/settings/settingsFormat.ts'
import {
  compileFilters,
  watchRows,
} from '../../src/features/chatFilters/rules.ts'

test('literal matching respects boundaries, mute priority, mentions and usernames', () => {
  const defaults = DEFAULT_SETTINGS.chat
  assert.equal(compileFilters(defaults), undefined)
  const chat = {
    ...defaults,
    highlightWords: 'a+b, test',
    muteWords: 'spam',
    mentionName: '@me',
    wholeWords: true,
  }
  const match = compileFilters(chat)
  assert.equal(match('TEST', ''), 'highlight')
  assert.equal(match('a+b', ''), 'highlight')
  assert.equal(match('aaab', ''), undefined)
  assert.equal(match('testé', ''), undefined)
  assert.equal(match('hey @Me! test', ''), 'mention')
  assert.equal(match('hey @me2', ''), undefined)
  assert.equal(match('spam @me', ''), 'mute')
  assert.equal(match('hi', 'spam'), undefined)
  assert.equal(
    compileFilters({ ...chat, matchAuthors: true })('hi', 'spam'),
    'mute',
  )
  assert.equal(
    compileFilters({ ...chat, matchCase: true })('TEST', ''),
    undefined,
  )
})
test('recycled rows lose stale effects and cleanup leaves native text intact', async (t) => {
  const w = new Window()
  t.after(() => w.close())
  const root = w.document.body
  root.innerHTML =
    '<div data-index="0"><span class="font-normal">hello</span></div>'
  const row = root.firstElementChild
  const stop = watchRows(
    root,
    compileFilters({
      ...DEFAULT_SETTINGS.chat,
      highlightWords: 'hello',
      muteWords: 'spam',
    }),
  )
  assert.equal(row.dataset.keChatFilter, 'highlight')
  row.firstElementChild.textContent = 'spam'
  await w.happyDOM.waitUntilComplete()
  assert.equal(row.dataset.keChatFilter, 'mute')
  row.removeAttribute('data-index')
  await w.happyDOM.waitUntilComplete()
  assert.equal(row.dataset.keChatFilter, undefined)
  row.dataset.index = '1'
  row.firstElementChild.textContent = 'normal'
  await w.happyDOM.waitUntilComplete()
  assert.equal(row.dataset.keChatFilter, undefined)
  stop()
  assert.equal(row.textContent, 'normal')
})
