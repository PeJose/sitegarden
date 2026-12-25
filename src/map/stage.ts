import type { Pt, Road } from '../gen/types'
import { live, still } from '../live/store'
import type { Deploy } from '../mock/types'
import { calm, onMotion, watched } from '../motion'
import type { WorldData } from '../world'
import { arc, boxOf, inView, phase, placeAt, track, TRIP, tripMs, type Track } from './path'
import { towerAt } from './tower'
import { createPings, createTrips, WAVE } from './trips'
import { frames, viewport } from './viewport'

// Everything that travels on the map: lanterns of deploys, dots of checks, flashes of webhooks. Plain DOM in world coordinates, driven by the browser's own
// animations on its compositor: no component renders, no loop of ours runs, and a pan or a pinch only moves the layer they are in. What nobody can see is not there at all.
const LANTERN = '<i class="halo"></i><svg width="22" height="30" viewBox="-11 -17 22 30" aria-hidden="true"><path class="ink-line" d="M-4 -11.2C-4.4 -17 4.6 -17.2 4 -11"/><path class="paper" d="M-5.8 -9.2C-9.6 -4.4 -9.2 4 -5.4 8.4L5.6 8.2C9.4 3.6 9.2 -4.8 5.8 -9.4Z"/><path class="ribs" d="M-2 -9C-4.4 -3.6 -4 3.6 -1.8 8.2M2.2 -9.2C4.2 -3.4 4.2 3.4 2 8.2"/><path class="ink-line" d="M-6.6 -9.6L6.6 -9.9M-6.2 8.9L6.4 8.6M0.1 9V11.6"/></svg>'
const DOT = '<i class="halo"></i><i class="core"></i>'
const BREATH_MS = 2500, BREATH_STEPS = 60 // 24 a second
const PULSES = 6, FAR = 30 // px a lantern's light reaches past its path

