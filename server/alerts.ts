import type { Alert, Db, StoredEvent } from './core/db'
import { log } from './core/log'
import { realTimers, type Timers } from './core/scheduler'
import type { Message } from './push'

const MINUTE = 60_000
export const CONFIRM_MS = 30_000 // a failing check runs again this soon, and only a second failure counts
const FRESH_MS = 10 * MINUTE // an outage that began earlier than this is old news: a check that was added again, or an update from a version without alerts
// Outages this close together are one notification. Nodes are checked every 5 minutes by default, so a server that lost its network sees them fail over about that long.
const TOGETHER_MS = 5 * MINUTE, MANY = 5
const HOLD_MS = MINUTE // how long a shared "down" waits for the rest to be confirmed
const HOLD_UP_MS = 5 * MINUTE // and a shared "back up" for the rest to come back

const short = (t: string, max: number) => t.length > max ? `${t.slice(0, max - 1)}…` : t
// Text for a lock screen: no addresses beyond the host name (a path or query may carry a key), nothing that looks like a token, one short line.
export const plain = (text: string, max = 140) => short(text
  .replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s"'<>]+/gi, (u) => (URL.canParse(u) && new URL(u).hostname) || 'an address')
  .replace(/\?[^\s"'<>]*=[^\s"'<>]*/g, '')
  .replace(/[\w+/=-]{32,}/g, '…')
  .replace(/\s+/g, ' ').trim(), max)
const names = (ids: string[]) => ids.length > 8 ? `${short(ids.slice(0, 7).join(', '), 400)} and ${ids.length - 7} more` : short(ids.join(', '), 400)
const count = (ids: string[], what: string) => ids.length === 1 ? `${ids[0]} is ${what}` : `${ids.length} nodes are ${what}`
const lasted = (ms: number) => {
  const m = Math.round(ms / MINUTE), h = Math.floor(m / 60)
  return m < 1 ? 'less than a minute' : h < 1 ? `${m} min` : h < 48 ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${Math.round(h / 24)} days`
}

interface Deps {
  db: Db
  push: { any(): boolean; send(m: Message): void }
  scheduler: { active(): Set<string>; recheck(key: string): void }
  about?: (node: string) => string | undefined // the project a node belongs to
  redact?: (s: string) => string
  now?: () => number
  timers?: Timers
}
// Turns check results into "down" and "back up" notifications. Each outage is a row in `alerts`, written before anything is sent, so a restart
// neither repeats nor forgets one: pending (failed once) -> confirmed -> sent -> up (shared ones wait here for the rest) -> gone.
export function createAlerts({ db, push, scheduler, about = () => undefined, redact = (s) => s, now = Date.now, timers = realTimers }: Deps) {
  const failures = new Map<string, number>() // check@node -> failures in a row seen by this process
  const waiting = new Map<string, () => void>() // timers by name
  const once = (name: string, ms: number, f: () => void) => { if (!waiting.has(name)) waiting.set(name, timers.set(() => { waiting.delete(name); guarded(f) }, ms)) }
  const guarded = (f: () => void) => { try { f() } catch (e) { log.error(`[alerts] ${(e as Error).message}`) } } // the check that called must go on
  const current = (node: string) => { const on = scheduler.active(); return db.nodeSnapshots(node).filter((s) => on.has(`${s.check_id}@${node}`)) }
  const failing = (node: string) => current(node).filter((s) => s.status === 'down' || s.status === 'degraded')
  const tag = (node: string) => `node:${node}`

  const confirmSoon = (key: string, node: string) => once(`confirm:${key}`, CONFIRM_MS, () => { if (db.alert(node)?.state === 'pending' && failures.get(key) === 1) scheduler.recheck(key) })

  function onDown(node: string, key: string) {
    const n = (failures.get(key) ?? 0) + 1
    failures.set(key, n)
    const a = db.alert(node)
    if (a?.state !== 'pending') return
    if (n < 2) return confirmSoon(key, node)
    if (push.any()) db.setAlert({ ...a, state: 'confirmed' })
    else db.removeAlert(node) // nobody to tell, now or when it recovers
    settle()
  }
  function onOk(node: string) {
    const a = db.alert(node)
    if (!a || a.state === 'up' || failing(node).length) return
    if (a.state !== 'sent') db.removeAlert(node)
    else if (a.grp) {
      // The first of a group to return says the cause may be gone: look at the others now instead of after their backoff.
      if (!waiting.has(`up:${a.grp}`)) for (const x of db.alerts()) if (x.grp === a.grp && x.state === 'sent' && x.node !== node) failing(x.node).forEach((s) => scheduler.recheck(`${s.check_id}@${x.node}`))
      db.setAlert({ ...a, state: 'up' })
    } else {
      db.removeAlert(node)
      push.send({ title: `${node} is back up`, body: [about(node), `down for ${lasted(now() - a.at)}`].filter(Boolean).join(' · '), tag: tag(node), node })
    }
    settle()
  }

  // Sends what is ready. Few outages: each at once. Many together: one message when all of them are confirmed, or after a hold.
  function settle(held = false) {
    const recent = db.alerts().filter((a) => a.state === 'pending' || a.state === 'confirmed' || (a.state === 'sent' && a.at > now() - TOGETHER_MS))
    const due = recent.filter((a) => a.state === 'confirmed'), known = recent.filter((a) => a.state !== 'pending')
    const open = known.find((a) => a.grp)?.grp
    if (due.length && recent.length < MANY) due.forEach(sendDown)
    else if (due.length && !held && (open || recent.length > known.length)) once('down', HOLD_MS, () => settle(true))
    else if (due.length && known.length < MANY) due.forEach(sendDown)
    else if (due.length) sendDownTogether(known, open ?? undefined)
    for (const grp of new Set(db.alerts().filter((a) => a.state === 'up').map((a) => a.grp!))) {
      if (db.alerts().some((a) => a.grp === grp && a.state === 'sent')) once(`up:${grp}`, HOLD_UP_MS, () => sendUpTogether(grp))
      else sendUpTogether(grp)
    }
  }
  function sendDown(a: Alert) {
    db.setAlert({ ...a, state: 'sent' })
    const reason = current(a.node).find((s) => s.status === 'down')?.detail
    push.send({ title: `${a.node} is down`, body: [about(a.node), reason && plain(redact(reason))].filter(Boolean).join(' · ') || 'Open the map for details.', tag: tag(a.node), node: a.node, urgent: true })
  }
  function sendDownTogether(known: Alert[], open?: string) {
    const all = [...known, ...db.alerts().filter((a) => open && a.grp === open && a.state === 'sent' && !known.some((k) => k.node === a.node))] // its older members too
    const grp = open ?? `group:${now()}`, close = all.filter((a) => a.state === 'sent' && !a.grp).map((a) => tag(a.node)).slice(0, 20), ids = all.map((a) => a.node)
    all.forEach((a) => db.setAlert({ ...a, state: 'sent', grp }))
    push.send({ title: count(ids, 'down'), body: `${names(ids)}. When this many fail together, the cause may be the server's own connection.`, tag: grp, close, urgent: true, quiet: !!open })
  }
  function sendUpTogether(grp: string) {
    waiting.get(`up:${grp}`)?.(); waiting.delete(`up:${grp}`)
    const all = db.alerts().filter((a) => a.grp === grp), up = all.filter((a) => a.state === 'up'), down = all.filter((a) => a.state === 'sent').map((a) => a.node), ids = up.map((a) => a.node)
    if (!up.length) return
    ids.forEach(db.removeAlert)
    push.send({ title: count(ids, 'back up'), body: [ids.length > 1 && `${names(ids)}.`, down.length ? `Still down: ${names(down)}.` : `Down for ${lasted(now() - Math.min(...up.map((a) => a.at)))}.`].filter(Boolean).join(' '), tag: grp, node: ids.length === 1 && !down.length ? ids[0] : undefined })
  }

  return {
    // For the event bus. Only fresh results count; `node.status` only opens an outage, as it is also sent for old results after a config change.
    on: (e: Pick<StoredEvent, 'type' | 'data'>) => guarded(() => {
      const { node, check, status, from, since } = (e.data ?? {}) as Record<string, unknown>
      if (typeof node !== 'string') return
      if (e.type === 'check.result' && typeof check === 'string') {
        const key = `${check}@${node}`
        if (status === 'down') return onDown(node, key)
        failures.delete(key)
        if (status === 'ok') onOk(node)
      } else if (e.type === 'node.status' && status === 'down') {
        const a = db.alert(node)
        if (a?.state === 'up') return db.setAlert({ ...a, state: 'sent' }) // it went down again before anyone was told it was up
        if (a || from === undefined || typeof since !== 'number' || now() - since > FRESH_MS || !push.any()) return // no `from`: it was never seen up
        db.setAlert({ node, state: 'pending', at: since, grp: null })
        for (const s of current(node)) if (s.status === 'down') confirmSoon(`${s.check_id}@${node}`, node)
      }
    }),
    // After the config was loaded or changed: nodes that are gone are forgotten, and what a restart interrupted goes on.
    keep: (nodes: string[]) => guarded(() => {
      const ids = new Set(nodes), on = scheduler.active()
      db.alerts().forEach((a) => { if (!ids.has(a.node)) db.removeAlert(a.node) })
      failures.forEach((_, k) => { if (!on.has(k)) failures.delete(k) })
      settle()
    }),
    stop() { waiting.forEach((cancel) => cancel()); waiting.clear() },
  }
}
