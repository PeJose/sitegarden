import { useCallback, useEffect, useRef, useState } from 'react'

export const LIMITS = { timeout: 10_000, waits: [1000, 3000] } // a request may hang for `timeout`; a failed one is sent again after each wait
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

// Reads JSON, trying again after a failure; rejects when every try failed or `signal` is aborted. 403 is an answer, not a hiccup: it is not retried.
export async function loadJson<T>(url: string, signal: AbortSignal, { timeout, waits } = LIMITS): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await once<T>(url, signal, timeout) } catch (e) {
      if (signal.aborted || i >= waits.length || (e instanceof HttpError && e.status === 403)) throw e
      await pause(waits[i], signal)
      if (signal.aborted) throw e
    }
  }
}

// The JSON at `url`, loaded on mount and again with `load`. Data already shown stays while a reload runs or fails.
export function useLoad<T>(url: string) {
  const [data, setData] = useState<T | null>(null)
  const [problem, setProblem] = useState<'failed' | 'denied' | null>(null)
  const mounted = useRef(false), running = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    if (!mounted.current) return
    running.current?.abort()
    const { signal } = (running.current = new AbortController())
    setProblem(null)
    try {
      const next = await loadJson<T>(url, signal)
      if (!signal.aborted) setData(next)
    } catch (e) {
      if (!signal.aborted) setProblem(e instanceof HttpError && e.status === 403 ? 'denied' : 'failed')
    }
  }, [url])
  useEffect(() => {
    mounted.current = true
    void load()
    return () => { mounted.current = false; running.current?.abort() }
  }, [load])
  return { data, problem, load }
}
