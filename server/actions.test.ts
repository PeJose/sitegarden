import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { DEPLOY_TOKEN, TOKEN, fakeGithub, repo, run } from '../plugins/github/fake'

// Every way to start or change something, against the real app and a made-up GitHub.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-act-')), root = path.join(import.meta.dirname, '..')
Object.assign(process.env, { SITEGARDEN_DATA: dir, SITEGARDEN_CONFIG: path.join(dir, 'sitegarden.yaml'), SITEGARDEN_UPDATES: 'off', SITEGARDEN_API_TOKEN: 'api-tok-123456', GITHUB_READ: TOKEN, GITHUB_DEPLOY: DEPLOY_TOKEN })
const base = `world: { seed: t }
plugins: ['${root}/plugins/essentials', '${root}/plugins/github']
groups: [{ id: g, label: g }]
nodes:
  # the shop
  - { id: r, type: repo, group: g, repo: acme/fernhill, deploy: { workflow: deploy.yml, ref: main } }
  - { id: s, type: site, group: g }
  - { id: bare, type: repo, group: g, repo: acme/notes }
  - { id: fake, type: repo, group: g, repo: acme/fernhill, mock: {}, deploy: { workflow: deploy.yml, ref: main } }
edges: [{ from: r, to: s, type: deploy }]
`
const AUTH = 'auth: { enabled: true, mode: tailscale, users: [owner@example.com] }\n'
fs.writeFileSync(process.env.SITEGARDEN_CONFIG!, base + AUTH)
const flow = { id: 2, name: 'Deploy', path: '.github/workflows/deploy.yml', state: 'active' }, D = { workflow_id: 2, name: 'Deploy', path: flow.path }
const { bootstrap, db, flows, http } = await import('./config')
let gh = fakeGithub({})
const fresh = () => { gh = fakeGithub({ 'acme/fernhill': repo({ workflows: [flow], runs: [run(20, D)] }), 'acme/notes': repo({ workflows: [flow], files: { 'deploy.yml': 'on: workflow_dispatch' }, runs: [] }) }); gh.limit = gh.left = 5000 }
fresh()
http.forPlugin = (() => (url: string, init?: object) => gh.http(url, init)) as never
const { app, audit, engine, isOn, mode, scheduler, start } = await import('./app')
engine.apply = async () => ({ rendered: {}, tiles: 0, ms: 0, first: 0, aborted: false })
bootstrap()
const server = await start(0)
await new Promise((r) => setTimeout(r, 200))
after(() => { server.close(); db.close() })

const OWNER = { 'Tailscale-User-Login': 'owner@example.com' }, API = { Authorization: 'Bearer api-tok-123456' }
const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = OWNER): Promise<[number, any]> => {
  const r = await app.request(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), t = await r.text()
  try { return [r.status, JSON.parse(t)] } catch { return [r.status, t] }
}
const act = (id: string, body: unknown, headers?: Record<string, string>) => call('POST', `/api/actions/${id}`, body, headers)
const writes = () => gh.log.filter((l) => l.method)
// The tests build on each other, in this order.
beforeEach(() => { gh.log.length = 0 })
const last = () => { const [e] = audit.list(1); return [e.who, e.action, e.target, e.result] }
const [, { token: bot }] = await call('POST', '/api/tokens', { name: 'bot' })
const BOT = { Authorization: `Bearer ${bot}` }
const ACTIONS = ['deploy', 'rerun', 'cancel', 'deploy-options', 'deploy-setup']

test('who may act: nobody without a sign-in, no generated token, no other login; the server token deploys but does not choose', async () => {
  for (const a of ACTIONS) {
    assert.equal((await act(a, { node: 'r', run: 20 }, {}))[0], 401, a)
    assert.equal((await act(a, { node: 'r', run: 20 }, BOT))[0], 403, a)
    assert.equal((await act(a, { node: 'r', run: 20 }, { 'Tailscale-User-Login': 'intruder@example.com' }))[0], 403, a)
    assert.deepEqual(audit.list(1).map((e) => [e.who, e.action, e.result]), [['token:bot', a, 'refused']])
  }
  for (const a of ['deploy-options', 'deploy-setup']) assert.equal((await act(a, { node: 'r', choice: null }, API))[0], 403, a)
  assert.equal((await call('GET', '/api/audit', undefined, BOT))[0], 403)
  assert.equal((await call('GET', '/api/audit', undefined, {}))[0], 401)
  assert.deepEqual(writes(), [])
})

