import { syncPush } from './push'
import { askFor } from './select'

// What the worker (public/sw.js) saves. A page loads before its first worker takes over, and an older worker saved less, so whatever was
// fetched before that is asked for once more, through the worker: the map opens offline after one visit. The files under /a/ come from the browser's own cache.
const SAVED = /^\/(a\/.+|api\/(release|status|config))$/

export function registerWorker() {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const since = performance.now(), seen = new Set<string>()
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const { origin, pathname } = new URL(e.name)
        if (e.startTime > since || origin !== location.origin || !SAVED.test(pathname) || seen.has(pathname)) continue
        seen.add(pathname)
        fetch(pathname).catch(() => {})
      }
    }).observe({ type: 'resource', buffered: true }) // stays on: a download that began before still lands here when it ends
  }, { once: true })
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'select') askFor(e.data.node) })
  navigator.serviceWorker.register('/sw.js').then(() => syncPush()).catch(() => {}) // no worker: the app only loses its offline copy and notifications
}
