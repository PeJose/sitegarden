import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { openDb } from '../../server/core/db'
import { jsonSchema, parseGraph } from '../../server/core/graph'
import { createHost } from '../../server/core/plugins'
import { createScheduler } from '../../server/core/scheduler'
import type { SecretState } from '../../server/core/secrets'
import { clock } from '../../server/test-clock'
import { createGithub } from './client'
import { fakeGithub, pull, repo, run, type FakeRepo } from './fake'

const MIN = 60_000, HOUR = 60 * MIN, T0 = Date.parse('2027-01-10T12:00:00Z')
const FAIL = { conclusion: 'failure' }
function setup(repos: Record<string, FakeRepo>, secret: SecretState = 'missing') {
  let t = T0
  const now = () => t, gh = fakeGithub(repos, now), store = new Map<string, string>(), writes = { n: 0 }
  if (secret === 'set') gh.limit = gh.left = 5000
  const make = (state = secret) => createGithub({ http: gh.http, secret: () => state, store: { kv: undefined as never, cache: { get: (k) => (store.has(k) ? { value: JSON.parse(store.get(k)!), fetched_at: 0 } : undefined), set: (k, v) => { writes.n++; store.set(k, JSON.stringify(v)) } } } }, now)
  let g = make()
  const node = (r: string) => ({ id: r, type: 'repo' })
  return {
    gh, store, writes, pass: (ms: number) => { t += ms }, restart: (state?: SecretState) => { g = make(state) },
    look: (r = 'acme/fernhill') => g.check(node(r), r, false), expect: (r: string) => g.expect(r), press: (r = 'acme/fernhill') => g.check(node(r), r, true), details: (r = 'acme/fernhill') => g.details(r),
    asked: () => { const l = gh.log.map((x) => x.path.replace(/^\/repos\/[^/]+\/[^/?]+/, '').replace(/^\/|\?.*/g, '') || 'info'); gh.log.length = 0; return l },
  }
}
const ALL = ['info', 'actions/runs', 'commits', 'pulls']

test('a look asks for the repo once, then three things; the details carry what the card shows', async () => {
  const s = setup({ 'acme/fernhill': repo({ pulls: [pull(7, 'Dark theme', { draft: true })] }) })
  assert.deepEqual(await s.look(), { status: 'ok', detail: 'CI passed on main' })
  assert.deepEqual(s.asked(), ALL)
  const d = s.details()
  assert.deepEqual([d.repo, d.branch, d.at, d.problem, d.renamed, d.failing], ['acme/fernhill', 'main', T0, null, false, []])
  assert.deepEqual(d.runs, [{ id: 10, workflow: 1, name: 'Tests', title: 'Change 10', sha: '0a0a0a0', who: 'wren', state: 'passed', at: Date.parse('2027-01-10T10:00:00Z'), ms: 200_000 }])
  assert.deepEqual([d.commits![0].title, d.pulls![0].number, d.pulls![0].draft, d.morePulls], ['Change 10', 7, true, false])
  s.pass(5 * MIN)
  assert.equal(await s.look(), undefined) // not time yet, nothing to store
  assert.deepEqual(s.asked(), [])
  s.pass(5 * MIN)
  assert.deepEqual(await s.look(), { status: 'ok', detail: 'CI passed on main', same: true })
  assert.deepEqual(s.asked(), ALL.slice(1))
})

test('the branch name is encoded, and the request names its limits', async () => {
  const s = setup({ 'acme/fernhill': repo({ branch: 'release/a&b=c' }) })
  await s.look()
  assert.equal(s.gh.log[1].path, '/repos/acme/fernhill/actions/runs?branch=release%2Fa%26b%3Dc&per_page=100&exclude_pull_requests=true')
})

test('ETags: a second look is conditional, 304 keeps the data, and a restart does not lose them', async () => {
  const s = setup({ 'acme/fernhill': repo({ runs: [run(10, FAIL)] }) }, 'set')
  assert.deepEqual((await s.look())?.status, 'degraded')
  s.pass(3 * MIN); await s.look() // the first list was a long one, this is the one that repeats
  s.asked(); s.pass(3 * MIN)
  const left = s.gh.left
  assert.deepEqual(await s.look(), { status: 'degraded', detail: 'CI failed on main: Tests', same: true })
  assert.deepEqual(s.gh.log.map((l) => l.status), [304, 304, 304])
  assert.equal(s.gh.left, left)
  s.restart(); s.asked()
  assert.deepEqual(await s.look(), { status: 'degraded', detail: 'CI failed on main: Tests', same: true })
  assert.deepEqual(s.asked(), [], 'a restart asks nothing before it is time')
  s.pass(3 * MIN); await s.look()
  assert.deepEqual(s.gh.log.map((l) => l.status), [304, 304, 304])
})

