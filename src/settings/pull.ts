import { useEffect, useRef, type RefObject } from 'react'

export const ARM = 56, SLOP = 10, MOST = 84
interface Finger { clientX: number; clientY: number }
// One finger that starts at the top and goes down. Anything else, such as a scroll that began lower, a sideways move or a second finger, is not a pull, for as long as the fingers stay down.
export class Pull {
  private from: Finger | null = null
  private on = false
  by = 0
  start(fingers: ArrayLike<Finger>, atTop: boolean) { this.stop(); if (fingers.length === 1 && atTop) this.from = { clientX: fingers[0].clientX, clientY: fingers[0].clientY } }
  // Whether this move belongs to the pull, so the browser must not scroll with it.
  move(fingers: ArrayLike<Finger>): boolean {
    if (!this.from) return false
    const dx = fingers[0].clientX - this.from.clientX, dy = fingers[0].clientY - this.from.clientY
    if (fingers.length !== 1) { this.stop(); return false }
    if (!this.on) {
      if (Math.hypot(dx, dy) < SLOP) return dy > Math.abs(dx) // iOS decides with the first move
      if (dy <= Math.abs(dx)) { this.stop(); return false }
      this.on = true
    }
    this.by = Math.min(MOST, Math.max(0, dy - SLOP) / 2)
    return true
  }
  get armed() { return this.by >= ARM }
  end() { const go = this.armed; this.stop(); return go }
  stop() { this.from = null; this.on = false; this.by = 0 }
}

// Installed apps on iOS have no pull to refresh of their own, and the page behind Settings must not take it. `sign` is moved without a render.
export function usePull(page: RefObject<HTMLElement | null>, sign: RefObject<HTMLElement | null>, refresh: () => void) {
  const run = useRef(refresh)
  run.current = refresh
  useEffect(() => {
    const el = page.current!, pull = new Pull()
    const atTop = (t: EventTarget | null) => { for (let e = t as Element | null; e && el.contains(e); e = e.parentElement) if (e.scrollTop > 0) return false; return (visualViewport?.scale ?? 1) <= 1.01 }
    const show = () => { const s = sign.current!; s.style.setProperty('--by', String(pull.by)); s.classList.toggle('armed', pull.armed) }
    const start = (e: TouchEvent) => { pull.start(e.touches, atTop(e.target)); show() }
    const move = (e: TouchEvent) => { if (pull.move(e.touches)) { if (e.cancelable) e.preventDefault(); else pull.stop() } show() } // the browser scrolls already
    const end = () => { const go = pull.end(); show(); if (go) run.current() }, cancel = () => { pull.stop(); show() }
    el.addEventListener('touchstart', start, { passive: true }); el.addEventListener('touchmove', move, { passive: false }); el.addEventListener('touchend', end); el.addEventListener('touchcancel', cancel)
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', cancel) }
  }, [page, sign])
}
