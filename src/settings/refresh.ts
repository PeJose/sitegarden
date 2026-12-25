import { useCallback, useEffect, useRef, useState } from 'react'
import { parts, SLOW_MS, type Outcome } from '../lib/load'
import { live, still, useEngine } from '../live/store'

export type Note = { is: 'slow' | 'failed'; from: number } | { is: 'done' } | null
// What to say once every part has answered or given up; undefined: a later request took over, which speaks for itself. `from`: how old the oldest part on the screen is, 0 when there is nothing.
export function outcome(all: Outcome[], from: number, byHand: boolean): Note | undefined {
  if (all.includes('failed')) return { is: 'failed', from }
  return all.includes('passed') ? undefined : byHand ? { is: 'done' } : null
}
export const oldest = (ats: Iterable<number>) => { const known = [...ats].filter(Boolean); return known.length ? Math.min(...known) : 0 }

const TOGETHER_MS = 1500
// Reads all of Settings again: when somebody asks, when the app is looked at again, when the connection is back and when the config changed. What is on the screen stays until the answers are there.
export function useRefresh() {
  const [turning, setTurning] = useState(false), [note, setNote] = useState<Note>(null)
  const run = useRef({ n: 0, at: -Infinity, late: undefined as ReturnType<typeof setTimeout> | undefined, gone: false }).current
  const go = useCallback(async (byHand: boolean, status = true) => {
    if (!byHand && performance.now() - run.at < TOGETHER_MS) return
    const n = ++run.n, from = () => oldest([...parts].map((p) => p.at))
    run.at = performance.now()
    if (byHand) { setTurning(true); setNote(null) }
    clearTimeout(run.late)
    run.late = setTimeout(() => { setTurning(false); setNote({ is: 'slow', from: from() }) }, SLOW_MS) // the requests go on
    const all = await Promise.all([...[...parts].map((p) => p.again()), ...(status && !still ? [live.resync().then((ok): Outcome => ok || live.getState().link === 'signedout' ? 'answered' : 'failed')] : [])])
    const say = outcome(all, from(), byHand), failed = say?.is === 'failed'
    if (run.gone || (n !== run.n && (failed || say === undefined))) return // an older one that did get through is news all the same
    clearTimeout(run.late)
    setTurning(false)
    setNote(failed && !byHand && live.getState().link !== 'live' ? null : say ?? null) // the page says already that the server is away
  }, [run])

  const link = useEngine((s) => s.link), was = useRef(link)
  useEffect(() => { if (link === 'live' && was.current !== 'live') { run.at = -Infinity; void go(false, false) } was.current = link }, [link, go, run])
  useEffect(() => {
    run.gone = false
    const back = () => { if (!document.hidden) void go(false) }, online = () => void go(false)
    const off = live.onNews((t) => { if (t === 'config.applied') back() })
    document.addEventListener('visibilitychange', back)
    addEventListener('online', online)
    return () => { run.gone = true; clearTimeout(run.late); off(); document.removeEventListener('visibilitychange', back); removeEventListener('online', online) }
  }, [go, run])
  return { turning, note, refresh: useCallback(() => void go(true), [go]) }
}
