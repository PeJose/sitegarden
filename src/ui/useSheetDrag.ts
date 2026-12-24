import { useRef, type PointerEvent, type RefObject } from 'react'

const TAP_PX = 6, SWIPE_PX = 40

// Drag for a sheet at the bottom: it follows the finger and `onSwipe` says which way it was let go. `rest` is how much of it stays on screen when closed.
// The pointer is captured only once it drags, so taps still reach the buttons on the handle.
export function useSheetDrag(sheet: RefObject<HTMLElement | null>, onSwipe: (up: boolean) => void, rest = 0) {
  const drag = useRef<{ from: number; base: number; max: number } | null>(null)
  const dragged = useRef(false)
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button) return
    const el = sheet.current!, scroller = (e.target as Element).closest<HTMLElement>('.scroll')
    dragged.current = false
    if (!e.isPrimary || (scroller && scroller.scrollHeight > scroller.clientHeight)) return // this finger scrolls
    drag.current = { from: e.clientY, base: new DOMMatrix(getComputedStyle(el).transform).m42, max: el.offsetHeight - rest }
  }
  const move = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d || !e.isPrimary) return
    if (!e.buttons) return release(e) // a mouse let go outside, before the pointer was captured
    const dy = e.clientY - d.from
    if (!dragged.current && Math.abs(dy) > TAP_PX) { dragged.current = true; e.currentTarget.setPointerCapture(e.pointerId) }
    if (!dragged.current) return
    sheet.current!.style.transition = 'none'
    sheet.current!.style.transform = `translateY(${Math.min(d.max, Math.max(0, d.base + dy))}px)`
  }
  const release = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d || !e.isPrimary) return
    drag.current = null
    sheet.current!.style.transition = ''
    sheet.current!.style.transform = ''
    const dy = e.clientY - d.from
    if (e.type === 'pointerup' && Math.abs(dy) >= SWIPE_PX) onSwipe(dy < 0)
  }
  return { dragged, handlers: { onPointerDown: down, onPointerMove: move, onPointerUp: release, onPointerCancel: release } }
}
