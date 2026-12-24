import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FlowResult, FlowStart } from '../../server/core/flows'
import type { SecretState } from '../../server/core/secrets'
import { createGithub } from './client'
import { createDeploys, pinOf, readDeploys, startable } from './deploy'
import { fakeGithub, repo, run, type FakeRepo } from './fake'

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, T0 = Date.parse('2027-01-10T12:00:00Z')
const DEPLOY = { workflow_id: 2, name: 'Deploy', path: '.github/workflows/deploy.yml' }, FLOWS = [{ id: 1, name: 'Tests', path: '.github/workflows/tests.yml', state: 'active' }, { id: 2, name: 'Deploy', path: '.github/workflows/deploy.yml', state: 'active' }]
const old = (o = {}) => run(20, { ...DEPLOY, ...o }), NODE = { id: 'n', type: 'repo', repo: 'acme/fernhill', deploy: { kind: 'workflow_dispatch', workflow: 'deploy.yml', ref: 'main' } }
function setup(o: Partial<FakeRepo> = {}, tokens: Partial<Record<string, SecretState>> = {}) {
  let t = T0
  const now = () => t, gh = fakeGithub({ 'acme/fernhill': repo({ workflows: FLOWS, runs: [old()], ...o }), 'acme/other': repo({ workflows: FLOWS, runs: [run(77, { ...DEPLOY, status: 'in_progress', conclusion: null })] }) }, now)
  gh.limit = gh.left = 5000
  const kv = new Map<string, string>(), flows: unknown[][] = [], secret = (n: string) => tokens[n] ?? 'set' as SecretState, disk = { full: false }
  const make = () => {
    const ctx = {
      http: gh.http, secret, flows: { start: (f: FlowStart) => void flows.push(['start', f.id, f.t0]), finish: (id: string, _n: string, r: FlowResult) => void flows.push(['finish', id, r]) },
      store: { cache: { get: () => undefined, set() {} }, kv: { get: (k: string) => (kv.has(k) ? JSON.parse(kv.get(k)!) : undefined), set: (k: string, v: unknown) => { if (disk.full) throw new Error('disk full'); kv.set(k, JSON.stringify(v)) }, delete: (k: string) => void kv.delete(k) } },
    }
    return createDeploys(ctx, createGithub(ctx, now).shared, now)
  }
  let d = make()
  const writes = () => gh.log.filter((l) => l.method)
  return {
    gh, kv, flows, disk, writes, r: gh.repos['acme/fernhill'], restart: () => { d = make() }, get d() { return d },
    pass: async (ms: number, step = 15 * SEC) => { for (let left = ms; left > 0; left -= step) { t += Math.min(step, left); await d.check(NODE, false) } },
    look: () => d.check(NODE, true), start: (by = 'wren') => d.start(NODE, by), details: () => d.details(NODE),
    end: (id: number, conclusion = 'success') => Object.assign(gh.repos['acme/fernhill'].runs.find((x) => x.id === id), { status: 'completed', conclusion, updated_at: new Date(t).toISOString() }),
  }
}

test('a start names the pinned workflow and branch, uses the write token once, and follows that run to its end', async () => {
  const s = setup()
  assert.deepEqual(await s.look(), { status: 'ok', detail: 'the last deploy passed on main', soon: undefined, same: false })
  assert.deepEqual(await s.start(), { ok: true, say: 'Deploy started (run 1000).', target: 'acme/fernhill deploy.yml on main, run 1000' })
  assert.deepEqual(s.writes().map((w) => [w.path, w.body, w.auth]), [['/repos/acme/fernhill/actions/workflows/deploy.yml/dispatches', '{"ref":"main","return_run_details":true}', 'Bearer ${secret:GITHUB_DEPLOY}']])
  assert.ok(s.gh.log.filter((l) => !l.method).every((l) => l.auth === 'Bearer ${secret:GITHUB_READ}'))
  assert.deepEqual(s.flows, [['start', 'github:acme/fernhill:1000.1', T0]])
  assert.equal((await s.d.check(NODE, false))?.status, 'working')
  await s.pass(MIN)
  assert.deepEqual(s.details().mine, { run: 1000, attempt: 1, by: 'wren', likely: false })
  assert.equal(s.flows.length, 1)
  s.end(1000)
  await s.pass(15 * SEC)
  assert.deepEqual(s.flows[1], ['finish', 'github:acme/fernhill:1000.1', 'ok'])
  assert.deepEqual([s.details().runs[0].state, s.details().ask], ['passed', null])
  assert.equal(s.writes().length, 1)
})

