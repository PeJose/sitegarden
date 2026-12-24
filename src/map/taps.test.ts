import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dragZoom, nearestPin, Taps } from './taps'

const v = { x: 100, y: 50, zoom: 0.5 }
test('a finger gets the nearest pin within 22 px, and two close pins split the room between them', () => {
  const pins: [string, [number, number]][] = [['a', [200, 200]], ['b', [240, 200]]] // on screen at 200,150 and 220,150
  assert.equal(nearestPin(pins, v, [180, 150]), 'a')
  assert.equal(nearestPin(pins, v, [208, 160]), 'a')
  assert.equal(nearestPin(pins, v, [212, 160]), 'b')
  assert.equal(nearestPin(pins, v, [241, 150]), 'b')
  assert.equal(nearestPin(pins, v, [243, 150]), null)
  assert.equal(nearestPin(pins, { ...v, zoom: 2 }, [530, 450]), 'a') // drawn 34 px wide each side at zoom 2: all of it counts
})

const map = { pin: null }, site = { pin: 'site' }
test('two taps on the map are a tap and a zoom in; too slow or too far apart they are two taps', () => {
  const t = new Taps()
  t.down(0, [100, 100], null); assert.deepEqual(t.up(50, 1), map)
  t.down(200, [110, 105], null); assert.equal(t.again, true); assert.equal(t.up(250, 1), 'in')
  t.down(400, [110, 105], null); assert.equal(t.again, false); assert.deepEqual(t.up(450, 1), map) // the third starts over
  t.down(800, [110, 105], null); assert.deepEqual(t.up(850, 1), map)
  t.down(1000, [200, 105], null); assert.deepEqual(t.up(1050, 1), map)
})

test('a pin is picked at once, also right after a near miss, and never zooms', () => {
  const t = new Taps()
  t.down(0, [10, 10], null); assert.deepEqual(t.up(40, 1), map)
  t.down(150, [36, 10], 'site'); assert.equal(t.again, false); assert.deepEqual(t.up(200, 1), site)
})

test('a second tap at the spot of a pin means that pin, wherever the map has moved it', () => {
  const t = new Taps()
  t.down(0, [10, 10], 'site'); assert.deepEqual(t.up(40, 1), site)
  t.down(150, [12, 10], null); assert.equal(t.again, false); assert.deepEqual(t.up(200, 1), site)
  t.down(300, [12, 10], 'other'); assert.deepEqual(t.up(340, 1), site)
  t.down(450, [42, 10], 'other'); assert.deepEqual(t.up(490, 1), { pin: 'other' }) // a finger's width away it is another pin
  t.down(1000, [42, 10], null); assert.deepEqual(t.up(1040, 1), map)
})

test('two fingers zoom out only when they tap, and a drag is no tap', () => {
  const t = new Taps()
  t.down(0, [10, 10], null); assert.equal(t.up(120, 2), 'out')
  t.down(1000, [10, 10], null); assert.equal(t.up(1600, 2), null) // held
  t.down(2000, [10, 10], 'site'); assert.equal(t.up(2100, 0), null)
  t.down(2200, [10, 10], null); assert.equal(t.again, false)
})

test('dragging after a double tap zooms in downwards and out upwards', () => {
  assert.equal(dragZoom(1, 120), 2)
  assert.equal(dragZoom(1, -120), 0.5)
})
