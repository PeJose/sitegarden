import { zoomBy } from '../map/MapView'
import type { Scheme } from '../prefs'

const sun = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>
const moon = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" strokeLinejoin="round"/></svg>

export function Controls({ scheme, toggleScheme }: { scheme: Scheme; toggleScheme: () => void }) {
  const night = scheme === 'night'
  return (
    <div className="controls">
      <div className="stack">
        <button aria-label="Zoom in" onClick={() => zoomBy(1.2)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>
        <button aria-label="Zoom out" onClick={() => zoomBy(1 / 1.2)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14"/></svg></button>
        <button className="theme" aria-label={`Theme: ${night ? 'dark' : 'light'}`} onClick={toggleScheme}>{night ? moon : sun}</button>
      </div>
    </div>
  )
}
