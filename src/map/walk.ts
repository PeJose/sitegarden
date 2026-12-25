import type { Pt } from '../gen/types'

export type Dir = 'left' | 'right' | 'up' | 'down'
const AXIS: Record<Dir, Pt> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }

// The place an arrow key means: the nearest one within 45 degrees of it; with nothing there, the nearest that is ahead at all.
// Plain distance on purpose: counting a step aside double felt the same and left a node now and then that no arrow led to, and the pins are one Tab stop.
export function next(from: string, dir: Dir, pins: Iterable<[string, Pt]>): string | null {
  const all = [...pins], at = all.find(([id]) => id === from)?.[1], [ax, ay] = AXIS[dir]
  if (!at) return null
  let best: string | null = null, cost = Infinity
  for (const [id, p] of all) {
    const dx = p[0] - at[0], dy = p[1] - at[1], ahead = dx * ax + dy * ay, aside = Math.abs(dx * ay) + Math.abs(dy * ax)
    if (id === from || ahead <= 0) continue
    const c = Math.hypot(ahead, aside) + (aside > ahead ? 1e6 : 0)
    if (c < cost) { best = id; cost = c }
  }
  return best
}
export const closest = (to: Pt, pins: Iterable<[string, Pt]>): string | null =>
  [...pins].reduce<[string | null, number]>((b, [id, p]) => { const d = Math.hypot(p[0] - to[0], p[1] - to[1]); return d < b[1] ? [id, d] : b }, [null, Infinity])[0]
