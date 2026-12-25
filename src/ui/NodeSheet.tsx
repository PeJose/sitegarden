import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react'
import { nodeById } from '../mock/data'
import { freeArea } from '../lib/view'
import { showPin } from '../map/MapView'
import { pinAt } from '../world'
import { TOWER } from '../map/tower'
import { known, useCard } from './Popover'
import { useSheetDrag } from './useSheetDrag'

const RISE_MS = 300 // the second tap of a double tap comes within this
export interface Picked { id: string; zoom?: number; keys?: boolean } // a new object for every pick, `zoom` when the map flies to it, `keys` when it was picked by keyboard

// Node details on phones. It stays mounted, so it can slide both ways, and goes on showing the last node while it leaves.
export function NodeSheet({ picked, size, onClose }: { picked: Picked | null; size: { w: number; h: number }; onClose: () => void }) {
  const sheet = useRef<HTMLElement>(null)
  const shown = useRef(picked), flown = useRef<Picked | null>(null)
  if (picked) shown.current = picked
  const { handlers } = useSheetDrag(sheet, (up) => { if (!up) onClose() })
  const open = !!picked
  const since = useRef(0)
  useLayoutEffect(() => { since.current = performance.now() }, [picked])
  useEffect(() => { if (picked) sheet.current?.focus({ preventScroll: true }) }, [picked])
  useEffect(() => {
    if (!picked || !sheet.current) return
    const { offsetWidth: w, offsetHeight: h } = sheet.current
    showPin(pinAt(picked.id), freeArea(size, { w, h }, document.querySelector('.strip-wrap')?.getBoundingClientRect().bottom ?? 0), flown.current === picked ? undefined : picked.zoom)
    flown.current = picked // after a turn of the phone the pin only has to stay visible
  }, [picked, size])
  const id = shown.current?.id
  if (!id || !known(id)) return null
  const name = id === TOWER ? 'Watchtower' : nodeById(id)!.name
  const toPin = () => document.querySelector<HTMLElement>(`[data-pin="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }) // closed by keyboard
  const close = (e: { detail: number }) => { onClose(); if (!e.detail) toPin() }
  const early = (e: MouseEvent<HTMLElement>) => { if (e.detail && performance.now() - since.current < RISE_MS) { e.preventDefault(); e.stopPropagation() } } // that second tap, on a sheet that has just come under the finger
  return (
    <aside className={`pop${open ? ' open' : ''}`} ref={sheet} aria-label={`${name} details`} tabIndex={-1} inert={!open} onClickCapture={early} onKeyDown={(e: KeyboardEvent<HTMLElement>) => { if (e.key === 'Escape') toPin() }} {...handlers}>
      <Card key={id} id={id} onClose={close} />
    </aside>
  )
}

function Card({ id, onClose }: { id: string; onClose: (e: { detail: number }) => void }) {
  const { bar, head, facts } = useCard(id)
  const body = useRef<HTMLDivElement>(null)
  // Content that fits has nothing to scroll, so a swipe on it moves the sheet.
  useLayoutEffect(() => {
    const el = body.current!, ro = new ResizeObserver(() => { el.style.touchAction = el.scrollHeight > el.clientHeight ? 'pan-y pinch-zoom' : 'pinch-zoom' })
    ro.observe(el)
    for (const child of el.children) ro.observe(child)
    return () => ro.disconnect()
  }, [])
  return (
    <>
      {bar}
      <div className="grip">{head}<button className="x" onClick={onClose} aria-label="Close details">×</button></div>
      <div className="body scroll" ref={body}>{facts}</div>
    </>
  )
}
