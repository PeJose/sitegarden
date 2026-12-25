import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createAlerts, plain } from './alerts'
import { openDb, type Alert } from './core/db'
import { fill } from './core/full'
import { createScheduler } from './core/scheduler'
import type { CheckResult } from './core/sdk'
import { payload, type Message } from './push'
import { clock } from './test-clock'

const SEC = 1000, MIN = 60 * SEC, START = 1_800_000_000_000
const ids = (n: number) => Array.from({ length: n }, (_, i) => `n${i + 1}`)

// The real scheduler and database with a fake clock; `res` is what each node's check says at that moment (`node/check` for one of several).
function setup(o: { every?: string; checks?: string[]; random?: () => number } = {}) {
  const c = clock(START), sent: (Message & { at: number })[] = [], ran: { node: string; at: number }[] = [], res: Record<string, CheckResult | CheckResult['status']> = {}
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-alerts-')), 'sg.db')
  let db = openDb(file, c.now)
  const env = { listening: true, held: new Set<string>() }
  let latest!: ReturnType<typeof createAlerts>
  const start = (nodes: string[], checks = o.checks ?? ['c']) => {
    const bus: { f?: ReturnType<typeof createAlerts>['on'] } = {}
    const s = createScheduler({ db, emit: (type, data) => bus.f?.({ type, data }), random: o.random ?? (() => 0.5), timers: c.timers })
    const alerts = createAlerts({ db, push: { any: () => env.listening, send: (m) => void sent.push({ ...m, at: c.now() - START }) }, scheduler: s, about: () => 'fernhill', held: (n) => env.held.has(n), redact: (t) => t.replaceAll('hunter22', '[secret:PW]'), now: c.now, timers: c.timers })
    bus.f = alerts.on
    latest = alerts
    const set = (nodes: string[], checks: string[]) => {
      s.set(nodes.map((id) => ({ id, type: 'site' })), checks.map((id) => ({ id, every: o.every ?? '5m', run: (n) => { ran.push({ node: n.id, at: c.now() - START }); const r = res[`${n.id}/${id}`] ?? res[n.id] ?? 'ok'; return typeof r === 'string' ? { status: r } : { ...r } } })))
      alerts.keep(nodes)
    }
    set(nodes, checks)
    return { s, alerts, set, stop: () => { s.stop(); alerts.stop() } }
  }
  const titles = () => sent.map((m) => m.title)
  return { c, get db() { return db }, file, reopen: () => { db.close(); db = openDb(file, c.now) }, sent, res, ran, env, start, titles, s: () => ({ alerts: latest }) }
}

test('down is sent after a second failure 30 s after the first, recovered once it is ok again, each once', async () => {
  const t = setup()
  t.start(['a'])
  await t.c.advance(10 * MIN)
  t.res.a = { status: 'down', detail: 'expected 200, got 503 (95 ms)' }
  await t.c.advance(60 * MIN)
  assert.deepEqual(t.titles(), ['a is down'])
  const [first, second] = t.ran.filter((r) => r.at > 10 * MIN)
  assert.equal(second.at - first.at, 30 * SEC)
  assert.deepEqual([t.sent[0].at, t.sent[0].body, t.sent[0].node, t.sent[0].urgent], [second.at, 'fernhill · expected 200, got 503 (95 ms)', 'a', true])
  t.res.a = 'ok'
  await t.c.advance(60 * MIN)
  assert.deepEqual(t.titles(), ['a is down', 'a is back up'])
  assert.match(t.sent[1].body, /^fernhill · down for 1 h( \d+ min)?$/)
  assert.equal(t.sent[1].tag, t.sent[0].tag)
  assert.deepEqual(t.db.alerts(), [])
})

test('confirming a failure does not lengthen the backoff of the check', async () => {
  const t = setup()
  t.start(['a'])
  await t.c.advance(10 * MIN)
  t.res.a = 'down'
  await t.c.advance(40 * MIN)
  const at = t.ran.filter((r) => r.at > 10 * MIN).map((r) => r.at)
  assert.deepEqual(at.slice(1).map((x, i) => (x - at[i]) / MIN), [0.5, 10, 20])
})

test('a single failure is not sent, nor its recovery; one that comes back again and again neither', async () => {
  const t = setup()
  t.start(['a'])
  await t.c.advance(10 * MIN)
  for (let i = 0; i < 4; i++) {
    t.res.a = 'down'
    const n = t.ran.length
    while (t.ran.length === n) await t.c.advance(SEC)
    t.res.a = 'ok'
    await t.c.advance(15 * MIN)
  }
  assert.deepEqual([t.titles(), t.db.alerts()], [[], []])
})

