import { useCallback, useEffect, useRef, useState } from 'react'

export const LIMITS = { timeout: 10_000, waits: [1000, 3000] } // a request may hang for `timeout`; a failed one is sent again after each wait
export const SLOW_MS = 4000 // nobody looks at a spinner for longer; the request itself goes on
export class HttpError extends Error {
  status: number
  constructor(status: number) { super(`HTTP ${status}`); this.status = status }
}

async function once<T>(url: string, signal: AbortSignal, timeout: number): Promise<T> {
  const own = new AbortController(), stop = () => own.abort(), timer = setTimeout(stop, timeout)
  signal.addEventListener('abort', stop)
  try {
    const res = await fetch(url, { signal: own.signal })
    if (!res.ok) throw new HttpError(res.status)
    return await res.json() // inside the time limit too: a body can hang as well
  } finally { clearTimeout(timer); signal.removeEventListener('abort', stop) }
}
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((done) => {
  const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); done() }, timer = setTimeout(end, ms)
  signal.addEventListener('abort', end)
})

const refused = (e: unknown) => e instanceof HttpError && (e.status === 401 || e.status === 403)
// Reads JSON, trying again after a failure; rejects when every try failed or `signal` is aborted. 401 and 403 are answers, not hiccups: they are not retried.
export async function loadJson<T>(url: string, signal: AbortSignal, { timeout, waits } = LIMITS): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await once<T>(url, signal, timeout) } catch (e) {
      if (signal.aborted || i >= waits.length || refused(e)) throw e
      await pause(waits[i], signal)
      if (signal.aborted) throw e
    }
  }
}

// Reads what the page shows in parts; those of Settings are read again together (settings/refresh.ts).
export interface Part { again: () => Promise<Outcome>; at: number } // `at`: when the server last answered
export type Outcome = 'answered' | 'failed' | 'passed' // passed: another request took its place
export const parts = new Set<Part>()
const MOST = 3 // requests for the same thing at once, when somebody asks again and again on a slow line

// The JSON at `url`, loaded on mount and again with `load`. Data already shown stays while a reload runs or fails.
// load('beside') lets a request that is under way go on: on a slow line it may be the one that gets through. An older answer never replaces a newer one.
// `slow`: nothing has come for a while. `part`: it belongs to Settings.
export function useLoad<T>(url: string, part = false) {
  const [data, setData] = useState<T | null>(null)
  const [problem, setProblem] = useState<'failed' | 'denied' | null>(null)
  const [slow, setSlow] = useState(false)
  const mounted = useRef(false), running = useRef(new Map<number, AbortController>()), count = useRef(0), late = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const own = useRef<Part>({ again: async () => 'failed', at: 0 })
  const load = useCallback(async (how?: unknown): Promise<Outcome> => {
    if (!mounted.current) return 'passed'
    const all = running.current, beside = how === 'beside', n = ++count.current
    const drop = (upTo: number) => all.forEach((c, k) => { if (k < upTo) { c.abort(); all.delete(k) } })
    drop(!beside ? n : all.size >= MOST ? Math.min(...all.keys()) + 1 : 0)
    setSlow(false); clearTimeout(late.current)
    late.current = setTimeout(() => setSlow(true), SLOW_MS)
    const stop = new AbortController(), { signal } = stop
    all.set(n, stop)
    const over = () => { all.delete(n); if (!all.size) { clearTimeout(late.current); setSlow(false) } }
    if (!beside || !own.current.at) setProblem(null)
    try {
      const next = await loadJson<T>(url, signal)
      if (signal.aborted) return 'passed'
      drop(n); over()
      own.current.at = Date.now()
      setProblem(null); setData(next)
      return 'answered'
    } catch (e) {
      if (signal.aborted) return 'passed'
      over()
      const no = refused(e)
      if (!all.size && (no || !beside || !own.current.at)) setProblem(no ? 'denied' : 'failed') // what is on the screen stays, and Settings says how old it is
      return no ? 'answered' : 'failed'
    }
  }, [url])
  useEffect(() => {
    const { current: all } = running, { current: me } = own
    mounted.current = true
    me.again = () => load('beside')
    if (part) parts.add(me)
    void load()
    return () => { mounted.current = false; parts.delete(me); clearTimeout(late.current); all.forEach((c) => c.abort()); all.clear() }
  }, [load, part])
  return { data, problem, slow, load }
}
