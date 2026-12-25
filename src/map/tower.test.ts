import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeEstate } from '../../server/mock'
import { distPoly, distSeg, inside, rot } from '../gen/geom'
import { rngFor } from '../gen/rng'
import type { ConfigEstate, Pt } from '../gen/types'
import { generateWorld } from '../gen/world'
import { onTower, TOWER, towerAt, towerScale } from './tower'

test('the watchtower stands clear of every plot, pin, name and chip, inside the map, and stays put while the map grows', () => {
  let moved = 0, maps = 0
  for (const seed of ['a', 'b', 'c']) {
    const es: ConfigEstate[] = []
    let pos = {}, last: Pt | null = null
    for (let i = 0; i < 7; i++) {
      es.push(makeEstate(rngFor('tower', seed, i), es.map((e) => e.id)))
      const w = generateWorld({ accountSeed: seed, estates: es } as never, pos), p = towerAt(w), b = w.bounds
      pos = w.positions; maps++
      assert.ok(!JSON.stringify(w).includes(TOWER))
      assert.ok(p[0] > b.x && p[0] < b.x + b.w && p[1] > b.y && p[1] < b.y + b.h)
      for (const e of w.estates) {
        assert.ok(!inside(e.poly, ...p) && distPoly(e.poly, ...p) > 50)
        for (const q of Object.values(e.pins)) assert.ok(Math.hypot(q[0] - p[0], q[1] - p[1]) > 44) // a finger's width each
        for (const [x0, y0, x1, y1] of [...Object.values(e.chips).map((c) => c.box), ...e.roads.map((r) => r.labelBox)]) assert.ok(x1 < p[0] - 26 || x0 > p[0] + 26 || y1 < p[1] - 52 || y0 > p[1] + 16)
      }
      const [hx, hy] = rot(p, -w.hood.angle, w.hood.pivot)
      for (const c of w.hood.cells) {
        for (const h of c.houses) assert.ok(Math.hypot(h.x + 13 - hx, h.y + 8 - hy) > 40, 'on a house')
        for (const t of c.trees) assert.ok(Math.hypot(t.x - p[0], t.y - p[1]) > 40, 'on a tree')
      }
      for (const g of w.hood.gates) assert.ok(distSeg(p[0], p[1], g.street, g.at) > 30, 'on a street')
      assert.deepEqual(towerAt({ ...w, estates: [...w.estates] }), p) // follows from the map alone
      if (last && (last[0] !== p[0] || last[1] !== p[1])) moved++
      last = p
    }
  }
  assert.ok(moved <= maps / 5, `moved ${moved} of ${maps}`)
})

test('a map with nothing on it has a place for it too', () => {
  const w = generateWorld({ accountSeed: 'x', estates: [] } as never), p = towerAt(w)
  assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]))
})

test('a finger on any part of the drawing means it, at every zoom, and beside it does not', () => {
  const at: Pt = [100, 200]
  for (const zoom of [0.1, 0.3, 0.6, 1, 2.5]) {
    const v = { x: 30, y: -40, zoom }, k = zoom * towerScale(zoom), on = (dx: number, dy: number) => onTower(at, v, [100 * zoom + 30 + dx * k, 200 * zoom - 40 + dy * k])
    assert.deepEqual([on(0, -51), on(0, 13), on(-15, -36), on(12, 10)], [true, true, true, true])
    assert.deepEqual([onTower(at, v, [100 * zoom + 30 + 18 * k + 8, 200 * zoom - 40]), onTower(at, v, [100 * zoom + 30, 200 * zoom - 40 - 52 * k - 8])], [false, false])
    assert.ok(66 * k >= 23.9)
  }
})
