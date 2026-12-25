import { useEffect, useRef, useSyncExternalStore } from 'react'

// What is open and where the map stands, for a page that loads itself again (version.ts): it comes back once, over what the address says.
export interface View { at: [number, number]; zoom: number } // the point of the world in the middle
export interface Place { node: string | null; panel: string | null; view?: View | null }
const KEY = 'sitegarden-place'
const open: Place = { node: null, panel: null }
export const map: { view: (() => View | null) | null } = { view: null } // set by the map while there is one
export function usePlace(node: string | null, panel: string | null) { useEffect(() => { open.node = node; open.panel = panel }, [node, panel]) }
export const keepPlace = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ ...open, view: map.view?.() })) } catch { /* it opens as the address says */ } }
export const forgetPlace = () => { try { sessionStorage.removeItem(KEY) } catch { /* nor was it kept */ } }
export const lastPlace: Place | null = (() => { try { const p = sessionStorage.getItem(KEY); forgetPlace(); return p && JSON.parse(p) } catch { return null } })()

// The node of a notification that was tapped while the app was open. It waits here when the map is not on the screen yet.
let waiting: string | null = null, take: ((id: string) => void) | undefined
export const askFor = (id: string) => { if (take) take(id); else waiting = id }
export function onAsk(f: (id: string) => void) {
  take = f
  if (waiting) f(waiting)
  waiting = null
  return () => { take = undefined }
}

// What was chosen for a node somewhere else, such as "Deploy…" in the command bar: the part of its details that knows how to ask takes it, once. It is forgotten when none does soon.
const WISH_MS = 15_000
let wished: { node: string; what: string; at: number } | null = null
const subs = new Set<() => void>()
const tell = () => subs.forEach((f) => f())
export const wish = (node: string, what: string) => { wished = { node, what, at: Date.now() }; tell() }
export function useWish(node: string, what: string, f: () => void) {
  const now = useSyncExternalStore((g) => (subs.add(g), () => void subs.delete(g)), () => wished), run = useRef(f)
  run.current = f
  useEffect(() => {
    if (now?.node !== node || now.what !== what || wished !== now) return
    wished = null
    if (Date.now() - now.at < WISH_MS) run.current()
  }, [now, node, what])
}