test('two taps, two people and a retry start one deploy', async () => {
  const s = setup(), all = await Promise.all([s.start('a'), s.start('b'), s.start('a')])
  assert.deepEqual(all.map((r) => r.ok || r.why), [true, 'busy', 'busy'])
  await s.pass(30 * SEC)
  assert.match((await s.start()).say, /already waiting \(run 1000\)/)
  s.end(1000)
  await s.pass(15 * SEC)
  const again = await s.start()
  assert.ok(!again.ok && again.why === 'wait') // over in under a minute, and a late retry arrives
  assert.equal(s.writes().length, 1)
  await s.pass(MIN)
  assert.equal((await s.start()).ok, true)
})

test('not more than ten starts an hour', async () => {
  const s = setup()
  for (let i = 0; i < 10; i++) { assert.equal((await s.start()).ok, true, String(i)); s.end(1000 + i); await s.pass(2 * MIN) }
  const r = await s.start()
  assert.ok(!r.ok && r.why === 'wait' && /last hour/.test(r.say))
  assert.equal(s.writes().length, 10)
})

test('a deploy that runs already, wherever it was started, is not started over', async () => {
  const s = setup({ runs: [run(30, { ...DEPLOY, status: 'in_progress', conclusion: null }), old()] })
  const r = await s.start()
  assert.ok(!r.ok && r.why === 'busy')
  assert.equal(s.writes().length, 0)
  assert.deepEqual(s.flows.map((f) => f.slice(0, 2)), [['start', 'github:acme/fernhill:30.1']])
})

test('an answer without a run id: the only new run is taken after a while, never one of two, never one started otherwise', async () => {
  const s = setup()
  s.gh.write = 'quiet'; s.gh.hide = true
  assert.equal((await s.start()).say, 'Deploy started. GitHub has not shown its run yet.')
  assert.equal(s.flows.length, 0)
  await s.pass(30 * SEC)
  s.gh.hide = false
  s.r.runs.unshift(run(1500, { ...DEPLOY, event: 'push', status: 'in_progress', conclusion: null }))
  assert.deepEqual([s.details().mine, s.details().ask?.state], [null, 'taken'])
  await s.pass(30 * SEC)
  assert.equal(s.details().mine?.run, 1000)

  const two = setup()
  two.gh.write = 'quiet'
  await two.start()
  two.r.runs.unshift(run(1001, { ...DEPLOY, event: 'workflow_dispatch', status: 'in_progress', conclusion: null }))
  await two.pass(MIN)
  assert.equal(two.details().mine, null)
  assert.match(two.details().note!.text, /does not say which one is yours/)
})

test('a run id that the lists do not confirm is not claimed for ever', async () => {
  const s = setup()
  s.gh.write = { status: 200, body: '{"workflow_run_id":77}' } // a run of another repo
  await s.start()
  assert.equal(s.details().ask?.state, 'taken')
  await s.pass(11 * MIN)
  assert.deepEqual([s.details().ask, s.details().mine], [null, null])
  assert.match(s.details().note!.text, /Look at the runs on GitHub/)
  assert.equal(s.flows.at(-1)?.[2], 'unknown')
  for (const body of ['{"workflow_run_id":"1; x"}', '{"workflow_run_id":-4}', '{"workflow_run_id":5}', '[]', 'no json']) { // 5 is older than the runs before the start
    const t = setup(); t.gh.write = { status: 200, body }
    assert.equal((await t.start()).say, 'Deploy started. GitHub has not shown its run yet.', body)
  }
})

test('a lost answer: nothing is sent again, the run is found and called likely; every further start waits for that', async () => {
  const s = setup()
  s.gh.write = 'lost'; s.gh.hide = true
  const r = await s.start()
  assert.ok(r.ok && r.lost)
  s.gh.write = 'works'
  for (let i = 0; i < 7; i++) { await s.pass(15 * SEC); const x = await s.start(); assert.ok(!x.ok && x.why === 'busy') }
  s.gh.hide = false
  await s.pass(15 * SEC)
  assert.deepEqual(s.details().mine, { run: 1000, attempt: 1, by: 'wren', likely: true })
  assert.equal(s.writes().length, 1)
})

