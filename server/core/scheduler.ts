import type { Db, NodeStatus, Snapshot } from './db'
import { log } from './log'
import type { CheckDef, CheckNode, CheckResult, Status } from './sdk'

const UNITS: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }
export function parseEvery(v: string): number {
  const m = /^(\d+)([smhd])$/.exec(v)
  if (!m || !Number(m[1])) throw new Error(`bad interval "${v}" (use 30s, 5m, 1h or 1d)`)
  return Number(m[1]) * UNITS[m[2]]
}

// Worst first: a node shows the most urgent of its checks.
export const WORST: Status[] = ['down', 'degraded', 'working', 'unknown', 'paused', 'ok']
const worst = (s: Iterable<string>) => [...s].sort((a, b) => WORST.indexOf(a as Status) - WORST.indexOf(b as Status))[0]

// A node's status and when it began, from the latest results of the checks that count. `known` is the previous answer: it stands while
// the status and the checks are the same. Otherwise changes are undone, newest first, until the status was a different one.
export function nodeStatus(db: Db, node: string, own: Snapshot[], known?: NodeStatus): NodeStatus | undefined {
  if (!own.length) return
  const status = worst(own.map((s) => s.status)), ids = own.map((s) => s.check_id).sort(), checks = JSON.stringify(ids)
  if (known?.status === status && known.checks === checks) return known
  const by = new Map(own.map((s) => [s.check_id, s.status]))
  let since = Math.min(...own.map((s) => s.at))
  for (const c of db.statusChanges(node)) {
    if (!ids.includes(c.check_id)) continue
    since = c.at
    if (c.prev === null) by.delete(c.check_id)
    else by.set(c.check_id, c.prev)
    if (worst(by.values()) !== status) break
  }
  return { status, since, checks }
}

export interface Timers { set(f: () => void, ms: number): () => void }
export const realTimers: Timers = { set: (f, ms) => { const t = setTimeout(f, ms); t.unref(); return () => clearTimeout(t) } }
export interface SchedulerOptions { db: Db; emit: (type: string, data: unknown) => void; tell?: (type: string, data: unknown) => void; limit?: number; redact?: (s: string) => string; now?: () => number; mono?: () => number; random?: () => number; timers?: Timers }

// A check bound to one node; `cfg` is the config entry it came from, so an unchanged entry keeps its instance.
export interface Planned { node: CheckNode; check: CheckDef; cfg: string }
interface Inst { key: string; check: CheckDef; node: CheckNode; cfg: string; every: number; fails: number; cancel?: () => void; queued: boolean; running?: boolean; extra?: boolean; asked?: boolean; due: number }

