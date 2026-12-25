import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Deploy } from '../mock/types'
import { createPings, createTrips, GAP_MS, GATHER_MS, WAVE, type Clock } from './trips'

const d = (id: string): Deploy => ({ id, node: 'r', to: 's', edgeId: 'r>s', t0: 0 })
function trips() {
  const log: string[] = []
  return { log, take: () => log.splice(0), t: createTrips({ begin: (x) => log.push(`+${x.id}`), end: (id, r) => log.push(`-${id} ${r}`) }) }
}

test('a deploy that is under way when the page opens is drawn once, and ends with what the server said', () => {
  const { t, take } = trips()
  t.sync([d('a')], true); t.sync([d('a')], true)
  assert.deepEqual(take(), ['+a'])
  t.sync([d('a'), d('b')], true)
  t.result('a', 'ok'); t.sync([d('b')], true)
  t.result('b', 'cancelled'); t.sync([], true)
  assert.deepEqual(take(), ['+b', '-a ok', '-b cancelled'])
  t.sync([], true)
  assert.deepEqual(take(), [])
})

test('an end nobody heard: it goes as soon as the list no longer has it, without a colour', () => {
  const { t, take } = trips()
  t.sync([d('a')], true); t.sync([d('c')], true)
  assert.deepEqual(take(), ['+a', '-a unknown', '+c'])
})

test('without the server nothing is shown as on its way; what still goes comes back with its answer', () => {
  const { t, take } = trips()
  t.sync([d('a'), d('b')], true); t.sync([d('a'), d('b')], false)
  assert.deepEqual(take(), ['+a', '+b', '-a unknown', '-b unknown'])
  t.sync([d('b')], true)
  assert.deepEqual(take(), ['+b'])
})

test('a result for a deploy that is not drawn is not kept for a later one', () => {
  const { t, take } = trips()
  t.result('a', 'failed'); t.sync([d('a')], true); t.sync([], true)
  assert.deepEqual(take(), ['+a', '-a unknown'])
  t.sync([d('a')], true); t.clear(); t.sync([d('a')], true)
  assert.deepEqual(take(), ['+a', '+a']) // cleared: the map was away, and starts again from the list
})

function pings(takes = 1500) {
  let now = 0, due: { at: number; f: () => void }[] = []
  const flown: [number, string[]][] = []
  const clock: Clock = { now: () => now, set: (f, ms) => { const x = { at: now + ms, f }; due.push(x); return () => { due = due.filter((y) => y !== x) } } }
  const p = createPings((nodes) => { flown.push([now, nodes]); return takes }, clock)
  return { p, flown, waiting: () => due.length, run(ms: number) { for (const end = now + ms; ;) { const x = due.sort((a, b) => a.at - b.at)[0]; if (!x || x.at > end) { now = end; return } now = x.at; due.shift(); x.f() } } }
}

test('"Check everything" with 100 nodes is one wave; no timer waits afterwards', () => {
  const { p, flown, run, waiting } = pings()
  for (let i = 0; i < 100; i++) { p.hear(`n${i}`, false); run(3) }
  run(60_000)
  assert.deepEqual([flown.length, flown[0][0], flown[0][1][0], waiting()], [1, GATHER_MS, 'n99', 0])
  for (let i = 0; i < 100; i++) { p.hear(`n${i}`, false); run(30) } // a slow round: a second wave, after the quiet time
  run(60_000)
  assert.deepEqual([flown.length, waiting()], [3, 0])
  assert.ok(flown[2][0] - flown[1][0] >= GAP_MS)
})

test('checks all day: the map rests nine tenths of the time, however many nodes there are', () => {
  for (const nodes of [25, 100, 1000]) {
    const { p, flown, run } = pings()
    for (let i = 0; i < nodes * 10; i++) { p.hear(`n${i % nodes}`, false); run(60_000 / nodes) }
    const share = (flown.length * 1500) / 600_000
    assert.ok(share > 0.03 && share < 0.1, `${nodes}: ${share}`)
    assert.ok(flown.every(([, l]) => l.length <= 50 && new Set(l).size === l.length))
  }
  assert.equal(WAVE, 8)
})

test('a check somebody asked for flies at once, also in the quiet time, and does not fly again with the others', () => {
  const { p, flown, run } = pings()
  p.hear('a', false); run(1000)
  p.hear('b', false); p.hear('c', true); p.hear('b', true)
  assert.deepEqual(flown, [[500, ['a']], [1000, ['c']], [1000, ['b']]])
  run(60_000)
  assert.deepEqual(flown.slice(3).flatMap(([, l]) => l), [])
})

test('"Check now" on a node with two checks is one dot; the next round counts again', () => {
  const { p, flown, run } = pings()
  p.hear('a', true); run(900); p.hear('a', false); run(5000); p.hear('a', false); run(1000)
  assert.deepEqual(flown, [[0, ['a']]])
  run(GAP_MS); p.hear('a', false); run(1000)
  assert.equal(flown.length, 2)
})

test('when nothing was shown there is no quiet time; clear forgets what waits', () => {
  const { p, flown, run, waiting } = pings(0)
  p.hear('a', false); run(600); p.hear('b', false); run(600)
  assert.deepEqual(flown.map(([t]) => t), [500, 1100])
  p.hear('c', false); p.clear(); run(60_000)
  assert.deepEqual([flown.length, waiting()], [2, 0])
})