test('a lost request that never arrived: said so after three minutes of answers, and only then the next start is possible', async () => {
  for (const write of ['dead', { status: 502 }, { status: 500 }] as const) {
    const s = setup()
    s.gh.write = write
    const r = await s.start()
    assert.ok(r.ok && r.lost)
    s.gh.write = 'works'
    s.gh.down = true
    await s.pass(20 * MIN) // GitHub does not answer: nothing is concluded from that
    assert.equal(s.details().ask?.state, 'lost')
    s.gh.down = false
    await s.pass(16 * MIN)
    assert.match(s.details().note!.text, /did not start/)
    assert.equal(s.writes().length, 1)
    assert.equal((await s.start()).ok, true)
  }
})

test('refusals by GitHub start nothing and are explained; no redirect is followed', async () => {
  for (const [status, body, say, headers] of [
    [401, '{"message":"Bad credentials"}', /refused the token in GITHUB_DEPLOY/], [403, '{"message":"Resource not accessible"}', /Actions: Read and write.*GitHub says: Resource/], [404, '{}', /must include this repo/],
    [422, '{"message":"Workflow does not have \'workflow_dispatch\' trigger\\u202e\\n<b>"}', /GitHub refused \(422\): Workflow does not have 'workflow_dispatch' trigger Nothing/], [429, '', /limit is used up/], [403, '{"message":"You have exceeded a secondary rate limit"}', /limit is used up/],
    [307, '', /renamed/, { location: 'https://api.github.com/repositories/1/actions/workflows/deploy.yml/dispatches' }],
  ] as [number, string, RegExp, Record<string, string>?][]) {
    const s = setup()
    s.gh.write = { status, body, headers }
    const r = await s.start()
    assert.ok(!r.ok && r.why === 'failed', String(status))
    assert.match(r.say, say)
    assert.match(r.say, /Nothing was started\.$/)
    assert.deepEqual([s.details().ask, s.writes().length, s.flows], [null, 1, []])
    assert.ok(!(await s.start()).ok) // not at once again
    assert.equal(s.writes().length, 1)
  }
})

test('when the runs cannot be read first, nothing is sent', async () => {
  for (const breaks of [(s: ReturnType<typeof setup>) => { s.gh.down = true }, (s: ReturnType<typeof setup>) => { s.gh.down = 503 }, (s: ReturnType<typeof setup>) => { s.gh.valid = false }, (s: ReturnType<typeof setup>) => { s.r.deny = ['deploys'] }, (s: ReturnType<typeof setup>) => { s.r.workflows = [] }, (s: ReturnType<typeof setup>) => { s.gh.left = 0 }, (s: ReturnType<typeof setup>) => { s.gh.answer = () => ({ status: 200, body: '{"nope":1}' }) }, (s: ReturnType<typeof setup>) => { s.disk.full = true }]) {
    const s = setup()
    breaks(s)
    const r = await s.start().catch(() => ({ ok: false as const, why: 'failed', say: 'threw' }))
    assert.ok(!r.ok, String(breaks))
    assert.equal(s.writes().length, 0, String(breaks))
  }
})

test('without a write token, or a pin, nothing is asked at all', async () => {
  for (const state of ['missing', 'unreadable'] as const) {
    const s = setup({}, { GITHUB_DEPLOY: state })
    for (const r of [await s.start(), await s.d.rerun(NODE, 20, 'w'), await s.d.cancel(NODE, 20)]) assert.ok(!r.ok && r.why === 'refused' && /GITHUB_DEPLOY/.test(r.say))
    assert.match(s.details().why!, /GITHUB_DEPLOY/)
    assert.deepEqual(s.gh.log, [])
  }
  const s = setup()
  for (const n of [{ ...NODE, deploy: undefined }, { ...NODE, mock: {} }, { ...NODE, repo: 'a/..' }]) for (const r of [await s.d.start(n, 'w'), await s.d.rerun(n, 20, 'w'), await s.d.cancel(n, 20)]) assert.ok(!r.ok && r.why === 'refused')
  assert.deepEqual(s.gh.log, [])
})

