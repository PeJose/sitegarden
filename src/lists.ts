import { useEffect, useRef } from 'react'
import { live } from './live/store'

// A list opened from somewhere else (the command bar, Settings): the view that is on the screen takes it. It gets the focus, and may start with a filter.
export const ACTIVITY = 'tab:essentials:activity'
let take: ((tab: string) => void) | undefined, focus = false, filter: string | null = null
export function onOpenList(f: (tab: string) => void) { take = f; return () => { if (take === f) take = undefined } }
export function openList(tab: string, start?: string) { focus = true; filter = start ?? null; take?.(tab) }
export const wantsFocus = () => { const f = focus; focus = false; return f }
export const startFilter = () => { const f = filter; filter = null; return f }

const SPACING = 1500
// Runs `f` soon after news that `wanted` accepts came, however much comes at once, and after the page was away. Nothing is asked on a timer.
export function useNews(wanted: (type: string, check?: string) => boolean, f: () => void) {
  const now = useRef({ wanted, f })
  now.current = { wanted, f }
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, missed = false
    const soon = () => { timer ??= setTimeout(() => { timer = undefined; if (document.hidden) missed = true; else now.current.f() }, SPACING) }
    const off = live.onNews((type, check) => { if (type === 'load' || now.current.wanted(type, check)) soon() })
    const back = () => { if (!document.hidden && missed) { missed = false; soon() } }
    document.addEventListener('visibilitychange', back)
    return () => { off(); clearTimeout(timer); document.removeEventListener('visibilitychange', back) }
  }, [])
}
