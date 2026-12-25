import { useEffect, useState } from 'react'

export function ago(ts: number, now = Date.now()): string {
  if (!ts) return 'never' // 0 = not checked yet
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 172_800) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86_400)} days ago`
}

// The exact time in few letters: the date only when it is another day, the year only when it is another year.
export function clock(ts: number, now = Date.now()): string {
  const d = new Date(ts), n = new Date(now), time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === n.toDateString()) return time
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' })}, ${time}`
}

// How long something has gone on: the two largest units.
export function lasted(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000)), h = Math.floor(m / 60), d = Math.floor(h / 24)
  return d ? `${d} d ${h % 24} h` : h ? `${h} h ${m % 60} min` : m ? `${m} min` : 'less than a minute'
}

export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(Date.now()) } // no re-render in the background; catch up on return
    const t = setInterval(tick, ms)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick) }
  }, [ms])
  return now
}
