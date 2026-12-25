import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Scheme } from '../prefs'
import { calm } from '../motion'
import { clampViewport, freeArea, heroInset, initialViewport, PULL, minZoom, panExtent, recentre, reveal, type Viewport } from '../lib/view'
import { towerPin, type WorldData } from '../world'
import type { Box } from '../gen/types'
import { WorldLayer } from './WorldLayer'
import { endFlight, preloadTiles, startFlight } from './tiles'
import { PinNode } from './PinNode'
import { countRender } from './renders'
import { lastPlace, map } from '../select'
import { nearestPin } from './taps'
import { closest, next, type Dir } from './walk'
import { Focus } from './Focus'
import { onTower, TOWER, towerAt, towerScale } from './tower'
import { Tower } from './Tower'
import { bindPane, frames, place, toWorld, useSettledZoom, viewport, type Limits } from './viewport'

// Centre a world point in the part of the map the hero does not cover.
const mapSize = { w: 1440, h: 900, collapsed: false, phone: false } // kept current by MapView
const bounds = { current: { x: 0, y: 0, w: 1, h: 1 } as WorldData['bounds'] }
const scene = { world: null as WorldData | null, scheme: 'light' as Scheme, moved: false /* by hand, or on a phone by a flight: from then on it is not framed again */ }
const FLY_MS = 700, MAX_ZOOM = 2.5
const extent = (zoom: number) => panExtent(bounds.current, mapSize.w, zoom, mapSize.collapsed, mapSize.phone)
const limits = (): Limits => ({ w: mapSize.w, h: mapSize.h, min: minZoom(mapSize.w, mapSize.h, bounds.current), max: MAX_ZOOM, extent })
const targetOf = (x: number, y: number, zoom: number) => {
  const { w, h } = mapSize, left = heroInset(w, mapSize.collapsed, mapSize.phone)
  return clampViewport({ zoom, x: left + (w - left) / 2 - x * zoom, y: h / 2 - y * zoom }, extent(zoom), w, h)
}
// Fetch and decode the destination's tiles ahead of a fly-to (the sidebar rows call this on hover and focus).
export function preloadFly(x: number, y: number, zoom: number) {
  if (scene.world) preloadTiles(scene.world, scene.scheme, targetOf(x, y, zoom), mapSize)
}
export const flyTo = (x: number, y: number, zoom: number) => fly(targetOf(x, y, zoom))
function fly(to: Viewport, time = FLY_MS) {
  const ms = calm() ? 0 : time
  scene.moved ||= mapSize.phone
  if (scene.world) preloadTiles(scene.world, scene.scheme, to, mapSize)
  startFlight(ms)
  viewport.animateTo(to, ms).then((arrived) => arrived && endFlight())
}
// Phones: bring a pin into the part of the screen the open sheet leaves free. Without `zoom` the map moves only when it has to.
export function showPin(pin: [number, number], free: Box, zoom?: number) {
  const { x, y, w, h } = bounds.current, now = viewport.current()
  const v = reveal(now, pin, free, mapSize, [[x, y], [x + w, y + h]], MAX_ZOOM, zoom)
  const to = clampViewport(v, extent(v.zoom), mapSize.w, mapSize.h)
  if (Math.hypot(to.x - now.x, to.y - now.y) > 1 || to.zoom !== now.zoom) fly(to, zoom ? FLY_MS : 320)
}
const places = () => scene.world ? [...scene.world.estates.flatMap((e) => Object.entries(e.pins)), [TOWER, towerPin(scene.world)] as [string, [number, number]]] : []
const pinEl = (id: string) => document.querySelector<HTMLElement>(`[data-pin="${CSS.escape(id)}"]`)
export const focusPin = (id: string) => pinEl(id)?.focus({ preventScroll: true })
// An arrow key: from the pin with the focus to the next one that way, or into the map, to the node whose card is open or the one nearest to the middle.
export function walk(dir: Dir, open?: string) {
  const at = document.activeElement?.closest<HTMLElement>('[data-pin]')?.dataset.pin, left = heroInset(mapSize.w, mapSize.collapsed, mapSize.phone)
  const to = at ? next(at, dir, places()) : open && places().some(([id]) => id === open) ? open : closest(toWorld(viewport.current(), [left + (mapSize.w - left) / 2, mapSize.h / 2]), places())
  if (to) focusPin(to)
}
// All pins together are one stop of the Tab key: the last one that had the focus. The map brings a pin into view when the keyboard gets to it.
let stop: string | null = null
function onPinFocus(e: FocusEvent) {
  const el = (e.target as Element).closest<HTMLElement>('[data-pin]'), id = el?.dataset.pin
  if (!el || !id) return
  if (stop !== null && stop !== id) pinEl(stop)?.setAttribute('tabindex', '-1')
  stop = id
  el.setAttribute('tabindex', '0')
  const pin = places().find(([p]) => p === id)?.[1]
  if (!pin || !el.matches(':focus-visible')) return
  const top = document.querySelector('.strip-wrap')?.getBoundingClientRect().bottom ?? 0
  scene.moved = true
  showPin(pin, mapSize.phone ? freeArea(mapSize, { w: mapSize.w, h: 64 }, top) : freeArea({ w: mapSize.w, h: mapSize.h - 60 }, { w: heroInset(mapSize.w, mapSize.collapsed, false), h: 0 }, top))
}
// The zoom buttons and taps: one step around a point, the middle of the map for the buttons (what d3-zoom's scaleBy did).
export function zoomBy(factor: number, at: [number, number] = [mapSize.w / 2, mapSize.h / 2]) {
  const v = viewport.current()
  endFlight()
  viewport.animateTo(place(v.zoom * factor, at, toWorld(v, at), limits()), calm() ? 0 : 200)
}

