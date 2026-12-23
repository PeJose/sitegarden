import { useRef, type PointerEvent, type ReactNode } from 'react'
import { chev, logo } from './icons'

const TAP_PX = 6, SWIPE_PX = 40

export function MenuSheet({ open, setOpen, title, children }: { open: boolean; setOpen: (open: boolean) => void; title: ReactNode; children: ReactNode }) {
  const sheet = useRef<HTMLElement>(null)
  const drag = useRef<{ from: number; base: number; max: number } | null>(null)
  const dragged = useRef(false)

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    const el = sheet.current!
    e.currentTarget.setPointerCapture(e.pointerId)
    dragged.current = false
    drag.current = { from: e.clientY, base: new DOMMatrix(getComputedStyle(el).transform).m42, max: el.offsetHeight - e.currentTarget.offsetHeight }
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d) return
    const dy = e.clientY - d.from
    if (Math.abs(dy) > TAP_PX) dragged.current = true
    if (!dragged.current) return
    sheet.current!.style.transition = 'none'
    sheet.current!.style.transform = `translateY(${Math.min(d.max, Math.max(0, d.base + dy))}px)`
  }
  const release = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    sheet.current!.style.transition = ''
    sheet.current!.style.transform = ''
    const dy = e.clientY - d.from
    if (e.type === 'pointerup' && Math.abs(dy) >= SWIPE_PX) setOpen(dy < 0)
  }

  return (
    <>
      {open && <div className="menu-scrim" onClick={() => setOpen(false)} />}
      <section className={`hero${open ? ' open' : ''}`} ref={sheet} aria-label="Menu">
        <button
          className="peek" aria-expanded={open} aria-label={open ? 'Hide the menu' : 'Show the menu'}
          onPointerDown={down} onPointerMove={move} onPointerUp={release} onPointerCancel={release}
          onClick={(e) => { if (!e.detail || !dragged.current) setOpen(!open) }}
        >
          {logo}
          <span className="peek-title">{open ? 'sitegarden' : title}</span>
          {chev(false)}
        </button>
        <div className="hero-body" inert={!open}>{children}</div>
      </section>
    </>
  )
}
