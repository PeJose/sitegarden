import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shortcut, topmost } from './keys'

const press = (key: string, o = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o })
const field = { closest: () => ({}) }

test('keys and what they ask for; shift may be needed to type / and ?', () => {
  assert.deepEqual(['/', '?', '[', 'Escape', 'ArrowLeft', 'ArrowDown', 'x', 'Enter'].map((k) => shortcut(press(k), false)), ['palette', 'keys', 'menu', 'escape', 'left', 'down', null, null])
  assert.deepEqual([shortcut(press('/', { shiftKey: true }), false), shortcut(press('ArrowLeft', { shiftKey: true }), false)], ['palette', null])
})
test('Ctrl+K, or ⌘K on a Mac, and no other modifier: those belong to the browser', () => {
  assert.deepEqual([shortcut(press('k', { ctrlKey: true }), false), shortcut(press('K', { metaKey: true }), true)], ['palette', 'palette'])
  assert.deepEqual([shortcut(press('k', { ctrlKey: true }), true), shortcut(press('k', { metaKey: true }), false), shortcut(press('k'), false), shortcut(press('k', { ctrlKey: true, shiftKey: true }), false)], [null, null, null, null])
  for (const m of ['ctrlKey', 'metaKey', 'altKey']) for (const k of ['/', '?', '[', 'ArrowLeft']) assert.equal(shortcut(press(k, { [m]: true }), false), null, `${m} ${k}`)
})
test('nothing fires while somebody types, but Esc; nor what something else has already used', () => {
  for (const k of ['/', '?', '[', 'ArrowLeft']) assert.equal(shortcut(press(k, { target: field }), false), null)
  assert.equal(shortcut(press('k', { ctrlKey: true, target: field }), false), null)
  assert.equal(shortcut(press('Escape', { target: field }), false), 'escape')
  assert.deepEqual([shortcut(press('Escape', { isComposing: true })), shortcut(press('Escape', { defaultPrevented: true }))], [null, null])
})
test('Esc closes one thing at a time, from the top', () => {
  const open: Parameters<typeof topmost>[0] = { focus: 'a', card: {}, menu: true, panel: 'x', settings: true, keys: true }, order: string[] = []
  for (let l = topmost(open); l; l = topmost(open)) { order.push(l); delete open[l] }
  assert.deepEqual(order, ['keys', 'settings', 'panel', 'card', 'menu', 'focus'])
  assert.equal(topmost({ card: null, focus: '' }), null)
})
