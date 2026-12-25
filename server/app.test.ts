import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { mock, test } from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-app-'))
process.env.SITEGARDEN_DATA = dir // before store.ts and config.ts load
process.env.SITEGARDEN_CONFIG = path.join(dir, 'sitegarden.yaml')
const root = path.join(import.meta.dirname, '..')
const base = `world: { seed: t }
plugins: ['${root}/plugins/essentials']
groups:
  - { id: g1, label: g1 }
nodes:
  - { id: a, type: repo, group: g1 }
  - { id: b, type: site, group: g1 }
edges:
  - { from: a, to: b, type: deploy }
`
process.env.SITEGARDEN_UPDATES = 'off'
process.env.SG_TEST_TOKEN = 'tok-abcdef123'
process.env.SITEGARDEN_API_TOKEN = 'api-tok-123456'
process.env.SITEGARDEN_WEB = path.join(dir, 'web') // before app.ts loads
fs.mkdirSync(path.join(dir, 'web/assets'), { recursive: true })
fs.writeFileSync(path.join(dir, 'web/index.html'), '<title>app</title>')
fs.writeFileSync(path.join(dir, 'web/assets/app-1a2b.js'), 'console.log(1)')
fs.writeFileSync(path.join(dir, 'web/favicon.svg'), '<svg/>')
for (const f of ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'badge-96.png', 'apple-touch-icon.png']) fs.copyFileSync(path.join(root, 'public', f), path.join(dir, 'web', f))
fs.writeFileSync(process.env.SITEGARDEN_CONFIG, base)
const { bootstrap, bus, db, host, http, secrets } = await import('./config')
const clients: { id: string; hops?: number }[] = [], forPlugin = http.forPlugin
http.forPlugin = (m, hops) => { clients.push({ id: m.id, hops }); return forPlugin(m, hops) }
const { alerts, app, scheduler } = await import('./app')
const { SDK_VERSION } = await import('./core/sdk')
const { listenIssue, start } = await import('./app')
bootstrap()

const post = (url: string, body: unknown) => app.request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
const json = async (r: Response | Promise<Response>) => { const x = await r; return [x.status, await x.json()] as [number, any] }

test('plan lists a new node and the tiles to render, and stores nothing', async () => {
  const [s, p] = await json(post('/api/plan', { yaml: base.replace('edges:', '  - { id: c, type: repo, group: g1 }\nedges:'), baseRev: 1 }))
  assert.equal(s, 200)
  assert.equal(p.ok, true)
  assert.deepEqual(p.diff, [{ kind: 'node', op: '+', id: 'c' }])
  assert.ok(p.render.tiles > 0 && p.planId && p.release)
  assert.equal(db.latestRev(), 1)
})

test('plan reports every issue with its line', async () => {
  const [, p] = await json(post('/api/plan', { yaml: base + 'edges2: 1\n', baseRev: 1 }))
  assert.equal(p.ok, false)
  assert.ok(p.issues.length && p.issues[0].line > 0)
  const [, q] = await json(post('/api/plan', { yaml: base.replace('to: b', 'to: nope'), baseRev: 1 }))
  assert.match(q.issues[0].message, /no node with that id/)
  assert.equal(q.issues[0].line, 9)
})

test('plan on a stale base is a drift 409 naming the latest rev', async () => {
  const [s, p] = await json(post('/api/plan', { yaml: base, baseRev: 0 }))
  assert.deepEqual([s, p], [409, { error: 'drift', rev: 1 }])
  assert.equal((await post('/api/plan', { yaml: 5 })).status, 400)
})

test('an unchanged config plans to nothing', async () => {
  const [, p] = await json(post('/api/plan', { yaml: base, baseRev: 1 }))
  assert.deepEqual(p.diff, [])
})

test('plan warns about a declared secret with no value, and an undeclared reference is a line error', async () => {
  const yaml = base.replace('groups:', 'secrets:\n  SG_TEST_UNSET: {}\ngroups:')
  const [, p] = await json(post('/api/plan', { yaml, baseRev: 1 }))
  assert.deepEqual(p.warnings, [{ secret: 'SG_TEST_UNSET', message: 'secret SG_TEST_UNSET is not set' }])
  const [, q] = await json(post('/api/plan', { yaml: base.replace('type: repo,', 'type: repo, name: "${secret:SG_NOPE}",'), baseRev: 1 }))
  assert.deepEqual([q.ok, q.issues[0].line, q.issues[0].message], [false, 6, 'secret SG_NOPE is not declared under secrets:'])
})

const { engine } = await import('./app')
engine.apply = async () => ({ rendered: {}, tiles: 0, ms: 0, first: 0, aborted: false }) // no rendering in these tests
const apply = async (yaml: string, o: Record<string, unknown> & { headers?: Record<string, string> } = {}) => {
  const baseRev = db.latestRev(), { headers, ...rest } = o
  return json(app.request('/api/apply', { method: 'POST', body: JSON.stringify({ yaml, baseRev, planId: hash(`${baseRev}:${yaml}`), render: 'server', ...rest }), headers: { 'Content-Type': 'application/json', ...headers } }))
}
const { hash } = await import('./store')
const withNode = (id: string) => base.replace('edges:', `  - { id: ${id}, type: repo, group: g1 }\nedges:`)

