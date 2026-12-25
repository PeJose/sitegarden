// Keeps the last map and the app version that shows it, so the app opens with no network. Everything goes to the network first,
// except files whose name changes with their content (/a/ and /assets/). A saved page or map is replaced only once the files it needs are saved too.
// Pages, /api/events and every other request that is not listed at the bottom go straight to the network.
const CACHE = 'sitegarden-v1' // the name and keys of the first worker: an installed copy keeps its map through an upgrade
const PAGE = '/', RELEASE = '/api/release'
const SAVED_AT = 'X-Saved-At' // on answers served from here: src/live/store.ts reads it to tell old statuses from current ones
const SLOW_MS = 2000, LEAVE_MS = 10_000, SILENT_MS = 10_000, GIVE_UP_MS = 30_000

const good = (res) => res.status === 200 && !res.redirected // a redirect ends on someone's sign-in page
const find = async (key) => { try { return await (await caches.open(CACHE)).match(key, { ignoreVary: true }) } catch { return undefined } } // broken storage must not break the app: it is the same as nothing saved
const text = async (key) => (await find(key))?.text()
// Saving runs one at a time, in the order the answers came: an older page or map never lands on top of a newer one.
let job = Promise.resolve()
const save = (f) => (job = job.then(async () => f(await caches.open(CACHE))).catch(() => {})) // cut short or storage full: what was saved stays
async function fetchInto(c, paths) {
  for (const p of paths) {
    if (await c.match(p, { ignoreVary: true })) continue
    const res = await fetch(p, { signal: AbortSignal.timeout(60_000) }) // one that hangs would hold back all later saves
    if (!good(res)) throw new Error(`${p}: ${res.status}`)
    await c.put(p, res)
  }
}
async function drop(c, unused) {
  for (const req of await c.keys()) { const u = new URL(req.url); if (unused(u.pathname, u.search)) await c.delete(req) }
}

// The files a page names. None means it is not the app (a sign-in page of ours or of a proxy). shortcut: a chunk loaded by a script is not seen here; the build has none
const assets = (html = '') => html.match(/\/assets\/[\w./-]+/g) ?? []
const savePage = (res) => save(async (c) => {
  const files = assets(await res.clone().text())
  if (!files.length) return
  await fetchInto(c, files)
  const last = assets(await text(PAGE)) // a page opened from the saved copy a moment ago may still be loading these
  await c.put(PAGE, res)
  await drop(c, (p) => p.startsWith('/assets/') && !files.includes(p) && !last.includes(p))
})
// The app asks for the page before it loads itself again (src/version.ts): it hears back when the page is saved.
const freshPage = async (e) => {
  const res = await fetch(e.request)
  if (good(res)) await savePage(res.clone())
  return res
}
// Right before that load the app says so, with a file of the page it wants: when that one is saved, the load is answered with it at once.
let leaving = 0
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'load') return
  e.waitUntil((async () => { if (assets(await text(PAGE)).includes(e.data.has)) leaving = Date.now(); e.ports[0]?.postMessage(null) })())
})

const files = (r) => [r.world, r.config, ...Object.values(r.previews), ...Object.values(r.textures).flat(), ...Object.values(r.tiles.names).flat(2)].filter(Boolean).map((n) => `/a/${n}`)
const saveRelease = (res) => save(async (c) => {
  const next = await res.clone().json(), last = JSON.parse((await text(RELEASE)) ?? 'null')
  await fetchInto(c, [next.world, next.config, ...Object.values(next.previews)].map((n) => `/a/${n}`))
  const wait = last?.complete && !next.complete // half rendered: the finished map stays the saved one until this one is finished
  if (!wait) await c.put(RELEASE, res)
  const used = new Set([...files(next), ...(wait ? files(last) : [])])
  await drop(c, (p) => p.startsWith('/a/') && !used.has(p))
})
const saveAnswer = (key) => (res) => save(async (c) => c.put(key, new Response(await res.text(), { headers: { 'Content-Type': 'application/json', [SAVED_AT]: String(Date.now()) } })))

