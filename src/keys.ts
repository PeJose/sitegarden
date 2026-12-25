import type { Dir } from './map/walk'

type Press = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> & { isComposing?: boolean; defaultPrevented?: boolean; target?: unknown }
const FIELD = 'input:not([type=checkbox], [type=radio]), textarea, select, [contenteditable]'
const typing = (t: unknown) => !!(t as Element | null)?.closest?.(FIELD)
export const mac = /Mac|iP(hone|ad)/.test(globalThis.navigator?.userAgent ?? '')

export type Shortcut = 'palette' | 'keys' | 'menu' | 'escape' | Dir
const PLAIN: Record<string, Shortcut> = { '/': 'palette', '?': 'keys', '[': 'menu' }
const ARROW: Record<string, Shortcut> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }
// What a key press asks the app for. Nothing while somebody types, and nothing with a modifier but ⌘K (Ctrl+K where there is no ⌘, whose Ctrl+K cuts a line).
// Shift counts only for arrows: on many keyboards it is needed to type / and ?.
export function shortcut(e: Press, onMac = mac): Shortcut | null {
  if (e.isComposing || e.defaultPrevented) return null
  if (e.key === 'Escape') return 'escape'
  if (typing(e.target) || e.altKey) return null
  if (e.key.toLowerCase() === 'k' && !e.shiftKey && (onMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return 'palette'
  if (e.ctrlKey || e.metaKey) return null
  return PLAIN[e.key] ?? (e.shiftKey ? null : ARROW[e.key]) ?? null
}

// What one press of Esc closes: only what lies on top. The open command bar comes before all of them and does it by itself, as does the question before a deploy.
const LAYERS = ['keys', 'settings', 'panel', 'card', 'menu', 'focus'] as const
export type Layer = (typeof LAYERS)[number]
export const topmost = (open: Partial<Record<Layer, unknown>>): Layer | null => LAYERS.find((l) => open[l]) ?? null
