import { useEffect, useState } from 'react'

export type Scheme = 'light' | 'night'
export type Style = 'fun' | 'boring'
const KEY = 'sitegarden-prefs'
const BG = { light: '#F6F1E7', night: '#121925' } // --bg in index.css

// URL (?theme=night&style=boring) beats localStorage, so screenshots and shared links are exact.
function load(): { scheme: Scheme; style: Style } {
  const q = new URLSearchParams(location.search)
  let saved: Partial<{ scheme: string; style: string }> = {}
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}')
  } catch {
    /* storage blocked: defaults */
  }
  const scheme = q.get('theme') ?? saved.scheme
  const style = q.get('style') ?? saved.style
  return { scheme: scheme === 'night' ? 'night' : 'light', style: style === 'boring' ? 'boring' : 'fun' }
}

// The address wins on a load, so once something else is chosen it must not say the old thing any more, or a reload would bring that back.
export function without(url: string, prefs: { scheme: Scheme; style: Style }) {
  const u = new URL(url)
  for (const [k, v] of [['theme', prefs.scheme], ['style', prefs.style]]) if (u.searchParams.has(k) && u.searchParams.get(k) !== v) u.searchParams.delete(k)
  return u.href
}

export type Prefs = ReturnType<typeof usePrefs>
export function usePrefs() {
  const [prefs, setPrefs] = useState(load)
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.scheme
    document.documentElement.dataset.style = prefs.style
    document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]').forEach((m) => { m.content = BG[prefs.style === 'boring' ? 'light' : prefs.scheme] }) // the theme is picked in the app, not by the system
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs))
    } catch {
      /* private mode: fine */
    }
    const tidy = () => { const url = without(location.href, prefs); if (url !== location.href) history.replaceState(history.state, '', url) }
    tidy()
    addEventListener('popstate', tidy) // the entry under Settings has an address of its own
    return () => removeEventListener('popstate', tidy)
  }, [prefs])
  return {
    ...prefs,
    toggleScheme: () => setPrefs((p) => ({ ...p, scheme: p.scheme === 'night' ? 'light' : 'night' })),
    setScheme: (scheme: Scheme) => setPrefs((p) => ({ ...p, scheme })),
    setStyle: (style: Style) => setPrefs((p) => ({ ...p, style })),
  }
}
