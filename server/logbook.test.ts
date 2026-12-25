import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { DEPLOY_TOKEN, TOKEN, fakeGithub, repo, run } from '../plugins/github/fake'

// The lists of what happened and how the server is, against the real app and a made-up GitHub.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-log-')), root = path.join(import.meta.dirname, '..')
Object.assign(process.env, { SITEGARDEN_DATA: dir, SITEGARDEN_CONFIG: path.join(dir, 'sitegarden.yaml'), SITEGARDEN_UPDATES: 'off', SITEGARDEN_API_TOKEN: 'api-tok-123456', GITHUB_READ: TOKEN, GITHUB_DEPLOY: DEPLOY_TOKEN })
fs.writeFileSync(process.env.SITEGARDEN_CONFIG!, `world: { seed: t }
plugins: ['${root}/plugins/essentials', '${root}/plugins/github']
groups: [{ id: g, label: g }, { id: h, label: h }]
nodes:
  - { id: r, type: repo, group: g, repo: acme/fernhill, deploy: { workflow: deploy.yml, ref: main } }
  - { id: s, type: site, group: g }
  - { id: lone, type: site, group: g }
edges: [{ from: r, to: s, type: deploy }]
auth: { enabled: true, mode: tailscale, users: [owner@example.com] }
`)
const D = { workflow_id: 2, name: 'Deploy', path: '.github/workflows/deploy.yml' }
const { db, http } = await import('./config')
db.storeRev(0, fs.readFileSync(process.env.SITEGARDEN_CONFIG!, 'utf8'), 'bootstrap') // as after an update: the server has run before
const gh = fakeGithub({ 'acme/fernhill': repo({ workflows: [{ id: 2, name: 'Deploy', path: D.path, state: 'active' }], runs: [run(20, D)] }) })
gh.limit = gh.left = 5000
http.forPlugin = (() => (url: string, init?: object) => gh.http(url, init)) as never
const { app, engine, health, mode, push, start } = await import('./app')
engine.apply = async () => ({ rendered: {}, tiles: 0, ms: 0, first: 0, aborted: false })
const server = await start(0)
await new Promise((r) => setTimeout(r, 200))
after(() => { server.close(); db.close() })

const OWNER = { 'Tailscale-User-Login': 'owner@example.com' }
const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = OWNER) => {
  const r = await app.request(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }), t = await r.text()
  return { status: r.status, text: t, json: (() => { try { return JSON.parse(t) } catch { return null } })() }
}
const BOT = { Authorization: `Bearer ${(await call('POST', '/api/tokens', { name: 'bot' })).json.token}` }, API = { Authorization: 'Bearer api-tok-123456' }
const until = async (f: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 20)) } assert.fail('it did not happen') }
await call('POST', '/api/refresh', { node: 'r' })
await until(async () => (await call('GET', '/api/deploys')).json.rows.length === 1)

test('a deploy from here is in both lists, with who started it, but not for a generated token', async () => {
  const before = gh.log.length
  assert.equal((await call('POST', '/api/actions/deploy', { node: 'r', expect: { repo: 'acme/fernhill', workflow: 'deploy.yml', ref: 'main' } })).status, 200)
  await call('POST', '/api/refresh', { node: 'r' })
  await until(async () => (await call('GET', '/api/deploys')).json.rows.length === 2)
  const asked = gh.log.length, { json } = await call('GET', '/api/deploys')
  assert.deepEqual([json.checks, json.watched, json.quiet], [['deploy'], 1, []])
  assert.deepEqual(json.rows.map((r: any) => [r.node, r.state, r.live, r.branch]), [['r', 'waiting', true, 'main'], ['r', 'passed', false, 'main']])
  assert.deepEqual([json.rows[0].by, json.rows.map((r: any) => r.id.split(' ')[0])], ['owner@example.com', ['r', 'r']])
  assert.deepEqual((await call('GET', '/api/deploys', undefined, BOT)).json.rows.map((r: any) => [r.live, 'by' in r]), [[true, false], [false, false]])
  assert.match(json.rows[0].url, /^https:\/\/github\.com\/acme\/fernhill\/actions\/runs\/\d+$/)
  const all = (await call('GET', '/api/activity')).json
  assert.equal(all.people, true)
  assert.ok(all.entries.some((e: any) => e.kind === 'people' && e.action === 'deploy' && e.who === 'owner@example.com'))
  assert.ok(all.entries.some((e: any) => e.kind === 'deploys' && e.node === 'r' && e.to === 's' && e.result === null))
  assert.equal((await call('GET', '/api/activity', undefined, API)).json.people, true, 'the audit log is open to the server’s own token today')
  for (const url of ['/api/activity', '/api/activity?kinds=people', '/api/activity?node=r', '/api/deploys', '/api/server', '/api/status']) {
    const r = await call('GET', url, undefined, BOT)
    assert.equal(r.status, 200)
    assert.ok(!r.text.includes('owner@'), url)
  }
  assert.deepEqual((await call('GET', '/api/activity?kinds=people', undefined, BOT)).json, { readOnly: false, people: false, entries: [], next: null })
  assert.equal(gh.log.length, asked, 'reading the lists asks GitHub nothing')
  assert.ok(asked > before)
})

