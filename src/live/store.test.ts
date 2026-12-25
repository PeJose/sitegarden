import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { setConfig } from '../mock/data'
import type { Config } from '../gen/types'
import { live, type Snapshot } from './store'
import { deploy } from './demo'
import type { Signal } from './store'
import { reasonOf, staleText, summarize, wordOf } from '../summary'

const node = (id: string, type: string) => ({ id, type, name: `${id} name`, checks: [] })
setConfig({ estates: [{ id: 'fernhill', label: 'fernhill', nodes: [node('fernhill-repo', 'repo'), node('fernhill-site', 'site'), node('fernhill-cms', 'cms')], edges: [{ from: 'fernhill-repo', to: 'fernhill-site', type: 'deploy' }] }] } as unknown as Config)
const entry = (status: string, o = {}) => ({ status, since: 1000, lastChecked: 2000, responseMs: 120, history: [100, 120], checks: [{ id: 'http', status, detail: '200 in 120 ms', at: 2000, ms: 120 }], ...o })
const snap = (o: Partial<Snapshot> = {}): Snapshot => ({ lastEventId: 10, demo: false, nodes: { 'fernhill-repo': entry('ok'), 'fernhill-site': entry('down', { responseMs: null }) } as Snapshot['nodes'], ...o })
const load = (snap: Snapshot | null, link: 'live' | 'offline' = 'live', at = Date.now(), from = Infinity) => live.load({ snap, link, at, from })
const answerOf = (lastEventId: number, status: string) => new Response(JSON.stringify(snap({ lastEventId, nodes: { 'fernhill-repo': entry(status), 'fernhill-site': entry(status) } as Snapshot['nodes'] })))
const st = () => live.getState()
const stubFetch = (queued: number, calls: { url: string; body: string }[] = []) => mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => (calls.push({ url, body: String(init?.body) }), { ok: true, json: async () => ({ ok: true, queued }) }) as Response)

test('load: snapshot nodes, unknown for the rest, null times become 0', () => {
  load(snap({ nodes: { 'fernhill-repo': entry('ok', { lastChecked: null, since: null, history: [] }) } as Snapshot['nodes'] }))
  assert.equal(st().nodes['fernhill-repo'].lastChecked, 0)
  assert.deepEqual(st().nodes['fernhill-repo'].history, [])
  assert.equal(st().nodes['fernhill-site'].status, 'unknown') // not in the snapshot
  assert.equal(st().demo, false)
})

test('events: node.status, check.result, old ids ignored, unknown node ignored, history cap', () => {
  load(snap())
  live.apply('node.status', { node: 'fernhill-site', status: 'ok' }, 10) // id <= lastEventId: already in the snapshot
  assert.equal(st().nodes['fernhill-site'].status, 'down')
  const before = Date.now()
  live.apply('node.status', { node: 'fernhill-site', status: 'ok' }, 11)
  assert.equal(st().nodes['fernhill-site'].status, 'ok')
  assert.ok(st().nodes['fernhill-site'].since >= before)
  live.apply('node.status', { node: 'fernhill-cms', status: 'ok', since: 500 }, 11.5) // the server knows when it began
  assert.equal(st().nodes['fernhill-cms'].since, 500)
  live.apply('check.result', { node: 'fernhill-repo', status: 'ok', ms: 150 }, 12)
  assert.deepEqual([st().nodes['fernhill-repo'].responseMs, st().nodes['fernhill-repo'].history], [150, [100, 120, 150]])
  live.apply('check.result', { node: 'fernhill-repo', status: 'ok' }, 13) // no time: no new point, last time kept
  assert.deepEqual([st().nodes['fernhill-repo'].responseMs, st().nodes['fernhill-repo'].history.length], [150, 3])
  live.apply('check.result', { node: 'fernhill-repo', status: 'down', ms: 99 }, 14)
  assert.deepEqual([st().nodes['fernhill-repo'].responseMs, st().nodes['fernhill-repo'].history.at(-1)], [null, 0])
  const was = st()
  live.apply('check.result', { node: 'elsewhere-site', status: 'ok', ms: 1 }, 15)
  assert.equal(st(), was)
  for (let i = 0; i < 60; i++) live.apply('check.result', { node: 'fernhill-repo', status: 'ok', ms: i + 1 }, 20 + i)
  assert.equal(st().nodes['fernhill-repo'].history.length, 48)
  assert.equal(st().nodes['fernhill-repo'].history.at(-1), 60)
})

