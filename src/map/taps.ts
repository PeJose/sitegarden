import type { Viewport } from '../lib/view'

type Pt = [number, number]
const TAP_MS = 300, NEAR_PX = 40, FINGER_PX = 22 // half of a 44 px target
const DRAG_PX = 120 // dragged this far after a double tap, the zoom doubles or halves
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])

// The pin a finger means: the nearest one it covers, however small it is drawn, so two close pins split the room between them.
export function nearestPin(pins: Iterable<[string, Pt]>, v: Viewport, p: Pt): string | null {
  let best: string | null = null, reach = Math.max(FINGER_PX, 17 * v.zoom)
  for (const [id, w] of pins) {
    const d = dist([w[0] * v.zoom + v.x, w[1] * v.zoom + v.y], p)
    if (d <= reach) { best = id; reach = d }
  }
  return best
}

// Tells taps apart. A tap acts at once, so nothing waits for a second one: that is why only a tap on empty map can start a double tap.
export class Taps {
  again = false // this press follows a tap on the map at the same spot
  private last: { t: number; p: Pt } | null = null
  private t0 = 0
  private p0: Pt = [0, 0]
  down(t: number, p: Pt) {
    this.again = !!this.last && t - this.last.t < TAP_MS && dist(p, this.last.p) < NEAR_PX
    this.last = null
    this.t0 = t; this.p0 = p
  }
  // `fingers` that tapped, 0 when any of them moved.
  up(t: number, fingers: number, pin: string | null): 'tap' | 'in' | 'out' | null {
    if (fingers === 2) return t - this.t0 < TAP_MS ? 'out' : null
    if (fingers !== 1) return null
    if (this.again) return 'in'
    if (!pin) this.last = { t, p: this.p0 }
    return 'tap'
  }
}
export const dragZoom = (zoom: number, dy: number) => zoom * 2 ** (dy / DRAG_PX)
