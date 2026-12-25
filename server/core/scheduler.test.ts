import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { openDb } from './db'
import { createBus } from './events'
import { fill } from './full'
import { createScheduler, nodeStatus, parseEvery, type Planned } from './scheduler'
import type { CheckDef, CheckResult } from './sdk'

// Virtual time: timers fire in order as `advance` moves the clock, with a tick between them so awaited check runs settle.
function clock() {
  let t = 0, seq = 0
  const q: { at: number; seq: number; f: () => void }[] = []
  const tick = () => new Promise((r) => setImmediate(r))
  return {
    now: () => t,
    timers: { set(f: () => void, ms: number) { const e = { at: t + ms, seq: seq++, f }; q.push(e); return () => void q.splice(q.indexOf(e) >>> 0, +(q.includes(e))) } },
    async advance(ms: number) {
      const end = t + ms
      for (;;) {
        const e = q.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.seq - b.seq)[0]
        if (!e) break
        q.splice(q.indexOf(e), 1); t = e.at; e.f(); await tick()
      }
      t = end; await tick()
    },
  }
}
const setup = (random = () => 0.5, limit?: number, redact?: (s: string) => string) => {
  const c = clock(), events: { type: string; data: any }[] = []
  const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-sch-')), 'sg.db'), c.now)
  const s = createScheduler({ db, emit: (type, data) => events.push({ type, data }), limit, redact, random, timers: c.timers, mono: c.now })
  return { c, events, db, s }
}
const node = (id: string) => ({ id, type: 'site' })
const MIN = 60_000

test('intervals parse', () => {
  assert.deepEqual(['30s', '5m', '1h', '1d'].map(parseEvery), [30_000, 300_000, 3_600_000, 86_400_000])
  assert.throws(() => parseEvery('5 minutes'))
})

test('a check detail with a secret value is stored and emitted as [secret:NAME]', async () => {
  const { c, s, db, events } = setup(undefined, undefined, (t) => t.replaceAll('tok-abcdef', '[secret:T]'))
  s.set([node('n')], [{ id: 'c', every: '1m', run: () => ({ status: 'down', detail: 'HTTP 401 for tok-abcdef' }) }, { id: 'd', every: '1m', run: () => { throw new Error('tok-abcdef') } }])
  await c.advance(MIN)
  assert.deepEqual(db.snapshots().map((x) => x.detail), ['HTTP 401 for [secret:T]', '[secret:T]'])
  assert.ok(events.filter((e) => e.type === 'check.result').every((e) => !JSON.stringify(e).includes('tok-abcdef')))
  s.stop()
})

test('first runs spread over the first interval, later ones within 10 % of it', async () => {
  let n = 0
  const { c, s } = setup(() => (n++ % 20) / 20)
  const at: number[] = [], who: string[] = []
  s.set(Array.from({ length: 20 }, (_, i) => node(`n${i}`)), [{ id: 'c', every: '5m', run: (n) => { at.push(c.now()); who.push(n.id); return { status: 'ok' } } }])
  await c.advance(5 * MIN)
  const first = who.map((w, i) => (who.indexOf(w) === i ? at[i] : -1)).filter((x) => x >= 0)
  assert.equal(first.length, 20)
  assert.ok(new Set(first).size > 10, 'not all in the same second')
  assert.ok(first.every((x) => x < 5 * MIN))
  const gap = at[who.indexOf(who[0], 1)] - at[0]
  assert.ok(gap >= 4.5 * MIN && gap <= 5.5 * MIN, `second run after ${gap}`)
})

test('no more than the limit run at once', async () => {
  const { c, s } = setup(() => 0, 4)
  let now = 0, peak = 0
  const gates: (() => void)[] = []
  s.set(Array.from({ length: 10 }, (_, i) => node(`n${i}`)), [{ id: 'c', every: '5m', run: async () => { peak = Math.max(peak, ++now); await new Promise<void>((r) => gates.push(r)); now--; return { status: 'ok' } } }])
  await c.advance(1)
  assert.equal(gates.length, 4)
  while (gates.length) { gates.shift()!(); await c.advance(0) }
  assert.equal(peak, 4)
})