interface Trip { d: Deploy; road?: Road; at: Pt; path?: Track; ms: number; seen: boolean; parts: HTMLElement[]; lantern?: HTMLElement; run?: Animation }
const move = ([x, y]: Pt) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`

export function createStage(host: HTMLElement) {
  let world: WorldData | null = null, roads = new Map<string, Road>(), pins = new Map<string, Pt>(), tower: Pt = [0, 0], off: (() => void) | null = null
  const going = new Map<string, Trip>(), pulsing = new Set<string>()

  const add = (cls: string, html: string) => { const el = document.createElement('div'); el.className = `fx ${cls}`; el.innerHTML = html; host.append(el); return el }
  const mover = (cls: string, html: string, at?: Pt) => { const el = add(`mover ${cls}`, html); if (at) el.style.transform = move(at); return el }
  function path(cls: string, r: Road) {
    const [x, y, x1, y1] = boxOf(r.pts, 14), box = `${x} ${y} ${x1 - x} ${y1 - y}`
    const el = add(`way ${cls}`, `<svg width="${x1 - x}" height="${y1 - y}" viewBox="${box}" aria-hidden="true"><path class="wide" d="${r.d}"/><path class="thin" d="${r.d}"/></svg>`)
    el.style.left = `${x}px`; el.style.top = `${y}px`
    return el
  }
  const gone = (el: HTMLElement, a: Animation) => { a.onfinish = () => el.remove() }
  const fadeOut = (el: HTMLElement, ms: number, hold = 0) => gone(el, el.animate([{ opacity: 1 }, { opacity: 1, offset: hold }, { opacity: 0 }], { duration: ms, fill: 'forwards' }))
  const bloom = (at: Pt, tone: string) => {
    const el = mover(`bloom ${tone}`, '<i class="halo"></i>', at)
    if (calm()) return fadeOut(el, 2400, 0.5)
    gone(el, el.animate([{ opacity: 0, transform: `${move(at)} scale(.3)` }, { opacity: 1, transform: `${move(at)} scale(1)`, offset: 0.25 }, { opacity: 0, transform: `${move(at)} scale(1.25)` }], { duration: 2200, easing: 'ease-out', fill: 'forwards' }))
  }

  function show(t: Trip) {
    t.parts = [t.road ? path('deploy', t.road) : mover('spot', '<i class="halo"></i>', t.at)]
    if (!still) t.parts[0].animate([{ opacity: 0 }, { opacity: 1 }], 500)
    if (!t.path || calm()) return
    t.parts.push(t.lantern = mover('lantern', LANTERN, t.path.at(0.4)))
    if (still) return
    const end = TRIP.travel, n = 40, way = t.path.steps(n).map((p, i): Keyframe => ({ transform: move(p), opacity: i && i < n ? 1 : 0, offset: (i / n) * end }))
    t.run = t.lantern.animate([...way, { ...way[n], offset: 1 }], { duration: t.ms, iterations: Infinity, easing: `steps(${Math.round((t.ms / 1000) * TRIP.fps)})` })
    t.run.startTime = performance.now() - phase(t.d.t0, Date.now(), t.ms) * t.ms // not `currentTime`: that would hold it there until the first frame is ready, and it would stay late
  }
  const hide = (t: Trip) => { t.parts.forEach((el) => el.remove()); t.parts = []; t.lantern = t.run = undefined }
  // In the frame of a pan or a zoom, and only while something is on its way.
  function look(v: { x: number; y: number; zoom: number }) {
    for (const t of going.values()) {
      const seen = inView(boxOf(t.road?.pts ?? [t.at], FAR), v, viewport.size)
      if (seen === t.seen) continue
      t.seen = seen
      if (seen) show(t); else hide(t)
    }
  }
  const listen = () => { if (going.size && !off) off = frames.onFrame(look); else if (!going.size && off) { off(); off = null } }

  const trips = createTrips({
    begin(d) {
      const road = d.edgeId ? roads.get(d.edgeId) : undefined, at = pins.get(d.node)
      if (!road && !at) return // the config has changed, and the map with this node is on its way
      const t: Trip = { d, road, at: at ?? road!.pts[0], path: road && track(road.pts), ms: 0, seen: false, parts: [] }
      t.ms = tripMs(t.path?.len ?? 0)
      going.set(d.id, t); listen(); look(viewport.get())
    },
    end(id, result) {
      const t = going.get(id)
      if (!t) return
      going.delete(id); listen()
      if (!t.seen || still) return hide(t)
      const tone = result === 'ok' ? 'good' : result === 'failed' ? 'bad' : '', [way] = t.parts, { lantern, run, path } = t
      way.classList.add(...(tone ? [tone] : []))
      fadeOut(way, tone ? 2600 : 900, tone ? 0.5 : 0)
      if (!lantern || !path) { if (tone) bloom(result === 'ok' && t.d.to ? pins.get(t.d.to) ?? t.at : t.at, tone); return }
      const from = placeAt(run ? (Number(run.currentTime) % t.ms) / t.ms : 0), here = path.at(from)
      run?.cancel()
      if (result === 'ok') { // it goes the rest of the way before it says that it arrived
        const go = lantern.animate(path.steps(24, from).map((p) => ({ transform: move(p) })), { duration: 200 + (1 - from) * 900, easing: 'ease-out', fill: 'forwards' })
        go.onfinish = () => { if (!lantern.isConnected) return; lantern.classList.add(tone); fadeOut(lantern, 1800, 0.4); bloom(path.at(1), tone) }
        return
      }
      lantern.style.transform = move(here)
      if (tone) { lantern.classList.add(tone); bloom(here, tone) }
      fadeOut(lantern, tone ? 2400 : 900, tone ? 0.5 : 0)
    },
  })

  const pings = createPings((nodes) => {
    const v = viewport.get(), on = nodes.filter((n) => pins.has(n) && inView(boxOf([tower, pins.get(n)!], 0), v, viewport.size)).slice(0, WAVE), to = on.map((n) => pins.get(n)!)
    if (!watched() || calm()) return 0
    return Math.max(0, ...to.map((p, i) => {
      const way = track(arc(tower, p)), half = Math.min(1000, Math.max(500, 350 + way.len * 0.9)), wait = i * 70, el = mover('ping', DOT), there = way.steps(12)
      // A healthy node takes one slow breath when its check has reached it, and is still until the next one. It never wakes a map at rest, but a wave of dots takes some two seconds longer with it.
      const well = live.getState().nodes[on[i]]?.status === 'ok' && inView(boxOf([p], FAR), v, viewport.size)
      if (well) {
        const breath = mover('breath', '<i class="halo"></i>', p), size = (k: number) => `${move(p)} scale(${k})`
        gone(breath, breath.animate([{ opacity: 0, transform: size(0.55) }, { opacity: 1, transform: size(1), offset: 0.45 }, { opacity: 0, transform: size(0.7) }], { duration: BREATH_MS, delay: wait + half, easing: `steps(${BREATH_STEPS})`, fill: 'both' }))
      }
      gone(el, el.animate([...there, ...there.slice(0, -1).reverse()].map((q, k, all) => ({ transform: move(q), opacity: k && k < all.length - 1 ? 1 : 0 })), { duration: 2 * half, delay: wait, fill: 'both' }))
      return wait + half + (well ? Math.max(half, BREATH_MS) : half)
    }))
  })

  function pulse(edgeId: string) {
    const r = roads.get(edgeId)
    if (!r || pulsing.has(edgeId) || pulsing.size >= PULSES || !inView(boxOf(r.pts, 0), viewport.get(), viewport.size)) return
    pulsing.add(edgeId)
    const el = path('hook', r), a = el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], { duration: 1300, fill: 'both' })
    a.onfinish = () => { el.remove(); pulsing.delete(edgeId) }
    if (calm()) return
    const spark = mover('spark', DOT)
    gone(spark, spark.animate(track(r.pts).steps(16).map((p, i) => ({ transform: move(p), opacity: i && i < 16 ? 1 : 0 })), { duration: 850, easing: 'ease-in-out', fill: 'both' }))
  }

  let deploys: Deploy[] | null = null, link = ''
  function follow() {
    const st = live.getState()
    if (!world || !watched() || (st.deploys === deploys && st.link === link)) return
    deploys = st.deploys; link = st.link
    trips.sync(deploys, link === 'live' && !live.unsure)
  }
  // Nothing outlives a hidden tab, a page over the map, another map or another choice about motion: what is still on its way starts again where it is by then.
  function again() {
    trips.clear(); going.clear(); listen(); pings.clear(); pulsing.clear()
    host.replaceChildren()
    deploys = null
    follow()
  }
  const offs = [live.subscribe(follow), onMotion(again), live.onSignal((s) => {
    if (s.is === 'end') return trips.result(s.id, s.result)
    if (!watched()) return
    if (s.is === 'pulse') pulse(s.edgeId)
    else if (!calm()) pings.hear(s.node, s.asked)
  })]
  return {
    place(next: WorldData) {
      const same = world?.id === next.id // only more of its tiles are there
      world = next
      if (same) return
      roads = new Map(next.estates.flatMap((e) => e.roads.map((r) => [r.id, r])))
      pins = new Map(next.estates.flatMap((e) => Object.entries(e.pins)))
      const [x, y] = towerAt(next)
      tower = [x, y - 34] // its lamp
      again()
    },
    destroy() { offs.forEach((f) => f()); world = null; again() },
  }
}
export type Stage = ReturnType<typeof createStage>
