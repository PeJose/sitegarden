import { useSyncExternalStore } from 'react'
import type { Estate, Pt, World } from './gen/types'
import { setConfig } from './mock/data'
import { live, still } from './live/store'
import { start } from './live/demo'
import { configReady } from './ext/registry'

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
let loading: Promise<void> | null = null, again = false
function loadRelease(): Promise<void> {
  if (loading) { again = true; return loading }
  return (loading = (async () => { do { again = false; await fetchRelease() } while (again) })().catch(retryLater).finally(() => { loading = null })) // a new connection announces the release again
}
// Every request ends: one that hangs would hold back all later loads.
const file = (name: string) => fetch(`/a/${name}`, { signal: AbortSignal.timeout(60_000) }).then((x) => x.json())
async function fetchRelease() {
  const fresh = !!world // a page that opens may show the saved map and statuses; an open one takes only the server's
  const res = await fetch('/api/release', { signal: AbortSignal.timeout(fresh ? 10_000 : 30_000), cache: fresh ? 'no-store' : 'default' })
  if (!res.ok) return // nothing rendered yet; the event stream announces the first release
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
  if (now.link !== 'live' && isOpen()) void sync()
}

// The connection. EventSource reconnects by itself after a network error, but gives up on an HTTP error (a proxy whose server restarts, an ended session),
// waits forever when nothing answers (a phone that wakes with the VPN off), and a phone may freeze it for hours. So a stream that is not open after BLIP_MS makes
// the statuses prove themselves, and one that is not open after RETRY_MS is replaced. Whatever happened, the statuses are read again before they count as current.
const BLIP_MS = 5000, RETRY_MS = 15_000, AWAY_MS = 60_000
let events: EventSource | undefined, opened = false, hiddenAt = 0
let blip: ReturnType<typeof setTimeout> | undefined, retry: ReturnType<typeof setTimeout> | undefined
const isOpen = () => events?.readyState === EventSource.OPEN
const calm = () => { clearTimeout(blip); clearTimeout(retry); blip = retry = undefined }
// At most one of each is waiting. A hidden page lets its retry pass; becoming visible makes up for it.
const watch = () => {
  blip ??= setTimeout(() => { blip = undefined; void sync() }, BLIP_MS)
  retryLater()
}
const retryLater = () => { retry ??= setTimeout(() => { retry = undefined; if (!document.hidden) connect() }, RETRY_MS) }
async function sync() {
  if (still) return
  const was = live.getState().link, ok = await live.resync()
  if (!ok) return retryLater()
  if (!world) return void loadRelease()
  if (was === 'live') return
  start()
  world = { ...world } // tiles that could not be loaded meanwhile are asked for again
  subs.forEach((f) => f())
}
function connect() {
  calm()
  events?.close()
  const es = (events = new EventSource('/api/events'))
  watch()
  es.addEventListener('release', () => void loadRelease())
  for (const t of ['node.status', 'check.result']) es.addEventListener(t, (m) => live.apply(t, JSON.parse((m as MessageEvent).data), +(m as MessageEvent).lastEventId))
  es.onopen = () => {
    calm()
    if (opened || live.getState().link !== 'live') void sync()
    opened = true
  }
  es.onerror = () => {
    if (es.readyState === EventSource.CLOSED) { retryLater(); void sync() } // an answer, so what is wrong can be known at once
    else if (live.getState().link === 'live') watch()
    else retryLater()
  }
}
export async function loadWorld() {
  if (!events) {
    connect()
    addEventListener('online', connect)
    addEventListener('offline', () => { connect(); void sync() }) // the old stream can look open for long, and a last answer may still get through: a new one has to open
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { hiddenAt = Date.now(); return }
      const away = Date.now() - hiddenAt > AWAY_MS
      if (away || !isOpen() || live.getState().link !== 'live') connect()
      if (away) void sync() // the stream may take its time to fail
    })
  }
  await loadRelease()
}

// Planting only edits sitegarden.yaml on the server; resolve once a release containing the change is live.
const released = (ok: (r: Release) => boolean) => new Promise<void>((done) => { waiting.add({ ok, done }); setTimeout(done, 60_000) })
export async function plantEstate(): Promise<string | null> {
  const r = await fetch('/api/estates', { method: 'POST' }).then((x) => x.json())
  if (r.id) await released((x) => r.id in x.estates)
  return r.id ?? null
}
export async function removeLastEstate(): Promise<string | null> {
  const r = await fetch('/api/estates/last', { method: 'DELETE' }).then((x) => x.json())
  if (r.id) await released((x) => !(r.id in x.estates))
  return r.id ?? null
}

export const estateOf = (id: string): Estate | undefined => world?.estates.find((e) => e.id === id)
export const pinAt = (nodeId: string): Pt => {
  for (const e of world!.estates) if (e.pins[nodeId]) return e.pins[nodeId]
  return [0, 0]
}