test('a failing check backs off up to 4x and one success resets it', async () => {
  const { c, s } = setup(() => 0.5) // jitter 0
  const at: number[] = []
  let res: CheckResult = { status: 'down' }
  s.set([node('a')], [{ id: 'c', every: '5m', run: () => { at.push(c.now()); return res } }])
  await c.advance(2.5 * MIN)
  assert.deepEqual(at, [2500]) // never run: within 5 s (5 s * random)
  await c.advance(60 * MIN)
  assert.deepEqual(at.slice(1).map((x, i) => (x - at[i]) / MIN), [10, 20, 20, 20].slice(0, at.length - 1))
  res = { status: 'ok' }
  await c.advance(20 * MIN)
  at.length = 0
  await c.advance(30 * MIN)
  assert.deepEqual(at.slice(1).map((x, i) => (x - at[i]) / MIN), [5, 5, 5, 5, 5])
})

test('a result is stored and a status change emits node.status', async () => {
  const { c, s, db, events } = setup(() => 0)
  let res: CheckResult = { status: 'ok' }
  s.set([node('a')], [{ id: 'c', every: '5m', run: () => res }])
  await c.advance(1)
  res = { status: 'down', detail: 'timeout' }
  await c.advance(6 * MIN)
  assert.deepEqual(events.map((e) => e.type), ['check.result', 'node.status', 'check.result', 'node.status'])
  assert.deepEqual(events[3].data, { node: 'a', status: 'down', from: 'ok', since: 5 * MIN * 0.9, check: 'c' })
  assert.deepEqual(db.snapshots().map((x) => [x.node, x.check_id, x.status, x.detail]), [['a', 'c', 'down', 'timeout']])
})

test('a node shows the worst status of its checks; a throwing check is down', async () => {
  const { c, s, events } = setup(() => 0)
  const checks: CheckDef[] = [{ id: 'x', every: '5m', run: () => ({ status: 'ok' }) }, { id: 'y', every: '5m', run: () => { throw new Error('boom') } }]
  s.set([node('a')], checks)
  await c.advance(1)
  assert.equal(events.filter((e) => e.type === 'node.status').at(-1)!.data.status, 'down')
  assert.equal(events.find((e) => e.data.detail === 'boom')!.data.status, 'down')
})

test('refresh runs the matching checks now despite backoff', async () => {
  const { c, s } = setup(() => 0)
  const ran: string[] = []
  s.set([node('a'), node('b')], [{ id: 'c', every: '5m', run: (n) => { ran.push(n.id); return { status: 'down' } } }])
  await c.advance(1)
  ran.length = 0
  assert.equal(s.refresh('a'), 1)
  await c.advance(1)
  assert.deepEqual(ran, ['a'])
  assert.equal(s.refresh(), 2)
  await c.advance(1)
  assert.deepEqual(ran.slice(1).sort(), ['a', 'b'])
})

test('nodeTypes limits which nodes a check runs for', async () => {
  const { c, s } = setup(() => 0)
  const ran: string[] = []
  s.set([node('a'), { id: 'r', type: 'repo' }], [{ id: 'c', every: '5m', nodeTypes: ['repo'], run: (n) => { ran.push(n.id); return { status: 'ok' } } }])
  await c.advance(1)
  assert.deepEqual(ran, ['r'])
})

test('configured checks run on their own interval; an unchanged entry keeps its timer and backoff across set(), a changed one restarts', async () => {
  const { c, s } = setup(() => 0.5)
  const at: number[] = []
  const entry = (cfg: string, every: string): Planned => ({ node: node('a'), cfg, check: { id: 'http#0', every, run: () => { at.push(c.now()); return { status: 'down' } } } })
  s.set([node('a')], [], [entry('x', '1m')])
  await c.advance(30_000)
  assert.deepEqual(at, [2500]) // never run: within min(every, 5 s) * random
  await c.advance(MIN) // next run after 2 min of backoff is still ahead
  s.set([node('a')], [], [entry('x', '1m')]) // an apply that did not touch the check
  await c.advance(MIN)
  assert.deepEqual(at, [2500, 122_500]) // timer kept: backoff 2^1 x 1 min
  s.set([node('a')], [], [entry('y', '10m')])
  await c.advance(5 * MIN)
  assert.equal(at.length, 3) // restarted with a stored result: first run at 10m * 0.5
  s.stop()
})

