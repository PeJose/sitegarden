import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { activity, parseCursor, type Query } from './activity'
import { createAudit } from './audit'
import { openDb } from './db'

const DAY = 86_400_000
function setup() {
  let t = 1_000_000_000_000
  const db = openDb(':memory:', () => t), audit = createAudit({ db, now: () => t })
  const pages = (q: Partial<Query>, between = () => {}) => {
    const keys: string[] = []
    for (let before: string | undefined, n = 0; n < 1000; n++) {
      const p = activity(db, { people: true, ...q, before })
      keys.push(...p.entries.map((e) => e.key))
      if (!p.next) return keys
      before = p.next
      between()
    }
    throw new Error('it never ends')
  }
  return { db, audit, pages, at: (v: number) => { t = v }, now: () => t }
}
const down = (node: string) => ({ node, status: 'down', from: 'ok' })

test('pages of any size give every row once and in one order, also when many share a time and rows move to the archive meanwhile', () => {
  const { db, audit, pages, at, now } = setup(), start = now()
  for (let i = 0; i < 60; i++) {
    at(start + Math.floor(i / 12) * DAY) // twelve of each at the same time
    db.append('node.status', down('n'))
    audit.end(audit.begin('wren', 'deploy', `x${i}`), 'done')
    if (i % 3 === 0) db.append('flow.started', { id: `f${i}`, kind: 'deploy', node: 'n', to: null, t0: now() })
    if (i % 5 === 0) db.append('config.applied', { rev: i, source: 'gui' })
    db.append('check.result', { node: 'n', status: 'ok' })
  }
  const all = pages({ limit: 1000 })
  assert.equal(all.length, 60 + 60 + 20 + 12)
  assert.equal(new Set(all).size, all.length)
  for (const limit of [1, 2, 7, 50]) assert.deepEqual(pages({ limit }), all, `pages of ${limit}`)
  let n = 0
  assert.deepEqual(pages({ limit: 5 }, () => { if (++n % 3 === 0) db.prune(start + (n / 3) * DAY / 2) }), all)
  assert.deepEqual(pages({ limit: 4 }), all, 'after everything was moved')
})

test('what comes later does not shift the pages after the cursor', () => {
  const { db, pages, at, now } = setup()
  for (let i = 0; i < 20; i++) { at(now() + 1000); db.append('node.status', down('n')) }
  const before = pages({ limit: 1000 })
  assert.deepEqual(pages({ limit: 6 }, () => { at(now() + 1); db.append('node.status', down('n')) }), before)
})

test('of the status changes only trouble and its end are told, a deploy that passes through is not', () => {
  const { db } = setup()
  for (const [from, status] of [['ok', 'down'], ['down', 'ok'], ['ok', 'working'], ['working', 'ok'], ['ok', 'degraded'], ['degraded', 'working'], ['degraded', 'unknown'], ['unknown', 'ok'], [undefined, 'ok']]) db.append('node.status', { node: 'n', status, from })
  assert.deepEqual(activity(db, { people: false }).entries.map((e) => e.kind === 'status' && `${e.from}>${e.status}`), ['degraded>unknown', 'ok>degraded', 'down>ok', 'ok>down'])
})

test('kinds, nodes and the audit log', () => {
  const { db, audit } = setup()
  db.append('node.status', down('a')); db.append('node.status', down('b'))
  db.append('flow.finished', { id: 'f', kind: 'deploy', node: 'a', to: 'b', t1: 1, result: 'ok' }); db.append('flow.finished', { id: 'g', kind: 'deploy', node: 'a', to: 'c', t1: 1, result: 'ok' })
  db.append('app.updated', { version: '1.10.0', from: null })
  audit.end(audit.begin('wren', 'deploy', 'a'), 'done'); audit.end(audit.begin('wren', 'deploy', 'z'), 'done')
  const kinds = (q: Partial<Query>) => activity(db, { people: true, ...q }).entries.map((e) => e.kind)
  assert.deepEqual(kinds({ kinds: ['config'] }), ['config'])
  assert.deepEqual(kinds({ people: false }).includes('people'), false)
  let read = 0
  activity({ ...db, logged: (...a: Parameters<typeof db.logged>) => (read++, db.logged(...a)) }, { people: true, kinds: Array(1000).fill('config') })
  assert.equal(read, 2, 'the same kind again costs nothing')
  assert.deepEqual(kinds({ people: false, kinds: ['people'] }), [])
  const only = { nodes: ['b'], sources: [{ from: 'a', to: 'b' }], named: (t: string) => t === 'a' }
  assert.deepEqual(kinds({ only }).sort(), ['deploys', 'people', 'status'])
  assert.equal(kinds({ only: { nodes: ['a', 'b'], sources: only.sources, named: () => false }, kinds: ['deploys'] }).length, 2, 'found from both ends, told once')
})

test('a cursor that is none starts at the top', () => {
  assert.deepEqual(parseCursor('12.e3'), { at: 12, source: 'e', id: 3 })
  for (const v of [undefined, '', '1', '1.x3', "1.e3' OR 1", '9999999999999999.e1']) assert.equal(parseCursor(v), null)
})

test('the queries use the indexes of their own', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-act-')), 'x.db')
  openDb(file).close()
  const raw = new DatabaseSync(file), logged = (raw.prepare("SELECT sql FROM sqlite_master WHERE name = 'events_logged'").get() as { sql: string }).sql.split('WHERE ')[1]
  const plan = (t: string, of: string) => (raw.prepare(`EXPLAIN QUERY PLAN SELECT data FROM ${t} WHERE ${logged} AND type = ? ${of} AND (at, id) < (?, ?) ORDER BY at DESC, id DESC LIMIT 9`).all() as { detail: string }[]).map((r) => r.detail)
  for (const t of ['events', 'archive_events']) {
    assert.deepEqual(plan(t, ''), [`SEARCH ${t} USING INDEX ${t}_logged (type=? AND at<?)`])
    assert.deepEqual(plan(t, "AND json_extract(data, '$.node') = ?"), [`SEARCH ${t} USING INDEX ${t}_of_node (<expr>=? AND type=? AND at<?)`])
  }
})
