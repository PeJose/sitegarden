import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Db } from './core/db'
import { log } from './core/log'
import type { Message } from './push'

// What keeps sitegarden itself from doing its job. Looked at once a minute; nothing here reads a table or asks the network.
const MINUTE = 60_000, DAY = 24 * 60 * MINUTE, MB = 1024 * 1024, GB = 1024 * MB
export const EVERY = MINUTE
const LATE = 2 * MINUTE // checks run every 1 to 5 minutes: later than this, a status is older than it says it can be
const STOPPED = 10 * MINUTE // two rounds of the default interval missed: the map does not show what is going on any more
const SLOW = 10 * MINUTE // checks that wait for one slow service: nothing else is late, and such a service has its own pace
const PRUNE = 3 * DAY // it runs every day
const SOURCE = 10 * MINUTE // a short break in the connection is nobody's business
const LOW_MEMORY = 64 * MB // below this the system soon stops a process to get some back; for 5 minutes, as drawing a new map needs much for a short time

// Not enough room for an update (an image and a backup) under 1 GB; under 200 MB the database and the backup of the next one are at risk. Less on a small disk.
const lowDisk = (total: number) => Math.min(GB, total / 10), fullDisk = (total: number) => Math.min(200 * MB, total / 50)

export interface Problem { id: string; text: string; since: number }
export interface Sample {
  late: number // how long a check has been waiting for its turn, now
  idle: number // for how long none at all has begun meanwhile
  slow: { name: string; ms: number } | null // the same for checks that wait for each other because they ask one service
  map: boolean // whether there is a config to work with
  disk: { free: number; total: number } | null
  memory: { free: number | null; total: number | null; used: number } // null: not known, see `machine`
  pruned: number | null
  plugins: string[] // the ones that did not load
  sources: { name: string; text: string }[]
  undelivered: boolean // the last notification to some device
}
const mins = (ms: number) => `${Math.round(ms / MINUTE)} min`
const size = (b: number) => b >= GB ? `${(b / GB).toFixed(1)} GB` : `${Math.round(b / MB)} MB`

// The rules, apart from how the numbers are got. `after`: how long it must last before it is shown.
export function judge(s: Sample, now: number, startedAt: number): { id: string; text: string; after: number }[] {
  const out: { id: string; text: string; after: number }[] = [], say = (id: string, text: string, after = 0) => out.push({ id, text, after })
  // `after` 1: two looks in a row. After the machine was paused everything is late for a moment.
  if (!s.map && now - startedAt >= STOPPED) say('checks', 'No check runs: the config or a plugin could not be loaded. The server log says why.', 1)
  else if (s.idle >= STOPPED) say('checks', `The checks do not run: none has begun for ${mins(s.idle)}. What the map shows is old.`, 1)
  else if (s.late >= LATE) say('late', `The checks are late, by up to ${mins(s.late)}. The server has more to do than it can.`, MINUTE)
  if (s.slow && s.slow.ms >= SLOW) say(`slow:${s.slow.name}`, `What comes from ${s.slow.name} is up to ${mins(s.slow.ms)} late: it answers slowly, or there is much to ask. The other checks are on time.`, MINUTE)
  if (s.disk && s.disk.free < fullDisk(s.disk.total)) say('disk', `The disk is nearly full: ${size(s.disk.free)} free of ${size(s.disk.total)}. Soon nothing can be stored.`)
  else if (s.disk && s.disk.free < lowDisk(s.disk.total)) say('space', `Little disk space is left: ${size(s.disk.free)} free of ${size(s.disk.total)}. An update may not have room.`)
  if (s.memory.free !== null && s.memory.free < LOW_MEMORY) say('memory', `Little memory is left: ${size(s.memory.free)} free of ${size(s.memory.total!)}.`, 5 * MINUTE)
  if (now - (s.pruned ?? startedAt) > PRUNE) say('archive', 'Old rows have not been moved to the archive for 3 days. The server log says why.', MINUTE)
  for (const p of s.plugins) say(`plugin:${p}`, `The plugin ${p} did not load. The server log says why.`)
  for (const x of s.sources) say(`source:${x.name}`, `${x.name}: ${x.text}`, SOURCE)
  if (s.undelivered) say('push', 'Some notifications are not delivered.') // every page gets this text, so it says nothing about the devices
  return out
}
// The only ones worth a notification: without them sitegarden stops doing what it is there for. At most once a day each.
const TTL = 7200 // seconds: a phone that was off for longer sees it on the map
const URGENT: Record<string, string> = { checks: 'The checks have stopped', disk: 'The server’s disk is nearly full' }

