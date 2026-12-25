import { distPoly, f1, hit, inside } from './geom'
import type { Box, Estate, Pt, Seat, World } from './types'

// The watchtower: sitegarden itself, where the checks start. Its place is kept with the positions of the estates, under this id, which no node or group has.
// On a new map the place is the centre and everything is laid out around it (`centre`, layout.ts, hood.ts). A map from before 1.12 is not rearranged by an update:
// there the tower takes the free spot nearest to the middle (`findSeat`), and nothing in the tiles knows about it.
export const TOWER = 'sitegarden:watchtower'

// What it needs around the middle of the building, which stands this far above its foot. Distances are to plots, their names, chips and path labels.
const MIDDLE = 40
export const middleOf = (s: { x: number; y: number }): Pt => [s.x, s.y - MIDDLE]
export const SIGHT: Box = [-90, -130, 90, 50] // the building with its knoll, seen from the foot
const TOUCH = 95 // closer than this something would touch it
export const CLEARING = 185 // kept free around the centre when an estate is given its place
export const GRAZE = 115 // a plot that grew may come this close before it has to move
const OPEN = 220 // wider than this no spot is any better

export interface Shape { poly: Pt[]; boxes: Box[]; r: number } // r: no part of the plot itself is further from `at`
export const shapeOf = (e: Estate): Shape => ({
  poly: e.poly, r: Math.max(...e.poly.map((p) => Math.hypot(p[0] - e.cx, p[1] - e.cy))),
  boxes: [[e.tag.x, e.tag.y - e.tag.h, e.tag.x + e.tag.w, e.tag.y + 6], ...Object.values(e.chips).map((c) => c.box), ...e.roads.map((r) => r.labelBox)],
})
// How far a point is from a plot and all its words, 0 inside of it.
export function away(s: Shape, x: number, y: number): number {
  const near = Math.min(...s.boxes.map((b) => Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]))))
  return near === 0 || inside(s.poly, x, y) ? 0 : Math.min(near, distPoly(s.poly, x, y))
}

type Land = Pick<World, 'bounds' | 'estates'>
const STEP = 40, REACH = 1400
// The middle of a free area near the middle of the estates: room counts up to OPEN, and a wider spot is worth a walk of three times what it is wider.
export function findSeat({ estates, bounds: b }: Land): Seat {
  if (!estates.length) return { x: 0, y: 0 }
  const shapes = estates.map((e) => { const s = shapeOf(e); return { e, s, reach: Math.max(s.r, ...s.boxes.flatMap((b) => [b[0], b[2]].flatMap((x) => [b[1], b[3]].map((y) => Math.hypot(x - e.cx, y - e.cy))))) } }), n = estates.length
  const mx = Math.round(estates.reduce((a, e) => a + e.cx, 0) / n), my = Math.round(estates.reduce((a, e) => a + e.cy, 0) / n)
  let best: Seat | undefined, top = -Infinity
  const look = (p: Seat, walk: number) => {
    if (p.x < b.x + 150 || p.x > b.x + b.w - 150 || p.y < b.y + 170 || p.y > b.y + b.h - 110 || OPEN - walk / 3 <= top) return
    const [x, y] = middleOf(p)
    let room = OPEN
    for (const { e, s, reach } of shapes) {
      if (Math.hypot(x - e.cx, y - e.cy) - reach < room) room = Math.min(room, away(s, x, y))
      if (!room) return
    }
    const worth = room - walk / 3 - (room < TOUCH ? 10_000 : 0)
    if (worth > top) { top = worth; best = p }
  }
  for (let ring = 0; ring * STEP <= REACH; ring++) for (let i = -ring; i <= ring; i++) for (const [dx, dy] of ring === Math.abs(i) ? Array.from({ length: 2 * ring + 1 }, (_, k) => [i, k - ring]) : [[i, -ring], [i, ring]])
    look({ x: mx + dx * STEP, y: my + dy * STEP }, Math.hypot(dx, dy) * STEP)
  return best ?? { x: b.x + 150, y: b.y + 170 } // the paper around the plots is wide enough for it
}
// Whether it can stay where it is: a node or an estate more does not send it away, only something that reaches it.
export function stays(at: Seat, { estates, bounds: b }: Land): boolean {
  const [x, y] = middleOf(at)
  return hit([at.x, at.y, at.x, at.y], [b.x + 100, b.y + 130, b.x + b.w - 100, b.y + b.h - 60]) && estates.every((e) => away(shapeOf(e), x, y) >= TOUCH - 10)
}

// The streets around a centre: they end at the edge of its clearing, and from up to three of these ends, well apart, a lane goes on to the knoll.
const EDGE = 150
export const inClearing = (c: Seat | undefined, p: Pt, more = 0) => { if (!c) return false; const [x, y] = middleOf(c); return Math.hypot(p[0] - x, p[1] - y - 20) < EDGE + more }
export function lanes(c: Seat, ends: Pt[]): string[] {
  const at: Pt = [c.x, c.y + 2], turn = (p: Pt) => Math.atan2(p[1] - at[1], p[0] - at[0]), took: Pt[] = []
  for (const p of [...ends].sort((a, b) => Math.hypot(a[0] - at[0], a[1] - at[1]) - Math.hypot(b[0] - at[0], b[1] - at[1])))
    if (took.length < 3 && took.every((q) => Math.cos(turn(p) - turn(q)) < 0.2)) took.push(p)
  return took.map((p) => {
    const a = turn(p), to: Pt = [at[0] + Math.cos(a) * 52, at[1] + Math.sin(a) * 22], dx = to[0] - p[0], dy = to[1] - p[1]
    return `M${f1(p[0])} ${f1(p[1])} C${f1(p[0] + dx / 3 - dy * 0.14)} ${f1(p[1] + dy / 3 + dx * 0.14)} ${f1(p[0] + (dx * 2) / 3 + dy * 0.1)} ${f1(p[1] + (dy * 2) / 3 - dx * 0.1)} ${f1(to[0])} ${f1(to[1])}`
  })
}
