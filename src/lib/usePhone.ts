import { useSyncExternalStore } from 'react'
import { PHONE_QUERY, SIDEWAYS_QUERY } from './layout'

const query = matchMedia(PHONE_QUERY), sideways = matchMedia(SIDEWAYS_QUERY)
export const onPhone = () => query.matches
// The styles read the classes `phone` and `sideways` on <html>. main.tsx starts this before the first render, so nothing is measured in the other layout.
export function watchLayout() {
  const apply = () => { const c = document.documentElement.classList; c.toggle('phone', query.matches); c.toggle('sideways', sideways.matches) }
  query.addEventListener('change', apply); sideways.addEventListener('change', apply)
  apply()
}
const subscribe = (changed: () => void) => { query.addEventListener('change', changed); return () => query.removeEventListener('change', changed) }
export const usePhone = () => useSyncExternalStore(subscribe, onPhone)