test('after a restart, a check with a stored result keeps the full first-interval jitter', async () => {
  const c = clock(), at: number[] = []
  const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-sch-')), 'sg.db'), c.now)
  db.saveSnapshot('a', 'c', 'ok')
  const s = createScheduler({ db, emit: () => {}, random: () => 0.5, timers: c.timers })
  s.set([node('a')], [{ id: 'c', every: '5m', run: () => { at.push(c.now()); return { status: 'ok' } } }])
  await c.advance(5 * MIN)
  assert.deepEqual(at, [2.5 * MIN])
  s.stop()
})

test('ms of a result is stored and emitted in check.result', async () => {
  const { c, s, db, events } = setup(() => 0)
  s.set([node('a')], [{ id: 'c', every: '5m', run: () => ({ status: 'ok', ms: 42 }) }, { id: 'd', every: '5m', run: () => ({ status: 'ok' }) }])
  await c.advance(1)
  assert.deepEqual(events.filter((e) => e.type === 'check.result').map((e) => e.data.ms), [42, undefined])
  assert.deepEqual(db.snapshots().map((x) => [x.check_id, x.ms]), [['c', 42], ['d', null]])
  s.stop()
})

// A scheduler over the same file again, as after a restart; every check returns what `res` says at that moment.
const restartable = () => {
  const c = clock(), events: { type: string; data: any }[] = [], res: Record<string, CheckResult['status']> = {}
  const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-sch-')), 'sg.db'), c.now)
  const start = (...ids: string[]) => {
    const s = createScheduler({ db, emit: (type, data) => { if (type === 'node.status') events.push({ type, data }) }, random: () => 0.5, timers: c.timers })
    const set = (...ids: string[]) => s.set([node('a')], ids.map((id) => ({ id, every: '1m', run: () => ({ status: res[id] }) })))
    set(...ids)
    return { ...s, set, state: () => s.known('a') && [s.known('a')!.status, s.known('a')!.since] }
  }
  return { c, db, events, res, start }
}

test('a restart keeps the start of an unchanged status and does not announce it again', async () => {
  const { c, events, res, start } = restartable()
  res.x = 'ok'
  const first = start('x')
  await c.advance(MIN)
  res.x = 'down'
  await c.advance(3 * MIN)
  const since = events[1].data.since
  assert.deepEqual([events.length, first.state()], [2, ['down', since]])
  first.stop()
  await c.advance(MIN)
  const again = start('x')
  await c.advance(60 * MIN)
  assert.deepEqual([events.length, again.state()], [2, ['down', since]])
  res.x = 'ok'
  await c.advance(5 * MIN)
  assert.deepEqual([events.length, events[2].data.from], [3, 'down'])
  again.stop()
})

test('several checks: another check changing underneath does not move the start of the worst status', async () => {
  const { c, events, res, start } = restartable()
  Object.assign(res, { x: 'ok', y: 'ok' })
  const s = start('x', 'y')
  await c.advance(MIN)
  res.x = 'down'
  await c.advance(3 * MIN)
  const since = events[1].data.since
  for (const y of ['degraded', 'ok', 'down'] as const) { res.y = y; await c.advance(5 * MIN) }
  res.x = 'ok' // y is down by now: the node stays down
  await c.advance(10 * MIN)
  assert.deepEqual([events.length, s.state()], [2, ['down', since]])
  s.stop()
})

