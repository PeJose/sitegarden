import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeEstate } from '../../server/mock'
import { genEstate } from '../gen/estate'
import { layout } from '../gen/layout'
import { rngFor } from '../gen/rng'
import { away, CLEARING, findSeat, GRAZE, middleOf, shapeOf, SIGHT, TOWER } from '../gen/tower'
import type { ConfigEstate, Positions, Pt, World } from '../gen/types'
import { generateWorld } from '../gen/world'
import { HIGH, onTower, ROOF, towerAt, towerScale, WIDE } from './tower'

const plant = (seed: string, n: number, es: ConfigEstate[] = []) => { for (let i = es.length; i < n; i++) es.push(makeEstate(rngFor('tower', seed, i), es.map((e) => e.id))); return es }
const map = (seed: string, estates: ConfigEstate[], saved: Positions = {}) => generateWorld({ accountSeed: seed, estates } as never, saved)
// Places as the versions before 1.12 stored them: the first estate in the middle, no watchtower.
const older = (seed: string, estates: ConfigEstate[]) => layout(seed, estates.map((e) => ({ id: e.id, ...shapeOf(genEstate(seed, e, 0, 0, map(seed, []).hood.angle)) })), {})
const room = (w: World) => Math.min(...w.estates.map((e) => away(shapeOf(e), ...middleOf(w.tower))))

test('on a new map the watchtower is the centre: the estates stand around it, clear of it with all their words, on every side', () => {
  for (const seed of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) for (const n of [1, 2, 3, 6, 12]) {
    const w = map(seed, plant(seed, n))
    assert.deepEqual(w.tower, { x: 0, y: 0, centre: true })
    assert.ok(room(w) >= CLEARING - 1, `${seed} ${n}: ${room(w)}`)
    if (n < 3) continue
    const turns = w.estates.map((e) => Math.atan2(e.cy, e.cx)).sort((a, b) => a - b), gaps = turns.map((t, i) => (turns[i + 1] ?? turns[0] + 2 * Math.PI) - t)
    assert.ok(Math.max(...gaps) < Math.PI * 1.12, `${seed} ${n}: all on one side`)
  }
})

test('it stays there, and so does every estate, while the map grows, shrinks and is read again', () => {
  for (const seed of ['a', 'b', 'c']) {
    const es = plant(seed, 3)
    let w = map(seed, es)
    for (let n = 4; n < 14; n++) {
      const next = map(seed, plant(seed, n, es), w.positions)
      assert.deepEqual(next.tower, w.tower)
      for (const e of w.estates) assert.deepEqual(next.positions[e.id], w.positions[e.id])
      assert.ok(room(next) >= CLEARING - 1)
      w = next
    }
    assert.deepEqual(map(seed, es, w.positions), w)
    assert.deepEqual(map(seed, es.slice(3), w.positions).tower, w.tower)
  }
})

test('a plot that grew into the clearing steps back a little, the others stay', () => {
  const es = plant('b', 4), w = map('b', es), first = es[0].id, near = { x: Math.round(w.positions[first].x * 0.75), y: Math.round(w.positions[first].y * 0.75) }
  const next = map('b', es, { ...w.positions, [first]: near })
  assert.ok(room(next) >= GRAZE - 1)
  assert.ok(Math.hypot(next.positions[first].x - w.positions[first].x, next.positions[first].y - w.positions[first].y) < 250)
  for (const e of es.slice(1)) assert.deepEqual(next.positions[e.id], w.positions[e.id])
})

test('streets and houses leave the clearing free', () => {
  let lanes = 0
  for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
    const w = map(seed, plant(seed, 5)), { hood } = w, c = Math.cos(hood.angle), s = Math.sin(hood.angle)
    const far = (x: number, y: number) => Math.hypot(x * c - y * s, x * s + y * c + 20) // from the middle of the clearing
    for (const cell of hood.cells) {
      for (const h of cell.houses) assert.ok(far(h.x + 13, h.y + 8) > 150, 'a house')
      for (const t of cell.trees) assert.ok(Math.hypot(t.x, t.y + 20) > 150, 'a tree')
      for (const [, x, y, way, to] of cell.streets.matchAll(/M(-?[\d.]+) (-?[\d.]+)([HV])(-?[\d.]+)/g)) for (let k = 0; k <= 1; k += 0.05) assert.ok(way === 'H' ? far(+x + (+to - +x) * k, +y) > 149 : far(+x, +y + (+to - +y) * k) > 149, 'a street')
    }
    lanes += hood.lanes!.length
    assert.ok(hood.lanes!.length <= 3)
  }
  assert.ok(lanes > 0)
})