test('forged run ids: another repo, another workflow, another branch, a fork, an old or a finished run', async () => {
  const s = setup({ runs: [run(60, { ...DEPLOY, conclusion: 'failure' }), run(59, { status: 'in_progress', conclusion: null }), run(58, { ...DEPLOY, head_branch: 'dev', status: 'in_progress', conclusion: null }), run(57, { ...DEPLOY, head_repository: { id: 9 }, status: 'in_progress', conclusion: null }), run(56, { ...DEPLOY, event: 'pull_request', status: 'in_progress', conclusion: null }), old({ conclusion: 'failure' })] })
  await s.look()
  for (const id of [77, 59, 58, 57, 56, 999, undefined]) for (const r of [await s.d.cancel(NODE, id), await s.d.rerun(NODE, id, 'w')]) assert.ok(!r.ok && r.why === 'refused', String(id))
  assert.ok(!(await s.d.cancel(NODE, 60)).ok) // over
  const r = await s.d.rerun(NODE, 20, 'w')
  assert.ok(!r.ok && /newer deploy/.test(r.say))
  assert.equal(s.writes().length, 0)
})

test('re-run: only the newest failed deploy, once, followed as a new attempt; lost and undone ones too', async () => {
  const s = setup({ runs: [old({ conclusion: 'failure' })] })
  assert.deepEqual(await s.look(), { status: 'degraded', detail: 'the last deploy failed on main', soon: undefined, same: false })
  const [a, b] = await Promise.all([s.d.rerun(NODE, 20, 'wren'), s.d.rerun(NODE, 20, 'mossy')])
  assert.deepEqual([a.ok, b.ok], [true, false])
  assert.deepEqual(s.writes().map((w) => w.path), ['/repos/acme/fernhill/actions/runs/20/rerun-failed-jobs'])
  await s.pass(15 * SEC)
  assert.deepEqual([s.details().mine, s.flows], [{ run: 20, attempt: 2, by: 'wren', likely: false }, [['start', 'github:acme/fernhill:20.2', T0]]])
  s.end(20, 'failure')
  await s.pass(15 * SEC)
  assert.equal(s.flows[1][2], 'failed')
  await s.pass(MIN)
  s.gh.write = 'dead'
  const lost = await s.d.rerun(NODE, 20, 'wren')
  assert.ok(lost.ok && lost.lost)
  await s.pass(4 * MIN)
  assert.match(s.details().note!.text, /not run again/)
  const passed = setup()
  await passed.look()
  assert.ok(!(await passed.d.rerun(NODE, 20, 'w')).ok)
  assert.equal(passed.writes().length, 0)
})

test('cancel: the running deploy, not twice at once; one that just ended is explained', async () => {
  const s = setup()
  await s.start(); await s.pass(15 * SEC)
  assert.equal((await s.d.cancel(NODE, 1000)).ok, true)
  assert.equal(s.details().cancelling, 1000)
  const twice = await s.d.cancel(NODE, 1000)
  assert.ok(!twice.ok && twice.why === 'wait')
  await s.pass(15 * SEC)
  assert.deepEqual([s.details().runs[0].state, s.details().cancelling, s.flows.at(-1)?.[2]], ['cancelled', null, 'cancelled'])
  assert.equal((await s.d.check(NODE, true))?.status, 'ok') // says nothing about the deploy before
  await s.pass(MIN)
  await s.start(); await s.pass(15 * SEC)
  s.end(1001)
  const late = await s.d.cancel(NODE, 1001)
  assert.ok(!late.ok && /just have finished/.test(late.say))
})

test('a restart keeps the running deploy, and a start whose answer never came', async () => {
  const s = setup()
  await s.start()
  s.restart()
  const busy = await s.start()
  assert.ok(!busy.ok && busy.why === 'busy')
  await s.pass(30 * SEC)
  assert.equal(s.details().mine?.run, 1000)
  s.end(1000, 'failure')
  s.restart()
  await s.pass(15 * SEC)
  assert.equal(s.flows.at(-1)?.[2], 'failed')

  const dead = setup() // the server was stopped while it waited for GitHub's answer
  const kv = new Map(s.kv), k = [...kv.keys()].find((x) => x.startsWith('deploy:'))!, d = JSON.parse(kv.get(k)!)
  dead.kv.set(k, JSON.stringify({ ...d, runs: [], ask: { act: 'deploy', by: 'wren', at: T0, state: 'sending', after: 20, run: null, attempt: 0 }, starts: [], until: 0, open: [] }))
  dead.restart()
  assert.equal(dead.details().ask?.state, 'lost')
  const r = await dead.start()
  assert.ok(!r.ok && r.why === 'busy')
})