test('JSON only, from our own page only, and nothing in it but a node, a run and a choice', async () => {
  assert.equal((await act('deploy', { node: 'r' }, { ...OWNER, 'Content-Type': 'text/plain' }))[0], 415)
  assert.equal((await act('deploy', 'node=r', { ...OWNER, 'Content-Type': 'application/x-www-form-urlencoded' }))[0], 415)
  for (const site of ['cross-site', 'same-site']) for (const [m, u] of [['POST', '/api/actions/deploy'], ['POST', '/api/apply'], ['POST', '/api/estates'], ['DELETE', '/api/estates/last'], ['POST', '/api/tokens']]) assert.equal((await call(m, u, { node: 'r' }, { ...OWNER, 'Sec-Fetch-Site': site }))[0], 403, `${site} ${u}`)
  assert.equal((await call('POST', '/api/apply', { yaml: 'x' }, { ...OWNER, 'Content-Type': 'text/plain' }))[0], 415)
  for (const b of ['', '[]', 'null', '1', {}, { node: 1 }, { node: 'r', ref: 'dev' }, { node: 'r', workflow: 'x.yml' }, { node: 'r', inputs: {} }, { node: 'r', repo: 'a/b' }, { node: 'r', run: '20' }, { node: 'r', run: -1 }, { node: 'r', run: 1.5 }, { node: 'r', choice: 5 }]) assert.equal((await act('deploy', b))[0], 400, JSON.stringify(b))
  assert.equal((await act('deploy', { node: 'r', choice: 'x'.repeat(3000) }))[0], 413)
  assert.deepEqual([(await act('deploy', { node: 'nope' }))[0], (await act('nope', { node: 'r' }))[0], (await act('constructor', { node: 'r' }))[0]], [404, 404, 404])
  assert.deepEqual([(await act('deploy', { node: 's' }))[0], (await act('deploy', { node: 'bare' }))[0], (await act('deploy', { node: 'fake' }))[0]], [422, 422, 422])
  for (const u of ['/api/actions/deploy', '/api/actions/deploy?node=r']) assert.equal((await call('GET', u))[0], 404)
  assert.deepEqual(gh.log.filter((l) => l.method), [])
})

test('a deploy: the answer, the audit log, the flow, both ends; a second one and forged runs are refused', async () => {
  const [s, r] = await act('deploy', { node: 'r' }, { ...API, 'Sec-Fetch-Site': 'none' })
  assert.deepEqual([s, r], [200, { say: 'Deploy started (run 1000).', lost: false }])
  assert.deepEqual(last(), ['api', 'deploy', 'acme/fernhill deploy.yml on main, run 1000', 'done'])
  assert.deepEqual(writes().map((w) => [w.path, w.body]), [['/repos/acme/fernhill/actions/workflows/deploy.yml/dispatches', '{"ref":"main","return_run_details":true}']])
  const [, st] = await call('GET', '/api/status')
  assert.deepEqual(st.flows.map((f: any) => [f.kind, f.node, f.to, f.edgeId]), [['deploy', 'r', 's', 'r>s']])
  assert.deepEqual(db.eventsAfter(0).filter((e) => e.type === 'flow.started').map((e) => (e.data as any).edgeId), ['r>s'])
  await new Promise((r) => setTimeout(r, 50))
  assert.equal((await call('GET', '/api/status'))[1].nodes.r.status, 'working')
  assert.equal(st.nodes.s.status, 'unknown') // the site's own status is left alone
  const twice = await Promise.all([act('deploy', { node: 'r' }), act('deploy', { node: 'r' })])
  assert.deepEqual(twice.map((x) => x[0]), [409, 409])
  for (const run of [77, 999]) for (const a of ['cancel', 'rerun']) assert.equal((await act(a, { node: 'r', run }))[0], 422)
  assert.equal(writes().length, 1)
  assert.deepEqual(last().slice(1), ['rerun', 'acme/fernhill deploy.yml on main, run 999', 'refused'])
  const [, d] = await call('GET', '/api/details/deploy?node=r')
  assert.deepEqual([d.workflow, d.ref, d.why], ['deploy.yml', 'main', null])
  assert.equal((await call('GET', '/api/details/deploy?node=bare'))[0], 404)
})

