import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pt } from '../gen/types'
import { arc, boxOf, inView, phase, placeAt, track, TRIP, tripMs } from './path'

test('a place on a path goes by its length, not by its points', () => {
  const t = track([[0, 0], [10, 0], [10, 0], [10, 90]])
  assert.equal(t.len, 100)
  assert.deepEqual([t.at(0), t.at(0.05), t.at(0.1), t.at(0.55), t.at(1)].map((p) => p.map(Math.round)), [[0, 0], [5, 0], [10, 0], [10, 45], [10, 90]])
  assert.deepEqual([t.at(-1), t.at(2)], [[0, 0], [10, 90]])
  assert.deepEqual(t.steps(2, 0.1).map((p) => p.map(Math.round)), [[10, 0], [10, 45], [10, 90]])
  assert.deepEqual([track([[3, 4]]).at(0.5), track([[3, 4], [3, 4]]).at(0.5)], [[3, 4], [3, 4]])
})

test('every page shows a lantern at the same place: it follows from the start of the deploy, whatever the clocks say', () => {
  const ms = tripMs(200)
  assert.equal(phase(1000, 1000 + ms * 2.25, ms), 0.25)
  assert.ok(phase(5000, 4000, ms) >= 0 && phase(5000, 4000, ms) < 1) // this clock is behind the server's
  assert.deepEqual([tripMs(0), tripMs(10_000)], [TRIP.min, TRIP.max])
  assert.deepEqual([placeAt(0), placeAt(TRIP.travel / 2), placeAt(TRIP.travel), placeAt(0.99)], [0, 0.5, 1, 1]) // it rests at the end
})

test('a check flies from end to end, bowed upwards', () => {
  const a: Pt = [0, 0], b: Pt = [300, 0], p = arc(a, b)
  assert.deepEqual([p[0], p.at(-1)], [a, b])
  assert.ok(p.slice(1, -1).every(([, y]) => y < 0 && y > -60))
})

test('on screen or not, with pan and zoom', () => {
  const box = boxOf([[100, 100], [200, 150]], 10), size = { w: 400, h: 300 }
  assert.deepEqual(box, [90, 90, 210, 160])
  assert.deepEqual([[0, 0, 1], [-209, 0, 1], [-211, 0, 1], [0, 211, 1], [-300, 0, 2], [0, -330, 2]].map(([x, y, zoom]) => inView(box, { x, y, zoom }, size)), [true, true, false, false, true, false])
})