test('checks: kept from the snapshot, updated in place on check.result, a new check added', () => {
  load(snap())
  assert.deepEqual(st().nodes['fernhill-repo'].checks, [{ id: 'http', status: 'ok', detail: '200 in 120 ms', at: 2000, ms: 120 }])
  assert.deepEqual(st().nodes['fernhill-site'].checks.map((c) => c.status), ['down'])
  assert.deepEqual(st().nodes['elsewhere'] ?? null, null)
  live.apply('check.result', { node: 'fernhill-repo', check: 'http', status: 'down', detail: 'expected 200, got 503', ms: 90 }, 11)
  const [c] = st().nodes['fernhill-repo'].checks
  assert.deepEqual([st().nodes['fernhill-repo'].checks.length, c.status, c.detail, c.ms, c.at > 2000], [1, 'down', 'expected 200, got 503', 90, true])
  live.apply('check.result', { node: 'fernhill-repo', check: 'tls', status: 'ok' }, 12)
  assert.deepEqual(st().nodes['fernhill-repo'].checks.map((x) => [x.id, x.detail, x.ms]), [['http', 'expected 200, got 503', 90], ['tls', null, null]])
  assert.deepEqual(st().nodes['fernhill-cms'].checks, []) // not in the snapshot: unknown, no checks
})

test('refresh: POST /api/refresh, toast only when nothing is queued', async () => {
  const calls: { url: string; body: string }[] = [], said: string[] = []
  live.say = (m) => said.push(m)
  const f = stubFetch(1, calls)
  await live.check('fernhill-site')
  await live.checkAll()
  assert.deepEqual(calls, [{ url: '/api/refresh', body: '{"node":"fernhill-site"}' }, { url: '/api/refresh', body: '{}' }])
  assert.deepEqual(said, [])
  f.mock.restore()
  const z = stubFetch(0)
  await live.check('fernhill-site')
  await live.checkAll()
  assert.deepEqual(said, ['No checks on fernhill-site name', 'Nothing to check'])
  z.mock.restore()
  mock.method(globalThis, 'fetch', async () => { throw new Error('offline') })
  await live.checkAll()
  assert.equal(said.at(-1), 'Could not reach the server')
  mock.restoreAll()
  live.say = undefined
})

test('demo deploy: both ends working during the flow, the server status after; down stays down; no deploy without demo', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  stubFetch(1)
  load(snap({ demo: false }))
  deploy('fernhill-repo>fernhill-site')
  assert.deepEqual(st().deploys, [])
  load(snap({ demo: true }))
  deploy('fernhill-repo>fernhill-site')
  assert.deepEqual(st().deploys.map((d) => [d.id, d.played]), [['played:fernhill-repo>fernhill-site', true]])
  load(snap({ demo: true })) // the server does not know it, and it goes on
  assert.equal(st().deploys.length, 1)
  assert.equal(st().nodes['fernhill-repo'].status, 'working')
  assert.equal(st().nodes['fernhill-site'].status, 'down') // down stays down
  live.apply('node.status', { node: 'fernhill-repo', status: 'degraded' }, 50) // a problem shows through, as with a real deploy
  assert.equal(st().nodes['fernhill-repo'].status, 'degraded')
  live.apply('node.status', { node: 'fernhill-repo', status: 'ok' }, 51)
  assert.equal(st().nodes['fernhill-repo'].status, 'working')
  mock.timers.tick(17_000)
  assert.deepEqual(st().deploys, [])
  assert.equal(st().nodes['fernhill-repo'].status, 'ok')
  mock.restoreAll()
})

test('a deploy the demo played is gone once the server runs a real garden; without an answer it stays', () => {
  mock.timers.reset()
  mock.timers.enable({ apis: ['setTimeout'] })
  load(snap({ demo: true })); deploy('fernhill-repo>fernhill-site'); load(null, 'offline')
  assert.equal(st().deploys.length, 1)
  load(snap({ demo: false }))
  assert.deepEqual(st().deploys, [])
  mock.timers.reset()
})

test('back after a long time away it is unsure what still goes, until the server has answered', () => {
  load(snap()); live.unsure = true
  load(null, 'offline'); assert.equal(live.unsure, true)
  load(snap(), 'offline'); assert.equal(live.unsure, true) // saved statuses
  load(snap()); assert.equal(live.unsure, false)
})