test('neither token leaves the server: not in answers, events, the log, the database', async () => {
  gh.write = { status: 422, body: JSON.stringify({ message: `bad ${DEPLOY_TOKEN} and ${TOKEN}` }) }
  const lines: string[] = [], real = [console.log, console.warn, console.error]
  console.log = console.warn = console.error = (...a: unknown[]) => void lines.push(a.join(' '))
  const [s, r] = await act('cancel', { node: 'r', run: 1000 })
  ;[console.log, console.warn, console.error] = real
  assert.equal(s, 422) // not seen in the list yet: refused before anything was sent
  const texts = [JSON.stringify(r), lines.join(), JSON.stringify(audit.list(500)), JSON.stringify(db.eventsAfter(0)), ...await Promise.all(['/api/audit', '/api/settings', '/api/status', '/api/details/deploy?node=r', '/api/details/github?node=r'].map(async (u) => JSON.stringify(await call('GET', u))))]
  for (const t of texts) assert.ok(!t.includes(TOKEN) && !t.includes(DEPLOY_TOKEN))
  assert.ok(gh.log.filter((l) => !l.method).every((l) => l.auth === 'Bearer ${secret:GITHUB_READ}'))
  gh.write = 'works'
  const { createSecrets } = await import('./core/secrets')
  const sec = createSecrets({ GITHUB_DEPLOY: DEPLOY_TOKEN }); sec.state('GITHUB_DEPLOY')
  assert.equal(sec.redact(`x ${DEPLOY_TOKEN}`), 'x [secret:GITHUB_DEPLOY]') // known as soon as anyone asks whether it is set
})

test('choosing the workflow: a signed-in person, from the list, as a new revision that keeps the rest of the file', async () => {
  const rev = db.latestRev()
  assert.equal((await act('deploy-setup', { node: 'bare', choice: 'deploy.yml' }))[0], 422)
  const [s, o] = await act('deploy-options', { node: 'bare' })
  assert.deepEqual([s, o.data], [200, { branch: 'main', workflows: [{ file: 'deploy.yml', name: 'Deploy', why: null }] }])
  for (const choice of ['evil.yml', '../../x', 'deploy.yml\n']) assert.equal((await act('deploy-setup', { node: 'bare', choice }))[0], 422)
  assert.equal(db.latestRev(), rev)
  assert.equal((await act('deploy-setup', { node: 'bare', choice: 'deploy.yml' }))[0], 200)
  assert.deepEqual([db.latestRev(), last()], [rev + 1, ['owner@example.com', 'deploy-setup', 'acme/notes deploy.yml on main', 'done']])
  const yaml = db.getRev(rev + 1)!.yaml
  assert.ok(yaml.includes('# the shop') && /id: bare.*deploy: \{ kind: workflow_dispatch, workflow: deploy\.yml, ref: main \}/.test(yaml))
  assert.equal((await call('GET', '/api/details/deploy?node=bare'))[0], 200)
  assert.equal((await act('deploy-setup', { node: 'bare', choice: null }))[0], 200)
  assert.ok(!/id: bare.*deploy/.test(db.getRev(db.latestRev())!.yaml))
  assert.equal((await call('GET', '/api/details/deploy?node=bare'))[0], 404)
  assert.equal(flows.active().length, 1) // the config was read again meanwhile: the running deploy goes on
})

