import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { openDb, type Db } from './core/db'
import { fill } from './core/full'
import { createHealth, judge, machine, memoryOf, type Problem, type Sample } from './health'
import type { Message } from './push'

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, MB = 1024 * 1024, GB = 1024 * MB, T0 = 1_800_000_000_000
const fine = (): Sample => ({ late: 0, idle: 0, slow: null, map: true, disk: { free: 10 * GB, total: 25 * GB }, memory: { free: 400 * MB, total: GB, used: 90 * MB }, pruned: T0, plugins: [], sources: [], undelivered: false })
const ids = (o: Partial<Sample>, now = T0) => judge({ ...fine(), ...o }, now, T0).map((p) => p.id)

test('thresholds: nothing when all is well, and each cause just past its line', () => {
  assert.deepEqual(ids({}), [])
  assert.deepEqual([ids({ late: 2 * MIN - 1 }), ids({ late: 2 * MIN }), ids({ late: HOUR }), ids({ late: HOUR, idle: 10 * MIN })], [[], ['late'], ['late'], ['checks']])
  assert.deepEqual([ids({ slow: { name: 'GitHub', ms: 9 * MIN } }), ids({ slow: { name: 'GitHub', ms: HOUR } })], [[], ['slow:GitHub']], 'never the checks')
  assert.deepEqual([ids({ map: false }, T0 + 9 * MIN), ids({ map: false }, T0 + 10 * MIN)], [[], ['checks']])
  const disk = (free: number, total: number) => ids({ disk: { free, total } })
  assert.deepEqual([disk(GB, 25 * GB), disk(GB - 1, 25 * GB), disk(200 * MB, 25 * GB), disk(200 * MB - 1, 25 * GB)], [[], ['space'], ['space'], ['disk']])
  assert.deepEqual([disk(300 * MB, 2 * GB), disk(100 * MB, 2 * GB), disk(30 * MB, 2 * GB)], [[], ['space'], ['disk']], 'a small disk has a lower line')
  assert.deepEqual(ids({ disk: null }), [])
  assert.deepEqual([ids({ memory: { free: 64 * MB, total: GB, used: 0 } }), ids({ memory: { free: 63 * MB, total: GB, used: 0 } })], [[], ['memory']])
  assert.deepEqual([ids({}, T0 + 3 * DAY), ids({}, T0 + 3 * DAY + 1), ids({ pruned: null }, T0 + DAY), ids({ pruned: null }, T0 + 4 * DAY)], [[], ['archive'], [], ['archive']])
  assert.deepEqual(ids({ plugins: ['x'], sources: [{ name: 'GitHub', text: 'no' }], undelivered: true }), ['plugin:x', 'source:GitHub', 'push'])
})

function setup(db: Pick<Db, 'kv' | 'attempt' | 'settle'> = openDb(':memory:'), any = true) {
  const s = fine(), sent: Message[] = [], told: Problem[][] = []
  let t = T0, broken = false
  const h = createHealth({ db, redact: (x) => x.replace('tok-1', '[secret:T]'), dir: '.', now: () => t, sample: () => s, measure: async () => ({ disk: s.disk, memory: s.memory }), push: { any: () => any, send: (m) => { if (broken) throw new Error('disk full'); sent.push(m) } }, changed: (p) => told.push(p) })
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
  x.s.idle = 12 * MIN
  await x.pass(2 * MIN)
  assert.deepEqual(x.sent.map((m) => m.tag), ['server:disk', 'server:checks'])
  const y = setup(x.db)
  y.s.disk = { free: 50 * MB, total: 25 * GB }
  await y.pass(HOUR)
  assert.equal(y.sent.length, 0, 'the new process knows')
  await y.pass(DAY)
  assert.equal(y.sent.length, 1)
})

test('a single late look is no news: after the machine was paused all is late for a moment', async () => {
  const x = setup()
  x.s.idle = x.s.late = 11 * MIN
  await x.pass(MIN)
  x.s.idle = x.s.late = 0
  await x.pass(HOUR)
  assert.deepEqual([x.sent, x.told], [[], []])
  x.s.idle = 11 * MIN
  await x.pass(2 * MIN)
  assert.deepEqual([x.sent.map((m) => [m.tag, m.ttl]), x.told.length], [[['server:checks', 7200]], 1])
})

test('a slow service and a config that does not load: one is only shown, the other is told', async () => {
  const x = setup()
  x.s.slow = { name: 'GitHub', ms: HOUR }
  await x.pass(HOUR)
  assert.match(x.told[0][0].text, /^What comes from GitHub is up to 60 min late/)
  assert.equal(x.sent.length, 0)
  const y = setup()
  y.s.map = false
  await y.pass(HOUR)
  assert.deepEqual(y.sent.map((m) => m.body), ['No check runs: the config or a plugin could not be loaded. The server log says why.'])
})

test('no secret gets into a text', async () => {
  const x = setup()
  x.s.sources = [{ name: 'GitHub', text: 'refused tok-1' }]
  await x.pass(20 * MIN)
  assert.equal(x.h.problems()[0].text, 'GitHub: refused [secret:T]')
})