test('saved statuses count as old: marked offline with their time, no demo flows, headline in the past', async () => {
  const saved = Date.now() - 3 * 3_600_000
  const f = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(snap({ demo: true })), { headers: { 'X-Saved-At': String(saved) } }))
  const r = await live.snapshot()
  assert.deepEqual([r.link, r.at, r.snap?.lastEventId], ['offline', saved, 10])
  live.load(r)
  assert.deepEqual([st().link, st().seen, st().demo, st().nodes['fernhill-repo'].status], ['offline', saved, false, 'ok'])
  assert.equal(staleText(st(), Date.now()), 'Offline, last seen 3h ago')
  assert.equal(summarize(st(), Date.now()).headline, '2 of 3 were growing well')
  f.mock.restore()
})

test('resync: a dead server keeps the old statuses, a 401 says signed out, an answer makes them current again', async () => {
  load(snap({ demo: true }), 'live', 5000)
  mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline') })
  assert.equal(await live.resync(), false)
  assert.deepEqual([st().link, st().seen, st().demo, st().nodes['fernhill-site'].status], ['offline', 5000, false, 'down'])
  mock.restoreAll()
  mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 401 }))
  assert.equal(await live.resync(), false)
  assert.match(staleText(st(), Date.now())!, /^Not signed in, last seen /)
  mock.restoreAll()
  const f = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(snap({ lastEventId: 20, nodes: { 'fernhill-site': entry('ok') } as Snapshot['nodes'] }))))
  assert.equal(await live.resync(), true)
  assert.equal((f.mock.calls[0].arguments as unknown as [string, RequestInit])[1].cache, 'no-store') // never the saved copy
  assert.deepEqual([st().link, st().nodes['fernhill-site'].status, staleText(st(), Date.now())], ['live', 'ok', null])
  mock.restoreAll()
})

test('resync: events that arrive while it asks land on top of the answer, and stay when there is none', async () => {
  load(snap())
  let answer!: (r: Response) => void
  mock.method(globalThis, 'fetch', () => new Promise<Response>((r) => { answer = r }))
  live.apply('node.status', { node: 'fernhill-repo', status: 'degraded' }, 11) // before it asks: the answer has it
  const a = live.resync()
  live.apply('node.status', { node: 'fernhill-site', status: 'degraded' }, 15) // already in the answer
  live.apply('node.status', { node: 'fernhill-repo', status: 'down' }, 21)
  assert.equal(live.resync(), a) // one at a time
  answer(answerOf(20, 'ok'))
  await a
  assert.deepEqual([st().nodes['fernhill-site'].status, st().nodes['fernhill-repo'].status], ['ok', 'down'])
  const b = live.resync()
  live.apply('node.status', { node: 'fernhill-site', status: 'down' }, 22)
  answer(new Response('', { status: 502 }))
  await b
  assert.deepEqual([st().link, st().nodes['fernhill-site'].status], ['offline', 'down'])
  mock.restoreAll()
})

test('resync: a new map that loads meanwhile never keeps its old statuses under "live", nor loses newer ones', async () => {
  let answer!: (r: Response) => void
  mock.method(globalThis, 'fetch', () => new Promise<Response>((r) => { answer = r }))
  load(snap())
  const a = live.resync()
  live.apply('node.status', { node: 'fernhill-repo', status: 'degraded' }, 201)
  load(snap({ lastEventId: 100, nodes: { 'fernhill-repo': entry('ok'), 'fernhill-site': entry('ok') } as Snapshot['nodes'] }), 'offline', 5000) // the saved copy
  assert.deepEqual([st().link, st().seen], ['offline', 5000])
  answer(answerOf(200, 'down'))
  await a
  assert.deepEqual([st().link, st().nodes['fernhill-site'].status, st().nodes['fernhill-repo'].status], ['live', 'down', 'degraded'])
  const b = live.resync()
  load(snap({ lastEventId: 300, nodes: { 'fernhill-repo': entry('ok'), 'fernhill-site': entry('ok') } as Snapshot['nodes'] }))
  answer(answerOf(250, 'down')) // older than what the new map brought
  await b
  assert.deepEqual([st().link, st().nodes['fernhill-site'].status], ['live', 'ok'])
  const c = live.resync()
  load(snap({ lastEventId: 400 }), 'offline', 5000) // saved, with the same id as the answer
  answer(answerOf(400, 'ok'))
  await c
  assert.deepEqual([st().link, st().nodes['fernhill-site'].status], ['live', 'ok'])
  const d = live.resync()
  load(snap({ lastEventId: 410 }))
  answer(answerOf(420, 'ok')) // newer than what the new map brought
  await d
  assert.equal(st().nodes['fernhill-site'].status, 'ok')
  mock.restoreAll()
})

