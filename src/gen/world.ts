import { genEstate } from './estate'
import { union } from './geom'
import { genHood } from './hood'
import { layout } from './layout'
import { findSeat, shapeOf, SIGHT, stays, TOWER } from './tower'
import { tiledBox } from '../lib/view'
import { range, rngFor } from './rng'
import type { Box, Config, Positions, World } from './types'

const PAD = 520 // blank paper around the outermost estate, so the map can be panned past the edge

// Pure and deterministic: same config + saved positions -> identical World. Estates are generated from their own id,
// so adding or removing one changes nothing about the others except where the layout puts new ones.
export function generateWorld(cfg: Config, saved: Positions = {}): World {
  const seed = cfg.accountSeed
  const angle = -0.42 + range(rngFor(seed, 'hood', 'angle'), -0.07, 0.07)
  const probe = cfg.estates.map((ce) => ({ id: ce.id, ...shapeOf(genEstate(seed, ce, 0, 0, angle)) }))
  const fresh = !cfg.estates.some((e) => saved[e.id]) // nothing that would have to move: the watchtower is the centre
  const had = fresh ? { x: 0, y: 0, centre: true } : saved[TOWER], centre = had?.centre ? had : undefined
  const places = layout(seed, probe, saved, had)
  const estates = cfg.estates.map((ce) => genEstate(seed, ce, places[ce.id].x, places[ce.id].y, angle))
  const around: Box[] = centre ? [[SIGHT[0] + centre.x, SIGHT[1] + centre.y, SIGHT[2] + centre.x, SIGHT[3] + centre.y]] : []
  const bb = estates.length ? union([...estates.map((e) => e.bb), ...around]) : [-400, -300, 400, 300]
  const x = Math.floor((bb[0] - PAD) / 64) * 64, y = Math.floor((bb[1] - PAD) / 64) * 64
  const bounds = { x, y, w: Math.ceil((bb[2] + PAD - x) / 64) * 64, h: Math.ceil((bb[3] + PAD - y) / 64) * 64 }
  const tower = centre ?? (had && stays(had, { estates, bounds }) ? had : findSeat({ estates, bounds }))
  return { seed, bounds, estates, hood: genHood(seed, estates, tiledBox(bounds), angle, centre), positions: { ...places, [TOWER]: tower }, tower }
}