test('the filters: a site has the deploys to it, a repo what people did with it, an unknown node nothing', async () => {
  const kinds = async (q: string) => [...new Set((await call('GET', `/api/activity?${q}`)).json.entries.map((e: any) => e.kind))].sort()
  assert.deepEqual(await kinds('node=s&kinds=deploys'), ['deploys'])
  assert.deepEqual(await kinds('estate=g&kinds=deploys'), ['deploys'])
  assert.deepEqual(await kinds('node=lone'), [])
  assert.deepEqual(await kinds('estate=h'), [])
  assert.deepEqual(await kinds('node=nope'), [])
  assert.ok((await kinds('node=r')).includes('people'))
  assert.deepEqual(await kinds('kinds='), [])
  assert.deepEqual(await kinds('kinds=nonsense,config'), ['config'])
  const one = (await call('GET', '/api/activity?limit=1')).json, two = (await call('GET', `/api/activity?limit=1&before=${one.next}`)).json
  assert.equal(one.entries.length, 1); assert.notEqual(one.entries[0].key, two.entries[0].key)
})

test('a new version is noted once, and the first start of all is not one', async () => {
  const seen = (await call('GET', '/api/activity?kinds=config')).json.entries.filter((e: any) => e.version)
  assert.deepEqual(seen.map((e: any) => [e.version, e.from]), [[JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, null]])
})

test('nobody without a sign-in reads any of it; read-only mode does not matter', async () => {
  mode.readOnly = true
  for (const url of ['/api/activity', '/api/deploys', '/api/server']) {
    assert.equal((await call('GET', url, undefined, {})).status, 401, url)
    assert.equal((await call('GET', url)).status, 200, url)
  }
  mode.readOnly = false
})

test('how the server is: the numbers for the card, and problems that every page hears of', async () => {
  await health.look()
  const { json } = await call('GET', '/api/server')
  assert.ok(json.db > 0 && json.disk.total > 0 && json.memory.used > 0 && json.archived > 0 && json.checks === 2)
  assert.deepEqual([json.backup, json.update, json.undelivered], [null, null, null])
  assert.deepEqual((await call('GET', '/api/status')).json.server.problems, health.problems())
  const real = push.failing
  push.failing = () => ({ devices: 1, why: 'HTTP 403' })
  const said = await Promise.all([OWNER, API, BOT].map(async (h) => (await call('GET', '/api/server', undefined, h)).json.undelivered))
  push.failing = real
  assert.deepEqual(said, [{ devices: 1, why: 'HTTP 403' }, { devices: 1, why: 'HTTP 403' }, null])
  assert.equal((await call('GET', '/api/health', undefined, {})).json.map, true)
})

test('two nodes of one repo and workflow: each has its own rows', async () => {
  const { rev, yaml } = (await call('GET', '/api/state')).json, next = yaml.replace('edges:', '  - { id: twin, type: repo, group: h, repo: acme/fernhill, deploy: { workflow: deploy.yml, ref: main } }\nedges:')
  const { planId } = (await call('POST', '/api/plan', { yaml: next, baseRev: rev })).json
  assert.equal((await call('POST', '/api/apply', { yaml: next, baseRev: rev, planId, render: 'server' })).status, 200)
  const { rows } = (await call('GET', '/api/deploys')).json, of = (n: string) => rows.filter((r: any) => r.node === n).length
  assert.ok(of('twin') > 0 && of('twin') === of('r'))
  assert.equal(new Set(rows.map((r: any) => r.id)).size, rows.length)
})
