import { useSyncExternalStore } from 'react'
import { edges, nodeById, nodes } from '../mock/data'
import type { Deploy, EngineState, Link, NodeState, Words } from '../mock/types'

export const still = typeof location !== 'undefined' && new URLSearchParams(location.search).has('still') // screenshots: snapshot only, no events
export interface Snapshot { lastEventId: number; demo: boolean; readOnly?: boolean; flows?: Deploy[]; words?: Words; nodes: Record<string, Omit<NodeState, 'lastChecked' | 'since'> & { lastChecked: number | null; since: number | null }> }
export interface Reading { snap: Snapshot | null; link: Link; at: number; from: number } // `at`: when the server gave this answer; `from`: how many events had arrived when it was asked

// Every status comes from the server: /api/status once, then the SSE events. The demo overlay (`working`) is the only thing the client adds.
class Live {
  private state: EngineState = { link: 'live', seen: 0, nodes: {}, edges: {}, flows: {}, deploys: [], readOnly: false, demo: false, words: {}, updatedAt: Date.now() }
  private server: Record<string, NodeState> = {}
  private working = new Set<string>()
  private lastId = 0
  private recent: Parameters<Live['apply']>[] = [] // the newest events, for a snapshot that was on its way when they came
  private count = 0 // events so far, the last of them in `recent`
  private base = 0 // the event id of the loaded snapshot
  private loads = 0
  private syncing: Promise<boolean> | null = null
  private subs = new Set<() => void>()
  say?: (m: string) => void // the toast; set by the fun view (shortcut: the plain view shows none, when it gets a toast)

  getState = () => this.state
  subscribe = (fn: () => void) => (this.subs.add(fn), () => void this.subs.delete(fn))

  // Nodes the server does not know (config changed before the reload) render as unknown.
  // With no snapshot the statuses stay as they were. Events that came while the snapshot was asked for are applied on top; it skips those it already has.
  load({ snap, link, at, from }: Reading) {
    const now = Date.now()
    this.loads++
    if (snap) this.lastId = this.base = snap.lastEventId
    this.server = Object.fromEntries(nodes.map((n) => {
      const s = snap?.nodes[n.id]
      if (!snap && this.server[n.id]) return [n.id, this.server[n.id]]
      return [n.id, s ? { ...s, lastChecked: s.lastChecked ?? 0, since: s.since ?? now } : { status: 'unknown', lastChecked: 0, since: now, responseMs: null, history: [], checks: [] }]
    }))
    this.set({ link, words: snap?.words ?? this.state.words, readOnly: snap ? !!snap.readOnly : this.state.readOnly, deploys: snap ? snap.flows ?? [] : this.state.deploys, seen: snap ? at : this.state.seen, demo: link === 'live' && !!snap?.demo, edges: Object.fromEntries(edges.map((e) => [e.id, this.state.edges[e.id] ?? { lastResult: 'ok' as const }])) })
    if (snap && from < this.count) this.recent.slice(from - this.count).forEach((x) => this.update(...x))
  }
  // The service worker answers with the saved statuses when the server does not, and says when they were saved; `fresh` takes only the server's word.
  snapshot = async (fresh = false): Promise<Reading> => {
    const from = this.count
    try {
      const r = await fetch('/api/status', { cache: fresh ? 'no-store' : 'default', signal: AbortSignal.timeout(fresh ? 10_000 : 30_000) })
      if (!r.ok) return { snap: null, link: r.status === 401 || r.status === 403 ? 'signedout' : 'offline', at: 0, from }
      const saved = Number(r.headers.get('X-Saved-At'))
      return { snap: await r.json(), link: saved ? 'offline' : 'live', at: saved || Date.now(), from }
    } catch { return { snap: null, link: 'offline', at: 0, from } }
  }
  // Asks the server again and settles whether the statuses are current: 'live' only ever comes with the nodes of the same answer. Without an answer they stay as they were, marked as old.
  resync = (): Promise<boolean> => (this.syncing ??= (async () => {
    const loads = this.loads, r = await this.snapshot(true)
    if (!this.loads) this.set({ link: r.link }) // no map yet, so no statuses either
    else if (!r.snap) this.set({ link: r.link, demo: false })
    else if (loads === this.loads || this.state.link !== 'live' || this.base < r.snap.lastEventId) this.load(r) // else a new map brought a newer answer meanwhile
    return r.link === 'live'
  })().finally(() => { this.syncing = null }))

