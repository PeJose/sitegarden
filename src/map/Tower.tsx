import type { Pt } from '../gen/types'
import { TOWER } from './tower'

// Drawn here and not in the tiles, so a server that is updated has nothing to render again. A finger or the mouse picks it as it picks a pin (MapView), Enter does it here.
export function Tower({ at: [x, y], stop, onSelect }: { at: Pt; stop: boolean; onSelect: () => void }) {
  return (
    <button className="tower" data-pin={TOWER} tabIndex={stop ? 0 : -1} aria-label="Watchtower: sitegarden itself" style={{ transform: `translate(${x}px, ${y}px)` }} onClick={(e) => { if (!e.detail) onSelect() }}>
      <i className="ground" />
      <svg width="52" height="70" viewBox="-26 -54 52 70" aria-hidden="true">
        <path d="M-15 12.5L18 13.2L21 9L-10 8Z" fill="#2A2A1E" opacity=".16" />
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path className="wood" d="M-8.4 -21L-12.6 10.8M8.2 -21.2L12.8 10.6M-10.6 -6.2L11.2 7.4M10.4 -6.8L-12 7M-10.4 -6.4H10.6" strokeWidth="2" />
          <path className="wall" d="M-11.4 -36.4L11.2 -36.8L11.8 -21.4L-11.8 -21Z" strokeWidth="1.3" />
          <path className="lamp" d="M-5.8 -33.2L5.4 -33.4L5.6 -25.4L-5.6 -25.2Z" strokeWidth="1" />
          <path className="line" d="M0 -33.2V-25.4" strokeWidth="1" />
          <path className="roof" d="M-15.6 -36.2C-9 -41 -3.6 -46.4 0.2 -51.6C4 -46 9.4 -40.8 15.4 -36.6Z" strokeWidth="1.3" />
          <path className="line" d="M-14.4 -20.8H14.6" strokeWidth="2" />
        </g>
      </svg>
      <span>watchtower</span>
    </button>
  )
}
