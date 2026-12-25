import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

// public/sw.js runs here against a cache in memory and a server made of a path -> answer table.
const source = readFileSync(path.join(import.meta.dirname, '../public/sw.js'), 'utf8'), ORIGIN = 'https://sg.example'
type Answer = string | { status?: number; body?: string; redirected?: boolean; after?: Promise<void> }
type Handler = (e: Record<string, unknown>) => void

function worker(server: Record<string, Answer>, saved: Record<string, string> = {}) {
  const store = new Map(Object.entries(saved).map(([p, body]) => [ORIGIN + p, new Response(body)]))
  const abs = (key: string | { url: string }) => new URL(typeof key === 'string' ? key : key.url, ORIGIN).href
  const cache = {
    match: async (key: string) => store.get(abs(key))?.clone(),
    put: async (key: string, res: Response) => void store.set(abs(key), new Response(await res.text(), res)),
    keys: async () => [...store.keys()].map((url) => ({ url })),
    delete: async (key: { url: string }) => store.delete(abs(key)),
  }
  const net = { offline: false, broken: false }
  const fetch = async (r: string | { url: string }) => {
    const p = new URL(abs(r)).pathname
    if (net.offline) throw new TypeError('offline')
    const a = server[p] ?? { status: 404 }, { status = 200, body = '', redirected = false, after } = typeof a === 'string' ? { body: a } : a
    await after
    return Object.defineProperty(new Response(body, { status }), 'redirected', { value: redirected })
  }
  const on: Record<string, Handler> = {}
  const self = { addEventListener: (t: string, f: Handler) => { on[t] = f }, skipWaiting() {}, clients: { claim: async () => {} } }
  new Function('self', 'caches', 'fetch', 'location', 'setTimeout', source)(self, { open: async () => { if (net.broken) throw new Error('storage'); return cache } }, fetch, { origin: ORIGIN }, (f: () => void, ms: number) => setTimeout(f, ms / 100)) // the 2 s limit is 20 ms here
  // Runs one event to the end, everything it put in waitUntil included. `answer` settles first.
  const fire = (type: string, request?: Record<string, unknown>, more = {}) => {
    const waits: Promise<unknown>[] = []
    let answer: Promise<Response> | undefined
    on[type]({ request, ...more, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => { answer = p } })
    const done = (async () => { await answer?.catch(() => {}); for (let i = 0; i < waits.length; i++) await waits[i] })()
    return { answer, done }
  }
  const get = async (p: string, o: Record<string, unknown> = {}) => { const { answer, done } = fire('fetch', { url: ORIGIN + p, method: 'GET', mode: 'cors', ...o }); const res = await answer; await done; return res }
  return { server, net, fire, get, open: (p: string) => get(p, { mode: 'navigate' }), paths: () => [...store.keys()].map((u) => u.slice(ORIGIN.length)).sort(), body: (p: string) => cache.match(p).then((r) => r?.text()) }
}
const page = (v: string) => `<script src="/assets/index-${v}.js"></script><link href="/assets/index-${v}.css">`
const app = (v: string) => ({ '/': page(v), [`/assets/index-${v}.js`]: `js ${v}`, [`/assets/index-${v}.css`]: `css ${v}` })
const release = (v: string, complete = true) => JSON.stringify({ id: v, rev: 1, complete, world: `world-${v}.json`, config: `config-${v}.json`, previews: { light: `preview-${v}.webp` }, textures: { light: ['paper.webp'], night: [] }, tiles: { names: { light: [[`tile-${v}.webp`, 'tile-same.webp', null]], night: [[]] } } })
const map = (v: string, complete = true) => ({ '/api/release': release(v, complete), ...Object.fromEntries([`world-${v}.json`, `config-${v}.json`, `preview-${v}.webp`, `tile-${v}.webp`, 'tile-same.webp', 'paper.webp'].map((f) => [`/a/${f}`, f])) })

test('one visit saves the page with its files, and any app address opens it offline', async () => {
  const w = worker(app('1'))
  await w.fire('install').done
  assert.deepEqual(w.paths(), ['/', '/assets/index-1.css', '/assets/index-1.js'])
  w.net.offline = true
  for (const p of ['/', '/settings', '/?select=a']) assert.equal(await (await w.open(p))!.text(), page('1'), p)
  assert.equal(await (await w.get('/assets/index-1.js'))!.text(), 'js 1')
})