test('load with no answer keeps known statuses; an event does not refresh the time of old ones', () => {
  load(snap(), 'offline', 5000)
  load(null, 'offline', 0)
  assert.deepEqual([st().seen, st().nodes['fernhill-site'].status, st().nodes['fernhill-cms'].status], [5000, 'down', 'unknown'])
  live.apply('node.status', { node: 'fernhill-site', status: 'ok' }, 11)
  assert.deepEqual([st().seen, st().nodes['fernhill-site'].status], [5000, 'ok'])
})

test('no snapshot (the server is starting): the map gets unknown statuses at once, events count meanwhile, and the answer brings the rest', async () => {
  mock.timers.reset() // left on by a test above
  load(snap({ nodes: {} }))
  load(null, 'offline', 0)
  assert.deepEqual([st().link, st().nodes['fernhill-site'].status], ['offline', 'unknown'])
  let answer!: (r: Response) => void
  mock.method(globalThis, 'fetch', () => new Promise<Response>((r) => { answer = r }))
  const a = live.resync()
  live.apply('node.status', { node: 'fernhill-cms', status: 'ok' }, 11)
  answer(new Response('{}', { status: 503 }))
  assert.equal(await a, false)
  assert.deepEqual([st().link, st().nodes['fernhill-cms'].status], ['offline', 'ok'])
  const b = live.resync()
  answer(answerOf(12, 'down'))
  assert.equal(await b, true)
  assert.deepEqual([st().link, st().nodes['fernhill-site'].status], ['live', 'down'])
  mock.restoreAll()
})

test('a check with words of its own: they name the problem everywhere, and its results add no response time', () => {
  const words = { ci: { degraded: 'CI failing' } }, bad = { id: 'ci', status: 'degraded', detail: 'x', at: 2000, ms: null }
  load(snap({ words, nodes: { 'fernhill-repo': entry('degraded', { responseMs: null, history: [], checks: [bad] }), 'fernhill-site': entry('ok') } as unknown as Snapshot['nodes'] }))
  const sum = () => summarize(st(), Date.now())
  assert.deepEqual([sum().word, sum().quiet, sum().estates[0].text], ['CI failing', 'needs a look: CI failing', 'CI failing'])
  assert.equal(reasonOf(st().nodes['fernhill-repo'], Date.now(), st().words), 'CI failing')
  live.apply('check.result', { node: 'fernhill-site', check: 'ci', status: 'degraded' }, 11)
  assert.deepEqual([st().nodes['fernhill-site'].history, st().nodes['fernhill-site'].responseMs], [[100, 120], 120])
  live.apply('node.status', { node: 'fernhill-site', status: 'down' }, 12)
  assert.deepEqual([sum().first?.id, sum().word], ['fernhill-site', undefined]) // an outage goes first
  live.apply('node.status', { node: 'fernhill-site', status: 'degraded' }, 12.5)
  assert.equal(sum().estates[0].text, '2 CI failing')
  live.apply('check.result', { node: 'fernhill-site', check: 'http', status: 'degraded', ms: 4000 }, 13)
  assert.equal(wordOf(st().words, { status: 'down', checks: [bad as never] }), undefined) // the word of another status
})

test('a real deploy shows on the repo and the site, never over a problem, also after a reload; read-only comes with the snapshot', () => {
  const flow = { id: 'f1', node: 'fernhill-repo', to: 'fernhill-cms', edgeId: null, t0: 5000 }, states = () => ['repo', 'cms', 'site'].map((x) => st().nodes[`fernhill-${x}`].status)
  load(snap({ readOnly: true, flows: [flow], nodes: { 'fernhill-repo': entry('ok'), 'fernhill-cms': entry('ok'), 'fernhill-site': entry('ok') } as Snapshot['nodes'] }))
  assert.deepEqual([states(), st().nodes['fernhill-cms'].since, st().readOnly], [['working', 'working', 'ok'], 5000, true])
  live.apply('node.status', { node: 'fernhill-cms', status: 'down' }, 11)
  assert.equal(st().nodes['fernhill-cms'].status, 'down')
  live.apply('flow.finished', { ...flow, node: 'fernhill-repo' }, 12)
  assert.deepEqual([states(), st().deploys], [['ok', 'down', 'ok'], []])
  live.apply('flow.started', { id: 'f2', node: 'fernhill-repo', to: 'fernhill-site', edgeId: 'fernhill-repo>fernhill-site', t0: 6000 }, 13)
  live.apply('flow.started', { id: 'f2', node: 'fernhill-repo', to: 'fernhill-site', edgeId: 'fernhill-repo>fernhill-site', t0: 6000 }, 13) // told twice
  assert.deepEqual([states(), st().deploys.length], [['working', 'down', 'working'], 1])
  load(null, 'offline')
  assert.equal(st().deploys.length, 1)
  load(snap())
  assert.deepEqual([st().deploys, st().readOnly], [[], false])
})