test('a new commit, pull request or run is a change even when the status stays', async () => {
  const s = setup({ 'acme/fernhill': repo() }, 'set')
  await s.look(); s.pass(3 * MIN)
  s.gh.repos['acme/fernhill'].pulls.push(pull(8))
  assert.deepEqual(await s.look(), { status: 'ok', detail: 'CI passed on main' }) // not `same`
  s.pass(3 * MIN)
  s.gh.repos['acme/fernhill'].runs.unshift(run(11, { status: 'in_progress', conclusion: null }))
  assert.deepEqual(await s.look(), { status: 'ok', detail: 'CI passed on main' })
  assert.equal(s.details().runs![0].state, 'running')
})

test('failing, then being fixed: stays degraded while the fix runs; a disabled workflow stops counting', async () => {
  const s = setup({ 'acme/fernhill': repo({ runs: [run(10, FAIL)] }) }, 'set'), r = s.gh.repos['acme/fernhill']
  assert.equal((await s.look())!.status, 'degraded')
  r.runs.unshift(run(11, { status: 'in_progress', conclusion: null })); s.pass(3 * MIN)
  assert.equal((await s.look())!.status, 'degraded')
  s.asked(); s.pass(3 * MIN); await s.look()
  assert.deepEqual(s.asked(), ALL.slice(1), 'the workflows are not asked about each time')
  r.workflows[0].state = 'disabled_manually'; s.pass(61 * MIN)
  assert.deepEqual(await s.look(), { status: 'ok', detail: 'no finished CI run on main' })
  assert.deepEqual(s.details().failing, [])
  r.workflows[0].state = 'active'; r.runs[0] = run(11); s.pass(3 * MIN)
  assert.deepEqual(await s.look(), { status: 'ok', detail: 'CI passed on main' })
})

test('no CI at all, and a repo without a commit, are fine', async () => {
  const s = setup({ 'acme/fernhill': repo({ runs: [] }) })
  s.gh.answer = (p) => (p.includes('/commits') ? { status: 409, body: '{"message":"Git Repository is empty."}' } : undefined)
  assert.deepEqual(await s.look(), { status: 'ok', detail: 'no CI runs on main' })
  assert.deepEqual([s.details().commits, s.details().problem], [[], null])
})

test('one limit for all repos: the last part of it is left for "Check now", and a refusal stops everybody until the reset', async () => {
  const names = Array.from({ length: 20 }, (_, i) => `acme/r${i}`), s = setup(Object.fromEntries(names.map((n) => [n, repo()])))
  const res = await Promise.all(names.map((n) => s.look(n)))
  assert.equal(s.gh.log.length, 52, '13 looks of 4: 8 requests are left, below the reserve of 10')
  assert.equal(res.filter((r) => r?.status === 'ok').length, 13)
  assert.match(res[19]!.detail!, /request limit is used up\. A token raises it/)
  s.asked()
  assert.equal((await s.press('acme/r19'))!.status, 'ok') // the reserve
  assert.equal((await s.press('acme/r18'))!.status, 'ok')
  assert.equal(s.asked().length, 8)
  const no = await s.press('acme/r17')
  assert.equal(no!.status, 'unknown'); assert.deepEqual(s.asked(), [], 'nothing is sent when nothing is left')
  assert.ok(s.details('acme/r17').retryAt! > T0 + 59 * MIN)
  s.pass(HOUR + MIN)
  assert.equal((await s.look('acme/r17'))!.status, 'ok')
  s.gh.log.length = 0
  for (let m = 0; m < 6 * 60; m += 2) { s.pass(2 * MIN); for (const n of names) await s.look(n) }
  assert.ok(s.gh.log.length / 6 < 50, `${s.gh.log.length / 6} requests an hour`)
  assert.ok(!s.gh.log.some((l) => l.status === 403))
  assert.equal(new Set(s.gh.log.map((l) => l.path.split('/')[3])).size, 20, 'every repo gets its turn')
})

