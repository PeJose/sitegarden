import type { Db } from './db'

export type FlowResult = 'ok' | 'failed' | 'cancelled' | 'unknown'
export interface FlowStart { id: string; kind: 'deploy'; node: string; check: string; t0: number }
// Something on its way from a node, along each of its `deploy` edges; with no edge it is only at the node.
export interface Flow { id: string; kind: 'deploy'; node: string; to: string | null; edgeId: string | null; t0: number }
type Kept = Flow & { of: string; check: string }
// Something that happens in a moment, such as a webhook: one flash along the edges of that type which leave `node` (only the one to `to`, when it is given).
export interface Pulse { kind: 'webhook'; node: string; to?: string }
const PULSE_MS = 1000 // an edge flashes at most this often, however many arrive
interface Deps { db: Db; emit: (type: string, data: unknown) => void; tell?: (type: string, data: unknown) => void; edges: () => { from: string; to: string; type: string }[]; now?: () => number; ended?: (f: Flow, result: FlowResult) => void; followed?: (check: string) => boolean }

// Emits `flow.started` {id, kind, edgeId, node, to, t0} and `flow.finished` {id, kind, edgeId, node, to, t1, result}, each once. What is on its way is stored, so a restart goes on with it.
export function createFlows({ db, emit, tell = () => {}, edges, now = Date.now, ended = () => {}, followed = () => true }: Deps) {
  const kv = db.kv('_flows')
  let on = (kv.get('active') ?? []) as Kept[]
  const save = (next: Kept[]) => { on = next; kv.set('active', next) }
  const flashed = new Map<string, number>()
  const plain = ({ of: _of, check: _check, ...f }: Kept): Flow => f
  function finish(which: (f: Kept) => boolean, result: FlowResult, t1 = now()) {
    const over = on.filter(which)
    if (!over.length) return
    save(on.filter((f) => !which(f)))
    for (const f of over) { const { t0: _t0, ...rest } = plain(f); emit('flow.finished', { ...rest, t1, result }); ended(plain(f), result) }
  }
  return {
    start({ id, kind, node, check, t0 }: FlowStart) {
      if (on.some((f) => f.of === id && f.node === node) || !followed(`${check}@${node}`)) return // the second: the config changed while the check ran
      const to = [...new Set(edges().filter((e) => e.type === kind && e.from === node).map((e) => e.to))]
      const add = (to.length ? to : [null]).map((x, i): Kept => ({ id: i ? `${id}:${i}` : id, of: id, kind, node, check, to: x, edgeId: x && `${node}>${x}`, t0: Math.min(t0 || now(), now()) }))
      save([...on, ...add])
      add.forEach((f) => emit('flow.started', plain(f)))
    },
    finish: (id: string, node: string, result: FlowResult, t1?: number) => finish((f) => f.of === id && f.node === node, result, t1),
    // `flow.pulse` {kind, node, to, edgeId}, for the pages that are open now: not stored, so nobody sees it later.
    pulse({ kind, node, to }: Pulse) {
      const t = now()
      for (const [k, at] of flashed) if (Math.abs(t - at) >= PULSE_MS) flashed.delete(k)
      for (const x of new Set(edges().filter((e) => e.type === kind && e.from === node && (!to || e.to === to)).map((e) => e.to))) {
        const edgeId = `${node}>${x}`, key = `${kind} ${edgeId}`
        if (flashed.has(key)) continue
        flashed.set(key, t)
        tell('flow.pulse', { kind, node, to: x, edgeId })
      }
    },
    open: (node: string) => [...new Set(on.filter((f) => f.node === node).map((f) => f.of))],
    // After the config changed: what nobody follows any more is over. Gives the checks that have something on its way, to look whether it is still theirs.
    keep(checks: Set<string>) {
      finish((f) => !checks.has(`${f.check}@${f.node}`), 'unknown')
      return new Set(on.map((f) => `${f.check}@${f.node}`))
    },
    active: () => on.map(plain),
    // Whether something is on its way to the node, which may be why it does not answer.
    arriving: (node: string) => on.some((f) => f.to === node),
  }
}
export type Flows = ReturnType<typeof createFlows>
