import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { loadJson } from './load'

const fast = { timeout: 20, waits: [1, 1] }
const reply = (status: number, body: unknown = {}) => () => Promise.resolve(new Response(JSON.stringify(body), { status }))
const hang = (_: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))
// Answers the calls in order, the last one again and again.
const stub = (...answers: ((url: string, init: RequestInit) => Promise<Response>)[]) => {
  let i = 0
  const m = mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => answers[Math.min(i++, answers.length - 1)](url, init))
  return { calls: () => i, restore: () => m.mock.restore() }
}
const signal = () => new AbortController().signal

test('a network error, a server error, broken JSON and a hung request are tried again', async () => {
  for (const bad of [() => Promise.reject(new TypeError('offline')), reply(502), () => Promise.resolve(new Response('<html>')), hang]) {
    const f = stub(bad, reply(200, { v: 1 }))
    assert.deepEqual([await loadJson('/x', signal(), fast), f.calls()], [{ v: 1 }, 2])
    f.restore()
  }
})

test('it gives up after the last retry, and at once on 401 and 403', async () => {
  for (const [status, calls] of [[500, 3], [401, 1], [403, 1]]) {
    const f = stub(reply(status))
    await assert.rejects(loadJson('/x', signal(), fast), { status })
    assert.equal(f.calls(), calls)
    f.restore()
  }
})

test('aborting stops the request and the retries', async () => {
  for (const [answer, limits] of [[hang, { timeout: 60_000, waits: [1] }], [reply(500), { timeout: 60_000, waits: [3000] }]] as const) {
    const f = stub(answer), c = new AbortController(), at = Date.now(), p = loadJson('/x', c.signal, limits as any)
    setTimeout(() => c.abort(), 5)
    await assert.rejects(p)
    assert.ok(Date.now() - at < 1000, 'the wait outlived the abort')
    assert.equal(f.calls(), 1)
    f.restore()
  }
})