test('a sign-in page, a redirect and an error are passed on but never saved over the app', async () => {
  const w = worker(app('1'))
  await w.open('/')
  for (const a of [{ body: '<form action=/login>' }, { body: page('2'), redirected: true }, { status: 401, body: '401' }, { status: 302 }]) {
    w.server['/'] = a
    assert.equal(await (await w.open('/'))!.text(), a.body ?? '')
    assert.equal(await w.body('/'), page('1'))
  }
  for (const p of ['/login', '/logout', '/api/settings', '/schema.json']) assert.equal(await w.open(p), undefined, p) // left to the browser
  w.server['/a/x.webp'] = { redirected: true, body: 'sign in' }
  w.server['/api/status'] = { status: 401, body: '{}' }
  await w.get('/a/x.webp')
  assert.equal((await w.get('/api/status'))!.status, 401)
  assert.deepEqual(w.paths(), ['/', '/assets/index-1.css', '/assets/index-1.js'])
})

test('a new version replaces the page only with all its files, keeps the last version for a page still loading, then drops it', async () => {
  const w = worker(app('1'))
  await w.open('/')
  Object.assign(w.server, app('2'), { '/assets/index-2.css': { status: 502 } })
  await w.open('/')
  assert.equal(await w.body('/'), page('1'))
  Object.assign(w.server, app('2'))
  delete w.server['/assets/index-1.js'] // the server has only the new build
  await w.open('/')
  assert.equal(await w.body('/'), page('2'))
  assert.equal(await (await w.get('/assets/index-1.js'))!.text(), 'js 1')
  await w.open('/')
  assert.deepEqual(w.paths(), ['/', '/assets/index-2.css', '/assets/index-2.js'])
})

test('a new map drops what only the old one used', async () => {
  const w = worker(map('1'))
  for (const p of Object.keys(map('1'))) await w.get(p)
  Object.assign(w.server, map('2'))
  await w.get('/api/release')
  assert.deepEqual(w.paths(), ['/a/config-2.json', '/a/paper.webp', '/a/preview-2.webp', '/a/tile-same.webp', '/a/world-2.json', '/api/release'])
  assert.equal(await w.body('/api/release'), release('2'))
})

test('the saved map stays whole when the new one is cut short or still rendering', async () => {
  const w = worker(map('1'))
  for (const p of Object.keys(map('1'))) await w.get(p)
  const before = w.paths()
  Object.assign(w.server, map('2'), { '/a/world-2.json': { status: 502 } })
  await w.get('/api/release')
  assert.equal(await w.body('/api/release'), release('1'))
  assert.ok(before.every((p) => w.paths().includes(p)))
  Object.assign(w.server, map('2', false))
  await w.get('/api/release')
  assert.equal(await w.body('/api/release'), release('1'))
  assert.ok(before.every((p) => w.paths().includes(p)))
  Object.assign(w.server, map('2'))
  await w.get('/api/release')
  assert.equal(await w.body('/api/release'), release('2'))
  assert.ok(!w.paths().includes('/a/world-1.json'))
})

test('statuses: the server answers unmarked; offline, behind a dead proxy or too slow, the saved ones say when they were saved; no-store never gets them', async () => {
  const w = worker({ '/api/status': '{"n":1}' }), t = Date.now()
  assert.equal((await w.get('/api/status'))!.headers.get('X-Saved-At'), null)
  const old = async () => { const r = (await w.get('/api/status'))!; assert.equal(await r.text(), '{"n":1}'); assert.ok(Number(r.headers.get('X-Saved-At')) >= t) }
  w.server['/api/status'] = { status: 502 }
  await old()
  w.net.offline = true
  await old()
  await assert.rejects(w.get('/api/status', { cache: 'no-store' }))
  w.net.offline = false
  let answer!: () => void
  w.server['/api/status'] = { body: '{"n":2}', after: new Promise((r) => { answer = r }) }
  const slow = w.fire('fetch', { url: `${ORIGIN}/api/status`, method: 'GET', mode: 'cors' })
  assert.equal(await (await slow.answer)!.text(), '{"n":1}')
  answer()
  await slow.done
  assert.equal(await w.body('/api/status'), '{"n":2}') // the late answer is saved
})

test('nothing saved and no network is a network error; the event stream, posts and other sites are left alone', async () => {
  const w = worker({})
  w.net.offline = true
  assert.equal((await w.get('/api/release'))!.type, 'error')
  assert.equal(await w.get('/api/events'), undefined)
  assert.equal(await w.get('/api/refresh', { method: 'POST' }), undefined)
  assert.equal(await w.get('', { url: 'https://fonts.example/a/x' }), undefined)
})

test('upgrade from the first worker: its map stays, the extra pages it saved go', async () => {
  const w = worker({}, { ...app('1'), ...map('1'), '/login': 'sign in', '/settings': page('0'), '/?select=a': page('0') } as Record<string, string>)
  w.net.offline = true
  await w.fire('install').done
  await w.fire('activate').done
  assert.deepEqual(w.paths(), [...Object.keys(app('1')), ...Object.keys(map('1'))].sort())
  assert.equal(await (await w.open('/settings'))!.text(), page('1'))
  assert.equal(await (await w.get('/api/release'))!.text(), release('1'))
})