test('the pace: 15 seconds while one runs, slower with time, calm afterwards; three minutes without a token', async () => {
  const s = setup()
  const reads = async (ms: number) => { s.gh.log.length = 0; await s.pass(ms, 5 * SEC); return s.gh.log.length }
  await s.look()
  assert.ok(await reads(10 * MIN) <= 5)
  await s.start()
  assert.equal((await s.d.check(NODE, false))?.soon, 15 * SEC)
  const first = await reads(5 * MIN)
  assert.ok(first >= 15 && first <= 21, String(first))
  await s.pass(HOUR)
  assert.ok(await reads(10 * MIN) <= 6)
  s.end(1000)
  await s.pass(3 * MIN)
  assert.equal((await s.d.check(NODE, true))?.soon, undefined)
  const bare = setup({ runs: [run(30, { ...DEPLOY, status: 'in_progress', conclusion: null })] }, { GITHUB_READ: 'missing' })
  await bare.look()
  assert.equal((await bare.d.check(NODE, true))?.soon, 3 * MIN)
  bare.gh.log.length = 0
  await bare.pass(HOUR)
  assert.ok(bare.gh.log.length <= 22, String(bare.gh.log.length))
})

test('a run that is pushed off the list is followed by its id, also when the list does not change', async () => {
  const s = setup()
  await s.start(); await s.pass(15 * SEC)
  for (let i = 0; i < 12; i++) s.r.runs.unshift(run(2000 + i, DEPLOY))
  await s.pass(MIN)
  assert.equal(s.details().runs.find((r) => r.id === 1000)?.live, true)
  s.end(1000)
  await s.pass(30 * SEC)
  assert.equal(s.flows.at(-1)?.[2], 'ok')
})

test('a token that is taken away ends what is shown as running', async () => {
  const s = setup()
  await s.start(); await s.pass(15 * SEC)
  s.gh.valid = false
  await s.pass(MIN)
  assert.deepEqual([(await s.d.check(NODE, true))?.status, s.flows.at(-1)?.[2]], ['unknown', 'unknown'])
})

test('which workflows can be chosen, and what is stored; a name that was not offered is refused', async () => {
  const s = setup({ files: { 'deploy.yml': 'on:\n  workflow_dispatch:\n  push: { branches: [main] }\n', 'tests.yml': 'on: [push]' } })
  assert.ok(!(await s.d.setUp(NODE, 'deploy.yml')).ok) // nothing was offered yet
  const o = await s.d.options(NODE)
  assert.deepEqual(o.ok && o.data, { branch: 'main', workflows: [{ file: 'deploy.yml', name: 'Deploy', why: null }, { file: 'tests.yml', name: 'Tests', why: 'cannot be started by hand (it has no workflow_dispatch)' }] })
  const yes = await s.d.setUp(NODE, 'deploy.yml')
  assert.deepEqual(yes.ok && yes.set, { deploy: { kind: 'workflow_dispatch', workflow: 'deploy.yml', ref: 'main' } })
  for (const c of ['tests.yml', 'other.yml', '../x.yml', undefined, '']) assert.ok(!(await s.d.setUp(NODE, c)).ok, String(c))
  const none = await s.d.setUp(NODE, null)
  assert.deepEqual(none.ok && none.set, { deploy: null })
  assert.equal(s.writes().length, 0)
})

test('startable: the ways to write it, inputs that must be filled in, and files that are no YAML', () => {
  for (const t of ['on: workflow_dispatch', 'on: [push, workflow_dispatch]', 'on:\n  workflow_dispatch:', '"on":\n  workflow_dispatch:\n    inputs:\n      a: { required: true, default: x }\n      b: { required: false }']) assert.equal(startable(t), null, t)
  assert.match(startable('on:\n  workflow_dispatch:\n    inputs: { a: { required: true } }')!, /needs inputs/)
  for (const t of ['on: push', '', '- a', 'on: { push: {} }', 'null']) assert.match(startable(t)!, /by hand/, t)
  assert.match(startable('on: [')!, /could not be read/)
})

test('reading the runs: only the pinned workflow and branch, and no hostile text', () => {
  const p = pinOf(NODE)!, evil = '\u202e<img src=x>\nmore'
  const [r, ...more] = readDeploys([old({ name: evil, head_commit: { message: evil }, actor: { login: evil } }), old({ path: '.github/workflows/deploy.yml@refs/heads/main', id: 19 }), old({ path: '.github/workflows/deploy.yml.yml' }), old({ path: undefined }), old({ head_branch: 'x' }), { id: 'x' }], p)
  assert.deepEqual([r.name, r.title, r.who, more.map((x) => x.id)], ['<img src=x>', '<img src=x>', '<img src=x>', [19]])
})