test('a map from before keeps every place, its size and its streets; the watchtower takes a free spot near the middle, clear of everything', () => {
  for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) for (const n of [1, 3, 6, 20]) {
    const es = plant(seed, n), saved = older(seed, es), w = map(seed, es, saved), { [TOWER]: at, ...places } = w.positions
    assert.deepEqual(places, saved)
    assert.ok(!w.tower.centre && !('lanes' in w.hood))
    assert.deepEqual(w.tower, at)
    assert.ok(room(w) >= 95, `${seed} ${n}: ${room(w)}`)
    const mx = w.estates.reduce((a, e) => a + e.cx, 0) / n, my = w.estates.reduce((a, e) => a + e.cy, 0) / n
    assert.ok(Math.hypot(w.tower.x - mx, w.tower.y - my) < 800)
    assert.deepEqual(findSeat(w), findSeat(JSON.parse(JSON.stringify(w)))) // here and in the browser the same
    assert.deepEqual(map(seed, es, w.positions), w)
    const { tower: _, ...saidNothing } = w
    assert.deepEqual(towerAt({ ...saidNothing, estates: [...w.estates] }), [w.tower.x, w.tower.y])
  }
})

test('there too it does not move when something is planted or taken away, and nothing is planted on it', () => {
  for (const seed of ['a', 'c', 'e']) {
    const es = plant(seed, 5)
    let w = map(seed, es, older(seed, es))
    const at = w.tower
    for (let n = 6; n < 14; n++) { w = map(seed, plant(seed, n, es), w.positions); assert.deepEqual(w.tower, at); assert.ok(room(w) >= 85) }
    assert.deepEqual(map(seed, es.slice(0, 4), w.positions).tower, at)
  }
})

test('one spot that something has reached is given up for another', () => {
  const es = plant('a', 3), w = map('a', es, older('a', es)), e = w.estates[0], next = map('a', es, { ...w.positions, [TOWER]: { x: e.cx, y: e.cy } })
  assert.notDeepEqual(next.tower, { x: e.cx, y: e.cy })
  assert.ok(room(next) >= 95)
})

test('a map with nothing on it has a place for it too', () => {
  assert.deepEqual(towerAt(map('x', [])), [0, 0])
})

test('no plot is planted inside another', () => {
  const w = map('f', plant('f', 30))
  for (const a of w.estates) for (const b of w.estates) if (a !== b) assert.ok(away({ ...shapeOf(a), boxes: [[1e9, 1e9, 1e9, 1e9]] }, b.cx, b.cy) > 0, `${b.id} in ${a.id}`)
})

test('a finger on any part of the drawing means it, at every zoom, and beside it does not', () => {
  const at: Pt = [100, 200]
  for (const zoom of [0.1, 0.3, 0.6, 1, 2.5]) {
    const v = { x: 30, y: -40, zoom }, k = zoom * towerScale(zoom), on = (dx: number, dy: number) => onTower(at, v, [100 * zoom + 30 + dx * k, 200 * zoom - 40 + dy * k])
    assert.deepEqual([on(0, -111), on(0, 13), on(-36, -76), on(24, 5)], [true, true, true, true])
    assert.deepEqual([onTower(at, v, [100 * zoom + 30 + Math.max(38 * k, 16) + 8, 200 * zoom - 40]), onTower(at, v, [100 * zoom + 30, 200 * zoom - 40 + ROOF * k - 8])], [false, false])
    assert.ok(HIGH * k >= 33.9)
  }
  assert.ok(SIGHT[0] < -WIDE / 2 && SIGHT[1] < ROOF)
})
