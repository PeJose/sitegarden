import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { Db, StoredEvent } from './db'
import { log } from './log'

export const KEEP_DAYS = 30
const OVERLAP_MS = 60_000 // a fresh page reads /api/status beside the stream: this much history covers events between the two

// Every event is stored first, then pushed to live listeners with its row ID, so a reconnecting client can catch up from the store.
// `redact` runs over every string in an event before it is stored or pushed.
export function createBus(db: Db, redact = (s: string) => s) {
  const scrub = (v: unknown): unknown => typeof v === 'string' ? redact(v) : Array.isArray(v) ? v.map(scrub) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x)])) : v
  const listeners = new Set<(e: StoredEvent) => void>(), open = new Set<(type: string, data: unknown) => void>()
  const kv = db.kv('_core')
  // When it does not work (a full disk), the server goes on without it: health.ts sees how long ago it did.
  const prune = () => { try { db.prune(Date.now() - KEEP_DAYS * 86_400_000); kv.set('pruned', Date.now()) } catch (e) { log.error(`[db] could not archive old rows: ${(e as Error).message}`) } }
  prune()
  setInterval(prune, 86_400_000).unref() // a server that runs for months still drops old rows
  return {
    db,
    pruned: () => (kv.get('pruned') as number | undefined) ?? null, // when old rows were last moved away, which is done every day
    emit(type: string, data: unknown) {
      const d = scrub(data)
      let e: StoredEvent = { id: 0, at: Date.now(), type, data: d } // an id no page waits for
      // Not stored (a full disk): the pages that are open are told all the same, without an id.
      if (!db.attempt(() => { e = db.append(type, d) })) open.forEach((f) => f(type, d && typeof d === 'object' ? { ...d, unsaved: true } : d))
      listeners.forEach((f) => f(e))
      return e
    },
    // For the pages that are open now, and nobody else: not stored, not replayed, not seen by `on`.
    tell(type: string, data: unknown) { open.forEach((f) => f(type, scrub(data))) },
    onTell(f: (type: string, data: unknown) => void) { open.add(f); return () => void open.delete(f) },
    on(f: (e: StoredEvent) => void) { listeners.add(f); return () => void listeners.delete(f) },
  }
}
export type Bus = ReturnType<typeof createBus>

// Catch-up and live events share one sequence: the listener is attached before the stored rows are read, and anything at or below the last sent ID is skipped.
export const eventsHandler = (bus: Bus, initial: () => string | null, keepAliveMs = 25_000) => (c: Context) => streamSSE(c, async (s) => {
  // An id this database never gave out (it was reset or restored) says nothing about what the page missed: it starts over, like a fresh one.
  const resumed = Number(c.req.header('Last-Event-ID') || NaN), fresh = !(resumed <= bus.db.lastEventId())
  let sent = fresh ? bus.db.lastEventIdBefore(Date.now() - OVERLAP_MS) : resumed
  const send = (e: StoredEvent) => {
    if (e.id <= sent) return
    sent = e.id
    void s.writeSSE({ id: String(e.id), event: e.type, data: JSON.stringify(e.data) })
  }
  const off = bus.on(send), quiet = bus.onTell((event, data) => void s.writeSSE({ event, data: JSON.stringify(data) })) // no id: the cursor stays
  s.onAbort(() => { off(); quiet() })
  const first = initial()
  if (fresh && first) void s.writeSSE({ event: 'release', data: JSON.stringify(first) }) // no id: a fresh page learns the current release without moving the cursor
  // One release event is enough to load the map: a fresh page already got the current one, a returning page gets the newest it missed.
  const missed = bus.db.eventsAfter(sent), newest = fresh ? undefined : missed.findLast((e) => e.type === 'release')
  missed.filter((e) => e.type !== 'release' || e === newest).forEach(send)
  if (fresh) void s.writeSSE({ id: String(Math.max(sent, bus.db.lastEventId())), event: 'ready', data: '' }) // the cursor for a reconnect, even when nothing has happened yet
  while (!s.aborted) await s.sleep(keepAliveMs).then(() => s.write(': keep-alive\n\n')) // keeps proxies from closing an idle stream
})
