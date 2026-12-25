import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { DriftError, openDb } from './db'

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-db-')), 'sitegarden.db')

test('events get growing ids and can be read after an id', () => {
  const db = openDb(tmp())
  const ids = ['a', 'b', 'c', 'd'].map((t) => db.append(t, { t }).id)
  assert.deepEqual(ids, [1, 2, 3, 4])
  assert.deepEqual(db.eventsAfter(2).map((e) => [e.id, e.type, e.data]), [[3, 'c', { t: 'c' }], [4, 'd', { t: 'd' }]])
  assert.equal(db.lastEventId(), 4)
  db.close()
})

test('cache keeps when it was fetched', () => {
  let t = 1000
  const db = openDb(tmp(), () => t)
  db.cacheSet('k', { v: 1 })
  t = 5000
  assert.deepEqual(db.cacheGet('k'), { value: { v: 1 }, fetched_at: 1000 })
  assert.equal(db.cacheGet('nope'), undefined)
  db.close()
})

test('plugin key-values are namespaced', () => {
  const db = openDb(tmp())
  db.kv('a').set('cursor', 1)
  db.kv('b').set('cursor', 2)
  assert.equal(db.kv('a').get('cursor'), 1)
  assert.equal(db.kv('b').get('cursor'), 2)
  db.kv('a').delete('cursor')
  assert.equal(db.kv('a').get('cursor'), undefined)
  assert.equal(db.kv('b').get('cursor'), 2)
  db.close()
})

test('data survives reopening the file, ids keep growing', () => {
  const f = tmp()
  const a = openDb(f)
  a.append('x', 1)
  a.saveSnapshot('n', 'http', 'ok')
  a.saveSnapshot('n', 'http', 'down', 'timeout')
  a.kv('p').set('k', 'v')
  a.close()
  const b = openDb(f)
  assert.equal(b.append('y', 2).id, 2)
  assert.deepEqual(b.snapshots().map((s) => [s.node, s.check_id, s.status, s.detail]), [['n', 'http', 'down', 'timeout']])
  assert.equal(b.kv('p').get('k'), 'v')
  b.close()
})

test('revisions grow, a stale base is rejected and only one of two racing stores wins', () => {
  const f = tmp(), a = openDb(f), b = openDb(f)
  assert.equal(a.latestRev(), 0)
  assert.equal(a.storeRev(0, 'one', 'bootstrap'), 1)
  assert.equal(a.storeRev(1, 'two', 'cli'), 2)
  assert.deepEqual([a.getRev(2)?.yaml, a.getRev(2)?.source, a.getRev(9)], ['two', 'cli', undefined])
  assert.throws(() => a.storeRev(1, 'late', 'cli'), (e) => e instanceof DriftError && e.latest === 2)
  const results = [a, b].map((d) => { try { return d.storeRev(2, 'x', 'gui') } catch (e) { return e } })
  assert.equal(results.filter((r) => r === 3).length, 1)
  assert.ok(results.some((r) => r instanceof DriftError))
  assert.equal(b.latestRev(), 3)
  a.close(); b.close()
})

test('ms is stored with the snapshot and its history; a file from before the column gets it on open', () => {
  const f = tmp(), old = new DatabaseSync(f)
  openDb(f).close()
  for (const t of ['snapshots', 'snapshot_history']) old.exec(`ALTER TABLE ${t} DROP COLUMN ms`)
  old.exec(`INSERT INTO snapshots(node, check_id, status, at) VALUES('n', 'old', 'ok', 1)`)
  old.close()
  const db = openDb(f)
  assert.equal(db.snapshots()[0].ms, null)
  db.saveSnapshot('n', 'http', 'ok', undefined, 120)
  db.saveSnapshot('n', 'old', 'down')
  assert.deepEqual(db.snapshots().map((s) => [s.check_id, s.ms]), [['http', 120], ['old', null]])
  db.close()
  openDb(f).close() // a second open does not add the column again
})

test('prune moves old events and check history to the archive (check.result dropped), keeps the latest snapshot', () => {
  let t = 1000
  const f = tmp(), db = openDb(f, () => t)
  db.append('old', {}); db.append('check.result', {}); db.saveSnapshot('a', 'c', 'down', undefined, 5)
  t = 9000
  db.append('new', {}); db.saveSnapshot('a', 'c', 'ok', undefined, 7)
  assert.equal(db.prune(5000), 3)
  assert.deepEqual([db.eventsAfter(0).map((e) => e.type), db.history('a', 10).map((r) => r.ms), db.snapshots().map((s) => s.status)], [['new'], [7], ['ok']])
  db.close()
  const raw = new DatabaseSync(f) // the per-node history read uses its index instead of a scan
  assert.deepEqual(raw.prepare('SELECT type FROM archive_events').all().map((r: any) => r.type), ['old'])
  assert.deepEqual(raw.prepare('SELECT status, ms FROM archive_history').all().map((r: any) => [r.status, r.ms]), [['down', 5]])
  const plan = raw.prepare('EXPLAIN QUERY PLAN SELECT check_id, status, at, ms FROM snapshot_history WHERE node = ? ORDER BY rowid DESC LIMIT ?').all('a', 10) as { detail: string }[]
  assert.match(plan.map((p) => p.detail).join(' '), /snapshot_history_node/)
  raw.close()
})

