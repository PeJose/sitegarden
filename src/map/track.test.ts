import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import type { TileView, Viewport } from '../lib/view'
import { createTracker, REST_MS } from './track'

function setup(zoom: number) {
  const state = { viewport: { x: 0, y: 0, zoom } as Viewport, frozen: false, seen: [] as TileView[] }
  const tracker = createTracker(() => state.viewport, () => state.frozen, (view) => state.seen.push(view))
  const first = tracker.setPane({ tile: 512, size: { w: 400, h: 800 }, dpr: 2 })
  const move = (viewport: Partial<Viewport>) => { state.viewport = { ...state.viewport, ...viewport }; tracker.follow(state.viewport) }
  return { state, tracker, first, move }
}

test('a pan reports a view only when the tile range changes', () => {
  const { state, move } = setup(1)
  move({ x: -10 })
  assert.equal(state.seen.length, 0)
  move({ x: -300 })
  assert.equal(state.seen.length, 1)
})

test('zooming out lowers the level at once, zooming in raises it only after the zoom rests', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { state, first, move } = setup(0.5)
    assert.equal(first.level, 2)
    move({ zoom: 1 })
    assert.ok(state.seen.every((view) => view.level === 2))
    mock.timers.tick(REST_MS - 1)
    move({ zoom: 1.2 })
    mock.timers.tick(REST_MS - 1)
    assert.ok(state.seen.every((view) => view.level === 2))
    mock.timers.tick(1)
    assert.equal(state.seen.at(-1)!.level, 3)
    move({ zoom: 0.5 })
    assert.equal(state.seen.at(-1)!.level, 2)
  } finally { mock.timers.reset() }
})

test('a flight keeps the view it started with, landing reports the destination', () => {
  const { state, tracker, first, move } = setup(0.5)
  state.frozen = true
  move({ x: -2000, zoom: 1 })
  assert.equal(state.seen.length, 0)
  assert.deepEqual(tracker.setPane({ tile: 512, size: { w: 400, h: 800 }, dpr: 2 }), first)
  state.frozen = false
  tracker.settle()
  assert.equal(state.seen.length, 1)
  assert.equal(state.seen[0].level, 3)
  tracker.destroy()
})
