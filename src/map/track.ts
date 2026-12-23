import { levelFor, viewOf, type TileView, type Viewport } from '../lib/view'

export const REST_MS = 200
export interface Pane { tile: number; size: { w: number; h: number }; dpr: number }

export function createTracker(current: () => Viewport, frozen: () => boolean, onView: (view: TileView) => void) {
  let pane: Pane | null = null, view: TileView | null = null
  let level = 0, zoom = 0, key = ''
  let timer: ReturnType<typeof setTimeout> | undefined

  const refresh = (viewport: Viewport) => {
    if (!pane || frozen()) return
    const next = viewOf(viewport, pane.tile, pane.size, pane.dpr, level)
    const nextKey = [next.level, next.c0, next.c1, next.r0, next.r1].join('/')
    if (nextKey === key) return
    key = nextKey
    view = next
    onView(next)
  }
  const settle = () => {
    if (!pane) return
    clearTimeout(timer)
    const viewport = current()
    zoom = viewport.zoom
    level = levelFor(zoom, pane.dpr)
    refresh(viewport)
  }
  return {
    settle,
    setPane(next: Pane): TileView {
      pane = next
      if (!view) {
        const viewport = current()
        zoom = viewport.zoom
        level = levelFor(zoom, pane.dpr)
        view = viewOf(viewport, pane.tile, pane.size, pane.dpr, level)
      } else if (!frozen()) view = viewOf(current(), pane.tile, pane.size, pane.dpr, level)
      key = [view.level, view.c0, view.c1, view.r0, view.r1].join('/')
      return view
    },
    follow(viewport: Viewport) {
      if (!pane) return
      if (viewport.zoom !== zoom) {
        zoom = viewport.zoom
        level = Math.min(level, levelFor(zoom, pane.dpr))
        clearTimeout(timer)
        timer = setTimeout(settle, REST_MS)
      }
      refresh(viewport)
    },
    destroy() { clearTimeout(timer) },
  }
}
export type Tracker = ReturnType<typeof createTracker>