const cacheFirst = async (e, key) => {
  const hit = await find(key)
  if (hit) return hit
  const res = await fetch(e.request)
  if (good(res)) { const copy = res.clone(); e.waitUntil(save((c) => c.put(key, copy))) }
  return res
}
// The saved copy answers when there is no network, when it takes too long, or when the server is down behind its proxy. `cache: 'no-store'` asks for the network only.
let silent = 0 // when a page last got no answer in time. The map and the statuses it asks for next would only wait as long again, so they come from the copy at once; nothing is lost, as the app then asks for the newest
const networkFirst = (e, key, keep) => {
  // The page giving up does not end this request: hung ones would use up the browser's connections to the server and block it when it is back.
  const net = fetch(e.request, e.request.mode === 'navigate' ? {} : { signal: AbortSignal.timeout(GIVE_UP_MS) }).then((res) => { silent = 0; if (good(res)) e.waitUntil(keep(res.clone())); return res })
  e.waitUntil(net.catch(() => {}))
  if (e.request.cache === 'no-store') return net
  const page = e.request.mode === 'navigate', now = page ? Date.now() - leaving < LEAVE_MS : Date.now() - silent < SILENT_MS
  if (page) leaving = 0
  let over = false
  net.then(() => { over = true }, () => { over = true })
  const slow = now ? find(key) : new Promise((r) => setTimeout(r, SLOW_MS)).then(() => { if (page && !over) silent = Date.now(); return find(key) })
  return Promise.race([net, slow.then((hit) => hit ?? net)]).then(async (res) => (res.status >= 500 && (await find(key))) || res, async () => (await find(key)) ?? Response.error())
}

self.addEventListener('install', (e) => {
  self.skipWaiting()
  e.waitUntil(fetch(PAGE).then((res) => good(res) && savePage(res)).catch(() => {})) // the page that registers the worker was loaded without it
})
self.addEventListener('activate', (e) => e.waitUntil(
  save((c) => drop(c, (p, search) => search !== '' || !(p === PAGE || /^\/(a|assets)\//.test(p) || KEEP[p]))) // the first worker saved every address it saw, sign-in page included
    .then(() => self.clients.claim()),
))

const KEEP = { [RELEASE]: saveRelease, '/api/status': saveAnswer('/api/status'), '/api/config': saveAnswer('/api/config') }
self.addEventListener('fetch', (e) => {
  const { origin, pathname: p } = new URL(e.request.url)
  if (e.request.method !== 'GET' || origin !== location.origin) return
  if (p.startsWith('/a/') || p.startsWith('/assets/')) e.respondWith(cacheFirst(e, p))
  else if (KEEP[p]) e.respondWith(networkFirst(e, p, KEEP[p]))
  else if (p === PAGE && e.request.cache === 'no-store') e.respondWith(freshPage(e))
  else if (e.request.mode === 'navigate' && !/^\/(api\/|login$|logout$)|\.\w+$/.test(p)) e.respondWith(networkFirst(e, PAGE, savePage)) // any address of the app is the same page
})

// Notifications, sent by server/push.ts. Every push shows one, whatever is in it: browsers take the permission away from a worker that stays silent.
const read = (e) => { try { return e.data.json() ?? {} } catch { return {} } }
const shown = () => self.registration.getNotifications().catch(() => [])
self.addEventListener('push', (e) => e.waitUntil((async () => {
  let m = read(e)
  // Push services keep no order. A message older than one on the screen that took its place shows that one again, in silence.
  const newer = m.tag && (await shown()).find((n) => n.data?.at > m.at && (n.tag === m.tag || n.data.close?.includes(m.tag)))
  if (newer) m = { ...newer.data, title: newer.title, body: newer.body, tag: newer.tag, quiet: true }
  const { title = 'sitegarden', body = 'Something changed. Open the map to see it.', tag, node, close = [], quiet, at } = m
  const show = (more) => self.registration.showNotification(title, { body, icon: '/icon-192.png', badge: '/badge-96.png', data: { node, close, at }, ...more })
  await show(tag ? { tag, renotify: !quiet } : {}).catch(() => show()) // a newer status of a node replaces the older one, with a sound
  for (const n of await shown()) if (close.includes(n.tag) && !(n.data?.at > at)) n.close()
})()))
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const node = e.notification.data?.node
  e.waitUntil((async () => {
    const pages = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) => /^\/(settings(\/.*)?)?$/.test(new URL(c.url).pathname)) // not the sign-in page or an image
    const page = pages.find((c) => c.focused) ?? pages.find((c) => c.visibilityState === 'visible') ?? pages[0]
    if (page) {
      if (node) page.postMessage({ type: 'select', node })
      try { return await page.focus() } catch { /* it may be gone: open a new one */ }
    }
    await self.clients.openWindow(node ? `/?select=${encodeURIComponent(node)}` : '/')
  })())
})
// The browser replaced or dropped the subscription. Not every browser says so: the app also reports its subscription on every start (src/push.ts).
self.addEventListener('pushsubscriptionchange', (e) => e.waitUntil((async () => {
  const push = self.registration.pushManager
  const sub = e.newSubscription ?? (await push.getSubscription()) ?? (await push.subscribe({ userVisibleOnly: true, applicationServerKey: (await (await fetch('/api/push')).json()).key }))
  const res = await fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...sub.toJSON(), replaces: e.oldSubscription?.endpoint, sync: true }) })
  if (res.ok && (await res.json()).removed) await sub.unsubscribe()
})().catch(() => {})))