test('sessions: found until they expire, extended, removed; prune drops the expired ones; a v4 file gets the table', () => {
  let t = 1000
  const f = tmp(), old = new DatabaseSync(f)
  openDb(f).close()
  old.exec('DROP TABLE sessions; PRAGMA user_version=4')
  old.close()
  const db = openDb(f, () => t)
  db.addSession('h1', 'owner', 5000); db.addSession('h2', 'owner', 9000)
  assert.deepEqual([db.session('h1', 4999)?.user, db.session('h1', 5000), db.session('nope', 0)], ['owner', undefined, undefined])
  db.extendSession('h1', 20_000)
  assert.equal(db.session('h1', 15_000)?.expires, 20_000)
  t = 10_000; db.prune(0)
  assert.deepEqual([db.session('h2', 0), db.session('h1', 0)?.user], [undefined, 'owner'])
  db.removeSession('h1')
  assert.equal(db.session('h1', 0), undefined)
  db.close()
})

test('api tokens: found by hash only, never listed with it, touched, revoked; a v5 file gets the table', () => {
  const f = tmp(), old = new DatabaseSync(f)
  openDb(f).close()
  old.exec('DROP TABLE api_tokens; PRAGMA user_version=5')
  old.close()
  const db = openDb(f, () => 1000)
  const id = db.addToken('ci', 'h1', 1000)
  assert.deepEqual(db.tokens().map((t) => ({ ...t })), [{ id, name: 'ci', created: 1000, last_used: null }])
  assert.deepEqual([db.tokenByHash('h1')?.name, db.tokenByHash('nope')], ['ci', undefined])
  assert.throws(() => db.addToken('dup', 'h1', 1)) // a hash is unique
  db.touchToken(id, 5000)
  assert.equal(db.tokens()[0].last_used, 5000)
  assert.deepEqual([db.removeToken(id), db.removeToken(id), db.tokenByHash('h1')], [true, false, undefined])
  db.close()
})

test('status changes: only changes are stored, prune keeps them, and a v6 file is filled from its history and archive', () => {
  let t = 0
  const f = tmp(), db = openDb(f, () => t)
  const add = (status: string, check = 'c', node = 'n') => { t += 1000; db.saveSnapshot(node, check, status) }
  for (const s of ['ok', 'ok', 'down', 'down']) add(s)
  add('ok', 'other'); add('ok', 'c', 'm')
  db.prune(3500) // the first three results are in the archive now
  for (let i = 0; i < 5; i++) add('down')
  const read = (d: typeof db) => [...d.statusChanges('n')].map((c) => ({ ...c })), want = [{ check_id: 'other', prev: null, at: 5000 }, { check_id: 'c', prev: 'ok', at: 3000 }, { check_id: 'c', prev: null, at: 1000 }]
  assert.deepEqual(read(db), want)
  db.setAnnounced('n', 'down')
  db.close()
  const old = new DatabaseSync(f)
  old.exec("DROP TRIGGER snapshot_first; DROP TRIGGER snapshot_changed; DROP TABLE status_changes; DROP TABLE node_status; INSERT INTO snapshots(node, check_id, status, at) VALUES('lone', 'c', 'ok', 7); PRAGMA user_version=6")
  old.close()
  const up = openDb(f)
  assert.deepEqual([read(up), [...up.statusChanges('lone')].map((c) => c.at), up.announced().size], [want, [7], 0])
  up.setAnnounced('n', 'down'); up.setAnnounced('m', 'ok'); up.setAnnounced('m')
  up.close()
  const again = openDb(f) // a second open does not fill it again
  assert.deepEqual([read(again), [...again.announced()]], [want, [['n', 'down']]])
  again.close()
})

test('reading status changes only as far as needed leaves the statement free for the next read and write', () => {
  const db = openDb(tmp())
  for (const s of ['ok', 'down', 'ok']) db.saveSnapshot('n', 'c', s)
  for (const c of db.statusChanges('n')) { assert.equal(c.prev, 'down'); break }
  db.saveSnapshot('n', 'c', 'down')
  assert.deepEqual([...db.statusChanges('n')].map((c) => c.prev), ['ok', 'down', 'ok', null])
  db.close()
})

