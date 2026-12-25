import type { Pt } from '../gen/types'
import { useEngine } from '../live/store'
import { TOWER } from './tower'

// Drawn here and not in the tiles, with its own piece of ground, so a server that is updated has nothing to render again. A finger or the mouse picks it as it picks a pin (MapView), Enter does it here.
// All is well: its flag flies. Sitegarden itself needs a look: the flag is down and a sign with an exclamation mark hangs at the lookout.
export function Tower({ at: [x, y], stop, onSelect }: { at: Pt; stop: boolean; onSelect: () => void }) {
  const trouble = useEngine((s) => !!s.server?.problems.length)
  return (
    <button className="tower" data-pin={TOWER} tabIndex={stop ? 0 : -1} aria-label={`Watchtower: sitegarden itself${trouble ? ', needs a look' : ''}`} style={{ transform: `translate(${x}px, ${y}px)` }} onClick={(e) => { if (!e.detail) onSelect() }}>
      <i className="paper" />
      <svg width="92" height="126" viewBox="-46 -112 92 126" aria-hidden="true">
        <defs><radialGradient id="tower-light"><stop offset="0" stopColor="#FFDF9A" stopOpacity=".5" /><stop offset=".45" stopColor="#FFDF9A" stopOpacity=".16" /><stop offset="1" stopColor="#FFDF9A" stopOpacity="0" /></radialGradient></defs>
        <g className="ground">
          <path className="knoll" d="M73.6 4C75.3 7.8 82.6 12.6 80.2 16C77.8 19.5 66.2 22 59.2 24.5C52.2 27 45.6 29.1 38.1 31.3C30.7 33.5 23.1 36.8 14.4 37.7C5.7 38.6 -5.1 37.7 -14 36.7C-22.8 35.7 -30.6 33.6 -38.9 31.8C-47.2 30 -57.2 28.7 -63.8 26.1C-70.3 23.4 -75.4 19.4 -78.2 15.7C-81 12.1 -80.7 7.9 -80.5 4C-80.4 0.1 -80.4 -4 -77.4 -7.6C-74.4 -11.2 -68.5 -14.6 -62.6 -17.7C-56.7 -20.7 -50.2 -24.4 -42 -26C-33.8 -27.6 -22.6 -26.9 -13.3 -27.2C-4 -27.5 4.5 -28.1 13.6 -27.8C22.7 -27.6 33.1 -27.2 41.3 -25.5C49.6 -23.9 58.5 -21.1 63.2 -17.9C68 -14.7 68.1 -10.1 69.8 -6.5C71.5 -2.8 71.9 0.2 73.6 4Z" />
          <path className="knoll" d="M57 6C55.9 9.5 50.7 12.7 46.3 15.9C41.9 19.2 38.1 23.5 30.4 25.5C22.7 27.5 9.1 28.5 0 27.8C-9.1 27.2 -16.1 23.3 -23.9 21.4C-31.8 19.4 -40.8 18.6 -46.9 16C-53.1 13.5 -60.4 9.4 -60.9 6C-61.3 2.6 -54.9 -1.6 -49.4 -4.6C-44 -7.6 -36.4 -10.4 -28.2 -12.1C-19.9 -13.7 -9.8 -14.2 0 -14.5C9.8 -14.7 21.6 -15 30.3 -13.5C39.1 -11.9 48.1 -8.5 52.5 -5.2C56.9 -2 58 2.5 57 6Z" />
          <path className="track" d="M1 6C3 14 -6 20 -4 34" />
          <path className="tuft" d="M-56 9L-59 3M-54 9L-53 2M-51 9L-47 4M42 19L39 13M44 19L45 12M47 19L51 14M55 -4L53 -9M57 -4L59 -9M-40 -13L-42 -18M-38 -13L-36 -18M-24 26L-26 21M-22 26L-20 21" />
          <path className="rock" d="M-34 18C-34 13 -27 12 -25 16C-24 19 -33 21 -34 18ZM36 6C37 2 43 2 44 5C45 8 36 9 36 6ZM-61 -2C-61 -5 -56 -6 -55 -3C-54 0 -60 1 -61 -2Z" />
          <path className="shade" d="M-20 9L40 16L62 8L20 4Z" />
        </g>
        <circle className="glow" cx="0" cy="-70" r="62" />
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path className="stone" d="M-23 6C-22 -12 -20.6 -30 -20 -46L20 -46.4C20.8 -30 22 -12 24 5.4C10 9.4 -9 9.8 -23 6Z" />
          <path className="side" d="M7 -46.2L20 -46.4C20.8 -30 22 -12 24 5.4C19 7.2 14 8 10 8.4C9.6 -12 8 -30 7 -46.2Z" />
          <path className="mark" d="M-18 -4H-10M-15 -14H-9M-17 -25H-10M-14 -36H-7M13 -8H20M11 -20H18M10 -33H17" />
          <path className="door" d="M-6 8.4C-6.2 -4 -6.6 -12 0 -12.6C6.6 -12 6.2 -4 6 8.4Z" />
          <path className="glass" d="M-4 -24C-4 -32.6 4.4 -32.6 4.4 -24Z" />
          <path className="brace" d="M-20 -40L-29 -50M20 -40.4L29 -50.4" />
          <path className="deck" d="M-33 -49.4L33 -50L32.4 -54.4L-32.4 -54Z" />
          <path className="wall" d="M-28 -54L-28.6 -76L28.6 -76.4L28 -54.2Z" />
          <path className="side" d="M13 -54L13.4 -76.2L28.6 -76.4L28 -54.2Z" />
          <path className="glass" d="M-24.6 -73L24.6 -73.4L24.2 -61L-24.2 -60.6Z" />
          <path className="lines" d="M-14.6 -73V-60.8M-5 -73V-60.8M5 -73V-60.8M14.6 -73V-60.8" />
          <path className="roof" d="M-37 -75C-25 -79 -15 -84 -8.4 -88.6L8.6 -88.8C16 -84 26 -79.4 37 -75.6Z" />
          <path className="tile" d="M-24 -79.4C-8 -78 9 -78 25 -80M-14 -84.4C-5 -83.6 6 -83.6 15 -84.8" />
          <path className="glass" d="M-7 -88.6L-7.2 -97.6L7.2 -97.8L7 -88.8Z" />
          <path className="roof" d="M-10.6 -97C-5 -99.6 -2.6 -102.6 0.2 -105.4C3 -102.6 5.6 -99.6 10.8 -97.4Z" />
          {!trouble && <g className="pennant"><path className="lines" d="M0.3 -105V-119" /><path className="cloth" d="M0.3 -119C5 -121 8 -116 14.6 -118L11.4 -114.4L14.6 -110.8C8 -109 5 -113.6 0.3 -111.4Z" /></g>}
        </g>
        {trouble && <g className="alarm"><circle cx="31" cy="-93" r="14.5" /><path d="M31 -100.6V-91.4" /><path d="M31 -85.5V-85.4" /></g>}
      </svg>
      <span>watchtower</span>
    </button>
  )
}
