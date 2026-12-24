// Virtual time for tests: timers fire in order as `advance` moves the clock, with a tick between them so awaited work settles.
export function clock(t = 0) {
  let seq = 0
  let q: { at: number; seq: number; f: () => void }[] = []
  const tick = () => new Promise((r) => setImmediate(r))
  return {
    now: () => t,
    timers: { set(f: () => void, ms: number) { const e = { at: t + ms, seq: seq++, f }; q.push(e); return () => { q = q.filter((x) => x !== e) } } },
    async advance(ms: number) {
      const end = t + ms
      for (;;) {
        const e = q.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.seq - b.seq)[0]
        if (!e) break
        q = q.filter((x) => x !== e); t = e.at; e.f(); await tick()
      }
      t = end; await tick()
    },
  }
}
