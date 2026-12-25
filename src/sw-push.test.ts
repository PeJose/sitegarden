import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

// The notification half of public/sw.js, with the browser around it faked.
const source = readFileSync(path.join(import.meta.dirname, '../public/sw.js'), 'utf8')
interface Page { url: string; focused?: boolean; visibilityState?: string; broken?: boolean }
function worker(o: { pages?: Page[]; answer?: object; refuse?: boolean } = {}) {
  const on: Record<string, (e: any) => void> = {}, shown: { title: string; tag?: string; close(): void; [k: string]: unknown }[] = [], log: string[] = [], posts: any[] = []
  const pages = (o.pages ?? []).map((p, i) => ({ visibilityState: 'hidden', focused: false, ...p, postMessage: (m: unknown) => log.push(`message ${i} ${JSON.stringify(m)}`), focus: async () => { if (p.broken) throw new Error('gone'); log.push(`focus ${i}`) } }))
  const subscription = (endpoint: string) => ({ toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { log.push('unsubscribe') } })
  const self = {
    addEventListener: (t: string, f: (e: any) => void) => { on[t] = f }, skipWaiting() {},
    clients: { claim: async () => {}, matchAll: async () => pages, openWindow: async (u: string) => { log.push(`open ${u}`) } },
    registration: {
      showNotification: async (title: string, opts: { tag?: string; renotify?: boolean }) => {
        if (o.refuse && opts.tag) throw new TypeError('no')
        if (opts.renotify && !opts.tag) throw new TypeError('renotify needs a tag') // as browsers do
        const n = { title, ...opts, close: () => { shown.splice(shown.indexOf(n), 1) } }, old = shown.findIndex((x) => x.tag && x.tag === opts.tag)
        if (old >= 0) shown[old] = n; else shown.push(n)
      },
      getNotifications: async () => { if (o.refuse) throw new Error('no'); return [...shown] },
      pushManager: { getSubscription: async () => null, subscribe: async (s: { applicationServerKey: string }) => { log.push(`subscribe ${s.applicationServerKey}`); return subscription('https://p.example/new') } },
    },
  }
  const fetch = async (_: string, init?: { body: string }) => { if (init) posts.push(JSON.parse(init.body)); return Response.json(init ? o.answer ?? { id: 1 } : { key: 'KEY', devices: [] }) }
  new Function('self', 'caches', 'fetch', 'location', source)(self, {}, fetch, { origin: 'https://sg.example' })
  const fire = async (type: string, e: object) => { const waits: Promise<unknown>[] = []; on[type]({ ...e, waitUntil: (p: Promise<unknown>) => waits.push(p) }); await Promise.all(waits) }
  return { shown, log, posts, subscription, fire, push: (m: unknown) => fire('push', { data: m === undefined ? null : { json: () => typeof m === 'string' ? JSON.parse(m) : m } }), tap: (node?: string) => fire('notificationclick', { notification: { close: () => log.push('close'), data: { node } } }) }
}

test('a push shows a notification with its icon, badge and node; recovery takes the place of down, with a sound', async () => {
  const w = worker()
  await w.push({ title: 'a is down', body: 'fernhill · timeout', tag: 'node:a', node: 'a', at: 1 })
  const { title, body, icon, badge, tag, renotify, data } = w.shown[0]
  assert.deepEqual({ title, body, icon, badge, tag, renotify, data }, { title: 'a is down', body: 'fernhill · timeout', icon: '/icon-192.png', badge: '/badge-96.png', tag: 'node:a', renotify: true, data: { node: 'a', close: [], at: 1 } })
  await w.push({ title: 'b is down', body: '', tag: 'node:b' })
  await w.push({ title: 'a is back up', body: '', tag: 'node:a' })
  assert.deepEqual(w.shown.map((n) => n.title), ['a is back up', 'b is down'])
  await w.push({ title: '6 nodes are down', body: '', tag: 'group:1', close: ['node:a', 'node:b'] })
  await w.push({ title: '7 nodes are down', body: '', tag: 'group:1', quiet: true })
  assert.deepEqual(w.shown.map((n) => [n.title, n.renotify]), [['7 nodes are down', false]])
})

test('a push without a message, or with one that cannot be read, still shows a notification', async () => {
  for (const m of [undefined, 'null', '{broken', {}]) {
    const w = worker()
    await w.push(m)
    assert.deepEqual(w.shown.map((n) => n.title), ['sitegarden'], String(m))
  }
})

test('a message that arrives late does not hide the newer one that took its place, and still shows a notification', async () => {
  const w = worker(), down = { title: 'a is down', body: '', tag: 'node:a', at: 1 }
  await w.push({ title: 'a is back up', body: 'b', tag: 'node:a', node: 'a', at: 2 })
  await w.push(down)
  assert.deepEqual(w.shown.map((n) => [n.title, n.renotify, n.data]), [['a is back up', false, { node: 'a', close: [], at: 2 }]])
  const g = worker(), up = { title: '6 nodes are back up', body: '', tag: 'group:1', close: ['node:a'], at: 5 }
  await g.push(up); await g.push(down)
  assert.deepEqual(g.shown.map((n) => n.title), ['6 nodes are back up'])
  await g.push({ ...down, at: 9 }) // a new outage
  await g.push({ ...up, title: 'late', tag: 'group:0', at: 4 })
  assert.deepEqual(g.shown.map((n) => n.title), ['6 nodes are back up', 'a is down', 'late'])
})

test('when the browser refuses the options, or cannot list notifications, a plain one is shown', async () => {
  const w = worker({ refuse: true })
  await w.push({ title: 'a is down', body: 'x', tag: 'node:a' })
  assert.deepEqual(w.shown.map((n) => [n.title, n.body, n.tag]), [['a is down', 'x', undefined]])
})

test('a tap goes to the open app and selects the node, else opens it there', async () => {
  const url = 'https://sg.example/', open = worker({ pages: [{ url: `${url}login` }, { url: `${url}settings/security` }, { url, focused: true }] })
  await open.tap('a')
  assert.deepEqual(open.log, ['close', 'message 2 {"type":"select","node":"a"}', 'focus 2'])
  for (const pages of [[], [{ url: `${url}login` }, { url: `${url}a/x.webp` }]]) {
    const w = worker({ pages })
    await w.tap('a&b')
    assert.deepEqual(w.log, ['close', 'open /?select=a%26b'])
  }
  const gone = worker({ pages: [{ url, broken: true }] })
  await gone.tap()
  assert.deepEqual(gone.log, ['close', 'open /'])
})

test('a changed subscription is reported with the one it replaces, made again when the browser gives none, dropped when the device was removed', async () => {
  const w = worker()
  await w.fire('pushsubscriptionchange', { oldSubscription: { endpoint: 'https://p.example/old' }, newSubscription: w.subscription('https://p.example/x') })
  await w.fire('pushsubscriptionchange', {})
  assert.deepEqual(w.posts.map((p) => [p.endpoint, p.replaces, p.sync]), [['https://p.example/x', 'https://p.example/old', true], ['https://p.example/new', undefined, true]])
  assert.deepEqual(w.log, ['subscribe KEY'])
  const removed = worker({ answer: { removed: true } })
  await removed.fire('pushsubscriptionchange', {})
  assert.deepEqual(removed.log, ['subscribe KEY', 'unsubscribe'])
})