test('the same result again moves only the time of the check', () => {
  load(snap())
  const before = st().nodes['fernhill-repo'], t = Date.now()
  live.same({ node: 'fernhill-repo', check: 'http' }); live.same({ node: 'nope', check: 'http' })
  const { lastChecked, checks: [c], ...rest } = st().nodes['fernhill-repo'], { lastChecked: _l, checks: [old], ...was } = before
  assert.ok(lastChecked >= t && c.at >= t)
  assert.deepEqual([rest, { ...c, at: 0 }], [was, { ...old, at: 0 }])
})

const heard = async (f: () => unknown) => { const all: Signal[] = [], off = live.onSignal((x) => all.push(x)); await f(); off(); return all }
test('signals: a check that ran is one ping, stored or not; asked for once; an event sent again after a break is none', async () => {
  load(snap())
  const result = (id: number, node = 'fernhill-repo') => live.apply('check.result', { node, check: 'http', status: 'ok', ms: 5 }, id)
  assert.deepEqual(await heard(() => { result(11); live.same({ node: 'fernhill-site', check: 'http' }); result(11); result(12, 'nope'); live.apply('node.status', { node: 'fernhill-repo', status: 'ok' }, 13) }), [{ is: 'ping', node: 'fernhill-repo', asked: false }, { is: 'ping', node: 'fernhill-site', asked: false }])
  stubFetch(1)
  assert.deepEqual(await heard(async () => { await live.check('fernhill-repo'); result(14); result(15) }), [{ is: 'ping', node: 'fernhill-repo', asked: true }, { is: 'ping', node: 'fernhill-repo', asked: false }])
  mock.restoreAll(); stubFetch(0)
  assert.deepEqual(await heard(async () => { await live.check('fernhill-repo'); result(16) }), [{ is: 'ping', node: 'fernhill-repo', asked: false }]) // nothing was queued, so this one is not the answer
  mock.restoreAll()
  mock.timers.enable({ apis: ['Date'], now: Date.now() })
  live.opened()
  assert.deepEqual(await heard(() => result(17)), [])
  assert.equal(st().nodes['fernhill-repo'].lastChecked, Date.now()) // it counts all the same
  mock.timers.tick(2000)
  assert.equal((await heard(() => result(18))).length, 1)
  mock.timers.reset()
})

test('signals: how a deploy ended is said before it leaves the list; a webhook flash changes nothing', async () => {
  load(snap({ flows: [{ id: 'f1', node: 'fernhill-repo', to: 'fernhill-site', edgeId: null, t0: 1 }] }))
  let left = -1
  const off = live.onSignal(() => { left = st().deploys.length })
  assert.deepEqual(await heard(() => live.apply('flow.finished', { id: 'f1', node: 'fernhill-repo', result: 'failed' }, 11)), [{ is: 'end', id: 'f1', result: 'failed' }])
  off()
  assert.deepEqual([left, st().deploys.length], [1, 0])
  const was = st()
  assert.deepEqual(await heard(() => live.pulse('a>b')), [{ is: 'pulse', edgeId: 'a>b' }])
  assert.equal(st(), was)
})

