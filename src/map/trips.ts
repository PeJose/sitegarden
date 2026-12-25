import type { Deploy, FlowResult } from '../mock/types'

// Which deploys are drawn. The list of deploys is the truth: what is in it is on its way, whenever the page came, and what has left it is over, also when nobody said how.
export function createTrips(draw: { begin: (d: Deploy) => void; end: (id: string, result: FlowResult) => void }) {
  const on = new Set<string>(), results = new Map<string, FlowResult>()
  return {
    result(id: string, r: FlowResult) { if (on.has(id)) results.set(id, r) },
    // current: false while the server cannot be asked. Nobody knows then whether they still go, so none is shown until it answers.
    sync(deploys: Deploy[], current: boolean) {
      const now = new Set(current ? deploys.map((d) => d.id) : [])
      for (const id of [...on]) if (!now.has(id)) { on.delete(id); draw.end(id, results.get(id) ?? 'unknown') }
      results.clear()
      if (current) for (const d of deploys) if (!on.has(d.id)) { on.add(d.id); draw.begin(d) }
    },
    clear() { on.clear(); results.clear() },
  }
}

export interface Clock { now: () => number; set: (f: () => void, ms: number) => () => void }
export const realClock: Clock = { now: () => Date.now(), set: (f, ms) => { const t = setTimeout(f, ms); return () => clearTimeout(t) } }
export const WAVE = 8, GAP_MS = 20_000, GATHER_MS = 500

// Checks that ran are shown in waves: whatever comes within GATHER_MS flies together, at most WAVE of them (the newest), and then nothing for GAP_MS.
// So the map rests most of the time however many nodes it has and however often they are checked. A check somebody asked for flies at once.
// `fly` shows as many of the nodes as it likes and says how long that takes, 0 for not at all.
export function createPings(fly: (nodes: string[]) => number, clock: Clock = realClock) {
  const flew = new Map<string, number>() // checks that were asked for
  let waiting: string[] = [], free = 0, cancel: (() => void) | null = null
  return {
    hear(node: string, asked: boolean) {
      waiting = waiting.filter((n) => n !== node)
      if (asked) { flew.set(node, clock.now()); fly([node]); return }
      if (clock.now() - (flew.get(node) ?? -Infinity) < GAP_MS) return // the node's other checks, which the same press ran
      flew.delete(node)
      waiting = [node, ...waiting].slice(0, 50)
      cancel ??= clock.set(() => {
        const nodes = waiting, ms = fly(nodes)
        waiting = []; cancel = null
        if (ms) free = clock.now() + ms + GAP_MS
      }, Math.max(GATHER_MS, free - clock.now()))
    },
    clear() { cancel?.(); cancel = null; waiting = []; flew.clear() },
  }
}
