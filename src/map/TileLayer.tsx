import { createContext, createPortal, useContext, useEffect, useRef, useState } from 'react'
import type { Scheme } from '../prefs'
import type { TileView } from '../lib/view'
import type { WorldData } from '../world'
import { ensure, has } from '../engine/bitmaps'
import { createEngine } from '../engine/engine'
import { tileLayer } from '../engine/tiles'
import { flight, needs, nameAt, srcOf, wantOf } from './tiles'
import { countRender } from './renders'
import { createTracker, type Tracker } from './track'
import { frames, viewport } from './viewport'

// Where the canvas goes: WorldLayer's host under the scaled world layer (the canvas is not scaled by CSS, it draws the viewport itself).
export const TilesHost = createContext<HTMLElement | null>(null)

const WANT_MS = 150, WARM_MS = 1500
interface Scene { world: WorldData; scheme: Scheme }

function createFeed(layer: () => ReturnType<typeof tileLayer> | undefined) {
  let scene: Scene | null = null, view: TileView | null = null
  let firstWave: string[] | null = null, visible = false
  let missingKey = '', warmLevel = -1
  let wantTimer: ReturnType<typeof setTimeout> | undefined, warmTimer: ReturnType<typeof setTimeout> | undefined

  const markVisible = () => {
    if (visible || !firstWave?.every(has)) return
    visible = true
    performance.mark('tiles-visible')
  }
  const reportMissing = (scheme: Scheme, missing: [number, number, number][]) => {
    const key = missing.length ? `${scheme}:${missing.join(';')}` : ''
    if (key === missingKey) return
    missingKey = key
    clearTimeout(wantTimer)
    if (key) wantTimer = setTimeout(() => void fetch('/api/want', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: scheme, tiles: missing }) }).catch(() => {}), WANT_MS)
  }
  const warmOtherTheme = () => {
    if (!scene || !view) return
    const { world, scheme } = scene, other = scheme === 'light' ? 'night' : 'light'
    for (const tile of wantOf(world, scheme, view).want.filter((t) => t.z === view!.level)) {
      const name = nameAt(world.tiles, other, tile.z, tile.x, tile.y)
      if (name) ensure(srcOf(name))
    }
    if (world.previews[other]) ensure(srcOf(world.previews[other]!))
  }
  const show = (next: TileView) => {
    if (!scene) return
    const { world, scheme } = scene, { want, missing } = wantOf(world, scheme, next)
    view = next
    layer()?.set({ world, scheme, level: next.level })
    frames.again()
    if (!firstWave) {
      const T = world.tiles.size, m = T / 2, [x0, y0, x1, y1] = next.rect
      firstWave = want.filter((t) => t.z === 1 && t.x * T < x1 - m && (t.x + 1) * T > x0 + m && t.y * T < y1 - m && (t.y + 1) * T > y0 + m).map((t) => t.src)
    }
    for (const src of needs(world, scheme, next)) ensure(src)?.then(() => { frames.again(); markVisible() })
    markVisible()
    reportMissing(scheme, missing)
    if (next.level !== warmLevel) { warmLevel = next.level; clearTimeout(warmTimer); warmTimer = setTimeout(warmOtherTheme, WARM_MS) }
  }
  return {
    show,
    setScene(next: Scene) { scene = next; warmLevel = -1 },
    destroy() { clearTimeout(wantTimer); clearTimeout(warmTimer); missingKey = '' },
  }
}

export function TileLayer({ world, scheme, size }: { world: WorldData; scheme: Scheme; size: { w: number; h: number } }) {
  countRender()
  const host = useContext(TilesHost)
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
  const [soft, setSoft] = useState(false) // a WebGL context that never came back: a fresh canvas drawn with 2D
  const layer = useRef<ReturnType<typeof tileLayer>>()
  const feed = useRef<ReturnType<typeof createFeed>>()
  const tracker = useRef<Tracker>()

  useEffect(() => {
    const tiles = createFeed(() => layer.current)
    const track = createTracker(viewport.get, () => flight.active, tiles.show)
    feed.current = tiles
    tracker.current = track
    flight.onEnd.add(track.settle)
    const off = frames.onFrame(track.follow)
    return () => { off(); flight.onEnd.delete(track.settle); track.destroy(); tiles.destroy() }
  }, [])
  useEffect(() => {
    if (!canvas) return
    const engine = createEngine(canvas, frames, { gl: !soft, onLost: () => setSoft(true) })
    layer.current = tileLayer()
    engine.addLayer(layer.current)
    return () => { engine.destroy(); layer.current = undefined }
  }, [canvas, soft])
  useEffect(() => {
    feed.current!.setScene({ world, scheme })
    feed.current!.show(tracker.current!.setPane({ tile: world.tiles.size, size, dpr: window.devicePixelRatio }))
  }, [canvas, soft, world, scheme, size])

  return host ? createPortal(<canvas key={String(soft)} ref={setCanvas} className="tiles" aria-hidden="true" />, host) : null
}
