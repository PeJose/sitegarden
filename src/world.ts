import { useSyncExternalStore } from 'react'
import type { Estate, Pt, World } from './gen/types'
import { setConfig } from './mock/data'
import { live, still } from './live/store'
import { start } from './live/demo'
import { configReady } from './ext/registry'
import { backoff } from './lib/backoff'
import { TOWER, towerAt } from './map/tower'
import { hear } from './version'

export interface TileIndex { size: number; x0: number; y0: number; cols: number; rows: number; names: Record<'light' | 'night', (string | null)[][]> } // names[theme][zoom level][row * cols + col]
export type WorldData = World & { id: string; tiles: TileIndex; previews: Partial<Record<'light' | 'night', string>>; textures: Record<'light' | 'night', string[]> }
interface Release { id: string; rev: number; world: string; config: string; tiles: TileIndex; previews: WorldData['previews']; textures: WorldData['textures']; estates: Record<string, string> }

let world: WorldData | null = null
let rev = -1
const subs = new Set<() => void>()
const waiting = new Set<{ ok: (r: Release) => boolean; done: () => void }>()
export const getWorld = () => world
export const useWorld = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), getWorld)

// The server renders everything: a release is a tiny manifest naming immutable files (world JSON, config, tiles, previews).
// One load at a time: releases announced meanwhile are covered by a single further load.
let loading: Promise<void> | null = null, more = false, missed = false // missed: the last load failed, so the map may be older than the server's
function loadRelease(): Promise<void> {
  if (loading) { more = true; return loading }
  return (loading = (async () => { do { more = false; await fetchRelease() } while (more); missed = false })().catch(() => { missed = true; again.later() }).finally(() => { loading = null }))
}
// Every request ends: one that hangs would hold back all later loads.
const file = (name: string) => fetch(`/a/${name}`, { signal: AbortSignal.timeout(60_000) }).then((x) => x.json())
async function fetchRelease() {
  const fresh = !!world // a page that opens may show the saved map and statuses; an open one takes only the server's
  const res = await fetch('/api/release', { signal: AbortSignal.timeout(fresh ? 10_000 : 30_000), cache: fresh ? 'no-store' : 'default' })
  if (res.status === 503) return // nothing rendered yet; the event stream announces the first release
  if (!res.ok) throw new Error(`release: ${res.status}`)
  const r: Release = await res.json()
  if (r.id === world?.id) { // same map, more tiles rendered since
    if (r.rev === rev) return
    rev = r.rev
    world = { ...world, tiles: r.tiles, previews: r.previews, textures: r.textures }
    subs.forEach((f) => f())
    return
  }
  const [cfg, w, now] = await Promise.all([file(r.config), file(r.world), live.snapshot(fresh), configReady()])
  performance.mark('world-json')
  // one synchronous burst, so React renders config, statuses and world together
  setConfig(cfg)
  rev = r.rev
  live.load(now)
  start()
  world = { ...w, id: r.id, tiles: r.tiles, previews: r.previews, textures: r.textures }
  subs.forEach((f) => f())
  waiting.forEach((x) => { if (x.ok(r)) { waiting.delete(x); x.done() } })
  if (now.link !== 'live') { if (now.snap) void sync(); else again.later() } // the saved statuses, or none: the server is starting or away
}