test('a check added or removed: the start follows the checks that count, never later than their history proves', async () => {
  const { c, events, res, start } = restartable()
  Object.assign(res, { x: 'ok', y: 'unknown' })
  const s = start('x')
  await c.advance(10 * MIN)
  const ok = events[0].data.since
  s.set('x', 'y')
  assert.deepEqual(s.state(), ['ok', ok]) // y has no result yet
  await c.advance(MIN)
  assert.equal(s.state()![0], 'unknown') // unknown is worse than ok
  assert.ok((s.state()![1] as number) > ok)
  s.set('x') // y removed: announced at once, x was ok all along
  assert.deepEqual([s.state(), events.at(-1)!.data], [['ok', ok], { node: 'a', status: 'ok', from: 'unknown', since: ok, check: 'x' }])
  s.set()
  assert.deepEqual([s.state(), events.at(-1)!.data.status], [undefined, 'unknown'])
  s.stop()
})

test('a status that changed and came back while this version was not running starts at its true time, without an event', async () => {
  const { c, db, events, res, start } = restartable()
  res.x = 'down'
  start('x').stop()
  const s = start('x')
  await c.advance(MIN)
  s.stop()
  db.saveSnapshot('a', 'x', 'ok') // as an older version would
  await c.advance(MIN)
  db.saveSnapshot('a', 'x', 'down')
  const again = start('x')
  assert.deepEqual([again.state(), events.length], [['down', c.now()], 1])
  again.stop()
})

test('a check may say nothing, or that nothing changed: then no history row and no event', async () => {
  const { c, s, db, events } = setup()
  let res: CheckResult | undefined, n = 0
  s.set([node('a')], [{ id: 'c', every: '5m', run: () => { n++; return res } }])
  await c.advance(11 * MIN)
  assert.ok(n >= 2); assert.deepEqual([db.snapshots(), events], [[], []])
  res = { status: 'ok', detail: 'x', same: true } // the first one is news whatever the check says
  await c.advance(5 * MIN)
  const at = db.snapshots()[0].at, count = events.length
  await c.advance(20 * MIN)
  assert.deepEqual([events.length, db.history('a', 99).length], [count, 1])
  assert.ok(db.snapshots()[0].at > at)
  res = { status: 'degraded', detail: 'x', same: true } // so is another status
  await c.advance(5 * MIN)
  assert.equal(db.snapshots()[0].status, 'degraded'); assert.equal(events.at(-1)!.type, 'node.status')
  s.stop()
})

test('`when` picks the nodes, and a run learns whether somebody asked for it', async () => {
  const { c, s } = setup(), runs: [string, boolean][] = []
  s.set([node('a'), node('b')], [{ id: 'c', every: '5m', when: (n) => n.id === 'a', run: (n, { asked }) => { runs.push([n.id, asked]); return { status: 'ok' } } }])
  await c.advance(MIN)
  assert.equal(s.refresh(), 1); await c.advance(0)
  await c.advance(5 * MIN)
  assert.deepEqual(runs, [['a', false], ['a', true], ['a', false]])
  s.stop()
})

test('`soon` brings the next run forward, never closer than a second nor later than `every`; without it the pace is the usual one', async () => {
  const { c, s } = setup(), at: number[] = []
  let soon: number | undefined = 15_000
  s.set([node('a')], [{ id: 'c', every: '5m', run: () => { at.push(c.now()); return { status: 'working', same: true, soon } } }])
  await c.advance(MIN)
  assert.ok(at.length >= 4 && at.slice(1).every((x, i) => x - at[i] === 15_000))
  soon = 1
  await c.advance(20_000)
  soon = 99 * MIN
  await c.advance(1000)
  const n = at.length
  await c.advance(6 * MIN)
  assert.ok(at.length - n >= 1 && at[n] - at[n - 1] <= 5.5 * MIN)
  soon = undefined
  s.stop()
})

test('checks in one `serial` line take one place together, however slow they are, and everything else goes past them', async () => {
  const { c, s } = setup(), open: (() => void)[] = [], ran: string[] = []
  let most = 0, now = 0
  const slow = (id: string, serial: string | boolean) => ({ id, every: '5m', serial, run: () => { most = Math.max(most, ++now); return new Promise<CheckResult>((ok) => open.push(() => { now--; ok({ status: 'ok' }) })) } })
  s.set(['a', 'b', 'c', 'd', 'e'].map(node), [slow('x', 'hub'), slow('y', 'hub'), { id: 'http', every: '5m', run: (n) => { ran.push(n.id); return { status: 'ok' } } }])
  assert.equal(s.refresh(), 15)
  await c.advance(0)
  assert.deepEqual([ran.sort().join(''), open.length], ['abcde', 1])
  for (let i = 0; i < 10; i++) { open[i](); await c.advance(0) }
  assert.deepEqual([most, now, open.length], [1, 0, 10])
  s.stop()
})

