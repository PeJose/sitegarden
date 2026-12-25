import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDb } from './core/db'
import { createHealth, judge, machine, type Problem, type Sample } from './health'
import type { Message } from './push'

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, MB = 1024 * 1024, GB = 1024 * MB, T0 = 1_800_000_000_000
const fine = (): Sample => ({ lag: 0, disk: { free: 10 * GB, total: 25 * GB }, memory: { free: 400 * MB, total: GB, used: 90 * MB }, pruned: T0, plugins: [], sources: [], undelivered: false })
const ids = (o: Partial<Sample>, now = T0) => judge({ ...fine(), ...o }, now, T0).map((p) => p.id)

test('thresholds: nothing when all is well, and each cause just past its line', () => {
  assert.deepEqual(ids({}), [])
  assert.deepEqual([ids({ lag: 2 * MIN - 1 }), ids({ lag: 2 * MIN }), ids({ lag: 10 * MIN })], [[], ['late'], ['checks']])
  const disk = (free: number, total: number) => ids({ disk: { free, total } })
  assert.deepEqual([disk(GB, 25 * GB), disk(GB - 1, 25 * GB), disk(200 * MB, 25 * GB), disk(200 * MB - 1, 25 * GB)], [[], ['space'], ['space'], ['disk']])
  assert.deepEqual([disk(300 * MB, 2 * GB), disk(100 * MB, 2 * GB), disk(30 * MB, 2 * GB)], [[], ['space'], ['disk']], 'a small disk has a lower line')
  assert.deepEqual(ids({ disk: null }), [])
  assert.deepEqual([ids({ memory: { free: 64 * MB, total: GB, used: 0 } }), ids({ memory: { free: 63 * MB, total: GB, used: 0 } })], [[], ['memory']])
  assert.deepEqual([ids({}, T0 + 3 * DAY), ids({}, T0 + 3 * DAY + 1), ids({ pruned: null }, T0 + DAY), ids({ pruned: null }, T0 + 4 * DAY)], [[], ['archive'], [], ['archive']])
  assert.deepEqual(ids({ plugins: ['x'], sources: [{ name: 'GitHub', text: 'no' }], undelivered: true }), ['plugin:x', 'source:GitHub', 'push'])
})

function setup(db = openDb(':memory:'), any = true) {
  const s = fine(), sent: Message[] = [], told: Problem[][] = []
  let t = T0, broken = false
  const h = createHealth({ db, dir: '.', now: () => t, sample: () => s, measure: async () => ({ disk: s.disk, memory: s.memory }), push: { any: () => any, send: (m) => { if (broken) throw new Error('disk full'); sent.push(m) } }, changed: (p) => told.push(p) })
  return { db, s, sent, told, h, set broken(v: boolean) { broken = v }, pass: async (ms: number) => { for (const end = t + ms; t < end;) { t = Math.min(end, t + MIN); s.pruned = t; await h.look() } } }
}

test('pages are told when the list changes and not in between; what passes soon is not a problem', async () => {
  const x = setup()
  await x.pass(5 * MIN)
  assert.equal(x.told.length, 0)
  x.s.sources = [{ name: 'GitHub', text: 'GitHub does not answer.' }]
  await x.pass(9 * MIN)
  x.s.sources = []
  await x.pass(MIN)
  assert.equal(x.told.length, 0, 'a break of nine minutes')
  x.s.sources = [{ name: 'GitHub', text: 'GitHub does not answer.' }]
  await x.pass(30 * MIN)
  assert.deepEqual(x.told.map((p) => p.map((q) => q.text)), [['GitHub: GitHub does not answer.']])
  x.s.sources = []
  await x.pass(5 * MIN)
  assert.deepEqual(x.told.at(-1), [])
  assert.equal(x.told.length, 2)
  assert.equal(x.sent.length, 0, 'nobody is woken for it')
})

test('a notification only for a full disk and stopped checks, once a day for each, also over a restart', async () => {
  const x = setup()
  x.s.disk = { free: 50 * MB, total: 25 * GB }
  await x.pass(HOUR)
  assert.deepEqual(x.sent.map((m) => m.tag), ['server:disk'])
  x.s.disk = fine().disk; await x.pass(HOUR); x.s.disk = { free: 50 * MB, total: 25 * GB }; await x.pass(HOUR)
  assert.equal(x.sent.length, 1, 'it came back the same day')
  x.s.lag = 12 * MIN
  await x.pass(MIN)
  assert.deepEqual(x.sent.map((m) => m.tag), ['server:disk', 'server:checks'])
  const y = setup(x.db)
  y.s.disk = { free: 50 * MB, total: 25 * GB }
  await y.pass(HOUR)
  assert.equal(y.sent.length, 0, 'the new process knows')
  await y.pass(DAY)
  assert.equal(y.sent.length, 1)
})

test('without a device nothing is noted as told; a disk that takes nothing more does not make it repeat', async () => {
  const x = setup(undefined, false)
  x.s.disk = { free: 0, total: 25 * GB }
  await x.pass(MIN)
  assert.equal(x.db.kv('_health').get('told'), undefined)
  const y = setup()
  y.db.close(); y.s.disk = { free: 0, total: 25 * GB }
  await y.pass(HOUR)
  assert.equal(y.sent.length, 1)
})

test('the numbers of this machine are read', async () => {
  const m = await machine('.')
  assert.ok(m.disk!.total > m.disk!.free && m.disk!.free > 0 && m.memory.total > m.memory.free && m.memory.free > 0 && m.memory.used > MB)
  assert.equal((await machine('/nowhere')).disk, null)
})