test('apply stores the next rev, emits config.applied and serves it from /api/state', async () => {
  const [s, r] = await apply(withNode('c'))
  assert.deepEqual([s, r], [200, { rev: 2 }])
  assert.deepEqual([db.getRev(2)?.source, db.getRev(2)?.yaml], ['cli', withNode('c')])
  assert.deepEqual(db.eventsAfter(0).filter((e) => e.type === 'config.applied').map((e) => e.data), [{ rev: 2, source: 'cli' }])
  const [, st] = await json(app.request('/api/state'))
  assert.deepEqual([st.rev, st.yaml, st.renderer], [2, withNode('c'), 'r8'])
})

test('a plan id that does not match what is sent is rejected', async () => {
  const [s] = await apply(withNode('d'), { planId: 'nope' })
  assert.equal(s, 400)
  assert.equal(db.latestRev(), 2)
})

test('an invalid config is rejected with its issues and stores nothing', async () => {
  const [s, r] = await apply(withNode('c').replace('to: b', 'to: nope'))
  assert.equal(s, 422)
  assert.equal(r.issues[0].line, 10)
  assert.equal(db.latestRev(), 2)
})

test('a rejected apply, plan or GUI edit emits config.invalid with the issues', async () => {
  const seen = () => db.eventsAfter(0).filter((e) => e.type === 'config.invalid') as { data: { message: string; issues: { line: number }[] } }[]
  const n = seen().length
  await apply(withNode('c').replace('to: b', 'to: nope'))
  assert.equal(seen().length, n + 1)
  assert.deepEqual([seen()[n].data.issues[0].line, /nope/.test(seen()[n].data.message)], [10, true])
  await json(post('/api/plan', { yaml: withNode('c').replace('type: site', 'type: spaceship'), baseRev: db.latestRev() }))
  assert.match(seen()[n + 1].data.message, /unknown node type "spaceship"/)
  const [s] = await json(post('/api/estates', { id: 'bad', label: 'bad', nodes: [{ id: 'z', type: 'spaceship' }], edges: [] }))
  assert.equal(s, 422)
  assert.equal(seen().length, n + 3)
  assert.equal(db.latestRev(), 2)
})

test('the same text again is "unchanged"; a comment-only edit is a new rev', async () => {
  assert.deepEqual(await apply(withNode('c')), [200, { unchanged: true, rev: 2 }])
  assert.deepEqual(await apply(withNode('c') + '\n'), [200, { unchanged: true, rev: 2 }])
  assert.deepEqual(await apply(withNode('c') + '# note\n'), [200, { rev: 3 }])
})

test('two applies on the same base: one becomes the next rev, the other is a drift 409', async () => {
  const baseRev = db.latestRev(), send = (id: string) => json(post('/api/apply', { yaml: withNode(id), baseRev, planId: hash(`${baseRev}:${withNode(id)}`), render: 'server' }))
  const res = await Promise.all([send('e'), send('f')])
  assert.deepEqual(res.map((r) => r[0]).sort(), [200, 409])
  assert.deepEqual(res.find((r) => r[0] === 409)![1], { error: 'drift', rev: 4 })
  assert.equal(db.latestRev(), 4)
})

test('a stale base on apply is a drift 409', async () => {
  const [s, r] = await apply(withNode('g'), { baseRev: 1 })
  assert.deepEqual([s, r], [409, { error: 'drift', rev: 4 }])
})

const estate = { id: 'zeta', label: 'zeta', nodes: [{ id: 'zeta-repo', type: 'repo' }], edges: [] }

test('planting and removing an estate in the GUI make revs with source gui', async () => {
  const before = db.latestRev()
  assert.deepEqual((await json(post('/api/estates', estate)))[1], { id: 'zeta', nodes: 1 })
  assert.deepEqual([db.latestRev(), db.getRev(before + 1)?.source], [before + 1, 'gui'])
  assert.match(db.getRev(before + 1)!.yaml, /id: zeta/)
  const [s, r] = await json(app.request('/api/estates/last', { method: 'DELETE' }))
  assert.deepEqual([s, r, db.getRev(before + 2)?.source], [200, { id: 'zeta' }, 'gui'])
  assert.equal((await json(post('/api/estates', { ...estate, id: 'g1' })))[0], 400)
})

const put = (name: string, body: string | Buffer) => app.request(`/a/${name}`, { method: 'PUT', body })

test('artifact upload checks the name and the size, and missing lists what the server lacks', async () => {
  assert.equal((await put('tile-abc.webp', 'x')).status, 200)
  assert.equal(fs.readFileSync(path.join(dir, 'a/tile-abc.webp'), 'utf8'), 'x')
  for (const n of ['.hidden', 'a$b']) assert.equal((await put(n, 'x')).status, 400, n)
  assert.equal((await put('big.webp', Buffer.alloc(20 * 1024 * 1024 + 1))).status, 413)
  assert.equal(fs.existsSync(path.join(dir, 'a/big.webp')), false)
  const chunked = new ReadableStream({ start(c) { c.enqueue(Buffer.alloc(20 * 1024 * 1024 + 1)); c.close() } }) // no Content-Length
  assert.equal((await app.request('/a/big2.webp', { method: 'PUT', body: chunked, duplex: 'half' } as RequestInit)).status, 413)
  assert.equal(fs.existsSync(path.join(dir, 'a/big2.webp')), false)
  assert.deepEqual((await json(post('/api/artifacts/missing', { names: ['tile-abc.webp', 'tile-zzz.webp'] })))[1], { missing: ['tile-zzz.webp'] })
  assert.equal((await json(post('/api/artifacts/missing', { names: ['../x'] })))[0], 400)
})