test('`deploy:` in the config: checked with its line, harmless without the plugin, not sent to the browser with the map', async () => {
  const { validate, toRenderConfig } = await import('./config'), yaml = db.getRev(db.latestRev())!.yaml
  for (const bad of ['{ workflow: ../x.yml, ref: main }', '{ workflow: deploy, ref: main }', '{ workflow: d.yml }', '{ workflow: d.yml, ref: "a b" }', '{ workflow: d.yml, ref: -x }', '{ workflow: d.yml, ref: a..b }', '{ workflow: d.yml, ref: main, inputs: {} }', '{ kind: repository_dispatch, workflow: d.yml, ref: main }'])
    await assert.rejects(validate(base.replace('{ workflow: deploy.yml, ref: main }', bad)), bad)
  for (const ref of ['main', 'release/1.2', 'feature/#12-x', 'v1']) await validate(base.replace('ref: main', `ref: "${ref}"`))
  const g = await validate(yaml.replace(/, *'[^']*plugins\/github'/, ''))
  assert.ok(!JSON.stringify(toRenderConfig(g)).includes('deploy.yml'))
})

test('the other management actions are recorded too, harmless ones are not', async () => {
  const n = audit.list(500).length
  await call('POST', '/api/refresh', {}); await call('POST', '/api/want', { theme: 'light', tiles: [] }); await call('POST', '/api/plan', { yaml: 'x', baseRev: 1 }); await call('GET', '/api/status'); await call('POST', '/api/update/check', {})
  assert.equal(audit.list(500).length, n)
  const [, { id }] = await call('POST', '/api/tokens', { name: 'ci' })
  assert.deepEqual(last(), ['owner@example.com', 'token.create', 'ci', 'done'])
  await call('DELETE', `/api/tokens/${id}`)
  assert.deepEqual(last(), ['owner@example.com', 'token.revoke', 'ci', 'done'])
  await call('PUT', '/api/update', { auto: false })
  assert.deepEqual(last(), ['owner@example.com', 'update.auto', 'off', 'done'])
  await call('POST', '/api/update', { version: '9.9.9' })
  assert.deepEqual(last(), ['owner@example.com', 'update', '', 'refused'])
  await call('POST', '/api/estates', { id: 'e', label: 'e', nodes: [], edges: [] })
  assert.deepEqual(last(), ['owner@example.com', 'estate.plant', 'e', 'done'])
  await call('DELETE', '/api/estates/last')
  assert.deepEqual(last(), ['owner@example.com', 'estate.remove', 'e', 'done'])
  await call('POST', '/api/apply', { yaml: '', baseRev: 0, render: 'server' })
  assert.deepEqual(last().slice(1), ['config.apply', '', 'refused'])
  await call('POST', '/api/something-new', {})
  assert.deepEqual(last().slice(1), ['other', '', 'refused'])
  const [, a] = await call('GET', '/api/audit')
  assert.deepEqual([a.readOnly, a.entries.length], [false, Math.min(50, audit.list(500).length)])
})

test('read-only mode: the server refuses every action, also one it does not know, and records it; looking still works', async () => {
  mode.readOnly = true
  try {
    const rev = db.latestRev(), tokens = db.tokens().length
    for (const [m, u, b] of [...ACTIONS.map((a) => ['POST', `/api/actions/${a}`, { node: 'r', run: 1000, choice: null }]), ['POST', '/api/tokens', { name: 'x' }], ['DELETE', '/api/tokens/1'], ['POST', '/api/update', { version: '1.0.0' }], ['PUT', '/api/update', { auto: true }], ['POST', '/api/apply', {}], ['PUT', '/api/plugins/github', { on: false }], ['POST', '/api/estates', {}], ['DELETE', '/api/estates/last'], ['PUT', '/a/x.webp', 'x'], ['PATCH', '/api/later', {}]] as [string, string, unknown?][])
      for (const h of [OWNER, API, BOT]) { const [s, r] = await call(m, u, b, h); assert.deepEqual([s, /read-only/.test(r.error)], [403, true], `${m} ${u}`) }
    assert.deepEqual([db.latestRev(), db.tokens().length, writes()], [rev, tokens, []])
    assert.equal(audit.list(1)[0].detail, 'read-only mode')
    for (const [m, u, b] of [['GET', '/api/status'], ['GET', '/api/audit'], ['GET', '/api/settings'], ['GET', '/api/tokens'], ['POST', '/api/refresh', { node: 's' }], ['POST', '/api/want', { theme: 'light', tiles: [] }], ['GET', '/api/push'], ['POST', '/api/update/check', {}]] as [string, string, unknown?][]) assert.equal((await call(m, u, b))[0], 200, u)
    assert.equal((await call('DELETE', '/api/push/999'))[0], 404)
    assert.equal((await call('GET', '/api/status'))[1].readOnly, true)
  } finally { mode.readOnly = false }
})

test('SITEGARDEN_READ_ONLY: anything but an empty value and a clear no turns it on', () => {
  assert.deepEqual(['1', 'true', 'yes', ' ON '].map(isOn), [true, true, true, true])
  assert.deepEqual([undefined, '', '0', 'false', 'Off', 'no'].map(isOn), [false, false, false, false, false, false])
})

test('demo mode never reaches GitHub', async () => {
  const yaml = db.getRev(db.latestRev())!.yaml
  db.storeRev(db.latestRev(), yaml, 'test')
  const { host } = await import('./config'), real = host.plugins
  host.plugins = () => [...real(), { id: 'mock', dir: '', version: '1', status: 'loaded' }]
  try {
    for (const a of ACTIONS) { const [s, r] = await act(a, { node: 'r', run: 1000 }); assert.deepEqual([s, /demo mode/.test(r.error)], [409, true]) }
    assert.deepEqual(gh.log, [])
  } finally { host.plugins = real }
})

test('when the deploy ends the site is checked at once, and a site that fails meanwhile is not told about', async () => {
  assert.equal(flows.arriving('s'), true)
  const asked: string[] = [], recheck = scheduler.recheck
  scheduler.active = () => new Set(['http#0@s', 'deploy@r'])
  scheduler.recheck = (k) => void asked.push(k)
  flows.finish(flows.active()[0].id, 'r', 'ok')
  scheduler.recheck = recheck
  assert.deepEqual([asked, flows.arriving('s')], [['http#0@s'], false])
})