test('Retry-After, in seconds or as a date, and a secondary limit without headers', async () => {
  for (const [status, retry, wait] of [[429, '600', 10], [403, new Date(T0 + 23 * MIN).toUTCString(), 20], [403, null, 1]] as const) {
    const s = setup({ 'acme/fernhill': repo(), 'acme/notes': repo() }, 'set')
    await s.look(); s.asked(); s.pass(3 * MIN)
    s.gh.answer = () => ({ status, headers: (retry ? { 'retry-after': retry } : {}) as Record<string, string>, body: '{"message":"You have exceeded a secondary rate limit"}' })
    assert.equal((await s.look())!.status, 'ok', 'the last known status stays')
    assert.match(s.details().problem!, /request limit is used up\.$/)
    assert.equal(s.details().retryAt, T0 + (3 + wait) * MIN)
    s.gh.answer = undefined
    assert.equal(s.asked().length, 1)
    s.pass(wait * MIN - 1000); await s.look('acme/notes'); await s.press('acme/notes'); await s.press()
    assert.deepEqual(s.asked(), [], `${wait} min`)
    s.pass(2000); await s.press(); await s.look('acme/notes')
    assert.equal(s.asked().length, 7); assert.equal(s.details().problem, null)
  }
})

test('no network and 5xx: status and data stay with their age, all repos wait together, after a day nothing is known', async () => {
  const s = setup({ 'acme/fernhill': repo({ runs: [run(10, FAIL)] }), 'acme/notes': repo() }, 'set')
  await s.look(); await s.look('acme/notes'); s.asked()
  s.gh.down = true; s.pass(3 * MIN)
  assert.deepEqual(await s.look(), { status: 'degraded', detail: 'CI failed on main: Tests' })
  await s.look('acme/notes')
  assert.equal(s.asked().length, 1, 'the second repo does not wait for a timeout of its own')
  let d = s.details()
  assert.deepEqual([d.problem, d.at, d.runs!.length, d.retryAt! > T0], ['GitHub does not answer.', T0, 1, true])
  s.gh.down = 502
  for (let m = 0; m < 23 * 60; m += 2) { s.pass(2 * MIN); const r = await s.look(); assert.notEqual(r?.status, 'unknown') }
  assert.match(s.details().problem!, /it answered 502/)
  assert.ok(s.gh.log.length < 110, `${s.gh.log.length} tries in 23 h`)
  s.pass(2 * HOUR)
  assert.equal((await s.look())!.status, 'unknown')
  s.gh.down = false; s.pass(16 * MIN)
  assert.equal((await s.look())!.status, 'degraded')
  d = s.details(); assert.equal(d.problem, null)
})

test('an answer that makes no sense: data stays, its ETag is not kept, other repos go on', async () => {
  const s = setup({ 'acme/fernhill': repo(), 'acme/notes': repo() }, 'set')
  await s.look(); s.asked(); s.pass(3 * MIN)
  for (const body of ['<html>', 'null', '{"workflow_runs":5}', '[]']) {
    s.gh.answer = (p) => (p.includes('fernhill/actions/runs') ? { status: 200, headers: { etag: '"evil"' }, body } : undefined)
    assert.equal((await s.press())!.status, 'ok'); assert.match(s.details().problem!, /could not be read/)
    assert.equal(s.details().runs!.length, 1)
    s.pass(MIN)
  }
  assert.equal((await s.look('acme/notes'))!.status, 'ok')
  s.gh.answer = undefined; s.gh.log.length = 0
  await s.press()
  assert.notEqual(s.gh.log[0].tag, '"evil"'); assert.equal(s.details().problem, null)
})

test('a refused token: unknown with what to do, few tries, and a new token works at once', async () => {
  const s = setup({ 'acme/fernhill': repo(), 'acme/notes': repo() }, 'set')
  await s.look(); s.asked(); s.gh.valid = false; s.pass(3 * MIN)
  const r = await s.look()
  assert.equal(r!.status, 'unknown'); assert.match(r!.detail!, /refused the token.*GITHUB_READ/)
  assert.match((await s.look('acme/notes'))!.detail!, /refused the token/)
  s.pass(10 * MIN); await s.look(); await s.look('acme/notes')
  assert.equal(s.asked().length, 1)
  s.gh.valid = true; s.restart()
  assert.equal((await s.look())!.status, 'ok')
})