  // The same result again: only its time is new. Not an event of the history, so it has no id.
  same({ node, check }: { node: string; check: string }) {
    const cur = this.server[node], now = Date.now()
    if (still || !cur) return
    this.server = { ...this.server, [node]: { ...cur, lastChecked: now, checks: cur.checks.map((c) => (c.id === check ? { ...c, at: now } : c)) } }
    this.set(this.state.link === 'live' ? { seen: now } : {})
  }
  apply(type: string, e: { id?: string; to?: string | null; edgeId?: string | null; t0?: number; node: string; status?: NodeState['status']; ms?: number; check?: string; detail?: string; since?: number }, id: number) {
    this.count++
    this.recent.push([type, e, id])
    if (this.recent.length > 1000) this.recent.splice(0, 500)
    this.update(type, e, id)
  }
  private update(...[type, e, id]: Parameters<Live['apply']>) {
    const cur = this.server[e.node]
    if (still || id <= this.lastId) return
    if (type === 'flow.started' || type === 'flow.finished') {
      this.lastId = id
      const rest = this.state.deploys.filter((d) => d.id !== e.id)
      return this.set({ deploys: type === 'flow.finished' ? rest : [...rest, { id: e.id!, node: e.node, to: e.to ?? null, edgeId: e.edgeId ?? null, t0: e.t0 ?? Date.now() }] })
    }
    if (!cur || !e.status) return
    if (id > this.lastId) this.lastId = id
    const now = Date.now()
    let next: NodeState
    if (type === 'node.status') next = { ...cur, status: e.status, since: e.since ?? now }
    else if (type === 'check.result') {
      const ok = e.status === 'ok', timed = !(e.check && this.state.words[e.check]), hist = !timed || (ok && e.ms == null) ? cur.history : [...cur.history, ok ? e.ms! : 0].slice(-48) // an ok result without a time adds no point, nor does a check that measures none
      const c = { id: e.check ?? '', status: e.status, detail: e.detail ?? null, at: now, ms: e.ms ?? null }
      next = { ...cur, lastChecked: now, responseMs: ok || !timed ? e.ms ?? cur.responseMs : null, history: hist, checks: cur.checks.some((x) => x.id === c.id) ? cur.checks.map((x) => (x.id === c.id ? c : x)) : [...cur.checks, c] }
    } else return
    this.server = { ...this.server, [e.node]: next }
    this.set(this.state.link === 'live' ? { seen: now } : {}) // one event does not make the rest current
  }

  // Results arrive over SSE; no optimistic change. `queued` 0 means no check matched.
  private async refresh(node?: string) {
    try {
      const r = await fetch('/api/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(node ? { node } : {}) })
      const { queued } = await r.json()
      if (queued === 0) this.say?.(node ? `No checks on ${nodeById(node)?.name ?? node}` : 'Nothing to check')
    } catch { this.say?.('Could not reach the server') }
  }
  check = (id: string) => this.refresh(id)
  checkAll = () => this.refresh()

  // For the demo flows: they write flows, edge results and the working overlay, never the server's fields.
  // A real deploy shows on both its ends, but never over a problem.
  set(patch: Partial<EngineState>) {
    const deploys = patch.deploys ?? this.state.deploys, busy = new Map(deploys.flatMap((d) => [d.node, d.to].map((id) => [id, d.t0] as const)))
    const nodes = this.working.size || busy.size ? Object.fromEntries(Object.entries(this.server).map(([id, n]) => [id, this.working.has(id) ? { ...n, status: 'working' as const } : busy.has(id) && !['down', 'degraded', 'working'].includes(n.status) ? { ...n, status: 'working' as const, since: busy.get(id)! } : n])) : this.server
    this.state = { ...this.state, ...patch, nodes, updatedAt: Date.now() }
    this.subs.forEach((s) => s())
  }
  setWorking(ids: string[], on: boolean) {
    ids.forEach((i) => (on ? this.working.add(i) : this.working.delete(i)))
    this.set({})
  }
  serverStatus = (id: string) => this.server[id]?.status
}

export const live = new Live()

export function useEngine<T>(select: (s: EngineState) => T): T {
  return useSyncExternalStore(live.subscribe, () => select(live.getState()))
}