test('saves land in the order the answers came, however long their files take', async () => {
  const w = worker({ ...map('1'), ...map('2') })
  let world!: () => void
  w.server['/a/world-1.json'] = { body: 'w', after: new Promise((r) => { world = r }) }
  w.server['/api/release'] = release('1')
  const first = w.fire('fetch', { url: `${ORIGIN}/api/release`, method: 'GET', mode: 'cors' })
  await first.answer
  w.server['/api/release'] = release('2')
  const second = w.fire('fetch', { url: `${ORIGIN}/api/release`, method: 'GET', mode: 'cors' })
  await second.answer
  await new Promise((r) => setTimeout(r, 10))
  world()
  await Promise.all([first.done, second.done])
  assert.equal(await w.body('/api/release'), release('2'))
  assert.ok(!w.paths().includes('/a/world-1.json'))
})

test('broken storage: the network still answers, also when it is slower than the limit', async () => {
  const w = worker({ ...app('1'), '/api/status': { body: '{}', after: new Promise((r) => setTimeout(r, 60)) } })
  w.net.broken = true
  assert.equal(await (await w.open('/'))!.text(), page('1'))
  assert.equal(await (await w.get('/assets/index-1.js'))!.text(), 'js 1')
  assert.equal(await (await w.get('/api/status'))!.text(), '{}')
  w.net.offline = true
  assert.equal((await w.open('/'))!.type, 'error')
})

test('the app asks for the page before it loads itself again: the answer comes when it is saved, from the network only', async () => {
  const w = worker(app('1'))
  await w.open('/')
  Object.assign(w.server, app('2'))
  assert.equal(await (await w.get('/', { cache: 'no-store' }))!.text(), page('2'))
  assert.equal(await w.body('/'), page('2'))
  assert.equal(await w.body('/assets/index-2.js'), 'js 2')
  w.server['/'] = { body: '<form action=/login>' }
  await w.get('/', { cache: 'no-store' })
  assert.equal(await w.body('/'), page('2'))
  w.net.offline = true
  await assert.rejects(w.get('/', { cache: 'no-store' }))
  assert.equal(await (await w.open('/settings'))!.text(), page('2'))
})

const late = (body: string) => ({ body, after: new Promise<void>((r) => setTimeout(r, 60)) }) // three times what the worker waits
test('a slow page: opening and reloading show the saved one; the app’s own load gets it at once, but only when it is the one it wants', async () => {
  const w = worker(app('1')), reload = { mode: 'navigate', cache: 'no-cache' }
  await w.open('/')
  Object.assign(w.server, app('2'), { '/': late(page('2')) })
  assert.equal(await (await w.get('/', reload))!.text(), page('1'))
  assert.equal(await w.body('/'), page('2')) // it came in later
  const timed = async (has: string) => {
    w.server['/'] = late(page('2'))
    await w.fire('message', undefined, { data: { type: 'load', has }, ports: [] }).done
    const at = performance.now(), { answer, done } = w.fire('fetch', { url: ORIGIN + '/', method: 'GET', ...reload })
    assert.equal(await (await answer)!.text(), page('2'))
    const ms = performance.now() - at
    await done
    return ms
  }
  assert.ok(await timed('/assets/index-2.js') < 15)
  assert.ok(await timed('/assets/index-3.js') >= 15)
})

test('after a page that got no answer in time, the map and the statuses come from the copy without another wait, until something answers', async () => {
  const w = worker({ ...app('1'), '/api/status': '{"n":1}' })
  await w.open('/'); await w.get('/api/status')
  let never!: () => void
  const hang = { body: '{"n":2}', after: new Promise<void>((r) => { never = r }) }
  w.server['/'] = { ...hang, body: page('1') }; w.server['/api/status'] = hang
  const ask = async (p: string, o = {}) => { const at = performance.now(); const text = await (await w.fire('fetch', { url: ORIGIN + p, method: 'GET', mode: 'cors', ...o }).answer)!.text(); return [text, performance.now() - at < 15] }
  assert.deepEqual(await ask('/api/status'), ['{"n":1}', false])
  assert.deepEqual(await ask('/', { mode: 'navigate' }), [page('1'), false])
  assert.deepEqual(await ask('/api/status'), ['{"n":1}', true])
  never()
  await new Promise((r) => setTimeout(r, 5))
  w.server['/api/status'] = { body: '{"n":3}', after: new Promise<void>((r) => setTimeout(r, 8)) }
  assert.equal((await ask('/api/status'))[0], '{"n":3}') // the line is back, so the server's word is waited for
})
