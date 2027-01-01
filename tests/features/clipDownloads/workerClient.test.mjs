import assert from 'node:assert/strict'
import test from 'node:test'
import { TransmuxWorkerClient } from '../../../src/features/clipDownloads/media/workerClient.ts'

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const controller = new AbortController()
  const worker = { postMessage: t.mock.fn(), terminate: t.mock.fn() }
  const client = new TransmuxWorkerClient(worker, controller.signal)
  const reply = (data) => worker.onmessage({ data })
  return { controller, worker, client, reply }
}

test('cancelling in-flight conversion immediately rejects a pending push and releases the worker once', async (t) => {
  const { controller, worker, client } = setup(t)
  const pending = client.push(Uint8Array.of(1))
  controller.abort()
  assert.equal(worker.terminate.mock.callCount(), 1)
  await assert.rejects(pending, { code: 'cancelled' })
  client.terminate()
  t.mock.timers.tick(60_000)
  assert.equal(worker.terminate.mock.callCount(), 1)
})

test('times out only outstanding worker requests, including a stalled final flush', async (t) => {
  const { client, reply, worker } = setup(t)
  const pushed = client.push(Uint8Array.of(1))
  reply({ type: 'pushed', requestId: 1 })
  await pushed
  t.mock.timers.tick(90_000)
  assert.equal(worker.terminate.mock.callCount(), 0)
  const pending = client.flush()
  t.mock.timers.tick(60_000)
  await assert.rejects(pending, /timed out/)
  assert.equal(worker.terminate.mock.callCount(), 1)
  await assert.rejects(client.flush(), /timed out/)
  assert.equal(worker.postMessage.mock.callCount(), 2)
})

test('handles message transfer failures and malformed conversion results without writing empty data', async (t) => {
  for (const scenario of ['send', 'receive', 'empty', 'mismatch', 'error']) {
    await t.test(scenario, async (sub) => {
      const { client, worker, reply } = setup(sub)
      if (scenario === 'send')
        worker.postMessage = () => {
          throw new Error('clone failed')
        }
      const pending = client.flush()
      if (scenario === 'receive') worker.onmessageerror()
      if (scenario === 'empty')
        reply({ type: 'fragment', requestId: 1, data: new ArrayBuffer(0) })
      if (scenario === 'mismatch')
        reply({ type: 'fragment', requestId: 2, data: new ArrayBuffer(1) })
      if (scenario === 'error') reply({ type: 'error', requestId: 1 })
      await assert.rejects(pending, { code: 'transmuxing' })
      client.terminate()
      assert.equal(worker.terminate.mock.callCount(), 1)
    })
  }
})
