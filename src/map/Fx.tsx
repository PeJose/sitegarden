import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { calm } from '../motion'

// Every animated thing lives in its own small absolutely positioned wrapper in world coordinates, so the compositor
// animates it (opacity / transform) without repainting the world-sized svg. The svg inside references the hidden defs.
export type FxBox = [number, number, number, number] // x y w h, world coordinates
export function Fx({ box: [x, y, w, h], className = '', style, html, children, onTransitionEnd }: { box: FxBox; className?: string; style?: CSSProperties; html?: string; children?: ReactNode; onTransitionEnd?: () => void }) {
  return (
    <div className={`fx ${className}`} style={{ left: x, top: y, width: w, height: h, ...style }} onTransitionEnd={onTransitionEnd}>
      <svg width={w} height={h} viewBox={`${x} ${y} ${w} ${h}`} overflow="visible" aria-hidden="true" dangerouslySetInnerHTML={html === undefined ? undefined : { __html: html }}>{children}</svg>
    </div>
  )
}

// Red wash: mounted only while the building is down. Fades in and out over 1.4 s on the wrapper's opacity, unmounted after the fade-out.
export function Wash({ x, y, down }: { x: number; y: number; down: boolean }) {
  const [mounted, setMounted] = useState(down)
  const [on, setOn] = useState(down)
  useEffect(() => {
    if (!down) { setOn(false); if (calm()) setMounted(false); return } // no transition under reduced motion, so no transitionend
    setMounted(true)
    let dead = false
    const id = requestAnimationFrame(() => requestAnimationFrame(() => { if (!dead) setOn(true) })) // second frame, so 0 -> 1 is seen as a transition
    return () => { dead = true; cancelAnimationFrame(id) }
  }, [down])
  if (!mounted) return null
  return (
    <Fx box={[x - 70, y - 70, 140, 140]} className="wash-fade" style={{ opacity: on ? 1 : 0, willChange: 'opacity' }} onTransitionEnd={() => { if (!on) setMounted(false) }}>
      <g transform={`translate(${x} ${y})`}><g filter="url(#aq)"><circle r="70" fill="#C25A4A" opacity="0.3" /><circle r="38" fill="#B8443A" opacity="0.25" /></g></g>
    </Fx>
  )
}