test('a repo that is not found: private without a token, wrong name with one, and a file that cannot be read', async () => {
  const s = setup({ 'acme/fernhill': repo({ private: true }) })
  const r = await s.look()
  assert.equal(r!.status, 'unknown'); assert.match(r!.detail!, /no public repo acme\/fernhill\. .*private repo needs a token in GITHUB_READ\.$/)
  assert.deepEqual(s.asked(), ['info'])
  s.restart('unreadable'); assert.match((await s.look())!.detail!, /cannot read the file in GITHUB_READ_FILE/)
  s.restart('set'); assert.equal((await s.look())!.status, 'ok')
  assert.match((await s.look('acme/typo'))!.detail!, /with this token\. Check the name/)
  s.restart('unreadable'); assert.match(s.details().problem!, /asks GitHub without a token/)
})

test('a token without a permission: the rest is shown and the missing one is named', async () => {
  const s = setup({ 'acme/fernhill': repo({ deny: ['pulls'] }), 'acme/notes': repo({ deny: ['actions/runs'] }) }, 'set')
  assert.equal((await s.look())!.status, 'ok')
  assert.match(s.details().problem!, /Missing permission: Pull requests \(read-only\)/)
  assert.deepEqual([s.details().pulls, s.details().commits!.length], [null, 1])
  assert.equal((await s.look('acme/notes'))!.status, 'unknown')
  assert.match(s.details('acme/notes').problem!, /Actions/)
})

test('renamed: goes on under the new name and says so; a new default branch starts over', async () => {
  const s = setup({ 'acme/fernhill': repo({ runs: [run(10, FAIL)] }) }, 'set')
  await s.look()
  s.gh.repos['acme/fern-hill'] = s.gh.repos['acme/fernhill']; s.gh.repos['acme/fernhill'] = { ...repo(), now: 'acme/fern-hill' }
  s.pass(3 * MIN); await s.look(); s.pass(3 * MIN); await s.look()
  assert.deepEqual([s.details().repo, s.details().renamed, s.details().failing.length], ['acme/fern-hill', true, 1])
  s.gh.log.length = 0; s.pass(3 * MIN); await s.look()
  assert.ok(s.gh.log.every((l) => l.path.startsWith('/repos/acme/fern-hill/')))
  Object.assign(s.gh.repos['acme/fern-hill'], { branch: 'trunk', runs: [] }); s.pass(25 * HOUR)
  assert.deepEqual(await s.look(), { status: 'ok', detail: 'no CI runs on trunk' })
})

test('"Check now" asks at once, but not twice in a row; two nodes with one repo ask once', async () => {
  const s = setup({ 'acme/fernhill': repo() })
  await s.look(); s.asked(); s.pass(MIN)
  const r = await s.press()
  assert.equal(r!.same, undefined); assert.equal(s.asked().length, 3)
  await s.press(); assert.deepEqual(s.asked(), [])
})

test('the first look goes further back, and a list that does not reach what is known is asked for once more, longer', async () => {
  const busy = Array.from({ length: 20 }, (_, i) => run(100 - i)), quiet = run(5, { ...FAIL, workflow_id: 2, name: 'Nightly backup' }), noise = (o: any) => ({ ...o, event: 'issue_comment' })
  for (const [runs, want] of [[[...busy, quiet], 'CI failed on main: Nightly backup'], [[...busy.map(noise), run(6, FAIL)], 'CI failed on main: Tests']] as const) {
    const s = setup({ 'acme/fernhill': repo({ runs: [...runs], workflows: [{ id: 1, state: 'active' }, { id: 2, state: 'active' }] }) }, 'set')
    assert.equal((await s.look())!.detail, want)
  }
  const s = setup({ 'acme/fernhill': repo({ runs: [run(10)] }) }, 'set'), r = s.gh.repos['acme/fernhill'], sizes = () => s.gh.log.splice(0).filter((l) => l.path.includes('/runs?')).map((l) => +/per_page=(\d+)/.exec(l.path)![1])
  await s.look(); s.pass(3 * MIN); await s.look()
  assert.deepEqual(sizes(), [100, 20])
  r.runs = [...Array.from({ length: 30 }, (_, i) => noise(run(60 - i))), run(12, FAIL), ...r.runs]; s.pass(3 * MIN)
  s.gh.answer = (p) => (p.includes('per_page=100&') ? { status: 502 } : undefined) // the longer one fails: not forgotten
  assert.equal((await s.look())!.detail, 'CI passed on main')
  s.gh.answer = undefined; s.pass(3 * MIN)
  assert.equal((await s.look())!.detail, 'CI failed on main: Tests')
  assert.deepEqual(sizes(), [20, 100, 100])
  s.pass(3 * MIN); await s.look(); assert.deepEqual(sizes(), [20])
})

