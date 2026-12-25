import { edges } from '../mock/data'
import { onMotion, watched } from '../motion'
import { live, still } from './store'

// The deploys the sample map plays by itself; statuses and webhooks are the server's (its mock plugin).
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]
const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const SCENE_EDGE = 'copperleaf-repo>copperleaf-site' // the design's scene: copperleaf's site is down, a redeploy is on its way
const state = () => live.getState()
const deploying = (edgeId: string) => state().deploys.some((d) => d.edgeId === edgeId)

let seeded = false, timer: ReturnType<typeof setTimeout> | undefined

function play(edgeId: string, ms: number) {
  const e = edges.find((x) => x.id === edgeId)
  if (!state().demo || !e || deploying(edgeId)) return
  live.begin({ id: `played:${edgeId}`, node: e.from, to: e.to, edgeId, t0: Date.now(), played: true })
  if (!still) setTimeout(() => {
    if (!deploying(edgeId)) return
    const ok = Math.random() < 0.85
    live.end(`played:${edgeId}`, ok ? 'ok' : 'failed')
    if (ok) void live.check(e.to)
  }, ms)
}
export const deploy = (edgeId: string) => play(edgeId, rnd(8, 16) * 1000)

// Pressed in Settings, which covers the map: the flash waits until the map can be seen.
export function webhook(edgeId: string) {
  if (watched()) return live.pulse(edgeId)
  const off = onMotion(() => { if (watched()) { off(); live.pulse(edgeId) } })
}

// Called after every snapshot: only the demo map plays deploys, and `?still=1` keeps just the opening scene (no timers) for screenshots.
export function start() {
  if (!state().demo) return
  if (!seeded) { seeded = true; play(SCENE_EDGE, 45_000) }
  if (timer || still) return
  const next = () => { timer = setTimeout(() => { const free = edges.filter((e) => e.type === 'deploy' && !deploying(e.id)); if (free.length) deploy(pick(free).id); next() }, rnd(35, 60) * 1000) }
  next()
}