interface Deps {
  db: Pick<Db, 'kv' | 'attempt' | 'settle'>
  dir: string
  sample: () => Omit<Sample, 'disk' | 'memory'>
  push: { any(): boolean; send(m: Message): void }
  changed: (problems: Problem[]) => void
  redact?: (s: string) => string
  now?: () => number
  measure?: () => Promise<Pick<Sample, 'disk' | 'memory'>>
}
export function createHealth({ db, dir, sample, push, changed, redact = (s) => s, now = Date.now, measure = () => machine(dir) }: Deps) {
  const kv = db.kv('_health'), startedAt = now(), seen = new Map<string, number>(), told = new Map(Object.entries((kv.get('told') ?? {}) as Record<string, number>))
  const calm = new Set<string>() // what this process has seen being well
  let problems: Problem[] = [], last: Sample | null = null, timer: ReturnType<typeof setInterval> | undefined
  // Once a day, also over a restart. When the disk takes nothing more, this process still remembers.
  function tell(p: Problem) {
    const t = now(), was = told.get(p.id)
    if (!URGENT[p.id] || !push.any() || (was !== undefined && Math.abs(t - was) < DAY)) return
    const save = () => db.attempt(() => kv.set('told', Object.fromEntries(told)))
    if (!save() && !calm.has(p.id)) return // it cannot be noted, and it was like this when the server started: the one before has told it, and each restart would again
    try { push.send({ title: URGENT[p.id], body: p.text, tag: `server:${p.id}`, urgent: true, ttl: TTL }) } catch (e) { return log.error(`[health] could not notify: ${(e as Error).message}`) } // tried again at the next look
    told.set(p.id, t)
    save()
  }
  async function look() {
    db.settle()
    const s = (last = { ...sample(), ...await measure() }), t = now(), found = judge(s, t, startedAt).map((p) => ({ ...p, text: redact(p.text) }))
    for (const id of Object.keys(URGENT)) if (!found.some((p) => p.id === id)) calm.add(id)
    for (const id of seen.keys()) if (!found.some((p) => p.id === id)) seen.delete(id)
    const before = problems
    problems = found.flatMap(({ id, text, after }) => {
      const since = Math.min(seen.get(id) ?? t, t) // the clock may have been set back
      seen.set(id, since)
      return t - since >= after ? [{ id, text, since }] : []
    })
    if (problems.map((p) => p.id).join() !== before.map((p) => p.id).join()) {
      for (const p of problems) if (!before.some((x) => x.id === p.id)) log.warn(`[health] ${p.text}`)
      changed(problems)
    }
    problems.forEach(tell)
  }
  const guarded = () => look().catch((e) => log.error(`[health] ${(e as Error).message}`))
  return {
    look: guarded,
    problems: () => problems,
    last: () => last,
    start() { void guarded(); timer = setInterval(guarded, EVERY); timer.unref() },
    stop: () => clearInterval(timer),
  }
}
export type Health = ReturnType<typeof createHealth>

// Free disk space where the data is, and memory: of the container when it has a limit, else of the machine.
// On a small rented server (LXC) Docker shows the memory of the whole physical machine, 250 GB instead of 1, and no limit. docker-compose.yml therefore
// hands in two things of the server itself: its /proc/meminfo, where only the total is right (LXC counts the use of whoever reads it, here one container),
// and its cgroup, which counts everything that runs on it. Without them, more memory than disk many times over is not believed: better no number than a wrong one.
// That also hides the memory of an ordinary server with much of it and a small data disk, over 4 times as much memory as disk, until it has the two mounts.
export const HOST = { meminfo: '/run/host-meminfo', cgroup: '/run/host-cgroup' }
export async function machine(dir: string, at = HOST, seen = { total: os.totalmem(), free: os.freemem(), limit: process.constrainedMemory() }, size?: number): Promise<Pick<Sample, 'disk' | 'memory'>> {
  const d = await fs.promises.statfs(dir).catch(() => null), disk = d && d.blocks ? { free: d.bavail * d.bsize, total: d.blocks * d.bsize } : null
  const read = (f: string) => fs.promises.readFile(f, 'utf8').catch(() => ''), [info, current, stat] = await Promise.all([read(at.meminfo), read(`${at.cgroup}/memory.current`), read(`${at.cgroup}/memory.stat`)])
  const total = Number(/^MemTotal:\s+(\d+) kB/m.exec(info)?.[1] ?? 0) * 1024, part = (k: string) => Number(new RegExp(`^${k} (\\d+)`, 'm').exec(stat)?.[1] ?? 0)
  const back = part('inactive_file') + part('active_file') + part('slab_reclaimable') // given back when somebody needs it
  const host = total > 0 && total < seen.total ? { total, free: current && stat ? Math.max(0, Math.min(total, total - Number(current) + back)) : null }
    : total > 0 ? { total: seen.total, free: seen.free } : null // the server says the same as Docker: then it is right, however small the disk
  return { disk, memory: memoryOf({ ...seen, used: process.memoryUsage.rss(), disk: size ?? disk?.total ?? null, host }) }
}
export function memoryOf({ total, free, limit, used, disk, host }: { total: number; free: number; limit: number; used: number; disk: number | null; host: { total: number; free: number | null } | null }): Sample['memory'] {
  const all = host ?? (disk !== null && total > 4 * disk ? null : { total, free })
  if (limit > 0 && limit < (all?.total ?? total)) return { used, total: limit, free: Math.max(0, Math.min(limit - used, all?.free ?? Infinity)) }
  return { used, total: all?.total ?? null, free: all?.free ?? null }
}

// Sizes for whoever opens the tower. Counting the map files takes a moment, so it is done at most every 10 minutes and never on a timer.
export function createSizes(dir: string, art: string, now = Date.now) {
  let files: Promise<{ n: number; bytes: number }> | null = null, at = 0
  const of = (f: string) => fs.promises.stat(f).then((s) => s.size, () => 0)
  async function count() {
    let n = 0, bytes = 0
    for await (const f of await fs.promises.opendir(art)) { n++; bytes += await of(path.join(art, f.name)) } // one by one: the checks go on in between
    return { n, bytes }
  }
  return async () => {
    if (!files || Math.abs(now() - at) > 10 * MINUTE) { at = now(); files = count().catch(() => ({ n: 0, bytes: 0 })) }
    const name = path.join(dir, 'sitegarden.db')
    return { db: await of(name) + await of(`${name}-wal`), map: await files }
  }
}
