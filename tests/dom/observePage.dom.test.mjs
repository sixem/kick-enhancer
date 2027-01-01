import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { observePage } from '../../src/dom/observePage.ts'

test('one shared observer skips player, chat and extension churn, delivers targeted updates and disconnects', async (t) => {
  const w = new Window()
  t.after(() => w.close())
  const doc = w.document
  doc.body.innerHTML =
    '<header>title</header><main><div id="injected-channel-player"></div><aside id="channel-chatroom"><div id="chatroom-messages"></div></aside><div id="kick-enhancer-top-nav"></div><div id="kick-enhancer-download-center"></div></main>'
  let observers = 0,
    deliveries = 0
  function create(callback) {
    observers++
    return new w.MutationObserver((...args) => {
      deliveries++
      callback(...args)
    })
  }
  const a = [],
    b = []
  const stopA = observePage(
    doc.documentElement,
    { attributeFilter: ['href'] },
    (records) => a.push(...records),
    create,
  )
  const stopB = observePage(
    doc.documentElement,
    { attributeFilter: ['data-testid'], characterData: true },
    (records) => b.push(...records),
    create,
  )
  assert.equal(observers, 1)
  for (const node of doc.querySelectorAll('main div')) {
    for (let i = 0; i < 250; i++) {
      node.textContent = String(i)
      node.setAttribute('href', String(i))
    }
  }
  await w.happyDOM.waitUntilComplete()
  assert.equal(deliveries, 0)
  const header = doc.querySelector('header')
  header.setAttribute('href', '/')
  header.setAttribute('data-testid', 'foo')
  header.firstChild.data = 'changed'
  await w.happyDOM.waitUntilComplete()
  assert.equal(a.length, 1)
  assert.equal(b.length, 2)
  stopA()
  header.append('changed')
  await w.happyDOM.waitUntilComplete()
  assert.equal(a.length, 1)
  assert.equal(b.length, 3)
  stopB()
  header.append('stopped')
  await w.happyDOM.waitUntilComplete()
  assert.equal(b.length, 3)
})