// One timer per (check, node). First run lands anywhere in the first interval (within 5 s for a check with no stored result), later ones every ±10 %; a `down` result backs off 2^n up to 4x.
export function createScheduler({ db, emit, tell = () => {}, limit = 4, redact = (s) => s, mono = () => performance.now(), random = Math.random, timers = realTimers }: SchedulerOptions) {
  const insts = new Map<string, Inst>(), queue: Inst[] = [], status = new Map<string, Status>() // status: instance key -> last result
  const busy = new Set<string>(), line = ({ id, serial }: CheckDef) => serial === true ? id : serial // the `serial` lines in which a check is running
  let active = 0, stopped = false, started = mono() // when a check last began, by a clock that nobody sets
  for (const s of db.snapshots()) status.set(`${s.check_id}@${s.node}`, s.status as Status)
  const known = new Map<string, NodeStatus>(), announced = db.announced() // stored, so a restart does not announce an unchanged status again
  const owed = new Set<string>() // nodes whose announced status could not be stored
  const note = (node: string) => { if (db.attempt(() => db.setAnnounced(node, announced.get(node)))) owed.delete(node); else owed.add(node) }

  // Announces a node whose status is no longer the one last announced: after a result, and after the config changed which checks count.
  function settle(node: string) {
    const own = db.nodeSnapshots(node).filter((s) => insts.has(`${s.check_id}@${node}`)), now = nodeStatus(db, node, own, known.get(node)), from = announced.get(node)
    if (now) known.set(node, now)
    else known.delete(node)
    if (now?.status === from) return owed.has(node) ? note(node) : undefined
    emit('node.status', { node, status: now?.status ?? 'unknown', from, since: now?.since, check: own.find((s) => s.status === now?.status)?.check_id })
    if (now) announced.set(node, now.status)
    else announced.delete(node)
    note(node)
  }

  const arm = (i: Inst, ms: number) => { i.due = mono() + ms; i.cancel?.(); i.cancel = timers.set(() => { i.cancel = undefined; enqueue(i) }, ms) }
  const next = (i: Inst) => i.fails ? Math.min(i.every * 2 ** i.fails, 4 * i.every) : i.every * (1 + (random() * 2 - 1) * 0.1)

  function enqueue(i: Inst) {
    if (stopped || i.queued) return
    i.queued = true
    queue.push(i)
    pump()
  }
  function pump() {
    while (active < limit) {
      const at = queue.findIndex((i) => !busy.has(line(i.check) || '')) // who waits for a busy line lets the others pass
      if (at < 0) return
      const [i] = queue.splice(at, 1), own = line(i.check)
      active++
      i.running = true; started = mono()
      if (own) busy.add(own)
      void run(i).finally(() => { i.running = false; active--; if (own) busy.delete(own); pump() })
    }
  }
  async function run(i: Inst) {
    let res: CheckResult | undefined
    try { res = await i.check.run(i.node, { asked: !!i.asked }) } catch (e) {
      // Our own database, not what the check looks at: it says nothing about the node.
      if ((e as { code?: string }).code === 'ERR_SQLITE_ERROR') db.attempt(() => { throw e })
      else res = { status: 'down', detail: (e as Error).message }
    }
    i.queued = i.asked = false
    if (stopped || insts.get(i.key) !== i) return
    let wait = next(i)
    try { if (res) wait = take(i, res) } catch (e) { log.error(`[scheduler] ${i.key}: ${(e as Error).message}`) } // whatever went wrong, it runs again
    arm(i, wait)
  }
  // Stores and announces a result. Gives how long until the next run.
  function take(i: Inst, res: CheckResult): number {
    const wait = res.soon ? Math.min(Math.max(res.soon, 1000), next(i)) : next(i)
    res.detail = res.detail && redact(res.detail)
    if (res.same && db.nodeSnapshots(i.node.id).some((s) => s.check_id === i.check.id && s.status === res.status && s.detail === (res.detail ?? null))) {
      db.touchSnapshot(i.node.id, i.check.id)
      tell('check.same', { node: i.node.id, check: i.check.id })
      return wait
    }
    i.fails = res.status !== 'down' ? 0 : i.extra ? i.fails : i.fails + 1
    i.extra = false
    db.saveSnapshot(i.node.id, i.check.id, res.status, res.detail, res.ms)
    status.set(i.key, res.status)
    emit('check.result', { node: i.node.id, check: i.check.id, status: res.status, detail: res.detail, ms: res.ms })
    settle(i.node.id)
    return res.soon ? wait : next(i)
  }

  return {
    // Replaces the set of running checks; an instance whose check, interval and config are unchanged keeps its timer and backoff state.
    set(nodes: CheckNode[], checks: CheckDef[], configured: Planned[] = []) {
      const keep = new Map<string, Inst>()
      const all = [...checks.flatMap((check) => nodes.filter((n) => (!check.nodeTypes || check.nodeTypes.includes(n.type)) && (!check.when || check.when(n))).map((node) => ({ node, check, cfg: '' }))), ...configured]
      for (const { node: n, check: c, cfg } of all) {
        const key = `${c.id}@${n.id}`, old = insts.get(key), every = parseEvery(c.every)
        if (old && old.every === every && old.cfg === cfg) { old.check = c; old.node = n; keep.set(key, old); continue }
        const i: Inst = { key, check: c, node: n, cfg, every, fails: 0, queued: false, due: 0 }
        keep.set(key, i)
        arm(i, random() * (status.has(key) ? every : Math.min(every, 5000))) // never run: within 5 s, so a fresh map isn't grey for a whole interval
      }
      for (const [k, i] of insts) if (keep.get(k) !== i) { i.cancel?.(); status.delete(k) }
      insts.clear()
      keep.forEach((v, k) => insts.set(k, v))
      queue.splice(0, queue.length, ...queue.filter((i) => insts.get(i.key) === i)) // what no longer runs does not run once more
      nodes.forEach((n) => settle(n.id))
    },
    // Runs the matching checks now, backoff or not, still through the concurrency limit. Returns how many were queued.
    refresh(node?: string) {
      const hit = [...insts.values()].filter((i) => !node || i.node.id === node)
      hit.forEach((i) => { i.asked = true; if (!i.queued) i.due = mono(); i.cancel?.(); i.cancel = undefined; enqueue(i) })
      return hit.length
    },
    // Runs one check (`check@node`) ahead of its timer, to confirm what it said. Another failure then does not lengthen its backoff.
    recheck(key: string) {
      const i = insts.get(key)
      if (!i || i.queued) return
      i.extra = true; i.due = mono()
      i.cancel?.(); i.cancel = undefined
      enqueue(i)
    },
    // Keys (`check@node`) of the checks the current config runs.
    active: () => new Set(insts.keys()),
    // What is due and still waits now. late: for how long at most. idle: for how long no check at all has begun meanwhile.
    // slow: the longest wait for a `serial` line that is busy, and a check of it. That is the pace of the service it asks: it holds up no other check.
    behind() {
      const t = mono()
      let late = 0, slow: { check: string; ms: number } | null = null
      for (const i of insts.values()) {
        const ms = i.running ? 0 : t - i.due
        if (ms <= 0) continue
        if (!busy.has(line(i.check) || '')) late = Math.max(late, ms)
        else if (!slow || ms > slow.ms) slow = { check: i.check.id, ms }
      }
      return { late, idle: Math.min(late, t - started), slow }
    },
    known: (node: string) => known.get(node),
    stop() { stopped = true; insts.forEach((i) => i.cancel?.()); queue.length = 0 },
  }
}
export type Scheduler = ReturnType<typeof createScheduler>
