import { findSeat, SIGHT, TOWER } from '../gen/tower'
import type { Box, Pt, World } from '../gen/types'

// The watchtower on the screen; where it stands comes with the map (src/gen/tower.ts). TOWER stands in for a node id when it is picked.
export { TOWER }
export const HIGH = 126, WIDE = 92, ROOF = -112 // the drawn building in world units, its foot at 0,0
export const LAMP = 76 // how far its lookout is above the foot: there the dots of the checks start
const LEAST = 34 // px: it grows when the map is far away, from the foot up, so that it is never smaller than this
export const towerScale = (zoom: number) => Math.max(1, LEAST / (HIGH * zoom))
const SLACK = 6 // px a finger may miss the drawing by
// Whether a finger at `p` is on the drawn building: it is tall, so close by its roof and its legs are far from its middle.
export function onTower([x, y]: Pt, v: { x: number; y: number; zoom: number }, p: Pt): boolean {
  const k = v.zoom * towerScale(v.zoom), dx = p[0] - (x * v.zoom + v.x), dy = p[1] - (y * v.zoom + v.y), half = Math.max((WIDE / 2 - 8) * k, 16)
  return Math.abs(dx) <= half + SLACK && dy >= ROOF * k - SLACK && dy <= (HIGH + ROOF) * k + SLACK
}

type Land = Pick<World, 'bounds' | 'estates'> & { tower?: World['tower'] }
// A map saved for offline by an older version does not say where: then it is looked for here, once per map, as the server would.
const found = new WeakMap<Land['estates'], Pt>()
export function towerAt(w: Land): Pt {
  if (w.tower) return [w.tower.x, w.tower.y]
  const s = found.get(w.estates)
  if (s) return s
  const { x, y } = findSeat(w), at: Pt = [x, y]
  found.set(w.estates, at)
  return at
}
export const towerBox = (w: Land): Box => { const [x, y] = towerAt(w); return [x + SIGHT[0], y + SIGHT[1], x + SIGHT[2], y + SIGHT[3]] }