test('auth.enabled: true is accepted; tailscale mode without users is a 422 on the auth line', async () => {
  const rev = db.latestRev(), yaml = withNode('c') + 'auth: { enabled: true }\n'
  const [s, r] = await apply(yaml)
  assert.deepEqual([s, r.issues], [422, [{ line: yaml.split('\n').length - 1, path: 'auth.users', message: 'tailscale mode needs at least one login in users' }]])
  assert.equal(db.latestRev(), rev)
  assert.equal((await apply(withNode('c') + 'auth: { enabled: true, mode: password }\n'))[0], 200) // password mode needs no users
  assert.equal((await app.request('/api/state', { headers: { Authorization: 'Bearer api-tok-123456' } })).status, 200)
  assert.equal((await apply(withNode('c') + 'auth: { enabled: false }\n', { headers: { Authorization: 'Bearer api-tok-123456' } }))[0], 200) // back off, as the signed-in user
})

test('an apply error that echoes a secret is stored and logged as [secret:NAME]', async () => {
  const real = engine.apply, lines: string[] = [], err = console.error
  engine.apply = async () => { throw new Error('upstream said: bad token tok-abcdef123') }
  console.error = (m: string) => void lines.push(m)
  try {
    assert.equal((await apply(db.getRev(db.latestRev())!.yaml + 'secrets:\n  SG_TEST_TOKEN: {}\n'))[0], 200)
    await new Promise((r) => setTimeout(r, 50))
  } finally { engine.apply = real; console.error = err }
  assert.deepEqual(db.eventsAfter(0).filter((e) => e.type === 'apply.failed').map((e: any) => e.data.message), ['upstream said: bad token [secret:SG_TEST_TOKEN]'])
  assert.ok(lines.some((l) => l.includes('[secret:SG_TEST_TOKEN]')) && !lines.some((l) => l.includes('tok-abcdef123')))
})

test('with auth enabled, config changes need a user, and one signed in can still change them back', async () => {
  const on = withNode('c') + 'auth: { enabled: true, mode: tailscale, users: [Owner@example.com] }\n', who = { 'Tailscale-User-Login': 'owner@example.com' }
  assert.equal((await apply(on))[0], 200) // the change that turns it on is the last one without a user
  const rev = db.latestRev()
  assert.equal((await apply(withNode('h')))[0], 401)
  assert.equal((await json(post('/api/estates', estate)))[0], 401)
  assert.equal((await put('tile-nope.webp', 'x')).status, 401)
  assert.equal((await json(post('/api/artifacts/missing', { names: [] })))[0], 401)
  assert.equal((await json(app.request('/api/estates/last', { method: 'DELETE' })))[0], 401)
  assert.equal((await app.request('/api/state', { headers: { 'Tailscale-User-Login': 'intruder@example.com' } })).status, 403)
  assert.equal(db.latestRev(), rev)
  const off = on.replace('auth: { enabled: true,', 'auth: { enabled: false,'), baseRev = db.latestRev()
  const r = await app.request('/api/apply', { method: 'POST', headers: { ...who, 'Content-Type': 'application/json' }, body: JSON.stringify({ yaml: off, baseRev, planId: hash(`${baseRev}:${off}`), render: 'server' }) })
  assert.equal(r.status, 200)
  assert.equal((await app.request('/api/state')).status, 200)
})

test('an uploaded file is never served as a page, whatever its name', async () => {
  for (const name of ['page.html', 'x.constructor', 'x.toString']) {
    assert.equal((await app.request(`/a/${name}`, { method: 'PUT', body: '<script>1</script>' })).status, 200)
    const r = await app.request(`/a/${name}`)
    assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('x-content-type-options')], [200, 'application/octet-stream', 'nosniff'], name)
  }
})

test('serves the built app: assets cached for good, the page revalidated, deep links get the page, API and asset misses stay 404', async () => {
  const asset = await app.request('/assets/app-1a2b.js'), page = await app.request('/'), deep = await app.request('/some/deep/link')
  assert.deepEqual([asset.status, asset.headers.get('Cache-Control'), await asset.text()], [200, 'public, max-age=31536000, immutable', 'console.log(1)'])
  assert.deepEqual([page.status, page.headers.get('Cache-Control'), await page.text()], [200, 'no-cache', '<title>app</title>'])
  assert.deepEqual([deep.status, deep.headers.get('Cache-Control'), await deep.text()], [200, 'no-cache', '<title>app</title>'])
  assert.equal((await app.request('/favicon.svg')).headers.get('Cache-Control'), 'no-cache')
  for (const miss of ['/assets/nope.js', '/api/nope', '/a/nope.webp', '/x.js']) assert.equal((await app.request(miss)).status, 404, miss)
  assert.equal((await app.request('/', { method: 'POST' })).status, 404)
})

