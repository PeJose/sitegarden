import { useSyncExternalStore } from 'react'
import { PHONE_QUERY, SIDEWAYS_QUERY } from './layout'

const query = matchMedia(PHONE_QUERY), sideways = matchMedia(SIDEWAYS_QUERY)
const KEYBOARD_MS = 500 // longer than the on-screen keyboard takes to leave
let phone = query.matches, turned = sideways.matches
const listeners = new Set<() => void>()
const typing = () => !!document.activeElement?.matches('input:not([type=checkbox], [type=radio]), textarea, [contenteditable]')
// The one value behind the hook, onPhone() and the classes `phone` and `sideways` on <html>. The on-screen keyboard can make the page as low as a phone:
// while something is typed the layout stays, or the text would be lost with the input. A new width is no keyboard but a turned phone or a resized window.
const pageWidth = () => document.documentElement.clientWidth
let width = 0 // when the typing began
function update() {
  if (typing() && pageWidth() === width) return
  width = pageWidth()
  phone = query.matches
  turned = sideways.matches
  const c = document.documentElement.classList
  c.toggle('phone', phone); c.toggle('sideways', phone && turned)
  listeners.forEach((f) => f())
}
// main.tsx starts this before the first render, so nothing is measured in the other layout.
export function watchLayout() {
  query.addEventListener('change', update); sideways.addEventListener('change', update)
  document.addEventListener('focusin', () => { width = pageWidth() })
  document.addEventListener('focusout', () => setTimeout(update, KEYBOARD_MS))
  update()
}
const subscribe = (changed: () => void) => { listeners.add(changed); return () => { listeners.delete(changed) } }
export const onPhone = () => phone
export const usePhone = () => useSyncExternalStore(subscribe, onPhone)
// A phone held upright: room for one thing at a time. Sideways there is room for a menu beside it.
export const isNarrow = () => phone && !turned
export const useNarrow = () => useSyncExternalStore(subscribe, isNarrow)
