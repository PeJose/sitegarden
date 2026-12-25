import { useSyncExternalStore } from 'react'

export const CATEGORIES = ['general', 'notifications', 'integrations', 'security', 'advanced'] as const
export type Category = (typeof CATEGORIES)[number]
export type Route = Category | 'list' // 'list': /settings itself
// An address nobody knows any more still leads to Settings.
export const routeOf = (path: string): Route | null => {
  const [, page, name] = path.split('/')
  return page !== 'settings' ? null : CATEGORIES.find((c) => c === name) ?? 'list'
}
export const pathOf = (r: Route | null) => (r === null ? '/' : r === 'list' ? '/settings' : `/settings/${r}`)
// The pages from the map to `r`, one entry of the history each, so that "back" goes up one level and leaves the app only from the map.
// deep: the categories are a page of their own (a phone), else they are beside the menu and take each other's place.
export const pagesTo = (r: Route | null, deep: boolean): (Route | null)[] => (r === null ? [null] : deep && r !== 'list' ? [null, 'list', r] : [null, r])

const level = () => Number((globalThis.history?.state as { settings?: number } | null)?.settings ?? 0) // kept by the browser over a reload
let now: Route | null = routeOf(globalThis.location?.pathname ?? '/'), at = level()
let cold = now !== null // Settings is what the page was opened with
let spot: string | null = null
const subs = new Set<() => void>()
const set = (r: Route | null) => { cold = false; if (r !== now) { now = r; subs.forEach((f) => f()) } }
const put = (how: 'pushState' | 'replaceState', r: Route | null, n: number, query = location.search) => { history[how]({ settings: n }, '', pathOf(r) + query); at = n }

// Going back in the history takes a moment, and what is asked for meanwhile has to wait for it: the entry that counts is the one the browser is at then.
const LOST_MS = 1000
let moving: ReturnType<typeof setTimeout> | undefined
const then: (() => void)[] = []
function arrived() {
  clearTimeout(moving); moving = undefined
  at = level()
  while (!moving && then.length) then.shift()!()
}
const travel = (steps: number) => { moving = setTimeout(arrived, LOST_MS); history.go(-steps) }
const later = (f: () => void) => { if (moving) then.push(f); else f() }

export const settingsRoute = () => now
export const isCold = () => cold
export const takeSpot = () => { const s = spot; spot = null; return s }
export const useRoute = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), settingsRoute)

// `to`: a group of the category that gets the focus.
export function openRoute(r: Route, deep: boolean, to: string | null = null) {
  spot = to
  const from = now
  set(r)
  later(() => {
    if (from === null) pagesTo(r, deep).slice(1).forEach((p, i) => put('pushState', p, i + 1, ''))
    else if (deep && from === 'list' && r !== 'list') put(at === 1 ? 'pushState' : 'replaceState', r, 2) // 2 already: `settle` put it there while this waited
    else put('replaceState', r, at)
  })
}
export function closeSettings() {
  if (now === null) return
  set(null)
  later(() => { if (at > 0) travel(at); else put('replaceState', null, 0) })
}
// One level up: from a category to the list where that is a page, else to the map.
export function up(deep: boolean) {
  if (now === null || now === 'list' || !deep) return closeSettings()
  set('list')
  later(() => { if (at > 1) travel(1); else put('replaceState', 'list', at) })
}
// Puts the pages above this one into the history when they are not there: the app was opened with this address, or the phone was turned.
export function settle(deep: boolean) {
  later(() => {
    const pages = pagesTo(now, deep), from = at, query = location.search
    if (now !== null && from < pages.length - 1) pages.slice(from).forEach((p, i) => put(i ? 'pushState' : 'replaceState', p, from + i, query))
  })
}
globalThis.addEventListener?.('popstate', () => {
  if (moving) arrived(); else at = level()
  if (!moving) set(routeOf(location.pathname))
})
