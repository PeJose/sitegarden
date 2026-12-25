import { inside } from './geom'
import { range, rngFor } from './rng'
import { away, CLEARING, GRAZE, middleOf, type Shape } from './tower'
import type { Box, Positions, Pt, Seat } from './types'

const GOLDEN = 2.39996323
const shift = (s: Shape, x: number, y: number): Shape => ({ r: s.r, poly: s.poly.map((p): Pt => [p[0] + x, p[1] + y]), boxes: s.boxes.map((b): Box => [b[0] + x, b[1] + y, b[2] + x, b[3] + y]) })

// Estates sit on a seeded spiral, in creation order: around the watchtower where it is the centre, so that the first ones already stand on all sides of it, else around the first estate.
// A saved position is kept while it still clears the estates before it (plot sizes can change between versions) and the watchtower; otherwise, like an unsaved estate, it walks outward along its ray until it does.
// Estates without a position keep off a watchtower that is not the centre too, so a new one never sends it away.
export function layout(seed: string, estates: ({ id: string } & Shape)[], saved: Positions, tower?: Seat): Positions {
  const out: Positions = {}
  const placed: ({ x: number; y: number } & Shape)[] = []
  // closest approach of two outlines (sampled points), so elongated plots can sit close without overlapping
  const apart = (a: { x: number; y: number } & Shape, b: { x: number; y: number } & Shape) => Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r > 90
    || a.poly.every((p) => b.poly.every((q) => Math.hypot(p[0] + a.x - q[0] - b.x, p[1] + a.y - q[1] - b.y) > 90))
  const within = (a: { x: number; y: number } & Shape, b: { x: number; y: number } & Shape) => inside(a.poly, b.x - a.x, b.y - a.y) || inside(b.poly, a.x - b.x, a.y - b.y)
  const a0 = rngFor(seed, 'spiral')() * 2 * Math.PI, centre = tower?.centre ? tower : undefined
  const free = (e: Shape, p: { x: number; y: number }, room: number) => { if (!tower) return true; const [x, y] = middleOf(tower); return away(shift(e, p.x, p.y), x, y) >= room }
  estates.forEach((e, i) => {
    const fits = (p: { x: number; y: number }, room: number) => placed.every((q) => apart(q, { ...e, ...p })) && free(e, p, room)
    const was = saved[e.id]
    let pos = was && { x: was.x, y: was.y }
    if (!pos || !fits(pos, centre ? GRAZE : 0)) {
      if (!placed.length && !centre && free(e, { x: 0, y: 0 }, CLEARING)) pos = { x: 0, y: 0 }
      else {
        const o = centre ?? { x: 0, y: 0 }, ang = centre && was ? Math.atan2(was.y - o.y, was.x - o.x) : a0 + i * GOLDEN + range(rngFor(seed, e.id, 'pos'), -0.25, 0.25)
        for (let d = 0; d < 6000; d += 20) {
          pos = { x: o.x + Math.round(Math.cos(ang) * d), y: o.y + Math.round(Math.sin(ang) * d) }
          if (fits(pos, CLEARING) && !placed.some((q) => within(q, { ...e, ...pos! }))) break // a small plot fits inside a big one, clear of its outline
        }
      }
    }
    out[e.id] = pos!
    placed.push({ ...e, ...pos! })
  })
  return out
}