test('a serial check runs for one node at a time, and what waits for it lets the others pass', async () => {
  const { c, s } = setup(() => 0, 2), gates: (() => void)[] = [], other: string[] = []
  let now = 0, peak = 0
  const slow = { id: 'slow', every: '5m', serial: true, nodeTypes: ['repo'], run: async () => { peak = Math.max(peak, ++now); await new Promise<void>((r) => gates.push(r)); now--; return { status: 'ok' as const } } }
  const quick = { id: 'quick', every: '5m', nodeTypes: ['site'], run: (n: { id: string }) => { other.push(n.id); return { status: 'ok' as const } } }
  const repos = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, type: 'repo' }))
  s.set([...repos, node('a'), node('b')], [slow, quick])
  await c.advance(1)
  assert.deepEqual([gates.length, other], [1, ['a', 'b']])
  gates.shift()!(); await c.advance(0)
  assert.equal(gates.length, 1)
  s.set([node('a')], [slow, quick]) // no longer in the config: what waits is dropped
  gates.shift()!(); await c.advance(MIN)
  assert.deepEqual([gates.length, peak], [0, 1])
  s.stop()
})

test('a result that says nothing new is told to open pages only', async () => {
  const c = clock(), db = openDb(':memory:', c.now), told: unknown[] = [], events: string[] = []
  const s = createScheduler({ db, emit: (t) => events.push(t), tell: (type, data) => told.push([type, data]), random: () => 0.5, timers: c.timers })
  s.set([node('a')], [{ id: 'c', every: '5m', run: () => ({ status: 'ok', same: true }) }])
  await c.advance(MIN)
  assert.deepEqual([told, events], [[], ['check.result', 'node.status']])
  await c.advance(5 * MIN)
  assert.deepEqual([told, events.length], [[['check.same', { node: 'a', check: 'c' }]], 2])
  s.stop()
})

test('what waits now: nothing when on time, never a wait that is over, and whether anything at all begins', async () => {
  const { c, s } = setup(() => 0, 1)
  let free: () => void = () => {}
  const none = { late: 0, idle: 0, slow: null }
  assert.deepEqual(s.behind(), none)
  s.set([node('a'), node('b')], [{ id: 'c', every: '5m', run: (n) => n.id === 'a' ? new Promise((r) => { free = () => r({ status: 'ok' }) }) : { status: 'ok' } }])
  await c.advance(12 * MIN)
  assert.deepEqual(s.behind(), { late: 12 * MIN, idle: 12 * MIN, slow: null }, 'b waits for a')
  free()
  await c.advance(0)
  assert.deepEqual(s.behind(), none, 'it ran late, and that is over')
  s.refresh()
  assert.deepEqual(s.behind(), none, 'asked for now is due now')
  s.stop()
})

test('a slow line is not the server: its wait is told apart, and the others go on', async () => {
  const { c, s } = setup(() => 0), repos = Array.from({ length: 40 }, (_, i) => ({ id: `r${i}`, type: 'repo' }))
  s.set([...repos, node('s')], [
    { id: 'github', every: '2m', serial: 'github', nodeTypes: ['repo'], run: () => new Promise((r) => void c.timers.set(() => r({ status: 'ok' }), 20_000)) },
    { id: 'http', every: '1m', nodeTypes: ['site'], run: () => ({ status: 'ok' }) }])
  await c.advance(30 * MIN)
  const b = s.behind()
  assert.deepEqual([b.late, b.idle, b.slow?.check], [0, 0, 'github'])
  assert.ok(b.slow!.ms > 5 * MIN)
  s.stop()
})