test('a list with older runs behind it is never called passed or without runs', async () => {
  const many = (o = {}) => Array.from({ length: 130 }, (_, i) => run(200 - i, o))
  for (const o of [{}, { event: 'issue_comment' }, { conclusion: 'cancelled' }]) {
    const s = setup({ 'acme/fernhill': repo({ runs: many(o) }) }, 'set')
    assert.deepEqual(await s.look(), { status: 'ok', detail: 'no failed CI run among the latest on main' })
    assert.equal(s.details().partial, true)
    s.pass(3 * MIN); await s.look(); assert.equal(s.details().partial, true)
    s.gh.repos['acme/fernhill'].runs = [run(201)]; s.pass(3 * MIN)
    assert.equal((await s.look())!.detail, 'CI passed on main')
  }
  // Runs that do not count push the ones that do out of the short list: they are still known.
  const s = setup({ 'acme/fernhill': repo({ runs: [run(10)] }) }, 'set')
  await s.look(); s.gh.repos['acme/fernhill'].runs.unshift(...many({ event: 'pull_request' }).slice(0, 19), run(11, { event: 'pull_request' })); s.pass(3 * MIN)
  assert.equal((await s.look())!.detail, 'CI passed on main')
  assert.deepEqual(s.details().runs!.map((x) => x.id), [10])
})

test('an old failure is looked up by its run once an hour: it goes when the run was deleted or passed since', async () => {
  const busy = Array.from({ length: 130 }, (_, i) => run(200 - i))
  for (const [now, want] of [[undefined, 'ok'], [{}, 'ok'], [FAIL, 'degraded'], [{ status: 'in_progress', conclusion: null }, 'degraded']] as const) {
    const s = setup({ 'acme/fernhill': repo({ runs: [run(5, { ...FAIL, workflow_id: 2, name: 'Nightly' })], workflows: [{ id: 1, state: 'active' }, { id: 2, state: 'active' }] }) }, 'set'), r = s.gh.repos['acme/fernhill']
    assert.equal((await s.look())!.status, 'degraded')
    r.runs = [...busy, run(4), ...(now ? [run(5, { workflow_id: 2, name: 'Nightly', ...now })] : [])]
    s.pass(3 * MIN); assert.equal((await s.look())!.status, 'degraded')
    s.asked(); s.pass(3 * MIN); await s.look()
    assert.ok(!s.asked().some((p) => /runs\/\d/.test(p)), 'not every time')
    s.pass(61 * MIN)
    assert.equal((await s.look())!.status, want, JSON.stringify(now))
    assert.ok(s.asked().includes('actions/runs/5'))
  }
})

test('a restart without a token keeps to the share of each repo, also when the limit was used up', async () => {
  const names = Array.from({ length: 20 }, (_, i) => `acme/r${i}`), make = () => setup(Object.fromEntries(names.map((n) => [n, repo()])))
  const s = make(), calm = make() // the second one never restarts
  for (let m = 0; m < 600; m += 2) {
    for (const x of [s, calm]) { x.pass(2 * MIN); for (const n of names) await x.look(n) }
    if (m % 20 === 0) { s.restart(); names.forEach(s.expect) }
  }
  assert.ok(Math.abs(s.gh.log.length - calm.gh.log.length) <= 20, `${s.gh.log.length} requests in 10 h, ${calm.gh.log.length} without a restart`)
  const refused = (x: typeof s) => x.gh.log.filter((l) => l.status === 403).length // after a restart the first answer says that the reserve is reached
  assert.equal(refused(calm), 0); assert.ok(refused(s) <= 2, String(refused(s)))
  s.gh.left = 0; for (const n of names) await s.press(n)
  s.gh.left = 60; s.asked(); s.restart(); names.forEach(s.expect)
  for (const n of names) await s.look(n)
  assert.ok(s.asked().length <= 8)
})