// The connection. EventSource reconnects by itself after a network error, but gives up on an HTTP error (a proxy whose server restarts, an ended session),
// waits forever when nothing answers (a phone that wakes with the VPN off), and a phone may freeze it for hours. So when a stream is not open after BLIP_MS the
// statuses have to prove themselves, and until they are current and the stream is open, `again` asks for them and replaces a stream that is closed or older than STUCK_MS.
const BLIP_MS = 5000, STUCK_MS = 15_000, AWAY_MS = 60_000
let events: EventSource | undefined, opened = false, connectedAt = 0, hiddenAt = 0
let blip: ReturnType<typeof setTimeout> | undefined
const isOpen = () => events?.readyState === EventSource.OPEN
const again = backoff(() => {
  if (document.hidden) return // becoming visible makes up for it
  if (events?.readyState === EventSource.CLOSED || (!isOpen() && Date.now() - connectedAt > STUCK_MS)) connect()
  void sync()
})
// Whether the server answered. Nobody else calls live.resync.
export async function sync(): Promise<boolean> {
  const was = live.getState().link
  if (still && was === 'live') return true
  const ok = await live.resync()
  if (ok && isOpen() && !missed) again.reset()
  else again.later()
  if (!ok) return false
  if (!world || missed) void loadRelease()
  if (!world || was === 'live') return true
  start()
  world = { ...world } // tiles that could not be loaded meanwhile are asked for again
  subs.forEach((f) => f())
  return true
}
// After a break in the connection the statuses are read again, even when the browser repaired it by itself.
const watch = () => { blip ??= setTimeout(() => { blip = undefined; if (live.getState().link === 'live') void sync() }, BLIP_MS) }
function connect() {
  clearTimeout(blip); blip = undefined
  events?.close()
  const es = (events = new EventSource('/api/events'))
  connectedAt = Date.now()
  watch()
  es.addEventListener('release', () => void loadRelease())
  es.addEventListener('check.same', (m) => live.same(JSON.parse((m as MessageEvent).data)))
  es.addEventListener('flow.pulse', (m) => live.pulse(JSON.parse((m as MessageEvent).data).edgeId))
  for (const t of ['node.status', 'check.result', 'flow.started', 'flow.finished', 'flow.health', 'server.health']) es.addEventListener(t, (m) => { const d = JSON.parse((m as MessageEvent).data); live.apply(t, d, d.unsaved ? null : +(m as MessageEvent).lastEventId) })
  for (const t of ['config.applied', 'app.updated']) es.addEventListener(t, (m) => { live.news(t); const version = JSON.parse((m as MessageEvent).data)?.version; if (version) hear(version) })
  es.onopen = () => {
    clearTimeout(blip); blip = undefined
    live.opened()
    if (opened || live.getState().link !== 'live') void sync()
    opened = true
  }
  es.onerror = () => {
    if (live.getState().link !== 'live') again.later()
    else if (es.readyState === EventSource.CLOSED) void sync() // an answer, so what is wrong can be known at once
    else watch()
  }
}
const startOver = () => { again.reset(); connect(); void sync() }
export async function loadWorld() {
  if (!events) {
    live.away = again.later
    connect()
    addEventListener('online', startOver)
    addEventListener('offline', startOver) // the old stream can look open for long, and a last answer may still get through: a new one has to open
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { hiddenAt = Date.now(); return }
      const away = Date.now() - hiddenAt > AWAY_MS
      live.unsure ||= away && !still
      if (away || !isOpen() || missed || live.getState().link !== 'live') startOver()
    }, true) // before the map hears of it and draws what was on its way
  }
  await loadRelease()
}

// Planting only edits sitegarden.yaml on the server; resolve once a release containing the change is live.
const released = (ok: (r: Release) => boolean) => new Promise<void>((done) => { waiting.add({ ok, done }); setTimeout(done, 60_000) })
export async function plantEstate(): Promise<string | null> {
  const r = await fetch('/api/estates', { method: 'POST', headers: { 'Content-Type': 'application/json' } }).then((x) => x.json())
  if (r.id) await released((x) => r.id in x.estates)
  return r.id ?? null
}
export async function removeLastEstate(): Promise<string | null> {
  const r = await fetch('/api/estates/last', { method: 'DELETE' }).then((x) => x.json())
  if (r.id) await released((x) => !(r.id in x.estates))
  return r.id ?? null
}

export const estateOf = (id: string): Estate | undefined => world?.estates.find((e) => e.id === id)
export const towerPin = (w: WorldData): Pt => { const [x, y] = towerAt(w); return [x, y - 45] } // the middle of the building
export const pinAt = (nodeId: string): Pt => {
  if (nodeId === TOWER) return towerPin(world!)
  for (const e of world!.estates) if (e.pins[nodeId]) return e.pins[nodeId]
  return [0, 0]
}
