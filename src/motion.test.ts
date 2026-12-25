import assert from 'node:assert/strict'
import { test } from 'node:test'

const query = Object.assign(new EventTarget(), { matches: false }), page = Object.assign(new EventTarget(), { hidden: false }), classes = new Set<string>()
Object.assign(globalThis, { matchMedia: () => query, document: Object.assign(page, { documentElement: { classList: { toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)) } } }) })
const { calm, cover, onMotion, watched, watchMotion } = await import('./motion')

test('less motion, a hidden tab and a page over the map are heard while the page is open', () => {
  let told = 0
  const off = onMotion(() => told++)
  watchMotion()
  assert.deepEqual([calm(), watched(), [...classes], told], [false, true, [], 1])
  query.matches = true; query.dispatchEvent(new Event('change'))
  assert.deepEqual([calm(), [...classes], told], [true, ['calm'], 2])
  query.matches = false; query.dispatchEvent(new Event('change'))
  page.hidden = true; page.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual([calm(), watched(), [...classes], told], [false, false, ['tab-hidden'], 4])
  page.hidden = false; page.dispatchEvent(new Event('visibilitychange'))
  cover(true); cover(true)
  assert.deepEqual([watched(), told], [false, 6])
  cover(false); off(); cover(true)
  assert.deepEqual([watched(), told], [false, 7])
})