test("the reset is counted by GitHub's clock, whatever ours says", async () => {
  for (const skew of [-3 * HOUR, 3 * HOUR]) {
    const s = setup({ 'acme/fernhill': repo() }, 'set')
    s.gh.skew = skew; await s.look(); s.asked()
    s.gh.left = 0; s.gh.reset = T0 + 40 * MIN
    s.pass(3 * MIN); await s.look()
    assert.equal(s.asked().length, 1)
    assert.ok(Math.abs(s.details().retryAt! - (T0 + 40 * MIN)) < 2000)
    for (let m = 0; m < 30; m += 2) { s.pass(2 * MIN); await s.look(); await s.press() }
    assert.deepEqual(s.asked(), [])
    s.pass(10 * MIN); await s.look(); assert.equal(s.asked().length, 3)
    s.gh.answer = () => ({ status: 429, headers: { 'retry-after': new Date(T0 + skew + 60 * MIN).toUTCString() } }) // 43 min have passed
    s.pass(3 * MIN); await s.look()
    assert.ok(Math.abs(s.details().retryAt! - (T0 + 60 * MIN)) < 2000)
  }
})

test('"Check everything" while GitHub does not answer: one try, not one per repo', async () => {
  const names = Array.from({ length: 20 }, (_, i) => `acme/r${i}`), s = setup(Object.fromEntries(names.map((n) => [n, repo()])), 'set')
  s.gh.down = true
  for (const n of names) await s.press(n)
  assert.equal(s.asked().length, 1)
  s.gh.down = false; s.pass(16_000)
  assert.equal((await s.press('acme/r0'))!.status, 'ok')
})

// The plugin in the real host and scheduler.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-gh-')), baseDir = path.join(import.meta.dirname, '../..')
const yaml = `world: { seed: s }
groups: [{ id: g, label: G }]
nodes:
  - { id: a, type: repo, group: g, repo: acme/fernhill }
  - { id: b, type: repo, group: g, links: [{ label: Actions, url: "https://github.com/acme/notes/actions" }] }
  - { id: c, type: repo, group: g }
  - { id: d, type: repo, group: g, repo: acme/made-up, mock: {} }
  - { id: e, type: site, group: g, url: "https://github.com/acme/fernhill" }
`
const real = Date.now
after(() => { Date.now = real })
async function world(plugins: string[], file: string, text = yaml, slow = 0, hang = false, at = T0) {
  const c = clock(at), gh = fakeGithub({ 'acme/fernhill': repo({ runs: [run(10, FAIL)] }), 'acme/notes': repo() }, c.now)
  Date.now = c.now // the plugin takes the system's clock
  const db = openDb(path.join(dir, file), c.now), events: { type: string; data: any }[] = []
  const host = createHost({ baseDir, db, http: { secretState: () => 'missing', forPlugin: (m: any) => { assert.ok(m.id !== 'github' || JSON.stringify(m.permissions) === '{"network":["api.github.com"],"secrets":["GITHUB_READ","GITHUB_DEPLOY"],"actions":["deploy","rerun","cancel","deploy-options","deploy-setup"]}'); return !slow || m.id !== 'github' ? gh.http : (u: string, i: any) => new Promise((ok, no) => void c.timers.set(() => { if (hang) no(new Error('timed out')); else gh.http(u, i).then(ok, no) }, slow)) } } as never })
  await host.load(plugins)
  const graph = parseGraph(text, 'x.yaml', host.nodeTypes(), host.shorthands(), host.checkTypes())
  const s = createScheduler({ db, emit: (type, data) => events.push({ type, data }), random: () => 0.5, timers: c.timers, now: c.now })
  s.set(graph.nodes, host.checks(), host.configured(graph.nodes))
  return { c, gh, db, events, host, s, graph }
}