test('degraded, paused, unknown and working are never sent, and down that turns into them is not a recovery', async () => {
  const t = setup()
  t.start(['a'])
  await t.c.advance(6 * MIN)
  for (const s of ['degraded', 'paused', 'unknown', 'working', 'ok'] as const) { t.res.a = s; await t.c.advance(30 * MIN) }
  assert.deepEqual(t.titles(), [])
  t.res.a = 'down'
  await t.c.advance(10 * MIN)
  for (const s of ['degraded', 'down', 'unknown', 'degraded'] as const) { t.res.a = s; await t.c.advance(30 * MIN) }
  assert.deepEqual(t.titles(), ['a is down'])
  t.res.a = 'ok'
  await t.c.advance(30 * MIN)
  assert.deepEqual(t.titles(), ['a is down', 'a is back up'])
})

test('several checks: recovered only when none of them fails; a paused one does not hold it back', async () => {
  const t = setup({ checks: ['x', 'y', 'z'] })
  t.res['a/z'] = 'paused'
  t.start(['a'])
  await t.c.advance(10 * MIN)
  Object.assign(t.res, { 'a/x': 'down', 'a/y': 'down' })
  await t.c.advance(30 * MIN)
  t.res['a/x'] = 'ok'
  await t.c.advance(30 * MIN)
  assert.deepEqual(t.titles(), ['a is down'])
  t.res['a/y'] = 'ok'
  await t.c.advance(30 * MIN)
  assert.deepEqual(t.titles(), ['a is down', 'a is back up'])
})

test('a restart, before the confirmation, during the outage or after it ended, loses and repeats nothing', async () => {
  const t = setup()
  let app = t.start(['a'])
  const restart = async (off: number) => { app.stop(); await t.c.advance(off); app = t.start(['a']) }
  await t.c.advance(10 * MIN)
  t.res.a = 'down'
  while (!t.db.alert('a')) await t.c.advance(SEC)
  await restart(20 * MIN) // failed once so far
  assert.deepEqual(t.titles(), [])
  await t.c.advance(30 * MIN)
  assert.deepEqual(t.titles(), ['a is down'])
  await restart(2 * MIN)
  await t.c.advance(3 * 60 * MIN)
  assert.deepEqual(t.titles(), ['a is down'])
  app.stop()
  t.res.a = 'ok'
  await restart(2 * MIN)
  await t.c.advance(10 * MIN)
  assert.deepEqual(t.titles(), ['a is down', 'a is back up'])
  await restart(MIN)
  await t.c.advance(60 * MIN)
  assert.equal(t.sent.length, 2)
})

test('old results are not news: a site that was down before the update, a check added again, a new node that never worked', async () => {
  const t = setup()
  t.db.saveSnapshot('old', 'c', 'down') // as 1.3 left it
  Object.assign(t.res, { old: 'down', fresh: 'down' })
  await t.c.advance(3 * 60 * MIN)
  const app = t.start(['old', 'fresh'])
  await t.c.advance(60 * MIN)
  app.set(['old', 'fresh'], [])
  await t.c.advance(60 * MIN)
  app.set(['old', 'fresh'], ['c'])
  await t.c.advance(60 * MIN)
  assert.deepEqual([t.titles(), t.db.alerts()], [[], []])
  t.res.old = 'ok'
  await t.c.advance(60 * MIN)
  assert.deepEqual(t.titles(), []) // no "down" was sent, so no "back up"
  t.res.old = 'down'
  await t.c.advance(60 * MIN)
  assert.deepEqual(t.titles(), ['old is down'])
})

test('a node that left the config is forgotten; one whose check comes back keeps its outage', async () => {
  const t = setup(), app = t.start(['a', 'b'])
  await t.c.advance(10 * MIN)
  Object.assign(t.res, { a: 'down', b: 'down' })
  await t.c.advance(10 * MIN)
  assert.equal(t.sent.length, 2)
  app.set(['b'], [])
  app.set(['b'], ['c'])
  assert.deepEqual(t.db.alerts().map((a) => [a.node, a.state]), [['b', 'sent']])
  t.res.b = 'ok'
  await t.c.advance(10 * MIN)
  assert.deepEqual(t.titles().slice(2), ['b is back up'])
})

