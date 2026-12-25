import { useEffect, useRef, useSyncExternalStore } from 'react'
import { live, still } from './live/store'
import { forgetPlace, keepPlace } from './select'

// The page finds out that the server has another version than the one it was made for, a newer or an older one, saves the new page with its files and loads it:
// by itself when nothing can be lost, else after a press. It asks for nothing until the server has said another version, with what it says anyway.
declare const __APP_VERSION__: string
const OWN = typeof __APP_VERSION__ === 'undefined' ? '' : __APP_VERSION__
const HIDDEN_MS = 1000, BACK_MS = 15_000, WAITS = [1000, 3000, 8000], UPDATING_MS = 3000, UPDATING_MOST = 5 * 60_000, ACK_MS = 300

export interface Moment { hidden: boolean; back: boolean; touched: boolean; followed: boolean; held: boolean; tried: boolean }
// hidden: nobody looks at the page; back: somebody has just opened it or come back to it, and not touched it yet (`touched`); followed: the update was followed in Settings.
// held: something would be lost; tried: the page was already loaded again for this version.
export const byItself = (m: Moment) => !m.tried && !m.held && (m.hidden || m.followed || (m.back && !m.touched))
// What the server gives as the page, for a page that runs `mine`. 'same': the old one, whatever the server says about itself (a proxy may keep it); null: not the app at all, such as a sign-in page.
export function pageSays(html: string, mine: string): 'same' | string[] | null {
  const files = [...new Set(html.match(/\/assets\/[\w./-]+/g))]
  return !files.length ? null : files.includes(mine) ? 'same' : files
}

// An update under way ends first, but one that nobody finishes does not keep the page for ever.
export const waits = (state: string | undefined, since: number) => (state === 'requested' || state === 'updating') && since < UPDATING_MOST

let server: string | null = null, ready: string | null = null, file = '', busy = false, on = false
let leaving: false | 'itself' | 'asked' = false // on the way to the new page: by itself, or because somebody pressed Reload
let followed = false, backAt = -Infinity, touchedAt = 0
const subs = new Set<() => void>(), holds = new Set<object>()
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

const TRIED = 'sitegarden-tried'
const tried = (): string[] => { try { return JSON.parse(sessionStorage.getItem(TRIED) ?? '[]') } catch { return [] } }
const note = (v: string) => { try { sessionStorage.setItem(TRIED, JSON.stringify([...tried(), v])); return tried().includes(v) } catch { return false } } // no memory, no loading by itself: it could go on for ever
const typed = () => [...document.querySelectorAll<HTMLInputElement>('input:not([type=checkbox], [type=radio]), textarea')].some((e) => e.value !== '')
const asked = () => !!document.querySelector('.ask, .feed-note[role=alert]') // a question of a plugin, such as "Deploy?", or how one ended badly

// While `active`, the page holds something that loading it again would lose.
export function useHold(active: boolean) {
  const me = useRef({}).current
  useEffect(() => {
    if (!active) return
    holds.add(me)
    return () => { holds.delete(me); consider() }
  }, [active, me])
}
// The same for a request whose answer matters, such as a deploy.
export async function during<T>(work: Promise<T>): Promise<T> {
  const me = {}
  holds.add(me)
  try { return await work } finally { setTimeout(() => { holds.delete(me); consider() }, 500) } // what it said is on the screen by then
}
export const holding = () => holds.size > 0
export const follow = (yes = true) => { followed = yes }
export const useNewVersion = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => ready)
// The worker is told, so it does not wait for the network with a page that it has already.
const tellWorker = () => new Promise<void>((done) => {
  const to = navigator.serviceWorker?.controller, { port1, port2 } = new MessageChannel()
  if (!to) return done()
  port1.onmessage = () => done()
  setTimeout(done, ACK_MS)
  to.postMessage({ type: 'load', has: file }, [port2])
})
export async function loadNew() { leaving = 'asked'; await tellWorker(); keepPlace(); location.reload() }

const mayLoad = () => {
  const now = performance.now()
  return !!ready && byItself({ hidden: document.hidden, back: now - backAt < BACK_MS, touched: touchedAt > backAt, followed, held: holding() || typed() || asked(), tried: tried().includes(ready) })
}
async function consider() {
  if (leaving || !mayLoad()) return
  leaving = 'itself'
  await tellWorker()
  if (leaving !== 'itself') return
  if (!mayLoad() || !note(ready!)) { leaving = false; return }
  keepPlace()
  location.reload()
}
// The old page stays until the new one arrives, which can take seconds. Whoever starts to do something in it keeps it, and has the line instead. A load that was asked for goes on.
function touch() {
  touchedAt = performance.now()
  if (leaving !== 'itself') return
  leaving = false
  stop() // the load; what else it cuts off, such as the event stream, is asked for again (src/world.ts)
  forgetPlace()
}
const tell = (v: string | null) => { if (v !== ready) { ready = v; subs.forEach((f) => f()) } }

const updateState = async (): Promise<string | undefined> => {
  try { return (await (await fetch('/api/update', { signal: AbortSignal.timeout(10_000) })).json()).last?.state } catch { return undefined }
}
// The worker saves the page before it hands it over (public/sw.js), so the next load has it even on a slow line. Without a worker the browser keeps its files.
async function fetchPage(): Promise<'new' | 'same' | 'failed'> {
  try {
    const res = await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(60_000) })
    if (!res.ok) return 'failed'
    const says = res.redirected ? null : pageSays(await res.text(), new URL(import.meta.url).pathname)
    if (!says || says === 'same') return 'same'
    for (const f of says) { const r = await fetch(f, { signal: AbortSignal.timeout(60_000) }); if (!r.ok) return 'failed'; await r.arrayBuffer() }
    file = says[0]
    return 'new'
  } catch { return 'failed' }
}
// Any answer of the server names its version. It may still go back to the one before while an update runs, so that ends first.
export function hear(v: string) {
  if (!on) return
  server = v
  if (v === OWN) { followed = false; return tell(null) }
  if (ready !== v && !busy) void prepare()
}
async function prepare() {
  busy = true
  const since = performance.now()
  for (let i = 0; server !== OWN && ready !== server;) {
    const v = server
    if (waits(await updateState(), performance.now() - since)) { await pause(UPDATING_MS); continue }
    const got = await fetchPage()
    if (v !== server) continue
    if (got === 'new') tell(v)
    else if (got === 'same' || i >= WAITS.length) break // asked again when the server is next heard after a break
    else await pause(WAITS[i++])
  }
  busy = false
  consider()
}
export function watchVersion() {
  if (still || !OWN) return
  on = true
  live.onNews((t) => { const { link, server: s } = live.getState(); if (t === 'load' && link === 'live' && s) hear(s.version) })
  if (!document.hidden) backAt = 0 // opening it is coming to it as well: it may show the saved old page
  for (const t of ['pointerdown', 'keydown', 'wheel', 'touchmove']) addEventListener(t, touch, { capture: true, passive: true })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setTimeout(() => { if (document.hidden) void consider() }, HIDDEN_MS) // not while the page is being left for another one
    else { backAt = performance.now(); consider() }
  })
}