test('an older version running on the file for a while still records status changes', () => {
  let t = 1000
  const f = tmp(), db = openDb(f, () => t)
  db.saveSnapshot('n', 'c', 'down')
  db.close()
  const old = new DatabaseSync(f) // what 1.2.2 runs for each result
  const save = old.prepare('INSERT INTO snapshots(node, check_id, status, at, detail, ms) VALUES(?, ?, ?, ?, NULL, NULL) ON CONFLICT(node, check_id) DO UPDATE SET status=excluded.status, at=excluded.at, detail=excluded.detail, ms=excluded.ms')
  ;['down', 'ok', 'ok', 'down', 'down'].forEach((s, i) => save.run('n', 'c', s, 2000 + i * 1000)) // ends as it began: comparing the latest status would miss this
  old.close()
  const again = openDb(f)
  assert.deepEqual([...again.statusChanges('n')].map((c) => [c.prev, c.at]), [['ok', 5000], ['down', 3000], [null, 1000]])
  again.close()
})

test('notifications: a v7 file gets the tables; an endpoint is one device; old removals go with the daily prune', () => {
  let t = 1000
  const f = tmp(), old = new DatabaseSync(f)
  openDb(f).close()
  old.exec('DROP TABLE push_devices; DROP TABLE push_removed; DROP TABLE alerts; PRAGMA user_version=7')
  old.close()
  const db = openDb(f, () => t), d = { endpoint: 'https://p.example/1', p256dh: 'k', auth: 'a', label: 'Chrome', user: 'owner', created: 1 }
  const id = db.savePushDevice(d)
  assert.equal(db.savePushDevice({ ...d, auth: 'b', created: 2 }), id)
  db.pushDelivered(id, 5)
  assert.deepEqual(db.pushDevices().map((x) => ({ ...x })), [{ ...d, id, auth: 'b', last_ok: 5 }])
  db.setPushRemoved('h', true)
  t += 400 * 86_400_000
  assert.equal(db.pushRemoved('h'), true)
  db.prune(0)
  assert.equal(db.pushRemoved('h'), false)
  db.setAlert({ node: 'b', state: 'sent', at: 2, grp: 'g' }); db.setAlert({ node: 'a', state: 'pending', at: 3, grp: null }); db.setAlert({ node: 'a', state: 'sent', at: 1, grp: null })
  assert.deepEqual(db.alerts().map((a) => [a.node, a.state]), [['a', 'sent'], ['b', 'sent']])
  db.removeAlert('a')
  assert.deepEqual([db.alert('a'), db.alert('b')?.grp], [undefined, 'g'])
  db.close()
})

test('audit: a v8 file gets the table and keeps the rest; the version before runs on the file and back again', () => {
  const f = tmp()
  let db = openDb(f)
  db.setAlert({ node: 'n', state: 'sent', at: 1, grp: null })
  db.close()
  let raw = new DatabaseSync(f)
  raw.exec('DROP TABLE audit; PRAGMA user_version=8')
  raw.close()
  db = openDb(f)
  db.endAudit(db.addAudit({ at: 1, who: 'wren', action: 'deploy', target: 't' }), 'done', null, null)
  assert.equal(db.alert('n')?.state, 'sent')
  db.close()
  raw = new DatabaseSync(f) // 1.6.0 only looks whether the version is below 8, and never at this table
  assert.equal((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 10)
  raw.exec("INSERT INTO events(at, type, data) VALUES(1, 'x', '1'); INSERT OR REPLACE INTO alerts(node, state, at, grp) VALUES('m', 'sent', 2, NULL)")
  raw.close()
  db = openDb(f)
  assert.deepEqual([db.audit(9).map((r) => [r.who, r.result, r.times]), db.alerts().map((a) => a.node)], [[['wren', 'done', 1]], ['n', 'm']])
  db.close()
})

test('activity: a v9 file gets the indexes and keeps the rest; the version before writes to the file and moves rows to the archive, and it all shows', () => {
  const f = tmp()
  let db = openDb(f, () => 1000)
  db.append('node.status', { node: 'n', status: 'down', from: 'ok' })
  db.close()
  let raw = new DatabaseSync(f)
  raw.exec("DROP INDEX events_logged; DROP INDEX events_of_node; DROP INDEX archive_events_logged; DROP INDEX archive_events_of_node; PRAGMA user_version=9")
  raw.close()
  openDb(f).close()
  raw = new DatabaseSync(f) // what 1.9.0 does with it: it only looks whether the version is below 9
  raw.exec(`INSERT INTO events(at, type, data) VALUES(2000, 'node.status', '{"node":"n","status":"ok","from":"down"}'), (2500, 'check.result', '{"node":"n"}');
    INSERT INTO archive_events(id, at, type, data) SELECT id, at, type, data FROM events WHERE at < 1500 AND type != 'check.result'; DELETE FROM events WHERE at < 1500`)
  raw.close()
  db = openDb(f)
  assert.deepEqual(db.logged('node.status', ['n'], 9e9, 0, 9).map((e) => [e.at, JSON.parse(e.data).status]), [[2000, 'ok'], [1000, 'down']])
  assert.deepEqual(db.logged('node.status', [], 9e9, 0, 1).length, 1)
  db.close()
})
