import { useSyncExternalStore } from 'react'
import { edges, nodeById, nodes } from '../mock/data'
import type { EngineState, Link, NodeState } from '../mock/types'

export const still = typeof location !== 'undefined' && new URLSearchParams(location.search).has('still') // screenshots: snapshot only, no events
export interface Snapshot { lastEventId: number; demo: boolean; nodes: Record<string, Omit<NodeState, 'lastChecked' | 'since'> & { lastChecked: number | null; since: number | null }> }
interface Reading { snap: Snapshot | null; link: Link; at: number } // `at`: when the server gave this answer

// Every status comes from the server: /api/status once, then the SSE events. The demo overlay (`working`) is the only thing the client adds.
class Live {
  private state: EngineState = { link: 'live', seen: 0, nodes: {}, edges: {}, flows: {}, demo: false, updatedAt: Date.now() }
  private server: Record<string, NodeState> = {}
  private working = new Set<string>()
  private lastId = 0
  private early: [string, Parameters<Live['apply']>[1], number][] | null = [] // events that beat the first snapshot; replayed by id
  private loads = 0
  private syncing: Promise<boolean> | null = null
  private subs = new Set<() => void>()
  say?: (m: string) => void // the toast; set by the fun view (shortcut: the plain view shows none, when it gets a toast)

  getState = () => this.state
  subscribe = (fn: () => void) => (this.subs.add(fn), () => void this.subs.delete(fn))

  // Nodes the server does not know (config changed before the reload) render as unknown.
  load(snap: Snapshot | null, link: Link = 'live', at = Date.now()) {
    const now = Date.now()
    this.loads++
    this.lastId = snap?.lastEventId ?? 0
    this.server = Object.fromEntries(nodes.map((n) => {
      const s = snap?.nodes[n.id]
      return [n.id, s ? { ...s, lastChecked: s.lastChecked ?? 0, since: s.since ?? now } : { status: 'unknown', lastChecked: 0, since: now, responseMs: null, history: [], checks: [] }]
    }))
    const early = this.early
    this.early = null
    this.set({ link, seen: snap ? at : this.state.seen, demo: link === 'live' && !!snap?.demo, edges: Object.fromEntries(edges.map((e) => [e.id, this.state.edges[e.id] ?? { lastResult: 'ok' as const }])) })
    early?.forEach((x) => this.apply(...x))
  }
  // The service worker answers with the saved statuses when the server does not, and says when they were saved; `fresh` takes only the server's word.
  snapshot = async (fresh = false): Promise<Reading> => {
    try {
      const r = await fetch('/api/status', fresh ? { cache: 'no-store', signal: AbortSignal.timeout(10_000) } : undefined)
      if (!r.ok) return { snap: null, link: r.status === 401 || r.status === 403 ? 'signedout' : 'offline', at: 0 }
      const saved = Number(r.headers.get('X-Saved-At'))
      return { snap: await r.json(), link: saved ? 'offline' : 'live', at: saved || Date.now() }
    } catch { return { snap: null, link: 'offline', at: 0 } }
  }
  // Asks the server again and settles whether the statuses are current. When it does not answer, they stay as they were, marked as old.
  resync = (): Promise<boolean> => (this.syncing ??= (async () => {
    const loaded = !this.early, loads = this.loads
    if (loaded) this.early = [] // events that come meanwhile are applied on top of the new snapshot
    const { snap, link, at } = await this.snapshot(true)
    if (loaded && snap && loads === this.loads) this.load(snap, link, at)
    else {
      const early = loaded ? this.early : null
      if (loaded) this.early = null
      this.set(snap ? { link, seen: at } : { link, demo: false })
      early?.forEach((x) => this.apply(...x))
    }
    return link === 'live'
  })().finally(() => { this.syncing = null }))

  apply(type: string, e: { node: string; status: NodeState['status']; ms?: number; check?: string; detail?: string }, id: number) {
    if (this.early) return void this.early.push([type, e, id])
    const cur = this.server[e.node]
    if (still || !cur || id <= this.lastId) return
    if (id > this.lastId) this.lastId = id
    const now = Date.now()
    let next: NodeState
    if (type === 'node.status') next = { ...cur, status: e.status, since: now }
    else if (type === 'check.result') {
      const ok = e.status === 'ok', hist = ok && e.ms == null ? cur.history : [...cur.history, ok ? e.ms! : 0].slice(-48) // an ok result without a time adds no point
      const c = { id: e.check ?? '', status: e.status, detail: e.detail ?? null, at: now, ms: e.ms ?? null }
      next = { ...cur, lastChecked: now, responseMs: ok ? e.ms ?? cur.responseMs : null, history: hist, checks: cur.checks.some((x) => x.id === c.id) ? cur.checks.map((x) => (x.id === c.id ? c : x)) : [...cur.checks, c] }
    } else return
    this.server = { ...this.server, [e.node]: next }
    this.set({ seen: now })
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
  set(patch: Partial<EngineState>) {
    const nodes = this.working.size ? Object.fromEntries(Object.entries(this.server).map(([id, n]) => [id, this.working.has(id) ? { ...n, status: 'working' as const } : n])) : this.server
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