test('only our own database is no outage: a check that fails at a database it opened itself has failed', async () => {
  const { c, s, db } = setup(() => 0), theirs = new DatabaseSync(':memory:')
  s.set([node('n')], [{ id: 'c', every: '1m', run: () => { theirs.exec('SELECT * FROM missing'); return { status: 'ok' } } }])
  await c.advance(MIN)
  assert.deepEqual(db.nodeSnapshots('n').map((x) => [x.status, x.detail]), [['down', 'no such table: missing']])
  s.stop()
})

test('a change that could not be stored keeps its time when it is, also when it is over by then', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-late-')), 'sg.db')
  let t = 1000
  const db = openDb(file, () => t), save = (at: number, status: string) => { t = at; db.saveSnapshot('n', 'c', status) }, since = (d = openDb(file)) => nodeStatus(d, 'n', d.nodeSnapshots('n'))!.since
  save(1000, 'ok')
  let room = fill(file)
  save(2000, 'down'); save(3000, 'down')
  assert.equal(since(db), 2000)
  room(); save(4000, 'down')
  assert.deepEqual([since(), since(db)], [2000, 2000])
  room = fill(file)
  save(5000, 'ok'); save(6000, 'down')
  room(); save(7000, 'down')
  assert.deepEqual([since(), since(db)], [6000, 6000], 'down again, as the stored one was')
  room = fill(file)
  save(8000, 'ok')
  room(); save(9000, 'degraded')
  assert.deepEqual([...openDb(file).statusChanges('n')].slice(0, 2).map((x) => [x.prev, x.at]), [['ok', 9000], ['down', 8000]])
  assert.deepEqual(openDb(file).history('n', 20).map((x) => x.at), [1000, 2000, 4000, 6000, 7000, 8000, 9000])
})

test('a full disk: results and statuses go on in memory, nothing is taken for an outage, and all is stored again once there is room', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-full-')), 'sg.db'), c = clock(), db = openDb(file, c.now), bus = createBus(db), told: [string, any][] = [], heard: number[] = []
  bus.onTell((type, data) => told.push([type, data])); bus.on((e) => heard.push(e.id))
  const s = createScheduler({ db, emit: bus.emit, tell: bus.tell, random: () => 0.5, timers: c.timers, mono: c.now }), kv = db.kv('x')
  let is: CheckResult = { status: 'ok', ms: 5 }, runs = 0
  s.set([node('n')], [{ id: 'c', every: '1m', run: () => { runs++; return is } }, { id: 'k', every: '1m', run: () => { kv.set('a', runs); return { status: 'ok', same: true } } }])
  await c.advance(MIN)
  const since = c.now()
  await c.advance(5 * MIN)
  const before = db.lastEventId(), room = fill(file)
  assert.equal(told.length > 0, true); told.length = 0; heard.length = 0
  is = { status: 'down', detail: 'gone' }
  const was = runs
  await c.advance(4 * MIN)
  assert.ok(runs > was + 1, 'it runs again')
  assert.deepEqual(db.nodeSnapshots('n').map((x) => [x.check_id, x.status, x.detail]), [['c', 'down', 'gone'], ['k', 'ok', null]], 'the plugin that cannot write is no outage')
  const down = s.known('n')!
  assert.equal(down.status, 'down')
  assert.ok(down.since > since && down.since > 5 * MIN)
  assert.equal(nodeStatus(db, 'n', db.nodeSnapshots('n'))!.since, down.since, 'worked out anew')
  assert.ok(told.some(([t, d]) => t === 'node.status' && d.status === 'down' && d.unsaved) && told.some(([t]) => t === 'check.result'))
  assert.ok(heard.length > 1 && heard.every((id) => id === 0), 'those that listen on the server hear of it too')
  assert.equal(db.lastEventId(), before)
  room()
  is = { status: 'ok' }
  await c.advance(10 * MIN)
  s.stop(); db.close()
  const again = openDb(file)
  assert.deepEqual([again.nodeSnapshots('n').map((x) => x.status), again.announced().get('n')], [['ok', 'ok'], 'ok'])
  assert.ok(again.lastEventId() > before)
})
