// The one place that says whether things may move and whether anybody can see them.
const query = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') // no browser in unit tests
const subs = new Set<() => void>()
let covered = false
const changed = () => {
  document.documentElement.classList.toggle('calm', calm())
  document.documentElement.classList.toggle('tab-hidden', document.hidden)
  subs.forEach((f) => f())
}

// Less motion: nothing travels, flies or pulses; single fades stay. The system decides (shortcut: 1.11.0 adds a switch in Settings, which only has to be asked here and call `changed`).
export const calm = () => !!query?.matches
// Whether the map can be seen at all: not in a hidden tab, not with a page over it.
export const watched = () => !document.hidden && !covered
export const cover = (on: boolean) => { if (covered !== on) { covered = on; changed() } }
export const onMotion = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export function watchMotion() {
  query?.addEventListener('change', changed)
  document.addEventListener('visibilitychange', changed)
  changed()
}
