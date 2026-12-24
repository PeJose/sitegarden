import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isPhone, PHONE_QUERY, SIDEWAYS_QUERY } from './layout'
import { heroInset, initialViewport, panExtent, REF_SIZE } from './view'

test('phones are narrow, or low with a finger; a low window with a mouse and a tablet are not', () => {
  assert.equal(isPhone(390, 844, true), true)
  assert.equal(isPhone(759, 900), true)
  assert.equal(isPhone(844, 390, true), true)
  assert.equal(isPhone(932, 430, true), true)
  assert.equal(isPhone(844, 390), false)
  assert.equal(isPhone(760, 900), false)
  assert.equal(isPhone(1180, 820, true), false)
})

test('the media queries say the same as the rule', () => {
  assert.equal(PHONE_QUERY, '(max-width: 759.98px), ((pointer: coarse) and (max-height: 499.98px))')
  assert.equal(SIDEWAYS_QUERY, '(orientation: landscape) and (max-height: 499.98px)')
})

test('a phone held sideways has no hero panel, and the window the server plans tiles for keeps it', () => {
  const world = { bounds: { x: 0, y: 0, w: 6000, h: 4000 }, estates: [{ bb: [1500, 1000, 3000, 2200] }] } as unknown as Parameters<typeof initialViewport>[2]
  assert.equal(heroInset(844, false, true), 0)
  assert.ok(heroInset(844) > 300)
  assert.equal(panExtent(world.bounds, 844, 1, false, true)[0][0], 0) // no room left of the world: there is no panel to clear
  assert.equal(heroInset(REF_SIZE.w), 480)
  assert.deepEqual(initialViewport(REF_SIZE.w, REF_SIZE.h, world), initialViewport(REF_SIZE.w, REF_SIZE.h, world, false, false))
})
