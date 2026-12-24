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
  return (loading = (async () => { do { again = false; await fetchRelease() } while (again) })().catch(() => {}).finally(() => { loading = null })) // no network and nothing saved: the event stream announces the release once it connects
}
async function fetchRelease() {
  const res = await fetch('/api/release', rev < 0 ? undefined : { cache: 'no-store' }) // the first one may be the saved map; an announced one must be the server's
  if (!res.ok) return // nothing rendered yet; the event stream announces the first release
  const r: Release = await res.json()
  if (r.id === world?.id) { // same map, more tiles rendered since
    if (r.rev === rev) return
    rev = r.rev
    world = { ...world, tiles: r.tiles, previews: r.previews, textures: r.textures }
    subs.forEach((f) => f())
    return
  }
  const [cfg, w, now] = await Promise.all([fetch(`/a/${r.config}`).then((x) => x.json()), fetch(`/a/${r.world}`).then((x) => x.json()), live.snapshot(), configReady])
  performance.mark('world-json')
  // one synchronous burst, so React renders config, statuses and world together
  setConfig(cfg)
  rev = r.rev
  live.load(now.snap, now.link, now.at)
  start()
  world = { ...w, id: r.id, tiles: r.tiles, previews: r.previews, textures: r.textures }
  subs.forEach((f) => f())
  waiting.forEach((x) => { if (x.ok(r)) { waiting.delete(x); x.done() } })
  if (now.link !== 'live' && events?.readyState === EventSource.OPEN) void sync()
}

// The connection. EventSource reconnects by itself after a network error, but gives up on an HTTP error (a proxy whose server restarts, an ended session),
// and a phone may freeze it for hours. Whatever happened, the statuses are read again before they count as current.
const BLIP_MS = 5000, RETRY_MS = 15_000, AWAY_MS = 60_000
let events: EventSource | undefined, opened = false, hiddenAt = 0
let blip: ReturnType<typeof setTimeout> | undefined, retry: ReturnType<typeof setTimeout> | undefined
async function sync() {
  if (still) return
  clearTimeout(blip); blip = undefined
  const was = live.getState().link, ok = await live.resync()
  if (ok && was !== 'live' && world) {
    start()
    world = { ...world } // tiles that could not be loaded meanwhile are asked for again
    subs.forEach((f) => f())
  }
  if (!ok && events?.readyState === EventSource.OPEN) { clearTimeout(retry); retry = setTimeout(sync, RETRY_MS) }
}
function connect() {
  clearTimeout(retry)
  events?.close()
  const es = (events = new EventSource('/api/events'))
  es.addEventListener('release', () => void loadRelease())
  for (const t of ['node.status', 'check.result']) es.addEventListener(t, (m) => live.apply(t, JSON.parse((m as MessageEvent).data), +(m as MessageEvent).lastEventId))
  es.onopen = () => {
    clearTimeout(blip); blip = undefined
    if (opened || live.getState().link !== 'live') void sync()
    opened = true
  }
  es.onerror = () => {
    if (es.readyState === EventSource.CLOSED) { clearTimeout(retry); retry = setTimeout(connect, RETRY_MS); void sync() }
    else if (live.getState().link === 'live') blip ??= setTimeout(sync, BLIP_MS)
  }
}
export async function loadWorld() {
  if (!events) {
    connect()
    addEventListener('online', connect)
    addEventListener('offline', () => void sync())
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) hiddenAt = Date.now()
      else if (Date.now() - hiddenAt > AWAY_MS || events!.readyState !== EventSource.OPEN) connect()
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
