import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDb } from './db'
import { createFlows, type Flow, type FlowResult } from './flows'

const EDGES = [{ from: 'r', to: 's', type: 'deploy' }, { from: 'r', to: 's2', type: 'deploy' }, { from: 'cms', to: 'r', type: 'webhook' }]
function make(db = openDb(':memory:'), edges = EDGES) {
  const c = { t: 1000 }, events: [string, any][] = [], ended: [Flow, FlowResult][] = [], told: [string, any][] = []
  return { c, db, events, ended, told, flows: createFlows({ db, emit: (t, d) => events.push([t, d]), tell: (t, d) => told.push([t, d]), edges: () => edges, now: () => c.t, ended: (f, r) => ended.push([f, r]) }) }
}
const F = { id: 'run:1', kind: 'deploy' as const, node: 'r', check: 'deploy', t0: 900 }

test('started and finished are told once, along every deploy edge', () => {
  const { c, events, ended, flows } = make()
  flows.start(F); flows.start(F)
  assert.deepEqual(events, [['flow.started', { id: 'run:1', kind: 'deploy', node: 'r', to: 's', edgeId: 'r>s', t0: 900 }], ['flow.started', { id: 'run:1:1', kind: 'deploy', node: 'r', to: 's2', edgeId: 'r>s2', t0: 900 }]])
  assert.deepEqual([flows.arriving('s'), flows.arriving('r')], [true, false])
  events.length = 0
  flows.finish('run:1', 'r', 'ok', 950); flows.finish('run:1', 'r', 'failed')
  assert.deepEqual(events[0], ['flow.finished', { id: 'run:1', kind: 'deploy', node: 'r', to: 's', edgeId: 'r>s', t1: 950, result: 'ok' }])
  assert.deepEqual([events.length, ended.map(([f, r]) => [f.to, r]), flows.active()], [2, [['s', 'ok'], ['s2', 'ok']], []])
  flows.start({ ...F, id: 'run:2', t0: 0 })
  assert.equal(flows.active()[0].t0, 1000)
  c.t += 16 * 60_000
  assert.deepEqual([flows.arriving('s'), flows.open('r')], [true, ['run:2']]) // how long an outage is kept quiet is up to alerts.ts
})

test('without an edge it is only at its node; a restart goes on with it; it ends when nobody follows it any more', () => {
  const a = make(undefined, [])
  a.flows.start(F)
  assert.deepEqual([a.flows.active()[0].to, a.flows.active()[0].edgeId], [null, null])
  const b = make(a.db)
  assert.deepEqual(b.flows.active().map((f) => f.id), ['run:1'])
  b.flows.start(F)
  assert.deepEqual(b.events, [])
  assert.deepEqual([...b.flows.keep(new Set(['deploy@r']))], ['deploy@r'])
  assert.deepEqual(b.events, [])
  b.flows.keep(new Set(['github@r']))
  assert.deepEqual((b.events as [string, any][]).map(([t, d]) => [t, d.result]), [['flow.finished', 'unknown']])
})

test('a check that has just left the config starts nothing', () => {
  const db = openDb(':memory:'), flows = createFlows({ db, emit: () => assert.fail(), edges: () => EDGES, followed: (k) => k !== 'deploy@r' })
  flows.start(F)
  assert.deepEqual(flows.active(), [])
})

test('a pulse is told along its edges and never stored, at most one a second for each edge', () => {
  const { c, db, events, told, flows } = make()
  flows.pulse({ kind: 'webhook', node: 'cms' }); flows.pulse({ kind: 'webhook', node: 'cms' })
  assert.deepEqual(told, [['flow.pulse', { kind: 'webhook', node: 'cms', to: 'r', edgeId: 'cms>r' }]])
  c.t += 1000
  flows.pulse({ kind: 'webhook', node: 'cms', to: 'r' })
  assert.equal(told.length, 2)
  flows.pulse({ kind: 'webhook', node: 'r' }); flows.pulse({ kind: 'webhook', node: 'cms', to: 'x' }) // deploy edges only, and no such edge
  assert.deepEqual([told.length, events, flows.active(), make(db).flows.active()], [2, [], [], []])
})