test('the server says its version and start; one that does not leaves nothing old behind', () => {
  load(snap({ server: { version: '1.8.0', startedAt: 5000, now: 65_000 } }), 'live', 1_000_000) // this device's clock is elsewhere: it has run for a minute all the same
  assert.deepEqual(st().server, { version: '1.8.0', startedAt: 940_000, problems: [] })
  const news: string[] = [], off = live.onNews((t) => news.push(t))
  live.apply('server.health', { node: '', problems: [{ id: 'disk', text: 'full', since: 1 }] }, 1e6)
  assert.deepEqual([st().server?.problems.map((p) => p.id), st().server?.startedAt, news], [['disk'], 940_000, ['server.health']])
  live.apply('server.health', { node: '', problems: [] }, null)
  live.apply('node.status', { node: 'fernhill-site', status: 'degraded' }, null)
  assert.deepEqual([st().server?.problems, st().nodes['fernhill-site'].status], [[], 'degraded'], 'what the server could not store counts too')
  live.apply('node.status', { node: 'fernhill-site', status: 'down' }, 1e6)
  assert.equal(st().nodes['fernhill-site'].status, 'degraded', 'and the ids go on as before')
  off()
  load(null, 'offline')
  assert.equal(st().server?.version, '1.8.0')
  load(snap())
  assert.equal(st().server, null)
})

test('failed paths: from the snapshot, from events, until one gets through; played ones stay over a new snapshot and only in the demo', () => {
  const E = 'fernhill-repo>fernhill-site', failed = () => st().failed
  load(snap())
  assert.deepEqual(failed(), {})
  load(snap({ failed: [{ edgeId: E, at: 500 }] }))
  assert.deepEqual(failed(), { [E]: 500 })
  live.apply('flow.health', { node: 'fernhill-repo', edgeId: E, failed: null }, 10) // already in the snapshot
  assert.deepEqual(failed(), { [E]: 500 })
  live.apply('flow.health', { node: 'fernhill-repo', edgeId: E, failed: null }, 11)
  assert.deepEqual(failed(), {})
  live.apply('flow.health', { node: 'fernhill-repo', edgeId: E, failed: 700 }, 12)
  load(null, 'offline')
  assert.deepEqual(failed(), { [E]: 700 }) // last known
  load(snap({ demo: true, lastEventId: 20 }))
  const play = (r: 'ok' | 'failed' | 'cancelled') => { live.begin({ id: 'p', node: 'fernhill-repo', to: 'fernhill-site', edgeId: E, t0: 1, played: true }); live.end('p', r) }
  play('failed'); play('cancelled')
  load(snap({ demo: true, lastEventId: 21 }))
  assert.deepEqual(Object.keys(failed()), [E])
  load(snap({ lastEventId: 22 }))
  assert.deepEqual(failed(), {})
  load(snap({ demo: true, lastEventId: 23 })); play('ok')
  assert.deepEqual(failed(), {})
})

test('an event about a failed path moves on what is known: the same one, or an older one, sent again changes nothing', () => {
  const E = 'fernhill-repo>fernhill-site'
  load(snap())
  live.apply('flow.health', { node: 'fernhill-repo', edgeId: E, failed: 700 }, 30)
  live.apply('flow.health', { node: 'fernhill-repo', edgeId: E, failed: null }, 30)
  live.apply('node.status', { node: 'fernhill-site', status: 'paused' }, 29)
  assert.deepEqual(st().failed, { [E]: 700 })
  assert.notEqual(st().nodes['fernhill-site'].status, 'paused')
})

test('a deploy the demo plays does not make the failures of the server its own', () => {
  const E = 'fernhill-repo>fernhill-site', X = 'copperleaf-repo>copperleaf-site'
  load(snap({ demo: true, failed: [{ edgeId: X, at: 5 }], lastEventId: 40 }))
  live.begin({ id: 'q', node: 'fernhill-repo', to: 'fernhill-site', edgeId: E, t0: 1, played: true }); live.end('q', 'failed')
  assert.deepEqual(Object.keys(st().failed).sort(), [X, E].sort())
  load(snap({ demo: true, lastEventId: 41 })) // the server's got through meanwhile
  assert.deepEqual(Object.keys(st().failed), [E])
  live.begin({ id: 'q', node: 'fernhill-repo', to: 'fernhill-site', edgeId: E, t0: 1, played: true }); live.end('q', 'ok')
})

test('whoever finds out that the statuses are not current, the server is asked again: nothing leaves the app offline for good', async () => {
  let asked = 0
  live.away = () => { asked++ }
  const f = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(snap({ lastEventId: 900 }))))
  await live.resync()
  assert.equal(asked, 0)
  f.mock.mockImplementation(async () => new Response('', { status: 503 }))
  await live.resync()
  assert.deepEqual([st().link, asked > 0], ['offline', true])
  asked = 0; load(snap({ lastEventId: 901 }), 'offline')
  assert.ok(asked)
  asked = 0; load(snap({ lastEventId: 902 }))
  assert.equal(asked, 0)
  live.away = undefined
  mock.restoreAll()
})
