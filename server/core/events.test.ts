import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import { openDb } from './db'
import { createBus, eventsHandler } from './events'

const setup = () => {
  const bus = createBus(openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-ev-')), 'sg.db')))
  const app = new Hono().get('/api/events', eventsHandler(bus, () => null, 40))
  return { bus, app }
}
// Reads SSE frames until `n` events (frames with an id) have arrived.
async function read(res: Response, n: number) {
  const out: { id: string; event: string; data: string }[] = [], dec = new TextDecoder(), reader = res.body!.getReader()
  let buf = ''
  while (out.length < n) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value)
    const frames = buf.split('\n\n')
    buf = frames.pop()!
    for (const f of frames) {
      const m = Object.fromEntries(f.split('\n').filter((l) => /^\w+: /.test(l)).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(': ') + 2)]))
      if (m.id) out.push(m as (typeof out)[number])
    }
  }
  await reader.cancel()
  return out
}

test('a secret value in an event is stored as [secret:NAME], at any depth', () => {
  const bus = createBus(openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-ev-')), 'sg.db')), (s) => s.replaceAll('tok-abcdef', '[secret:T]'))
  const e = bus.emit('x', { a: 'got tok-abcdef', b: [{ c: 'tok-abcdef' }], n: 1 })
  assert.deepEqual(e.data, { a: 'got [secret:T]', b: [{ c: '[secret:T]' }], n: 1 })
  assert.deepEqual(bus.db.eventsAfter(0)[0].data, e.data)
})

test('reconnect with Last-Event-ID gets the missed events, then live ones, with no gap or duplicate', async () => {
  const { bus, app } = setup()
  for (let i = 1; i <= 5; i++) bus.emit('check.result', { i })
  const res = await app.request('/api/events', { headers: { 'Last-Event-ID': '2' } })
  setTimeout(() => { bus.emit('node.status', { n: 6 }); bus.emit('release', 'r:1') }, 20)
  const got = await read(res, 5)
  assert.deepEqual(got.map((e) => e.id), ['3', '4', '5', '6', '7'])
  assert.deepEqual(got.map((e) => e.event), ['check.result', 'check.result', 'check.result', 'node.status', 'release'])
  assert.deepEqual(JSON.parse(got[3].data), { n: 6 })
})

test('a fresh page gets the last minute without old releases, and a cursor to resume from; not the whole history', async () => {
  let now = Date.now() - 3_600_000
  const bus = createBus(openDb(':memory:', () => now)), app = new Hono().get('/api/events', eventsHandler(bus, () => 'r:9', 40))
  for (let i = 1; i <= 50; i++) bus.emit(i % 2 ? 'release' : 'check.result', { i })
  now = Date.now()
  bus.emit('release', 'r:9')
  bus.emit('check.result', { i: 52 })
  const got = await read(await app.request('/api/events'), 2)
  assert.deepEqual(got.map((e) => [e.id, e.event]), [['52', 'check.result'], ['52', 'ready']])
})

test('a returning page gets only the newest release it missed', async () => {
  const { bus, app } = setup()
  for (let i = 1; i <= 4; i++) bus.emit('release', `r:${i}`)
  bus.emit('check.result', {})
  const got = await read(await app.request('/api/events', { headers: { 'Last-Event-ID': '1' } }), 2)
  assert.deepEqual(got.map((e) => e.id), ['4', '5'])
})

test('a cursor from another database starts over like a fresh page', async () => {
  const bus = createBus(openDb(':memory:')), app = new Hono().get('/api/events', eventsHandler(bus, () => 'r:1', 40))
  bus.emit('check.result', { i: 1 })
  for (const id of ['900', 'x']) {
    const got = await read(await app.request('/api/events', { headers: { 'Last-Event-ID': id } }), 2)
    assert.deepEqual(got.map((e) => [e.id, e.event]), [['1', 'check.result'], ['1', 'ready']], id) // `ready` puts the browser's cursor right
  }
  const res = await app.request('/api/events', { headers: { 'Last-Event-ID': '900' } })
  setTimeout(() => bus.emit('node.status', {}), 20)
  assert.deepEqual((await read(res, 3)).at(-1), { id: '2', event: 'node.status', data: '{}' })
})

test('an idle stream sends keep-alives', async () => {
  const { app } = setup()
  const res = await app.request('/api/events')
  const r = res.body!.getReader()
  let text = ''
  while (!text.includes(': keep-alive')) text += new TextDecoder().decode((await r.read()).value)
  await r.cancel()
})

test('tell reaches open pages without an id, is not stored, not replayed, and `on` does not hear it', async () => {
  const { bus, app } = setup(), heard: string[] = []
  bus.on((e) => heard.push(e.type))
  bus.tell('check.same', { node: 'early' })
  const res = await app.request('/api/events'), reader = res.body!.getReader(), dec = new TextDecoder()
  setTimeout(() => { bus.tell('check.same', { node: 'a' }); bus.emit('x', 1) }, 20)
  let text = ''
  while (!text.includes('event: x')) text += dec.decode((await reader.read()).value)
  await reader.cancel()
  assert.match(text, /event: check\.same\ndata: \{"node":"a"\}\n\n/)
  assert.ok(!text.includes('early'))
  assert.deepEqual([heard, bus.db.eventsAfter(0).map((e) => e.type)], [['x'], ['x']])
})

test('old rows are moved away at the start, and when that fails the server goes on and knows how long ago it worked', () => {
  const { bus } = setup(), at = bus.pruned()!
  assert.ok(Date.now() - at < 5000)
  const db = { ...bus.db, prune: () => { throw new Error('disk full') } }
  assert.equal(createBus(db as never).pruned(), at)
})