export function MapView({ world, scheme, size, collapsed, phone, focus, onSelect }: { world: WorldData; scheme: Scheme; size: { w: number; h: number }; collapsed: boolean; phone: boolean; focus: string | null; onSelect: (id: string | null, keys?: boolean) => void }) {
  countRender()
  const pins = useMemo(() => {
    const all = world.estates.flatMap((e) => Object.keys(e.pins))
    if (stop === null || (stop !== TOWER && !all.includes(stop))) stop = all[0] ?? TOWER
    return world.estates.flatMap((e) => Object.entries(e.pins).map(([id, p]) => (
    <div key={id} className="pinbox" data-pin={id} role="button" tabIndex={id === stop ? 0 : -1} style={{ transform: `translate(${p[0] - 17}px, ${p[1] - 17}px)` }}>
      <PinNode id={id} data={{ chip: e.chips[id], pin: p }} />
    </div>
  )))
  }, [world])
  const tower = useMemo(() => towerAt(world), [world])
  // Until the user moves the map, keep it framed when the window resizes or estates are planted.
  mapSize.w = size.w; mapSize.h = size.h; mapSize.phone = phone
  const was = useRef(collapsed)
  mapSize.collapsed = collapsed
  bounds.current = world.bounds
  scene.world = world; scene.scheme = scheme
  const framed = useRef(size)
  const glide = useRef({ to: { x: 0, y: 0, zoom: 1 }, until: 0 })
  useState(() => {
    const was = lastPlace?.view, c: [number, number] = [size.w / 2, size.h / 2]
    scene.moved = !!was // the page loaded itself again: the map stands where it was
    viewport.set(was ? place(was.zoom, c, was.at, limits()) : initialViewport(size.w, size.h, world, collapsed, phone))
  }) // framed before the first render, so no tile is mounted for another view
  const zoom = useSettledZoom()
  const pane = useRef<HTMLDivElement>(null), vp = useRef<HTMLDivElement>(null)
  // The focus moves the stop in the DOM only, so a pin can be the new one without any change that a render would see.
  useLayoutEffect(() => { vp.current!.querySelectorAll<HTMLElement>('[data-pin]').forEach((p) => p.setAttribute('tabindex', p.dataset.pin === stop ? '0' : '-1')) }, [pins])
  const select = useRef(onSelect)
  useEffect(() => { select.current = onSelect })
  useLayoutEffect(() => { viewport.size = size }, [size])
  useEffect(() => {
    if (lastPlace) lastPlace.view = null // once: another look and back starts over
    map.view = () => {
      const v = viewport.current(), first = initialViewport(mapSize.w, mapSize.h, scene.world!, mapSize.collapsed, mapSize.phone)
      return Math.hypot(v.x - first.x, v.y - first.y) < 1 && Math.abs(v.zoom - first.zoom) < 0.001 ? null : { at: toWorld(v, [mapSize.w / 2, mapSize.h / 2]), zoom: v.zoom }
    }
    return () => { map.view = null }
  }, [])
  useLayoutEffect(() => {
    const apply = (v: { x: number; y: number; zoom: number }) => { vp.current!.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.zoom})` }
    apply(viewport.get())
    const off = frames.onFrame(apply) // the canvas draws in the same frame
    const unbind = bindPane(pane.current!, viewport, limits, {
      start: () => { scene.moved = true; endFlight() }, end: endFlight, click: (pin) => select.current(pin), zoom: zoomBy,
      hit: (p) => { const v = viewport.current(); return nearestPin(places(), v, p) ?? (onTower(towerAt(scene.world!), v, p) ? TOWER : null) },
    }) // the user took over mid-flight: show tiles for where it is now
    const el = pane.current!
    const onKey = (e: KeyboardEvent) => {
      const id = (e.target as Element).closest<HTMLElement>('.pinbox')?.dataset.pin
      if (!id || e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'Enter' && e.key !== ' ')) return
      e.preventDefault()
      select.current(id, true)
    }
    el.addEventListener('focusin', onPinFocus); el.addEventListener('keydown', onKey)
    return () => { off(); unbind(); el.removeEventListener('focusin', onPinFocus); el.removeEventListener('keydown', onKey) }
  }, [])
  useEffect(() => {
    const old = framed.current
    framed.current = size
    if (!scene.moved) return viewport.set(initialViewport(size.w, size.h, world, mapSize.collapsed, phone))
    if (!phone || (old.w === size.w && old.h === size.h)) return
    viewport.stop() // turned: the same place stays in the middle
    endFlight()
    const v = recentre(viewport.current(), old, size), zoom = Math.max(v.zoom, limits().min), c: [number, number] = [size.w / 2, size.h / 2]
    viewport.set(place(zoom, c, toWorld(v, c), limits()))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, world, phone])
  // Pull the map along with the sliding panel: same curve as the CSS slide, no refit, no zoom change.
  useEffect(() => {
    if (was.current === collapsed) return
    was.current = collapsed
    const ms = calm() ? 0 : 320
    const base = performance.now() < glide.current.until ? glide.current.to : viewport.current() // mid-glide: start from where it was heading, so a double toggle cannot drift
    const to = clampViewport({ ...base, x: base.x + PULL * heroInset(size.w) * (collapsed ? -1 : 1) }, panExtent(world.bounds, size.w, base.zoom, collapsed), size.w, size.h) // the new state's extent: one movement, no snap
    if (Math.abs(to.x - base.x) < 8) return
    glide.current = { to, until: performance.now() + ms }
    viewport.animateTo(to, ms, (t) => 1 - (1 - t) ** 3).then((arrived) => arrived && endFlight())
  }, [collapsed, size.w, size.h, world.bounds])
  // Level of detail by on-screen size, as CSS variables the pins and chips read: chips (11.5 px text) fade out below ~10 px, pins never shrink under ~24 px.
  const lod = { '--pin-k': Math.max(1, 24 / (30 * zoom)), '--tower-k': towerScale(zoom), '--alarm-k': Math.max(1, 13 / (29 * zoom * towerScale(zoom))), '--chip-o': Math.min(1, Math.max(0, (11.5 * zoom - 9) / 1.5)), '--hover-k': Math.min(2.5, Math.max(1, 11 / (11.5 * zoom))) } as CSSProperties
  return (
    <div style={{ display: 'contents', ...lod }}>
      <WorldLayer world={world} scheme={scheme} size={size} />
      <div className="pane" ref={pane}>
        <div className="viewport" ref={vp} role="group" aria-label="Map. Arrow keys go from node to node, Enter shows the details.">
          <Tower at={tower} stop={stop === TOWER} onSelect={() => select.current(TOWER, true)} />
          {pins}
          <Focus world={world} node={focus} />
        </div>
      </div>
    </div>
  )
}