test('many at once: one message for all, one when all are back, looked at as soon as the first returns', async () => {
  const t = setup(), nodes = ids(12)
  t.start(nodes)
  await t.c.advance(10 * MIN)
  nodes.forEach((n) => { t.res[n] = 'down' })
  await t.c.advance(30 * MIN)
  assert.deepEqual(t.titles(), ['12 nodes are down'])
  assert.match(t.sent[0].body, /^n1, .* and 5 more\. When this many fail together, the cause may be the server's own connection\.$/)
  nodes.forEach((n) => { t.res[n] = 'ok' })
  await t.c.advance(30 * MIN)
  assert.deepEqual(t.titles(), ['12 nodes are down', '12 nodes are back up'])
  assert.equal(t.sent[1].tag, t.sent[0].tag)
  assert.deepEqual(t.db.alerts(), [])
})

test('many, but seen one by one over five minutes: four alone, then one message that takes them in and is updated in silence', async () => {
  let i = 0
  const t = setup({ random: () => ((i++ * 7) % 12) / 12 }), nodes = ids(12)
  t.start(nodes)
  await t.c.advance(20 * MIN)
  nodes.forEach((n) => { t.res[n] = 'down' })
  await t.c.advance(30 * MIN)
  const single = t.sent.filter((m) => m.tag.startsWith('node:')), shared = t.sent.filter((m) => m.tag.startsWith('group:'))
  assert.ok(single.length <= 4 && shared.length >= 1 && shared.length <= 6, t.titles().join(', '))
  assert.equal(new Set(shared.map((m) => m.tag)).size, 1)
  assert.equal(shared.at(-1)!.title, '12 nodes are down')
  assert.deepEqual(shared[0].close!.slice(0, single.length).sort(), single.map((m) => m.tag).sort()) // those on the phone come first
  assert.equal(shared.at(-1)!.close!.length, 12)
  assert.deepEqual(shared.map((m) => m.quiet), shared.map((_, k) => k > 0))
  t.sent.length = 0
  nodes.forEach((n) => { t.res[n] = 'ok' })
  await t.c.advance(60 * MIN)
  assert.deepEqual(t.titles(), ['12 nodes are back up'])
  assert.deepEqual([...t.sent[0].close!].sort(), [...shared.at(-1)!.close!].sort())
})

test('part of a group comes back: said once after five minutes, with what is still down', async () => {
  const t = setup(), nodes = ids(6)
  t.start(nodes)
  await t.c.advance(10 * MIN)
  nodes.forEach((n) => { t.res[n] = 'down' })
  await t.c.advance(10 * MIN)
  nodes.slice(0, 4).forEach((n) => { t.res[n] = 'ok' })
  await t.c.advance(60 * MIN)
  assert.deepEqual(t.titles(), ['6 nodes are down', '4 nodes are back up'])
  assert.equal(t.sent[1].body, 'n1, n2, n3, n4. Still down: n5, n6.')
  t.res.n5 = t.res.n6 = 'ok'
  await t.c.advance(60 * MIN)
  assert.deepEqual(t.titles().slice(2), ['2 nodes are back up'])
})

test('a network blip that is over before the confirmation sends nothing', async () => {
  const t = setup(), nodes = ids(8)
  t.start(nodes)
  await t.c.advance(10 * MIN)
  nodes.forEach((n) => { t.res[n] = 'down' })
  while (t.db.alerts().length < 8) await t.c.advance(SEC)
  nodes.forEach((n) => { t.res[n] = 'ok' })
  await t.c.advance(60 * MIN)
  assert.deepEqual([t.titles(), t.db.alerts()], [[], []])
})

test('a restart while a shared message is held still sends it, once', async () => {
  const t = setup({ random: () => 0.5 }), nodes = ids(6)
  const app = t.start(nodes)
  await t.c.advance(10 * MIN)
  nodes.forEach((n, i) => t.db.setAlert({ node: n, state: i < 5 ? 'confirmed' : 'pending', at: t.c.now(), grp: null }))
  nodes.forEach((n) => { t.res[n] = 'down' })
  app.stop()
  t.start(nodes)
  await t.c.advance(30 * MIN)
  assert.deepEqual([t.titles()[0], t.sent.filter((m) => !m.quiet).length], ['5 nodes are down', 1])
  assert.equal(t.titles().at(-1), '6 nodes are down')
})

test('without a device nothing is checked twice, stored or sent, and a device added later hears only of new outages', async () => {
  const t = setup()
  t.env.listening = false
  t.start(['a'])
  await t.c.advance(10 * MIN)
  t.res.a = 'down'
  const n = t.ran.length
  await t.c.advance(6 * MIN)
  assert.deepEqual([t.ran.length - n, t.db.alerts()], [1, []])
  t.env.listening = true
  await t.c.advance(60 * MIN)
  t.res.a = 'ok'
  await t.c.advance(60 * MIN)
  assert.deepEqual(t.titles(), [])
})

test('an error while alerting does not reach the check', async () => {
  const t = setup()
  const s = createAlerts({ db: { ...t.db, alert: () => { throw new Error('disk full') } }, push: { any: () => true, send() {} }, scheduler: { active: () => new Set(), recheck() {} } })
  const error = console.error, lines: string[] = []
  console.error = (m: string) => void lines.push(m)
  try { for (let i = 0; i < 50; i++) s.on({ type: 'check.result', data: { node: 'a', check: 'c', status: 'down' } }) } finally { console.error = error }
  assert.deepEqual(lines, ['[alerts] disk full'], 'and not once for each check')
})

// Each step: minutes to wait, or what happens.
type Step = number | 'down' | 'ok' | 'full' | 'room' | 'restart'
for (const [name, n, steps, told] of [
  ['begins while full, ends after there is room', 1, [10, 'full', 2, 'down', 20, 'room', 60, 'ok', 20], ['n1 is down', 'n1 is back up']],
  ['short, all of it while full', 1, [10, 'full', 2, 'down', 20, 'ok', 10, 'room', 30, 'restart', 30], ['n1 is down', 'n1 is back up']],
  ['the disk fills between the first failure and the second', 1, [10, 'down', 5.2, 'full', 30, 'room', 30, 'ok', 20], ['n1 is down', 'n1 is back up']],
  ['told before, ends while full', 1, [10, 'down', 20, 'full', 'ok', 30, 'room', 10, 'restart', 30], ['n1 is down', 'n1 is back up']],
  ['six, all of it while full', 6, [10, 'full', 'down', 60, 'ok', 60, 'room', 10, 'restart', 30], ['6 nodes are down', '6 nodes are back up']],
  ['six, begins while full', 6, [10, 'full', 'down', 60, 'room', 10, 'restart', 30, 'ok', 60, 'restart', 30], ['6 nodes are down', '6 nodes are back up']],
  ['six, ends while full', 6, [10, 'down', 60, 'full', 'ok', 60, 'room', 10, 'restart', 30], ['6 nodes are down', '6 nodes are back up']],
  ['two in a row while full', 1, [10, 'full', 'down', 20, 'ok', 20, 'down', 20, 'room', 10, 'restart', 10, 'ok', 20], ['n1 is down', 'n1 is back up', 'n1 is down', 'n1 is back up']],
] as [string, number, Step[], string[]][]) test(`a full disk hides no outage and repeats none: ${name}`, async () => {
  const t = setup(), error = console.error, lines: string[] = []
  console.error = (m: string) => void lines.push(m)
  try {
    let run = t.start(ids(n)), room = () => {}
    for (const s of steps) {
      if (typeof s === 'number') for (let left = s; left > 0; left--) { await t.c.advance(Math.min(left, 1) * MIN); t.db.settle() } // as the server does
      else if (s === 'full') room = fill(t.file)
      else if (s === 'room') room()
      else if (s === 'restart') { run.stop(); t.reopen(); run = t.start(ids(n)) }
      else for (const id of ids(n)) t.res[id] = s
    }
    run.stop()
  } finally { console.error = error }
  assert.deepEqual(t.titles(), told)
  const again = openDb(t.file)
  assert.deepEqual([again.alerts(), Object.keys((again.kv('_alerts').get('groups') ?? {}) as object)], [[], []], 'nothing is left behind')
  assert.ok(lines.length <= 13, `${lines.length} lines in the log`) // one in ten minutes
})

test('the reason is fit for a lock screen: redacted, no address beyond the host, nothing like a token', async () => {
  assert.equal(plain('more than 5 redirects, last to https://u:pw@site.example/reset/abc?token=1'), 'more than 5 redirects, last to site.example')
  assert.equal(plain('GET /x?key=abc&b=1 failed'), 'GET /x failed')
  assert.equal(plain(`bad key ${'aB3'.repeat(14)}\n at line 2`), 'bad key … at line 2')
  assert.equal(plain('text "Fernhill" not found (200, 182 ms)'), 'text "Fernhill" not found (200, 182 ms)')
  assert.equal(plain('x y '.repeat(100)).length, 140)
  const t = setup()
  t.start(['a'])
  await t.c.advance(10 * MIN)
  t.res.a = { status: 'down', detail: 'login hunter22 refused by https://a.example/?p=1' }
  await t.c.advance(10 * MIN)
  assert.equal(t.sent[0].body, 'fernhill · login [secret:PW] refused by a.example')
})

test('a check that stays degraded does not hold back the recovery, so the next outage is sent too', async () => {
  const t = setup({ checks: ['x', 'y'] })
  t.start(['a'])
  await t.c.advance(10 * MIN)
  t.res['a/y'] = 'degraded'
  for (const s of ['down', 'ok', 'down', 'ok'] as const) { t.res['a/x'] = s; await t.c.advance(60 * MIN) }
  assert.deepEqual(t.titles(), ['a is down', 'a is back up', 'a is down', 'a is back up'])
})

test('one failure that turns into degraded is over: it neither counts towards a group nor dates a later outage', async () => {
  const t = setup(), nodes = ids(5)
  t.start(nodes)
  await t.c.advance(10 * MIN)
  nodes.forEach((n) => { t.res[n] = 'down' })
  while (t.db.alerts().length < 5) await t.c.advance(SEC)
  nodes.forEach((n) => { t.res[n] = 'degraded' })
  await t.c.advance(24 * 60 * MIN)
  assert.deepEqual([t.titles(), t.db.alerts()], [[], []])
  t.res.n1 = 'down'
  await t.c.advance(20 * MIN)
  t.res.n1 = 'ok'
  await t.c.advance(30 * MIN)
  assert.deepEqual(t.titles(), ['n1 is down', 'n1 is back up'])
  assert.match(t.sent[1].body, /down for \d+ min$/)
})

test('the second failure has to be of the same check, also after a restart', async () => {
  const t = setup({ checks: ['x', 'y'], every: '1h' })
  let app = t.start(['a'])
  const result = (check: string, status: string) => { t.db.saveSnapshot('a', check, status); app.alerts.on({ type: 'check.result', data: { node: 'a', check, status } }) }
  await t.c.advance(MIN)
  result('x', 'down')
  app.alerts.on({ type: 'node.status', data: { node: 'a', status: 'down', from: 'ok', since: t.c.now() } })
  result('y', 'down')
  assert.equal(t.db.alert('a')?.state, 'pending')
  app.stop(); app = t.start(['a'])
  result('x', 'down')
  assert.deepEqual([t.db.alert('a')?.state, t.sent.length], ['pending', 0]) // the count starts again
  result('x', 'down')
  assert.deepEqual(t.titles(), ['a is down'])
})

test('a status that began more than ten minutes ago opens no outage, a younger one does', () => {
  const t = setup(), app = t.start(['a'])
  const say = (age: number) => { app.alerts.on({ type: 'node.status', data: { node: 'a', status: 'down', from: 'ok', since: t.c.now() - age } }); return t.db.alert('a')?.state }
  assert.equal(say(10 * MIN + 1), undefined)
  assert.equal(say(10 * MIN), 'pending')
})

test('a member that fails again before the group was told it is back stays down', async () => {
  const t = setup(), nodes = ids(6)
  t.start(nodes)
  await t.c.advance(10 * MIN)
  nodes.forEach((n) => { t.res[n] = 'down' })
  await t.c.advance(10 * MIN)
  t.res.n1 = t.res.n2 = 'ok'
  while (t.db.alert('n1')?.state !== 'up') await t.c.advance(SEC)
  t.res.n1 = 'down'
  t.db.saveSnapshot('n1', 'c', 'down')
  t.s().alerts.on({ type: 'node.status', data: { node: 'n1', status: 'down', from: 'ok', since: t.c.now() } })
  assert.equal(t.db.alert('n1')?.state, 'sent')
  await t.c.advance(6 * MIN)
  assert.deepEqual(t.titles(), ['6 nodes are down', 'n2 is back up'])
  assert.equal(t.sent[1].body, 'Still down: n1, n3, n4, n5, n6.')
})

test('a large or slow outage stays one group while nodes keep joining', async () => {
  for (const [n, every, gap] of [[60, '5m', 0], [30, '1m', 45 * SEC]] as const) { // all at once, seen over minutes; and one after another for 22 minutes
    let i = 0
    const t = setup({ every, random: () => ((i++ * 37) % 101) / 101 }), nodes = ids(n)
    t.start(nodes)
    await t.c.advance(20 * MIN)
    for (const x of nodes) { t.res[x] = 'down'; await t.c.advance(gap) }
    await t.c.advance(60 * MIN)
    const shared = t.sent.filter((m) => m.tag.startsWith('group:'))
    assert.deepEqual([new Set(shared.map((m) => m.tag)).size, shared.at(-1)!.title], [1, `${n} nodes are down`])
  }
})

test('a new outage of a node is not closed by the group it was in before', async () => {
  const t = setup(), nodes = ids(6)
  t.start(nodes)
  await t.c.advance(10 * MIN)
  nodes.forEach((n) => { t.res[n] = 'down' })
  await t.c.advance(10 * MIN)
  t.res.n1 = 'ok'
  await t.c.advance(60 * MIN) // told with "still down"
  t.res.n1 = 'down'
  await t.c.advance(20 * MIN)
  const own = t.sent.at(-1)!
  assert.equal(own.title, 'n1 is down')
  nodes.slice(1).forEach((n) => { t.res[n] = 'ok' })
  await t.c.advance(60 * MIN)
  assert.equal(t.sent.at(-1)!.title, '5 nodes are back up')
  assert.deepEqual([t.sent.at(-1)!.close!.includes(own.tag), t.sent.at(-1)!.close!.length], [false, 5])
})

test('whatever the ids, a message fits the 3993 bytes a push can carry and keeps the tags that matter', async () => {
  const t = setup(), nodes = Array.from({ length: 300 }, (_, i) => `\u0001ż"${i}`.padEnd(i % 2 ? 5000 : 40, '\u0002')), app = t.start(nodes)
  nodes.forEach((node, i) => t.db.setAlert({ node, state: i < 4 ? 'sent' : 'confirmed', at: t.c.now(), grp: null } satisfies Alert))
  app.alerts.keep(nodes)
  await t.c.advance(0)
  nodes.forEach((n) => t.db.setAlert({ ...t.db.alert(n)!, state: 'up' }))
  app.alerts.keep(nodes)
  assert.deepEqual(t.titles(), ['300 nodes are down', '300 nodes are back up'])
  for (const m of t.sent) {
    const s = payload(m), read = JSON.parse(s) as Message
    assert.ok(Buffer.byteLength(s) <= 3993 && read.close!.length >= 20 && read.body)
    assert.deepEqual(read.close!.slice(0, 4), m.close!.slice(0, 4))
  }
  for (const id of ['\u0001'.repeat(9000), 'ż'.repeat(9000)]) assert.ok(Buffer.byteLength(payload({ title: id, body: id, tag: 'x', node: id, close: Array(300).fill('node:123456789012') })) <= 3993)
})

test('a node that fails while a deploy to it runs is not told about, unless it still fails afterwards; others are', async () => {
  const t = setup()
  t.start(['a', 'b'])
  await t.c.advance(10 * MIN)
  t.env.held.add('a')
  t.res.a = t.res.b = 'down'
  await t.c.advance(8 * MIN)
  assert.deepEqual(t.titles(), ['b is down'])
  t.res.a = 'ok'
  await t.c.advance(2 * MIN)
  t.env.held.clear()
  await t.c.advance(30 * MIN)
  assert.deepEqual(t.titles(), ['b is down']) // it was the deploy
  t.env.held.add('a')
  t.res.a = 'down'
  await t.c.advance(12 * MIN)
  assert.equal(t.titles().length, 1)
  t.env.held.clear()
  await t.c.advance(2 * MIN)
  assert.deepEqual(t.titles(), ['b is down', 'a is down'])
})

test('deploys that follow each other hide an outage for a quarter of an hour, no longer; neither does a clock that was set back', async () => {
  const t = setup()
  t.start(['a'])
  await t.c.advance(10 * MIN)
  t.env.held.add('a') // one deploy after the other, without a gap
  t.res.a = 'down'
  await t.c.advance(14 * MIN)
  assert.deepEqual(t.titles(), [])
  await t.c.advance(8 * MIN)
  assert.deepEqual(t.titles(), ['a is down'])

  const back = setup()
  back.start(['a'])
  await back.c.advance(10 * MIN)
  back.env.held.add('a')
  back.res.a = 'down'
  await back.c.advance(6 * MIN)
  assert.equal(back.db.alert('a')?.state, 'pending')
  back.db.setAlert({ ...back.db.alert('a')!, at: back.c.now() + 24 * 60 * MIN }) // as if the clock had been a day ahead
  await back.c.advance(3 * MIN)
  assert.deepEqual(back.titles(), ['a is down'])
})
