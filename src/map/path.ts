import type { Box, Pt } from '../gen/types'

export interface Track { len: number; at: (s: number) => Pt; steps: (n: number, from?: number, to?: number) => Pt[] }
// A polyline measured once: `at` gives the point at a share 0..1 of its length, so equal steps are equally far apart whatever the spacing of its points.
export function track(pts: Pt[]): Track {
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const len = cum[cum.length - 1]
  const at = (s: number): Pt => {
    const d = Math.min(1, Math.max(0, s)) * len, i = cum.findIndex((c) => c >= d)
    if (i <= 0) return pts[0]
    const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1), [a, b] = [pts[i - 1], pts[i]]
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  }
  return { len, at, steps: (n, from = 0, to = 1) => Array.from({ length: n + 1 }, (_, i) => at(from + ((to - from) * i) / n)) }
}

// The way a check flies: not quite straight, always bowed upwards.
export function arc(a: Pt, b: Pt, n = 12): Pt[] {
  const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - Math.min(60, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.16)]
  return Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [u * u * a[0] + 2 * u * t * m[0] + t * t * b[0], u * u * a[1] + 2 * u * t * m[1] + t * t * b[1]] })
}

// How a lantern goes: a calm pace whatever the length, a short rest at the end of each trip. `phase` follows from the start of the deploy, so every page that looks shows it at the same place.
export const TRIP = { pace: 38, min: 4500, max: 8000, travel: 0.88, fps: 30 }
export const tripMs = (len: number) => Math.round(Math.min(TRIP.max, Math.max(TRIP.min, (len / TRIP.pace) * 1000)))
export const phase = (t0: number, now: number, ms: number) => ((((now - t0) % ms) + ms) % ms) / ms // also with a clock that is behind the server's
export const placeAt = (phase: number) => Math.min(1, phase / TRIP.travel)

export const boxOf = (pts: Pt[], pad: number): Box => pts.reduce<Box>((b, [x, y]) => [Math.min(b[0], x - pad), Math.min(b[1], y - pad), Math.max(b[2], x + pad), Math.max(b[3], y + pad)], [Infinity, Infinity, -Infinity, -Infinity])
export const inView = ([x0, y0, x1, y1]: Box, v: { x: number; y: number; zoom: number }, size: { w: number; h: number }) =>
  x1 * v.zoom + v.x > 0 && x0 * v.zoom + v.x < size.w && y1 * v.zoom + v.y > 0 && y0 * v.zoom + v.y < size.h