test('the manifest has its own type, and every icon it names is a PNG of the size it says', async () => {
  const r = await app.request('/manifest.webmanifest'), m = await r.json() as { id: string; start_url: string; scope: string; display: string; icons: { src: string; sizes: string; purpose?: string }[] }
  assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control')], [200, 'application/manifest+json', 'no-cache'])
  assert.deepEqual([m.id, m.start_url, m.scope, m.display], ['/', '/', '/', 'standalone'])
  assert.deepEqual(m.icons.map((i) => [i.sizes, i.purpose ?? 'any']), [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']])
  for (const { src, sizes } of [...m.icons, { src: '/apple-touch-icon.png', sizes: '180x180' }]) {
    const icon = await app.request(src), png = Buffer.from(await icon.arrayBuffer())
    assert.deepEqual([icon.headers.get('content-type'), `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`], ['image/png', sizes], src)
    if (/maskable|apple/.test(src)) assert.equal(png[25], 2, `${src} has no alpha channel`)
  }
})

test('health answers with the version and no auth', async () => {
  const [s, h] = await json(app.request('/api/health'))
  assert.deepEqual([s, h.ok, h.version], [200, true, JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version])
})

test('the server refuses a non-loopback address with auth off unless SITEGARDEN_INSECURE=1', async () => {
  await assert.rejects(start(0, '0.0.0.0'), /refusing to listen on 0\.0\.0\.0 with auth off/)
  const off = { enabled: false, mode: 'tailscale' }, ts = { enabled: true, mode: 'tailscale' }, pw = { enabled: true, mode: 'password' }
  assert.deepEqual(['127.0.0.1', 'localhost', '::1'].map((h) => listenIssue(h, off, false)), [null, null, null])
  assert.match(listenIssue('0.0.0.0', off, false)!, /SITEGARDEN_INSECURE=1/)
  assert.equal(listenIssue('0.0.0.0', off, true), null)
  assert.match(listenIssue('0.0.0.0', ts, false)!, /tailscale auth mode/) // the header would be forgeable off loopback
  assert.equal(listenIssue('127.0.0.1', ts, false), null)
  assert.equal(listenIssue('0.0.0.0', pw, false), null)
})

const nap = () => new Promise((r) => setTimeout(r, 5))
const status = async () => (await json(app.request('/api/status')))[1]

test('status: 503 while the server has no config yet, so a page asks again instead of showing no nodes', async () => {
  const script = `const { app } = await import('./server/app.ts'); (await import('./server/config.ts')).bootstrap(); const r = await app.request('/api/status'); console.log(r.status, r.headers.get('Cache-Control')); process.exit()`
  const out = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { cwd: root, encoding: 'utf8', env: { ...process.env, SITEGARDEN_DATA: fs.mkdtempSync(path.join(dir, 'fresh-')) }, stdio: ['ignore', 'pipe', 'ignore'] })
  assert.match(out, /^503 no-store$/m)
})

test('status: a node with no results is unknown with empty data; every node of the graph is there; demo is off', async () => {
  const s = await status()
  assert.deepEqual(s.nodes.a, { status: 'unknown', since: null, lastChecked: null, responseMs: null, history: [], checks: [] })
  assert.ok(['a', 'b'].every((id) => id in s.nodes))
  assert.equal(s.demo, false)
  assert.equal(s.lastEventId, db.lastEventId())
  assert.equal((await app.request('/api/status')).headers.get('Cache-Control'), 'no-store')
})

test('status: which sitegarden answers and since when', async () => {
  const { server } = await status()
  assert.equal(server.version, JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version)
  assert.ok(Math.abs(server.now - Date.now()) < 5000)
  assert.ok(server.startedAt <= Date.now() && server.startedAt > Date.now() - 3_600_000)
})

test('/api/config lists the loaded plugins next to the extensions', async () => {
  assert.deepEqual(await json(app.request('/api/config')), [200, { extensions: {}, plugins: ['essentials'] }])
})

// The status only counts checks the config runs; these two never fire during the test: the timers are not armed (a first check would come within 5 s).
const runs = () => {
  const timers = mock.method(globalThis, 'setTimeout', () => ({ unref() {} }))
  scheduler.set([{ id: 'a', type: 'repo' }, { id: 'b', type: 'site' }], ['http', 'other'].map((id) => ({ id, every: '1d', run: () => ({ status: 'ok' as const }) })))
  timers.mock.restore()
}

test('status: worst of the checks, history oldest first with 0 for failures, since from the trailing run, responseMs from the newest timed result', async () => {
  runs()
  db.saveSnapshot('a', 'http', 'down', 'boom'); await nap()
  db.saveSnapshot('a', 'http', 'ok', undefined, 120); await nap()
  db.saveSnapshot('a', 'other', 'ok'); await nap() // no ms and ok: not in the history
  db.saveSnapshot('a', 'http', 'ok', undefined, 90)
  const rows = db.history('a', 500), s = (await status()).nodes.a
  assert.deepEqual([s.status, s.history, s.responseMs, s.since, s.lastChecked], ['ok', [0, 120, 90], 90, rows[1].at, rows[3].at])
  assert.deepEqual(s.checks.map((c: { id: string; ms: number | null }) => [c.id, c.ms]), [['http', 90], ['other', null]])
  db.saveSnapshot('a', 'other', 'degraded', 'slow'); await nap()
  const t = (await status()).nodes.a
  assert.deepEqual([t.status, t.since, t.history], ['degraded', db.history('a', 500)[4].at, [0, 120, 90, 0]])
  db.saveSnapshot('a', 'http', 'down', 'boom', 700)
  assert.deepEqual([(await status()).nodes.a.status, (await status()).nodes.a.responseMs], ['down', null])
})

test('status: only the last 48 history points are returned', async () => {
  runs()
  for (let i = 1; i <= 60; i++) db.saveSnapshot('b', 'http', 'ok', undefined, i)
  const h = (await status()).nodes.b.history
  assert.deepEqual([h.length, h[0], h[47]], [48, 13, 60])
})

test('status: a check the config no longer runs does not count', async () => {
  runs()
  db.saveSnapshot('b', 'gone', 'down', 'old')
  assert.deepEqual((await status()).nodes.b.checks.map((c: { id: string }) => c.id), ['http'])
  scheduler.set([], [])
  assert.equal((await status()).nodes.b.status, 'unknown')
})

test('status: since is the true start after thousands of unchanged results', async () => {
  runs()
  db.saveSnapshot('b', 'http', 'down', 'boom')
  const { at } = db.history('b', 1)[0]
  await nap()
  for (let i = 0; i < 1500; i++) db.saveSnapshot('b', 'http', 'down', 'boom')
  const { status: now, since, history } = (await status()).nodes.b
  assert.deepEqual([now, since, history], ['down', at, Array(48).fill(0)])
})

test('status: untimed ok results of one check do not push out the history of another', async () => {
  runs()
  for (let i = 1; i <= 20; i++) db.saveSnapshot('b', 'http', 'ok', undefined, i)
  for (let i = 0; i < 100; i++) db.saveSnapshot('b', 'other', 'ok')
  const { history } = (await status()).nodes.b
  assert.deepEqual([history.length, history.slice(-20)], [48, Array.from({ length: 20 }, (_, i) => i + 1)])
})

test('/api/settings: versions, config revision, plugins with id, version and status only (never a failure reason or a path)', async () => {
  const rec = { id: 'broken', dir: '/srv/secret-dir', version: '0.0.0', status: 'failed' as const, error: 'boom: /srv/secret-dir/x.js' }
  host.plugins().push(rec)
  try {
    const [s, b] = await json(app.request('/api/settings'))
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    assert.equal(s, 200)
    assert.deepEqual([b.version, b.sdk, b.demo, b.config.rev], [pkg.version, SDK_VERSION, false, db.latestRev()])
    assert.deepEqual(Object.keys(b.config).sort(), ['at', 'rev', 'source'])
    assert.deepEqual([b.readOnly, b.signIn], [false, { mode: 'off', user: null, by: null }])
    assert.deepEqual(b.plugins.find((p: any) => p.id === 'broken'), { id: 'broken', version: '0.0.0', status: 'failed' })
    assert.ok(b.plugins.every((p: any) => !('error' in p) && !('dir' in p)))
    assert.ok(!JSON.stringify(b).includes('secret-dir'))
  } finally { host.plugins().splice(host.plugins().indexOf(rec), 1) }
})

test('/api/update: takes JSON only, validates the switch, and refuses while updates are off', async () => {
  const [, info] = await json(app.request('/api/update'))
  assert.deepEqual([info.enabled, info.latest, info.available, info.auto], [false, null, false, false])
  assert.equal((await app.request('/api/update', { method: 'POST', body: '{"version":"9.9.9"}', headers: { 'Content-Type': 'text/plain' } })).status, 415)
  assert.equal((await post('/api/update', { version: '9.9.9' })).status, 409)
  assert.equal((await app.request('/api/update/check', { method: 'POST', body: '{}', headers: { 'Content-Type': 'text/plain' } })).status, 415)
  assert.equal((await post('/api/update/check', {})).status, 200)
  const put = (body: unknown) => app.request('/api/update', { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
  assert.equal((await put({ auto: 'yes' })).status, 400)
  assert.equal((await put({ auto: true })).status, 200)
  assert.equal((await json(app.request('/api/update')))[1].auto, true)
  await put({ auto: false })
})

test('api tokens: the value is returned once, only its hash is stored, it works as a bearer and revoking ends it; names are validated', async () => {
  assert.equal((await post('/api/tokens', { name: '  ' })).status, 400)
  assert.equal((await post('/api/tokens', { name: 'x'.repeat(65) })).status, 400)
  assert.equal((await post('/api/tokens', {})).status, 400)
  const [s, t] = await json(post('/api/tokens', { name: ' ci ' }))
  assert.deepEqual([s, t.name, /^sg_[\w-]{43}$/.test(t.token)], [201, 'ci', true])
  const [, list] = await json(app.request('/api/tokens'))
  assert.deepEqual(Object.keys(list[0]).sort(), ['created', 'id', 'last_used', 'name'])
  assert.ok(!JSON.stringify(list).includes(t.token))
  assert.equal(db.tokenByHash(createHash('sha256').update(t.token).digest('hex'))?.name, 'ci')
  assert.equal((await app.request('/api/tokens/999', { method: 'DELETE' })).status, 404)
  assert.equal((await app.request(`/api/tokens/${t.id}`, { method: 'DELETE' })).status, 204)
  assert.deepEqual((await json(app.request('/api/tokens')))[1], [])
})

test('with auth on: a generated token works on the API but gets 403 on token routes; the env token and a signed-in user manage them; nobody gets 401', async () => {
  const yaml = base + 'auth: { enabled: true, mode: tailscale, users: [Owner@example.com] }\n', who = { 'Tailscale-User-Login': 'owner@example.com' }, env = { Authorization: 'Bearer api-tok-123456' }
  const rev = db.latestRev()
  db.storeRev(rev, yaml, 'test') // direct: authConfig() follows the latest revision
  try {
    const mk = (headers: Record<string, string>) => app.request('/api/tokens', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'bot' }) })
    const made = await (await mk(env)).json() as { id: number; token: string }
    const gen = { Authorization: `Bearer ${made.token}` }
    assert.equal((await app.request('/api/state', { headers: gen })).status, 200)
    assert.equal((await mk(gen)).status, 403)
    assert.equal((await app.request('/api/tokens', { headers: gen })).status, 403)
    assert.equal((await app.request(`/api/tokens/${made.id}`, { method: 'DELETE', headers: gen })).status, 403)
    assert.equal((await mk({})).status, 401)
    assert.equal((await app.request('/api/settings')).status, 401)
    const me = async (headers: Record<string, string>) => ((await (await app.request('/api/settings', { headers })).json()) as any).signIn
    assert.deepEqual([await me(who), await me(gen), await me(env)], [{ mode: 'tailscale', user: 'owner@example.com', by: 'tailscale' }, { mode: 'tailscale', user: 'bot', by: 'token' }, { mode: 'tailscale', user: 'api', by: 'server' }])
    const mine = await (await mk(who)).json() as { id: number }
    assert.equal((await app.request('/api/tokens', { headers: who })).status, 200)
    assert.equal((await app.request(`/api/tokens/${mine.id}`, { method: 'DELETE', headers: who })).status, 204)
    assert.equal((await app.request(`/api/tokens/${made.id}`, { method: 'DELETE', headers: env })).status, 204)
    assert.equal((await app.request('/api/state', { headers: gen })).status, 401) // revoked
  } finally { db.storeRev(db.latestRev(), base, 'test') }
})

