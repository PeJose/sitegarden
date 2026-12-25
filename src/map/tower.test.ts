import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeEstate } from '../../server/mock'
import { distPoly, inside } from '../gen/geom'
import { rngFor } from '../gen/rng'
import type { ConfigEstate, Pt } from '../gen/types'
import { generateWorld } from '../gen/world'
import { TOWER, towerAt } from './tower'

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
