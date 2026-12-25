import { distPoly, distSeg, grow, hit, inside, rot } from '../gen/geom'
import { rngFor } from '../gen/rng'
import type { Box, Pt, World } from '../gen/types'

// The watchtower: sitegarden itself, where the checks start. Its place follows from the map alone, so it is neither in the config nor in the stored positions nor in the tiles.
export const TOWER = 'sitegarden:watchtower' // stands in for a node id when it is picked
// On the screen it never gets smaller than some 24 px, so it grows when the map is far away, from the foot up.
export const towerScale = (zoom: number) => Math.max(1, Math.min(1.6, 30 / (66 * zoom)), 24 / (66 * zoom))
const SLACK = 6 // px a finger may miss the drawing by
// Whether a finger at `p` is on the drawn building: it is tall, so close by its roof and its legs are far from its middle.
export function onTower([x, y]: Pt, v: { x: number; y: number; zoom: number }, p: Pt): boolean {
  const k = v.zoom * towerScale(v.zoom), dx = p[0] - (x * v.zoom + v.x), dy = p[1] - (y * v.zoom + v.y)
  return Math.abs(dx) <= 18 * k + SLACK && dy >= -52 * k - SLACK && dy <= 14 * k + SLACK
}
const GOLDEN = 2.39996323, FROM_PLOT = 58

// The first spot on a seeded spiral around the oldest plot that is clear of every plot, its name and its chips, and of streets and houses too when there is one.
// Walking outwards from a fixed point keeps it where it is when the map grows, unless a new plot takes the place.
type Land = Pick<World, 'seed' | 'bounds' | 'estates' | 'hood'>
function find(w: Land): Pt {
  const { bounds: b, estates, hood } = w, turn = rngFor(w.seed, 'tower')() * 2 * Math.PI
  const words = estates.flatMap((e): Box[] => [[e.tag.x, e.tag.y - e.tag.h, e.tag.x + e.tag.w, e.tag.y + 6], ...Object.values(e.chips).map((c) => c.box), ...e.roads.map((r) => r.labelBox)])
  const local = (p: Pt) => rot(p, -hood.angle, hood.pivot)
  const cells = hood.cells.map((c) => ({ ...c, lines: [...c.streets.matchAll(/M(-?[\d.]+) (-?[\d.]+)([HV])(-?[\d.]+)/g)].map(([, x, y, way, to]): [Pt, Pt] => [[+x, +y], way === 'H' ? [+to, +y] : [+x, +to]]) }))
  const quiet = (p: Pt) => {
    const foot: Box = [p[0] - 40, p[1] - 60, p[0] + 40, p[1] + 30], q = local(p)
    return cells.every((c) => !hit(c.bb, foot) || (c.lines.every(([m, n]) => distSeg(q[0], q[1], m, n) > 34) && c.houses.every((h) => Math.hypot(h.x + 13 - q[0], h.y + 8 - q[1]) > 48) && c.trees.every((t) => Math.hypot(t.x - p[0], t.y - p[1]) > 44)))
      && hood.gates.every((g) => distSeg(p[0], p[1], g.street, g.at) > 34)
  }
  const clear = (p: Pt) => estates.every((e) => Math.hypot(p[0] - e.cx, p[1] - e.cy) > e.r + FROM_PLOT + 1 || (!inside(e.poly, p[0], p[1]) && distPoly(e.poly, p[0], p[1]) > FROM_PLOT))
    && !words.some((t) => hit(grow(t, 6), [p[0] - 26, p[1] - 52, p[0] + 26, p[1] + 16]))
  let spare: Pt | undefined
  for (let i = 0; i < 2500; i++) {
    const r = 22 * Math.sqrt(i), a = turn + i * GOLDEN, p: Pt = [Math.round((estates[0]?.cx ?? 0) + Math.cos(a) * r), Math.round((estates[0]?.cy ?? 0) + Math.sin(a) * r)]
    if (p[0] < b.x + 90 || p[0] > b.x + b.w - 90 || p[1] < b.y + 110 || p[1] > b.y + b.h - 90 || !clear(p)) continue
    if (quiet(p)) return p
    spare ??= p
  }
  return spare ?? [b.x + 90, b.y + 110] // the paper around the plots is wide enough for it
}

// Asked for on every touch, and looking for it takes a phone some 10 ms: once per map.
const found = new WeakMap<Land['estates'], Pt>()
export function towerAt(w: Land): Pt {
  const at = found.get(w.estates) ?? find(w)
  found.set(w.estates, at)
  return at
}