const { push } = await import('./app')
const { createECDH } = await import('node:crypto')
const subscription = (endpoint = 'https://push.example/secret-path') => { const e = createECDH('prime256v1'); e.generateKeys(); return { endpoint, keys: { p256dh: e.getPublicKey('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } } }

test('/api/push: subscribe, list, remove; the endpoint and the private key are never in an answer; internal addresses are refused', async () => {
  const phone = 'Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0.0.0 Mobile Safari/537.36'
  const sub = (body: unknown, type = 'application/json') => app.request('/api/push', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': type, 'User-Agent': phone } })
  const [, empty] = await json(app.request('/api/push'))
  assert.deepEqual([empty.devices, Buffer.from(empty.key, 'base64url').length], [[], 65])
  assert.equal((await sub(subscription(), 'text/plain')).status, 415)
  for (const bad of [null, [], {}, { ...subscription(), endpoint: 'http://push.example/x' }, ...['https://169.254.169.254/latest', 'https://10.0.0.5/', 'https://[::1]/', 'https://localhost/', 'https://box:22/'].map((u) => subscription(u))]) assert.equal((await sub(bad)).status, 400, JSON.stringify(bad))
  assert.equal((await sub({ ...subscription(), pad: 'x'.repeat(9000) })).status, 413)
  const [s, { id }] = await json(sub(subscription()))
  assert.equal(s, 200)
  const text = await (await app.request('/api/push')).text(), { privateKey } = db.kv('_push').get('vapid') as { privateKey: string }
  assert.deepEqual(JSON.parse(text).devices.map((d: any) => [d.id, d.label, d.last_ok]), [[id, 'Chrome on Android', null]])
  assert.ok(!text.includes('secret-path') && !text.includes(privateKey))
  assert.equal((await app.request('/api/push/999', { method: 'DELETE' })).status, 404)
  assert.equal((await app.request(`/api/push/${id}`, { method: 'DELETE' })).status, 204)
  assert.deepEqual((await json(app.request('/api/push')))[1].devices, [])
})

test('/api/push with auth on: a signed-in user sees and removes only their own devices; no bearer token may touch them; nobody gets 401', async () => {
  const as = (u: string) => ({ 'Tailscale-User-Login': u }), rev = db.latestRev()
  db.storeRev(rev, base + 'auth: { enabled: true, mode: tailscale, users: [Owner@example.com, two@example.com] }\n', 'test')
  try {
    const call = (method: string, url: string, headers: Record<string, string>, body?: unknown) => app.request(url, { method, headers: { ...headers, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const { id } = await (await call('POST', '/api/push', as('owner@example.com'), subscription('https://push.example/o'))).json() as { id: number }
    const { token } = await (await call('POST', '/api/tokens', as('owner@example.com'), { name: 'bot' })).json() as { token: string }
    for (const [headers, want] of [[{ Authorization: `Bearer ${token}` }, 403], [{ Authorization: 'Bearer api-tok-123456' }, 403], [{}, 401]] as [Record<string, string>, number][])
      for (const [m, u, b] of [['GET', '/api/push'], ['POST', '/api/push', subscription()], ['DELETE', `/api/push/${id}`], ['POST', `/api/push/${id}/test`, {}]] as [string, string, unknown?][]) assert.equal((await call(m, u, headers, b)).status, want, `${m} ${u}`)
    assert.deepEqual((await json(call('GET', '/api/push', as('two@example.com'))))[1].devices, [])
    assert.equal((await call('DELETE', `/api/push/${id}`, as('two@example.com'))).status, 404)
    assert.equal((await call('POST', `/api/push/${id}/test`, as('two@example.com'), {})).status, 404)
    assert.deepEqual((await json(call('GET', '/api/push', as('OWNER@example.com'))))[1].devices.map((d: any) => d.id), [id])
    assert.equal(push.any(), true)
    db.storeRev(db.latestRev(), base + 'auth: { enabled: true, mode: tailscale, users: [two@example.com] }\n', 'test')
    assert.equal(push.any(), false) // no longer allowed in: no longer told
  } finally { db.storeRev(db.latestRev(), base, 'test') }
  for (const d of push.devices(null)) push.remove(null, d.id)
})

test('the push client follows no redirect, and a test takes JSON only', async () => {
  assert.deepEqual(clients.filter((c) => c.id === 'push'), [{ id: 'push', hops: 0 }])
  assert.equal((await app.request('/api/push/1/test', { method: 'POST', body: '{}', headers: { 'Content-Type': 'text/plain' } })).status, 415)
})

test('/api/details: only what an active check says about its node, with secrets redacted', async () => {
  const details = (n: { id: string }) => ({ of: n.id, note: 'tok-abcdef123' }), off = host.checks, def = { id: 'x', every: '1d', run: () => undefined, details }
  host.checks = () => [def]
  secrets.value('SG_TEST_TOKEN') // used once: known from here on
  try {
    const get = (check: string, node?: string) => app.request(`/api/details/${check}${node === undefined ? '' : `?node=${encodeURIComponent(node)}`}`)
    assert.equal((await get('x', 'a')).status, 404) // not running
    scheduler.set([{ id: 'a', type: 'repo' }], [def])
    const r = await get('x', 'a')
    assert.deepEqual([r.status, r.headers.get('Cache-Control')], [200, 'no-store'])
    assert.deepEqual(await r.json(), { of: 'a', note: '[secret:SG_TEST_TOKEN]' })
    for (const [c, n] of [['x'], ['x', 'b'], ['x', 'nope'], ['y', 'a'], ['http', 'a']]) assert.equal((await get(c, n)).status, 404)
  } finally { host.checks = off; scheduler.set([], []) }
})

test('/api/plugins/:id turns a bundled plugin on and off in the config, keeps the rest of it, and knows no other name', async () => {
  const put = (id: string, body: unknown, headers = {}) => app.request(`/api/plugins/${id}`, { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } })
  const offer = async () => (await json(app.request('/api/settings')))[1].offers.find((o: any) => o.id === 'github'), before = db.latestRev(), rests = db.getRev(before)!.yaml
  assert.deepEqual([(await offer()).on, (await offer()).secrets], [false, [{ name: 'GITHUB_READ', state: 'missing' }, { name: 'GITHUB_DEPLOY', state: 'missing' }]])
  for (const id of ['nope', 'mock', '..%2Fmock', 'essentials']) assert.equal((await put(id, { on: true })).status, 404, id)
  for (const b of [null, {}, { on: 'yes' }]) assert.equal((await put('github', b)).status, 400)
  assert.equal((await put('github', { on: true }, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal(db.latestRev(), before)
  assert.equal((await put('github', { on: true })).status, 200)
  assert.equal(db.latestRev(), before + 1)
  assert.deepEqual([(await offer()).on, host.plugins().map((p) => [p.id, p.status])], [true, [['essentials', 'loaded'], ['github', 'loaded']]])
  assert.deepEqual((await json(app.request('/api/config')))[1].plugins, ['essentials', 'github'])
  assert.equal((await put('github', { on: true })).status, 200)
  assert.equal(db.latestRev(), before + 1) // nothing to change
  assert.equal((await put('github', { on: false })).status, 200)
  const flat = (y: string) => y.replace(/[\[\]\s]/g, '')
  assert.equal(flat(db.getRev(before + 2)!.yaml), flat(rests))
  assert.ok(!JSON.stringify(await json(app.request('/api/settings'))).includes(root))
})

test('/api/plugins/:id: an empty `plugins:` is filled, keeping its comment; a stored config that is already invalid is named as the reason', async () => {
  const put = (on: boolean) => json(app.request('/api/plugins/github', { method: 'PUT', body: JSON.stringify({ on }), headers: { 'Content-Type': 'application/json' } }))
  const { setPlugin } = await import('./config'), dir = path.join(root, 'plugins/github')
  for (const empty of ['plugins:\n', 'plugins: # mine\n', 'plugins:\n  # mine\n', 'plugins: []\n', '']) for (const on of [true, false]) {
    const out = setPlugin(`${empty}nodes: []\n`, dir, on)
    assert.equal(out.includes('/plugins/github') || out.includes('./plugins'), on, out)
    assert.equal(out.includes('# mine'), empty.includes('# mine'), out)
  }
  const kept = db.getRev(db.latestRev())!.yaml
  try {
    for (const bad of [kept.replace('to: b', 'to: nope'), kept.replace(/^plugins:.*$/m, 'plugins: nope'), 'plugins: [\n']) {
      db.storeRev(db.latestRev(), bad, 'test')
      const at = db.latestRev(), [s, b] = await put(true)
      // a config nobody can read has auth on with nobody allowed
      if (bad === 'plugins: [\n') assert.equal(s, 401)
      else assert.deepEqual([s, b.error, b.issues.length > 0], [422, 'stored config is invalid', true], bad)
      assert.equal(db.latestRev(), at)
    }
  } finally { db.storeRev(db.latestRev(), kept, 'test') }
})

test('with auth on, details need a sign-in and plugins one who may manage: not a generated token', async () => {
  const who = { 'Tailscale-User-Login': 'owner@example.com' }, rev = db.latestRev(), kept = db.getRev(rev)!.yaml
  db.storeRev(rev, base + 'auth: { enabled: true, mode: tailscale, users: [Owner@example.com] }\n', 'test')
  try {
    const call = (method: string, url: string, headers: Record<string, string>, body?: unknown) => app.request(url, { method, headers: { ...headers, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    const { id, token } = await (await call('POST', '/api/tokens', who, { name: 'bot' })).json() as { id: number; token: string }, at = db.latestRev()
    assert.equal((await call('GET', '/api/details/github?node=a', {})).status, 401)
    assert.equal((await call('GET', '/api/details/github?node=a', who)).status, 404)
    assert.equal((await call('PUT', '/api/plugins/github', {}, { on: true })).status, 401)
    assert.equal((await call('PUT', '/api/plugins/github', { Authorization: `Bearer ${token}` }, { on: true })).status, 403)
    assert.equal(db.latestRev(), at)
    await call('DELETE', `/api/tokens/${id}`, who)
  } finally { db.storeRev(db.latestRev(), kept, 'test') }
})

test('results on the event bus reach the alerts, and what was sent is stored', async () => {
  const [, { id }] = await json(post('/api/push', subscription('https://push.invalid/x'))), down = () => bus.emit('check.result', { node: 'b', check: 'http', status: 'down' })
  down()
  bus.emit('node.status', { node: 'b', status: 'down', from: 'ok', since: Date.now() })
  assert.equal(db.alert('b')?.state, 'pending')
  down()
  assert.equal(db.alert('b')?.state, 'sent')
  push.remove(null, id); db.removeAlert('b')
})

test('a test that cannot be delivered says so, and the log does not name the endpoint', async () => {
  const [, { id }] = await json(post('/api/push', subscription('https://localtest.invalid/secret-path'))), lines: string[] = [], warn = console.warn
  console.warn = (m: string) => void lines.push(m)
  try { assert.deepEqual(await json(post(`/api/push/${id}/test`, {})), [502, { error: 'unreachable' }]) } finally { console.warn = warn }
  assert.equal(lines.length, 1)
  assert.ok(lines[0].includes('localtest.invalid') && !lines[0].includes('secret-path'))
  push.remove(null, id)
})

test('the token value and the env token never reach the log', async () => {
  const lines: string[] = [], info = console.log
  console.log = (...a: unknown[]) => void lines.push(a.join(' '))
  let t = { token: '', id: 0 }
  try { t = await (await post('/api/tokens', { name: 'quiet' })).json() as typeof t; await app.request(`/api/tokens/${t.id}`, { method: 'DELETE' }) } finally { console.log = info }
  assert.ok(lines.some((l) => l.includes('token "quiet" created')))
  assert.ok(lines.every((l) => !l.includes(t.token) && !l.includes('api-tok-123456')))
})

test('a reload forgets the outages of nodes that are gone, and closing the server stops alerts and push', async () => {
  for (const node of ['b', 'gone']) db.setAlert({ node, state: 'sent', at: Date.now(), grp: null })
  await apply(withNode('kept'))
  assert.deepEqual(db.alerts().map((a) => a.node), ['b'])
  db.removeAlert('b')
  const stopped: string[] = []
  for (const [name, x] of [['alerts', alerts], ['push', push]] as const) { const stop = x.stop; x.stop = () => { stopped.push(name); stop() } }
  ;(await start(0)).close()
  assert.deepEqual(stopped, ['alerts', 'push'])
})