test('without the plugin in the config there is no request, no check and no status', async () => {
  const w = await world(['./plugins/essentials'], 'off.db')
  await w.c.advance(3 * HOUR)
  assert.deepEqual([w.gh.log, w.events, w.db.snapshots()], [[], [], []])
  w.s.stop()
})

test('with it: repo nodes get the check without any `checks:`, made-up ones ask nothing, and polling leaves no rows behind', async () => {
  const w = await world(['./plugins/essentials', './plugins/github'], 'on.db')
  try {
    assert.deepEqual([...w.s.active()].sort(), ['github@a', 'github@b', 'github@d'])
    assert.ok(JSON.stringify(jsonSchema(w.host.nodeTypes(), w.host.checkTypes())).includes('"repo"'))
    await w.c.advance(10 * MIN)
    assert.deepEqual(w.db.snapshots().map((s) => [s.node, s.status, s.detail]), [['a', 'degraded', 'CI failed on main: Tests'], ['b', 'ok', 'CI passed on main'], ['d', 'ok', 'made-up data']])
    const count = w.events.length, rows = w.db.history('a', 1000).length, first = w.db.nodeSnapshots('a')[0].at
    await w.c.advance(12 * HOUR)
    assert.deepEqual([w.events.length, w.db.history('a', 1000).length], [count, rows])
    assert.ok(w.db.nodeSnapshots('a')[0].at > first)
    assert.ok(w.gh.log.length > 100 && w.gh.log.length < 12 * 40, String(w.gh.log.length))
    assert.ok(w.gh.log.every((l) => !l.path.includes('made-up') && l.auth === undefined))
    w.gh.repos['acme/fernhill'].runs.unshift(run(11)); await w.c.advance(HOUR)
    assert.deepEqual(w.events.slice(count).map((e) => [e.type, e.data.node, e.data.status]), [['check.result', 'a', 'ok'], ['node.status', 'a', 'ok']])
  } finally { w.s.stop() }
})

