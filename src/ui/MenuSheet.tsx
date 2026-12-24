import { useRef, type ReactNode } from 'react'
import { chev, logo } from './icons'
import { useSheetDrag } from './useSheetDrag'

const PEEK_H = 64 // .peek in index.css

export function MenuSheet({ open, setOpen, title, children }: { open: boolean; setOpen: (open: boolean) => void; title: ReactNode; children: ReactNode }) {
  const sheet = useRef<HTMLElement>(null)
  const { dragged, handlers } = useSheetDrag(sheet, setOpen, PEEK_H)

  return (
    <>
      {open && <div className="menu-scrim" onClick={() => setOpen(false)} />}
      <section className={`hero${open ? ' open' : ''}`} ref={sheet} aria-label="Menu">
        <button
          className="peek" aria-expanded={open} aria-label={open ? 'Hide the menu' : 'Show the menu'}
          {...handlers}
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
