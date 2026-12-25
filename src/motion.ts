// The one place that says whether things may move and whether anybody can see them.
const query = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') // no browser in unit tests
const subs = new Set<() => void>()
let covered = false
const changed = () => {
  document.documentElement.classList.toggle('calm', calm())
  document.documentElement.classList.toggle('tab-hidden', document.hidden)
  subs.forEach((f) => f())
}

// Less motion: nothing travels, flies or pulses; single fades stay. The system decides, or the switch in Settings, which is kept in this browser.
const KEY = 'sitegarden-motion'
let always = (() => { try { return localStorage.getItem(KEY) === 'always' } catch { return false } })()
export const deviceCalm = () => !!query?.matches
export const alwaysCalm = () => always
export const calm = () => always || deviceCalm()
export function setAlwaysCalm(on: boolean) {
  always = on
  try { if (on) localStorage.setItem(KEY, 'always'); else localStorage.removeItem(KEY) } catch { /* private mode */ }
  changed()
}
// Whether the map can be seen at all: not in a hidden tab, not with a page over it.
export const watched = () => !document.hidden && !covered
export const cover = (on: boolean) => { if (covered !== on) { covered = on; changed() } }
export const onMotion = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export function watchMotion() {
  query?.addEventListener('change', changed)
  document.addEventListener('visibilitychange', changed)
  globalThis.addEventListener?.('storage', (e) => { if (e.key === KEY) { always = e.newValue === 'always'; changed() } }) // switched in another tab
  changed()
}