test('a limit whose reset makes no sense is asked about less and less often', async () => {
  const s = setup({ 'acme/fernhill': repo() }, 'set')
  await s.look(); s.asked()
  s.gh.answer = () => ({ status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' } })
  for (let i = 0; i < 60; i += 2) { s.pass(2 * MIN); await s.look() }
  assert.ok(s.asked().length <= 6)
})

const DEPLOY = { id: 2, name: 'Deploy', path: '.github/workflows/deploy.yml', state: 'active' }
test('slow or hung GitHub never holds up the other checks, also while deploys run', async () => {
  const text = `world: { seed: s }\ngroups: [{ id: g, label: G }]\nnodes:\n  - { id: site, type: site, group: g }\n${Array.from({ length: 20 }, (_, i) => `  - { id: r${i}, type: repo, group: g, repo: acme/r${i}${i < 6 ? ', deploy: { kind: workflow_dispatch, workflow: deploy.yml, ref: main }' : ''} }\n`).join('')}`
  for (const [slow, hang] of [[3000, false], [9000, false], [10_000, true]] as const) {
    const w = await world(['./plugins/essentials', './plugins/github'], `slow${slow}.db`, text, slow, hang), at: number[] = []
    for (let i = 0; i < 20; i++) w.gh.repos[`acme/r${i}`] = repo(i < 6 ? { workflows: [DEPLOY], runs: [run(10, { workflow_id: 2, path: DEPLOY.path, status: 'in_progress', conclusion: null })] } : {})
    w.gh.limit = w.gh.left = 5000
    w.s.set(w.graph.nodes, [...w.host.checks(), { id: 'http', every: '30s', nodeTypes: ['site'], run: () => { at.push(w.c.now()); return { status: 'ok' } } }], [])
    await w.c.advance(10 * MIN)
    const n = at.length; w.s.refresh(); await w.c.advance(1)
    assert.equal(at.length, n + 1, 'Check everything')
    await w.c.advance(5 * MIN); const again = at.length; w.s.recheck('http@site'); await w.c.advance(1)
    assert.equal(at.length, again + 1, 'a confirmation runs at once')
    assert.ok(Math.max(...at.map((t, i) => t - (at[i - 1] ?? t))) <= 33_000)
    assert.ok(w.gh.log.length > 0 || hang)
    if (!hang) assert.ok(w.db.snapshots().some((x) => x.check_id === 'deploy' && x.status === 'working'), 'deploys are followed meanwhile')
    w.s.stop()
  }
})

test('both checks share one line, and a failed deploy is left to the deploy check only on the branch it watches', async () => {
  for (const [ref, status] of [['main', 'ok'], ['dev', 'degraded']]) {
    const text = `world: { seed: s }\ngroups: [{ id: g, label: G }]\nnodes:\n  - { id: r, type: repo, group: g, repo: acme/r, deploy: { kind: workflow_dispatch, workflow: deploy.yml, ref: ${ref} } }\n`
    const w = await world(['./plugins/essentials', './plugins/github'], `line-${ref}.db`, text), of = { workflow_id: 2, name: 'Deploy', path: DEPLOY.path }
    w.gh.repos['acme/r'] = repo({ workflows: [DEPLOY], runs: [run(11, { ...of, ...FAIL }), run(10, { ...of, head_branch: 'dev' })] })
    w.gh.limit = w.gh.left = 5000
    assert.deepEqual(w.host.checks().map((c) => c.serial), ['github', 'github'])
    await w.c.advance(10 * MIN)
    assert.equal(w.db.snapshots().find((x) => x.check_id === 'github')?.status, status, ref)
    w.s.stop()
  }
})

test('a restarted server knows how many repos it has before it asks about the first one', async () => {
  const text = `world: { seed: s }\ngroups: [{ id: g, label: G }]\nnodes:\n${Array.from({ length: 20 }, (_, i) => `  - { id: r${i}, type: repo, group: g, repo: acme/r${i} }\n`).join('')}`
  const start = async (file: string, at: number) => { const w = await world(['./plugins/essentials', './plugins/github'], file, text, 0, false, at); for (let i = 0; i < 20; i++) w.gh.repos[`acme/r${i}`] = repo(); return w }
  const stopped = await start('again.db', T0), calm = await start('calm.db', T0)
  await stopped.c.advance(3 * HOUR); stopped.s.stop()
  const again = await start('again.db', stopped.c.now())
  await again.c.advance(10 * MIN); again.s.stop()
  Date.now = calm.c.now
  await calm.c.advance(3 * HOUR); const before = calm.gh.log.length
  await calm.c.advance(10 * MIN); calm.s.stop()
  const extra = again.gh.log.length - (calm.gh.log.length - before)
  assert.ok(extra <= 6, `${extra} requests more than without a restart`)
})

test('looks that cost more than usual are counted, and leave the last part of the limit alone', async () => {
  const s = setup(Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`acme/r${i}`, repo({ runs: [run(10)] })])))
  s.gh.limit = s.gh.left = 120
  let id = 200, least = Infinity
  for (let m = 0; m < 6 * 60; m++) {
    // Each time new failures that left the list at once: a look then asks for the long list, the workflows and three runs as well.
    if (m % 10 === 0) for (const r of Object.values(s.gh.repos)) { r.runs = [...Array.from({ length: 95 }, () => run(id + 500, { event: 'pull_request', id: id++ + 5 })), run(id, { ...FAIL, workflow_id: id++ }), ...r.runs.filter((x) => x.conclusion === 'failure').slice(0, 5)].sort((a, b) => b.id - a.id) }
    for (let i = 0; i < 4; i++) await s.look(`acme/r${i}`)
    s.pass(MIN)
    if (m > 60) least = Math.min(least, s.gh.left)
  }
  assert.ok(least > 12, `${least} left`)
})

test('a run that left the list while it was running is not shown as running for ever', async () => {
  const s = setup({ 'acme/fernhill': repo({ runs: [run(12, { status: 'in_progress', conclusion: null }), run(11, { status: 'queued', conclusion: null }), run(10)] }) }, 'set')
  await s.look(); s.pass(3 * MIN)
  assert.deepEqual(s.details().runs!.map((r) => r.state), ['running', 'waiting', 'passed'])
  const r = s.gh.repos['acme/fernhill']
  r.runs = [run(140), ...Array.from({ length: 99 }, (_, i) => run(139 - i, { event: 'pull_request' })), ...r.runs]
  await s.look()
  assert.deepEqual(s.details().runs!.map((x) => [x.id, x.state]), [[140, 'passed'], [10, 'passed']])
})