test('noted as told only when it was sent: without a device it is not, and a failed try is made again', async () => {
  const x = setup(undefined, false)
  x.s.disk = { free: 0, total: 25 * GB }
  await x.pass(MIN)
  assert.equal(x.db.kv('_health').get('told'), undefined)
  const y = setup()
  y.s.disk = { free: 0, total: 25 * GB }
  y.broken = true
  await y.pass(5 * MIN)
  assert.deepEqual([y.sent.length, y.db.kv('_health').get('told')], [0, {}])
  y.broken = false
  await y.pass(HOUR)
  assert.equal(y.sent.length, 1)
})

test('a disk that takes nothing more: told once by the server that saw it happen, not by each one that starts into it', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-health-')), 'sg.db'), x = setup(openDb(file))
  await x.pass(MIN)
  const room = fill(file)
  x.s.disk = { free: 0, total: 25 * GB }
  await x.pass(5 * HOUR)
  assert.equal(x.sent.length, 1)
  for (let i = 0; i < 3; i++) { const y = setup(openDb(file)); y.s.disk = x.s.disk; await y.pass(HOUR); assert.equal(y.sent.length, 0) }
  const real = openDb(file), stored = () => { const d = openDb(file), a = d.alerts(); d.close(); return a.length }, z = setup(real)
  real.setAlert({ node: 'a', state: 'sent', at: 1, grp: null })
  await z.pass(MIN)
  assert.deepEqual([real.alerts().length, stored()], [1, 0])
  room()
  await z.pass(MIN)
  assert.equal(stored(), 1, 'what was owed is written within a minute')
})

test('the numbers of this machine are read', async () => {
  const m = await machine('.')
  assert.ok(m.disk!.total > m.disk!.free && m.disk!.free > 0 && m.memory.used > MB)
  assert.equal((await machine('/nowhere')).disk, null)
})

test('memory: the server the app runs on, not the physical machine Docker shows on a small rented one', async () => {
  const lxc = { total: 251 * GB, free: 100 * GB, limit: 0, used: 90 * MB, disk: 9.8 * GB, host: null }
  assert.deepEqual(memoryOf(lxc), { used: 90 * MB, total: null, free: null }) // not believed
  assert.deepEqual(memoryOf({ ...lxc, host: { total: GB, free: 821 * MB } }), { used: 90 * MB, total: GB, free: 821 * MB })
  assert.deepEqual(memoryOf({ ...lxc, limit: 512 * MB }), { used: 90 * MB, total: 512 * MB, free: 422 * MB })
  assert.deepEqual(memoryOf({ ...lxc, limit: 2 ** 63 }), { used: 90 * MB, total: null, free: null }) // "no limit"
  assert.deepEqual(memoryOf({ ...lxc, total: GB, free: 300 * MB }), { used: 90 * MB, total: GB, free: 300 * MB }) // an ordinary server
  const big = { ...lxc, total: 64 * GB, free: 50 * GB, disk: 10 * GB } // much memory, small data disk: only believed with the mounts, as README says
  assert.deepEqual([memoryOf(big).total, memoryOf({ ...big, host: { total: 64 * GB, free: 50 * GB } }).total], [null, 64 * GB])
  assert.deepEqual(ids({ memory: memoryOf(lxc) }), [])
  assert.deepEqual(ids({ memory: memoryOf({ ...lxc, host: { total: GB, free: 40 * MB } }) }), ['memory'])
  // As read on such a server, where `free` said 817 MB were available.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-mem-')), at = { meminfo: path.join(dir, 'meminfo'), cgroup: dir }, seen = { total: 251 * GB, free: 100 * GB, limit: 0 }
  fs.writeFileSync(at.meminfo, 'MemTotal:        1048576 kB\nMemFree:         1047528 kB\nMemAvailable:    1047733 kB\n')
  const free = async (o = seen) => { const m = (await machine('.', at, o)).memory; return [m.total, m.free === null ? null : Math.round(m.free / MB)] }
  assert.deepEqual(await free(), [GB, null]) // what it says about free memory is about one container
  fs.writeFileSync(path.join(dir, 'memory.current'), '772100096\n')
  fs.writeFileSync(path.join(dir, 'memory.stat'), 'anon 208556032\nfile 507334656\nshmem 438272\ninactive_file 362971136\nactive_file 141987840\nslab_reclaimable 36804616\n')
  assert.deepEqual(await free(), [GB, 804])
  assert.deepEqual(await free({ ...seen, limit: 512 * MB }).then(([t]) => t), 512 * MB)
  const same = async (meminfo: string) => (await machine('.', { ...at, meminfo }, { total: GB, free: 300 * MB, limit: 0 }, GB / 10)).memory
  assert.deepEqual([(await same(at.meminfo)).total, (await same('/nowhere')).total], [GB, null], 'much memory and a small disk: the mount says that it is right')
  assert.deepEqual(await free({ total: GB, free: 300 * MB, limit: 0 }), [GB, 300]) // an ordinary server: what the system says is right
})
